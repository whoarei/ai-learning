import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudDownload,
  CloudUpload,
  Download,
  History,
  Info,
  Layers3,
  Library,
  Link2,
  LoaderCircle,
  RefreshCw,
  Search,
  Settings2,
  Unplug,
  Upload,
} from 'lucide-react'
import {
  compareVersions,
  displayDate,
  matchesCourse,
  prettySize,
  proposeVersion,
  versionPattern,
  type RemoteCourse,
  type CourseDetails,
  type HubIdentity,
} from '@learning/course'
import { command, msg } from './api'
import { Modal } from './Modal'
import { useStudio } from './workspace'
import './hub.css'

type Connection = HubIdentity & { url: string; remembered: boolean }
type Binding = { local_id: string; remote_id: string; changed: boolean; version: string; sha256: string }
type Catalog = { connection: Connection; courses: RemoteCourse[]; links: Binding[] }
type Screen = 'browse' | 'upload' | 'settings' | 'detail'
type Install = {
  action: 'installed' | 'updated' | 'linked' | 'unchanged'
  course_id: string
  version: string
  added: number
  updated: number
  pinned: number
}
const op = <T,>(op: string, data: Record<string, unknown> = {}) =>
  command<T>('hub', { request: { op, ...data } })
const message = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : ''
const labelFor = (link?: Binding, c?: RemoteCourse) =>
  !link ? '下载' : c && compareVersions(c.version, link.version) > 0 ? '更新' : '已安装'

