export const mediaTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', flac: 'audio/flac',
  oga: 'audio/ogg', ogg: 'audio/ogg', opus: 'audio/ogg', aif: 'audio/aiff', aiff: 'audio/aiff',
  caf: 'audio/x-caf', amr: 'audio/amr',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', mpg: 'video/mpeg', mpeg: 'video/mpeg', mpegps: 'video/mpeg', '3gp': 'video/3gpp',
  wmv: 'video/x-ms-wmv', flv: 'video/x-flv', ogv: 'video/ogg',
}

export function mediaMime(path: string) {
  const ext = path.split(/[?#]/, 1)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
  return ext && Object.hasOwn(mediaTypes, ext) ? mediaTypes[ext] : ''
}

export function mediaKind(path: string) {
  return mediaMime(path).split('/')[0] as 'image' | 'audio' | 'video' | ''
}
