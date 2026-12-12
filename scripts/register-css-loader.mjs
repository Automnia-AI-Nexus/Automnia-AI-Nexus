import { registerHooks } from 'node:module'

// React component tests render markup in Node, where imported stylesheets have no runtime behavior.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})
