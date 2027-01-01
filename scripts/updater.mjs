import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installerName } from './installer.mjs'

const cli = resolve('node_modules/@tauri-apps/cli/tauri.js')

export function signInstaller(path, version, key) {
  if (!key?.trim()) throw Error('Missing Tauri update signing key')
  const result = spawnSync(process.execPath, [cli, 'signer', 'sign', '--app-version', version, path], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      TAURI_SIGNING_PRIVATE_KEY: key.trim(),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
    },
  })
  if (result.status !== 0) throw Error('Tauri could not sign the installer')
  const signature = readFileSync(path + '.sig', 'utf8').trim()
  if (!signature) throw Error('Missing installer signature')
  return signature
}

export function manifest(version, signature, notes) {
  const url =
    'https://github.com/whoarei/ai-learning/releases/download/v' + version + '/' + installerName(version)
  return {
    version,
    notes,
    pub_date: new Date().toISOString(),
    platforms: { 'windows-x86_64': { url, signature } },
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version
  if (
    process.env.GITHUB_REF !== 'refs/tags/v' + version ||
    process.env.GITHUB_REPOSITORY !== 'whoarei/ai-learning'
  ) {
    throw Error('Only the official release tag may sign a public update')
  }
  const notes = readFileSync('docs/releases/v' + version + '.md', 'utf8')
    .split(/^##/m)[0]
    .trim()
  if (!notes) throw Error('A short plain text release summary is required')
  const key = process.env.TAURI_SIGNING_PRIVATE_KEY
  delete process.env.TAURI_SIGNING_PRIVATE_KEY
  const path = join('artifacts', installerName(version))
  const signature = signInstaller(path, version, key)
  writeFileSync(
    'artifacts/latest.json',
    JSON.stringify(manifest(version, signature, notes), null, 2) + '\n',
  )
  console.log('Signed Windows x64 update for version ' + version)
}
