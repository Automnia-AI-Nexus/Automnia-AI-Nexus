// An opt-out also applies to corrections attached to the same user turn.
export const privateTurn = /\b(?:do not|don't|don’t|never)\s+(?:(?:ever|please)\s+)?(?:save|store|remember|record|retain|log)|\boff[ -]the[ -]record\b|\bforget (?:this|that)\b/i

// Require exact matches for issue numbers and mixed identifiers. Ordinary
// words still allow inflections such as "ship" and "shipping".
export function topicIndex(text: string, word: string, start = 0) {
  if (!/\d/.test(word)) return text.indexOf(word, start)
  const boundary = /[\p{L}\d_-]/u
  for (let i = text.indexOf(word, start); i !== -1; i = text.indexOf(word, i + word.length)) {
    if (!boundary.test(text[i - 1] || '') && !boundary.test(text[i + word.length] || '')) return i
  }
  return -1
}
