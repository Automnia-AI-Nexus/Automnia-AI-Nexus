type TaskLink = { id: string; dependsOn: string[] }

/** Place prerequisites before dependents; keep cyclic or unresolved tasks visible. */
export function workboardGraphLayout(tasks: TaskLink[]): Map<string, { x: number; y: number }> {
  const ids = new Set(tasks.map((task) => task.id))
  const children = new Map(tasks.map((task) => [task.id, [] as string[]]))
  const pending = new Map<string, number>()
  const depth = new Map(tasks.map((task) => [task.id, 0]))
  for (const task of tasks) {
    const dependencies = [...new Set(task.dependsOn)].filter((id) => ids.has(id))
    pending.set(task.id, dependencies.length)
    for (const id of dependencies) children.get(id)?.push(task.id)
  }
  const queue = tasks.filter((task) => pending.get(task.id) === 0).map((task) => task.id)
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    for (const child of children.get(id) || []) {
      depth.set(child, Math.max(depth.get(child) || 0, (depth.get(id) || 0) + 1))
      const remaining = (pending.get(child) || 0) - 1
      pending.set(child, remaining)
      if (remaining === 0) queue.push(child)
    }
  }
  const cyclicDepth = Math.max(0, ...depth.values()) + 1
  const rows = new Map<number, number>()
  const positions = new Map<string, { x: number; y: number }>()
  for (const task of tasks) {
    const column = (pending.get(task.id) || 0) > 0 ? cyclicDepth : depth.get(task.id) || 0
    const row = rows.get(column) || 0
    positions.set(task.id, { x: column * 250, y: row * 105 })
    rows.set(column, row + 1)
  }
  return positions
}
