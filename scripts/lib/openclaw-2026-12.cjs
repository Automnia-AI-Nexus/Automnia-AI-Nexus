// OpenClaw 2026.12.23 ships compact ESM chunks. Match the verified package
// exactly and validate every edit before writing any of them.
const fs = require('node:fs')
const path = require('node:path')
const { bindAutomniaBrowser, prioritizeAutomationSchema } = require('./openclaw-agent-browser.cjs')
const { automniaTurnPermissions } = require('./openclaw-full-access-prompt.cjs')
const { waitForAutomniaDirectTurn } = require('./openclaw-automnia-cron.cjs')
const { AUTH_STARTUP_PROGRESS_PHASES } = require('./openclaw-startup-trace-auth-phases-patch.cjs')
const { automniaCronFallbacks, automniaCronSwiftRoute } = require('./openclaw-automnia-cron-models.cjs')
const { prepareGoogleGeminiManifest, GOOGLE_GEMINI_MODELS } = require('./google-gemini-model-catalog.cjs')

// A shared plugin build can name a different workspace from the agent waiting
// for admission. Match the build stage, never the agent id or a SQLite timeout.
function isWorkspacePublicationTimeout(error) {
  return error instanceof Error && /^prepared model runtime publication \(workspace plugins; agent [^\r\n]+\) timed out$/u.test(error.message)
}

// The managed Gateway accepts chat before deferred startup recovery scans
// the session database. A writer may still be acquiring its execution owner.
// Never claim a run started by this process as interrupted by a prior exit.
function automniaCurrentGatewayTurn(entry) {
  return process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === 'defer' &&
    Boolean(entry.lifecycleRunId) && entry.status === undefined &&
    Number.isFinite(entry.startedAt) && entry.startedAt >= Math.floor(performance.timeOrigin)
}

// The upstream plugin check launches npm, pnpm and another OpenClaw CLI.
// Keep it inside the update watcher's cancellable scope and bound the wait
// even when a long-running agent never releases the gateway.
async function automniaWaitForPluginMaintenance(signal, activeWork, sleep) {
  for (let elapsed = 0; elapsed < 60_000;) {
    if (signal?.aborted) return false
    if (elapsed && !activeWork({ excludeCurrent: true })) break
    const delay = elapsed ? 2_000 : 12_000
    try {
      await sleep(delay, undefined, { signal, ref: false })
    } catch (error) {
      if (signal?.aborted) return false
      throw error
    }
    elapsed += delay
  }
  return !signal?.aborted
}

