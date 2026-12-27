import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ConfigProvider, App as AntApp, Input, Button, Spin, Alert, Drawer, Popconfirm } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  CircleHelp,
  Copy,
  KeyRound,
  Library,
  LogOut,
  MonitorDown,
  RefreshCw,
  Server,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import type { HubIdentity, RemoteCourse } from '@learning/course'
import { api, errorText, copyText, type ClientKey } from './api'
const LibraryPage = lazy(async () => ({ default: (await import('./Library')).LibraryPage }))
const KeysPage = lazy(async () => ({ default: (await import('./Keys')).KeysPage }))
import mark from '../../../design/mark.svg'
import './styles.css'

function Brand() {
  return (
    <div className="brand">
      <img src={mark} width={40} height={40} alt="" />
      <span>
        Learning <b>Hub</b>
      </span>
    </div>
  )
}
function Login({ ready }: { ready: (me: HubIdentity) => void }) {
  const [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const login = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !key.trim()) return
    setBusy(true)
    try {
      ready(await api.login(key.trim()))
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }
  return (
    <main className="sign">
      <aside className="cover">
        <Brand />
        <div className="cover-copy">
          <div className="eyebrow">
            <span />
            课程管理中心
          </div>
          <h1>
            一份课程，
            <br />
            在多台设备上学习。
          </h1>
          <p>从这里发布和更新教材。学习者可以在电脑上下载课程，离线练习，保留自己的笔记与作业。</p>
        </div>
        <div className="distribution" aria-hidden="true">
          <div className="dist-title">
            <Library />
            共享课程库
          </div>
          <svg viewBox="0 0 360 68" fill="none">
            <path
              d="M180 0 V18 Q180 30 168 30 H62 Q50 30 50 42 V67 M180 0 V67 M180 0 V18 Q180 30 192 30 H298 Q310 30 310 42 V67"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <circle cx="180" cy="30" r="5" fill="#7be1c6" />
          </svg>
          <div className="machines">
            {[1, 2, 3].map((n) => (
              <div key={n}>
                <MonitorDown size={28} />
              </div>
            ))}
          </div>
        </div>
        <small>Learning Studio　/　自托管服务</small>
      </aside>
      <div className="login-pane">
        <form onSubmit={login} className="login-card">
          <img className="phone-logo" src={mark} width={46} alt="Learning Hub" />
          <div className="eyebrow">LEARNING HUB</div>
          <h2>管理员登录</h2>
          <p>登录后可管理课程、发布版本和分配客户端访问权限。</p>
          <label htmlFor="secret">管理员密钥</label>
          <Input.Password
            id="secret"
            data-testid="admin-secret"
            size="large"
            placeholder="填写服务端的管理员密钥"
            autoComplete="current-password"
            prefix={<KeyRound size={17} />}
            value={key}
            onChange={(e) => {
              setKey(e.target.value)
              setError('')
            }}
          />
          {error && <Alert role="alert" type="error" showIcon title={error} />}
          <Button
            block
            type="primary"
            size="large"
            htmlType="submit"
            loading={busy}
            disabled={!key.trim()}
          >
            进入管理后台 <ArrowRight size={17} />
          </Button>
          <details>
            <summary>在哪里找到管理员密钥？</summary>首次启动时，服务端会在数据目录内创建{' '}
            <code>admin-key.txt</code>
            。如果部署时通过环境变量指定了密钥，请使用指定的值。桌面客户端使用单独的访问密钥。
          </details>
        </form>
      </div>
    </main>
  )
}
function Console({ exit }: { exit: () => void }) {
  const { message } = AntApp.useApp()
  const [page, setPage] = useState<'courses' | 'keys'>('courses')
  const [courses, setCourses] = useState<RemoteCourse[]>([])
  const [keys, setKeys] = useState<ClientKey[]>([])
  const [loading, setLoading] = useState(true),
    [error, setError] = useState('')
  const [help, setHelp] = useState(false)
  const refresh = async () => {
    setLoading(true)
    try {
      const [c, k] = await Promise.all([api.courses(), api.keys()])
      setCourses(c.courses)
      setKeys(k.keys)
      setError('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const logout = async () => {
    try {
      await api.logout()
      exit()
    } catch (e) {
      message.error(errorText(e))
    }
  }
  const copy = async () => {
    try {
      await copyText(location.origin)
      message.success('已复制当前服务地址')
    } catch (e) {
      message.error(errorText(e))
    }
  }
  return (
    <main className="dashboard">
      <aside className="sidebar">
        <Brand />
        <div className="menu-title">工作空间</div>
        <nav>
          <button
            aria-current={page === 'courses' ? 'page' : undefined}
            onClick={() => setPage('courses')}
          >
            <Library />
            课程库<span>{courses.length}</span>
          </button>
          <button aria-current={page === 'keys' ? 'page' : undefined} onClick={() => setPage('keys')}>
            <KeyRound />
            客户端密钥
          </button>
        </nav>
        <div className="side-spacer" />
        <div className="server-chip">
          <div>
            <Server size={17} />
            当前服务
          </div>
          <button title="复制访问地址" onClick={copy}>
            <span>{location.host}</span>
            <Copy size={14} />
          </button>
        </div>
        <button className="help" onClick={() => setHelp(true)}>
          <CircleHelp />
          连接指南
        </button>
      </aside>
      <section className="right-pane">
        <header className="topbar">
          <div className="crumb">
            <span>管理后台</span>
            <ChevronRight size={14} />
            {page === 'courses' ? '课程库' : '客户端密钥'}
          </div>
          <div className="spacer" />
          <Button
            icon={<RefreshCw size={15} />}
            type="text"
            loading={loading}
            aria-label="刷新"
            onClick={() => void refresh()}
          />
          <div className="user">
            <i>
              <ShieldCheck size={17} />
            </i>
            <span>管理员</span>
          </div>
          <Popconfirm title="退出管理后台？" onConfirm={logout} okText="退出" cancelText="取消">
            <Button type="text" icon={<LogOut size={16} />} aria-label="退出登录" />
          </Popconfirm>
        </header>
        <div className="main-content">
          {error && (
            <Alert
              title={error}
              type="error"
              showIcon
              action={
                <Button size="small" onClick={() => void refresh()}>
                  重试
                </Button>
              }
            />
          )}
          <Suspense fallback={<Spin />}>
            {page === 'courses' ? (
              <LibraryPage courses={courses} refresh={refresh} loading={loading} />
            ) : (
              <KeysPage keys={keys} refresh={refresh} loading={loading} />
            )}
          </Suspense>
        </div>
      </section>
      <Drawer title="连接 Learning Studio" open={help} onClose={() => setHelp(false)} size={485}>
        <div className="guide">
          <div>
            <Upload />
            <h3>上传第一门课</h3>
            <p>
              选择「上传课程」。可以使用桌面客户端导出的
              JSON，也可以从示例开始。上传前核对章节、分类和版本。
            </p>
          </div>
          <div>
            <KeyRound />
            <h3>为每台电脑创建密钥</h3>
            <p>
              在「客户端密钥」中为每台设备分别创建密钥。学习端只需下载权限。仅授予需要发布课程的电脑发布权限。
            </p>
          </div>
          <div>
            <MonitorDown />
            <h3>在桌面端连接</h3>
            <p>
              进入侧栏「课程中心」，填写服务地址和单独的客户端密钥。回环地址只在本机有效，跨设备访问请配置可达的
              HTTPS 地址。
            </p>
            <Button icon={<Copy size={15} />} onClick={copy}>
              复制当前服务地址
            </Button>
          </div>
          <div>
            <BookOpen />
            <h3>更新与离线学习</h3>
            <p>
              在同一门课程里发布新版本。客户端检查更新后选择安装。在学章节保留旧修订，学员可在右上角切换。笔记和作业只保存在个人电脑。
            </p>
          </div>
        </div>
      </Drawer>
    </main>
  )
}
function Root() {
  const [me, setMe] = useState<HubIdentity | null | undefined>()
  useEffect(() => {
    void api
      .session()
      .then(setMe)
      .catch(() => setMe(null))
    const expire = () => setMe(null)
    window.addEventListener('hub-expired', expire)
    return () => window.removeEventListener('hub-expired', expire)
  }, [])
  if (me === undefined)
    return (
      <div className="wait">
        <Spin size="large" />
      </div>
    )
  return me?.role === 'admin' ? <Console exit={() => setMe(null)} /> : <Login ready={setMe} />
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider
    locale={zhCN}
    theme={{
      token: {
        fontFamily: '"Segoe UI Variable", "Microsoft YaHei UI", system-ui, sans-serif',
        colorPrimary: '#087566',
        colorLink: '#087566',
        colorText: '#192f3a',
        colorTextSecondary: '#5f7382',
        colorBorder: '#d7e0e5',
        borderRadius: 8,
        controlHeight: 36,
        fontSize: 14,
      },
      components: {
        Table: {
          headerBg: '#f6f8fa',
          headerColor: '#536774',
          rowHoverBg: '#f4faf9',
          headerSplitColor: 'transparent',
          cellPaddingBlock: 15,
        },
        Button: { primaryShadow: 'none' },
      },
    }}
  >
    <AntApp message={{ maxCount: 1, duration: 1.8 }}>
      <Root />
    </AntApp>
  </ConfigProvider>,
)
