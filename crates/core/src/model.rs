use crate::error::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use studio_protocol::{MAX_CASES, MAX_INPUT, MAX_OUTPUT, MAX_SOURCE};

macro_rules! record {
    ($name:ident { $( $(#[$attr:meta])* $field:ident : $t:ty),* $(,)? }) => {
        #[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
        #[serde(deny_unknown_fields)]
        pub struct $name { $( $(#[$attr])* pub $field: $t),* }
    }
}
record!(CoursePack {schema_version:u32,title:String,goal:String,lessons:Vec<PackLesson>});
record!(PackLesson {
    title: String,
    content: Lesson
});
record!(Lesson {
    minutes:u16,
    summary:String,
    goals:Vec<String>,
    sections:Vec<Section>,
    quiz:Vec<Question>,
    pass_score:u8,
    assignment:Assignment,
});
record!(Section {
    title: String,
    body: String,
    #[serde(default)]
    example: String,
    #[serde(default)]
    module: String,
    #[serde(default)]
    experiment: String,
});
record!(Question {
    prompt:String,
    choices:Vec<String>,
    #[schemars(description="正确选项，首项为 0")]
    answer:u8,
    why:String,
});
record!(Assignment {
    filename:String,brief:String,starter:String,
    #[serde(default)]
    #[schemars(description="选填。只接受虚拟模块 ./tools.js 的源码，无需模块时留空")]
    module:String,
    explain:String,
    rubric:Vec<String>,
    cases:Vec<Case>,
});
record!(Case {
    name: String,
    #[schemars(description = "注入为 globalThis.input 与 globalThis.device 的 JSON 值")]
    input: Value,
    #[schemars(description = "console.log 的预期多行文本")]
    expected: String,
});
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

pub fn outline(title: &str, goal: &str, lessons: &[String]) -> Result<()> {
    bounded("课程名", title, 180)?;
    bounded("课程目标", goal, 2000)?;
    if !(1..=64).contains(&lessons.len()) {
        return Err(invalid("课程应包含 1 到 64 个章节。"));
    }
    for l in lessons {
        bounded("章节标题", l, 160)?;
    }
    Ok(())
}
impl CoursePack {
    pub fn validate(&self) -> Result<()> {
        if self.schema_version != 1 {
            return Err(invalid("只支持版本 1 的课程。"));
        }
        outline(
            &self.title,
            &self.goal,
            &self
                .lessons
                .iter()
                .map(|x| x.title.clone())
                .collect::<Vec<_>>(),
        )?;
        for l in &self.lessons {
            l.content.validate()?
        }
        Ok(())
    }
}
impl Lesson {
    pub fn validate(&self) -> Result<()> {
        if !(1..=600).contains(&self.minutes) || !(1..=100).contains(&self.pass_score) {
            return Err(invalid("时长须为 1–600 分钟，及格线须为 1–100 分。"));
        }
        if !(1..=10).contains(&self.goals.len())
            || !(1..=24).contains(&self.sections.len())
            || !(1..=30).contains(&self.quiz.len())
        {
            return Err(invalid("需要 1–10 个目标、1–24 个知识点和 1–30 道自测题。"));
        }
        bounded("导语", &self.summary, 1400)?;
        for g in &self.goals {
            bounded("学习目标", g, 500)?;
        }
        for s in &self.sections {
            bounded("知识点", &s.title, 160)?;
            bounded("正文", &s.body, 20_000)?;
            if s.example.len() > MAX_SOURCE
                || s.module.len() > MAX_SOURCE
                || s.experiment.len() > 3000
            {
                return Err(invalid("示例或实验说明超长。"));
            }
        }
        for q in &self.quiz {
            if !(2..=6).contains(&q.choices.len()) || q.answer as usize >= q.choices.len() {
                return Err(invalid("自测需要 2–6 个选项，正确选项从 0 开始计数。"));
            }
            bounded("题目", &q.prompt, 3000)?;
            bounded("解析", &q.why, 3000)?;
            for choice in &q.choices {
                bounded("选项", choice, 1200)?;
            }
        }
        let a = &self.assignment;
        if !(1..=MAX_CASES).contains(&a.cases.len()) || !(1..=8).contains(&a.rubric.len()) {
            return Err(invalid("需要 1–12 个测试用例和 1–8 项评估标准。"));
        }
        bounded("文件名", &a.filename, 64)?;
        if !a.filename.ends_with(".js")
            || !a
                .filename
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            || a.filename == "tools.js"
        {
            return Err(invalid(
                "作业文件名需为简单的 .js 名称，tools.js 由辅助模块使用。",
            ));
        }
        bounded("任务", &a.brief, 20_000)?;
        bounded("起始代码", &a.starter, MAX_SOURCE)?;
        bounded("解题说明要求", &a.explain, 3000)?;
        if a.module.len() > MAX_SOURCE {
            return Err(invalid("辅助模块过长。"));
        }
        for r in &a.rubric {
            bounded("评估标准", r, 1500)?;
        }
        for c in &a.cases {
            bounded("用例名", &c.name, 150)?;
            if c.input.to_string().len() > MAX_INPUT || c.expected.len() > MAX_OUTPUT {
                return Err(invalid("单个输入最多 16 KiB，输出最多 8 KiB。"));
            }
        }
        if serde_json::to_vec(self)?.len() > 512 * 1024 {
            return Err(invalid("单章内容最多 512 KiB。"));
        }
        Ok(())
    }
    pub fn initial(&self) -> Draft {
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
    pub fn score(&self, answers: &[i32], partial: bool) -> Result<u32> {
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
    pub fn validate_draft(&self, d: &Draft) -> Result<()> {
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
