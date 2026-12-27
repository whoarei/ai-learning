use crate::{error::*, model::*};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};
use std::{
    env,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

const VERSION: i32 = 1;

pub(crate) fn id(prefix: &str) -> String {
    format!("{prefix}_{}", Uuid::new_v4().simple())
}
pub(crate) fn parse(s: String) -> Result<Value> {
    Ok(serde_json::from_str(&s)?)
}

#[derive(Clone)]
pub struct Store {
    pub(crate) db: PathBuf,
    pub(crate) runner: PathBuf,
}
impl Store {
    pub fn local() -> Result<Self> {
        let root = if let Some(path) = env::var_os("STUDIO_DATA_DIR") {
            let p = PathBuf::from(path);
            if !p.is_absolute() {
                return Err(invalid("STUDIO_DATA_DIR 需要绝对路径。"));
            }
            p
        } else if let Some(p) = env::var_os("LOCALAPPDATA") {
            PathBuf::from(p).join("LearningStudio")
        } else {
            let home = env::var_os("HOME").ok_or_else(|| invalid("无法定位本地应用数据目录。"))?;
            PathBuf::from(home).join(".local/share/learning-studio")
        };
        let bin = env::current_exe().map_err(|_| invalid("找不到运行目录。"))?;
        Ok(Self::at(
            &root,
            &bin.with_file_name(format!("learning-runner{}", env::consts::EXE_SUFFIX)),
        ))
    }
    pub fn at(root: &Path, runner: &Path) -> Self {
        Self {
            db: root.join("study.sqlite3"),
            runner: runner.to_owned(),
        }
    }
    pub fn db_path(&self) -> &Path {
        &self.db
    }
    fn open(&self, create: bool) -> Result<Connection> {
        if !create && !self.db.is_file() {
            return Err(error(
                "NOT_INITIALIZED",
                "请先打开 Learning Studio，初始化课程并授权。",
            ));
        }
        let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        if create {
            flags |= OpenFlags::SQLITE_OPEN_CREATE;
        }
        let db = Connection::open_with_flags(&self.db, flags)?;
        db.busy_timeout(Duration::from_secs(3))?;
        db.pragma_update(None, "foreign_keys", "ON")?;
        Ok(db)
    }
    pub fn observe(&self) -> Result<Connection> {
        let db = self.open(false)?;
        Self::check_schema(&db)?;
        Ok(db)
    }
    fn check_schema(db: &Connection) -> Result<()> {
        if db.query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))? != VERSION {
            return Err(error(
                "VERSION_MISMATCH",
                "学习库版本与程序不匹配，请使用同一版本的桌面端与 MCP。",
            ));
        }
        Ok(())
    }
    /// Only the desktop owns first-run setup. MCP never creates a database.
    pub fn initialize(&self, bundle: &str) -> Result<()> {
        let pack: CoursePack = serde_json::from_str(bundle)?;
        pack.validate()?;
        std::fs::create_dir_all(
            self.db
                .parent()
                .ok_or_else(|| invalid("数据目录不可用。"))?,
        )
        .map_err(|_| error("STORAGE", "无法创建数据目录。"))?;
        let mut db = self.open(true)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version = tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))?;
        if version == 0 {
            tx.execute_batch(include_str!("schema.sql"))?;
        }
        Self::check_schema(&tx)?;
        tx.execute_batch(include_str!("hub/schema.sql"))?;
        let seeded: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM bundled WHERE id='js-seven')",
            [],
            |r| r.get(0),
        )?;
        if !seeded {
            let cid = install(&tx, &pack)?;
            tx.execute("INSERT INTO bundled VALUES('js-seven',?1)", [cid])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(crate) fn transaction<T>(
        &self,
        write: bool,
        f: impl FnOnce(&Connection) -> Result<T>,
    ) -> Result<T> {
        let mut db = self.open(false)?;
        let tx = db.transaction_with_behavior(if write {
            TransactionBehavior::Immediate
        } else {
            TransactionBehavior::Deferred
        })?;
        Self::check_schema(&tx)?;
        let value = f(&tx)?;
        tx.commit()?;
        Ok(value)
    }
    pub(crate) fn write<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.transaction(true, f)
    }
    pub(crate) fn read<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.transaction(false, f)
    }
}

