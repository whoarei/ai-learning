import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  FilePlus2,
  KeyRound,
  MessageCircle,
  NotebookPen,
  X,
} from 'lucide-react'
import { command, exportRecord, manifest, statusNames, two, type Grant } from './api'
import { useStudio } from './workspace'

export function Modal({
  title,
  children,
  close,
  compact = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  compact?: boolean
}) {
  const { toast } = useStudio()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={compact ? 'compact' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <header>
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label="关闭">
            <X />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {toast && <div className={'modal-notice ' + (toast.bad ? 'bad' : '')}>{toast.message}</div>}
      </div>
    </dialog>
  )
}

function Courses() {
  const { catalog, course, notify, fail, open, refresh } = useStudio()
  const file = useRef<HTMLInputElement>(null)
  const [upload, setUpload] = useState(false)
  const importPack = async (f: File) => {
    setUpload(true)
    try {
      if (f.size > 16 * 1024 * 1024) throw new Error('课程文件超过 16 MiB。')
      let pack: unknown
      try {
        pack = JSON.parse((await f.text()).replace(/^\uFEFF/, ''))
      } catch {
        throw new Error('请导入 JSON 格式的课程包。')
      }
      const result = await command<{ course_id: string }>('import', { pack })
      await refresh()
      const next = (await command<typeof catalog>('catalog')).courses.find(
        (c) => c.course_id === result.course_id,
      )!
      await open(next.lessons[0].lesson_id)
      notify('新课程已导入，默认仅本机可见。')
    } catch (e) {
      fail(e)
    } finally {
      setUpload(false)
    }
  }
  const exportCourse = async () => {
    try {
      if (await exportRecord('course', course.course_id)) notify('已导出最新教材、题库与用例。')
    } catch (e) {
      fail(e)
    }
  }
  return (
    <>
      <div className="course-list">
        {catalog.courses.map((item) => {
          const selected = course.course_id === item.course_id
          const target =
            item.lessons.find((l) => l.revision_id && l.status !== 'passed') ??
            item.lessons.find((l) => l.revision_id)
          return (
            <button
              key={item.course_id}
              className={selected ? 'current' : ''}
              disabled={!target}
              onClick={() => target && void open(target.lesson_id)}
            >
              <span className="jsbadge">JS</span>
              <div>
                <strong>{item.title}</strong>
                <p>{item.goal}</p>
                <small>
                  {item.passed} / {item.lessons.length} 已通过 ·{' '}
                  {target ? (selected ? '当前课程' : '打开课程') : '待发布正文'}
                </small>
              </div>
              <ChevronRight />
            </button>
          )
        })}
      </div>
      <input
        hidden
        type="file"
        ref={file}
        accept=".json,application/json"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void importPack(f)
          e.target.value = ''
        }}
      />
      <div className="row wrap">
        <button className="btn primary" disabled={upload} onClick={() => file.current?.click()}>
          <FilePlus2 size={16} />
          导入课程
        </button>
        <button className="btn" onClick={() => void exportCourse()}>
          <Download size={16} />
          导出当前课程
        </button>
      </div>
      <p className="small-info">
        课程包采用 JSON 格式，只包含教材、示例、练习及评分规则。导入会创建独立的课程，不会覆盖已有进度。
      </p>
    </>
  )
}
function Report() {
  const { course, open, detail, tab, setPanel } = useStudio()
  const submitted = course.lessons.filter((l) => l.submission_id)
  const mean = submitted.length
    ? Math.floor(submitted.reduce((s, l) => s + (l.score ?? 0), 0) / submitted.length)
    : null
  return (
    <div data-testid="report">
      <h3>{course.title}</h3>
      <div className="summary-metrics">
        <div>
          <span>已通过</span>
          <strong>
            {course.passed}
            <small> / {course.lessons.length}</small>
          </strong>
        </div>
        <div>
          <span>自测平均分</span>
          <strong>{mean ?? '—'}</strong>
        </div>
        <div>
          <span>待批改</span>
          <strong>{course.lessons.filter((l) => l.status === 'pending').length}</strong>
        </div>
      </div>
      {course.passed === course.lessons.length && (
        <div className="tip">
          <CheckCircle2 />
          整门课程已通过，所有提交和评语仍保存在本机。
        </div>
      )}
      <div className="report-list">
        {course.lessons.map((l) => (
          <button
            key={l.lesson_id}
            disabled={!l.revision_id}
            onClick={async () => {
              if (detail.lesson_id !== l.lesson_id) await open(l.lesson_id)
              setPanel(null)
              if (l.submission_id) tab('review')
            }}
          >
            <div className="row">
              <b>{two(l.position)}</b>
              <strong>{l.title}</strong>
              <div className="space" />
              {l.score !== null && <small>{l.score} 分</small>}
              <span className={'status ' + l.status}>{statusNames[l.status]}</span>
              <ChevronRight size={16} />
            </div>
            {l.suggestion && <p>{l.suggestion}</p>}
          </button>
        ))}
      </div>
      <p className="small-info">
        按各章当前学习版本的最后一次提交统计。平均分只包含已提交的章节。点击章节可查看历次批改与错题。
      </p>
    </div>
  )
}
function Notes() {
  const { chapter, patch, draft, phase, flush, setPanel, fail } = useStudio()
  return (
    <>
      <div className="row notes-label">
        <NotebookPen size={17} />
        {chapter.title}
      </div>
      <textarea
        data-testid="notes"
        placeholder="记下容易忘的语法、还没想通的地方，或者下一次实验的想法…"
        value={draft.note}
        onChange={(e) => patch({ note: e.target.value })}
        autoFocus
        className="notes-area"
        aria-label="私人笔记"
      />
      <div className="row">
        <span className="small-info">
          {phase === 'writing'
            ? '保存中…'
            : phase === 'failed'
              ? '保存失败'
              : '仅本机可见，不会提交给 AI'}
        </span>
        <div className="space" />
        <button
          className="btn primary"
          onClick={() =>
            void flush()
              .then(() => setPanel(null))
              .catch(fail)
          }
        >
          完成
        </button>
      </div>
    </>
  )
}

