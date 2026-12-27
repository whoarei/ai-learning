import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import Ajv from 'ajv/dist/2020.js'
import { course, profile, discard } from './helpers.mjs'
import { launchHub } from './hub-helpers.mjs'

test('共享协议 · OpenAPI 的外部引用能解析，真实响应符合发布清单与课程 Schema', async (t) => {
  const spec = JSON.parse(await readFile('schemas/openapi.json', 'utf8'))
  const pack = JSON.parse(await readFile('schemas/course-v1.schema.json', 'utf8'))
  const ajv = new Ajv({ strict: false, validateFormats: false })
  const base = 'https://learning.invalid/openapi.json'
  ajv.addSchema(pack, new URL('course-v1.schema.json', base).href)
  ajv.addSchema({ ...spec, $id: base }, base)
  function check(type, value) {
    const validate = ajv.getSchema(base + '#/components/schemas/' + type)
    assert(validate, type)
    assert(validate(value), JSON.stringify(validate.errors))
  }
  for (const key of Object.keys(spec.components.schemas))
    assert(ajv.getSchema(base + '#/components/schemas/' + key))
  const dir = await profile()
  const server = await launchHub(dir)
  t.after(async () => {
    await server.stop()
    await discard(dir)
  })
  const access = await server.issue('Schema', 'publisher')
  check('AccessKey', access.key)
  check('Identity', await server.api('/me', { token: access.token }))
  const data = {
    base_version: '',
    note: '协议互通',
    pack: course,
    lesson_keys: course.lessons.map((_, i) => 'ch' + i),
  }
  check('Publication', data)
  const created = await server.api('/courses/demo/versions/1.0.0', {
    method: 'PUT',
    token: access.token,
    data,
    status: 201,
  })
  check('PublicationResult', created)
  const info = await server.api('/courses/demo')
  check('Summary', info.course)
  check('Release', info.versions[0])
  const body = await server.api('/courses/demo/versions/1.0.0/download')
  check('CoursePack', body)
  const validation = ajv.getSchema(base + '#/components/schemas/CoursePack')
  assert(!validation({ ...body, answers: [] }))
  assert(!validation({ ...body, schema_version: 2 }))
  const detail = await server.api('/courses/missing', { status: 404 })
  check('Error', detail)
})
