use crate::error::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
pub use studio_course::{
    Assignment, Case, CoursePack, Lesson, PackLesson, Question, Section, outline,
};
use studio_protocol::MAX_SOURCE;

impl From<studio_course::InvalidCourse> for Error {
    fn from(value: studio_course::InvalidCourse) -> Self {
        invalid(value.0)
    }
}

macro_rules! record {
    ($name:ident { $( $(#[$attr:meta])* $field:ident : $t:ty),* $(,)? }) => {
        #[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
        #[serde(deny_unknown_fields)]
        pub struct $name { $( $(#[$attr])* pub $field: $t),* }
    }
}
record!(Practice {
    title: String,
    prompt: String,
    #[serde(default)]
    hint: String
});
record!(Grant {
    read: bool,
    assess: bool,
    teach: bool
});
record!(Draft {
    code:String,
    #[serde(default)] module:String,
    explanation:String,
    answers:Vec<i32>,
    note:String,
    checked:bool,
    tab:String,
    #[serde(default)] section:usize,
    #[serde(default)] question:usize,
});
record!(Submission {
    code:String,
    #[serde(default)] module:String,
    explanation:String,
    answers:Vec<i32>,
});
record!(ContextQuery {course_id:Option<String>,lesson_id:Option<String>});
record!(CreateCourse {
    request_id:String,
    title:String,
    goal:String,
    #[schemars(description="有序章节标题。发布正文时传对应的 lesson_id")]
    lessons:Vec<String>,
});
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Publish,
    AppendPractice,
}
record!(SaveLesson {
    request_id:String,
    lesson_id:String,
    #[schemars(description="首次发布传 null，更新传最新 revision_id，补习传学习中的版本编号")]
    base_revision:Option<String>,
    mode:Mode,
    content:Option<Lesson>,
    practice:Option<Practice>,
});
record!(GetSubmission {
    submission_id: String
});
record!(Evidence {
    criterion: String,
    observation: String
});
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    Pass,
    Revise,
}
record!(Assessment {
    request_id:String,
    submission_id:String,
    verdict:Verdict,
    #[schemars(description="逐条写出判断依据。通过时 criterion 需覆盖每个量表编号 R1、R2 等")]
    evidence:Vec<Evidence>,
    suggestion:String,
});

pub trait LessonExt {
    fn initial(&self) -> Draft;
    fn score(&self, answers: &[i32], partial: bool) -> Result<u32>;
    fn validate_draft(&self, d: &Draft) -> Result<()>;
}
impl LessonExt for Lesson {
    fn initial(&self) -> Draft {
        Draft {
            code: self.assignment.starter.clone(),
            module: self.assignment.module.clone(),
            explanation: String::new(),
            answers: vec![-1; self.quiz.len()],
            note: String::new(),
            checked: false,
            tab: "read".into(),
            section: 0,
            question: 0,
        }
    }
    fn score(&self, answers: &[i32], partial: bool) -> Result<u32> {
        if answers.len() != self.quiz.len() {
            return Err(invalid("答卷和测验题数不一致。"));
        }
        let mut hits = 0;
        for (a, q) in answers.iter().zip(&self.quiz) {
            if partial && *a == -1 {
                continue;
            }
            if *a < 0 || *a as usize >= q.choices.len() {
                return Err(invalid("请先答完自测题。"));
            }
            if *a == i32::from(q.answer) {
                hits += 1;
            }
        }
        Ok(hits * 100 / self.quiz.len() as u32)
    }
    fn validate_draft(&self, d: &Draft) -> Result<()> {
        self.score(&d.answers, !d.checked)?;
        if d.section >= self.sections.len() || d.question >= self.quiz.len() {
            return Err(invalid("学习位置超出本章范围。"));
        }
        if d.code.len() > MAX_SOURCE
            || d.module.len() > MAX_SOURCE
            || d.explanation.len() > 16_384
            || d.note.len() > 65_536
        {
            return Err(invalid("草稿超出保存上限，请缩短代码、解题说明或笔记。"));
        }
        if !matches!(d.tab.as_str(), "read" | "quiz" | "work" | "review") {
            return Err(invalid("未知学习阶段。"));
        }
        Ok(())
    }
}
