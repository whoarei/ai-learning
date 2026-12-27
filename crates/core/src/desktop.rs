use crate::{error::*, model::*, runner, store::*};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use studio_protocol::Job;

// Exclusively reachable from the local window. MCP does not route requests here.
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Hub {
        request: crate::HubRequest,
    },
    Catalog,
    Changed,
    Open {
        lesson_id: String,
        revision_id: Option<String>,
    },
    Refresh {
        lesson_id: String,
    },
    Save {
        revision_id: String,
        serial: i64,
        draft: Draft,
    },
    Run {
        filename: Option<String>,
        code: String,
        module: String,
        input: Value,
    },
    Test {
        revision_id: String,
        code: String,
        module: String,
    },
    Submit {
        revision_id: String,
        token: String,
        solution: Submission,
    },
    Stop,
    Review {
        submission_id: String,
    },
    ImportReview {
        selected_id: String,
        assessment: Assessment,
    },
    Share {
        course_id: String,
        grant: Grant,
    },
    AllowCreate {
        enabled: bool,
    },
    Import {
        pack: CoursePack,
    },
    Export {
        course_id: String,
    },
}
pub struct Desktop {
    hub: crate::hub::Hub,
    pub store: Store,
    observer: Mutex<(Connection, i64)>,
    task: Mutex<Option<Arc<AtomicBool>>>,
}
impl Desktop {
    pub fn new(store: Store) -> Result<Self> {
        let conn = store.observe()?;
        let version = conn.query_row("PRAGMA data_version", [], |r| r.get(0))?;
        Ok(Self {
            hub: crate::hub::Hub::default(),
            store,
            observer: Mutex::new((conn, version)),
            task: Mutex::new(None),
        })
    }
    fn running<T>(&self, fun: impl FnOnce(&AtomicBool) -> Result<T>) -> Result<T> {
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut lock = self.task.lock().unwrap_or_else(|e| e.into_inner());
            if lock.is_some() {
                return Err(error("BUSY", "已有任务在运行。"));
            }
            *lock = Some(cancel.clone());
        }
        let res = fun(&cancel);
        self.task.lock().unwrap_or_else(|e| e.into_inner()).take();
        res
    }
    pub fn handle(&self, request: Request) -> Result<Value> {
        use Request::*;
        let store = &self.store;
        match request {
            Hub { request } => self.hub.handle(store, request),
            Changed => {
                let mut state = self.observer.lock().unwrap_or_else(|e| e.into_inner());
                let next = state.0.query_row("PRAGMA data_version", [], |r| r.get(0))?;
                let diff = state.1 != next;
                state.1 = next;
                Ok(json!(diff))
            }
            Catalog => store.read(|db| {
                let mut data = catalog(db, false, None)?;
                let mcp = store
                    .runner
                    .with_file_name(format!("learning-mcp{}", std::env::consts::EXE_SUFFIX));
                data["mcp_path"] = json!(mcp);
                data["data_dir"] = json!(store.db.parent());
                data["runner_ready"] = json!(store.runner.is_file());
                data["mcp_ready"] = json!(mcp.is_file());
                Ok(data)
            }),
            Stop => {
                if let Some(token) = self.task.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
                    token.store(true, Ordering::Relaxed);
                }
                Ok(Value::Null)
            }
            Open {
                lesson_id,
                revision_id,
            } => store.write(|db| {
                let rid: String = match revision_id {
                    Some(rid) => {
                        if !db.query_row(
                            "SELECT EXISTS(SELECT 1 FROM revisions WHERE id=?1 AND lesson_id=?2)",
                            params![rid, lesson_id],
                            |r| r.get::<_, bool>(0),
                        )? {
                            return Err(invalid("此版本不属于该章节。"));
                        }
                        rid
                    }
                    None => db
                        .query_row(
                            "SELECT revision_id FROM current_lessons WHERE id=?1",
                            [&lesson_id],
                            |r| r.get::<_, Option<String>>(0),
                        )?
                        .ok_or_else(|| invalid("章节正文尚未发布。"))?,
                };
                db.execute(
                    "INSERT INTO lesson_state VALUES(?1,?2)
                     ON CONFLICT(lesson_id) DO UPDATE SET
                     active_revision_id=excluded.active_revision_id",
                    params![lesson_id, rid],
                )?;
                db.execute("UPDATE settings SET last_lesson=?1", [&lesson_id])?;
                detail(db, &lesson_id)
            }),
            Refresh { lesson_id } => store.read(|db| detail(db, &lesson_id)),
            Save {
                revision_id,
                serial,
                draft,
            } => store.write(|db| {
                active(db, &revision_id)?;
                revision(db, &revision_id)?.validate_draft(&draft)?;
                let current = db
                    .query_row(
                        "SELECT serial FROM drafts WHERE revision_id=?1",
                        [&revision_id],
                        |r| r.get::<_, i64>(0),
                    )
                    .optional()?
                    .unwrap_or(0);
                if current != serial {
                    return Err(error(
                        "DRAFT_CONFLICT",
                        "另一窗口已更新此草稿。请保留编辑内容，再重新打开本节。",
                    ));
                }
                db.execute(
                    "INSERT INTO drafts(revision_id,serial,data) VALUES(?1,?2,?3)
                   ON CONFLICT(revision_id) DO UPDATE SET serial=excluded.serial,
                   data=excluded.data, updated=unixepoch()",
                    params![revision_id, serial + 1, serde_json::to_string(&draft)?],
                )?;
                Ok(json!({"serial":serial+1}))
            }),
            Run {
                filename,
                code,
                module,
                input,
            } => self.running(|token| {
                let output = runner::run(
                    &store.runner,
                    &Job {
                        filename,
                        code,
                        module,
                        inputs: vec![input],
                    },
                    token,
                )?;
                Ok(serde_json::to_value(&output[0])?)
            }),
            Test {
                revision_id,
                code,
                module,
            } => self.running(|token| {
                let lesson = store.read(|db| revision(db, &revision_id))?;
                runner::check(&store.runner, code, module, &lesson.assignment, token)
            }),
            Submit {
                revision_id,
                token,
                solution,
            } => self.running(|cancel| store.submit(&revision_id, &token, &solution, cancel)),
            Review { submission_id } => store.read(|db| submission(db, &submission_id)),
            ImportReview {
                selected_id,
                assessment,
            } => store.import_review(&selected_id, &assessment),
            Share { course_id, grant } => store.write(|db| {
                if !grant.read && (grant.teach || grant.assess) {
                    return Err(invalid("备课和批改需要读取权限。"));
                }
                if db.execute(
                    "UPDATE courses SET can_read=?1,can_assess=?2,can_teach=?3 WHERE id=?4",
                    params![grant.read, grant.assess, grant.teach, course_id],
                )? != 1
                {
                    return Err(invalid("课程未找到。"));
                }
                Ok(json!(grant))
            }),
            AllowCreate { enabled } => store.write(|db| {
                db.execute("UPDATE settings SET can_create=?1", [enabled])?;
                Ok(json!(enabled))
            }),
            Import { pack } => {
                pack.validate()?;
                store.write(|db| Ok(json!({"course_id":install(db,&pack)?})))
            }
            Export { course_id } => store.read(|db| {
                Ok(serde_json::to_value(
                    crate::hub::sync::snapshot(db, "", &course_id)?.pack,
                )?)
            }),
        }
    }
}

