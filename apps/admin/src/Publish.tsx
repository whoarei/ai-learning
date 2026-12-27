import { useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Select, Switch } from 'antd'
import { ArrowRight, BookOpen, FileJson, FolderUp, Replace } from 'lucide-react'
import {
  compareVersions,
  proposeVersion,
  versionPattern,
  type CoursePack,
  type CourseDetails,
} from '@learning/course'
import { api, errorText, identifier, type Metadata } from './api'

export function Labels({ value, set }: { value: Metadata; set: (v: Metadata) => void }) {
  return (
    <>
      <div className="meta-form">
        <label>
          分类
          <Input
            aria-label="课程分类"
            value={value.category}
            maxLength={30}
            placeholder="未分类"
            onChange={(e) => set({ ...value, category: e.target.value })}
          />
        </label>
        <label>
          标签
          <Select
            mode="tags"
            value={value.tags}
            suffixIcon={null}
            maxCount={12}
            open={false}
            tokenSeparators={['，', ',']}
            placeholder="输入后按回车"
            onChange={(tags) => set({ ...value, tags })}
          />
        </label>
      </div>
      <div className="label-row">
        <span>在客户端上架</span>
        <Switch
          aria-label="在客户端上架"
          checked={value.published}
          onChange={(published) => set({ ...value, published })}
        />
      </div>
    </>
  )
}

