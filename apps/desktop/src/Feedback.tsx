import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Check,
  ClipboardCopy,
  Clock3,
  Download,
  FileCheck2,
  MessageSquareText,
  KeyRound,
  RotateCcw,
  CheckCheck,
  FileClock,
  LoaderCircle,
} from 'lucide-react'
import {
  aiPrompt,
  filePrompt,
  command,
  dateText,
  exportRecord,
  msg,
  type Review,
  type Assessment,
} from './api'
import { useStudio } from './workspace'
import { TestResults } from './Lab'
import { Modal } from './Panels'

type Imported = Pick<Assessment, 'verdict' | 'evidence' | 'suggestion'> & { submission_id: string }
function ImportReview({ record, close }: { record: Review; close: () => void }) {
  const [raw, setRaw] = useState('')
  const [checked, setChecked] = useState<Imported | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const { refresh, notify } = useStudio()
  const preview = () => {
    setError('')
    try {
      const data = JSON.parse(
        raw
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, ''),
      ) as Imported
      if (!data || data.submission_id !== record.submission_id)
        throw new Error('提交编号不匹配，请确认评语属于这一次作业。')
      if (data.verdict !== 'pass' && data.verdict !== 'revise')
        throw new Error('结论只能是 pass 或 revise。')
      if (data.verdict === 'pass' && !record.eligible)
        throw new Error('本次作业没有满足本地自测和程序测试要求，不能记为通过。')
      if (
        !Array.isArray(data.evidence) ||
        !data.evidence.length ||
        !data.evidence.every(
          (v) =>
            v &&
            typeof v.criterion === 'string' &&
            typeof v.observation === 'string' &&
            v.observation.trim(),
        ) ||
        typeof data.suggestion !== 'string' ||
        !data.suggestion.trim()
      )
        throw new Error('请检查评估依据 evidence 与建议 suggestion。')
      setChecked({
        submission_id: data.submission_id,
        verdict: data.verdict,
        evidence: data.evidence.map(({ criterion, observation }) => ({ criterion, observation })),
        suggestion: data.suggestion,
      })
    } catch (e) {
      setError(e instanceof SyntaxError ? '无法解析评语。请只粘贴 AI 返回的 JSON 对象。' : msg(e))
    }
  }
  const write = async () => {
    if (!checked || sending) return
    setSending(true)
    try {
      await command('import_review', {
        selected_id: record.submission_id,
        assessment: { ...checked, request_id: crypto.randomUUID() },
      })
      await refresh()
      close()
      notify('手动评语已导入。')
    } catch (e) {
      setError(msg(e))
      setSending(false)
    }
  }
  return (
    <Modal title="导入本次评语" close={close}>
      <p>
        {record.lesson} · v{record.version} · 第 {record.attempt_no} 次提交
      </p>
      <pre className="snippet">{record.submission_id}</pre>
      {!checked ? (
        <>
          <p>粘贴「复制完整材料」所得到的 AI 批改结果。预览不会写入学习记录。</p>
          <textarea
            className="import-json"
            maxLength={80000}
            rows={8}
            autoFocus
            value={raw}
            data-testid="review-json"
            aria-label="评语 JSON"
            placeholder="粘贴 AI 返回的评语 JSON…"
            onChange={(e) => setRaw(e.target.value)}
          />
        </>
      ) : (
        <>
          <h3>{checked.verdict === 'pass' ? '通过' : '需补习'}</h3>
          {checked.evidence.map((e, i) => (
            <p key={i}>
              <b>{e.criterion}</b>　{e.observation}
            </p>
          ))}
          <p>
            <b>建议</b>　{checked.suggestion}
          </p>
          <p className="small-info">评语会标记为手动导入，保存后无法替换。这不会授予 MCP 任何权限。</p>
        </>
      )}
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <div className="row right">
        {checked ? (
          <>
            <button
              className="btn"
              onClick={() => {
                setChecked(null)
                setError('')
              }}
            >
              返回修改
            </button>
            <button className="btn primary" disabled={sending} onClick={() => void write()}>
              确认导入
            </button>
          </>
        ) : (
          <button disabled={!raw.trim()} className="btn primary" onClick={preview}>
            预览评语
          </button>
        )}
      </div>
    </Modal>
  )
}

