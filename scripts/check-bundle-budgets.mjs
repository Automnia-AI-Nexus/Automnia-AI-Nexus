#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { parseAst } from 'vite'

const root = process.cwd()
const distDir = path.resolve(root, process.env.AUTOMNIA_BUNDLE_DIR || 'dist')
const indexPath = path.join(distDir, 'index.html')

if (!fs.existsSync(indexPath)) {
  throw new Error(`Missing production bundle at ${indexPath}. Run npm run build:client first.`)
}

const html = fs.readFileSync(indexPath, 'utf8')
const assetPath = (url) => path.join(distDir, url.replace(/^\//, ''))
const scriptUrls = [...html.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/gi)].map((match) => match[1])
const styleUrls = [...html.matchAll(/<link[^>]+href=["']([^"']+\.css)["']/gi)].map((match) => match[1])

if (!scriptUrls.length) throw new Error('Production index.html does not reference an entry JavaScript bundle.')
if (!styleUrls.length) throw new Error('Production index.html does not reference a stylesheet bundle.')

const allAssets = fs.readdirSync(path.join(distDir, 'assets'))
  .map((name) => path.join(distDir, 'assets', name))
  .filter((filePath) => fs.statSync(filePath).isFile())
const allJs = allAssets.filter((filePath) => filePath.endsWith('.js'))
const allCss = allAssets.filter((filePath) => filePath.endsWith('.css'))
const deferredSpeechJs = allJs.filter((filePath) => /^localSpeech\.worker-[^.]+\.js$/.test(path.basename(filePath)))
// PDF parsing, its worker, and the viewer are loaded only when a PDF opens.
// Budget them separately so their packaged size stays visible without treating
// them as part of the normal interactive chat bundle.
const deferredPdfAssets = allAssets.filter((filePath) => /^(?:pdf|PdfPreview|pdf\.worker\.min)-[^.]+\.(?:js|mjs)$/.test(path.basename(filePath)))
if (!deferredPdfAssets.some((filePath) => /^pdf\.worker\.min-/.test(path.basename(filePath))) || !deferredPdfAssets.some((filePath) => /^pdf-/.test(path.basename(filePath)))) {
  throw new Error('Production bundle is missing the deferred PDF renderer or worker.')
}
// LiveKit and React Flow ship with the desktop app, but only the live call
// and dependency diagram load them. Require real dynamic imports and reject a
// static dependency or HTML preload before giving them individual budgets.
function onDemandChunk(pattern, { optional = false } = {}) {
  const files = allJs.filter(file => pattern.test(path.basename(file)))
  if (optional && files.length === 0) return []
  if (files.length !== 1) throw new Error(`Expected one on-demand bundle matching ${pattern}`)
  const name = path.basename(files[0])
  if (html.includes(name)) throw new Error(`Unexpected preload of ${name}`)
  let dynamic = false
  for (const file of allJs) {
    const code = fs.readFileSync(file, 'utf8')
    if (!code.includes(name)) continue
    for (const statement of parseAst(code).body) {
      if (statement.source?.value?.endsWith('/' + name)) {
        throw new Error(`Static dependency on ${name} in ${path.basename(file)}`)
      }
    }
    if (['"', "'", '`'].some(quote => code.includes(`import(${quote}./${name}${quote})`))) dynamic = true
  }
  if (!dynamic) throw new Error(`Missing dynamic import of ${name}`)
  return files
}
const liveJs = onDemandChunk(/^live-[^.]+\.js$/)
const graphJs = onDemandChunk(/^WorkboardDependencyGraph-[^.]+\.js$/, { optional: true })
// Cursor Agent and the command bar load only on desktop after opt-in.
const desktopJs = onDemandChunk(/^CursorAgentRuntime-[^.]+\.js$/)
const deferred = new Set([...desktopJs, ...deferredSpeechJs, ...deferredPdfAssets, ...liveJs, ...graphJs])
const interactiveJs = allJs.filter(file => !deferred.has(file))
const entryJs = scriptUrls.map(assetPath)
const entryCss = styleUrls.map(assetPath)

for (const filePath of [...entryJs, ...entryCss]) {
  if (!fs.existsSync(filePath)) throw new Error(`Bundle index references missing asset: ${path.relative(root, filePath)}`)
}

const sum = (files, measure) => files.reduce((total, filePath) => total + measure(fs.readFileSync(filePath)), 0)
const rawBytes = (buffer) => buffer.length
const gzipBytes = (buffer) => gzipSync(buffer, { level: 9 }).length
const metrics = {
  entryJsBytes: sum(entryJs, rawBytes),
  entryJsGzipBytes: sum(entryJs, gzipBytes),
  entryCssBytes: sum(entryCss, rawBytes),
  entryCssGzipBytes: sum(entryCss, gzipBytes),
  totalCssBytes: sum(allCss, rawBytes),
  totalCssGzipBytes: sum(allCss, gzipBytes),
  totalJsBytes: sum(interactiveJs, rawBytes),
  totalJsGzipBytes: sum(interactiveJs, gzipBytes),
  desktopJsBytes: sum(desktopJs, rawBytes),
  desktopJsGzipBytes: sum(desktopJs, gzipBytes),
  liveJsBytes: sum(liveJs, rawBytes),
  liveJsGzipBytes: sum(liveJs, gzipBytes),
  graphJsBytes: sum(graphJs, rawBytes),
  graphJsGzipBytes: sum(graphJs, gzipBytes),
  deferredSpeechJsBytes: sum(deferredSpeechJs, rawBytes),
  deferredSpeechJsGzipBytes: sum(deferredSpeechJs, gzipBytes),
  deferredPdfBytes: sum(deferredPdfAssets, rawBytes),
  deferredPdfGzipBytes: sum(deferredPdfAssets, gzipBytes),
}

const numberEnv = (key, fallback) => {
  const value = Number(process.env[key] || fallback)
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a positive byte count.`)
  return value
}
const budgets = {
  entryJsBytes: numberEnv('AUTOMNIA_BUDGET_ENTRY_JS_BYTES', 525_000),
  entryJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_ENTRY_JS_GZIP_BYTES', 165_000),
  // Keep the entry stylesheet bounded with a small allowance for the expanded
  // live Agent Chat activity details and compact status treatments.
  entryCssBytes: numberEnv('AUTOMNIA_BUDGET_ENTRY_CSS_BYTES', 2_030_000),
  entryCssGzipBytes: numberEnv('AUTOMNIA_BUDGET_ENTRY_CSS_GZIP_BYTES', 255_000),
  // Include deferred settings and workspace styles, not just the initial
  // stylesheet, so lazy panels remain bounded as the product grows.
  totalCssBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_CSS_BYTES', 2_350_000),
  totalCssGzipBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_CSS_GZIP_BYTES', 313_000),
  // Keep the interactive chunks bounded separately from the entry and
  // individually capped on-demand libraries.
  totalJsBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_JS_BYTES', 2_480_000),
  totalJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_JS_GZIP_BYTES', 770_000),
  desktopJsBytes: numberEnv('AUTOMNIA_BUDGET_DESKTOP_JS_BYTES', 15_500),
  desktopJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_DESKTOP_JS_GZIP_BYTES', 6_000),
  liveJsBytes: numberEnv('AUTOMNIA_BUDGET_LIVE_JS_BYTES', 595_000),
  liveJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_LIVE_JS_GZIP_BYTES', 158_000),
  graphJsBytes: numberEnv('AUTOMNIA_BUDGET_GRAPH_JS_BYTES', 250_000),
  graphJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_GRAPH_JS_GZIP_BYTES', 86_000),
  deferredSpeechJsBytes: numberEnv('AUTOMNIA_BUDGET_DEFERRED_SPEECH_JS_BYTES', 565_000),
  deferredSpeechJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_DEFERRED_SPEECH_JS_GZIP_BYTES', 166_000),
  deferredPdfBytes: numberEnv('AUTOMNIA_BUDGET_DEFERRED_PDF_BYTES', 1_800_000),
  deferredPdfGzipBytes: numberEnv('AUTOMNIA_BUDGET_DEFERRED_PDF_GZIP_BYTES', 550_000),
}

const format = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`
const failures = []
for (const [metric, actual] of Object.entries(metrics)) {
  const budget = budgets[metric]
  if (actual > budget) failures.push(`${metric}: ${format(actual)} exceeds ${format(budget)}`)
}

console.log(JSON.stringify({
  entryScripts: scriptUrls,
  entryStyles: styleUrls,
  totalStylesheets: allCss.length,
  packagedJsBytes: sum(allJs, rawBytes),
  packagedJsGzipBytes: sum(allJs, gzipBytes),
  deferredDesktopScripts: desktopJs.map((filePath) => '/' + path.relative(distDir, filePath)),
  deferredSpeechScripts: deferredSpeechJs.map((filePath) => `/${path.relative(distDir, filePath)}`),
  deferredPdfAssets: deferredPdfAssets.map((filePath) => `/${path.relative(distDir, filePath)}`),
  metrics,
  budgets,
}, null, 2))

if (failures.length) {
  throw new Error(`Production bundle budget exceeded:\n${failures.map((failure) => `- ${failure}`).join('\n')}`)
}

console.log('production bundle budget contract ok')
