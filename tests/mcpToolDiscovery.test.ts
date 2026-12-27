import assert from 'node:assert/strict'
import test from 'node:test'
import { createMcpRegistryService } from '../server/services/plugins/mcpRegistryService'

test('MCP discovery respects the session denial across duplicate groups and isolates servers', async () => {
  const tool = { source: 'mcp', mcpServer: 'planning', mcpToolName: 'search' }
  const service = createMcpRegistryService({
    read: async () => ({}), write: async () => assert.fail('discovery is read only'),
    readDigests: () => ({}), writeDigests: () => false, hasVariable: () => false, reservedPorts: [],
    effectiveTools: async agent => {
      assert.equal(agent, 'lead')
      return { groups: [
        { tools: [tool, { ...tool, mcpServer: 'docs' }] },
        { tools: [{ ...tool, deniedBySession: true }, tool, { ...tool, mcpToolName: ' ' },
          { ...tool, source: 'core', mcpServer: 'other' }] },
      ] }
    },
  })
  assert.deepEqual(await service.agentTools('lead'), [
    { server: 'planning', name: 'search', denied: true },
    { server: 'docs', name: 'search', denied: false },
  ])
  await assert.rejects(service.agentTools(''), /valid agent/)
})
