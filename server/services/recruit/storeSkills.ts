import { mkdir, writeFile, lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertContainedRegularFilePath } from '../filesystem/atomicControlFile'
import { storeSkills } from '../../../src/shared/agentPackage'

// Only round-trip the exact Markdown format installed below. External skills
// may include executables, credentials or dependencies we cannot package.
export async function readStoreSkills(workspace: string) {
  const root = join(workspace, 'skills')
  if (!(await lstat(workspace).catch(() => null))?.isDirectory()
    || !(await lstat(root).catch(() => null))?.isDirectory()) return []
  const skills = []
  const dirs = await readdir(root, { withFileTypes: true })
  for (const dir of dirs) {
    if (!dir.isDirectory() || !/^store-[a-z][a-z0-9-]{0,47}$/.test(dir.name)) continue
    const file = join(root, dir.name, 'SKILL.md')
    const info = await lstat(file).catch(() => null)
    if (!info?.isFile() || info.nlink !== 1 || info.size > 70000) continue
    const safe = await assertContainedRegularFilePath(file, { allowedRoots: [root] })
    const lines = (await readFile(safe, 'utf8')).split(/\r?\n/)
    if (lines[0] !== '---' || lines[1] !== 'name: ' + dir.name || !lines[2]?.startsWith('description: "')
      || lines[3] !== 'user-invocable: true' || !/^disable-model-invocation: (true|false)$/.test(lines[4])
      || lines[5] !== '---') continue
    let description: unknown
    try { description = JSON.parse(lines[2].slice(13)) } catch { continue }
    const result = storeSkills.safeParse([{
      id: dir.name.slice(6), description, manual: lines[4].endsWith('true'), instructions: lines.slice(6).join('\n'),
    }])
    if (result.success) skills.push(result.data[0])
    if (skills.length === 12) break
  }
  return skills
}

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
