// Resample before sharing. This also drops metadata, including EXIF location.
export async function portraitData(name: string, src?: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not prepare the profile picture.')
  ctx.fillStyle = '#25554b'
  ctx.fillRect(0, 0, 256, 256)
  if (src) {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.referrerPolicy = 'no-referrer'
    image.src = src
    await image.decode()
    const side = Math.min(image.naturalHeight, image.naturalWidth)
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 256, 256)
  } else {
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '600 104px system-ui'
    const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('')
    ctx.fillText(initials.toLocaleUpperCase() || 'A', 128, 130, 224)
  }
  return canvas.toDataURL('image/jpeg', 0.88)
}

export async function packagePortrait(name: string, src?: string) {
  const data = await portraitData(name, src)
  const bytes = Uint8Array.from(atob(data.split(',')[1]), char => char.charCodeAt(0))
  return new File([bytes], 'profile.jpg', { type: 'image/jpeg' })
}
