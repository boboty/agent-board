import { access, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { parseSkillSource, sha256 } from './skill-format.mjs'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repositoryRoot = path.resolve(packageRoot, '..')
const failures = []

function check(condition, message) {
  if (!condition) failures.push(message)
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

async function exists(file) {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

const manifest = await readJson(path.join(packageRoot, 'package.json'))
check(manifest.name === 'dsh-aboard', 'package name must be dsh-aboard')
check(/^\d+\.\d+\.\d+$/.test(manifest.version), 'package version must be a release SemVer')
check(manifest.license === 'Apache-2.0', 'package license must be Apache-2.0')
check(manifest.type === 'module', 'package type must be module')
check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must point to cordis.patch.yml')
check(typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.length > 0, 'engines.dsh is required')
check(manifest.dependencies === undefined, 'runtime dependencies must stay empty; use host peers only')
check(manifest.optionalDependencies === undefined, 'optionalDependencies must stay empty for a script-free install')

const exports = manifest.exports ?? {}
for (const [key, target] of Object.entries(exports)) {
  if (key.includes('*')) continue
  check(await exists(path.join(packageRoot, target)), `exports.${key} target does not exist: ${target}`)
}
check(await exists(path.join(packageRoot, manifest.main)), 'package main does not exist')
check(await exists(path.join(packageRoot, 'cordis.patch.yml')), 'cordis.patch.yml does not exist')
check(await exists(path.join(packageRoot, 'README.md')), 'README.md does not exist')
check(await exists(path.join(packageRoot, 'README.zh-CN.md')), 'README.zh-CN.md does not exist')
check(await exists(path.join(packageRoot, 'CHANGELOG.md')), 'CHANGELOG.md does not exist')
check(await exists(path.join(packageRoot, 'LICENSE')), 'LICENSE does not exist')
check(await exists(path.join(packageRoot, 'NOTICE')), 'NOTICE does not exist')

const patch = await readFile(path.join(packageRoot, 'cordis.patch.yml'), 'utf8')
check(/id:\s*aboard\b/.test(patch), 'cordis.patch.yml must insert a row with id aboard')
check(/name:\s*dsh-aboard\b/.test(patch), 'cordis.patch.yml must name dsh-aboard')

const locales = [
  ['en', 'docs/DETAIL.md'],
  ['zh', 'docs/DETAIL.zh.md'],
]
for (const [language, detail] of locales) {
  const file = path.join(packageRoot, 'locale', `${language}.json`)
  const locale = await readJson(file)
  check(typeof locale.meta?.title === 'string' && locale.meta.title.trim() !== '', `${language}: meta.title is required`)
  check(typeof locale.meta?.description === 'string' && locale.meta.description.trim() !== '', `${language}: meta.description is required`)
  check(locale.meta?.detail === detail, `${language}: meta.detail must be ${detail}`)
  check(!/[<>]|https?:\/\//.test(locale.meta?.title ?? ''), `${language}: meta.title must be plain text`)
  check(!/[<>]|https?:\/\//.test(locale.meta?.description ?? ''), `${language}: meta.description must be plain text`)
  const detailPath = path.join(packageRoot, detail)
  check(await exists(detailPath), `${language}: detail document is missing`)
  if (await exists(detailPath)) {
    const detailText = await readFile(detailPath, 'utf8')
    const nonEmpty = detailText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    check(nonEmpty.length === 1 && /^!\[[^\]]+\]\([^)]+\)$/.test(nonEmpty[0]), `${language}: detail document must contain exactly one image line`)
    const match = /\]\(([^)]+)\)/.exec(nonEmpty[0] ?? '')
    if (match) {
      const image = path.resolve(path.dirname(detailPath), match[1])
      check(image.startsWith(packageRoot + path.sep), `${language}: detail image must stay inside the package`)
      check(await exists(image), `${language}: detail image does not exist: ${match[1]}`)
      if (await exists(image)) check((await stat(image)).size <= 1024 * 1024, `${language}: detail image exceeds 1 MiB`)
    }
  }
}

const iconPath = path.join(packageRoot, manifest.icon)
check(await exists(iconPath), 'icon does not exist')
if (await exists(iconPath)) {
  const iconText = await readFile(iconPath, 'utf8')
  const iconGeometry = iconText.replace('xmlns="http://www.w3.org/2000/svg"', '')
  check((await stat(iconPath)).size <= 256 * 1024, 'icon must be at most 256 KiB')
  for (const forbidden of ['<script', '<style', '<text', '<image', '<foreignObject', 'href=', 'http://', 'https://', ' onload=', ' onclick=']) {
    check(!iconGeometry.includes(forbidden), `icon contains forbidden content: ${forbidden}`)
  }
}

const previewPath = path.join(packageRoot, 'docs', 'preview.svg')
if (await exists(previewPath)) {
  const previewText = await readFile(previewPath, 'utf8')
  const previewGeometry = previewText.replace('xmlns="http://www.w3.org/2000/svg"', '')
  check(previewText.includes('viewBox="0 0 640 360"'), 'preview.svg must use the 640x360 feature image canvas')
  for (const forbidden of ['<script', '<style', '<text', '<image', '<foreignObject', 'href=', 'http://', 'https://']) {
    check(!previewGeometry.includes(forbidden), `preview.svg contains forbidden content: ${forbidden}`)
  }
}
check(await exists(previewPath), 'docs/preview.svg does not exist')

const skillManifest = await readJson(path.join(packageRoot, 'skills', 'manifest.json'))
check(skillManifest.version === 1, 'skills manifest version must be 1')
check(Array.isArray(skillManifest.skills) && skillManifest.skills.length === 2, 'skills manifest must contain two canonical skills')

const generated = await import(`${pathToFileURL(path.join(packageRoot, 'skills', 'generated.js')).href}?check=${Date.now()}`)
check(Array.isArray(generated.BUNDLED_SKILLS) && generated.BUNDLED_SKILLS.length === 2, 'generated skills must contain two canonical skills')

for (const entry of skillManifest.skills ?? []) {
  const sourcePath = path.join(repositoryRoot, entry.source)
  if (await exists(sourcePath)) {
    const source = await readFile(sourcePath, 'utf8')
    const parsed = parseSkillSource(source, entry.source)
    check(entry.sourceSha256 === sha256(source), `${entry.name}: packaged Skill is stale; run npm run sync:skills`)
    check(entry.contentSha256 === sha256(parsed.body), `${entry.name}: packaged content hash is stale`)
    const skill = generated.BUNDLED_SKILLS.find((candidate) => candidate.name === entry.name)
    check(skill?.content === parsed.body, `${entry.name}: generated body differs from canonical source`)
    check(skill?.description === parsed.description, `${entry.name}: generated description differs from canonical source`)
  }
  check(await exists(path.join(packageRoot, 'skills', `${entry.name}.md`)), `${entry.name}: markdown copy is missing`)
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`dsh-aboard check: ${failure}`)
  process.exit(1)
}
console.log('dsh-aboard package checks passed')
