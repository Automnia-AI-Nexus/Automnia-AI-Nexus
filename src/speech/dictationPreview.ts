import dictationUrl from './dictation.worklet.js?url&no-inline'
import { transcribeAudioLocally } from './localSpeechClient'
import { LOCAL_TRANSCRIPTION_SAMPLE_RATE } from './audioProcessing'

// Preview only. The completed recording still goes through the ordinary
// transcription path exactly once, including vocabulary and retry handling.
export function startDictationPreview(stream: MediaStream, language: string | undefined, ready: () => boolean, show: (text: string) => void) {
  let closed = false
  let busy = false
  let blocks = 0
  let node: AudioWorkletNode | undefined
  let context: AudioContext | undefined
  const stop = () => {
    if (closed) return
    closed = true
    node?.port.close()
    node?.disconnect()
    void context?.close().catch(() => undefined)
  }
  const start = async () => {
    const audio = new AudioContext({ sampleRate: LOCAL_TRANSCRIPTION_SAMPLE_RATE })
    context = audio
    await audio.audioWorklet.addModule(dictationUrl)
    if (closed) return
    const pcm = new Float32Array(LOCAL_TRANSCRIPTION_SAMPLE_RATE * 8)
    node = new AudioWorkletNode(audio, 'automnia-dictation', { numberOfOutputs: 0 })
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (closed) return
      pcm.copyWithin(0, data.length)
      pcm.set(data, pcm.length - data.length)
      blocks++
      // Only one inference at a time. Skip intermediate windows on slower CPUs.
      if (busy || blocks < 3 || blocks % 3 || !ready()) return
      busy = true
      const samples = pcm.slice(-Math.min(pcm.length, blocks * data.length))
      void transcribeAudioLocally(samples, undefined, { language }).then(({ text }) => {
        if (!closed && text.trim()) show(text.trim())
      }).catch(() => { /* silence or unavailable preview */ }).finally(() => { busy = false })
    }
    audio.createMediaStreamSource(stream).connect(node)
    await audio.resume()
  }
  void start().catch(stop)
  return stop
}
