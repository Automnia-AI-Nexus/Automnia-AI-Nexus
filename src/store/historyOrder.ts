export function orderedHistory<T extends { id: string }>(items: T[], order: string[], newFirst = false) {
  if (!order.length) return items
  const ranks = new Map(order.map((id, index) => [id, index]))
  // New threads already arrive newest first. Keep their order ahead of
  // manually placed conversations, without rearranging agent/team groups.
  const unranked = newFirst ? -1 : order.length
  return [...items].sort((a, b) => (ranks.get(a.id) ?? unranked) - (ranks.get(b.id) ?? unranked))
}

export function moveHistoryItem(ids: string[], from: string, to: string) {
  const source = ids.indexOf(from)
  const destination = ids.indexOf(to)
  if (source < 0 || destination < 0 || source === destination) return ids
  const next = ids.slice()
  next.splice(source, 1)
  next.splice(destination, 0, from)
  return next
}
