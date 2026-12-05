const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const test = require('node:test')
const {
  AUTH_STARTUP_PROGRESS_PHASES,
  ensureOpenClawStartupTraceAuthPhases,
} = require('../scripts/lib/openclaw-startup-trace-auth-phases-patch.cjs')

function withTraceBundle(source, run) {
  const vendorRoot = mkdtempSync(path.join(tmpdir(), 'automnia-openclaw-startup-trace-'))
  const distRoot = path.join(vendorRoot, 'dist')
  const bundlePath = path.join(distRoot, 'server-startup-trace-fixture.mjs')
  mkdirSync(distRoot)
  writeFileSync(bundlePath, source)
  try {
    return run(vendorRoot, bundlePath)
  } finally {
    rmSync(vendorRoot, { recursive: true, force: true })
  }
}

test('Gateway config-auth subphases become visible and the vendor patch is idempotent', () => {
  const source = [
    'const STARTUP_PROGRESS_PHASES = /* @__PURE__ */ new Set([',
    '\t"process.bootstrap",',
    '\t"config.auth",',
    '\t"ready"',
    ']);',
  ].join('\n')

  withTraceBundle(source, (vendorRoot, bundlePath) => {
    assert.equal(ensureOpenClawStartupTraceAuthPhases(vendorRoot), true)
    const patched = readFileSync(bundlePath, 'utf8')
    let previous = patched.indexOf('\t"config.auth",')
    assert.notEqual(previous, -1)
    for (const phase of AUTH_STARTUP_PROGRESS_PHASES) {
      const next = patched.indexOf(`\t"${phase}",`, previous + 1)
      assert.notEqual(next, -1, `missing progress phase ${phase}`)
      previous = next
    }

    assert.equal(ensureOpenClawStartupTraceAuthPhases(vendorRoot), false)
    assert.equal(readFileSync(bundlePath, 'utf8'), patched)
  })
})

test('Gateway config-auth progress patch fails closed when the startup trace shape changes', () => {
  withTraceBundle('const STARTUP_PROGRESS_PHASES = new Set(["ready"]);', (vendorRoot) => {
    assert.throws(ensureOpenClawStartupTraceAuthPhases.bind(null, vendorRoot), /Expected one Gateway startup trace bundle/)
  })
})
