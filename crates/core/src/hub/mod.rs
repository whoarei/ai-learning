//! Course distribution. This is reachable from the desktop only. Do not
//! expose these operations or the credential through the MCP adapter.
mod network;
mod secret;
pub(crate) mod sync;

use crate::{error::*, store::*};
use network::{Api, damaged, protocol};
#[cfg(windows)]
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::Mutex};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum HubRequest {
    State,
    Connect {
        url: String,
        token: String,
    },
    Disconnect,
    Catalog,
    Detail {
        remote_id: String,
    },
    Upload {
        course_id: String,
        version: String,
        note: String,
        category: String,
        tags: Vec<String>,
    },
    Install {
        remote_id: String,
        version: String,
        #[serde(default)]
        confirmed: bool,
    },
}

#[derive(Clone, Deserialize, Serialize)]
struct Identity {
    hub_id: String,
    role: String,
    name: String,
    key_id: String,
}
#[derive(Clone, Deserialize, Serialize)]
struct Credentials {
    url: String,
    token: String,
    identity: Identity,
}
impl Credentials {
    fn public(&self) -> Value {
        json!({"url":self.url,"hub_id":self.identity.hub_id,"role":self.identity.role,"name":self.identity.name,"key_id":self.identity.key_id,"remembered":cfg!(windows)})
    }
}
#[derive(Deserialize, Serialize)]
struct Course {
    id: String,
    title: String,
    goal: String,
    category: String,
    tags: Vec<String>,
    version: String,
    note: String,
    sha256: String,
    bytes: usize,
    lesson_count: usize,
    question_count: usize,
    test_count: usize,
    minutes: usize,
    version_count: u64,
    downloads: u64,
    updated_at: i64,
    can_publish: bool,
    published: bool,
}
#[derive(Deserialize)]
struct Index {
    hub_id: String,
    courses: Vec<Course>,
}
#[derive(Deserialize, Serialize)]
struct Release {
    course_id: String,
    version: String,
    title: String,
    note: String,
    sha256: String,
    bytes: usize,
    lesson_keys: Vec<String>,
    lesson_titles: Vec<String>,
    created_at: i64,
}
#[derive(Deserialize, Serialize)]
struct Details {
    hub_id: String,
    course: Course,
    versions: Vec<Release>,
}
#[derive(Deserialize)]
struct Published {
    hub_id: String,
    release: Release,
    created: bool,
}
fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 80
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}
fn version(s: &str) -> Option<[u32; 3]> {
    let mut n = [0; 3];
    let mut parts = s.split('.');
    for v in &mut n {
        let part = parts.next()?;
        if part.len() > 6
            || !part.bytes().all(|b| b.is_ascii_digit())
            || (part.len() > 1 && part.starts_with('0'))
        {
            return None;
        }
        *v = part.parse().ok()?;
    }
    if parts.next().is_none() {
        Some(n)
    } else {
        None
    }
}
impl Release {
    fn validate(&self, cid: &str) -> Result<()> {
        if self.course_id != cid
            || !valid_id(cid)
            || version(&self.version).is_none()
            || self.sha256.len() != 64
            || !self.sha256.bytes().all(|b| b.is_ascii_hexdigit())
            || self.bytes > 16 << 20
            || self.bytes == 0
            || self.lesson_keys.len() != self.lesson_titles.len()
            || !(1..=64).contains(&self.lesson_keys.len())
            || !self.lesson_keys.iter().all(|s| valid_id(s))
            || self.lesson_keys.iter().collect::<HashSet<_>>().len() != self.lesson_keys.len()
        {
            return Err(damaged());
        }
        Ok(())
    }
}

