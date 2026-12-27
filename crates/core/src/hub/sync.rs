//! Map stable remote chapter keys to local revisions. Never use a title or
//! a position to reassign an existing submission to a different chapter.
use super::{
    Release,
    network::{damaged, digest},
    version,
};
use crate::{error::*, model::*, store::*};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub(super) struct Link {
    pub remote_id: String,
    pub local_id: String,
    pub version: String,
    pub sha256: String,
    pub changed: bool,
}
#[derive(Clone)]
pub(super) struct Chapter {
    pub key: String,
    pub local: String,
    pub revision: String,
}
pub(crate) struct Snapshot {
    pub pack: CoursePack,
    pub(super) chapters: Vec<Chapter>,
}
pub(super) fn remote_id(server: &str, local: &str) -> String {
    // The result survives a lost response without exposing local database IDs.
    format!(
        "id_{}",
        &digest(format!("{server}/{local}").as_bytes())[..32]
    )
}

pub(super) fn links(db: &Connection, server: &str) -> Result<Vec<Link>> {
    let mut q = db.prepare(
        "SELECT h.remote_id,h.local_id,h.version,h.sha256,
          EXISTS(SELECT 1 FROM current_lessons c
           LEFT JOIN hub_lessons k ON k.server_id=h.server_id AND k.remote_id=h.remote_id
             AND k.lesson_id=c.id
           WHERE c.course_id=h.local_id AND k.synced_revision_id IS NOT c.latest_id)
   FROM hub_courses h WHERE h.server_id=?1",
    )?;
    let items = q.query_map([server], |r| {
        Ok(Link {
            remote_id: r.get(0)?,
            local_id: r.get(1)?,
            version: r.get(2)?,
            sha256: r.get(3)?,
            changed: r.get(4)?,
        })
    })?;
    Ok(items.collect::<rusqlite::Result<_>>()?)
}
pub(super) fn link(db: &Connection, server: &str, remote: &str) -> Result<Option<Link>> {
    Ok(links(db, server)?
        .into_iter()
        .find(|l| l.remote_id == remote))
}