function applyDecemberRuntime(dist) {
  const files = fs.readdirSync(dist)
  const edits = new Map()
  const read = name => fs.readFileSync(path.join(dist, name), 'utf8')
  function find(prefix, signature) {
    const matches = files.filter(name => name.startsWith(prefix) && name.endsWith('.mjs') && read(name).includes(signature))
    if (matches.length !== 1) throw new Error('Expected one ' + prefix + ' bundle for ' + signature)
    return matches[0]
  }
  function edit(name, before, after) {
    const source = edits.get(name) ?? read(name)
    if (source.includes(after)) {
      if (source.split(after).length !== 2) throw new Error('Duplicate Automnia edit in ' + name)
      return
    }
    if (source.split(before).length !== 2) throw new Error('OpenClaw hook changed in ' + name + ' near ' + before.slice(0, 80))
    edits.set(name, source.replace(before, () => after))
  }
  function binding(file, symbol) {
    const imports = read(file).matchAll(/import\{([^}]+)\}from"([^"]+)"/g)
    for (const [, specifiers, module] of imports) {
      for (const specifier of specifiers.split(',')) {
        const [alias, local] = specifier.split(' as ')
        if (local === symbol) return { alias, module }
      }
    }
    throw new Error('Missing ' + symbol + ' import in ' + file)
  }

  // December inlined authorization into loginOpenAICodex, which starts
  // its own listener. Automnia already owns the callback and manual flow.
  edits.set('extensions/openai/openai-chatgpt-oauth-authorization.runtime.js',
    fs.readFileSync(path.join(__dirname, 'openai-chatgpt-oauth-authorization.runtime.mjs'), 'utf8'))

  // The bundled OpenAI catalog has a nested package boundary. Its lazy
  // account discovery runs in workers which may not install the host loader.
  const setup = 'extensions/openai/.setup/'
  const chunks = fs.readdirSync(path.join(dist, setup))
  for (const [prefix, dependencies] of [
    ['openai-provider-catalog-', ['provider-auth-runtime', 'provider-catalog-live-runtime', 'provider-catalog-shared']],
    ['base-url-', ['provider-http']],
  ]) {
    const matches = chunks.filter(name => name.startsWith(prefix) && name.endsWith('.mjs'))
    if (matches.length !== 1) throw new Error('Expected one bundled OpenAI discovery chunk for ' + prefix)
    const file = setup + matches[0]
    let source = read(file)
    for (const sdk of dependencies) {
      const relative = 'import(`../../../plugin-sdk/' + sdk + '.js`)'
      source = source.replaceAll('import(`openclaw/plugin-sdk/' + sdk + '`)', relative)
      if (!source.includes(relative) || !fs.existsSync(path.join(dist, 'plugin-sdk', sdk + '.js'))) {
        throw new Error('Missing bundled OpenAI catalog dependency ' + sdk)
      }
    }
    edits.set(file, source)
  }

  // Expose the bundled registry under a stable name without pinning a
  // chunk hash or assuming which minified symbol means getOAuthProviders.
  const registry = find('oauth-', 'function getOAuthProviders()')
  const registryExport = read(registry).match(/\bgetOAuthProviders as (\w+)[,}]/)?.[1]
  if (!registryExport) throw new Error('Missing bundled OAuth provider registry export')
  edits.set('oauth-automnia-registry.js', [
    '// The Automnia anthropic sign-in loader also discovers this registry by its source signature.',
    'import { ' + registryExport + ' as getOAuthProviders } from "./' + registry + '"',
    'export function getOAuthProvider(id) { return getOAuthProviders().find(provider => provider.id === id) }',
    '',
  ].join('\n'))

  // Import just the native supervisor and restart decision first. Preserve
  // launcher IPC, startup cancellation, lock ownership and shutdown budgets.
  const run = find('run-', 'async function prepareGatewayRunLoop(')
  const bootstrap = ['detectGatewayRespawnSupervisorIdentity', 'resolveGatewayRestartDecision'].map(symbol => {
    const { module, alias } = binding('cli/gateway-lifecycle.runtime.js', symbol)
    return 'export { ' + alias + ' as ' + symbol + ' } from "' + module + '";'
  }).join('\n')
  edits.set('cli/gateway-lifecycle-bootstrap.runtime.js', bootstrap + '\n')
  edit(run, '`cli.bootstrap.lifecycle-runtime`,()=>lifecycleRuntimeLoader.load()',
    '`cli.bootstrap.lifecycle-runtime`,()=>import("./cli/gateway-lifecycle-bootstrap.runtime.js")')
  edit(run, 'return{lifecycleRuntime:n,supervisor:r,supervisorMode:i,',
    'let runtime;try{runtime=await measureGatewayBootstrapStep("cli.bootstrap.lifecycle-runtime-post-lock",()=>lifecycleRuntimeLoader.load());assertGatewayStartupNotStopped()}catch(error){await s?.release();throw error}return{lifecycleRuntime:runtime,supervisor:r,supervisorMode:i,')
  const managed = 'process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP==="defer"'
  edit(run, 'isChannelStartupSuppressedByEnvironment()?`defer`:`start`',
    'isChannelStartupSuppressedByEnvironment()||' + managed + '?`defer`:`start`')
  // Automnia runs alongside Electron. Share the native SQLite worker hosts
  // and let the idle scheduler prioritize active turns on auto-sized gateways.
  // Explicit upstream resource profiles retain their original behavior.
  const profile = find('gateway-resource-profile-', 'function resolveProfile(e,t){')
  edit(profile, 'function resolveProfile(e,t){if(e!==`auto`)',
    'function resolveProfile(e,t){if(e==="auto"&&' + managed + ')e="lean";if(e!==`auto`)')
  const post = find('server-startup-post-attach-', 'const startSidecars=')
  // The upstream history warmup bypasses its idle scheduler. During a cold
  // send it competes with the same agents' database and transcript workers.
  edit(post, 'name:`session-history-worker`,requiresControlUi:true,waitForIdle:false,',
    'name:`session-history-worker`,requiresControlUi:true,waitForIdle:' + managed + ',')
  // Desktop chat does not need a speculative plugin inventory or a
  // dedicated search worker. Both still initialize on an actual request.
  edit(post, 'const r=gatewayPrewarmItems(e.getConfig);',
    'const r=gatewayPrewarmItems(e.getConfig).filter(item=>!(' + managed + ')||!["memory-search","plugins"].includes(item.name));')
  const warm = 'gateway-prewarm.js'
  edit(warm, '!Ce.dispatchReady||!Ce.sidecarsReady||we.size>0',
    '!Ce.dispatchReady||(Ae!=="defer"&&!Ce.sidecarsReady)||we.size>0')
  edit(warm, 'areSidecarsReady:()=>D.sidecarsReady,', 'areSidecarsReady:()=>D.sidecarsReady||' + managed + ',')
  // Start per-agent preparation alongside plugin loading. Only publish chat
  // after the tool registry commits, before optional discovery and channels.
  const dispatchBarrier = 'const _e=Promise.all([t.ensureRequestRuntimeReady(),ge])'
  edit(warm, dispatchBarrier, 'const automniaDesktopStartup=()=>' + managed + '&&G==="defer"&&!r.updateCanary&&!E.closePreludeStarted;' + dispatchBarrier)
  edit(warm, 'm.setDispatchReady(true);', 'm.setDispatchReady(true);if(automniaDesktopStartup())$.resolve();')
  const pluginCommit = 'r.afterCommit();const n=indexPluginNodeCapabilitySurfaces(de());'
  edit(warm, pluginCommit, pluginCommit + 'if(automniaDesktopStartup())m.unlockStartupMethods();')
  edit(warm, 'await s.measure(`sessions.materialize`,()=>o.ensureMaterialized());',
    'if(!(' + managed + '&&!t.opts.updateCanary))await s.measure(`sessions.materialize`,()=>o.ensureMaterialized());')
  // The desktop has its own conversation directory. Do not render an
  // unused web sidebar page on startup. Explicit list calls still work.
  edit(warm, 'if(t.opts.controlUiEnabled??readRuntimeConfig().gateway?.controlUi?.enabled??true)t.connectionWork.track(',
    'if(!(' + managed + ')&&(t.opts.controlUiEnabled??readRuntimeConfig().gateway?.controlUi?.enabled??true))t.connectionWork.track(')
  const trace = find('server-startup-trace-', 'const STARTUP_PROGRESS_PHASES')
  edit(trace, '`config.auth`,`post-ready.startup-maintenance`', '`config.auth`,' + AUTH_STARTUP_PROGRESS_PHASES.map(x => JSON.stringify(x)).join(',') + ',`post-ready.startup-maintenance`')
  const reload = find('server-reload-managed-', 'const acceptSourceOnly=')
  const owned = 'process.env.AUTOMNIA_MANAGED_GATEWAY_RESTART_ON_CONFIG_RELOAD==="0"'
  edit(reload, 'if(Z.restartGateway){await e.onConfigChange', 'if(Z.restartGateway){if(' + owned + ')return acceptSourceOnly("Config saved. Restart Gateway from Monitor to apply changes.");await e.onConfigChange')
  edit(reload, 'if(!r||!e.requestRecoveryRestart){', 'if(!r||!e.requestRecoveryRestart||' + owned + '){')
  // Resolve console summaries during the authorized turn. A separate sessions.patch
  // can hold the same SQLite session lock after its client timeout has elapsed.
  const reply = find('get-reply-', 'async function resolveReplyDirectives(')
  edit(reply, 'const Te=E?.reasoningDefault??i?.reasoningDefault;',
    'const Te=E?.reasoningDefault??i?.reasoningDefault??(' + managed + '&&/^agent:[^:]+:control-center:console(?::|$)/i.test(l)?"on":undefined);')
  edits.set('automnia-console-summaries.cjs', 'module.exports = true\n')
  const dispatch = find('dispatch-from-config-', 'reply.load_runtime_plugins')
  edit(dispatch, 'const{loadAgentRuntimePluginRegistryHandle:e}=await traceReplyPhase(`reply.load_runtime_plugins`,loadRuntimePlugins);',
    'const loaders=await traceReplyPhase(`reply.load_runtime_plugins`,loadRuntimePlugins);const e=' + managed + '?loaders.loadAgentRuntimePluginRegistryHandleAsync:loaders.loadAgentRuntimePluginRegistryHandle;')

  // Retention waits for idle. Keep the new prompt-cache warmup independent.
  const maintenance = find('maintenance-', 'function startCronMaintenance(')
  const admission = find('gateway-work-admission-', 'getActiveGatewayRootWorkCount as ')
  const alias = read(admission).match(/\bgetActiveGatewayRootWorkCount as (\w+)/)[1]
  const trial = find('gateway-trial-', 'function schedulePluginMaintenance(e)')
  const pluginCheck = 'e.pluginMaintenanceRunning=true;await withCommandProcessScope(async()=>{'
  const schedulePlugin = 'function schedulePluginMaintenance(e){'
  edit(trial, schedulePlugin, 'import {setTimeout as automniaDelay} from "node:timers/promises";\nimport {' +
    alias + ' as automniaActiveWork} from "./' + admission + '";\n' + automniaWaitForPluginMaintenance.toString() + '\n' + schedulePlugin)
  edit(trial, pluginCheck, pluginCheck + 'if(' + managed + '&&!await automniaWaitForPluginMaintenance(getAsyncWorkSignal(),automniaActiveWork,automniaDelay))return;')
  edit(maintenance, 'let scope;', 'import {createGatewayMaintenanceSchedule} from "./automnia-gateway-maintenance.cjs";\nimport {' + alias + ' as automniaActiveWork} from "./' + admission + '";\nlet schedule,scope;')
  edit(maintenance, 'scope=e.scope();', 'scope=e.scope();schedule=process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR?createGatewayMaintenanceSchedule(process.env.AUTOMNIA_GATEWAY_MAINTENANCE_STATE_DIR):undefined;')
  edit(maintenance, 'startPromptCacheKeepWarm(e);if(isMemoryPressureHigh())', 'startPromptCacheKeepWarm(e);if(schedule){const next=Math.max(schedule.nextAt(),automniaActiveWork()?Date.now()+60000:0);nextHistorySweepAtMs=Math.max(next,nextHistorySweepAtMs);nextRegistrySweepAtMs=Math.max(next,nextRegistrySweepAtMs);if(Math.min(nextHistorySweepAtMs,nextRegistrySweepAtMs)>Date.now())return}if(isMemoryPressureHigh())')
  edit(maintenance, '},`cron:maintenance`,e)}catch', '},`cron:maintenance`,e);if(n&&schedule){schedule.complete();nextHistorySweepAtMs=nextRegistrySweepAtMs=schedule.nextAt()}}catch')
  // The new runtime already retries retired skill sources and checks deferred
  // migrations before loading plugins. Keep native per-agent integrity admission.
  find('refresh-', 'publishRegisteredSource(await registerSource(')
  find('plugin-state-migration-readiness-', 'readDeferredPluginMigrationsAsync(')
  const resume = find('session-restart-resume-', 'mainRestartRecovery')
  const select = 'return Boolean(n.resumeAfterRestart||n.mainRestartRecovery||n.lifecycleRunId&&n.status===void 0||hasPendingRequesterChild(t))'
  const update = 'if(!n)return{result:void 0};const i=restartResumeSkipReason(r,n);'
  edit(resume, 'async function prepareRestartStore(e,t){',
    automniaCurrentGatewayTurn.toString() + '\nasync function prepareRestartStore(e,t){')
  edit(resume, select, 'if(automniaCurrentGatewayTurn(n))return false;' + select)
  // A new turn can also win the session between discovery and the write.
  edit(resume, update, 'if(!n||automniaCurrentGatewayTurn(n))return{result:void 0};const i=restartResumeSkipReason(r,n);')
  // Live preparation otherwise imports every compatible bundled provider
  // for every workspace. Use the same discovery and configured provider sets
  // as the native static preparation above it. Preserve discovery on empty config.
  const facts = find('prepared-model-runtime.facts-', 'reportStage(`configured model projection`)')
  const catalogLoad = 'await loadBundledProviderStaticCatalogContextModels({cfg:s.config,env:c,metadataSnapshot:f,registeredProviders:y?.providers,'
  edit(facts, catalogLoad, catalogLoad + '...(' + managed + '&&(_.length||b.length)?{providerIds:[...new Set([..._,...b])]}:{}),')
  const startup = find('agent-database-startup-', 'waitForAgentPreparation(')
  const refusal = find('agent-database-admission-', 'function createAgentDatabaseInspectionRefusal(')
  // Retry publication once inside the native loop, preserving cancellation,
  // deletion checks, backoff and the original limit on total attempts.
  const publicationRetry = 'if(!n&&!g.shouldRetry(e)||t>=g.attempts)'
  edit(startup, publicationRetry, 'if(!n&&!g.shouldRetry(e)&&!(t===1&&(' + isWorkspacePublicationTimeout.toString() + ')(e))||t>=g.attempts)')
  const hint = 'repairHint:!e.pending&&isAgentDatabasePreparationRetryable(e.cause)?'
  edit(refusal, hint, 'repairHint:!e.pending&&(' + isWorkspacePublicationTimeout.toString() +
    ')(e.cause)?`Workspace plugins took too long to load. Restart the Gateway from Monitor to retry this agent.`:' + hint.slice('repairHint:'.length))

  // On Windows, hydrating a synced file can change ctime on first read.
  // Require a stable second read through the same root checks, with matching
  // identity, content, mode, size and mtime. Never accept a moving target.
  const artifacts = find('plugin-setup-module-', 'function hashRuntimeArtifactFile(')
  edit(artifacts, 'function hashRuntimeArtifactFile(e){',
    'function hashRuntimeArtifactFile(e,previous){const input=e;')
  edit(artifacts, '||!sameOpenedFileMetadata(n.stat,t))throw new Error(r);return{hash:e.sha256',
    `)throw new Error(r);
    if(previous&&(!sameFileIdentity(previous.identity,i)||previous.hash!==e.sha256||
      previous.stat.mode!==n.stat.mode||!sameOpenedFileMetadata(previous.stat,n.stat)))throw new Error(r);
    if(!sameOpenedFileMetadata(n.stat,t)){
      if(previous||process.platform!=="win32"||n.stat.size!==t.size||
        n.stat.mtimeMs!==t.mtimeMs||n.stat.mode!==t.mode)throw new Error(r);
      return hashRuntimeArtifactFile(input,{identity:i,hash:e.sha256,stat:t});
    }
    return{hash:e.sha256`)

  const browser = find('plugin-registration-', 'createLazyBrowserTool(r,{...createBrowserToolOptions(t)')
  const factory = 'createLazyBrowserTool(r,{...createBrowserToolOptions(t),decisions:e.runtime.decisions},n)'
  edit(browser, 'return ' + factory, 'return bindAutomniaBrowser(' + factory + ',t,n)')
  edit(browser, '//!extensions/browser/plugin-registration.ts', [
    'import {createHash as automniaHash} from "node:crypto";',
    prioritizeAutomationSchema.toString(), bindAutomniaBrowser.toString(), '//!extensions/browser/plugin-registration.ts',
  ].join('\n'))
  const chrome = find('chrome-', 'function launchOpenClawChromeLocked(')
  edit(chrome, 'if(o.headless){c.push(`--headless=new`)', 'if(a==="win32"&&t.name.startsWith("automnia-")&&path.basename(u.path).toLowerCase()==="msedge.exe")c.push("--edge-skip-compat-layer-relaunch");if(o.headless){c.push(`--headless=new`)')
  const computer = find('installed-skill-tools-', 'function buildComputerToolSchema(')
  edit(computer, 'const cachedComputerToolSchema=', prioritizeAutomationSchema.toString() + '\nconst cachedComputerToolSchema=')
  edit(computer, '=>buildComputerToolSchema(e,t)', '=>prioritizeAutomationSchema(buildComputerToolSchema(e,t),true)')
  edit(find('progress-draft-preview-', 'nativeCommandNames?.get('), 'e.nativeCommandNames?.get(i)', 'e.nativeCommandNames?.get(i==="elevate"||i==="elev"?"elevated":i)')
  edit(find('commands-registry', 'textAliases:[`/elevated`'), 'textAliases:[`/elevated`,`/elev`]', 'textAliases:[`/elevated`,`/elev`,`/elevate`]')
  edit(find('directive-handling.parse-', 'createLevelDirectiveExtractor([`elevated`'), 'createLevelDirectiveExtractor([`elevated`,`elev`]', 'createLevelDirectiveExtractor([`elevated`,`elev`,`elevate`]')

  const prompt = find('attempt-', 'const R=joinPresentTextSegments(')
  edit(prompt, 'const g=!isHostSystemTurn(n)&&toolPolicyRestrictsTools(toolGrantPolicy(readToolGrant(n)))?`minimal`:m;',
    'const g=isHostSystemTurn(n)||m==="none"?m:"minimal";')
  const promptHook = 'const R=joinPresentTextSegments([await withSubagentStandingInstructions('
  // Upgrade already prepared desktop bundles as well as clean packages.
  const prior = (edits.get(prompt) ?? read(prompt)).match(/function automnia(?:FullAccessInstruction|TurnPermissions)\([\s\S]*?\n\}\r?\nconst R=joinPresentTextSegments\(\[[^\n]*?await withSubagentStandingInstructions\(/)
  edit(prompt, prior?.[0] ?? promptHook,
    automniaTurnPermissions.toString() + '\nconst R=joinPresentTextSegments([automniaTurnPermissions(n,e),await withSubagentStandingInstructions(')
  const truncation = find('tool-result-truncation-', 'function resolveLiveToolResultAggregateMaxChars(')
  edit(truncation, 'PROMPT_TOOL_RESULT_AGGREGATE_CAP_MULTIPLIER=4;const AGGREGATE_TOOL_RESULT_CONTEXT_SHARE=.5;', 'PROMPT_TOOL_RESULT_AGGREGATE_CAP_MULTIPLIER=2;const AGGREGATE_TOOL_RESULT_CONTEXT_SHARE=.05;')

  const classifier = find('classification-rules-', 'function classifyFailoverClassificationFromHttpStatus(')
  const guard = 'function classifyFailoverClassificationFromHttpStatus(e,t,n,r,i,a){'
  edit(classifier, guard, guard + 'if(i==="automnia-cloud"){if(typeof t==="string"&&/hosted_model_access_denied|hosted_billing_eligibility|eligible paid billing account in a supported region/i.test(t))return toReasonClassification("auth_permanent");if(e===424)return toReasonClassification("server_error")}')
  const retry = find('embedded-agent-', 'function createEmbeddedRunFailoverRetryController(')
  const disabled = 'if(r.retryTransientErrors===false&&t.reason!==`output_limit`)'
  edit(retry, disabled, 'if(c==="automnia-cloud"&&normalizeMessageChannel(r.messageChannel??r.messageProvider)==="telegram"&&["server_error","overloaded","rate_limit"].includes(t.reason)){recordDecision("rejected","automnia_telegram_hosted_relay");return false}' + disabled)
  // OpenClaw now scopes profile selection by provider, and handles operator
  // grants and incognito restrictions in its native cron authority check.
  find('cron-creator-authority-admission-', 'managementEntitlement:{source:`operator`}')
  // Check after the Gateway's duplicate-request handling, before reserving
  // the input or accepting uploads. The caller retries the same request ID.
  const admit = find('chat-send-handler-', 'async function admitChatSend(e,t)')
  const beforeUploads = 'const r=admitChatSendUploads({params:c,client:o,context:a,respond:i});'
  edit(admit, beforeUploads, [
    waitForAutomniaDirectTurn.toString(),
    'if(waitForAutomniaDirectTurn(e,isCompetingSessionControllerWorkActive,hasPendingFollowupQueueWork)){',
    'i(false,void 0,errorShape(ErrorCodes.UNAVAILABLE,"Waiting for the current session turn to finish.",{retryable:true,retryAfterMs:750,details:{reason:"automnia-session-busy"}}));return}',
    beforeUploads,
  ].join('\n'))
  find('run-executor.runtime-', 'const resolveLiveAuth=t=>resolveProviderIdForAuth(')
  const runner = find('model-fallback', 'function planStickySessionFallback(e,t)')
  const refresh = find('models-auth-status-', 'const modelsAuthRefreshHandlers=')
  edits.set('automnia-openai-session.mjs', fs.readFileSync(path.join(__dirname, 'automnia-openai-session.mjs'), 'utf8'))
  edit(runner, 'function planStickySessionFallback(e,t){const n=e.sessionId;',
    'import {automniaFallbackSession} from "./automnia-openai-session.mjs";function planStickySessionFallback(e,t){const n=automniaFallbackSession(e);')
  edit(refresh, 'const modelsAuthRefreshHandlers=',
    'import {automniaAccountRefreshed} from "./automnia-openai-session.mjs";const modelsAuthRefreshHandlers=')
  edit(refresh, 'validateModelsAuthRefreshParams,async({params:e,respond:t,context:n})=>',
    'validateModelsAuthRefreshParams,async({params:e,respond:t,context:n,client:automniaClient})=>')
  // The provider snapshot is already active at this boundary. Rebuilding
  // the entire catalog here races concurrent preparation and can reject
  // an otherwise successful login. Only Automnia's local account changes
  // take the fast path. All other clients retain native eager preparation.
  const authMutation = find('model-auth-refresh-', 'function refreshModelAuthStateAfterMutation(')
  edit(authMutation, 'function refreshModelAuthStateAfterMutation(e,t){',
    'function refreshModelAuthStateAfterMutation(e,t,afterActivation){')
  edit(authMutation, 'await refreshActiveProviderAuthRuntimeSnapshot();const n=e();',
    'await refreshActiveProviderAuthRuntimeSnapshot();if(afterActivation?.()===true)return;const n=e();')
  const originalActivation = 'await refreshModelAuthStateAfterMutation(n.getRuntimeConfig,a.agentId);'
  const previousActivation = originalActivation + 'automniaAccountRefreshed(automniaClient,e.operation);'
  edit(refresh, (read(refresh).includes(previousActivation) ? previousActivation : originalActivation) + 't(true,{refreshed:true}',
    'await refreshModelAuthStateAfterMutation(n.getRuntimeConfig,a.agentId,()=>automniaAccountRefreshed(automniaClient,e.operation));t(true,{refreshed:true}')
  const fallback = find('run-fallback-policy-', 'function resolveCronFallbacksOverride(')
  edit(fallback, 'function resolveCronFallbacksOverride(e){', [automniaCronSwiftRoute.toString(), automniaCronFallbacks.toString(),
    'function resolveCronFallbacksOverride(e){return automniaCronFallbacks(e,originalCronFallbacks(e))}',
    'function originalCronFallbacks(e){'].join('\n'))

  // Reuse the same account, topic and sender authorization as native commands.
  const telegramBuiltins = find('bot-native-command-builtins-', 'function executeTelegramBuiltinCommand(')
  edit(telegramBuiltins, 'export{executeTelegramBuiltinCommand};',
    'export{executeTelegramBuiltinCommand,prepareTelegramCommandDispatch};')

  // Only the Telegram transformer relies on the expanded module boundaries.
  // Reprint those chunks with the build tool already locked by Vite.
  for (const [prefix, symbol] of [['bot-message-', 'buildTelegramMessageContext'], ['transport-status-', 'registerTelegramNativeCommands']]) {
    const name = find(prefix, symbol)
    const source = read(name)
    if (source.includes('//#region extensions/telegram/')) continue
    const result = require('rolldown/experimental').transformSync(name, source, { target: 'esnext' })
    if (result.errors?.length) throw new Error('Failed to expand ' + name)
    const expanded = result.code.replace(/^\/\/!(extensions\/telegram\/.*)$/gm, '//#endregion\n//#region $1')
      .replace(/`(dm|skipped|telegram|error|done|cancelled|native|text|finalize|error finalize|group|private|chat|message|completed|function|tool|undefined|off)`/g, '"$1"')
    if (!expanded.includes('//#region extensions/telegram/')) throw new Error('Missing Telegram module boundaries')
    edits.set(name, expanded)
  }
  const messages = find('agentsapi-messages-', 'async emitReasoning()')
  edits.set(messages, require('./openclaw-agentsapi-reasoning-events.cjs').patchAgentsApiReasoningEvents(read(messages)))

  const google = 'extensions/google/'
  const manifestName = google + 'openclaw.plugin.json'
  const { manifest, changed } = prepareGoogleGeminiManifest(JSON.parse(read(manifestName)))
  if (changed) edits.set(manifestName, JSON.stringify(manifest, null, 2) + '\n')
  const catalog = google + '.setup/provider-catalog-BpGFBmkF.mjs'
  const modalities = Object.fromEntries(GOOGLE_GEMINI_MODELS.map(row => [row.id, row.input]))
  edit(catalog, 'const GOOGLE_GEMINI_TEXT_MODELS=GOOGLE_GEMINI_MANIFEST_PROVIDER.models;',
    'const automniaInputs=' + JSON.stringify(modalities) + ';const GOOGLE_GEMINI_TEXT_MODELS=GOOGLE_GEMINI_MANIFEST_PROVIDER.models.map(e=>automniaInputs[e.id]?{...e,input:automniaInputs[e.id]}:e);')
  edit(catalog, 'input:[...e.input,`video`]', 'input:automniaInputs[e.id]??[...e.input,`video`]')
  const onboarding = find('onboard-', 'const GOOGLE_GEMINI_DEFAULT_MODEL=')
  edit(onboarding, 'const GOOGLE_GEMINI_DEFAULT_MODEL=`google/gemini-4-carbon`', 'const GOOGLE_GEMINI_DEFAULT_MODEL=`google/gemini-4-hydrogen`')
  edit(onboarding, 'defaults?.model)===`google/gemini-4-carbon`', 'defaults?.model)===GOOGLE_GEMINI_DEFAULT_MODEL')

  for (const name of ['automnia-gateway-maintenance.cjs', 'automnia-gateway-node-preload.cjs']) {
    edits.set(name, fs.readFileSync(path.join(__dirname, name), 'utf8'))
  }
  // A relocated import can break just a lazy worker without failing /readyz.
  // Parse every transformed module before publishing any of the edits.
  const { parseSync } = require('rolldown/experimental')
  for (const [name, source] of edits) {
    if (!/\.[cm]?js$/.test(name)) continue
    const [error] = parseSync(name, source).errors
    if (error) throw new Error('Invalid patched OpenClaw module ' + name + ': ' + error.message)
  }
  for (const [name, source] of edits) {
    const file = path.join(dist, name)
    if (!fs.existsSync(file) || read(name) !== source) fs.writeFileSync(file, source)
  }
}

module.exports = { applyDecemberRuntime }
