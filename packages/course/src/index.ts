export * from './hub'

export interface Section {
  title: string
  body: string
  example: string
  experiment: string
  module: string
}
export interface Question {
  prompt: string
  choices: string[]
  answer: number
  why: string
}
export interface Check {
  name: string
  input: unknown
  expected: string
}
export interface Assignment {
  filename: string
  brief: string
  starter: string
  module: string
  explain: string
  rubric: string[]
  cases: Check[]
}
export interface Lesson {
  minutes: number
  summary: string
  goals: string[]
  sections: Section[]
  quiz: Question[]
  pass_score: number
  assignment: Assignment
}
export interface CoursePack {
  schema_version: 1
  title: string
  goal: string
  lessons: { title: string; content: Lesson }[]
}
