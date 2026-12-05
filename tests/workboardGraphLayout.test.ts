import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workboardGraphLayout } from '../src/components/mission/workboardGraphLayout'

test('workboard graph puts prerequisites before dependents and separates siblings', () => {
  const layout = workboardGraphLayout([{ id: 'finish', dependsOn: ['first', 'second'] }, { id: 'second', dependsOn: [] }, { id: 'first', dependsOn: [] }])
  assert.ok(layout.get('finish')!.x > layout.get('first')!.x)
  assert.ok(layout.get('finish')!.x > layout.get('second')!.x)
  assert.notEqual(layout.get('first')!.y, layout.get('second')!.y)
})

test('workboard graph keeps cyclic tasks visible and ignores missing prerequisites', () => {
  const layout = workboardGraphLayout([{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }, { id: 'c', dependsOn: ['missing'] }])
  assert.equal(layout.size, 3)
  assert.notDeepEqual(layout.get('a'), layout.get('b'))
  assert.ok(layout.get('a')!.x > layout.get('c')!.x)
})
