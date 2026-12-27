export type ClientRole = 'reader' | 'publisher'
export type HubIdentity = {
  hub_id: string
  key_id: string
  role: ClientRole | 'admin'
  name: string
}
export interface RemoteCourse {
  id: string
  title: string
  goal: string
  category: string
  tags: string[]
  version: string
  note: string
  sha256: string
  bytes: number
  lesson_count: number
  question_count: number
  test_count: number
  minutes: number
  version_count: number
  downloads: number
  updated_at: number
  published: boolean
  can_publish: boolean
}
export interface Release {
  course_id: string
  version: string
  title: string
  note: string
  sha256: string
  bytes: number
  lesson_keys: string[]
  lesson_titles: string[]
  created_at: number
}
export interface CourseDetails {
  hub_id: string
  course: RemoteCourse
  versions: Release[]
}
export const versionPattern = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/
export function compareVersions(a: string, b: string) {
  if (!versionPattern.test(a) || !versionPattern.test(b)) throw new Error('版本格式应为 1.0.0')
  const right = b.split('.').map(Number)
  for (const [index, n] of a.split('.').map(Number).entries()) {
    if (n !== right[index]) return n - right[index]
  }
  return 0
}
export function proposeVersion(older?: string) {
  if (!older) return '1.0.0'
  const [major, minor, patch] = older.split('.').map(Number)
  if (patch < 999999) return [major, minor, patch + 1].join('.')
  if (minor < 999999) return [major, minor + 1, 0].join('.')
  return [major + 1, 0, 0].join('.')
}
export function prettySize(size: number) {
  return size >= 1048576
    ? (size / 1048576).toFixed(1) + ' MiB'
    : Math.max(0.1, size / 1024).toFixed(1) + ' KiB'
}
export function matchesCourse(c: RemoteCourse, query: string) {
  const q = query.trim().toLocaleLowerCase()
  return !q || [c.title, c.category, c.goal, ...c.tags].join(' ').toLocaleLowerCase().includes(q)
}
export const displayDate = (epoch: number) =>
  new Date(epoch * 1000).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
