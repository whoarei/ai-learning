import { useEffect, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  ChevronsUpDown,
  Check,
  CheckCheck,
  CircleDashed,
  CircleArrowDown,
  ClipboardCheck,
  Clock3,
  CloudOff,
  Library,
  Code2,
  FileCheck2,
  HardDrive,
  History,
  KeyRound,
  Keyboard,
  LoaderCircle,
  Menu,
  NotepadText,
  RotateCcw,
  X,
} from 'lucide-react'
import mark from '../../../design/mark.svg'
import { type Stage, type Status, statusNames, two } from './api'
import { WorkspaceContext, useController, useStudio } from './workspace'
import { Reading, Quiz } from './Lesson'
import { Assignment } from './Lab'
import { Feedback } from './Feedback'
import { Panels, Modal } from './Panels'

function Step({ number, status }: { number: number; status: Status }) {
  const Tag =
    status === 'passed'
      ? Check
      : status === 'pending'
        ? Clock3
        : status === 'revise'
          ? RotateCcw
          : status === 'unpublished'
            ? CircleDashed
            : null
  return <span className={'step ' + status}>{Tag ? <Tag size={15} /> : two(number)}</span>
}
function Sidebar({ hide }: { hide: () => void }) {
  const { catalog, course, chapter, open, setPanel, updates } = useStudio()
  const total = course.lessons.length
  return (
    <aside className="side">
      <div className="brand">
        <img src={mark} width={37} height={37} alt="" />
        <span>
          Learning <b>Studio</b>
        </span>
        <button className="mobile-icon" aria-label="收起目录" onClick={hide}>
          <X />
        </button>
      </div>
      <button
        className="course-switch"
        onClick={() => setPanel('courses')}
        aria-label="切换与管理课程"
        title={course.goal}
      >
        <span className="jsbadge">JS</span>
        <strong>{course.title}</strong>
        <ChevronsUpDown size={15} />
      </button>
      <div className="progress-block">
        <div>
          <span>学习进度</span>
          <b>
            {course.passed}
            <span> / {total} 章</span>
          </b>
        </div>
        <div
          className="rail"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={course.passed}
          aria-label="已通过章节"
        >
          {course.lessons.map((l) => (
            <i key={l.lesson_id} className={l.status} />
          ))}
        </div>
      </div>
      <div className="dir-label">课程目录</div>
      <nav aria-label="课程目录">
        {course.lessons.map((l) => (
          <button
            key={l.lesson_id}
            data-testid={'lesson-' + l.position}
            title={l.title + ' · ' + statusNames[l.status]}
            aria-current={l.lesson_id === chapter.lesson_id ? 'step' : undefined}
            disabled={!l.revision_id}
            onClick={() => {
              hide()
              if (l.lesson_id !== chapter.lesson_id) void open(l.lesson_id)
            }}
          >
            <Step number={l.position} status={l.status} />
            <span className="chap-name">{l.title}</span>
            <span className="sr">{statusNames[l.status]}</span>
          </button>
        ))}
      </nav>
      <div className="side-bottom">
        <button data-testid="open-hub" onClick={() => setPanel('hub')}>
          <Library />
          课程中心
        </button>
        <button onClick={() => setPanel('report')}>
          <History />
          学习记录
          {catalog.courses.some((c) => c.lessons.some((l) => l.status === 'pending')) && (
            <span className="pending-dot" />
          )}
        </button>
        <button onClick={() => setPanel('ai')}>
          <KeyRound />
          AI 连接
          <span className={'tag-small ' + (course.grant.read ? 'yes' : '')}>
            {course.grant.read ? '已授权' : '未授权'}
          </span>
        </button>
        <button onClick={() => setPanel('help')}>
          <Keyboard />
          使用指南
        </button>
        <button data-testid="open-updates" onClick={() => setPanel('updates')}>
          <CircleArrowDown />
          应用更新
          {updates.offer && <span className="tag-small yes">有新版本</span>}
        </button>
      </div>
    </aside>
  )
}
const tabs = [
  ['read', '教材', BookOpen],
  ['quiz', '自测', ClipboardCheck],
  ['work', '编程作业', Code2],
  ['review', '批改反馈', FileCheck2],
] as const
function Workspace() {
  const {
    detail,
    course,
    chapter,
    busy,
    catalog,
    draft,
    tab,
    phase,
    flush,
    fail,
    transition,
    notify,
    setPanel,
    panel,
    confirm,
    setConfirm,
    open,
  } = useStudio()
  const [mobile, setMobile] = useState(false)
  useEffect(() => {
    if (panel) setMobile(false)
  }, [panel])
  const go = (section: Stage) => {
    if (busy) {
      notify('请等待当前任务完成，或先停止运行。')
      return
    }
    tab(section)
  }
  const SaveIcon =
    phase === 'failed'
      ? AlertCircle
      : phase === 'writing'
        ? LoaderCircle
        : phase === 'saved'
          ? CheckCheck
          : HardDrive
  const quizCount = draft.answers.filter((a) => a >= 0).length
  return (
    <div className={'workspace ' + (mobile ? 'show-menu' : '')}>
      {mobile && (
        <button aria-label="关闭目录" className="menu-cover" onClick={() => setMobile(false)} />
      )}
      <Sidebar hide={() => setMobile(false)} />
      <main className="workspace-main">
        <header className="heading">
          <div className="head-row">
            <button className="mobile-icon" onClick={() => setMobile(true)} aria-label="展开目录">
              <Menu />
            </button>
            <div className="title-block">
              <div className="kicker">
                <span>{course.title}</span>
                <span className="divider">/</span>
                <span>DAY {two(chapter.position)}</span>
              </div>
              <h1>{chapter.title}</h1>
            </div>
            <span className={'status ' + chapter.status}>{statusNames[chapter.status]}</span>
            <div className="space" />
            <button
              className={'save-state ' + phase}
              title="立即保存  Ctrl + S"
              onClick={() =>
                void flush()
                  .then(() => notify('已保存到本机'))
                  .catch(fail)
              }
            >
              <SaveIcon size={15} className={phase === 'writing' ? 'spin' : ''} />
              <span>
                {
                  { idle: '本地学习', saved: '已保存', writing: '保存中', failed: '保存失败，重试' }[
                    phase
                  ]
                }
              </span>
            </button>
            <button
              className={'btn notes-btn ' + (draft.note ? 'with-note' : '')}
              onClick={() => setPanel('notes')}
            >
              <NotepadText size={17} />
              笔记
            </button>
          </div>
          <div className="underbar">
            <nav className="stages" aria-label="学习阶段">
              {tabs.map(([key, label, Icon]) => (
                <button
                  type="button"
                  data-testid={'tab-' + key}
                  key={key}
                  aria-current={draft.tab === key ? 'page' : undefined}
                  onClick={() => go(key)}
                >
                  <Icon size={17} />
                  {label}
                  {key === 'quiz' && (
                    <small>
                      {quizCount}/{draft.answers.length}
                    </small>
                  )}
                  {key === 'review' && chapter.status === 'pending' && <i className="pending-dot" />}
                </button>
              ))}
            </nav>
            <div className="space" />
            {detail.versions.length > 1 ? (
              <label className="version">
                教材
                <select
                  value={detail.revision_id}
                  aria-label="教材版本"
                  onChange={(e) => {
                    const rid = e.target.value
                    setConfirm({
                      title: '切换教材版本？',
                      body: '各版本的学习进度、草稿和提交分别保存，切换后仍可随时查看旧记录。',
                      accept: '切换版本',
                      action: () => void open(detail.lesson_id, rid),
                    })
                  }}
                >
                  {detail.versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.version}
                      {v.id === detail.latest_id ? ' · 最新' : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="time">
                <Clock3 size={15} />约 {detail.content.minutes} 分钟
              </span>
            )}
          </div>
        </header>
        {!catalog.runner_ready && (
          <div className="warning-line">
            未找到运行器，请将 learning-runner.exe 放到桌面程序旁。教材与笔记仍可使用。
          </div>
        )}
        {detail.latest_id !== detail.revision_id && (
          <div className="warning-line">本章已发布新教材，可在右上角切换版本。旧版记录会保留。</div>
        )}
        <div className="stage" key={detail.revision_id} aria-busy={transition} inert={transition}>
          {draft.tab === 'read' && <Reading />}
          {draft.tab === 'quiz' && <Quiz />}
          {draft.tab === 'work' && <Assignment />}
          {draft.tab === 'review' && <Feedback />}
        </div>
      </main>
      {panel && <Panels />}
      {confirm && (
        <Modal title={confirm.title} close={() => setConfirm(undefined)} compact>
          <p>{confirm.body}</p>
          <div className="row right">
            <button className="btn" onClick={() => setConfirm(undefined)}>
              取消
            </button>
            <button
              className="btn primary"
              data-testid="confirm"
              onClick={() => {
                setConfirm(undefined)
                confirm.action()
              }}
            >
              {confirm.accept}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function App() {
  const state = useController()
  const { catalog, detail, toast } = state
  return (
    <>
      {state.fatal ? (
        <div className="splash">
          <CloudOff size={34} />
          <h1>暂时无法打开学习库</h1>
          <p>{state.fatal}</p>
          <button className="btn primary" onClick={() => void state.start()}>
            重试
          </button>
        </div>
      ) : !catalog || !detail ? (
        <div className="splash">
          <img src={mark} width={60} />
          <h1>Learning Studio</h1>
          <div className="row">
            <LoaderCircle className="spin" />
            正在加载本地课程
          </div>
        </div>
      ) : (
        <WorkspaceContext.Provider value={{ ...state, catalog, detail }}>
          <Workspace />
        </WorkspaceContext.Provider>
      )}
      {toast && !state.panel && !state.confirm && (
        <div role={toast.bad ? 'alert' : 'status'} className={'toast ' + (toast.bad ? 'error' : '')}>
          {toast.bad ? <AlertCircle size={17} /> : <Check size={17} />}
          {toast.message}
        </div>
      )}
    </>
  )
}
