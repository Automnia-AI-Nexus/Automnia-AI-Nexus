import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ONLINE_SPEECH_MODEL,
  SpeechTranscriptionError,
  createSpeechTranscriptionService,
} from '../server/services/speech/speechTranscriptionService'

test('online speech transcription keeps credentials server-side and sends audio multipart data', async () => {
  let capturedUrl = ''
  let capturedInit: RequestInit | undefined
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => 'test-secret-key',
    fetch: async (input, init) => {
      capturedUrl = String(input)
      capturedInit = init
      return new Response(JSON.stringify({ text: 'Tell the agents to ship it.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    },
  })

  const result = await service.transcribeOnline({
    bytes: Buffer.from('recorded-audio'),
    mimeType: 'audio/webm;codecs=opus',
    fileName: 'dictation.webm',
  })

  assert.equal(capturedUrl, 'https://api.openai.com/v1/audio/transcriptions')
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), 'Bearer test-secret-key')
  assert.ok(capturedInit?.body instanceof FormData)
  const form = capturedInit.body as FormData
  assert.equal(form.get('model'), ONLINE_SPEECH_MODEL)
  const file = form.get('file')
  assert.ok(file instanceof File)
  assert.equal(file.name, 'dictation.webm')
  assert.equal(file.type, 'audio/webm')
  assert.deepEqual(result, {
    text: 'Tell the agents to ship it.',
    model: ONLINE_SPEECH_MODEL,
    provider: 'openai',
  })
})

test('online speech transcription fails closed when no API key is configured', async () => {
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => '',
    fetch: async () => {
      throw new Error('fetch should not be called')
    },
  })

  await assert.rejects(
    () => service.transcribeOnline({ bytes: Buffer.from('audio'), mimeType: 'audio/webm' }),
    (error: unknown) => error instanceof SpeechTranscriptionError && error.statusCode === 409,
  )
})

test('online speech transcription does not leak upstream response bodies for non-JSON failures', async () => {
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => 'test-secret-key',
    fetch: async () => new Response('upstream internal body', { status: 503 }),
  })

  await assert.rejects(
    () => service.transcribeOnline({ bytes: Buffer.from('audio'), mimeType: 'audio/webm' }),
    (error: unknown) => error instanceof SpeechTranscriptionError && error.statusCode === 502 && !error.message.includes('internal body'),
  )
})

test('accuracy model receives bounded language and literal vocabulary hints', async () => {
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => 'test-key',
    fetch: async (_input, init) => {
      const form = init?.body as FormData
      assert.equal(form.get('model'), 'gpt-transcribe')
      assert.deepEqual(form.getAll('languages[]'), ['fr'])
      assert.equal(form.has('language'), false)
      assert.deepEqual(form.getAll('keywords[]'), ['Automnia', 'Jean', 'OpenClaw'])
      return Response.json({ text: 'Bonjour Jean.' })
    },
  })
  await service.transcribeOnline({ bytes: Buffer.from('audio'), mimeType: 'audio/webm', language: 'fr', vocabulary: 'Automnia, Jean, <OpenClaw>, Jean' })
})

test('empty and oversized recordings never reach the provider', async () => {
  const service = createSpeechTranscriptionService({ resolveOpenAiApiKey: async () => { throw new Error('must validate first') } })
  await assert.rejects(service.transcribeOnline({ bytes: Buffer.alloc(0), mimeType: 'audio/wav' }), { statusCode: 400 })
  await assert.rejects(service.transcribeOnline({ bytes: Buffer.alloc(25 * 1024 * 1024 + 1), mimeType: 'audio/wav' }), { statusCode: 413 })
})

test('cancellation reaches the upstream transcription request', async () => {
  const controller = new AbortController()
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => 'test-key',
    fetch: async (_url, init) => {
      controller.abort()
      assert.equal(init?.signal?.aborted, true)
      throw new DOMException('Canceled', 'AbortError')
    },
  })
  await assert.rejects(service.transcribeOnline({ bytes: Buffer.from('audio'), mimeType: 'audio/webm', signal: controller.signal }), { name: 'AbortError' })
})