pub(crate) fn new_course(
    db: &Connection,
    title: &str,
    goal: &str,
    lessons: &[String],
    shared: bool,
) -> Result<(String, Vec<String>)> {
    outline(title, goal, lessons)?;
    let cid = id("c");
    db.execute(
        "INSERT INTO courses VALUES(?1,?2,?3,?4,?4,?4)",
        params![cid, title, goal, shared],
    )?;
    let mut ids = vec![];
    for (index, t) in lessons.iter().enumerate() {
        let lid = id("l");
        db.execute(
            "INSERT INTO lessons VALUES(?1,?2,?3,?4)",
            params![lid, cid, index as i64 + 1, t],
        )?;
        ids.push(lid)
    }
    Ok((cid, ids))
}

pub(crate) fn install(db: &Connection, pack: &CoursePack) -> Result<String> {
    let titles = pack
        .lessons
        .iter()
        .map(|l| l.title.clone())
        .collect::<Vec<_>>();
    let (cid, lids) = new_course(db, &pack.title, &pack.goal, &titles, false)?;
    for (lesson, lid) in pack.lessons.iter().zip(lids) {
        publish(db, &lid, 1, &lesson.content)?;
    }
    Ok(cid)
}
pub(crate) fn publish(
    db: &Connection,
    lid: &str,
    version: i64,
    content: &Lesson,
) -> Result<String> {
    let rid = id("r");
    db.execute(
        "INSERT INTO revisions(id,lesson_id,version,content) VALUES(?1,?2,?3,?4)",
        params![rid, lid, version, serde_json::to_string(content)?],
    )?;
    Ok(rid)
}
pub(crate) fn revision(db: &Connection, rid: &str) -> Result<Lesson> {
    let raw: String = db.query_row("SELECT content FROM revisions WHERE id=?1", [rid], |r| {
        r.get(0)
    })?;
    Ok(serde_json::from_str(&raw)?)
}
pub(crate) fn active(db: &Connection, rid: &str) -> Result<()> {
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM lesson_state WHERE active_revision_id=?1)",
        [rid],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(error(
            "REVISION_CONFLICT",
            "当前学习版本已变更，请重新打开本章。",
        ));
    }
    Ok(())
}
pub(crate) fn supplement(db: &Connection, rid: &str) -> Result<Vec<Value>> {
    let mut q = db.prepare("SELECT id,data FROM practice WHERE revision_id=?1 ORDER BY rowid")?;
    let mut out = vec![];
    let mut rows = q.query([rid])?;
    while let Some(r) = rows.next()? {
        let mut item = parse(r.get(1)?)?;
        item["id"] = r.get::<_, String>(0)?.into();
        out.push(item);
    }
    Ok(out)
}
pub(crate) fn catalog(db: &Connection, mcp: bool, filter: Option<&str>) -> Result<Value> {
    let (create, last): (bool, Option<String>) =
        db.query_row("SELECT can_create,last_lesson FROM settings", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let mut q = db.prepare("SELECT id,title,goal,can_read,can_assess,can_teach FROM courses WHERE (?1=0 OR can_read) AND (?2 IS NULL OR id=?2) ORDER BY rowid")?;
    let mut l = db.prepare(
        "SELECT id, title, position, revision_id, version, latest_id, latest_version,
                status, submission_id, attempt_no, score, created, feedback
         FROM current_lessons WHERE course_id=?1 ORDER BY position",
    )?;
    let mut courses = vec![];
    let mut current = None;
    let mut pending = vec![];
    let mut rows = q.query(params![mcp, filter])?;
    while let Some(c) = rows.next()? {
        let cid: String = c.get(0)?;
        let mut lessons = vec![];
        let mut passed = 0;
        let mut chapters = l.query([&cid])?;
        while let Some(r) = chapters.next()? {
            let lid: String = r.get(0)?;
            if Some(&lid) == last.as_ref() {
                current = Some(lid.clone());
            }
            let status: String = r.get(7)?;
            if status == "passed" {
                passed += 1;
            }
            let mut item = json!({
                "lesson_id":lid,"title":r.get::<_,String>(1)?,"position":r.get::<_,i64>(2)?,
                "revision_id":r.get::<_,Option<String>>(3)?,"version":r.get::<_,Option<i64>>(4)?,
                "latest_id":r.get::<_,Option<String>>(5)?,"latest_version":r.get::<_,Option<i64>>(6)?,
                "status":status,"submission_id":r.get::<_,Option<String>>(8)?,
                "attempt_no":r.get::<_,Option<i64>>(9)?,"score":r.get::<_,Option<u32>>(10)?,
                "submitted_at":r.get::<_,Option<i64>>(11)?
            });
            if status == "pending" {
                pending.push(json!({
                  "course_id":cid, "course":c.get::<_,String>(1)?,
                  "lesson_id":lid, "title":item["title"],
                  "submission_id":item["submission_id"],
                  "submitted_at":item["submitted_at"]
                }));
            }
            if let Some(s) = r.get::<_, Option<String>>(12)? {
                let feedback = parse(s)?;
                item["suggestion"] = feedback["suggestion"].clone();
            }
            lessons.push(item)
        }
        courses.push(json!({
           "course_id":cid, "title":c.get::<_,String>(1)?, "goal":c.get::<_,String>(2)?,
           "grant":Grant{read:c.get(3)?,assess:c.get(4)?,teach:c.get(5)?},
           "passed":passed, "lessons":lessons
        }));
    }
    if filter.is_some() && courses.is_empty() {
        return Err(denied());
    }
    pending.sort_by_key(|a| std::cmp::Reverse(a["submitted_at"].as_i64()));
    Ok(json!({"can_create":create,"current_lesson":current,"courses":courses,"pending":pending}))
}
pub(crate) fn parent_course(db: &Connection, lid: &str) -> Result<String> {
    db.query_row("SELECT course_id FROM lessons WHERE id=?1", [lid], |r| {
        r.get(0)
    })
    .optional()?
    .ok_or_else(denied)
}
pub(crate) fn parent_submission(db: &Connection, sid: &str) -> Result<String> {
    db.query_row(
        "SELECT l.course_id FROM submissions s
         JOIN revisions v ON v.id=s.revision_id JOIN lessons l ON v.lesson_id=l.id
         WHERE s.submission_id=?1",
        [sid],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(denied)
}
pub(crate) fn submission(db: &Connection, sid: &str) -> Result<Value> {
    let mut query = db.prepare(
        "SELECT s.submission_id, s.revision_id, s.attempt_no, s.solution, s.score,
               s.tests, s.eligible, s.created, r.content, r.version, c.id, c.title,
               c.course_id, c.submission_id, a.assessment_id, a.data, a.created
        FROM submissions s
        JOIN revisions r ON s.revision_id=r.id
        JOIN current_lessons c ON c.id=r.lesson_id
        LEFT JOIN assessments a ON a.submission_id=s.submission_id
        WHERE s.submission_id=?1",
    )?;
    let mut rows = query.query([sid])?;
    let r = rows.next()?.ok_or_else(denied)?;
    let lesson: Lesson = serde_json::from_str(&r.get::<_, String>(8)?)?;
    let solution: Submission = serde_json::from_str(&r.get::<_, String>(3)?)?;
    let answers = lesson
        .quiz
        .iter()
        .zip(&solution.answers)
        .map(|(q, &i)| {
            json!({
                "prompt":q.prompt,"selected":q.choices.get(i as usize),"correct":q.choices[q.answer as usize],"ok":i==i32::from(q.answer),"why":q.why
            })
        })
        .collect::<Vec<_>>();
    let a = lesson.assignment;
    let criteria = a
        .rubric
        .iter()
        .enumerate()
        .map(|(i, s)| json!({"criterion":format!("R{}",i+1),"standard":s}))
        .collect::<Vec<_>>();
    Ok(json!({
        "submission_id":sid,"revision_id":r.get::<_,String>(1)?,"attempt_no":r.get::<_,i64>(2)?,
        "solution":solution,"score":r.get::<_,i64>(4)?,"tests":parse(r.get(5)?)?,
        "eligible":r.get::<_,bool>(6)?,"submitted_at":r.get::<_,i64>(7)?,
        "version":r.get::<_,i64>(9)?,"lesson_id":r.get::<_,String>(10)?,
        "lesson":r.get::<_,String>(11)?,"course_id":r.get::<_,String>(12)?,
        "is_current":r.get::<_,Option<String>>(13)?.as_deref()==Some(sid),
        "assessment_id":r.get::<_,Option<String>>(14)?,"assessment":r.get::<_,Option<String>>(15)?.map(parse).transpose()?,
        "assessed_at":r.get::<_,Option<i64>>(16)?,"quiz":answers,"pass_score":lesson.pass_score,
        "assignment":{"filename":a.filename,"brief":a.brief,"explain":a.explain,"rubric":criteria}
    }))
}