#[derive(Default)]
pub(crate) struct Hub {
    session: Mutex<Option<Credentials>>,
}
impl Hub {
    fn details(&self, api: &Api<'_>, server: &str, cid: &str) -> Result<Details> {
        if !valid_id(cid) {
            return Err(invalid("无效课程编号。"));
        }
        let record: Details = api.fetch(&format!("courses/{cid}"), None)?;
        if record.hub_id != server || record.course.id != cid || record.versions.is_empty() {
            return Err(protocol());
        }
        for item in &record.versions {
            item.validate(cid)?
        }
        if record.versions[0].version != record.course.version
            || record.versions[0].sha256 != record.course.sha256
        {
            return Err(damaged());
        }
        Ok(record)
    }
    pub(crate) fn handle(&self, store: &Store, request: HubRequest) -> Result<Value> {
        use HubRequest::*;
        // No mutex here is shared with local editing or the execution worker.
        let mut guard = self.session.lock().unwrap_or_else(|e| e.into_inner());
        match request {
            Disconnect => {
                store.write(|db| {
                    db.execute("DELETE FROM hub_settings", [])?;
                    Ok(())
                })?;
                *guard = None;
                return Ok(Value::Null);
            }
            Connect { url, token } => {
                let url = network::url(&url)?;
                if url.len() > 2000 {
                    return Err(invalid("服务地址过长。"));
                }
                let token = token.trim().to_string();
                let identity = Api::new(&url, &token, None)?.identify()?;
                let c = Credentials {
                    url,
                    token,
                    identity,
                };
                #[cfg(windows)]
                {
                    let protected = secret::transform(&serde_json::to_vec(&c)?, true)?;
                    store.write(|db| {
                        db.execute(
                            "INSERT OR REPLACE INTO hub_settings(slot,protected) VALUES(1,?1)",
                            [protected],
                        )?;
                        Ok(())
                    })?;
                }
                let response = c.public();
                *guard = Some(c);
                return Ok(response);
            }
            _ => (),
        }
        #[cfg(windows)]
        {
            let raw: Option<Vec<u8>> = store.read(|db| {
                Ok(db
                    .query_row("SELECT protected FROM hub_settings WHERE slot=1", [], |r| {
                        r.get(0)
                    })
                    .optional()?)
            })?;
            *guard = match raw {
                Some(bytes) => Some(
                    serde_json::from_slice(&secret::transform(&bytes, false)?)
                        .map_err(|_| protocol())?,
                ),
                None => None,
            };
        }
        if matches!(request, State) {
            return Ok(guard
                .as_ref()
                .map(Credentials::public)
                .unwrap_or(Value::Null));
        }
        let cred = guard
            .as_ref()
            .ok_or_else(|| error("HUB_DISCONNECTED", "请先配置课程中心。"))?;
        let server = &cred.identity.hub_id;
        let api = Api::for_credential(cred)?;
        match request {
            Catalog => {
                let result: Index = api.fetch("courses", None)?;
                if &result.hub_id != server
                    || result
                        .courses
                        .iter()
                        .any(|c| !valid_id(&c.id) || version(&c.version).is_none())
                {
                    return Err(protocol());
                }
                let links = store.read(|db| sync::links(db, server))?;
                Ok(json!({"connection":cred.public(),"courses":result.courses,"links":links}))
            }
            Detail { remote_id } => Ok(serde_json::to_value(
                self.details(&api, server, &remote_id)?,
            )?),
            Upload {
                course_id,
                version: tag,
                note,
                category,
                tags,
            } => {
                if cred.identity.role != "publisher" {
                    return Err(error("HUB_FORBIDDEN", "上传需要发布密钥。"));
                }
                if version(&tag).is_none() {
                    return Err(invalid("版本号应为 1.0.0 形式。"));
                }
                bounded("更新说明", &note, 2400)?;
                let (before, source) = store.read(|db| {
                    Ok((
                        sync::ensure_source(db, server, &course_id)?,
                        sync::snapshot(db, server, &course_id)?,
                    ))
                })?;
                let cid = before
                    .as_ref()
                    .map(|l| l.remote_id.clone())
                    .unwrap_or_else(|| sync::remote_id(server, &course_id));
                if !valid_id(&cid) {
                    return Err(damaged());
                }
                let keys = source.chapters.iter().map(|c| &c.key).collect::<Vec<_>>();
                let payload = json!({
                    "base_version":before.as_ref().map(|x|x.version.as_str()).unwrap_or(""),
                    "note":note,"category":category,"tags":tags,"lesson_keys":keys,"pack":source.pack
                });
                let published: Published =
                    api.fetch(&format!("courses/{cid}/versions/{tag}"), Some(&payload))?;
                let rel = published.release;
                rel.validate(&cid)?;
                if published.hub_id != *server
                    || rel.version != tag
                    || rel.lesson_keys.iter().ne(keys)
                    || rel.title != source.pack.title
                {
                    return Err(damaged());
                }
                store.write(|db| {
                    let now = sync::ensure_source(db, server, &course_id)?;
                    if now.as_ref().map(|l| &l.version) != before.as_ref().map(|l| &l.version) {
                        if now
                            .as_ref()
                            .is_some_and(|l| l.version == tag && l.sha256 == rel.sha256)
                        {
                            return Ok(());
                        }
                        return Err(error("HUB_CONFLICT", "本地绑定已变化，请刷新课程目录。"));
                    }
                    sync::bind(db, server, &rel, &course_id, &source.chapters)
                })?;
                Ok(json!({"remote_id":cid,"version":tag,"created":published.created}))
            }
            Install {
                remote_id,
                version: tag,
                confirmed,
            } => {
                let details = self.details(&api, server, &remote_id)?;
                let rel = &details.versions[0];
                if tag != rel.version {
                    return Err(error(
                        "HUB_CONFLICT",
                        "目录已有更新，请刷新并确认最新版本。",
                    ));
                }
                if let Some(link) = store.read(|db| sync::link(db, server, &remote_id))? {
                    if let Some(result) = sync::current(&link, rel)? {
                        return Ok(result);
                    }
                    if link.changed && !confirmed {
                        return Err(error(
                            "HUB_LOCAL_EDITS",
                            "当前教材有未上传的修订。可先导出副本，或保留旧修订并继续更新。",
                        ));
                    }
                }
                let pack = api.package(rel)?;
                store.write(|db| sync::apply(db, server, rel, &pack, confirmed))
            }
            _ => Err(protocol()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numeric_versions() {
        assert!(version("1.10.0") > version("1.9.9"));
        for v in ["1.0", "1", "v1.2.3", "1.0.001", "1.0.1.0", "1.+0.0"] {
            assert!(version(v).is_none());
        }
    }
    #[cfg(windows)]
    #[test]
    fn endpoint_credentials_are_sealed() {
        let raw = b"local-fixture-disposable-credential";
        let protected = secret::transform(raw, true).unwrap();
        assert_ne!(protected, raw);
        assert_eq!(secret::transform(&protected, false).unwrap(), raw);
    }
}
