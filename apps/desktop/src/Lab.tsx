import { useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleX,
  Copy,
  FileCode2,
  FlaskConical,
  Fullscreen,
  Info,
  ListChecks,
  LoaderCircle,
  Minimize,
  Play,
  RotateCcw,
  Send,
  Square,
  Terminal,
} from 'lucide-react'
import { type Execution, type Results, type Section, type Tested, getScore, two } from './api'
import { useStudio } from './workspace'
import { Editor } from './Editor'
import { Text } from './Text'

function InputOutput({ value }: { value: unknown }) {
  return (
    <pre className="snippet">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
  )
}
function Difference({ item }: { item: Tested }) {
  if (item.ok) return null
  if (item.error) return <pre className="diff-help bad">{item.error}</pre>
  const lines = (s: string) =>
    s
      .split('\n')
      .map((v) => v.trimEnd())
      .filter(Boolean)
  const expected = lines(item.expected),
    actual = lines(item.actual)
  let first = 0
  while (first < expected.length && expected[first] === actual[first]) first++
  return (
    <div className="diff-help" data-testid="difference">
      <strong>首处差异 · 第 {first + 1} 行（忽略空行）</strong>
      <div className="bad">
        实际　<code>{actual[first] ?? '（缺少此行）'}</code>
      </div>
      <div className="good">
        预期　<code>{expected[first] ?? '（无需此行）'}</code>
      </div>
    </div>
  )
}
export function TestResults({ results }: { results: Results }) {
  return (
    <div className="test-results">
      {results.items.map((item, i) => (
        <details key={i} open={!item.ok && results.items.findIndex((t) => !t.ok) === i}>
          <summary>
            {item.ok ? (
              <CircleCheck className="good" size={15} />
            ) : (
              <CircleX className="bad" size={15} />
            )}
            <span>{item.name}</span>
            <span className="space" />
            <small>{item.elapsed_ms} ms</small>
            <ChevronDown size={14} />
          </summary>
          <div className="case-data">
            <Difference item={item} />
            <details>
              <summary>查看输入</summary>
              <InputOutput value={item.input} />
            </details>
            <div className="diff">
              <div>
                <b>预期输出</b>
                <InputOutput value={item.expected} />
              </div>
              <div>
                <b>{item.error ? '运行错误' : '实际输出'}</b>
                <InputOutput value={item.error || item.actual || '（无输出）'} />
              </div>
            </div>
          </div>
        </details>
      ))}
    </div>
  )
}

