import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useAppUpdates } from './updates'
import { command, msg, pickSolution } from './api'
import type { Busy, Catalog, Detail, Draft, Review, Stage } from './api'

export type Panel = 'notes' | 'courses' | 'hub' | 'ai' | 'report' | 'help' | 'updates' | null
type Snapshot = { rid: string; serial: number; draft: Draft; stored: Draft }
type Toast = { message: string; bad: boolean }
type Confirm = { title: string; body: string; accept: string; action: () => void }
type Phase = 'idle' | 'writing' | 'saved' | 'failed'

export function useController() {
  const [catalog, setCatalog] = useState<Catalog>()
  const [detail, setDetail] = useState<Detail>()
  const [fatal, setFatal] = useState('')
  const [panel, setPanel] = useState<Panel>(null)
  const [toast, setToast] = useState<Toast>()
  const [confirm, setConfirm] = useState<Confirm>()
  const [busy, setBusy] = useState<Busy>('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [transition, setTransition] = useState(false)
  const notifyTimer = useRef(0),
    timer = useRef(0)
  const page = useRef<Snapshot | null>(null)
  const saving = useRef<Promise<void> | null>(null)
  const current = useRef<string>(''),
    navigating = useRef(false),
    running = useRef<Busy>('')
  const notify = useCallback((message: string, bad = false) => {
    clearTimeout(notifyTimer.current)
    setToast({ message, bad })
    notifyTimer.current = window.setTimeout(() => setToast(undefined), bad ? 6700 : 3000)
  }, [])
  const fail = useCallback((err: unknown) => notify(msg(err), true), [notify])

  // Serialize autosaves and drain changes made during an outstanding write.
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    while (page.current && page.current.draft !== page.current.stored) {
      if (saving.current) {
        await saving.current
        continue
      }
      const p = page.current,
        draft = p.draft
      setPhase('writing')
      saving.current = command<{ serial: number }>('save', {
        revision_id: p.rid,
        serial: p.serial,
        draft,
      })
        .then((r) => {
          p.serial = r.serial
          p.stored = draft
          if (p.draft === draft) setPhase('saved')
        })
        .catch((e) => {
          setPhase('failed')
          throw e
        })
        .finally(() => {
          saving.current = null
        })
      await saving.current
    }
  }, [])
  const updates = useAppUpdates(flush)
  const installing = updates.installing
  const patch = useCallback(
    (changes: Partial<Draft>) => {
      const p = page.current
      if (!p || navigating.current) return
      p.draft = { ...p.draft, ...changes }
      const draft = p.draft
      setDetail((s) => (s?.revision_id === p.rid ? { ...s, draft } : s))
      setPhase('writing')
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void flush().catch(fail), 320)
    },
    [flush, fail],
  )
  const tab = useCallback((stage: Stage) => patch({ tab: stage }), [patch])

  const refresh = useCallback(async () => {
    const lid = current.current
    if (!lid || navigating.current) return
    const [next, info] = await Promise.all([
      command<Catalog>('catalog'),
      command<Detail>('refresh', { lesson_id: lid }),
    ])
    if (lid !== current.current || navigating.current) return
    setCatalog(next)
    if (info.revision_id !== page.current?.rid) {
      notify('学习版本已在其他窗口切换，请先保留本页编辑内容。', true)
      return
    }
    setDetail((old) => (old?.revision_id === info.revision_id ? { ...info, draft: old.draft } : old))
  }, [notify])
  const open = useCallback(
    async (lesson_id: string, revision_id?: string) => {
      if (navigating.current) return
      if (running.current) {
        notify('请等待当前任务结束，或先停止运行。')
        return
      }
      navigating.current = true
      setTransition(true)
      try {
        await flush()
        const l = await command<Detail>('open', { lesson_id, revision_id })
        const next = await command<Catalog>('catalog')
        current.current = lesson_id
        page.current = { rid: l.revision_id, serial: l.serial, draft: l.draft, stored: l.draft }
        setDetail(l)
        setCatalog(next)
        setPhase(l.serial ? 'saved' : 'idle')
        setPanel(null)
        setFatal('')
      } catch (e) {
        if (!current.current) setFatal(msg(e))
        else fail(e)
      } finally {
        navigating.current = false
        setTransition(false)
      }
    },
    [flush, fail, notify],
  )
  const start = useCallback(async () => {
    setFatal('')
    try {
      const c = await command<Catalog>('catalog')
      const lessons = c.courses.flatMap((c) => c.lessons)
      const start =
        lessons.find((l) => l.lesson_id === c.current_lesson) ?? lessons.find((l) => l.revision_id)
      if (!start) throw new Error('暂时没有已发布的章节。')
      await open(start.lesson_id)
    } catch (e) {
      setFatal(msg(e))
    }
  }, [open])

  useEffect(() => {
    void start()
  }, [start])
  useEffect(() => {
    let disposed = false,
      checking = false,
      unlisten: (() => void) | undefined
    const check = async (force = false) => {
      if (checking || navigating.current || !current.current || disposed || document.hidden) return
      checking = true
      try {
        if ((await command<boolean>('changed')) || force) await refresh()
      } catch (e) {
        fail(e)
      } finally {
        checking = false
      }
    }
    const focus = () => void check(true)
    const tick = window.setInterval(() => void check(), 1600)
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void flush()
          .then(() => notify('已保存到本机'))
          .catch(fail)
      }
    }
    window.addEventListener('focus', focus)
    window.addEventListener('keydown', keys)
    if ('__TAURI_INTERNALS__' in window) {
      const w = getCurrentWindow()
      void w
        .onCloseRequested(async (e) => {
          e.preventDefault()
          if (installing.current) return
          if (running.current) {
            notify('正在执行，请等待结束或先停止运行。')
            return
          }
          try {
            await flush()
            await w.destroy()
          } catch (err) {
            fail(err)
            setConfirm({
              title: '仍有内容未保存',
              body: '保存失败。你可以返回编辑器复制内容，也可以放弃未保存的改动并关闭窗口。',
              accept: '放弃并关闭',
              action: () => void w.destroy(),
            })
          }
        })
        .then((f) => {
          if (disposed) f()
          else unlisten = f
        })
        .catch(fail)
    }
    return () => {
      disposed = true
      unlisten?.()
      clearInterval(tick)
      window.removeEventListener('focus', focus)
      window.removeEventListener('keydown', keys)
    }
  }, [refresh, flush, fail, notify, installing])
  const execute = useCallback(
    async <T,>(kind: Exclude<Busy, ''>, args: Record<string, unknown>): Promise<T | undefined> => {
      if (running.current || navigating.current) return
      running.current = kind
      setBusy(kind)
      try {
        return await command<T>(kind, args)
      } catch (e) {
        fail(e)
        return undefined
      } finally {
        running.current = ''
        setBusy('')
      }
    },
    [fail],
  )
  const stop = useCallback(() => void command('stop').catch(fail), [fail])
  const pending = useRef<{ payload: string; token: string } | undefined>(undefined)
  const submit = useCallback(async () => {
    try {
      const p = page.current
      if (!p || running.current || navigating.current) return
      const solution = pickSolution(p.draft)
      await flush()
      if (page.current !== p || navigating.current) return
      const payload = JSON.stringify([p.rid, solution])
      if (pending.current?.payload !== payload) pending.current = { payload, token: crypto.randomUUID() }
      const record = await execute<Review>('submit', {
        revision_id: p.rid,
        solution,
        token: pending.current.token,
      })
      if (!record) return
      pending.current = undefined
      await refresh()
      if (page.current !== p) return
      tab('review')
      notify('已保存第 ' + record.attempt_no + ' 次提交，可请 AI 批改。')
    } catch (e) {
      fail(e)
    }
  }, [execute, flush, tab, refresh, notify, fail])
  const copy = useCallback(
    async (s: string, label = '已复制') => {
      try {
        await navigator.clipboard.writeText(s)
        notify(label)
      } catch {
        const field = document.createElement('textarea')
        field.value = s
        document.body.appendChild(field)
        field.select()
        const ok = document.execCommand('copy')
        field.remove()
        notify(ok ? label : '复制受限，请手动选择文本。', !ok)
      }
    },
    [notify],
  )
  return {
    updates,
    catalog,
    detail,
    phase,
    fatal,
    toast,
    busy,
    panel,
    confirm,
    transition,
    start,
    refresh,
    open,
    patch,
    tab,
    notify,
    fail,
    flush,
    execute,
    stop,
    submit,
    copy,
    setPanel,
    setConfirm,
  }
}

type Workspace = ReturnType<typeof useController> & { catalog: Catalog; detail: Detail }
export const WorkspaceContext = createContext<Workspace | null>(null)
export function useStudio() {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('workspace missing')
  const course = ctx.catalog.courses.find((c) => c.course_id === ctx.detail.course_id)!
  const chapter = course.lessons.find((l) => l.lesson_id === ctx.detail.lesson_id)!
  const next = course.lessons.find((l) => l.revision_id && l.position > chapter.position)
  const latest = ctx.detail.history.find((h) => h.revision_id === ctx.detail.revision_id)
  return { ...ctx, course, chapter, next, latest, lesson: ctx.detail.content, draft: ctx.detail.draft }
}
