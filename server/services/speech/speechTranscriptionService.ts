export const ONLINE_SPEECH_MODEL = 'gpt-transcribe'
export const ONLINE_SPEECH_UPLOAD_LIMIT_BYTES = 25 * 1024 * 1024

export type SpeechTranscriptionService = ReturnType<typeof createSpeechTranscriptionService>

type SpeechTranscriptionServiceOptions = {
  fetch?: typeof fetch
  resolveOpenAiApiKey: () => Promise<string>
  resolveGoogleSpeechAuth?: (signal?: AbortSignal) => Promise<{ projectId: string; accessToken: string } | null>
  transcribeGoogleHosted?: (input: {
    bytes: Buffer
    language?: string
    vocabulary?: string
    location?: 'us' | 'eu'
    signal?: AbortSignal
  }) => Promise<{ text: string; model: string; provider: 'google' }>
}

export class SpeechTranscriptionError extends Error {
  statusCode: number

  constructor(message: string, statusCode: number) {
    super(message)
    this.name = 'SpeechTranscriptionError'
    this.statusCode = statusCode
  }
}

function audioFileName(mimeType: string, requestedName?: string) {
  const safeRequestedName = requestedName?.trim().replace(/[^a-zA-Z0-9._-]/g, '_')
  if (safeRequestedName && /\.(?:flac|mp3|mp4|mpeg|mpga|m4a|ogg|wav|webm)$/i.test(safeRequestedName)) {
    return safeRequestedName
  }
  if (mimeType.includes('ogg')) return 'voice-input.ogg'
  if (mimeType.includes('mp4')) return 'voice-input.m4a'
  if (mimeType.includes('wav')) return 'voice-input.wav'
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'voice-input.mp3'
  return 'voice-input.webm'
}

async function upstreamErrorMessage(response: Response, provider = 'OpenAI') {
  const text = await response.text().catch(() => '')
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown }
    const message = parsed.error?.message ?? parsed.message
    if (typeof message === 'string' && message.trim()) return message.trim()
  } catch {
    // Use a stable status-only message for non-JSON upstream failures.
  }
  return `${provider} transcription returned HTTP ${response.status}.`
}

