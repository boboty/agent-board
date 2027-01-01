import { createHash } from 'node:crypto'

/**
 * Read the small frontmatter subset used by Agent Board's canonical Skill
 * files. The body is returned verbatim so a copied Skill has the same rules.
 * @param {string} source full SKILL.md text
 * @param {string} label file label for diagnostics
 */
export function parseSkillSource(source, label) {
  const normalized = source.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    throw new Error(`${label}: missing YAML frontmatter`)
  }
  const end = normalized.indexOf('\n---\n', 4)
  if (end < 0) throw new Error(`${label}: unterminated YAML frontmatter`)
  const frontmatter = normalized.slice(4, end)
  const body = normalized.slice(end + 5)
  const fields = {}
  for (const line of frontmatter.split('\n')) {
    if (line.trim() === '') continue
    const match = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line)
    if (!match) throw new Error(`${label}: unsupported frontmatter line ${JSON.stringify(line)}`)
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    fields[match[1]] = value
  }
  if (typeof fields.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fields.name)) {
    throw new Error(`${label}: frontmatter name must be kebab-case`)
  }
  if (typeof fields.description !== 'string' || fields.description.trim() === '') {
    throw new Error(`${label}: frontmatter description is required`)
  }
  if (body.trim() === '') throw new Error(`${label}: skill body is empty`)
  return { name: fields.name, description: fields.description, body }
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}