function Submission({ id, version }: { id: string; version: string }) {
  const { detail, course, tab, setPanel, next, open, copy, notify, fail } = useStudio()
  const [review, setReview] = useState<Review>()
  const [manual, setManual] = useState(false)
  useEffect(() => {
    let active = true
    void command<Review>('review', { submission_id: id })
      .then((s) => {
        if (active) setReview(s)
      })
      .catch(fail)
    return () => {
      active = false
    }
  }, [id, version, fail])
  if (!review || review.submission_id !== id)
    return (
      <div className="blank">
        <LoaderCircle className="spin" />
      </div>
    )
  const { tests, score, assessment, solution, eligible, pass_score } = review
  const passed = assessment?.verdict === 'pass',
    pending = !assessment
  const Icon = pending ? Clock3 : passed ? CheckCheck : RotateCcw
  const connected = course.grant.assess
  const prompt = aiPrompt(id, course.grant.teach && review.is_current)
  const exportData = async () => {
    try {
      if (await exportRecord('review', id)) notify('已导出批改材料，不含私人笔记。')
    } catch (e) {
      fail(e)
    }
  }
  return (
    <>
      <div
        className={'review-banner ' + (passed ? 'success' : pending ? 'waiting-review' : 'needs-work')}
      >
        <div className="big-icon">
          <Icon />
        </div>
        <div>
          <h2 data-testid="assessment-state">
            {pending ? '已提交，等待 AI 批改' : passed ? '本次作业已通过' : '再练一次，巩固薄弱点'}
          </h2>
          <p>
            {!review.is_current
              ? '这是历史提交，评语仅对应当时的教材和代码。'
              : pending
                ? eligible
                  ? '自测和自动测试已达标，还需 AI 审阅代码与解题说明。'
                  : '本地检查尚未全部通过。可以先请 AI 指导，或修改后再交。'
                : passed
                  ? next
                    ? '可以继续下一章，或查看下方逐项评语。'
                    : '已完成最后一章，可在学习记录中回顾整门课程。'
                  : '请对照下面的评语修改代码或答案，再次提交。'}
          </p>
        </div>
      </div>
      <div className="summary-metrics">
        <div>
          <span>自测成绩</span>
          <strong className={score < pass_score ? 'bad' : ''}>
            {score}
            <small> / 100</small>
          </strong>
        </div>
        <div>
          <span>自动测试</span>
          <strong className={tests.passed < tests.total ? 'bad' : ''}>
            {tests.passed}
            <small> / {tests.total} 通过</small>
          </strong>
        </div>
        <div>
          <span>提交时间</span>
          <strong className="submitted-at">{dateText(review.submitted_at)}</strong>
        </div>
      </div>
      {pending ? (
        <div className="request-card">
          <h3>
            <MessageSquareText size={18} />请 AI 批改
          </h3>
          <p>
            {connected
              ? '复制请求并发给已配置 MCP 的 AI 客户端，收到评估后这里会自动更新。'
              : '可在「AI 连接」中配置本地 MCP，或复制完整材料到对话里请 AI 批改。'}
          </p>
          <div className="row wrap">
            {!connected && (
              <button className="btn primary" onClick={() => setPanel('ai')}>
                <KeyRound size={16} />
                配置 AI 连接
              </button>
            )}
            {connected && (
              <button
                className="btn primary"
                data-testid="copy-prompt"
                onClick={() => void copy(prompt, '已复制请求，粘贴到 AI 客户端即可。')}
              >
                <ClipboardCopy size={16} />
                复制批改请求
              </button>
            )}
            <button
              className="btn"
              data-testid="copy-full"
              onClick={() => void copy(filePrompt(review), '已复制本次提交和格式要求，请发给 AI。')}
            >
              <ClipboardCopy size={16} />
              复制完整材料
            </button>
            <button className="btn" data-testid="import-review" onClick={() => setManual(true)}>
              导入评语
            </button>
          </div>
          <p className="small-info">
            完整材料包含本次答卷、源码、解释和测试结果，不含私人笔记。把 AI 返回的 JSON
            粘贴到「导入评语」即可。
          </p>
          <details>
            <summary>{connected ? '预览请求与导出材料' : '导出材料'}</summary>
            {connected && <p>{prompt}</p>}
            <button className="link" onClick={() => void exportData()}>
              <Download size={16} />
              导出作业 JSON
            </button>
          </details>
          {manual && <ImportReview record={review} close={() => setManual(false)} />}
        </div>
      ) : (
        <div className="assessment">
          <h3>
            评估依据{' '}
            <small className="small-info">
              {assessment.source === 'manual' ? '手动导入' : 'MCP 批改'}
            </small>
          </h3>
          {assessment.evidence.map((e, i) => {
            const item = review.assignment.rubric.find((r) => r.criterion === e.criterion)
            return (
              <div key={i} className="criterion">
                <strong>{item ? item.standard : e.criterion}</strong>
                <p>{e.observation}</p>
              </div>
            )
          })}
          <div className="suggestion">
            <strong>下一步建议</strong>
            <p>{assessment.suggestion}</p>
          </div>
          {review.is_current &&
            detail.practice.map((p) => (
              <div className="suggestion supplement" key={p.id}>
                <b>补习题 · {p.title}</b>
                <p>{p.prompt}</p>
                {p.hint && (
                  <details>
                    <summary>查看提示</summary>
                    {p.hint}
                  </details>
                )}
              </div>
            ))}
          <div className="row wrap">
            {review.is_current && !passed && (
              <button className="btn primary" onClick={() => tab('work')}>
                修改作业
                <ArrowRight size={16} />
              </button>
            )}
            {review.is_current && passed && (
              <button
                className="btn primary"
                data-testid="continue"
                onClick={() => (next ? void open(next.lesson_id) : setPanel('report'))}
              >
                {next ? '继续下一章' : '查看学习记录'}
                <ArrowRight size={16} />
              </button>
            )}
            <button className="btn" onClick={() => void exportData()}>
              <Download size={16} />
              导出评估
            </button>
          </div>
        </div>
      )}
      <div className="review-more">
        <details>
          <summary>原题、源码与解题说明</summary>
          <div className="pre-text">{review.assignment.brief}</div>
          <b>{review.assignment.filename}</b>
          <pre className="snippet">{solution.code}</pre>
          {solution.module && (
            <>
              <b>tools.js</b>
              <pre className="snippet">{solution.module}</pre>
            </>
          )}
          <b>{review.assignment.explain}</b>
          <p className="pre-text">{solution.explanation}</p>
        </details>
        <details open={!eligible}>
          <summary>测试详情</summary>
          <TestResults results={tests} />
        </details>
        <details>
          <summary>自测答卷 · {review.quiz.filter((q) => !q.ok).length} 道错题</summary>
          {review.quiz.map((q, i) => (
            <div className="answer-detail" key={i}>
              <b className={q.ok ? 'good' : 'bad'}>
                {i + 1}. {q.prompt}
              </b>
              <p>
                作答　{q.selected}
                {!q.ok && '　正确答案　' + q.correct}
              </p>
              <small>{q.why}</small>
            </div>
          ))}
        </details>
        <button className="link quiet" onClick={() => void copy(id, '已复制提交编号')}>
          提交编号　{id} <ClipboardCopy size={14} />
        </button>
      </div>
    </>
  )
}
export function Feedback() {
  const { detail, latest, tab } = useStudio()
  const [selected, setSelected] = useState<string>()
  const record = detail.history.find((x) => x.submission_id === selected) ?? latest ?? detail.history[0]
  if (!record)
    return (
      <div className="panel blank">
        <div className="blank-icon">
          <FileCheck2 size={32} />
        </div>
        <h2>提交后，在这里查看批改结果</h2>
        <p>每次作答都会保留独立记录，包括代码、测试结果和评语。</p>
        <button className="btn primary" onClick={() => tab('work')}>
          前往编程作业
          <ArrowRight size={15} />
        </button>
      </div>
    )
  return (
    <div className="split review-view">
      <div className="panel review-content" key={record.submission_id}>
        <Submission
          id={record.submission_id}
          version={String(record.assessment?.verdict) + '-' + String(latest?.submission_id)}
        />
      </div>
      <aside className="panel attempt-list">
        <h3>
          <FileClock size={18} />
          提交记录
        </h3>
        {detail.history.map((h) => (
          <button
            key={h.submission_id}
            onClick={() => setSelected(h.submission_id)}
            aria-current={record.submission_id === h.submission_id ? 'true' : undefined}
          >
            <div className="row">
              <b>第 {h.attempt_no} 次</b>
              <span className="space" />
              <span
                className={
                  'status ' +
                  (h.assessment ? (h.assessment.verdict === 'pass' ? 'passed' : 'revise') : 'pending')
                }
              >
                {!h.assessment ? (
                  '待批改'
                ) : h.assessment.verdict === 'pass' ? (
                  <>
                    <Check size={12} />
                    通过
                  </>
                ) : (
                  '需补习'
                )}
              </span>
            </div>
            <div>
              {dateText(h.submitted_at)} · v{h.version}
              {latest === h ? ' · 当前' : ''}
            </div>
          </button>
        ))}
      </aside>
    </div>
  )
}