export function createSpeechTranscriptionService(options: SpeechTranscriptionServiceOptions) {
  const fetchImpl = options.fetch ?? fetch

  async function transcribeGoogle(input: { bytes: Buffer; language?: string; vocabulary?: string; projectId?: string; location?: string; signal?: AbortSignal }) {
    if (options.transcribeGoogleHosted) {
      try {
        return await options.transcribeGoogleHosted({
          bytes: input.bytes,
          language: input.language,
          vocabulary: input.vocabulary,
          location: input.location === 'eu' ? 'eu' : 'us',
          signal: input.signal,
        })
      } catch (error) {
        if (error instanceof SpeechTranscriptionError) throw error
        const statusCode = error && typeof error === 'object' && 'statusCode' in error
          ? Number(error.statusCode)
          : 502
        throw new SpeechTranscriptionError(error instanceof Error ? error.message : 'Automnia Cloud voice transcription could not finish.', Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599 ? statusCode : 502)
      }
    }
    const { bytes } = input
    if (!bytes.length) throw new SpeechTranscriptionError('The voice recording was empty.', 400)
    if (bytes.length > ONLINE_SPEECH_UPLOAD_LIMIT_BYTES) throw new SpeechTranscriptionError('The voice recording is too large.', 413)
    // The app sends mono 16-bit 16 kHz PCM WAV. Split it into sub-minute requests
    // because Google synchronous recognition limits inline audio to one minute.
    if (bytes.length < 46 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE' || bytes.toString('ascii', 36, 40) !== 'data' || bytes.readUInt16LE(20) !== 1 || bytes.readUInt16LE(22) !== 1 || bytes.readUInt32LE(24) !== 16000 || bytes.readUInt16LE(34) !== 16 || bytes.readUInt32LE(40) !== bytes.length - 44 || (bytes.length - 44) % 2 !== 0) {
      throw new SpeechTranscriptionError('Google Cloud voice input requires a mono 16 kHz WAV recording.', 400)
    }
    const auth = await options.resolveGoogleSpeechAuth?.(input.signal)
    if (!auth?.accessToken) throw new SpeechTranscriptionError('Google Cloud voice input needs a Google Cloud sign-in. Connect Google in Provider Auth or configure gcloud.', 409)
    const project = (input.projectId || auth.projectId).trim()
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new SpeechTranscriptionError('Enter a valid Google Cloud project ID in Voice settings.', 400)
    const location = input.location === 'eu' ? 'eu' : 'us'
    const languages: Record<string, string> = { en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', pt: 'pt-BR', it: 'it-IT', ht: 'ht-HT', ja: 'ja-JP', ko: 'ko-KR', zh: 'cmn-Hans-CN', ar: 'ar-XA', hi: 'hi-IN', ru: 'ru-RU', uk: 'uk-UA' }
    const phrases = [...new Set((input.vocabulary || '').slice(0, 1000).split(/[,\n]/).map((term) => term.replace(/[<>\r\n]/g, '').trim()).filter(Boolean))].slice(0, 50)
    const config = {
      autoDecodingConfig: {},
      languageCodes: [languages[input.language || ''] || 'auto'],
      model: 'chirp_3',
      ...(phrases.length ? { adaptation: { phraseSets: [{ inlinePhraseSet: { phrases: phrases.map((value) => ({ value })) } }] } } : {}),
    }
    const texts: string[] = []
    const chunkBytes = 55 * 16000 * 2
    for (let offset = 44; offset < bytes.length; offset += chunkBytes) {
      input.signal?.throwIfAborted()
      const data = bytes.subarray(offset, Math.min(offset + chunkBytes, bytes.length))
      const header = Buffer.from(bytes.subarray(0, 44))
      header.writeUInt32LE(36 + data.length, 4)
      header.writeUInt32LE(data.length, 40)
      const response = await fetchImpl(`https://${location}-speech.googleapis.com/v2/projects/${project}/locations/${location}/recognizers/_:recognize`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.accessToken}`, 'Content-Type': 'application/json', 'X-Goog-User-Project': project },
        body: JSON.stringify({ config, content: Buffer.concat([header, data]).toString('base64') }),
        signal: input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
      })
      if (!response.ok) {
        const detail = await upstreamErrorMessage(response, 'Google Cloud')
        throw new SpeechTranscriptionError(`Google Cloud Speech-to-Text: ${detail}`, response.status === 401 || response.status === 403 ? 409 : response.status >= 400 && response.status < 500 ? response.status : 502)
      }
      const payload = await response.json() as { results?: Array<{ alternatives?: Array<{ transcript?: unknown }> }> }
      for (const result of payload.results || []) {
        const text = result.alternatives?.[0]?.transcript
        if (typeof text === 'string' && text.trim()) texts.push(text.trim())
      }
    }
    const text = texts.join(' ')
    if (!text) throw new SpeechTranscriptionError('Google Cloud processed the recording but did not recognize speech.', 422)
    return { text, model: 'chirp_3', provider: 'google' as const }
  }

  async function transcribeOnline(input: { bytes: Buffer; mimeType: string; fileName?: string; language?: string; vocabulary?: string; signal?: AbortSignal }) {
    if (!input.bytes.length) throw new SpeechTranscriptionError('The voice recording was empty.', 400)
    if (input.bytes.length > ONLINE_SPEECH_UPLOAD_LIMIT_BYTES) {
      throw new SpeechTranscriptionError('The voice recording is too large. Use a shorter recording (maximum upload: 25 MB).', 413)
    }

    const apiKey = (await options.resolveOpenAiApiKey()).trim()
    if (!apiKey) {
      throw new SpeechTranscriptionError('Online voice input needs an OpenAI API key. Add one in Provider Auth or switch voice input back to Local.', 409)
    }

    const mimeType = input.mimeType.split(';')[0]?.trim().toLowerCase() || 'audio/webm'
    const form = new FormData()
    form.set('model', ONLINE_SPEECH_MODEL)
    form.set('response_format', 'json')
    if (input.language && /^[a-z]{2}$/.test(input.language)) form.append('languages[]', input.language)
    const keywords = (input.vocabulary || '').slice(0, 1000).split(/[,\n]/)
      .map((term) => term.replace(/[<>\r\n]/g, '').trim()).filter(Boolean).slice(0, 50)
    for (const keyword of new Set(keywords)) form.append('keywords[]', keyword)
    form.set('file', new Blob([new Uint8Array(input.bytes)], { type: mimeType }), audioFileName(mimeType, input.fileName))

    const response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
    })
    if (!response.ok) {
      throw new SpeechTranscriptionError(await upstreamErrorMessage(response), response.status >= 400 && response.status < 500 ? response.status : 502)
    }

    const payload = await response.json() as { text?: unknown }
    const text = typeof payload.text === 'string' ? payload.text.trim() : ''
    if (!text) throw new SpeechTranscriptionError('Online transcription completed without recognized speech.', 422)
    return { text, model: ONLINE_SPEECH_MODEL, provider: 'openai' as const }
  }

  return { transcribeOnline, transcribeGoogle }
}
