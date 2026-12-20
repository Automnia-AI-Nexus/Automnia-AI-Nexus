import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'
import { dedupeCssDeclarations, groupThemeRules, retiredThemeClasses, scaleUiCssDimensions } from './scripts/cssOptimization.ts'

const apiTarget = process.env.VITE_CONTROL_CENTER_API_TARGET
  || process.env.CONTROL_CENTER_API_TARGET
  || `http://127.0.0.1:${process.env.CONTROL_CENTER_PORT || 4050}`

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.VITE_CONTROL_CENTER_API_TARGET': JSON.stringify(apiTarget),
  },
  build: { cssTarget: ['chrome120', 'edge120', 'firefox121', 'safari17.2'] },
  css: {
    lightningcss: { unusedSymbols: retiredThemeClasses },
    postcss: {
      plugins: [tailwindcss({ config: './tailwind.config.js' }), autoprefixer({ overrideBrowserslist: ['Chrome >= 120', 'Edge >= 120', 'Firefox >= 121', 'Safari >= 17.2'] }), dedupeCssDeclarations(), scaleUiCssDimensions(0.8), groupThemeRules()],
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
})
