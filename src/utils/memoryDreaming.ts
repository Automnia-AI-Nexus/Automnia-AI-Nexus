// Older Gateway events and saved chats only carry the job name. Never match
// ordinary chat prompts, generated titles or replies that discuss Dreaming.
export function isMemoryDreamingJob(source: string | undefined, name: unknown, message?: unknown) {
  if (source !== 'Cron' && source !== 'Task') return false
  return message === '__openclaw_memory_core_short_term_promotion_dream__'
    || (typeof name === 'string' && /^\s*(?:cron:\s*)?memory dreaming promotion\s*$/i.test(name))
}
