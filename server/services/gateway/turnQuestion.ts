import { z } from 'zod'

const item = z.object({
  questionId: z.string().min(1), question: z.string().min(1),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
  multiSelect: z.boolean().optional(), isOther: z.boolean().optional(),
  isSecret: z.literal(false).optional(), secretStore: z.never().optional(),
  resource: z.never().optional(), presentation: z.string().refine(v => v !== 'form').optional(),
})
const pending = z.object({
  id: z.string().min(1), status: z.literal('pending'), expiresAtMs: z.number(),
  runId: z.string(), sessionKey: z.string(), agentId: z.string().optional(),
  questions: z.array(item).min(1).max(20),
})
export type BarAnswer = { id: string; values: string[][] }

export function turnQuestion(payload: unknown, turn: { runId: string; sessionKey: string; agentId: string }) {
  const list = z.object({ questions: z.array(z.unknown()) }).parse(payload)
  for (const raw of list.questions) {
    const result = pending.safeParse(raw)
    if (!result.success) continue
    const q = result.data
    if (q.runId !== turn.runId || q.sessionKey !== turn.sessionKey || (q.agentId && q.agentId !== turn.agentId)
      || q.expiresAtMs <= Date.now()) continue
    return { id: q.id, expiresAtMs: q.expiresAtMs, items: q.questions.map(item => ({
      key: item.questionId, text: item.question, options: item.options, multiple: !!item.multiSelect,
      custom: !item.options.length || !!item.isOther,
    })) }
  }
  return null
}

export function questionResolution(question: ReturnType<typeof turnQuestion>, answer: BarAnswer) {
  if (!question || question.id !== answer.id || question.items.length !== answer.values.length) throw new Error('Question changed')
  const answers = Object.fromEntries(question.items.map((item, index) => {
    const values = answer.values[index]
    if (!values.length || (!item.multiple && values.length !== 1) ||
      values.some(value => !value.trim() || (!item.custom && !item.options.some(option => option.label === value)))) {
      throw new Error('Invalid answer')
    }
    return [item.key, values]
  }))
  return { id: question.id, answers: { answers } }
}
