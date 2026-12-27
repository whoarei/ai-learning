import { useState, useEffect, type ReactNode } from 'react'
import {
  Alert,
  App,
  Button,
  Drawer,
  Dropdown,
  Input,
  Modal,
  Popconfirm,
  Select,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'antd'
import {
  BookOpen,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Download,
  Ellipsis,
  Eye,
  FolderOpen,
  Layers3,
  Search,
  Upload,
} from 'lucide-react'
import {
  type CourseDetails,
  type CoursePack,
  type RemoteCourse,
  displayDate,
  prettySize,
  matchesCourse,
} from '@learning/course'
import { api, downloadURL, errorText } from './api'
import { Labels, Publish } from './Publish'

function Fact({
  label,
  value,
  icon,
  tone,
}: {
  label: string
  value: number
  icon: ReactNode
  tone: string
}) {
  return (
    <div className="fact">
      <i className={tone}>{icon}</i>
      <div>
        <span>{label}</span>
        <b>{value.toLocaleString()}</b>
      </div>
    </div>
  )
}

function Live({ active }: { active: boolean }) {
  return (
    <span className={'state ' + (active ? 'active' : '')}>
      <i />
      {active ? '已上架' : '已下架'}
    </span>
  )
}

function Peek({ id, version }: { id: string; version: string }) {
  const [pack, setPack] = useState<CoursePack>()
  const [error, setError] = useState('')
  const [lesson, setLesson] = useState(0)
  useEffect(() => {
    let current = true
    void api
      .preview(id, version)
      .then((data) => {
        if (current) setPack(data)
      })
      .catch((e) => {
        if (current) setError(errorText(e))
      })
    return () => {
      current = false
    }
  }, [id, version])
  if (error) return <Alert type="error" title={error} showIcon />
  if (!pack) return <Spin />
  const chapter = pack.lessons[lesson].content
  return (
    <div className="peek">
      <h3>章节预览</h3>
      <Select
        aria-label="预览章节"
        style={{ width: '100%' }}
        value={lesson}
        onChange={setLesson}
        options={pack.lessons.map((l, i) => ({ label: '第 ' + (i + 1) + ' 章 · ' + l.title, value: i }))}
      />
      <p className="meta">
        {chapter.minutes} 分钟　/　{chapter.sections.length} 个知识点　/　{chapter.quiz.length}{' '}
        道自测题　/　{chapter.assignment.cases.length} 组测试
      </p>
      <p>{chapter.summary}</p>
      {chapter.sections.map((s, i) => (
        <details key={lesson + '-' + i}>
          <summary>
            {i + 1}. {s.title}
          </summary>
          <div className="material">{s.body}</div>
          {s.example && <pre>{s.example}</pre>}
          {s.module && <pre>{s.module}</pre>}
          {s.experiment && (
            <p>
              <b>动手试一试　</b>
              {s.experiment}
            </p>
          )}
        </details>
      ))}
      <details>
        <summary>自测与解析 · {chapter.quiz.length} 题</summary>
        {chapter.quiz.map((q, i) => (
          <div key={i}>
            <b>
              {i + 1}. {q.prompt}
            </b>
            <p>正确答案　{q.choices[q.answer]}</p>
            <p>{q.why}</p>
          </div>
        ))}
      </details>
      <details>
        <summary>编程作业 · {chapter.assignment.filename}</summary>
        <div className="material">{chapter.assignment.brief}</div>
        <pre>{chapter.assignment.starter}</pre>
        {chapter.assignment.module && <pre>{chapter.assignment.module}</pre>}
        <ul>
          {chapter.assignment.rubric.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </details>
    </div>
  )
}
function Details({
  data,
  close,
  update,
  getFile,
}: {
  data: CourseDetails
  close: () => void
  update: () => void
  getFile: (id: string, v: string) => void
}) {
  const info = data.course
  const [ver, setVer] = useState(info.version)
  const active = data.versions.find((v) => v.version === ver)!
  return (
    <Drawer
      title="课程详情"
      open
      size={740}
      onClose={close}
      extra={
        <Button type="primary" data-testid="publish-update" onClick={update} icon={<Upload size={15} />}>
          发布新版本
        </Button>
      }
    >
      <div className="drawer-body">
        <div className="row">
          <h2>{info.title}</h2>
          <Live active={info.published} />
        </div>
        <p>{info.goal}</p>
        <div className="row wrap">
          <Tag variant="filled" color="cyan">
            {info.category}
          </Tag>
          {info.tags.map((t) => (
            <Tag key={t} variant="filled">
              {t}
            </Tag>
          ))}
        </div>
        <div className="version-box">
          <h3>
            版本历史 <small>{data.versions.length} 个版本</small>
          </h3>
          <div className="versions">
            {data.versions.map((r, i) => (
              <button
                key={r.version}
                data-testid={'version-' + r.version}
                aria-pressed={ver === r.version}
                onClick={() => setVer(r.version)}
              >
                v{r.version}
                {!i ? ' · 最新' : ''}
              </button>
            ))}
          </div>
          <div className="row">
            <span className="meta">
              {displayDate(active.created_at)}　·　{prettySize(active.bytes)}
            </span>
            <Button
              className="push"
              icon={<Download size={14} />}
              size="small"
              type="link"
              onClick={() => getFile(info.id, ver)}
            >
              下载 v{ver}
            </Button>
          </div>
          <p>{active.note}</p>
          <code>SHA-256　{active.sha256}</code>
        </div>
        <Peek key={ver} id={info.id} version={ver} />
      </div>
    </Drawer>
  )
}
function Edit({
  course,
  close,
  complete,
}: {
  course: RemoteCourse
  close: () => void
  complete: (message: string) => void
}) {
  const [meta, setMeta] = useState({
    category: course.category,
    tags: course.tags,
    published: course.published,
  })
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      await api.change(course, meta)
      complete('课程信息已保存')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title="管理课程信息"
      open
      okText="保存更改"
      cancelText="取消"
      onCancel={close}
      confirmLoading={busy}
      onOk={save}
    >
      <div className="stack">
        <b>{course.title}</b>
        <Labels value={meta} set={setMeta} />
        <p>修改分类、标签和可见范围不改变课程内容。更新标题、教材或题目请发布新版本。</p>
        {error && <Alert showIcon title={error} type="error" />}
      </div>
    </Modal>
  )
}

export function LibraryPage({
  courses,
  loading,
  refresh,
}: {
  courses: RemoteCourse[]
  loading: boolean
  refresh: () => Promise<void>
}) {
  const { message } = App.useApp()
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState('全部'),
    [category, setCategory] = useState('')
  const [publishing, setPublishing] = useState<CourseDetails | 'new'>()
  const [editing, setEditing] = useState<RemoteCourse>()
  const [selected, setSelected] = useState<CourseDetails>()
  const [requesting, setRequesting] = useState(false)
  const count = courses.filter((c) => c.published).length
  const categories = [...new Set(courses.map((c) => c.category))]
  const visible = courses.filter(
    (c) =>
      matchesCourse(c, query) &&
      (!category || c.category === category) &&
      (filter === '全部' || (filter === '已上架' ? c.published : !c.published)),
  )
  const load = async (c: RemoteCourse, publish = false) => {
    if (requesting) return
    setRequesting(true)
    try {
      const data = await api.detail(c.id)
      if (publish) setPublishing(data)
      else setSelected(data)
    } catch (e) {
      message.error(errorText(e))
    } finally {
      setRequesting(false)
    }
  }
  const complete = (msg: string) => {
    message.success(msg)
    setEditing(undefined)
    setPublishing(undefined)
    setSelected(undefined)
    setFilter('全部')
    setCategory('')
    setQuery('')
    void refresh()
  }
  const change = async (c: RemoteCourse) => {
    try {
      await api.change(c, { published: !c.published })
      message.success(c.published ? '已下架，已下载的教材仍可使用。' : '课程已重新上架。')
      await refresh()
    } catch (e) {
      message.error(errorText(e))
    }
  }
  const download = async (id: string, version: string) => {
    try {
      const r = await fetch(downloadURL(id, version), {
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
      })
      if (!r.ok) {
        if (r.status === 401) window.dispatchEvent(new Event('hub-expired'))
        throw Error('下载失败，请刷新后重试。')
      }
      const blob = await r.blob()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = id + '-' + version + '.course.json'
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
      await refresh()
    } catch (e) {
      message.error(errorText(e))
    }
  }
  return (
    <>
      <div className="intro">
        <div>
          <h1>课程库</h1>
          <p>管理共享教材、发行版本和客户端的可见范围。</p>
        </div>
        <Button
          data-testid="admin-upload"
          type="primary"
          icon={<Upload size={17} />}
          onClick={() => setPublishing('new')}
        >
          上传课程
        </Button>
      </div>
      <div className="facts">
        <Fact label="全部课程" value={courses.length} tone="green" icon={<BookOpen />} />
        <Fact label="已上架" value={count} tone="blue" icon={<CheckCircle2 />} />
        <Fact
          label="累计版本"
          value={courses.reduce((n, c) => n + c.version_count, 0)}
          tone="purple"
          icon={<Layers3 />}
        />
        <Fact
          label="下载次数"
          value={courses.reduce((n, c) => n + c.downloads, 0)}
          tone="gold"
          icon={<Download />}
        />
      </div>
      <section className="surface">
        <div className="bar catalog-bar">
          <div className="filters">
            {['全部', '已上架', '已下架'].map((k, i) => (
              <button aria-pressed={k === filter} key={k} onClick={() => setFilter(k)}>
                {k}
                <span>{[courses.length, count, courses.length - count][i]}</span>
              </button>
            ))}
          </div>
          <div className="spacer" />
          <Input
            data-testid="search"
            className="search"
            prefix={<Search size={16} />}
            allowClear
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="按课程、分类或标签搜索"
          />
          <Select
            aria-label="课程分类筛选"
            value={category}
            onChange={setCategory}
            className="category"
            options={[
              { label: '全部分类', value: '' },
              ...categories.map((c) => ({ label: c, value: c })),
            ]}
          />
        </div>
        <Table<RemoteCourse>
          rowKey="id"
          loading={loading || requesting}
          dataSource={visible}
          pagination={{
            pageSize: 10,
            hideOnSinglePage: true,
            showSizeChanger: false,
            showTotal: (n) => '共 ' + n + ' 门课程',
          }}
          scroll={{ x: 910 }}
          locale={{
            emptyText: (
              <div className="empty">
                <FolderOpen />
                <h3>{courses.length ? '未找到相符的课程' : '发布你的第一门课程'}</h3>
                <p>
                  {courses.length
                    ? '换个关键词或清除筛选条件。'
                    : '上传 Learning Studio 课程包，或先用 JavaScript 七天示例体验发布。'}
                </p>
                {courses.length ? (
                  <Button
                    onClick={() => {
                      setCategory('')
                      setQuery('')
                      setFilter('全部')
                    }}
                  >
                    清除筛选
                  </Button>
                ) : (
                  <Button icon={<Upload size={16} />} onClick={() => setPublishing('new')}>
                    选择课程包
                  </Button>
                )}
              </div>
            ),
          }}
          columns={[
            {
              title: '课程',
              width: '32%',
              render: (_, c) => (
                <button className="course-name" onClick={() => void load(c)}>
                  <i className={c.title.toLowerCase().includes('javascript') ? 'js' : ''}>
                    {c.title.toLowerCase().includes('javascript') ? 'JS' : <BookOpen size={20} />}
                  </i>
                  <span>
                    <b>{c.title}</b>
                    <small>
                      {c.lesson_count} 章　·　{c.question_count} 道题　·　{prettySize(c.bytes)}
                    </small>
                  </span>
                </button>
              ),
            },
            {
              title: '分类 / 标签',
              render: (_, c) => (
                <div className="taxonomy">
                  {c.category}
                  <div className="row wrap">
                    {c.tags.slice(0, 2).map((t) => (
                      <Tag key={t} variant="filled">
                        {t}
                      </Tag>
                    ))}
                    {c.tags.length > 2 && (
                      <Tooltip title={c.tags.join('，')}>
                        <small>+{c.tags.length - 2}</small>
                      </Tooltip>
                    )}
                  </div>
                </div>
              ),
            },
            {
              title: '最新版本',
              width: 113,
              render: (_, c) => (
                <button className="version-btn" onClick={() => void load(c)}>
                  v{c.version}
                  <ChevronDown size={13} />
                </button>
              ),
            },
            { title: '状态', width: 98, render: (_, c) => <Live active={c.published} /> },
            {
              title: '最近更新',
              width: 142,
              dataIndex: 'updated_at',
              sorter: (a, b) => a.updated_at - b.updated_at,
              render: (v) => <span className="date">{displayDate(v)}</span>,
            },
            {
              title: '操作',
              width: 160,
              align: 'right',
              render: (_, c) => (
                <div className="actions">
                  <Tooltip title="查看详情">
                    <Button
                      icon={<Eye size={16} />}
                      type="text"
                      aria-label="查看详情"
                      onClick={() => void load(c)}
                    />
                  </Tooltip>
                  <Tooltip title="下载最新版本">
                    <Button
                      type="text"
                      icon={<Download size={16} />}
                      aria-label="下载最新版本"
                      onClick={() => void download(c.id, c.version)}
                    />
                  </Tooltip>
                  <Popconfirm
                    title={c.published ? '确认下架这门课程？' : '重新上架这门课程？'}
                    description={
                      c.published
                        ? '新下载将被阻止，本地副本不受影响。'
                        : '所有有效的客户端密钥均可下载。'
                    }
                    onConfirm={() => change(c)}
                    okText="确定"
                    cancelText="取消"
                  >
                    <Button type="link" className="toggle-live">
                      {c.published ? '下架' : '上架'}
                    </Button>
                  </Popconfirm>
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        {
                          key: 'upload',
                          label: '发布新版本',
                          icon: <Upload size={16} />,
                          onClick: () => void load(c, true),
                        },
                        {
                          key: 'edit',
                          label: '编辑分类与标签',
                          icon: <Boxes size={16} />,
                          onClick: () => setEditing(c),
                        },
                      ],
                    }}
                  >
                    <Button type="text" aria-label="更多操作" icon={<Ellipsis size={18} />} />
                  </Dropdown>
                </div>
              ),
            },
          ]}
        />
      </section>
      {selected && (
        <Details
          data={selected}
          close={() => setSelected(undefined)}
          getFile={download}
          update={() => {
            setPublishing(selected)
            setSelected(undefined)
          }}
        />
      )}
      {publishing && (
        <Publish
          previous={publishing === 'new' ? undefined : publishing}
          complete={complete}
          close={() => setPublishing(undefined)}
        />
      )}
      {editing && <Edit course={editing} close={() => setEditing(undefined)} complete={complete} />}
    </>
  )
}
