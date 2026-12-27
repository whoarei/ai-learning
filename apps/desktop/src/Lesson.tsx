import { useEffect, useState } from 'react'
import { Text } from './Text'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Lightbulb,
  List,
  RotateCcw,
  Target,
} from 'lucide-react'
import { getScore, two } from './api'
import { useStudio } from './workspace'
import { Lab } from './Lab'

export function Reading() {
  const { lesson, draft, patch, tab, busy, detail } = useStudio()
  const [showList, setShowList] = useState(false)
  const i = draft.section ?? 0
  const section = lesson.sections[i]
  const end = i === lesson.sections.length - 1
  const jump = (j: number) => {
    setShowList(false)
    patch({ section: j })
  }
  return (
    <div className="split read-view">
      <div className="panel reading">
        <div className="pager">
          <button className="link plain" onClick={() => setShowList((v) => !v)} aria-expanded={showList}>
            <List size={16} />
            知识点 {two(i + 1)} / {two(lesson.sections.length)}
            <ChevronDown size={14} />
          </button>
          <div className="ticks">
            {lesson.sections.map((s, j) => (
              <button
                type="button"
                key={j}
                disabled={!!busy}
                onClick={() => jump(j)}
                title={s.title}
                aria-label={s.title}
                className={j === i ? 'here' : j < i ? 'seen' : ''}
              />
            ))}
          </div>
        </div>
        {showList && (
          <div className="section-list">
            {lesson.sections.map((s, j) => (
              <button
                key={j}
                disabled={!!busy}
                onClick={() => jump(j)}
                className={i === j ? 'selected' : ''}
              >
                <b>{two(j + 1)}</b>
                {s.title}
              </button>
            ))}
          </div>
        )}
        {!showList && (
          <div className="reader" key={i}>
            <h2>{section.title}</h2>
            {i === 0 && <p className="intro">{lesson.summary}</p>}
            {i === 0 && (
              <details className="aim">
                <summary>
                  <Target size={16} />
                  本章学习目标 <ChevronDown size={16} />
                </summary>
                <ul>
                  {lesson.goals.map((g, j) => (
                    <li key={j}>{g}</li>
                  ))}
                </ul>
              </details>
            )}
            <Text body={section.body} />
            {section.experiment && (
              <div className="hint">
                <Lightbulb size={19} />
                <div>
                  <b>动手试一试</b>
                  <Text body={section.experiment} />
                </div>
              </div>
            )}
          </div>
        )}
        <div className="foot row">
          <button className="link quiet" onClick={() => jump(i - 1)} disabled={i === 0 || !!busy}>
            <ChevronLeft size={16} />
            上一节
          </button>
          <div className="space" />
          <button
            data-testid="advance"
            className="btn primary"
            disabled={!!busy}
            onClick={() => (end ? tab('quiz') : jump(i + 1))}
          >
            {end ? '开始自测' : '下一节'}
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
      <Lab key={detail.revision_id + '-' + i} example={section} />
    </div>
  )
}