// This function is also the on-disk JSON export path. Leave out learner
// state even if a synced edition has drafts, private notes or pending work.
pub(crate) fn snapshot(db: &Connection, server: &str, local: &str) -> Result<Snapshot> {
    let (title, goal): (String, String) =
        db.query_row("SELECT title,goal FROM courses WHERE id=?1", [local], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let mut q = db.prepare(
        "SELECT c.id,c.title,c.latest_id,k.lesson_key FROM current_lessons c
     LEFT JOIN hub_lessons k ON k.lesson_id=c.id AND k.server_id=?2
     WHERE c.course_id=?1 ORDER BY c.position",
    )?;
    let mut rows = q.query(params![local, server])?;
    let mut chapters = vec![];
    let mut lessons = vec![];
    while let Some(r) = rows.next()? {
        let rid = r
            .get::<_, Option<String>>(2)?
            .ok_or_else(|| invalid("请先发布全部章节的正文再导出或上传。"))?;
        let lid: String = r.get(0)?;
        let key = r
            .get::<_, Option<String>>(3)?
            .unwrap_or_else(|| remote_id(server, &lid));
        lessons.push(PackLesson {
            title: r.get(1)?,
            content: revision(db, &rid)?,
        });
        chapters.push(Chapter {
            key,
            local: lid,
            revision: rid,
        });
    }
    let pack = CoursePack {
        title,
        goal,
        schema_version: 1,
        lessons,
    };
    pack.validate()?;
    Ok(Snapshot { pack, chapters })
}

pub(super) fn bind(
    db: &Connection,
    server: &str,
    rel: &Release,
    local: &str,
    chapters: &[Chapter],
) -> Result<()> {
    if chapters.len() != rel.lesson_keys.len() {
        return Err(damaged());
    }
    db.execute("INSERT INTO hub_courses(server_id,remote_id,local_id,version,sha256) VALUES(?1,?2,?3,?4,?5)
    ON CONFLICT(server_id,remote_id) DO UPDATE SET version=excluded.version,sha256=excluded.sha256",
    params![server,rel.course_id,local,rel.version,rel.sha256])?;
    for (ch, key) in chapters.iter().zip(&rel.lesson_keys) {
        db.execute(
            "INSERT INTO hub_lessons(server_id,remote_id,lesson_key,lesson_id,synced_revision_id)
      VALUES(?1,?2,?3,?4,?5) ON CONFLICT(server_id,remote_id,lesson_key) DO UPDATE
      SET synced_revision_id=excluded.synced_revision_id",
            params![server, rel.course_id, key, ch.local, ch.revision],
        )?;
    }
    Ok(())
}

fn exact_match(db: &Connection, p: &CoursePack) -> Result<Option<String>> {
    let mut q = db.prepare(
        "SELECT id FROM courses c WHERE title=?1 AND goal=?2
    AND NOT EXISTS(SELECT 1 FROM hub_courses WHERE local_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM current_lessons WHERE course_id=c.id AND latest_id IS NULL)",
    )?;
    let candidates = q.query_map(params![p.title, p.goal], |r| r.get::<_, String>(0))?;
    let mut found = None;
    for cid in candidates {
        let cid = cid?;
        if &snapshot(db, "", &cid)?.pack == p {
            if found.is_some() {
                return Ok(None);
            }
            found = Some(cid);
        }
    }
    Ok(found)
}

pub(super) fn current(link: &Link, rel: &Release) -> Result<Option<Value>> {
    let installed = version(&link.version).ok_or_else(damaged)?;
    let requested = version(&rel.version).ok_or_else(damaged)?;
    if requested < installed {
        return Err(error("HUB_OLDER", "本地已有更新的发行版本，不能降级。"));
    }
    if installed == requested {
        if link.sha256 != rel.sha256 {
            return Err(damaged());
        }
        return Ok(Some(
            json!({"action":"unchanged","course_id":link.local_id,"version":link.version,"added":0,"updated":0,"pinned":0}),
        ));
    }
    Ok(None)
}

pub(super) fn apply(
    db: &Connection,
    server: &str,
    rel: &Release,
    pack: &CoursePack,
    confirmed: bool,
) -> Result<Value> {
    let prior = link(db, server, &rel.course_id)?;
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut pinned = 0usize;
    let (local, action) = if let Some(previous) = prior {
        if let Some(result) = current(&previous, rel)? {
            return Ok(result);
        }
        if previous.changed && !confirmed {
            return Err(error(
                "HUB_LOCAL_EDITS",
                "本地教材有尚未上传的修改。继续会保留旧修订并将下载内容设为最新稿，已开始的章节不会切换。",
            ));
        }
        let mut mapping = HashMap::<String, String>::new();
        let mut q = db.prepare(
            "SELECT lesson_key,lesson_id FROM hub_lessons WHERE server_id=?1 AND remote_id=?2",
        )?;
        let mut rows = q.query(params![server, rel.course_id])?;
        while let Some(r) = rows.next()? {
            mapping.insert(r.get(0)?, r.get(1)?);
        }
        let count: usize = db.query_row(
            "SELECT COUNT(*) FROM lessons WHERE course_id=?1",
            [&previous.local_id],
            |r| r.get::<_, u32>(0),
        )? as usize;
        if mapping.len() != count || mapping.keys().any(|k| !rel.lesson_keys.contains(k)) {
            return Err(error(
                "HUB_CHAPTERS",
                "新版缺少原有章节映射，已取消更新。请保留旧章节编号后重新发布。",
            ));
        }
        let cid = previous.local_id;
        db.execute(
            "UPDATE courses SET title=?1,goal=?2 WHERE id=?3",
            params![pack.title, pack.goal, cid],
        )?;
        // Use a temporary, non-conflicting position range within the transaction.
        db.execute(
            "UPDATE lessons SET position=-position WHERE course_id=?1",
            [&cid],
        )?;
        for (i, (chapter, key)) in pack.lessons.iter().zip(&rel.lesson_keys).enumerate() {
            let position = i as i64 + 1;
            if let Some(lid) = mapping.get(key) {
                let (rid, n, started): (String, i64, bool) = db.query_row(
                    "SELECT latest_id,latest_version,status!='new' FROM current_lessons
              WHERE id=?1 AND course_id=?2",
                    params![lid, cid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )?;
                db.execute(
                    "UPDATE lessons SET position=?1,title=?2 WHERE id=?3",
                    params![position, chapter.title, lid],
                )?;
                if revision(db, &rid)? != chapter.content {
                    publish(db, lid, n + 1, &chapter.content)?;
                    updated += 1;
                    pinned += usize::from(started);
                }
            } else {
                let lid = id("l");
                db.execute(
                    "INSERT INTO lessons(id,course_id,position,title) VALUES(?1,?2,?3,?4)",
                    params![lid, cid, position, chapter.title],
                )?;
                publish(db, &lid, 1, &chapter.content)?;
                added += 1;
            }
        }
        (cid, "updated")
    } else if let Some(cid) = exact_match(db, pack)? {
        (cid, "linked")
    } else {
        added = pack.lessons.len();
        (install(db, pack)?, "installed")
    };
    let after = snapshot(db, server, &local)?;
    if after.pack != *pack {
        return Err(damaged());
    }
    bind(db, server, rel, &local, &after.chapters)?;
    Ok(
        json!({"action":action,"course_id":local,"version":rel.version,"added":added,"updated":updated,"pinned":pinned}),
    )
}

pub(super) fn ensure_source(db: &Connection, server: &str, local: &str) -> Result<Option<Link>> {
    let remote: Option<String> = db
        .query_row(
            "SELECT remote_id FROM hub_courses WHERE server_id=?1 AND local_id=?2",
            params![server, local],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(remote) = remote {
        link(db, server, &remote)
    } else {
        Ok(None)
    }
}
