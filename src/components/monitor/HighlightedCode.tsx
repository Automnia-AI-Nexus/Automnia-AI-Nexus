import { useEffect, useState } from 'react'

// Load syntax highlighting only when a supported code block is visible.
const languages: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', javascript: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', typescript: 'typescript', py: 'python', python: 'python',
  sh: 'bash', bash: 'bash', zsh: 'bash', shell: 'bash', json: 'json', css: 'css', html: 'xml', xml: 'xml',
  md: 'markdown', markdown: 'markdown', yml: 'yaml', yaml: 'yaml', sql: 'sql',
}
let highlighter: Promise<typeof import('highlight.js/lib/core').default> | undefined
function loadHighlighter() {
  return highlighter ||= Promise.all([
    import('highlight.js/lib/core'), import('highlight.js/lib/languages/javascript'), import('highlight.js/lib/languages/typescript'),
    import('highlight.js/lib/languages/python'), import('highlight.js/lib/languages/bash'), import('highlight.js/lib/languages/json'),
    import('highlight.js/lib/languages/css'), import('highlight.js/lib/languages/xml'), import('highlight.js/lib/languages/markdown'),
    import('highlight.js/lib/languages/yaml'), import('highlight.js/lib/languages/sql'),
  ]).then(([core, ...modules]) => {
    const hl = core.default
    ;['javascript', 'typescript', 'python', 'bash', 'json', 'css', 'xml', 'markdown', 'yaml', 'sql'].forEach((name, index) => hl.registerLanguage(name, modules[index].default))
    return hl
  })
}

export function HighlightedCode({ text, language }: { text: string; language: string }) {
  const name = languages[language.toLowerCase()] || languages[language.toLowerCase().split('.').pop() || '']
  const [highlighted, setHighlighted] = useState<{ text: string; name: string; html: string } | null>(null)
  useEffect(() => {
    if (!name || text.length > 200_000) return
    let cancelled = false
    void loadHighlighter().then((hl) => {
      if (!cancelled) setHighlighted({ text, name, html: hl.highlight(text, { language: name, ignoreIllegals: true }).value })
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [name, text])
  return highlighted?.text === text && highlighted.name === name
    ? <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted.html }} />
    : <code>{text}</code>
}
