import { apiErrorMessage, apiRequest } from '../../api/client'
import { readSpeechSettings } from '../../speech/speechSettings'
import { requestSpeechMicrophone, preferredRecordingMimeType, decodeAudioToMono16Khz, observeAudioTrackEnd } from '../../speech/audioCapture'
import { encodeSpeechWav, prepareAudioForSpeechRecognition } from '../../speech/audioProcessing'

export async function commandVoice(signal: AbortSignal, phase: (label: string, finish?: () => void) => void) {
  const settings = readSpeechSettings()
  phase('Connecting microphone…')
  const { stream } = await requestSpeechMicrophone(settings, navigator.mediaDevices, signal)
  let ctx: AudioContext | undefined
  let timer: number | undefined
  let unwatch: (() => void) | undefined
  let cancel: (() => void) | undefined
  let audio: Blob
  try {
    signal.throwIfAborted()
    const mimeType = preferredRecordingMimeType()
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks: Blob[] = []
    const finish = () => { if (recorder.state === 'recording') recorder.stop() }
    const analyser = settings.autoStop ? (ctx = new AudioContext()).createAnalyser() : undefined
    if (ctx && analyser) {
      ctx.createMediaStreamSource(stream).connect(analyser)
      void ctx.resume().catch(() => undefined)
    }
    audio = await new Promise<Blob>((resolve, reject) => {
      cancel = () => { finish(); reject(signal.reason) }
      signal.addEventListener('abort', cancel, { once: true })
      unwatch = observeAudioTrackEnd(stream, () => reject(new Error('Microphone disconnected.')))
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      recorder.onerror = () => reject(new Error('Recording failed. Check your microphone.'))
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }))
      recorder.start()
      phase('Listening… Tap mic to finish · Esc to cancel', finish)
      const samples = new Float32Array(analyser?.fftSize || 0)
      const start = Date.now()
      let lastSpeech = 0
      timer = window.setInterval(() => {
        if (Date.now() - start >= settings.maxRecordingSeconds * 1000) return finish()
        if (!analyser) return
        analyser.getFloatTimeDomainData(samples)
        if (samples.reduce((sum, v) => sum + v * v, 0) / samples.length > 0.00018) lastSpeech = Date.now()
        if (lastSpeech && Date.now() - lastSpeech > settings.pauseDurationMs) finish()
      }, 100)
    })
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
    unwatch?.()
    window.clearInterval(timer)
    stream.getTracks().forEach(track => track.stop())
    void ctx?.close().catch(() => undefined)
  }
  signal.throwIfAborted()
  phase('Transcribing…')
  const samples = await decodeAudioToMono16Khz(audio)
  signal.throwIfAborted()
  if (settings.mode === 'local') {
    const { transcribeAudioLocally } = await import('../../speech/localSpeechClient')
    return (await transcribeAudioLocally(samples, undefined, { signal, language: settings.language })).text.trim()
  }
  const file = encodeSpeechWav(prepareAudioForSpeechRecognition(samples).audio)
  const result = await apiRequest<{ text: string }>('/api/speech/transcribe?filename=command.wav', {
    method: 'POST', signal, timeoutMs: 90000, body: file, headers: {
      'Content-Type': file.type, 'X-Speech-Language': settings.language || '',
      'X-Speech-Vocabulary': encodeURIComponent(settings.vocabulary || ''), 'X-Speech-Provider': 'google',
      'X-Speech-Location': settings.googleLocation || 'us',
    },
  })
  if (!result.ok) throw new Error(apiErrorMessage(result.error))
  return result.data.text.trim()
}
