// Copy mono PCM in half-second blocks. No audio is sent to the speakers.
class DictationProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.samples = new Float32Array(sampleRate / 2)
    this.position = 0
  }
  process(inputs) {
    const input = inputs[0]?.[0]
    if (!input) return true
    for (const sample of input) {
      this.samples[this.position++] = sample
      if (this.position === this.samples.length) {
        this.port.postMessage(this.samples)
        this.position = 0
      }
    }
    return true
  }
}
registerProcessor('automnia-dictation', DictationProcessor)
