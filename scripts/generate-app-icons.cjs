const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const sourceFiles = ['icon.svg', 'icon-wordmark.svg']
const manifestName = 'icon-assets.json'
const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const icnsSizes = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024, ic11: 32, ic12: 64, ic13: 256, ic14: 512 }
const appxSizes = { 'StoreLogo.png': [50, 50], 'Square44x44Logo.png': [44, 44], 'Square150x150Logo.png': [150, 150], 'Wide310x150Logo.png': [310, 150] }
const targetSizes = [16, 24, 32, 48, 64, 256]
const generatedFiles = [
  'icon.png', 'trayTemplate.svg',
  '../public/brand/automnia-ai-nexus-app-icon.png',
  '../public/brand/automnia-ai-nexus-emblem-v2.png',
  '../public/brand/command-console-icon-generated.png',
  '../public/brand/automnia-ai-nexus-logo-transparent-cropped.png',
  'icon.ico', 'icon.icns', 'trayTemplate.png', 'trayTemplate@2x.png',
  ...Object.keys(appxSizes).flatMap((name) => [`appx/${name}`, `appx/${name.replace('.png', '.scale-200.png')}`]),
  ...targetSizes.flatMap((size) => [
    `appx/Square44x44Logo.targetsize-${size}.png`,
    `appx/Square44x44Logo.targetsize-${size}_altform-unplated.png`,
  ]),
]

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function hashIconAsset(buildDir, name) {
  const bytes = fs.readFileSync(path.join(buildDir, name))
  // Git can check out the SVG with CRLF on Windows. The manifest hashes its
  // canonical text, while raster assets must still match byte for byte.
  return sha256(name.endsWith('.svg') ? bytes.toString('utf8').replace(/\r\n/g, '\n') : bytes)
}

// Small ICO representations use 32-bit DIBs so the .NET launcher compiler and
// Windows tray can load them. The 256px shell representation uses PNG.
async function encodeIco(sharp, source) {
  const images = []
  for (const size of icoSizes) {
    if (size === 256) {
      images.push(await sharp(source).resize(size, size).png().toBuffer())
      continue
    }
    const rgba = await sharp(source).resize(size, size).ensureAlpha().raw().toBuffer()
    const maskStride = Math.ceil(size / 32) * 4
    const pixelsLength = size * size * 4
    const dib = Buffer.alloc(40 + pixelsLength + maskStride * size)
    dib.writeUInt32LE(40, 0)
    dib.writeInt32LE(size, 4)
    dib.writeInt32LE(size * 2, 8)
    dib.writeUInt16LE(1, 12)
    dib.writeUInt16LE(32, 14)
    dib.writeUInt32LE(pixelsLength, 20)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const input = (y * size + x) * 4
        const output = 40 + ((size - y - 1) * size + x) * 4
        dib[output] = rgba[input + 2]
        dib[output + 1] = rgba[input + 1]
        dib[output + 2] = rgba[input]
        dib[output + 3] = rgba[input + 3]
        if (rgba[input + 3] === 0) dib[40 + pixelsLength + (size - y - 1) * maskStride + (x >> 3)] |= 0x80 >> (x & 7)
      }
    }
    images.push(dib)
  }
  const directory = Buffer.alloc(6 + icoSizes.length * 16)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(icoSizes.length, 4)
  let offset = directory.length
  images.forEach((data, index) => {
    const entry = 6 + index * 16
    directory[entry] = icoSizes[index] % 256
    directory[entry + 1] = icoSizes[index] % 256
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(data.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += data.length
  })
  return Buffer.concat([directory, ...images])
}

