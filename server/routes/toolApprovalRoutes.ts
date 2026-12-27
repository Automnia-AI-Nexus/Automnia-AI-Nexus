import type { Express } from 'express'
import { z } from 'zod'
import { apiFailure, apiSuccess } from '../controlPlaneHttp'
import { isImplicitMainAgentId } from '../services/agents/dynamicToolPolicy'

export type ExecAccess = { host: 'gateway'; security: 'allowlist' | 'full'; ask: 'on-miss' | 'always' | 'off' }
export class ToolAccessPolicyConflictError extends Error {}

type GatewayRequestOptions = { timeoutMs?: number; signal?: AbortSignal }

const TOOL_CATALOG_REQUEST_TIMEOUT_MS = 10_000
const PLUGIN_CATALOG_REQUEST_TIMEOUT_MS = 90_000
const APPROVALS_REQUEST_TIMEOUT_MS = 10_000
type ApprovalSnapshot = { hash: string; file: { version: number; agents?: Record<string, Record<string, unknown>> } }

function approvalRevisionConflict(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /(?:hash|revision|conflict|stale|changed since|changed while)/i.test(message)
}

export function execAccessForMode(mode: 'ask' | 'full'): ExecAccess {
  return { host: 'gateway', security: mode === 'full' ? 'full' : 'allowlist', ask: mode === 'full' ? 'off' : 'on-miss' }
}