type Log = { type: 'run'; result: Execution; sample: number } | { type: 'test'; result: Results }
export function Lab({
  example,
  sample = 0,
  setSample,
}: {
  example?: Section
  sample?: number
  setSample?: (index: number) => void
}) {
  const { lesson, detail, draft, patch, execute, stop, busy, copy, setConfirm } = useStudio()
  const a = lesson.assignment
  const playground = !!example
  const original = example?.example || (playground ? 'console.log(input);\n' : a.starter)
  const scratch = 'scratch:' + detail.revision_id + ':' + (draft.section ?? 0)
  const initialAux = playground ? example.module : a.module
  const [scratchAux, setScratchAux] = useState(() => {
    try {
      return playground ? (sessionStorage.getItem(scratch + ':aux') ?? initialAux) : initialAux
    } catch {
      return initialAux
    }
  })
  const [practice, setPractice] = useState(() => {
    try {
      return playground ? (sessionStorage.getItem(scratch) ?? original) : original
    } catch {
      return original
    }
  })
  const [aux, setAux] = useState(false)
  const [log, setLog] = useState<Log>()
  const [old, setOld] = useState(false)
  const [big, setBig] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const runVersion = useRef(0)
  const consoleBox = useRef<HTMLDivElement>(null)
  const code = playground ? practice : draft.code
  const module = playground ? scratchAux : draft.module
  const filename = playground ? 'example.js' : a.filename
  const change = (value: string) => {
    if (value === (aux ? module : code)) return
    if (playground) {
      if (aux) setScratchAux(value)
      else setPractice(value)
      try {
        sessionStorage.setItem(scratch + (aux ? ':aux' : ''), value)
      } catch {
        /* still available while mounted */
      }
    } else if (aux) patch({ module: value })
    else patch({ code: value })
    runVersion.current += 1
    setOld(true)
  }
  const run = async (all = false) => {
    const snapshot = runVersion.current
    const result = all
      ? await execute<Results>('test', { code, module, revision_id: detail.revision_id })
      : await execute<Execution>('run', { code, module, filename, input: a.cases[sample].input })
    if (!result) return
    setOld(snapshot !== runVersion.current)
    if ('items' in result) {
      setLog({ type: 'test', result })
      setExpanded(result.passed !== result.total)
    } else setLog({ type: 'run', result, sample })
    if (consoleBox.current) consoleBox.current.scrollTop = 0
  }
  const reset = () =>
    setConfirm({
      title: '恢复初始代码？',
      body: '当前文件的修改将被初始内容替换。已提交的作业和其他文件不受影响。',
      accept: '恢复初始代码',
      action: () => {
        change(aux ? initialAux : original)
        setLog(undefined)
      },
    })
  const success = log?.type === 'test' && log.result.passed === log.result.total
  const showTests = !playground
  return (
    <div
      className={'lab ' + (big ? 'full ' : '') + (expanded ? 'expanded' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setBig(false)
      }}
    >
      <div className="lab-head">
        <button className={'file ' + (!aux ? 'selected' : '')} onClick={() => setAux(false)}>
          <i>JS</i>
          {filename}
        </button>
        {initialAux && (
          <button className={'file ' + (aux ? 'selected' : '')} onClick={() => setAux(true)}>
            <i>JS</i>tools.js
          </button>
        )}
        <div className="space" />
        <button
          aria-label="复制代码"
          title="复制代码"
          className="icon"
          onClick={() => void copy(aux ? module : code)}
        >
          <Copy />
        </button>
        <button aria-label="重置代码" title="恢复当前文件的初始内容" className="icon" onClick={reset}>
          <RotateCcw />
        </button>
        <button
          aria-label={big ? '退出专注模式' : '专注模式'}
          title={big ? '退出专注模式 (Esc)' : '专注模式'}
          className="icon"
          onClick={() => setBig(!big)}
        >
          {big ? <Minimize /> : <Fullscreen />}
        </button>
      </div>
      <div className="editor-area">
        <Editor
          name={aux ? 'tools.js' : filename}
          value={aux ? module : code}
          change={change}
          onRun={() => void run()}
          onTest={showTests ? () => void run(true) : undefined}
        />
      </div>
      <div className="lab-actions">
        {playground ? (
          <span className="lab-desc">
            <FlaskConical size={15} />
            独立实验区
          </span>
        ) : (
          <label className="sample-select">
            <select aria-label="样例输入" value={sample} onChange={(e) => setSample?.(+e.target.value)}>
              {a.cases.map((item, n) => (
                <option key={n} value={n}>
                  样例 {n + 1} · {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="space" />
        {busy ? (
          <button className="stop" onClick={stop}>
            <Square size={12} fill="currentColor" />
            停止
          </button>
        ) : (
          <>
            {showTests && (
              <button
                data-testid="check"
                className="lab-test"
                onClick={() => void run(true)}
                title="检查全部用例  Ctrl + Shift + Enter"
              >
                <ListChecks size={16} />
                全部测试
              </button>
            )}
            <button
              data-testid="run"
              className="run"
              onClick={() => void run()}
              title="运行  Ctrl + Enter"
            >
              <Play size={14} fill="currentColor" />
              {playground ? '运行示例' : '运行'}
              {playground && <kbd>Ctrl ↵</kbd>}
            </button>
          </>
        )}
      </div>
      <div className="output-title">
        <Terminal size={15} /> {log?.type === 'test' ? '测试结果' : '运行输出'}
        {busy ? (
          <LoaderCircle className="spin" size={14} />
        ) : log?.type === 'test' ? (
          <span data-testid="pass-count" className={success ? 'good' : 'bad'}>
            {log.result.passed}/{log.result.total} 通过
          </span>
        ) : log?.type === 'run' ? (
          <span className={log.result.error ? 'bad' : 'good'}>
            {log.result.error ? '运行出错' : '完成'} · {log.result.elapsed_ms} ms
          </span>
        ) : null}
        {log && (old || (log.type === 'run' && sample !== log.sample)) && <small>结果待更新</small>}
        <div className="space" />
        {log?.type === 'run' && (
          <button
            className="icon"
            aria-label="复制输出"
            onClick={() => void copy(log.result.error || log.result.output)}
          >
            <Copy />
          </button>
        )}
        <button
          className="icon"
          aria-label={expanded ? '收起输出' : '展开输出'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown /> : <ChevronUp />}
        </button>
      </div>
      <div className="output" ref={consoleBox} data-testid="console" aria-live="polite">
        {busy ? (
          <span className="muted">正在本机运行…</span>
        ) : !log ? (
          <div className="waiting">
            <span>›</span> 按 Ctrl + Enter 或点击运行，查看输出
          </div>
        ) : log.type === 'test' ? (
          <TestResults results={log.result} />
        ) : (
          <>
            {!playground && (
              <details className="run-input">
                <summary>
                  样例 {log.sample + 1} · {a.cases[log.sample].name}　查看输入
                </summary>
                <InputOutput value={a.cases[log.sample].input} />
              </details>
            )}
            {log.result.error && log.result.output && <pre>{log.result.output}</pre>}
            <pre className={log.result.error ? 'bad' : ''}>
              {log.result.error || log.result.output || '执行完成，没有控制台输出。'}
            </pre>
          </>
        )}
      </div>
    </div>
  )
}

export function Assignment() {
  const { lesson, draft, busy, detail, submit, tab, patch, latest, setConfirm } = useStudio()
  const a = lesson.assignment
  const score = getScore(draft, lesson.quiz)
  const complete = draft.checked && draft.answers.every((n) => n >= 0)
  const ready = complete && !!draft.explanation.trim() && !!draft.code.trim() && !busy
  const [input, setInput] = useState(0)
  const confirm = () =>
    setConfirm({
      title: latest ? '提交新的作业版本？' : '确认提交这份作业？',
      body:
        (score < lesson.pass_score ? '自测尚未达标，仍可提交并请求指导。' : '') +
        '将重新测试并保存代码、答卷和解题说明。私人笔记不会提交。提交后可复制请求，请 AI 批改。',
      accept: '确认提交',
      action: () => void submit(),
    })
  return (
    <div className="split work-view">
      <div className="panel problem">
        <div className="reader">
          <div className="section-meta">
            <FileCode2 size={17} />
            {a.filename}
            <i /> {a.cases.length} 个用例
          </div>
          <h2>编程任务</h2>
          <Text body={a.brief} />
          <div className="example-case">
            <label>
              样例
              <select
                aria-label="查看预期输出"
                value={input}
                onChange={(e) => setInput(+e.target.value)}
              >
                {a.cases.map((item, n) => (
                  <option key={n} value={n}>
                    {two(n + 1)} · {item.name}
                  </option>
                ))}
              </select>
            </label>
            <details open>
              <summary>
                输入 <code>input</code> / <code>device</code>
              </summary>
              <InputOutput value={a.cases[input].input} />
            </details>
            <details open>
              <summary>预期输出</summary>
              <InputOutput value={a.cases[input].expected} />
            </details>
          </div>
          <details className="criteria">
            <summary>验收标准 · {a.rubric.length} 项</summary>
            <ol>
              {a.rubric.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ol>
          </details>
          {detail.practice.map((p) => (
            <div className="hint" key={p.id}>
              <Info size={17} />
              <div>
                <b>补习 · {p.title}</b>
                <Text body={p.prompt} />
                {p.hint && (
                  <details>
                    <summary>查看提示</summary>
                    {p.hint}
                  </details>
                )}
              </div>
            </div>
          ))}
          <label className="explanation">
            <strong>解题说明</strong>
            <span>{a.explain}</span>
            <textarea
              value={draft.explanation}
              aria-label="解题说明"
              data-testid="explanation"
              rows={4}
              placeholder="用自己的话写下判断依据和关键边界…"
              onChange={(e) => patch({ explanation: e.target.value })}
            />
          </label>
        </div>
        <div className="foot row">
          {!complete ? (
            <button className="link" onClick={() => tab('quiz')}>
              先完成自测
              <ArrowRight size={15} />
            </button>
          ) : !draft.explanation.trim() ? (
            <button
              className="link"
              onClick={() =>
                document.querySelector<HTMLTextAreaElement>('.explanation textarea')?.focus()
              }
            >
              补充解题说明
              <ArrowRight size={15} />
            </button>
          ) : (
            <button className="link quiet" onClick={() => tab('quiz')}>
              <Check size={15} />
              自测 {score} 分
            </button>
          )}
          <div className="space" />
          <button className="btn primary" data-testid="submit" disabled={!ready} onClick={confirm}>
            <Send size={15} />
            {latest ? '重新提交' : '提交作业'}
          </button>
        </div>
      </div>
      <Lab sample={input} setSample={setInput} />
    </div>
  )
}
