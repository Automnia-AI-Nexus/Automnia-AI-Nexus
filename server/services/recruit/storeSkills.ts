import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { storeSkills } from '../../../src/shared/agentPackage'

// The caller owns a newly created, private workspace. No package paths or raw front matter.
export async function installStoreSkills(workspace: string, input: unknown) {
  const skills = storeSkills.parse(input)
  if (!skills.length) return
  const root = join(workspace, 'skills')
  await mkdir(root, { mode: 0o700 })
  for (const skill of skills) {
    const dir = join(root, 'store-' + skill.id)
    await mkdir(dir, { mode: 0o700 })
    const content = [
      '---', 'name: store-' + skill.id, 'description: ' + JSON.stringify(skill.description),
      'user-invocable: true', 'disable-model-invocation: ' + Boolean(skill.manual),
      '---', '', skill.instructions, '',
    ].join('\n')
    await writeFile(join(dir, 'SKILL.md'), content, { flag: 'wx', mode: 0o600 })
  }
}
