#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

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
const interactiveJs = allJs.filter((filePath) => !deferredSpeechJs.includes(filePath) && !deferredPdfAssets.includes(filePath))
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
  totalCssGzipBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_CSS_GZIP_BYTES', 300_000),
  // Keep the non-PDF interactive chunks bounded separately from entry and
  // on-demand renderer limits.
  totalJsBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_JS_BYTES', 2_250_000),
  totalJsGzipBytes: numberEnv('AUTOMNIA_BUDGET_TOTAL_JS_GZIP_BYTES', 700_000),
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
  deferredSpeechScripts: deferredSpeechJs.map((filePath) => `/${path.relative(distDir, filePath)}`),
  deferredPdfAssets: deferredPdfAssets.map((filePath) => `/${path.relative(distDir, filePath)}`),
  metrics,
  budgets,
}, null, 2))

if (failures.length) {
  throw new Error(`Production bundle budget exceeded:\n${failures.map((failure) => `- ${failure}`).join('\n')}`)
}

console.log('production bundle budget contract ok')
