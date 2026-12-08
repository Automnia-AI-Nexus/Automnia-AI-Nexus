import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffFromText, patchFiles, visibleDiffText } from '../src/components/monitor/responseDiff'

test('unified hunks preserve old and new line numbers and code resembling a file header', () => {
  const files = patchFiles('--- a/src/a.ts\n+++ b/src/a.ts\n@@ -7,2 +12,2 @@\n retained\n--- old\n+++ new\n--- /dev/null\n+++ b/src/b.ts\n@@ -0,0 +1 @@\n+hello')
  assert.deepEqual(files.map(({ path }) => path), ['src/a.ts', 'src/b.ts'])
  assert.deepEqual(files[0].diff.rows.slice(1), [
    { kind: 'context', text: 'retained', oldLine: 7, newLine: 12 },
    { kind: 'remove', text: '-- old', oldLine: 8, newLine: undefined },
    { kind: 'add', text: '++ new', oldLine: undefined, newLine: 13 },
  ])
  assert.equal(files[1].action, 'added')
})

test('OpenClaw patch input keeps separate files, including a deletion without captured lines', () => {
  const files = patchFiles('*** Begin Patch\n*** Delete File: old.ts\n*** Add File: new.ts\n+const value = 3\n*** End Patch')
  assert.deepEqual(files.map(({ path, action }) => ({ path, action })), [{ path: 'old.ts', action: 'removed' }, { path: 'new.ts', action: 'added' }])
  assert.equal(visibleDiffText(files[1].diff), '+const value = 3')
})

test('text replacement keeps distant changed lines and only a small amount of outer context', () => {
  const context = Array.from({ length: 300 }, (_, index) => `line ${index}`).join('\n')
  const preview = diffFromText(`${context}\nbefore`, `${context}\nafter`)
  assert.equal(preview.rows.length, 5)
  assert.equal(preview.added, 1)
  assert.equal(preview.removed, 1)
  assert.equal(preview.shortened, false)
  assert.equal(preview.rows.at(-1)?.text, 'after')
})