function pcmWav(seconds: number) {
  const bytes = Buffer.alloc(44 + seconds * 16000 * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVE', 8)
  bytes.write('fmt ', 12); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

test('Google speech uses regional Chirp 3, vocabulary and splits long WAV recordings', async () => {
  type GoogleSpeechBody = {
    config: {
      languageCodes: string[]
      adaptation?: { phraseSets: Array<{ inlinePhraseSet: { phrases: Array<{ value: string }> } }> }
    }
    content: string
  }
  const requests: Array<{ url: string; body: GoogleSpeechBody; auth: string | null }> = []
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => '',
    resolveGoogleSpeechAuth: async () => ({ projectId: 'test-project-123', accessToken: 'google-token' }),
    fetch: async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) as GoogleSpeechBody, auth: new Headers(init?.headers).get('authorization') })
      return Response.json({ results: [{ alternatives: [{ transcript: `Part ${requests.length}.` }] }] })
    },
  })
  const result = await service.transcribeGoogle({ bytes: pcmWav(61), language: 'fr', vocabulary: 'Automnia, Jean, Automnia', location: 'eu' })
  assert.equal(result.text, 'Part 1. Part 2.')
  assert.equal(requests.length, 2)
  assert.match(requests[0].url, /^https:\/\/eu-speech\.googleapis\.com\/v2\/projects\/test-project-123\/locations\/eu\/recognizers\/_:recognize$/)
  assert.equal(requests[0].auth, 'Bearer google-token')
  assert.deepEqual(requests[0].body.config.languageCodes, ['fr-FR'])
  assert.deepEqual(requests[0].body.config.adaptation.phraseSets[0].inlinePhraseSet.phrases, [{ value: 'Automnia' }, { value: 'Jean' }])
  assert.equal(Buffer.from(requests[0].body.content, 'base64').readUInt32LE(40), 55 * 32000)
  assert.equal(Buffer.from(requests[1].body.content, 'base64').readUInt32LE(40), 6 * 32000)
})

test('Google speech rejects malformed audio and missing credentials', async () => {
  const service = createSpeechTranscriptionService({ resolveOpenAiApiKey: async () => '', resolveGoogleSpeechAuth: async () => null })
  await assert.rejects(service.transcribeGoogle({ bytes: Buffer.from('bad') }), { statusCode: 400 })
  await assert.rejects(service.transcribeGoogle({ bytes: pcmWav(1) }), { statusCode: 409 })
})

test('hosted Google speech forwards the recording and maps service errors', async () => {
  const bytes = pcmWav(1)
  const controller = new AbortController()
  let captured: { bytes: Buffer; language?: string; vocabulary?: string; location?: 'us' | 'eu'; signal?: AbortSignal } | undefined
  const service = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => '',
    transcribeGoogleHosted: async (input) => {
      captured = input
      return { text: 'Bonjour.', model: 'chirp_3', provider: 'google' }
    },
  })
  assert.deepEqual(await service.transcribeGoogle({ bytes, language: 'fr', vocabulary: 'Automnia', location: 'eu', signal: controller.signal }), {
    text: 'Bonjour.', model: 'chirp_3', provider: 'google',
  })
  assert.equal(captured?.bytes, bytes)
  assert.equal(captured?.location, 'eu')
  assert.equal(captured?.language, 'fr')
  assert.equal(captured?.vocabulary, 'Automnia')
  assert.equal(captured?.signal, controller.signal)

  const failing = createSpeechTranscriptionService({
    resolveOpenAiApiKey: async () => '',
    transcribeGoogleHosted: async () => { throw Object.assign(new Error('License required'), { statusCode: 409 }) },
  })
  await assert.rejects(failing.transcribeGoogle({ bytes }), { message: 'License required', statusCode: 409 })
})