function Switch({
  title,
  desc,
  value,
  update,
  id,
  disabled = false,
}: {
  title: string
  desc: string
  value: boolean
  update: (v: boolean) => void
  id: string
  disabled?: boolean
}) {
  return (
    <div className="toggle-row">
      <div>
        <b>{title}</b>
        <p>{desc}</p>
      </div>
      <button
        type="button"
        role="switch"
        data-testid={'grant-' + id}
        aria-label={title}
        disabled={disabled}
        aria-checked={value}
        onClick={() => update(!value)}
      >
        <span />
      </button>
    </div>
  )
}

function AI() {
  const { course, catalog, copy, fail, refresh } = useStudio()
  const [format, setFormat] = useState<'json' | 'toml'>('json')
  const [saving, setSaving] = useState(false)
  const { grant } = course
  const update = async (changes: Partial<Grant> | boolean) => {
    setSaving(true)
    try {
      if (typeof changes === 'boolean') await command('allow_create', { enabled: changes })
      else await command('share', { course_id: course.course_id, grant: { ...grant, ...changes } })
      await refresh()
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }
  const config = manifest(catalog)
  const code =
    format === 'json'
      ? JSON.stringify({ mcpServers: { 'learning-studio': config } }, null, 2)
      : '[mcp_servers.learning-studio]\ncommand = ' +
        JSON.stringify(config.command) +
        '\n\n[mcp_servers.learning-studio.env]\nSTUDIO_DATA_DIR = ' +
        JSON.stringify(config.env.STUDIO_DATA_DIR)
  return (
    <>
      <h3>
        <KeyRound size={17} />
        {course.title}
      </h3>
      <p>
        以下权限适用于接入这份本地学习库的所有 MCP 客户端。私人笔记与未提交的草稿始终不通过 MCP 提供。
      </p>
      <div className="switches">
        <Switch
          id="read"
          value={grant.read}
          disabled={saving}
          title="读取本课与已提交作业"
          desc="可读取本课内容、学习进度、作答、源码与评语。关闭后同时撤销批改和备课。"
          update={(v) => void update(v ? { read: true } : { read: false, assess: false, teach: false })}
        />
        <Switch
          id="assess"
          value={grant.assess}
          disabled={saving || !grant.read}
          title="写入作业评估"
          desc="允许 AI 批改已提交作业并给出建议。每次提交仅保留一份正式评估。"
          update={(v) => void update({ assess: v })}
        />
        <Switch
          id="teach"
          value={grant.teach}
          disabled={saving || !grant.read}
          title="更新教材与追加补习题"
          desc="可以发布新版本。已开始学习的章节由你决定何时切换版本。"
          update={(v) => void update({ teach: v })}
        />
        <Switch
          id="create"
          value={catalog.can_create}
          disabled={saving}
          title="允许新建课程"
          desc="全局开关。由 AI 创建的新课程自动允许读取、备课和批改，已有课程授权不变。"
          update={(v) => void update(v)}
        />
      </div>
      <div className="config-header row">
        <h3>接入本地 MCP 服务</h3>
        <div className="space" />
        <div className="segments">
          <button className={format === 'json' ? 'on' : ''} onClick={() => setFormat('json')}>
            JSON
          </button>
          <button className={format === 'toml' ? 'on' : ''} onClick={() => setFormat('toml')}>
            Codex
          </button>
        </div>
      </div>
      {!catalog.mcp_ready && <p className="bad">没有找到 learning-mcp.exe，请检查程序目录。</p>}
      <p>
        将下方配置加入支持本地 stdio 的 AI
        客户端，再按该客户端的方式重新加载服务。开关仅控制授权，无法表示连接是否已建立。
      </p>
      <pre className="snippet" data-testid="mcp-config">
        {code}
      </pre>
      <div className="row wrap">
        <button className="btn primary" onClick={() => void copy(code, '配置已复制')}>
          <Copy size={15} />
          复制配置
        </button>
        <button
          className="btn"
          onClick={() =>
            void copy('请调用 learning-studio 的 get_learning_context，告诉我哪些章节待批改，暂时只读。')
          }
        >
          <MessageCircle size={15} />
          复制验证请求
        </button>
      </div>
      <p className="small-info">
        如果客户端使用云端模型，已读取的课程和作业可能会发送至该服务。撤销授权对后续访问生效。
      </p>
    </>
  )
}
function Help() {
  const { catalog } = useStudio()
  return (
    <>
      <h3>从第一章开始</h3>
      <ol className="guide">
        <li>边读教材边修改右侧示例，示例与作业的代码相互独立。</li>
        <li>答完自测并核对解析。每章的通过分数由该章教材规定。</li>
        <li>打开编程作业，选一组输入运行。检查全部用例后写下解题说明，再提交。</li>
        <li>
          在「AI 连接」授权并配置客户端。复制反馈页的批改请求发给
          AI，评语会自动显示。离线时可以继续学习。
        </li>
      </ol>
      <h3>快捷键</h3>
      {[
        ['Ctrl + Enter', '运行当前编辑器中的代码'],
        ['Ctrl + Shift + Enter', '检查作业的全部用例'],
        ['A–F / 1–6', '选择自测答案，左右方向键切题'],
        ['Ctrl + S', '保存本章草稿和私人笔记'],
        ['Esc', '关闭对话框，或在编辑器中退出专注模式'],
      ].map(([k, t]) => (
        <div key={k} className="shortcut">
          <kbd>{k}</kbd>
          <span>{t}</span>
        </div>
      ))}
      <p>
        实验支持 JavaScript、Promise、顶层 await 和本课虚拟模块。没有浏览器 DOM、Node.js
        系统接口、真实网络请求或定时器。每次运行使用独立环境。
      </p>
      <h3>数据目录</h3>
      <pre className="snippet">{catalog.data_dir}</pre>
      <p>
        关闭程序和 MCP 客户端后，备份此目录中的 study.sqlite3 即可保存学习记录。课程包不包括个人进度。
      </p>
    </>
  )
}
export function Panels() {
  const { panel, setPanel } = useStudio()
  if (!panel) return null
  const [title, component] = (
    {
      courses: ['我的课程', <Courses />],
      notes: ['私人笔记', <Notes />],
      ai: ['AI 连接', <AI />],
      report: ['学习记录', <Report />],
      help: ['使用指南', <Help />],
    } as const
  )[panel]
  return (
    <Modal title={title} close={() => setPanel(null)}>
      {component}
    </Modal>
  )
}
