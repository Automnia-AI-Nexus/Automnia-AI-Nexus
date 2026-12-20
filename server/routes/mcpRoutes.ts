import type { Express, Response } from 'express'
import { apiFailure, apiSuccess } from '../controlPlaneHttp'
import { McpInputError, type createMcpRegistryService } from '../services/plugins/mcpRegistryService'

export function registerMcpRoutes(app: Express, registry: ReturnType<typeof createMcpRegistryService>) {
  async function respond(res: Response, read: () => Promise<unknown>, failure: string) {
    res.set('Cache-Control', 'no-store')
    try {
      return apiSuccess(res, await read())
    } catch (error) {
      // Gateway/CLI errors can contain credentials, host paths and server output.
      if (error instanceof McpInputError) return apiFailure(res, 400, 'invalid_payload', error.message)
      return apiFailure(res, 503, 'plugin_operation_failed', failure)
    }
  }
  app.get('/api/plugins/mcp/servers', (_req, res) =>
    respond(res, registry.inventory, 'Could not read the OpenClaw MCP registry.'))
  app.post('/api/plugins/mcp/servers', (req, res) =>
    respond(res, () => registry.change(req.body), 'Could not update the MCP registry. Finish active turns and refresh before retrying.'))
  app.get('/api/plugins/mcp/tools', (req, res) =>
    respond(res, () => registry.agentTools(typeof req.query.agent === 'string' ? req.query.agent : ''),
      'The gateway has no readable chat session for this agent yet. Open Agent Chat, send a message and check again.'))
}
