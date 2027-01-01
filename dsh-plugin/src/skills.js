import { BUNDLED_SKILLS } from '../skills/generated.js'

/**
 * Register the canonical Agent Board skills as DSH runtime skills. The skill
 * bodies are copied verbatim from the repository's authoritative Skill files
 * by scripts/sync-skills.mjs; the plugin does not add workflow rules.
 * @param {object} ctx plugin context
 */
export function registerSkills(ctx) {
  ctx.inject(['skills'], (skillCtx) => {
    for (const skill of BUNDLED_SKILLS) {
      skillCtx.skills.register({
        name: skill.name,
        description: skill.description,
        content: skill.content,
        source: 'bundled',
        provider: 'dsh-aboard',
        invocation: { modelInvocable: true, userInvocable: true },
      })
    }
  })
}