fn detail(db: &Connection, lid: &str) -> Result<Value> {
    let (cid, rid, latest, version): (String, String, String, i64) = db.query_row(
        "SELECT course_id, revision_id, latest_id, version
         FROM current_lessons WHERE id=?1 AND revision_id IS NOT NULL",
        [lid],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let content = revision(db, &rid)?;
    let (draft, serial) = match db
        .query_row(
            "SELECT data,serial FROM drafts WHERE revision_id=?1",
            [&rid],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?
    {
        Some((s, i)) => (serde_json::from_str::<Draft>(&s)?, i),
        None => (content.initial(), 0),
    };
    let mut history = vec![];
    let mut q = db.prepare(
        "SELECT s.submission_id, s.revision_id, s.attempt_no, s.created, s.score,
               s.eligible, a.data, v.version
        FROM submissions s JOIN revisions v ON v.id=s.revision_id
        LEFT JOIN assessments a ON s.submission_id=a.submission_id
        WHERE v.lesson_id=?1 ORDER BY s.rowid DESC",
    )?;
    let mut rows = q.query([lid])?;
    while let Some(r) = rows.next()? {
        history.push(json!({"submission_id":r.get::<_,String>(0)?,"revision_id":r.get::<_,String>(1)?,
            "attempt_no":r.get::<_,i64>(2)?,"submitted_at":r.get::<_,i64>(3)?,"score":r.get::<_,i64>(4)?,
            "eligible":r.get::<_,bool>(5)?,"assessment":r.get::<_,Option<String>>(6)?.map(parse).transpose()?,"version":r.get::<_,i64>(7)?}))
    }
    let mut q =
        db.prepare("SELECT id,version FROM revisions WHERE lesson_id=?1 ORDER BY version DESC")?;
    let versions = q
        .query_map([lid], |r| {
            Ok(json!({"id":r.get::<_,String>(0)?,"version":r.get::<_,i64>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(
        json!({"lesson_id":lid,"course_id":cid,"revision_id":rid,"version":version,"latest_id":latest,"content":content,
        "draft":draft,"serial":serial,"practice":supplement(db,&rid)?,"history":history,"versions":versions}),
    )
}

impl Store {
    fn submit(
        &self,
        rid: &str,
        token: &str,
        solution: &Submission,
        cancel: &AtomicBool,
    ) -> Result<Value> {
        let uuid = uuid::Uuid::parse_str(token).map_err(|_| invalid("无效的提交编号。"))?;
        let sid = format!("s_{}", uuid.simple());
        let encoded = serde_json::to_string(solution)?;
        let existing = |db: &Connection| -> Result<Option<Value>> {
            let row = db
                .query_row(
                    "SELECT revision_id,solution FROM submissions WHERE submission_id=?1",
                    [&sid],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()?;
            match row {
                None => Ok(None),
                Some((r, body)) if r == rid && body == encoded => Ok(Some(submission(db, &sid)?)),
                _ => Err(error("REQUEST_CONFLICT", "请为新的作业使用新的提交编号。")),
            }
        };
        if let Some(v) = self.read(existing)? {
            return Ok(v);
        }
        let lesson = self.read(|db| {
            active(db, rid)?;
            revision(db, rid)
        })?;
        bounded("解题说明", &solution.explanation, 16_384)?;
        bounded("作业代码", &solution.code, studio_protocol::MAX_SOURCE)?;
        let score = lesson.score(&solution.answers, false)?;
        let tests = runner::check(
            &self.runner,
            solution.code.clone(),
            solution.module.clone(),
            &lesson.assignment,
            cancel,
        )?;
        let eligible = score >= u32::from(lesson.pass_score) && tests["passed"] == tests["total"];
        self.write(|db| {
            if let Some(v) = existing(db)? {
                return Ok(v);
            }
            active(db, rid)?;
            if cancel.load(Ordering::Relaxed) {
                return Err(error("CANCELLED", "本次提交已取消。"));
            }
            db.execute(
                "INSERT INTO submissions(submission_id, revision_id, attempt_no,
                                       solution, score, tests, eligible)
               SELECT ?1, ?2, COALESCE(MAX(attempt_no),0)+1, ?3, ?4, ?5, ?6
               FROM submissions WHERE revision_id=?2",
                params![sid, rid, encoded, score, tests.to_string(), eligible],
            )?;
            submission(db, &sid)
        })
    }
}
