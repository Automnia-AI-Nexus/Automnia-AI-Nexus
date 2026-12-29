import sharp from 'sharp'
import { PROVIDER_LOGO_ASSETS } from './src/utils/providerLogos.ts'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/postcss'
import autoprefixer from 'autoprefixer'
import { dedupeCssDeclarations, groupThemeRules, retiredThemeClasses, scaleUiCssDimensions } from './scripts/cssOptimization.ts'

const apiTarget = process.env.VITE_CONTROL_CENTER_API_TARGET
  || process.env.CONTROL_CENTER_API_TARGET
  || `http://127.0.0.1:${process.env.CONTROL_CENTER_PORT || 4050}`

// https://vite.dev/config/
// Keep small picker icons in the renderer so opening Settings never queues
// image requests behind Gateway startup traffic.
async function providerIcons() {
  const entries = await Promise.all(Object.values(PROVIDER_LOGO_ASSETS).map(async path => {
    const png = await sharp('public' + path).resize(56, 56, { fit: 'contain', background: '#00000000' }).png().toBuffer()
    return [path, 'data:image/png;base64,' + png.toString('base64')]
  }))
  return Object.fromEntries(entries)
}

export default defineConfig(async () => ({
  plugins: [react()],
  define: {
    __PROVIDER_ICONS__: JSON.stringify(await providerIcons()),
    'import.meta.env.VITE_CONTROL_CENTER_API_TARGET': JSON.stringify(apiTarget),
  },
  build: { cssTarget: ['chrome120', 'edge120', 'firefox121', 'safari17.2'] },
  css: {
    lightningcss: { unusedSymbols: retiredThemeClasses },
    postcss: {
      plugins: [tailwindcss({ optimize: false }), autoprefixer({ overrideBrowserslist: ['Chrome >= 120', 'Edge >= 120', 'Firefox >= 121', 'Safari >= 17.2'] }), dedupeCssDeclarations(), scaleUiCssDimensions(0.8), groupThemeRules()],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: [
        '**/.agents/**',
        '**/.cache/**',
        '**/.codex/**',
        '**/.codex-logs/**',
        '**/.dev-logs/**',
        '**/.dirac-symbol-index/**',
        '**/.openclaw/**',
        '**/.runtime/**',
        '**/.tmp/**',
        '**/build/**',
        '**/dist/**',
        '**/dist-server/**',
        '**/output/**',
        '**/memory/**',
        '**/release/**',
        '**/reports/**',
        '**/runtime-behavior-probe/**',
        '**/tmp/**',
        '**/ui-ux-pro-max/**',
        '**/vendor/**',
        '**/*.log',
        '**/*.err.log',
        '**/*.out.log',
      ],
    },
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
}))
