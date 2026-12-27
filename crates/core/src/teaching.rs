//! MCP adapters only use this API. Permission checks and idempotency are part of
//! the same transaction as each operation, including when a client retries.
use crate::{error::*, model::*, store::*};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Clone, Copy)]
enum Permission {
    Read,
    Assess,
    Teach,
}

fn require(db: &Connection, cid: &str, p: Permission) -> Result<()> {
    let grant = db
        .query_row(
            "SELECT can_read,can_assess,can_teach FROM courses WHERE id=?1",
            [cid],
            |row| {
                Ok(Grant {
                    read: row.get(0)?,
                    assess: row.get(1)?,
                    teach: row.get(2)?,
                })
            },
        )
        .optional()?
        .ok_or_else(denied)?;
    if !grant.read
        || !match p {
            Permission::Read => true,
            Permission::Assess => grant.assess,
            Permission::Teach => grant.teach,
        }
    {
        return Err(denied());
    }
    Ok(())
}

fn receipt<T: Serialize>(
    db: &Connection,
    tool: &str,
    request: &str,
    permission: Permission,
    input: &T,
    action: impl FnOnce() -> Result<(String, Value)>,
) -> Result<Value> {
    bounded("request_id", request, 128)?;
    let hash = Sha256::digest(serde_json::to_vec(input)?).to_vec();
    let cached = db
        .query_row(
            "SELECT course_id,fingerprint,response FROM receipts WHERE tool=?1 AND request_id=?2",
            params![tool, request],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Vec<u8>>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?;
    if let Some((cid, fingerprint, response)) = cached {
        require(db, &cid, permission)?;
        if hash != fingerprint {
            return Err(error(
                "REQUEST_CONFLICT",
                "此 request_id 已用于其他内容。修改参数时请使用新编号。",
            ));
        }
        return parse(response);
    }
    let (cid, response) = action()?;
    db.execute(
        "INSERT INTO receipts VALUES(?1,?2,?3,?4,?5)",
        params![tool, request, cid, hash, response.to_string()],
    )?;
    Ok(response)
}

impl Store {
    pub fn context(&self, q: &ContextQuery) -> Result<Value> {
        self.read(|db| {
            let mut extra = Value::Null;
            let mut cid = q.course_id.clone();
            if let Some(lid) = q.lesson_id.as_deref() {
                let owner = parent_course(db, lid)?;
                if cid.as_ref().is_some_and(|s| s != &owner) {
                    return Err(denied());
                }
                require(db, &owner, Permission::Read)?;
                cid = Some(owner);
                let (active, latest): (Option<String>, Option<String>) = db.query_row(
                    "SELECT revision_id, latest_id
                         FROM current_lessons WHERE id=?1",
                    [lid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                if let (Some(a), Some(v)) = (active, latest) {
                    extra = json!({"lesson_id":lid,"latest_id":v,"content":revision(db,&v)?,"active_revision_id":a,"practice":supplement(db,&a)?});
                    if a != v {
                        extra["active_content"] = json!(revision(db, &a)?)
                    }
                }
            }
            let mut ctx = catalog(db, true, cid.as_deref())?;
            if !extra.is_null() {
                ctx["detail"] = extra;
            }
            Ok(ctx)
        })
    }

    pub fn create_course(&self, q: &CreateCourse) -> Result<Value> {
        self.write(|db| {
            if !db.query_row("SELECT can_create FROM settings", [], |r| {
                r.get::<_, bool>(0)
            })? {
                return Err(error(
                    "PERMISSION_DENIED",
                    "请先在「AI 连接」中允许新建课程。",
                ));
            }
            receipt(
                db,
                "create_course",
                &q.request_id,
                Permission::Teach,
                q,
                || {
                    let (cid, lids) = new_course(db, &q.title, &q.goal, &q.lessons, true)?;
                    let rows = lids
                        .iter()
                        .zip(&q.lessons)
                        .map(|(lid, title)| json!({"lesson_id":lid,"title":title}))
                        .collect::<Vec<_>>();
                    let result = json!({"course_id":cid,"lessons":rows});
                    Ok((cid, result))
                },
            )
        })
    }
    pub fn save_lesson(&self, q: &SaveLesson) -> Result<Value> {
        self.write(|db| {
            let cid = parent_course(db, &q.lesson_id)?;
            require(db, &cid, Permission::Teach)?;
            receipt(
                db,
                "save_lesson",
                &q.request_id,
                Permission::Teach,
                q,
                || {
                    let (latest, version, current): (Option<String>, Option<i64>, Option<String>) =
                        db.query_row(
                            "SELECT latest_id, latest_version, revision_id
                     FROM current_lessons WHERE id=?1",
                            [&q.lesson_id],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )?;
                    let conflict = |rid: &Option<String>| {
                        error(
                            "REVISION_CONFLICT",
                            format!(
                                "请重新读取本章。所需的 base_revision 为 {}。",
                                rid.as_deref().unwrap_or("null")
                            ),
                        )
                    };
                    match (&q.mode, &q.content, &q.practice) {
                        (Mode::Publish, Some(content), None) => {
                            if latest != q.base_revision {
                                return Err(conflict(&latest));
                            }
                            content.validate()?;
                            let next = version.unwrap_or(0) + 1;
                            let rid = publish(db, &q.lesson_id, next, content)?;
                            Ok((
                                cid,
                                json!({"lesson_id":q.lesson_id,"revision_id":rid,"version":next}),
                            ))
                        }
                        (Mode::AppendPractice, None, Some(p)) => {
                            if current.is_none() || current != q.base_revision {
                                return Err(conflict(&current));
                            }
                            bounded("补习题标题", &p.title, 180)?;
                            bounded("补习题内容", &p.prompt, 5000)?;
                            if p.hint.len() > 3000 {
                                return Err(invalid("补习提示过长。"));
                            }
                            let pid = id("p");
                            db.execute(
                                "INSERT INTO practice VALUES(?1,?2,?3)",
                                params![pid, current, serde_json::to_string(p)?],
                            )?;
                            Ok((cid, json!({"practice_id":pid,"revision_id":current})))
                        }
                        _ => Err(invalid(
                            "publish 只传 content，append_practice 只传 practice。",
                        )),
                    }
                },
            )
        })
    }
    pub fn get_submission(&self, q: &GetSubmission) -> Result<Value> {
        self.read(|db| {
            require(
                db,
                &parent_submission(db, &q.submission_id)?,
                Permission::Read,
            )?;
            submission(db, &q.submission_id)
        })
    }
    pub fn assess(&self, q: &Assessment) -> Result<Value> {
        self.write(|db| {
            let cid = parent_submission(db, &q.submission_id)?;
            require(db, &cid, Permission::Assess)?;
            receipt(
                db,
                "record_assessment",
                &q.request_id,
                Permission::Assess,
                q,
                || Ok((cid, record(db, q, "mcp")?)),
            )
        })
    }
    // A learner can import one review after an explicit on-screen preview.
    // The MCP adapter cannot call this route or change any grant.
    pub(crate) fn import_review(&self, selected: &str, review: &Assessment) -> Result<Value> {
        if selected != review.submission_id {
            return Err(error(
                "WRONG_SUBMISSION",
                "评语编号与当前所选提交不一致，请确认粘贴的是本次批改结果。",
            ));
        }
        self.write(|db| record(db, review, "manual"))
    }
}

fn record(db: &Connection, q: &Assessment, source: &str) -> Result<Value> {
    let data = submission(db, &q.submission_id)?;
    if !data["assessment_id"].is_null() {
        return Err(error(
            "ALREADY_ASSESSED",
            "这次提交已有正式评估。请查看已有评语或等待新提交。",
        ));
    }
    bounded("建议", &q.suggestion, 6000)?;
    if !(1..=12).contains(&q.evidence.len()) {
        return Err(invalid("请提供 1–12 条可核对的评估依据。"));
    }
    for e in &q.evidence {
        bounded("评估项", &e.criterion, 200)?;
        bounded("观察结果", &e.observation, 3000)?;
    }
    if q.verdict == Verdict::Pass {
        if data["eligible"] != true {
            return Err(error(
                "CRITERIA_UNMET",
                format!(
                    "理论 {} 分，门槛 {} 分，程序通过 {}/{}。请写入 revise 并给出补习建议。",
                    data["score"],
                    data["pass_score"],
                    data["tests"]["passed"],
                    data["tests"]["total"]
                ),
            ));
        }
        if let Some(rubric) = data["assignment"]["rubric"].as_array() {
            for r in rubric {
                if !q.evidence.iter().any(|e| r["criterion"] == e.criterion) {
                    return Err(invalid(format!(
                        "通过前请补充 {} 的评估依据。",
                        r["criterion"]
                    )));
                }
            }
        }
    }
    let aid = id("a");
    let mut payload = serde_json::to_value(q)?;
    payload["source"] = source.into();
    let verdict = if q.verdict == Verdict::Pass {
        "pass"
    } else {
        "revise"
    };
    db.execute(
        "INSERT INTO assessments(assessment_id,submission_id,verdict,data)
                VALUES(?1,?2,?3,?4)",
        params![aid, q.submission_id, verdict, payload.to_string()],
    )?;
    Ok(
        json!({"assessment_id":aid,"submission_id":q.submission_id,"verdict":q.verdict,"was_current_at_write":data["is_current"]}),
    )
}
