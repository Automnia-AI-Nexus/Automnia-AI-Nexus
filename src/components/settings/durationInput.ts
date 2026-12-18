/** Whole or decimal minutes, or an exact m:ss[.sss] for old sub-minute timers. */
export function readMinutes(text: string) {
  const value = text.trim().replace(',', '.')
  const clock = /^(\d+):([0-5]\d(?:\.\d{1,3})?)$/.exec(value)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ? Math.round(Number(value) * 60000) / 1000 : NaN
}

export function durationClock(ms: number) {
  const value = Math.max(0, Math.round(ms))
  const minutes = Math.floor(value / 60000)
  const seconds = String(Math.floor(value / 1000) % 60).padStart(2, '0')
  const fraction = String(value % 1000).padStart(3, '0').replace(/0+$/, '')
  return minutes + ':' + seconds + (fraction ? '.' + fraction : '')
}

export function minutesText(seconds: number) {
  return seconds % 60 === 0 ? String(seconds / 60) : durationClock(seconds * 1000)
}

export function durationLabel(ms: number) {
  if (ms % 60000 !== 0) return durationClock(ms)
  const minutes = ms / 60000
  if (minutes < 60) return minutes + ' min'
  return Math.floor(minutes / 60) + ' hr' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '')
}