type UploadProps = { previous?: CourseDetails; close: () => void; complete: (message: string) => void }
export function Publish({ previous, close, complete }: UploadProps) {
  const file = useRef<HTMLInputElement>(null)
  const old = previous?.course
  const latest = previous?.versions[0]
  const [id] = useState(() => old?.id ?? identifier('course'))
  const [meta, setMeta] = useState<Metadata>({
    category: old?.category ?? '编程语言',
    tags: old?.tags ?? [],
    published: old?.published ?? true,
  })
  const [note, setNote] = useState(old ? '' : '首次发布')
  const [version, setVersion] = useState(proposeVersion(old?.version))
  const [pack, setPack] = useState<CoursePack>()
  const [rawPack, setRawPack] = useState('')
  const [mapping, setMapping] = useState<string[]>([])
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [hover, setHover] = useState(false)
  const versionOK = versionPattern.test(version) && (!old || compareVersions(version, old.version) > 0)
  const completeMapping =
    new Set(mapping).size === mapping.length &&
    (!latest || latest.lesson_keys.every((k) => mapping.includes(k)))
  const read = async (input: File | 'sample') => {
    setError('')
    setBusy(true)
    try {
      if (input !== 'sample' && input.size > 16 * 1024 * 1024) throw Error('单个课程包不能超过 16 MiB。')
      const raw =
        input === 'sample'
          ? (await import('../../../courses/javascript-seven.json?raw')).default
          : await input.text()
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as CoursePack
      if (
        parsed?.schema_version !== 1 ||
        !Array.isArray(parsed.lessons) ||
        !parsed.lessons.length ||
        parsed.lessons.length > 64 ||
        typeof parsed.title !== 'string' ||
        typeof parsed.goal !== 'string' ||
        parsed.lessons.some(
          (l) =>
            typeof l?.title !== 'string' ||
            !Array.isArray(l?.content?.sections) ||
            !Array.isArray(l?.content?.quiz),
        )
      ) {
        throw Error('请选择由 Learning Studio 导出的 v1 课程包，包含 1–64 个章节。')
      }
      // A name is only a suggestion for the operator. No silent positional
      // remapping when lessons are reordered, renamed, added or duplicated.
      const keys = parsed.lessons.map((l) => {
        const index = latest?.lesson_titles.indexOf(l.title) ?? -1
        if (
          latest &&
          index !== -1 &&
          index === latest.lesson_titles.lastIndexOf(l.title) &&
          parsed.lessons.filter((x) => x.title === l.title).length === 1
        )
          return latest.lesson_keys[index]
        return identifier('lesson')
      })
      setMapping(keys)
      setRawPack(raw.replace(/^\uFEFF/, ''))
      setPack(parsed)
      if (input === 'sample' && !old) setMeta({ ...meta, tags: ['JavaScript', '设备巡检'] })
    } catch (e) {
      setPack(undefined)
      setError(e instanceof SyntaxError ? '文件包含无效的 JSON。' : errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const submit = async () => {
    if (!pack || !versionOK || !note.trim() || !completeMapping || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api.publish(id, version, {
        ...meta,
        note: note.trim(),
        base_version: old?.version ?? '',
        lesson_keys: mapping,
        rawPack,
      })
      complete(
        '「' +
          result.course.title +
          '」 v' +
          version +
          (result.course.published ? ' 已上架' : ' 已保存并下架'),
      )
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={old ? '发布新版本' : '上传课程'}
      width={640}
      mask={{ closable: false }}
      onCancel={close}
      closable={!busy}
      keyboard={!busy}
      onOk={submit}
      okText={meta.published ? '确认发布' : '保存为已下架'}
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{
        disabled: !pack || !versionOK || !completeMapping || !note.trim(),
        'data-testid': 'confirm-publish',
      }}
      cancelButtonProps={{ disabled: busy }}
    >
      <div className="stack">
        {old && (
          <div className="update-from">
            <BookOpen size={17} />
            {old.title}
            <span>当前版本 v{old.version}</span>
            <ArrowRight size={15} /> v{version}
          </div>
        )}
        <input
          type="file"
          accept=".json,application/json"
          data-testid="upload-file"
          ref={file}
          hidden
          onChange={(e) => {
            if (e.target.files?.[0]) void read(e.target.files[0])
            e.target.value = ''
          }}
        />
        {!pack ? (
          <div
            className={'drop-area ' + (hover ? 'hovered' : '')}
            onDragOver={(e) => {
              e.preventDefault()
              setHover(true)
            }}
            onDragLeave={() => setHover(false)}
            onDrop={(e) => {
              e.preventDefault()
              setHover(false)
              if (e.dataTransfer.files[0]) void read(e.dataTransfer.files[0])
            }}
          >
            <FolderUp size={32} />
            <strong>拖入课程包，或选择本地文件</strong>
            <p>仅接受 JSON 课程包，最大 16 MiB</p>
            <div className="row">
              <Button disabled={busy} onClick={() => file.current?.click()}>
                选择文件
              </Button>
              {!old && (
                <Button
                  type="link"
                  data-testid="load-sample"
                  disabled={busy}
                  onClick={() => void read('sample')}
                >
                  使用七天 JS 示例
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="chosen-file">
            <FileJson size={23} />
            <div>
              <b>{pack.title}</b>
              <p>
                {pack.lessons.length} 章 · {pack.lessons.reduce((n, l) => n + l.content.quiz.length, 0)}{' '}
                道自测题
              </p>
            </div>
            <Button
              size="small"
              type="text"
              icon={<Replace size={14} />}
              onClick={() => file.current?.click()}
            >
              更换文件
            </Button>
          </div>
        )}
        {pack && latest && (
          <details className="mapping" open={!completeMapping}>
            <summary>章节对应关系 · {completeMapping ? '已匹配，点击核对' : '需要确认'}</summary>
            <p>如果改了标题，请选择它对应的旧章节。旧章节必须各匹配一次，新增内容可选「新章节」。</p>
            {pack.lessons.map((l, i) => (
              <div key={i}>
                <span>
                  {i + 1}. {l.title}
                </span>
                <Select
                  aria-label={'章节映射 ' + (i + 1)}
                  value={latest.lesson_keys.includes(mapping[i]) ? mapping[i] : 'new'}
                  options={[
                    { label: '新章节', value: 'new' },
                    ...latest.lesson_keys.map((k, n) => ({
                      label: n + 1 + '. ' + latest.lesson_titles[n],
                      value: k,
                    })),
                  ]}
                  onChange={(v) =>
                    setMapping(
                      mapping.map((x, n) => (n === i ? (v === 'new' ? identifier('lesson') : v) : x)),
                    )
                  }
                />
              </div>
            ))}
          </details>
        )}
        <div className="meta-form note">
          <label>
            发行版本
            <Input
              data-testid="release-version"
              value={version}
              maxLength={20}
              status={versionOK ? '' : 'error'}
              onChange={(e) => setVersion(e.target.value.trim())}
            />
          </label>
          <label>
            更新说明
            <Input
              data-testid="release-note"
              placeholder="向学习者说明此次修改"
              maxLength={600}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>
        {!versionOK && <span className="form-error">版本格式为 1.0.0，更新时须高于当前版本。</span>}
        <Labels value={meta} set={setMeta} />
        {error && <Alert title={error} type="error" showIcon />}
      </div>
    </Modal>
  )
}
