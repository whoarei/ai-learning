import type {
  RemoteCourse,
  CourseDetails,
  CoursePack,
  HubIdentity,
  ClientRole,
  Release,
} from '@learning/course'

export interface ClientKey {
  id: string
  role: ClientRole
  name: string
  prefix: string
  created_at: number
  revoked_at: number
}
export type Metadata = { category: string; tags: string[]; published: boolean }
export type Input = Metadata & {
  note: string
  lesson_keys: string[]
  rawPack: string
  base_version: string
}
export const pathFor = (id: string, version: string) =>
  '/courses/' + encodeURIComponent(id) + '/versions/' + encodeURIComponent(version)
export const downloadURL = (id: string, version: string) =>
  '/api/v1' + pathFor(id, version) + '/download'
export const errorText = (e: unknown) => (e instanceof Error ? e.message : '未能完成操作，请重试。')
export function identifier(prefix: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return prefix + '_' + [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('')
}
async function request<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetch('/api/v1' + path, {
    method,
    headers: { 'X-Learning-Hub': '1', 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
    body: payload instanceof Blob ? payload : payload ? JSON.stringify(payload) : undefined,
  }).catch(() => {
    throw Error('连接失败，请检查服务状态后重试。')
  })
  if (response.status === 401 && path !== '/session') window.dispatchEvent(new Event('hub-expired'))
  if (response.status === 204) return undefined as T
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.message ?? '服务返回错误 ' + response.status)
  if (!result) throw Error('未能读取服务响应。')
  return result as T
}
export const api = {
  session: async () => (await request<HubIdentity | undefined>('/session')) ?? null,
  login: (secret: string) => request<HubIdentity>('/session', 'POST', { secret }),
  logout: () => request<void>('/session', 'DELETE'),
  courses: () => request<{ courses: RemoteCourse[] }>('/courses'),
  detail: (id: string) => request<CourseDetails>('/courses/' + encodeURIComponent(id)),
  preview: (id: string, version: string) =>
    request<CoursePack>(pathFor(id, version) + '/download?preview=1'),
  publish: (id: string, version: string, { rawPack, ...metadata }: Input) => {
    // Keep the original JSON token stream. Re-serializing a parsed JS object
    // would round large integer exercises and conceal duplicate input keys.
    const envelope = new Blob([JSON.stringify(metadata).slice(0, -1), ',"pack":', rawPack, '}'])
    return request<{ course: RemoteCourse; release: Release; created: boolean }>(
      pathFor(id, version),
      'PUT',
      envelope,
    )
  },
  change: (c: RemoteCourse, data: Partial<Metadata>) =>
    request<RemoteCourse>('/courses/' + c.id, 'PATCH', { base_version: c.version, ...data }),
  keys: () => request<{ keys: ClientKey[] }>('/keys'),
  createKey: (name: string, role: ClientRole) =>
    request<{ key: ClientKey; token: string }>('/keys', 'POST', { name, role }),
  revoke: (id: string) => request<void>('/keys/' + id, 'DELETE'),
}
export async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text)
    return
  }
  const el = document.createElement('textarea')
  el.value = text
  document.body.append(el)
  el.select()
  const ok = document.execCommand('copy')
  el.remove()
  if (!ok) throw Error('复制受限，请手动选择文字。')
}
