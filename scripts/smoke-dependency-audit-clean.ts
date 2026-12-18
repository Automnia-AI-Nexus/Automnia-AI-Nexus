import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

type AuditMetadata = {
  vulnerabilities?: Record<string, number>
}

type AuditReport = {
  vulnerabilities?: Record<string, unknown>
  metadata?: AuditMetadata
}

const npmExecPath = process.env.npm_execpath

function getNpmInvocation(args: string[]) {
  if (npmExecPath) {
    return {
      command: process.execPath,
      args: [npmExecPath, 'audit', '--json', ...args],
      shell: false,
    }
  }

  return {
    command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
    args: ['audit', '--json', ...args],
    shell: process.platform === 'win32',
  }
}

function parseAuditJson(label: string, stdout: string, stderr: string): AuditReport {
  const payload = stdout.trim()
  assert.ok(payload, `${label} npm audit did not return JSON output: ${stderr.trim()}`)
  try {
    return JSON.parse(payload) as AuditReport
  } catch (error) {
    assert.fail(`${label} npm audit returned invalid JSON: ${(error as Error).message}`)
  }
}

function runAudit(label: string, args: string[], cwd: string) {
  const invocation = getNpmInvocation(args)
  const result = spawnSync(invocation.command, invocation.args, {
    cwd,
    encoding: 'utf8',
    env: process.env,
    shell: invocation.shell,
    windowsHide: true,
  })
  if (result.error) throw result.error

  const report = parseAuditJson(label, result.stdout, result.stderr)
  const counts = report.metadata?.vulnerabilities
  assert.ok(counts && report.vulnerabilities, `${label} npm audit returned an incomplete report`)
  const entries = Object.keys(report.vulnerabilities)

  assert.equal(entries.length, 0, `${label} npm audit reported vulnerabilities: ${entries.join(', ')}`)
  assert.equal(counts.total, 0, `${label} npm audit must report zero vulnerabilities, got ${JSON.stringify(counts)}`)
  assert.equal(result.status, 0, `${label} npm audit exited ${result.status}: ${result.stderr.trim()}`)

  return counts
}

const root = process.cwd()
const projects = [
  ['root', root],
  ['gcloud service', path.join(root, 'infra', 'gcloud', 'service')],
  ['Shopify app', path.join(root, 'infra', 'gcloud', 'shopify-app-new', 'automnia-ai-nexus')],
] as const

for (const [label, cwd] of projects) {
  const full = runAudit(`${label} full`, [], cwd)
  const production = runAudit(`${label} production-only`, ['--omit=dev'], cwd)
  console.log(`dependency audit clean: ${label} full=${full.total}, production=${production.total}`)
}
