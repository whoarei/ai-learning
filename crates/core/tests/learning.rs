use serde_json::{Value, json};
use std::path::Path;
use studio_core::{Desktop, Store, model::*};

const BUNDLE: &str = include_str!("../../../courses/javascript-seven.json");
fn call(desktop: &Desktop, req: Value) -> Value {
    desktop
        .handle(serde_json::from_value(req).unwrap())
        .unwrap()
}
fn new() -> (tempfile::TempDir, Store) {
    let tmp = tempfile::tempdir().unwrap();
    let study = Store::at(tmp.path(), Path::new("missing-runner"));
    study.initialize(BUNDLE).unwrap();
    (tmp, study)
}
#[test]
fn first_use_and_idempotent_seed() {
    let (tmp, store) = new();
    store.initialize(BUNDLE).unwrap();
    let d = Desktop::new(store.clone()).unwrap();
    let cat = call(&d, json!({"action":"catalog"}));
    assert_eq!(cat["courses"].as_array().unwrap().len(), 1);
    assert_eq!(cat["courses"][0]["lessons"][0]["status"], "new");
    assert_eq!(cat["courses"][0]["passed"], 0);
    let course = call(
        &d,
        json!({"action":"export","course_id":cat["courses"][0]["course_id"]}),
    );
    let pack: CoursePack = serde_json::from_value(course).unwrap();
    pack.validate().unwrap();
    assert!(tmp.path().join("study.sqlite3").is_file());
}
#[test]
fn fails_closed_without_init_or_compatible_schema() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::at(tmp.path(), Path::new("runner"));
    let q = ContextQuery {
        course_id: None,
        lesson_id: None,
    };
    assert_eq!(store.context(&q).unwrap_err().code, "NOT_INITIALIZED");
    assert!(!store.db_path().exists());
    store.initialize(BUNDLE).unwrap();
    store
        .observe()
        .unwrap()
        .pragma_update(None, "user_version", 99)
        .unwrap();
    assert_eq!(store.context(&q).unwrap_err().code, "VERSION_MISMATCH");
    assert_eq!(
        store.initialize(BUNDLE).unwrap_err().code,
        "VERSION_MISMATCH"
    );
}
#[test]
fn quiz_boundaries_and_invalid_pack() {
    let mut pack: CoursePack = serde_json::from_str(BUNDLE).unwrap();
    let l = &mut pack.lessons[0].content;
    assert_eq!(l.quiz.len(), 10);
    let mut a = l
        .quiz
        .iter()
        .map(|q| i32::from(q.answer))
        .collect::<Vec<_>>();
    for n in 0..3 {
        a[n] = (a[n] + 1) % 4;
        assert_eq!(l.score(&a, false).unwrap(), 90 - n as u32 * 10);
    }
    assert!(l.score(&[-1; 10], false).is_err());
    assert_eq!(l.score(&[-1; 10], true).unwrap(), 0);
    l.quiz[0].answer = 50;
    assert!(pack.validate().is_err());
}
#[test]
fn concurrent_drafts_conflict_and_recover() {
    let (_tmp, store) = new();
    let first = Desktop::new(store.clone()).unwrap();
    let second = Desktop::new(store.clone()).unwrap();
    let cat = call(&first, json!({"action":"catalog"}));
    let open = json!({"action":"open","lesson_id":cat["courses"][0]["lessons"][0]["lesson_id"]});
    let original = call(&first, open.clone());
    let mut draft = original["draft"].clone();
    draft["note"] = "不通过 MCP 公开".into();
    let save =
        json!({"action":"save","revision_id":original["revision_id"],"serial":0,"draft":draft});
    call(&first, save.clone());
    assert_eq!(
        second
            .handle(serde_json::from_value(save).unwrap())
            .unwrap_err()
            .code,
        "DRAFT_CONFLICT"
    );
    assert_eq!(call(&second, json!({"action":"changed"})), true);
    assert_eq!(call(&second, json!({"action":"changed"})), false);
    drop(first);
    drop(second);
    let reopen = Desktop::new(store).unwrap();
    assert_eq!(call(&reopen, open)["draft"], draft);
}
#[test]
fn no_runner_no_fake_grade() {
    let (_tmp, store) = new();
    let d = Desktop::new(store).unwrap();
    let cat = call(&d, json!({"action":"catalog"}));
    let open = json!({"action":"open","lesson_id":cat["courses"][0]["lessons"][0]["lesson_id"]});
    let detail = call(&d, open.clone());
    let submit = json!({"action":"submit","revision_id":detail["revision_id"],"token":uuid::Uuid::new_v4().to_string(),"solution":{"code":"console.log(1)","explanation":"说明","answers":[0,0,0,0,0,0,0,0,0,0]}});
    let e = d
        .handle(serde_json::from_value(submit).unwrap())
        .unwrap_err();
    assert_eq!(e.code, "RUNNER_UNAVAILABLE");
    assert_eq!(call(&d, open)["history"], json!([]));
}
#[test]
fn course_authorization_and_concurrent_retries() {
    let (_tmp, store) = new();
    let d = Desktop::new(store.clone()).unwrap();
    let q = CreateCourse {
        request_id: "new-1".into(),
        title: "并发建课".into(),
        goal: "避免意外重复".into(),
        lessons: vec!["章节".into()],
    };
    assert_eq!(
        store.create_course(&q).unwrap_err().code,
        "PERMISSION_DENIED"
    );
    call(&d, json!({"action":"allow_create","enabled":true}));
    let values = std::thread::scope(|s| {
        let tasks: Vec<_> = (0..5)
            .map(|_| s.spawn(|| store.create_course(&q).unwrap()))
            .collect();
        tasks
            .into_iter()
            .map(|t| t.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert!(values.iter().all(|v| v == &values[0]));
    let ctx = store
        .context(&ContextQuery {
            course_id: None,
            lesson_id: None,
        })
        .unwrap();
    assert_eq!(ctx["courses"].as_array().unwrap().len(), 1);
    call(
        &d,
        json!({"action":"share","course_id":values[0]["course_id"],"grant":{"read":false,"teach":false,"assess":false}}),
    );
    assert_eq!(
        store.create_course(&q).unwrap_err().code,
        "PERMISSION_DENIED"
    );
}
