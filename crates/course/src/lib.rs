//! Portable schema for version 1 course packs. It has no learner data or database dependencies.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use studio_protocol::{MAX_CASES, MAX_INPUT, MAX_OUTPUT, MAX_SOURCE};

#[derive(Debug)]
pub struct InvalidCourse(pub String);
pub type Result<T> = std::result::Result<T, InvalidCourse>;
fn invalid(text: impl Into<String>) -> InvalidCourse {
    InvalidCourse(text.into())
}
fn bounded(key: &str, value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.len() > max || value.contains('\0') {
        return Err(invalid(format!("{key}不能为空，且最多 {max} 字节。")));
    }
    Ok(())
}
macro_rules! record {
    ($name:ident { $( $(#[$attr:meta])* $field:ident : $t:ty),* $(,)? }) => {
        #[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq)]
        #[serde(deny_unknown_fields)]
        pub struct $name { $( $(#[$attr])* pub $field: $t),* }
    }
}
record!(CoursePack {#[schemars(range(min=1,max=1))] schema_version:u32,title:String,goal:String,#[schemars(length(min=1,max=64))] lessons:Vec<PackLesson>});
record!(PackLesson {
    title: String,
    content: Lesson
});
record!(Lesson {
    #[schemars(range(min=1,max=600))] minutes:u16,
    summary:String,
    #[schemars(length(min=1,max=10))] goals:Vec<String>,
    #[schemars(length(min=1,max=24))] sections:Vec<Section>,
    #[schemars(length(min=1,max=30))] quiz:Vec<Question>,
    #[schemars(range(min=1,max=100))] pass_score:u8,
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
    #[schemars(length(min=2,max=6))] choices:Vec<String>,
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
    #[schemars(length(min=1,max=8))] rubric:Vec<String>,
    #[schemars(length(min=1,max=12))] cases:Vec<Case>,
});
record!(Case {
    name: String,
    #[schemars(description = "注入为 globalThis.input 与 globalThis.device 的 JSON 值")]
    input: Value,
    #[schemars(description = "console.log 的预期多行文本")]
    expected: String,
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
        if serde_json::to_vec(self)
            .map_err(|e| invalid(e.to_string()))?
            .len()
            > 512 * 1024
        {
            return Err(invalid("单章内容最多 512 KiB。"));
        }
        Ok(())
    }
}

pub fn schema() -> String {
    let mut contract = schemars::schema_for!(CoursePack);
    contract.insert(
        "$id".into(),
        serde_json::json!("urn:learning-studio:course-v1"),
    );
    serde_json::to_string_pretty(&contract).expect("static CoursePack schema") + "\n"
}

#[cfg(test)]
mod tests {
    #[test]
    fn schema_is_checked_in() {
        assert_eq!(
            super::schema(),
            include_str!("../../../schemas/course-v1.schema.json").replace("\r\n", "\n")
        );
    }
}