export function HubPanel() {
  const { catalog, course, refresh, open, flush, setPanel, setConfirm, notify } = useStudio()
  const [screen, setScreen] = useState<Screen>('browse')
  const [connection, setConnection] = useState<Connection | null>(null)
  const [index, setIndex] = useState<Catalog>()
  const [url, setUrl] = useState('http://127.0.0.1:8787')
  const [token, setToken] = useState('')
  const [details, setDetails] = useState<CourseDetails>()
  const [text, setText] = useState('')
  const [category, setCategory] = useState('')
  const [filter, setFilter] = useState<'all' | 'new' | 'installed'>('all')
  const [busy, setBusy] = useState('正在读取连接')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [local, setLocal] = useState(course.course_id)
  const [version, setVersion] = useState('1.0.0')
  const [group, setGroup] = useState('编程语言')
  const [tags, setTags] = useState('')
  const [note, setNote] = useState('')
  const categories = useMemo(() => [...new Set(index?.courses.map((r) => r.category) ?? [])], [index])
  const linkFor = (id: string) => index?.links.find((x) => x.remote_id === id)
  const candidates =
    index?.courses.filter(
      (c) =>
        matchesCourse(c, text) &&
        (!category || category === c.category) &&
        (filter === 'all' ||
          (filter === 'installed' ? !!linkFor(c.id) : labelFor(linkFor(c.id), c) === '更新')),
    ) ?? []
  const updates = index?.courses.filter((c) => labelFor(linkFor(c.id), c) === '更新').length ?? 0
  const chosen = catalog.courses.find((c) => c.course_id === local)
  const bound = index?.links.find((x) => x.local_id === local)
  const remote = index?.courses.find((c) => c.id === bound?.remote_id)
  const blocked = !!bound && (!remote?.can_publish || remote.version !== bound.version)
  const unavailable = chosen?.lessons.some((l) => !l.latest_id)
  const setupUpload = (id: string, idx = index) => {
    setLocal(id)
    const current = idx?.links.find((x) => x.local_id === id)
    const entry = idx?.courses.find((c) => c.id === current?.remote_id)
    setVersion(proposeVersion(current?.version))
    setGroup(entry?.category ?? '编程语言')
    setTags(entry?.tags.join('，') ?? '')
    setNote(current ? '' : '首次发布')
  }
  const navigate = (dest: Screen) => {
    if (busy) return
    setError('')
    setSuccess('')
    if (dest === 'upload') setupUpload(course.course_id)
    setScreen(dest)
  }
  const safe = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError('')
    setSuccess('')
    try {
      await fn()
    } catch (e) {
      if (message(e) === 'HUB_UNAUTHORIZED') {
        setIndex(undefined)
        setScreen('settings')
      }
      setError(msg(e))
    } finally {
      setBusy('')
    }
  }
  const fetchIndex = async () => {
    const data = await op<Catalog>('catalog')
    setIndex(data)
    setConnection(data.connection)
    return data
  }
  useEffect(() => {
    void safe('正在读取课程目录', async () => {
      let state: Connection | null
      try {
        state = await op<Connection | null>('state')
      } catch (e) {
        setScreen('settings')
        throw e
      }
      if (!state) {
        setScreen('settings')
        return
      }
      setConnection(state)
      setUrl(state.url)
      await fetchIndex()
    })
  }, [])
  const connect = () =>
    void safe('正在验证访问权限', async () => {
      const c = await op<Connection>('connect', { url: url.trim(), token: token.trim() })
      setToken('')
      setUrl(c.url)
      setIndex(undefined)
      setConnection(c)
      setCategory('')
      setText('')
      setFilter('all')
      setScreen('browse')
      await fetchIndex()
      setSuccess('已连接到课程中心。')
    })
  const disconnect = () =>
    setConfirm({
      title: '断开课程中心？',
      body: '移除本机保存的连接和密钥。已安装的课程、学习记录和版本对应关系都将保留。',
      accept: '确认断开',
      action: () =>
        void safe('断开连接', async () => {
          await op('disconnect')
          setConnection(null)
          setIndex(undefined)
          setDetails(undefined)
          setToken('')
          setScreen('settings')
          setSuccess('已断开连接，本地课程仍可使用。')
        }),
    })
  const show = (c: RemoteCourse) =>
    void safe('正在读取版本', async () => {
      const data = await op<CourseDetails>('detail', { remote_id: c.id })
      setDetails(data)
      setScreen('detail')
    })
  const install = (c: RemoteCourse, confirmed = false) =>
    void safe('正在校验并安装 ' + c.version, async () => {
      await flush()
      let r: Install
      try {
        r = await op<Install>('install', { remote_id: c.id, version: c.version, confirmed })
      } catch (e) {
        if (message(e) === 'HUB_LOCAL_EDITS' && !confirmed) {
          setConfirm({
            title: '发现本地教材修改',
            body: msg(e) + ' 当前学习进度和笔记将保留。',
            accept: '保留旧修订并更新',
            action: () => install(c, true),
          })
          return
        }
        throw e
      }
      await refresh()
      setIndex((prev) =>
        prev
          ? {
              ...prev,
              links: [
                ...prev.links.filter((x) => x.remote_id !== c.id),
                {
                  local_id: r.course_id,
                  remote_id: c.id,
                  version: r.version,
                  sha256: c.sha256,
                  changed: false,
                },
              ],
            }
          : prev,
      )
      setScreen('browse')
      setFilter('all')
      setSuccess(
        r.action === 'installed'
          ? '已下载「' + c.title + '」，可离线学习。'
          : r.action === 'linked'
            ? '已关联内容相同的本地课程，保留了原有进度。'
            : r.action === 'unchanged'
              ? '这门课已是最新版本。'
              : '已更新至 ' +
                r.version +
                '，修改 ' +
                r.updated +
                ' 章，新增 ' +
                r.added +
                ' 章。' +
                (r.pinned ? '已保留 ' + r.pinned + ' 个在学章节的原版本，可在教材右上角切换。' : ''),
      )
    })
  const launch = (localId: string) => {
    const l = catalog.courses.find((c) => c.course_id === localId)
    const start = l?.lessons.find((x) => x.revision_id && x.status !== 'passed') ?? l?.lessons[0]
    if (start) void open(start.lesson_id)
  }
  const publish = () =>
    void safe('正在发布 ' + version, async () => {
      await flush()
      await op('upload', {
        course_id: local,
        version: version.trim(),
        category: group.trim(),
        tags: tags
          .split(/[，,]/)
          .map((t) => t.trim())
          .filter(Boolean),
        note: note.trim(),
      })
      setScreen('browse')
      setFilter('all')
      setText('')
      setCategory('')
      await fetchIndex()
      setSuccess('已发布「' + chosen?.title + '」 ' + version + '。其他客户端刷新目录即可下载。')
    })
  const versionOK =
    versionPattern.test(version) && (!bound || compareVersions(version, bound.version) > 0)
  const close = () => (busy ? notify('正在处理，请稍候。') : setPanel(null))
  const action = (c: RemoteCourse) => {
    const link = linkFor(c.id)
    const label = labelFor(link, c)
    if (link && label === '已安装')
      return (
        <button
          className="btn"
          data-testid={'study-' + c.id}
          disabled={!!busy}
          onClick={() => launch(link.local_id)}
        >
          去学习
          <ArrowRight size={14} />
        </button>
      )
    return (
      <button
        data-testid={'install-' + c.id}
        className="btn primary"
        disabled={!!busy}
        onClick={() => install(c)}
      >
        {link ? <RefreshCw size={14} /> : <Download size={15} />}
        {label}
      </button>
    )
  }
  return (
    <Modal title="课程中心" close={close} large>
      <div className="hub">
        <div className="hub-tabs">
          <button
            disabled={!!busy || !connection}
            className={['browse', 'detail'].includes(screen) ? 'active' : ''}
            onClick={() => navigate('browse')}
          >
            <Library />
            共享课程{updates > 0 && <i>{updates}</i>}
          </button>
          <button
            data-testid="hub-upload-tab"
            disabled={!!busy || !index || connection?.role !== 'publisher'}
            title="上传需要发布权限"
            className={screen === 'upload' ? 'active' : ''}
            onClick={() => navigate('upload')}
          >
            <CloudUpload />
            上传课程
          </button>
          <button
            data-testid="hub-settings"
            disabled={!!busy}
            className={screen === 'settings' ? 'active' : ''}
            onClick={() => navigate('settings')}
          >
            <Settings2 />
            连接设置
          </button>
          <div className="space" />
          {connection && (
            <span title={connection.url} className="hub-account">
              {connection.name} · {connection.role === 'publisher' ? '可发布' : '只读'}
            </span>
          )}
        </div>
        {busy && (
          <div role="status" className="hub-notice">
            <LoaderCircle size={16} className="spin" />
            {busy}…
          </div>
        )}
        {error && (
          <div role="alert" className="hub-notice error">
            <Info size={17} />
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="hub-notice" data-testid="hub-success">
            <CheckCircle2 size={17} />
            {success}
          </div>
        )}
        {screen === 'settings' && (
          <div className="hub-config">
            <section className="hub-form">
              <h3>
                <Link2 size={18} />
                {connection ? '管理已保存的连接' : '连接 Learning Hub'}
              </h3>
              <label>
                课程中心地址
                <input
                  type="url"
                  data-testid="hub-url"
                  value={url}
                  placeholder="https://learn.example.org"
                  onChange={(e) => setUrl(e.target.value)}
                />
              </label>
              <label>
                客户端访问密钥
                <input
                  type="password"
                  autoComplete="off"
                  data-testid="hub-token"
                  value={token}
                  placeholder={connection ? '更新地址或切换身份时重新填写' : 'lh_…'}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
              <div className="row">
                <button
                  className="btn primary"
                  data-testid="hub-connect"
                  disabled={!!busy || !token.trim() || !url.trim()}
                  onClick={connect}
                >
                  <Check size={15} />
                  验证并连接
                </button>
                {connection && (
                  <button className="btn" disabled={!!busy} onClick={disconnect}>
                    <Unplug size={15} />
                    断开连接
                  </button>
                )}
              </div>
            </section>
            <aside className="hub-about">
              <CloudDownload size={28} />
              <h3>让多台电脑共享课程</h3>
              <p>
                在管理后台的「客户端密钥」中创建独立密钥。只读密钥可下载课程，发布密钥还能上传和维护自己的课程。
              </p>
              <p>
                仅本机回环地址允许 HTTP。跨设备请填写 HTTPS 地址。Windows
                使用当前系统账号保护已保存的密钥。
              </p>
              <p>笔记、答案、提交、成绩和 AI 授权都留在这台电脑。</p>
            </aside>
          </div>
        )}
        {screen === 'browse' && connection && (
          <>
            <div className="hub-tools">
              <label className="hub-search">
                <Search size={16} />
                <input
                  type="search"
                  value={text}
                  aria-label="查找共享课程"
                  placeholder="搜索课程、标签或简介"
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <select
                value={category}
                aria-label="按分类筛选"
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">全部分类</option>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                value={filter}
                aria-label="按安装状态筛选"
                onChange={(e) => setFilter(e.target.value as typeof filter)}
              >
                <option value="all">全部状态</option>
                <option value="installed">已安装</option>
                <option value="new">可更新</option>
              </select>
              <button
                data-testid="hub-refresh"
                className="btn"
                disabled={!!busy}
                onClick={() =>
                  void safe('正在刷新', async () => {
                    await fetchIndex()
                    setSuccess('已刷新共享目录。')
                  })
                }
              >
                <RefreshCw size={15} />
                检查更新
              </button>
            </div>
            {!candidates.length && !busy && (
              <div className="hub-empty">
                <Library />
                <b>
                  {!index
                    ? '暂时无法获取目录'
                    : index.courses.length
                      ? '没有符合条件的课程'
                      : '还没有已上架课程'}
                </b>
                {connection.role === 'publisher' && index && !index.courses.length ? (
                  <button className="link" onClick={() => navigate('upload')}>
                    上传本地课程
                    <ChevronRight size={16} />
                  </button>
                ) : (
                  <span>已安装的课程可从左上角「我的课程」打开。</span>
                )}
              </div>
            )}
            <div className="hub-list">
              {candidates.map((c) => {
                const link = linkFor(c.id)
                return (
                  <article className="hub-card" data-testid={'remote-' + c.id} key={c.id}>
                    <div className="hub-icon">
                      <BookOpen size={22} />
                    </div>
                    <div className="hub-info">
                      <div className="hub-title">
                        <b>{c.title}</b>
                        <span>v{c.version}</span>
                        {link && (
                          <span className={labelFor(link, c) === '更新' ? 'upgrade' : 'local'}>
                            {labelFor(link, c) === '更新' ? '可更新 · 本地 ' + link.version : '已安装'}
                          </span>
                        )}
                        {link?.changed && <span className="upgrade">有本地改动</span>}
                      </div>
                      <p>{c.goal}</p>
                      <small>
                        {c.category}　·　{c.lesson_count} 章　·　{c.question_count} 题　·　
                        {prettySize(c.bytes)}　{c.tags.map((tag) => '#' + tag).join(' ')}
                      </small>
                    </div>
                    <div className="hub-commands">
                      {action(c)}
                      <button className="link" disabled={!!busy} onClick={() => show(c)}>
                        <History size={14} />
                        版本详情
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          </>
        )}
        {screen === 'detail' && details && (
          <div className="hub-detail">
            <button className="link" onClick={() => navigate('browse')}>
              <ArrowLeft size={15} />
              返回目录
            </button>
            <div className="row">
              <h3>{details.course.title}</h3>
              <div className="space" />
              {action(details.course)}
            </div>
            <p>{details.course.goal}</p>
            {details.versions.map((v, n) => (
              <div key={v.version} className="hub-release">
                <div className="row">
                  <Layers3 size={16} />
                  <b>v{v.version}</b>
                  {!n && <span className="status passed">最新</span>}
                  <div className="space" />
                  <Clock size={14} />
                  {displayDate(v.created_at)}
                </div>
                <p>{v.note}</p>
                <details>
                  <summary>
                    {v.lesson_titles.length} 章 · {prettySize(v.bytes)} · 查看大纲
                  </summary>
                  <ol>
                    {v.lesson_titles.map((t, i) => (
                      <li key={v.lesson_keys[i]}>{t}</li>
                    ))}
                  </ol>
                  <code>SHA-256　{v.sha256}</code>
                </details>
              </div>
            ))}
          </div>
        )}
        {screen === 'upload' && index && chosen && (
          <div className="hub-config">
            <div className="hub-form">
              <label>
                选择本机课程
                <select
                  data-testid="upload-course"
                  value={local}
                  onChange={(e) => setupUpload(e.target.value)}
                >
                  {catalog.courses.map((c) => (
                    <option value={c.course_id} key={c.course_id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="row">
                <label>
                  发行版本
                  <input
                    data-testid="upload-version"
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                  />
                </label>
                <label>
                  分类
                  <input value={group} disabled={!!bound} onChange={(e) => setGroup(e.target.value)} />
                </label>
              </div>
              <label>
                标签
                <input
                  value={tags}
                  disabled={!!bound}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="用逗号分隔，例如 JavaScript，嵌入式"
                />
              </label>
              <label>
                更新说明
                <textarea
                  data-testid="upload-note"
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="向学习者说明本次改动"
                />
              </label>
              {(blocked || unavailable || !versionOK) && (
                <div className="bad">
                  {unavailable
                    ? '请先完成所有章节的正文。'
                    : blocked
                      ? remote && remote.version !== bound?.version
                        ? '服务器已有新版，请先检查更新。'
                        : '本课程未上架，或当前密钥不是原发布者。'
                      : '版本号需为 1.0.0 形式且高于旧版。'}
                </div>
              )}
              <div>
                <button
                  data-testid="publish-course"
                  className="btn primary"
                  disabled={!!busy || !!blocked || unavailable || !versionOK || !note.trim()}
                  onClick={publish}
                >
                  <Upload size={15} />
                  {bound ? '发布新版本' : '上传并上架'}
                </button>
              </div>
            </div>
            <aside className="hub-about">
              <CloudUpload size={28} />
              <h3>{chosen.title}</h3>
              <p>
                将分享 {chosen.lessons.length}{' '}
                章的最新教材、示例、题库、答案和测试用例。不会发送你的作答、评语和笔记。
              </p>
              {bound ? (
                <p>本机已关联 v{bound.version}。已发行版本不可覆盖，更新分类或标签请到管理后台操作。</p>
              ) : (
                <p>首次发布会建立版本关联。以后更新时仍选择本地的同一门课程。</p>
              )}
              <p>请确认教材和用例里没有设备密钥等私人信息。</p>
            </aside>
          </div>
        )}
      </div>
    </Modal>
  )
}
