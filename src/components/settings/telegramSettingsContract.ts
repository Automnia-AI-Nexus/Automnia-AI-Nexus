export function isTelegramPreviewStreamingMode(mode: unknown) {
  return mode === 'partial' || mode === 'block'
}

export function telegramToolProgressConfigPath(mode: unknown) {
  return isTelegramPreviewStreamingMode(mode)
    ? 'channels.telegram.streaming.preview.toolProgress'
    : 'channels.telegram.streaming.progress.toolProgress'
}

export function telegramToolProgressDefault(mode: unknown) {
  // OpenClaw keeps progress drafts quiet by default and includes work rows in
  // active answer previews unless the operator opts out.
  return isTelegramPreviewStreamingMode(mode)
}

export function telegramStreamCommandTextConfigPath(mode: unknown) {
  return isTelegramPreviewStreamingMode(mode)
    ? 'channels.telegram.streaming.preview.commandText'
    : 'channels.telegram.streaming.progress.commandText'
}