export function registerToolApprovalRoutes(app: Express, options: {
  agentSettingsWrites?: Map<string, Promise<void>>
  request: (method: string, params: Record<string, unknown>, requestOptions?: GatewayRequestOptions) => Promise<unknown>
  requestIfGatewayHealthy?: (method: string, params: Record<string, unknown>, requestOptions?: GatewayRequestOptions) => Promise<unknown | null>
  configure: (agentId: string, access: ExecAccess) => Promise<void>
  hasGatewayAdminGrant?: () => Promise<boolean>
  interruptAgent: (agentId: string) => Promise<unknown>
  waitForAgentRunsToFinish?: (agentId: string, timeoutMs?: number) => Promise<{ drained: boolean; activeRuns: number; waitedMs: number }>
  resetAgentContext: (agentId: string) => unknown | Promise<unknown>
  validAgent: (agentId: string) => boolean | Promise<boolean>
  resolveToolCatalogAgentId?: (agentId: string) => string | Promise<string>
}) {
  const permissionUpdates = options.agentSettingsWrites ?? new Map<string, Promise<void>>()
  app.get('/api/party/agent/:agentId/tool-catalog', async (req, res) => {
    const agentId = String(req.params.agentId)
    const includePlugins = req.query.includePlugins === 'true'
    if (!await options.validAgent(agentId)) return apiFailure(res, 404, 'agent_not_found', 'Agent not found.')
    const controller = new AbortController()
    const abortOnClientDisconnect = () => {
      if (!res.writableEnded) controller.abort()
    }
    res.once('close', abortOnClientDisconnect)
    try {
      // `main` is OpenClaw's implicit default agent, not a configured entry.
      // Multi-agent Gateways require an explicit configured owner for catalogs.
      const catalogAgentId = options.resolveToolCatalogAgentId
        ? await options.resolveToolCatalogAgentId(agentId)
        : agentId
      const catalog = options.requestIfGatewayHealthy
        ? await options.requestIfGatewayHealthy('tools.catalog', {
            agentId: catalogAgentId,
            // Plugin discovery can block the Gateway on a cold cache. Load
            // the built-in catalog first and discover plugin tools on request.
            includePlugins,
          }, { timeoutMs: includePlugins ? PLUGIN_CATALOG_REQUEST_TIMEOUT_MS : TOOL_CATALOG_REQUEST_TIMEOUT_MS, signal: controller.signal })
        : null
      if (catalog === null) {
        return apiFailure(res, 503, 'runtime_status_failed', 'Tool catalog unavailable until the Gateway is healthy. Start the Gateway explicitly, then retry.')
      }
      return apiSuccess(res, { catalog })
    } catch {
      if (controller.signal.aborted) return
      return apiFailure(res, 503, 'runtime_status_failed', 'Tool catalog unavailable. Retry when the gateway is ready.')
    } finally {
      res.off('close', abortOnClientDisconnect)
    }
  })
  app.get('/api/party/agent/:agentId/web-search-status', async (req, res) => {
    const agentId = String(req.params.agentId)
    if (!await options.validAgent(agentId)) return apiFailure(res, 404, 'agent_not_found', 'Agent not found.')
    const controller = new AbortController()
    const abortOnClientDisconnect = () => { if (!res.writableEnded) controller.abort() }
    res.once('close', abortOnClientDisconnect)
    try {
      const status = options.requestIfGatewayHealthy
        ? await options.requestIfGatewayHealthy('webSearch.status', { agentId }, { timeoutMs: TOOL_CATALOG_REQUEST_TIMEOUT_MS, signal: controller.signal })
        : null
      if (controller.signal.aborted) return
      if (!status || typeof status !== 'object') throw new Error('Search status unavailable')
      const record = status as { enabled?: unknown; route?: { kind?: unknown; label?: unknown; reason?: unknown } }
      if (!record.route || typeof record.route.kind !== 'string' || typeof record.route.label !== 'string') throw new Error('Incomplete search status')
      // The Gateway response also contains provider metadata. Send the UI only
      // the route details it needs, never configuration or credential fields.
      return apiSuccess(res, { enabled: record.enabled === true, route: {
        kind: record.route.kind,
        label: record.route.label,
        ...(typeof record.route.reason === 'string' ? { reason: record.route.reason } : {}),
      } })
    } catch {
      if (controller.signal.aborted) return
      return apiFailure(res, 503, 'runtime_status_failed', 'Web search status is unavailable. Retry when the Gateway is ready.')
    } finally {
      res.off('close', abortOnClientDisconnect)
    }
  })
  app.get('/api/tool-approvals', async (_req, res) => {
    const controller = new AbortController()
    const abortOnClientDisconnect = () => {
      if (!res.writableEnded) controller.abort()
    }
    res.once('close', abortOnClientDisconnect)
    const unavailable = () => apiFailure(res, 503, 'approval_service_unavailable', 'Tool approvals are unavailable while the Gateway is starting. Retry when it is ready.')
    try {
      if (res.destroyed) controller.abort()
      if (controller.signal.aborted) return
      const requestApprovalPoll = options.requestIfGatewayHealthy || options.request
      const readOptions = { timeoutMs: APPROVALS_REQUEST_TIMEOUT_MS, signal: controller.signal }
      const pending = await requestApprovalPoll('exec.approval.list', {}, readOptions)
      if (controller.signal.aborted) return
      if (pending === null) return unavailable()
      // The policy snapshot is only needed to classify existing approvals.
      if (Array.isArray(pending) && pending.length === 0) return apiSuccess(res, { pending: [] })
      const snapshot = await requestApprovalPoll('exec.approvals.get', {}, readOptions) as { file?: { agents?: Record<string, { security?: string; ask?: string }> } } | null
      if (controller.signal.aborted) return
      if (snapshot === null) return unavailable()
      const agents = snapshot.file?.agents || {}
      const visible = []
      for (const item of (Array.isArray(pending) ? pending : [])) {
        if (controller.signal.aborted) return
        const agentId = (item as { request?: { agentId?: unknown } })?.request?.agentId
        const policy = typeof agentId === 'string' ? agents[agentId] : undefined
        if (policy?.security === 'full' && policy.ask === 'off') {
          // An in-flight turn can retain its original Ask snapshot. A live
          // request still belongs to the user, even after a policy upgrade.
          if (typeof item.expiresAtMs === 'number' && item.expiresAtMs > Date.now()) {
            visible.push({ ...item, fullAccessSaved: true })
            continue
          }
          // Settle stale waiters without authorizing or replaying commands.
          // Once dispatched, let this mutation settle even if the UI leaves.
          const resolved = await requestApprovalPoll('exec.approval.resolve', { id: item.id, decision: 'deny' }, { timeoutMs: APPROVALS_REQUEST_TIMEOUT_MS })
          if (controller.signal.aborted) return
          if (resolved === null) return unavailable()
        } else visible.push(item)
      }
      if (controller.signal.aborted) return
      return apiSuccess(res, { pending: visible })
    } catch {
      if (controller.signal.aborted) return
      return unavailable()
    } finally {
      res.off('close', abortOnClientDisconnect)
    }
  })
  app.post('/api/tool-approvals/:id/resolve', async (req, res) => {
    const parsed = z.object({ decision: z.enum(['allow-once', 'allow-always', 'deny']) }).safeParse(req.body)
    if (!parsed.success) return apiFailure(res, 400, 'invalid_payload', 'Choose an approval decision.')
    try {
      await options.request('exec.approval.resolve', { id: req.params.id, decision: parsed.data.decision })
      return apiSuccess(res, { resolved: true })
    } catch {
      return apiFailure(res, 503, 'approval_service_unavailable', 'The approval could not be applied because the Gateway is unavailable. Retry when it is ready.')
    }
  })
  app.post('/api/party/agent/:agentId/tool-access', async (req, res) => {
    const parsed = z.object({
      mode: z.enum(['ask', 'full']),
      stopActiveTurns: z.boolean().optional(),
      approvalId: z.string().trim().min(1).max(256).optional(),
    }).refine(data => !data.approvalId || (data.mode === 'full' && !data.stopActiveTurns)).safeParse(req.body)
    const agentId = String(req.params.agentId)
    if (!parsed.success) return apiFailure(res, 400, 'invalid_payload', 'Choose a valid access mode.')
    if (!isImplicitMainAgentId(agentId) && !await options.validAgent(agentId)) return apiFailure(res, 404, 'agent_not_found', 'Agent not found. Refresh the agent list and try again.')
    const access = execAccessForMode(parsed.data.mode)
    const { approvalId } = parsed.data
    // A later request for the same agent must not interleave its config and
    // approval writes with this one. Other agents may update concurrently.
    const previousUpdate = permissionUpdates.get(agentId)
    let releaseUpdate!: () => void
    const currentUpdate = new Promise<void>((resolve) => { releaseUpdate = resolve })
    permissionUpdates.set(agentId, currentUpdate)
    if (previousUpdate) await previousUpdate
    let policyMayHaveChanged = false
    let approvalsSynchronized = false
    try {
      if (parsed.data.mode === 'full' && options.hasGatewayAdminGrant && !await options.hasGatewayAdminGrant()) {
        return apiFailure(res, 409, 'shared_tool_policy_conflict', 'The connected Gateway did not grant operator.admin. Reconnect Automnia with an administrator account to enable Full Access.')
      }
      let interrupted: unknown
      let waitedMs = 0
      if (approvalId) {
        // Only the approval dialog can request this transition. Bind it to
        // a current Gateway waiter for this specific agent inside the lock.
        const list = await options.request('exec.approval.list', {}, { timeoutMs: APPROVALS_REQUEST_TIMEOUT_MS })
        const pending = Array.isArray(list) && list.find(item => item?.id === approvalId)
        if (!pending || pending.request?.agentId !== agentId ||
          !Number.isFinite(pending.expiresAtMs) || pending.expiresAtMs <= Date.now()) {
          return apiFailure(res, 409, 'approval_expired', 'This approval is no longer pending for that agent. No permissions changed.')
        }
      } else if (parsed.data.stopActiveTurns || !options.waitForAgentRunsToFinish) {
        // Stop turns built with the old policy before mutating the approval
        // snapshot. The user must explicitly choose this when work is active.
        // Older route compositions without a drain callback retain the same
        // fail-closed behavior they had before the bounded wait was added.
        interrupted = await options.interruptAgent(agentId)
      } else {
        // Bound the first request so the editor can offer an explicit stop and
        // save action instead of appearing to hang for the entire agent turn.
        const drain = await options.waitForAgentRunsToFinish(agentId, 3_000)
        waitedMs = drain.waitedMs
        if (!drain.drained) {
          return apiFailure(
            res,
            409,
            'agent_turn_still_running',
            `This agent still has ${drain.activeRuns} active turn(s). Wait for them to finish, or stop the active work to save these permissions.`,
            { activeRuns: drain.activeRuns, waitedMs: drain.waitedMs },
          )
        }
      }
      // Keep the host approval policy and agent policy in agreement. The hash
      // prevents overwriting a concurrent approval/allowlist update.
      const readApprovals = () => options.request('exec.approvals.get', {}, {
        timeoutMs: APPROVALS_REQUEST_TIMEOUT_MS,
        // Bound the connection wait as well as the RPC. The write has not
        // started, so it is safe to time out here if the Gateway is stalled.
        signal: AbortSignal.timeout(APPROVALS_REQUEST_TIMEOUT_MS),
      }) as Promise<ApprovalSnapshot>
      let snapshot = await readApprovals()
      // Apply the tool policy first. If the config rejects a shared-policy
      // change, the exec approval snapshot stays restrictive.
      policyMayHaveChanged = true
      await options.configure(agentId, access)
      for (let attempt = 0; ; attempt++) {
        try {
          const saved = await options.request('exec.approvals.set', {
            baseHash: snapshot.hash,
            file: { ...snapshot.file, agents: { ...snapshot.file.agents, [agentId]: {
              ...snapshot.file.agents?.[agentId], security: access.security, ask: access.ask, askFallback: 'deny',
            } } },
          }, { timeoutMs: APPROVALS_REQUEST_TIMEOUT_MS }) as Partial<ApprovalSnapshot> | undefined
          if (saved?.file) {
            const persisted = saved.file.agents?.[agentId]
            if (persisted?.security !== access.security || persisted.ask !== access.ask) {
              throw new Error('Gateway did not persist the requested command policy.')
            }
          }
          approvalsSynchronized = true
          break
        } catch (error) {
          if (attempt >= 2 || !approvalRevisionConflict(error)) throw error
          // Another approval update won the race. Re-read and preserve it
          // rather than overwriting the latest allowlists or other agents.
          snapshot = await readApprovals()
        }
      }
      // Tool availability is part of the agent turn context. Invalidate the
      // cached session after changing access so the very next turn observes the
      // new command policy instead of inheriting the previous tool set.
      const contextReset = await options.resetAgentContext(agentId)
      if (approvalId) {
        // The active turn owns its existing session and tool snapshot. Resume
        // the exact command the operator reviewed, never re-run the turn.
        try {
          await options.request('exec.approval.resolve', { id: approvalId, decision: 'allow-once' },
            { timeoutMs: APPROVALS_REQUEST_TIMEOUT_MS })
        } catch {
          return apiFailure(res, 409, 'approval_not_confirmed',
            'Full access was saved. The Gateway could not confirm this command. Check the current turn before retrying.')
        }
      }
      return apiSuccess(res, { mode: parsed.data.mode, contextReset, interrupted, waitedMs })
    } catch (error) {
      if (error instanceof ToolAccessPolicyConflictError) {
        return apiFailure(res, 409, 'shared_tool_policy_conflict', error.message)
      }
      if (policyMayHaveChanged) {
        // A failed config/approval write can still have changed one side. Do
        // not let the next turn reuse a session prepared with the old policy.
        await Promise.resolve().then(() => options.resetAgentContext(agentId)).catch(() => undefined)
        return apiFailure(res, 503, 'tool_access_update_failed', approvalsSynchronized
          ? 'Permissions were saved, but the agent session could not be refreshed. Retry before starting more work.'
          : 'Agent settings may have changed, but command approvals could not be synchronized. Retry saving permissions when the Gateway is ready.')
      }
      const detail = error instanceof Error ? error.message.trim() : ''
      const gatewayUnavailable = /gateway|connect|socket|timed?\s*out|timeout|econnrefused|not running/i.test(detail)
      return apiFailure(
        res,
        503,
        'tool_access_update_failed',
        gatewayUnavailable
          ? 'Tool permissions could not be saved because the Gateway is unavailable. Restart it in Runtime Monitor, wait for Runtime connected, then retry.'
          : 'Tool permissions could not be saved. Check that the Gateway is ready, then retry.',
      )
    } finally {
      releaseUpdate()
      if (permissionUpdates.get(agentId) === currentUpdate) permissionUpdates.delete(agentId)
    }
  })
}