export function Quiz() {
  const { lesson, draft, patch, tab, setConfirm, panel, confirm } = useStudio()
  const quiz = lesson.quiz
  const { answers, checked } = draft
  const i = draft.question ?? 0
  const done = answers.filter((n) => n >= 0).length
  const q = quiz[i]
  const score = getScore(draft, quiz)
  const ok = score >= lesson.pass_score
  const wrong = quiz.findIndex((q, i) => answers[i] !== q.answer)
  const wrongCount = quiz.length - quiz.filter((q, n) => q.answer === answers[n]).length
  const retryMissed = () =>
    patch({
      checked: false,
      question: wrong,
      answers: answers.map((answer, j) => (quiz[j].answer === answer ? answer : -1)),
    })
  const select = (n: number) => patch({ question: n })
  const grade = () => patch({ checked: true, question: wrong >= 0 ? wrong : 0 })
  const restart = () =>
    setConfirm({
      title: '重新自测？',
      body: '清除本次草稿中的自测答案，已提交的成绩、作业代码和笔记会保留。',
      accept: '重新开始',
      action: () => patch({ checked: false, question: 0, answers: quiz.map(() => -1) }),
    })
  const choose = (j: number) => patch({ answers: answers.map((a, n) => (i === n ? j : a)) })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (panel || confirm || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat) return
      if (e.key === 'ArrowRight' && i < quiz.length - 1) {
        e.preventDefault()
        select(i + 1)
        return
      }
      if (e.key === 'ArrowLeft' && i > 0) {
        e.preventDefault()
        select(i - 1)
        return
      }
      if (checked) return
      const index = /^[1-6]$/.test(e.key) ? Number(e.key) - 1 : 'abcdef'.indexOf(e.key.toLowerCase())
      if (index >= 0 && index < q.choices.length) {
        e.preventDefault()
        choose(index)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <div className="split quiz-view">
      <div className="panel question-panel">
        <div className="question" key={i}>
          <div className="section-meta">
            第 {two(i + 1)} 题<span>/ {two(quiz.length)}</span>
            <i />
            单选
          </div>
          <h2>{q.prompt}</h2>
          <div className="choices" role="radiogroup" aria-label={'第 ' + (i + 1) + ' 题'}>
            {q.choices.map((a, j) => {
              const selected = answers[i] === j,
                correct = checked && j === q.answer
              return (
                <button
                  key={j}
                  role="radio"
                  aria-checked={selected}
                  disabled={checked}
                  data-testid={'option-' + j}
                  onClick={() => choose(j)}
                  className={
                    'choice ' +
                    (correct ? 'right-answer' : selected ? (checked ? 'wrong-answer' : 'marked') : '')
                  }
                >
                  <span>{'ABCDEF'[j]}</span>
                  <code>{a}</code>
                  <div className="space" />
                  {correct ? (
                    <CircleCheck size={19} />
                  ) : selected ? (
                    checked ? (
                      <CircleX size={19} />
                    ) : (
                      <Check size={19} />
                    )
                  ) : null}
                </button>
              )
            })}
          </div>
          {checked && (
            <div className={'explain ' + (answers[i] === q.answer ? 'ok' : '')}>
              <strong>
                {answers[i] === q.answer ? '回答正确' : '正确选项为 ' + 'ABCDEF'[q.answer]}
              </strong>
              <Text body={q.why} />
            </div>
          )}
        </div>
        <div className="foot row">
          <button className="link quiet" disabled={!i} onClick={() => select(i - 1)}>
            <ArrowLeft size={16} />
            上一题
          </button>
          <div className="space" />
          {i < quiz.length - 1 ? (
            <button data-testid="next-question" className="btn primary" onClick={() => select(i + 1)}>
              下一题
              <ChevronRight size={16} />
            </button>
          ) : checked ? (
            <button className="btn primary" onClick={() => tab('work')}>
              进入编程作业
              <ChevronRight size={16} />
            </button>
          ) : done < quiz.length ? (
            <button className="btn" onClick={() => select(answers.indexOf(-1))}>
              回到未答题
            </button>
          ) : (
            <button className="btn primary" onClick={grade}>
              核对答案
            </button>
          )}
        </div>
      </div>
      <aside className="panel answer-sheet">
        <h3>答题卡</h3>
        {checked ? (
          <>
            <div className={'score ' + (ok ? 'ok' : '')} data-testid="quiz-score">
              <b>{score}</b> / 100 分
            </div>
            <p>
              {ok
                ? '自测达标，接下来用代码验证理解。'
                : '还未达到 ' + lesson.pass_score + ' 分。点击错题查看解析。'}
            </p>
          </>
        ) : (
          <>
            <div className="score">
              <b>{done}</b> / {quiz.length} 已答
            </div>
            <p>先预测结果，再动手验证。达到 {lesson.pass_score} 分即可满足本章的自测要求。</p>
          </>
        )}
        <div className="grid-answers">
          {answers.map((a, n) => (
            <button
              data-testid={'question-' + n}
              key={n}
              aria-label={'第 ' + (n + 1) + ' 题'}
              aria-current={i === n ? 'step' : undefined}
              onClick={() => select(n)}
              className={
                checked
                  ? a === quiz[n].answer
                    ? 'right-answer'
                    : 'wrong-answer'
                  : a < 0
                    ? ''
                    : 'marked'
              }
            >
              {two(n + 1)}
            </button>
          ))}
        </div>
        {checked ? (
          <>
            {wrong >= 0 && (
              <button className="btn primary wide" data-testid="retry-wrong" onClick={retryMissed}>
                只练错题 · {wrongCount} 道
              </button>
            )}
            <button className={'btn wide ' + (wrong < 0 ? 'primary' : '')} onClick={() => tab('work')}>
              前往编程作业
              <ArrowRight size={16} />
            </button>
            <button className="btn wide" onClick={restart}>
              <RotateCcw size={15} />
              重新自测
            </button>
          </>
        ) : (
          <button
            className="btn primary wide"
            data-testid="grade-quiz"
            onClick={grade}
            disabled={done !== quiz.length}
          >
            提交自测
          </button>
        )}
        <div className="small-info">
          按字母或数字选项，← → 切题。自测可重做，答卷会随作业一起保存在本机。
        </div>
      </aside>
    </div>
  )
}