async function generateAppIcons(root) {
  const sharp = require('sharp')
  const buildDir = path.join(root, 'build')
  const atom = fs.readFileSync(path.join(buildDir, 'icon.svg'), 'utf8')
  const emblem = await sharp(Buffer.from(atom)).png().toBuffer()
  // Leave transparent space around the native tile. The standalone atom and
  // wordmark in the app keep their original size and transparent background.
  const tile = Buffer.from('<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg"><rect x="80" y="80" width="864" height="864" rx="189" fill="#0c171b"/></svg>')
  const source = await sharp(tile).composite([
    { input: await sharp(emblem).resize(728).png().toBuffer() },
  ]).png().toBuffer()
  // Outline the lettering once so native builds need no local fonts.
  const lockup = await sharp({ create: { width: 1664, height: 360, channels: 4, background: '#00000000' } })
    .composite([
      { input: await sharp(emblem).resize(360).png().toBuffer(), left: 0, top: 0 },
      { input: path.join(buildDir, 'icon-wordmark.svg'), left: 384, top: 70 },
    ]).png().toBuffer()
  // macOS tints template images automatically for light and dark menu bars.
  const template = Buffer.from(atom.replaceAll('#79f4d6', '#000000')
    .replace('viewBox="0 0 40 40"', 'viewBox="-3 -3 46 46"'))
  const outputs = {
    'icon.png': source,
    'trayTemplate.svg': template,
    '../public/brand/automnia-ai-nexus-app-icon.png': source,
    '../public/brand/automnia-ai-nexus-emblem-v2.png': emblem,
    '../public/brand/command-console-icon-generated.png': source,
    '../public/brand/automnia-ai-nexus-logo-transparent-cropped.png': lockup,
    'icon.ico': await encodeIco(sharp, source),
  }
  const chunks = []
  for (const [type, size] of Object.entries(icnsSizes)) {
    const png = await sharp(source).resize(size, size).png().toBuffer()
    const header = Buffer.alloc(8)
    header.write(type, 0, 4, 'ascii')
    header.writeUInt32BE(png.length + 8, 4)
    chunks.push(header, png)
  }
  const header = Buffer.alloc(8)
  header.write('icns', 0, 4, 'ascii')
  header.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4)
  outputs['icon.icns'] = Buffer.concat([header, ...chunks])
  for (const scale of [1, 2]) {
    const name = scale === 1 ? 'trayTemplate.png' : 'trayTemplate@2x.png'
    outputs[name] = await sharp(template, { density: 72 * scale })
      .resize(16 * scale, 16 * scale).withMetadata({ density: 72 * scale }).png().toBuffer()
  }
  for (const [name, [width, height]] of Object.entries(appxSizes)) {
    for (const scale of [1, 2]) {
      const file = scale === 1 ? name : name.replace('.png', '.scale-200.png')
      outputs[`appx/${file}`] = await sharp(source).resize(width * scale, height * scale, { fit: 'contain', background: '#00000000' }).png().toBuffer()
    }
  }
  for (const size of targetSizes) {
    const png = await sharp(source).resize(size, size).png().toBuffer()
    outputs[`appx/Square44x44Logo.targetsize-${size}.png`] = png
    outputs[`appx/Square44x44Logo.targetsize-${size}_altform-unplated.png`] = png
  }
  const manifest = { sources: {}, files: {} }
  for (const name of sourceFiles) manifest.sources[name] = hashIconAsset(buildDir, name)
  for (const name of generatedFiles) {
    fs.mkdirSync(path.dirname(path.join(buildDir, name)), { recursive: true })
    fs.writeFileSync(path.join(buildDir, name), outputs[name])
    manifest.files[name] = hashIconAsset(buildDir, name)
  }
  fs.writeFileSync(path.join(buildDir, manifestName), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`[icons] generated ${generatedFiles.length} native app and tray assets`)
}

function checkAppIconAssets(root) {
  const buildDir = path.join(root, 'build')
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(buildDir, manifestName), 'utf8'))
    for (const [names, hashes] of [[sourceFiles, manifest.sources], [generatedFiles, manifest.files]]) {
      for (const name of names) {
        if (hashIconAsset(buildDir, name) !== hashes[name]) throw new Error(`${name} changed`)
      }
    }
  } catch (error) {
    throw new Error(`[icons] App icon assets are missing or stale; run npm run icons:generate. ${error.message}`)
  }
}

module.exports = { generateAppIcons, checkAppIconAssets }
if (require.main === module) {
  const root = path.resolve(__dirname, '..')
  Promise.resolve().then(() => process.argv.includes('--check') ? checkAppIconAssets(root) : generateAppIcons(root)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
