import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentResponseModelDetails } from '../src/components/monitor/AgentResponseModelDetails'

function renderModelDetails(model?: React.ComponentProps<typeof AgentResponseModelDetails>['model']) {
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, value: React })
  try {
    return renderToStaticMarkup(React.createElement(AgentResponseModelDetails, { model }))
  } finally {
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
  }
}

test('response details show the current selection and fallbacks in their configured order', () => {
  const markup = renderModelDetails({
    primary: 'openai-codex/gpt-5.6-terra',
    fallbacks: ['anthropic/claude-sonnet-4-6', 'google/gemini-3-flash'],
  })
  assert.match(markup, /Configured model<\/span><strong>openai-codex\/gpt-5\.6-terra/)
  assert.match(markup, /Configured fallbacks<\/span><strong>anthropic\/claude-sonnet-4-6 → google\/gemini-3-flash/)

  const updatedMarkup = renderModelDetails({ primary: 'google/gemini-3-flash', fallbacks: [] })
  assert.match(updatedMarkup, /Configured model<\/span><strong>google\/gemini-3-flash/)
  assert.match(updatedMarkup, /Configured fallbacks<\/span><strong>None configured/)
  assert.doesNotMatch(updatedMarkup, /claude-sonnet/)
})

test('response details distinguish missing configuration and retain managed model names', () => {
  const missingMarkup = renderModelDetails()
  assert.match(missingMarkup, /Configured model<\/span><strong>Unavailable/)
  assert.match(missingMarkup, /Configured fallbacks<\/span><strong>Unavailable/)

  const managedMarkup = renderModelDetails({
    primary: 'automnia-cloud/gemini-4-hydrogen',
    fallbacks: ['automnia-cloud/gemini-3.8-flash'],
  })
  assert.match(managedMarkup, /Configured model<\/span><strong>Automnia Balanced/)
  assert.match(managedMarkup, /Configured fallbacks<\/span><strong>Automnia Swift/)
  assert.doesNotMatch(managedMarkup, /gemini/i)
})
