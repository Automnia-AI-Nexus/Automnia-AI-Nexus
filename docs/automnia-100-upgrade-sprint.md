# Automnia 100-item speed, stability, and polish sprint

Started: 2026-11-29

This is an evidence-led engineering board, not a promise to land every item
unchanged. Each candidate names the owning code, the failure or measurable
cost it addresses, an acceptance check, and a guardrail. Items marked
implemented were completed during this sprint; all other items need source
inspection and a reproducible test or measurement before code changes.

## Final checkpoint: 2026-11-29 08:12 EST

- The board contains 100 distinct, numbered candidates. Seventeen sprint work
  items (T-024 through T-040) are complete in the source checkout, including
  a performance measurement and a boundary verification; they do not implement
  all 100 ideas. Five numbered candidates are marked implemented, four partly
  implemented, and the other 91 are investigations or checks of existing
  behavior. Task IDs and board entries measure different things.
- Changes cover Gateway diagnostics and approval polling, interrupted streams,
  provider completion handling, Agent Chat status and reduced motion, and
  ClawTalk recovery. The latest full unit run passed 1,088 tests, failed none,
  and skipped one platform-dependent test. App/server/Electron typechecks,
  targeted lint, isolated builds, local Agent Turn SSE smoke, and several
  desktop/mobile Electron fixtures passed. Repository-wide lint still fails on
  two pre-existing escapes in the protected Gateway lifecycle file.
- The running application was not reloaded and these source changes are not
  live there. The 8,000-line target is not verified. The observed 04:51–07:12
  gap is unexplained, and no work is claimed during it. No fresh Gateway cold
  start or live provider test was performed, so startup or provider gains
  have not been measured.
- At 08:06 EST the existing Control Center `/healthz` and Gateway `/healthz`
  and `/readyz` endpoints each returned HTTP 200. This is a point-in-time
  readiness check, not proof that a real agent turn succeeds.
- The strongest newly measured follow-up is replay-safe reduction of repeated
  ClawTalk snapshot payloads (item 71). Also investigate passive approval
  polling (item 11) without losing external approval visibility or changing
  explicit lazy-start behavior.
- The requested six-hour window has ended and its recurring automation was
  deleted. The unexplained work gap means six hours of continuous work cannot
  be claimed.

## Gateway reliability follow-up (2026-11-30 07:10 EST)

- PR #181 merged as `c9c612d9`, adding bounded turn-preparation timings and a
  cancellation regression for queued Gateway startup admission. PR #182 merged
  as `cb68c0cc`, adding bounded startup-phase summaries from managed Gateway
  output. All PR-head checks passed for both changes.
- Candidate 9 now has a focused Monitor fix: `/healthz` alone no longer
  produces a claim that agent and channel routes are ready. The notice uses
  `/readyz` evidence and stays in a checking or attention state while
  readiness is false or unavailable.
- Candidate 9 verification: focused notice tests 4/4; full unit suite 1,177
  passed, 0 failed, 1 platform-dependent skip; app/server/Electron typecheck,
  changed-file ESLint, client production build, and runtime-status control-plane
  smoke passed. No live Gateway restart or provider-backed turn was run.
- Candidate 9 is pushed on `codex/gateway-readiness-notice-20261130`; PR #183
  is open and its hosted validation is running.
- PR #182 post-merge Cross-Platform Quality and Control Plane CI checks are
  still running; its architecture and report checks have passed.

## Operating constraints

- Preserve the existing dirty checkout. It already contains substantial
  unrelated work, including protected Gateway lifecycle, Gateway chat,
  OpenClaw-vendor preparation, and theme changes.
- Do not restart the currently supervised Gateway merely to test a theory.
  The active process is serving Control Center on port 4050 and OpenClaw on
  port 18789.
- Do not add synchronous Gateway-startup work. New diagnostics must be
  bounded, coalesced, or explicitly operator-triggered.
- Do not disable plugins, channels, providers, or safety controls to make
  timing look better. Any resource-profile experiment belongs in an isolated
  package or copied-state validation environment.
- The user requested at least 8,000 lines of new or updated work. The existing
  checkout was already substantially dirty, so its total diff cannot be
  attributed to this sprint. That target has not been demonstrated; changes
  should still have a correctness, latency, memory, accessibility, or
  operability benefit and a proportional regression check.

## Evidence collected before selecting work

- The current checkout unit suite passed 1,040 tests with one
  platform-dependent skip. The Gateway lifecycle smoke passed.
- The currently running OpenClaw cold-start trace reached ready after about
  363 seconds. During that trace it reported roughly 1.16 GB RSS, 12 workers,
  multi-second main-thread stalls, and slow SQLite work. The biggest visible
  later phases included model-runtime and sidecar initialization; this is a
  runtime investigation signal, not proof that any one plugin is faulty.
- The bundled OpenClaw adoption audit records upstream support for lower
  startup memory, non-blocking plugin discovery, append-only history,
  bounded session reads, restart-safe turn settlement, and safe config-write
  recovery. Automnia must prove its wrappers preserve those contracts.
- Existing Automnia code already protects several paths (bounded SSE,
  cancellation-aware turns, session fencing, storage coalescing, and
  foreground-only approval polling). The backlog avoids reimplementing these
  protections without a new counterexample.

## Prioritization rules

P0 means a proven data-loss, security, duplicate-turn, stuck-process, or
unbounded-resource problem. P1 means a measured hot-path, restart-recovery,
or user-visible reliability improvement. P2 means a polish improvement that
must not disturb layout, accessibility, or startup. "Evidence first" means
measure or reproduce before modifying behavior.

## A. Startup, readiness, and Gateway resource pressure

1. [Implemented, P1] Coalesce concurrent health diagnostics.
   Target: server/services/gateway/gatewayDiagnosticsService.ts.
   Work: share one in-flight /healthz probe among simultaneous callers, then
   clear it immediately after settlement so no stale health result is cached.
   Proof: concurrent regression plus Gateway diagnostics smoke.

2. [Implemented, P1] Coalesce concurrent readiness diagnostics.
   Target: server/services/gateway/gatewayDiagnosticsService.ts.
   Work: share one in-flight /readyz request rather than multiplying
   localhost work while startup and status surfaces overlap.
   Proof: concurrent regression and server typecheck.

3. [Implemented, P1] Bound Gateway stability snapshot size.
   Target: server/services/gateway/gatewayDiagnosticsService.ts.
   Work: normalize a diagnostic request to 1 through 64 events before the
   RPC and before rendering the returned event slice.
   Proof: oversized and negative-limit regression.

4. [Implemented, P1] Emit a startup-phase summary from structured logs.
   Target: gatewayStartupTrace.ts, gatewayLifecycleService.ts, and the Gateway
   log/runtime ledger.
   Work: parse bounded stdout/stderr trace lines and allowlist phase names,
   durations, worker counts, RSS/heap, and event-loop delay. Publish only the
   three longest observed phases; nested phase timings may overlap. Raw log
   text is not copied into the summary, and parsing makes no Gateway RPC.
   Proof: parser fixtures cover split records, total-time deltas, top-three
   ranking, metrics, and secret omission; a lifecycle fixture verifies the
   redacted summary is emitted on readiness. Focused parser/lifecycle tests
   passed 39/39; the full unit suite passed 1,176, failed 0, and skipped 1
   platform-dependent test; app/server/Electron typecheck, changed-file ESLint,
   server build (4.1 MB), and Gateway lifecycle smoke passed. This is startup
   attribution, not evidence of a faster cold start.

5. [Implemented, P1] Surface the top three startup phases, not a wall of
   raw output.
   Target: runtime status service and Monitor UI.
   Work: rank the latest phase summary for the current Gateway start and show
   one concise diagnosis with an expandable panel containing only allowlisted
   timing and resource metrics. Older summaries are ignored once a new start
   begins; raw Gateway output is never attached to the status response.
   Proof: fixtures verify current-start filtering, descending ranking,
   redaction, bounded metrics, and diagnosis text; runtime-status smoke and
   full unit suite pass. App/server/Electron typechecks and changed-file ESLint
   pass. Narrow-screen browser rendering remains unverified.

6. [Evidence first, P1] Correlate slow SQLite warnings with startup phases.
   Target: runtimeLedgerStore.ts and gateway diagnostics normalization.
   Work: attach bounded transaction latency buckets to the nearest startup
   phase so operators can distinguish CPU, I/O, and worker pressure.
   Proof: synthetic interleaved logs preserve ordering and redact paths.

7. [Evidence first, P1] Record worker-count high-water marks during startup.
   Target: Gateway log parser and status projection.
   Work: retain a small numeric series instead of every sample, enabling a
   before/after resource profile comparison without log growth.
   Proof: capped-series test and memory-size assertion.

8. [Implemented, P1] Share overlapping health probes within one Gateway startup.
   Target: gatewayLifecycleService.ts.
   Work: startup confirmation and other startup waiters share one in-flight
   health request only for the same lifecycle generation, startup sequence,
   and child process. The result is not cached; monitor probes and later starts
   remain independent.
   Proof: a pre-fix regression observed a fourth health request while the
   startup confirmation's third request was pending. The focused lifecycle
   suite passed 39/39; full unit suite passed 1,194 with one platform skip;
   server typecheck, changed-file ESLint, Gateway lifecycle smoke, and OpenClaw
   smoke passed.

9. [Implemented, P1] Separate "listening" from "ready for tool turns."
   Target: AgentResponseConsole.tsx and gatewayStartupNotice.ts.
   Work: use /readyz evidence in the startup notice, showing a listener as
   still checking or needing attention until readiness confirms the routes.
   Proof: four readiness-notice fixtures and runtime-status control-plane
   smoke; full unit suite, typecheck, lint, and client build passed.

10. [Evidence first, P1] Add a startup-side-effect budget.
    Target: smoke-runtime-reproducibility.ts.
    Work: count child launches, config writes, model catalog reads, and
    plugin inventory calls during a synthetic cold start.
    Proof: baseline JSON and regression threshold; never add timing sleeps.

11. [Implemented, P1] Keep passive approval and tool-catalog reads from starting the Gateway.
    Target: `ToolApprovals`, tool approval routes, and Gateway client acquisition.
    Work: the always-mounted ToolApprovals poll now reuses a ready client or
    connects only after `/healthz` confirms an already-healthy Gateway. It
    returns unavailable while Gateway health is down and does not invoke the
    lifecycle health monitor or startup path. A concurrent explicit agent turn
    can promote the shared attempt and retry normal startup if necessary.
    Proof: regressions cover unhealthy passive-only polling, approval
    visibility from an externally started Gateway, and an explicit turn that
    overlaps and recovers from a failed shared passive connection. Existing
    Telegram approval-route tests and the full unit suite pass. Live Telegram
    delivery and a live Gateway restart were not exercised.
    Follow-up: AgentToolPicker's editor-mounted tool-catalog request also used
    the lifecycle-capable client and could start a stopped Gateway when an
    editor opened. It now uses only `requestIfGatewayHealthy` and returns 503
    while the Gateway is unhealthy, without invoking auto-start. The audit of
    Monitor/status polls, read-only plugin inventory, and approval polling
    found no other passive-read startup path in the reviewed surfaces.
    Proof: offline catalog reads never call the auto-start request; healthy
    catalog reads use the passive connector; Telegram approval/catalog flow
    passes. Full unit suite: 1,178 passed, 0 failed, 1 platform-dependent skip.
    No live Gateway restart or provider-backed turn was run.

12. [Implemented, P1] Record cancelled waits without cancelling shared Gateway startup.
    Target: Gateway client connection wait and lifecycle activity log.
    Work: when one caller cancels while awaiting a shared client connection,
    return `AbortError` to that caller, record that the shared connection
    attempt continues for other waiters, and leave the attempt untouched.
    Proof: two-waiter cancellation regression cancels the first waiter, keeps
    the client alive, completes the same attempt for the second waiter, and
    confirms there was no duplicate Gateway start.

13. [Implemented, P1] Reject stale startup progress from replaced processes.
    Target: gatewayLifecycleService.ts.
    Work: gate stdout, stderr, process-error handlers, and delayed health-result
    side effects on current child identity so a replaced process cannot repaint
    or mutate current startup state.
    Proof: delayed old-child output and errors after forced restart are ignored.
    Follow-up: a healthy probe started for the replaced child could still mark
    the replacement healthy and clear its active migration. The lifecycle now
    captures ensure generation and child identity before the probe, returning
    the result while skipping health/migration mutations when either changed.
    Regression proof: before the fix, the replacement's migration.active flag
    became false when only the old probe resolved. After the fix, it remains
    active until the replacement probe reports healthy, then completes normally.
    The full unit suite passed 1,195 tests with one platform-dependent skip;
    app/server/Electron typechecks, changed-file ESLint, Gateway lifecycle and
    agent-turn control-plane smokes, and the OpenClaw matrix (161 tests, 20
    adapter contracts) passed. No live Gateway restart was performed.

14. [Evidence first, P1] Rate-limit nonessential startup status messages.
    Target: runtimeActivity.ts and Gateway status adapter.
    Work: coalesce identical phase updates while retaining phase transitions
    and final failure details.
    Proof: burst fixture keeps first, transition, and final messages.

15. [Implemented, P1] Reuse the prepared OpenClaw config snapshot on turns.
    Target: gatewayAgentTurnService.ts and controlPlane composition.
    Work: pass the defaults-preparation snapshot into sandbox projection and
    reuse it only while its config revision is current and it is younger than
    the existing 750 ms JSON cache window. Config writes and cache refreshes
    advance the revision; Codex setup refreshes its snapshot after any repair.
    Emit bounded, redacted elapsed timings for defaults, config read,
    projection, and config write. The normal turn path skips the second
    OpenClaw config load, while ClawTalk still reads current config for its
    runtime preflight.
    Proof: 7/7 turn-preparation tests pass, including snapshot reuse, redacted
    timings, and ClawTalk freshness; the agent-turn smoke asserts revision/age
    guards and that unchanged projection skips config writes. Full unit suite
    passed (1,165 passed, 0 failed, 1 platform-dependent skip); server
    typecheck, changed-file lint, config-save and Gateway Chat smokes, and
    server build passed. No live Gateway restart or provider-backed turn was
    performed.

16. [Implemented, P1] Keep optional diagnostics outside the runtime status
    deadline.
    Target: runtimeStatusService.ts.
    Work: bound Gateway stability and Doctor summaries independently to at
    most 1.5 seconds and at most half the response deadline. Timed-out
    stability data reports unavailable and Doctor data uses its cached
    summary; required Gateway health/readiness still return normally.
    Proof: hung diagnostics fixtures preserve ready status and avoid whole-
    payload fallback. Runtime status tests 17/17, server typecheck,
    changed-file ESLint, `git diff --check`, and the runtime-status
    control-plane smoke passed. PR #186 hosted checks are in progress. No
    live Gateway restart or provider-backed turn was run.

17. [Evidence first, P1] Establish an isolated resource-profile experiment.
    Target: package smoke scripts, not the live vendor runtime.
    Work: compare default versus documented OpenClaw worker/config profiles
    on copied state with identical plugin/channel settings.
    Proof: startup time, RSS, worker count, and chat contract report.

18. [Evidence first, P1] Gate automatic resource recommendations on repeated
    measurements.
    Target: diagnostics report generation.
    Work: require at least three comparable cold-start samples before the UI
    suggests a profile change.
    Proof: report refuses one-off noisy data.

19. [Evidence first, P1] Expose process-tree ownership before recovery.
    Target: electron/main.cjs and runtime recovery service.
    Work: show whether the Electron supervisor owns the Gateway so a user
    does not launch a conflicting direct process.
    Proof: supervised, foreign, and absent process fixtures.

20. [Implemented, P1] Preserve a non-destructive "still starting" state.
    Target: Gateway health/readiness presentation.
    Work: allow up to 8 minutes by default (10-minute configuration cap) for a
    managed Gateway cold start to answer health, keeping the live process in
    the starting state instead of declaring it unresponsive at five minutes.
    Proof: delayed-ready regression confirms readiness after the recorded
    363-second cold-start trace with a single spawn and no timeout warning.

## B. Agent-turn dispatch, streaming, and cancellation

21. [Evidence first, P1] Attribute turn preparation time by step.
    Target: gatewayAgentTurnService.ts and gatewayChatService.ts.
    Work: emit bounded milestones for workspace, config, model projection,
    Gateway prewarm, attachment conversion, restart admission, client
    connection, and dispatch; include separate prewarm and attachment durations.
    Proof: a held-attachment fixture verifies preparation precedes connection
    and dispatch, reports monotonic bounded timings, and exposes no attachment
    or prompt content.

22. [Implemented, P1] Skip upload scans for cancelled or attachment-free turns.
    Target: commandConsoleUploadService.ts and gateway agent turn path.
    Work: propagate AbortSignal before filesystem boundaries, and return
    immediately when a Gateway turn has no attachments instead of scanning up
    to 10,000 upload manifests for expiry.
    Proof: cancellation while restart admission is paused performs zero
    attachment scans, Gateway starts, or dispatches. An expired-upload fixture
    remains untouched by empty-attachment turns, while explicit cleanup still
    removes it. Gateway agent-turn and command-console file smokes pass.

23. [Evidence first, P1] Serialize only same-conversation work.
    Target: agentStreamingService.ts.
    Work: verify the session key cannot collapse distinct agents or channels
    onto one queue, while same-session history remains ordered.
    Proof: mixed-session concurrency matrix.

24. [Partially implemented, P1] Preserve partial text on a terminal stream failure.
    Target: upstreamSseService.ts and response projection.
    Work: keep safely received output separate from the actionable failure.
    Progress: T-032/T-033 detect unconfirmed direct Gemini/Vertex/Anthropic
    completion and emit partial text before a failed result. T-036 preserves
    partial text when ClawTalk mirrors a failed turn without a response ID,
    including a later duplicate final; late failures cannot replace a confirmed
    successful answer. Other provider paths and the real desktop still need
    end-to-end verification.
    Proof: mid-stream disconnect fixture and UI regression.

25. [Evidence first, P1] Suppress unsafe retry after ambiguous dispatch.
    Target: gatewayAgentTurnService.ts.
    Work: only retry before admission is known; show "outcome uncertain" when
    a duplicate could repeat tool effects.
    Proof: accepted, rejected, timeout, and cancellation cases.

26. [Evidence first, P1] Fence retry results by turn generation.
    Target: agent turn routes and client dispatch state.
    Work: an older retry cannot overwrite a new user message or cancel handle.
    Proof: delayed old retry after a new send.

27. [Evidence first, P1] Bound queued prompt-dump writes under burst traffic.
    Target: gatewayAgentTurnService.ts.
    Work: retain a short FIFO or latest-safe diagnostic queue with drop
    counters, never block dispatch on a slow disk.
    Proof: slow fs fixture keeps dispatch latency bounded.

28. [Evidence first, P1] Avoid duplicate post-turn cleanup under reconnects.
    Target: agentStreamingService.ts.
    Work: use a terminal receipt keyed by run ID for memory/doctrine cleanup.
    Proof: duplicated final events execute cleanup once.

29. [Evidence first, P1] Classify terminal errors without exposing provider
    envelopes.
    Target: api client, upstream SSE service, and Agent Chat.
    Work: map timeout, cancellation, invalid payload, auth, and transient
    network failure to concise recovery guidance.
    Proof: redaction and message-specific tests.

30. [Evidence first, P1] Cap and summarize verbose tool output in activity.
    Target: agentWorkTimeline.ts and AgentResponseActivityTimeline.tsx.
    Work: preserve full safe details in an expandable view while capping
    retained rows and avoiding per-token React churn.
    Proof: 10,000-event synthetic timeline memory and rendering budget.

31. [Evidence first, P1] Make "waiting for provider" distinct from "waiting
    for approval."
    Target: activity presentation helpers.
    Work: use the actual turn state, never infer approval from elapsed time.
    Proof: provider-stall and approval fixtures show different labels.

32. [Evidence first, P1] Retain cancellation provenance.
    Target: agent routes and console receipts.
    Work: record user cancel, timeout, disconnect, permission mutation, and
    supervisor shutdown as distinct bounded codes.
    Proof: receipt persistence and reload test.

33. [Evidence first, P1] Keep conversation history writes off the visible
    stream path.
    Target: provider conversation persistence boundary.
    Work: append asynchronously after safe terminal settlement, with an
    explicit shutdown flush policy.
    Proof: delayed history store does not delay first or final visible text.

34. [Partially implemented, P1] Validate streamed tool argument byte budgets before
    parsing JSON.
    Target: SSE/parser boundaries.
    Work: reject oversized or cumulative malformed tool data with an explicit
    terminal reason and reader cleanup.
    Progress: T-034 bounds SSE framing metadata and makes the existing data
    limit independent of chunk boundaries; byte-level tool argument budgets
    and the OpenClaw-native path remain to be audited separately.
    Proof: split-frame and cumulative-budget fixtures.

35. [Evidence first, P1] Coalesce concurrent workspace file inventories.
    Target: gatewayAgentTurnService.ts.
    Work: share only read-only scans keyed by workspace revision and cancel
    abandoned callers without cancelling a remaining owner.
    Proof: two callers, one scan, and one-caller cancellation.

36. [Evidence first, P1] Detect session key migration without losing a draft.
    Target: agent chat dispatch and persisted drafts.
    Work: if an agent/provider session changes, keep the draft and explain
    whether history starts fresh.
    Proof: key-change UI state test.

37. [Evidence first, P1] Prevent response reveal animation from delaying
    buffered answers.
    Target: AgentResponseActivityTimeline.tsx.
    Work: switch large or catch-up content to a bounded chunk reveal and
    respect OS/app reduced motion.
    Proof: 5,000-character response timing test.

38. [Evidence first, P1] Add first-token versus final-token measurements.
    Target: agent-turn telemetry only.
    Work: store aggregate redacted timings, not prompt/response contents.
    Proof: fixture emits numeric metrics and no user text.

39. [Already present; verified, P1] Handle stream reader cancellation that never settles.
    Target: client SSE reader cleanup.
    Work: bound cleanup wait and release UI state even when a browser stream
    implementation stalls.
    Progress: the existing releaseStreamReader and Agent Chat cleanup request
    cancellation without awaiting it. T-037 additionally invokes cleanup
    immediately after the final event instead of waiting for transport EOF.
    Proof: never-resolving cancel fixtures and isolated Electron stream test.

40. [Partially implemented, P1] Keep terminal result ordering deterministic.
    Target: agent stream projection.
    Work: define precedence for final reply, compacted reply, partial reply,
    and terminal failure.
    Progress: T-032 requires Gemini/Vertex STOP and distinguishes incomplete
    finish reasons. T-037 treats the first Agent Chat final as terminal,
    preserves error-then-final order, and ignores later frames. The broader
    shuffled final-frame matrix remains open.
    Proof: shuffled final-frame matrix.

## C. OpenClaw contract adoption and config safety

41. [Implemented, P1] Verify background turns survive a safe config edit.
    Target: OpenClaw adapter smoke and config-patch service.
    Work: run a copied-state contract that edits an unrelated setting during
    an active background turn.
    Progress: Gateway Chat marks an admitted turn active after startup and
    holds the guard through its terminal event. Ordinary config writes are
    deferred until overlapping active turns finish; explicitly allowed writes
    retain their existing hot path. A copied-state Gateway Chat fixture queues
    an unrelated settings edit, applies a newer config revision while the turn
    is active, verifies exactly one chat.send and a successful completion, then
    confirms the deferred edit rebases without losing the newer revision.
    Send failure and connection-startup failure continue to verify guard
    release and admission ordering.
    Proof: one completion, no replay, and no lost config revision.

42. [Implemented, P1] Preserve the parent result when a Gateway reconnect
    catches a completed subagent before the parent turn finishes.
    Target: Gateway chat reconnect recovery and Runtime Monitor lifecycle log.
    Work: keep a parent waiter open when reconnect history contains only the
    child's completion; recover the parent terminal message on the next
    snapshot and emit one bounded recovery receipt from saved history.
    Proof: regression fixture reports the child result first and the parent
    result second after reconnect. It delivers the parent answer once from one
    `chat.send`, completes one run record, and emits one recovery
    receipt. Gateway Chat tests 48/48, server typecheck, changed-file ESLint,
    `git diff --check`, Gateway Chat smoke, and agent-turn control-plane smoke
    passed. No live Gateway restart or provider-backed turn was run.

43. [Implemented, P1] Preserve Gateway settlement when the requester disconnects.
    Target: Gateway chat service and Runtime Monitor receipts.
    Progress: a Gateway terminal event now settles the run independently of
    the HTTP/SSE request. Bounded `chat.history` and `chat.message.get`
    transcript recovery continue without the request abort signal, so the
    completed status and bounded output preview remain in the durable recent-run
    receipt. A disconnect warning makes delivery loss visible; aborts before a
    terminal event still cancel the run and never replay `chat.send`.
    Proof: fixtures cover disconnect immediately after a visible final and
    during delayed `chat.history` and `chat.message.get` recovery; they retain
    one completed result from one `chat.send`. All 44 Gateway Chat tests pass;
    the full unit suite passed 1,170 tests, with one platform-dependent skip;
    server typecheck and changed-file ESLint passed.

44. [Evidence first, P1] Verify append-only provider history through a long
    tool turn.
    Target: agent streaming adapter.
    Work: check that compaction/retry does not reorder or erase accepted
    user/tool messages.
    Proof: history snapshot matrix.

45. [Evidence first, P1] Preserve exact Responses tool argument bytes.
    Target: upstream SSE parser and provider adapter.
    Work: do not trim significant indentation, Unicode, or split bytes.
    Proof: byte-level fixture with non-ASCII and nested JSON.

46. [Evidence first, P1] Verify bounded session-history reads do not block
    transcript writes.
    Target: packaged runtime contract and Automnia adapter.
    Work: hold a synthetic history read while submitting a transcript append.
    Proof: append completes within a bounded test deadline.

47. [Evidence first, P1] Guard config patch retries with revision reads.
    Target: telegramSettingsPatchService.ts and config write wrappers.
    Work: retry only the specific stale-revision response and refetch before
    reapplying a narrow patch.
    Proof: two competing revision fixtures.

48. [Evidence first, P1] Preserve malformed config sources and recovery
    snapshots.
    Target: config merge/write service.
    Work: never overwrite an invalid source with an opaque fallback; present
    a safe repair route.
    Proof: malformed JSON/TOML fixture with byte-preservation check.

49. [Evidence first, P1] Keep inline credential material redacted in every
    configuration read.
    Target: diagnostics, command routes, plugin UI, and error boundary.
    Work: centralize redaction fixtures for tokens, URLs, paths, and headers.
    Proof: snapshot suite has zero unredacted secret markers.

50. [Implemented, P1] Keep passive plugin inventory reads non-mutating and
    coalesce cold cache initialization.
    Target: plugin inventory/runtime services.
    Work: simultaneous first-time inventory reads now share one disk-cache
    lookup and bundled-manifest scan before publishing the process cache. The
    background CLI refresh remains a read-only `plugins list --json` call.
    Proof: a two-caller cold-cache regression verifies one bootstrap cache
    write, one OpenClaw list refresh, and no mutation command.

51. [Implemented, P1] Prevent stale model catalogs after settings revisions.
    Target: model catalog service and settings selectors.
    Work: discard and reload an in-flight catalog result if auth/config/plugin
    invalidation advances its revision before publication.
    Proof: a gated stale-refresh regression confirms the new catalog is
    published and the pre-invalidation result is discarded.

52. [Evidence first, P1] Show model readiness as a separate state.
    Target: model picker and runtime status projection.
    Work: distinguish unavailable credentials, loading catalog, and a
    compatible model that is not yet executable.
    Proof: three-state UI/route fixture.

53. [Evidence first, P1] Prove plugin updates keep existing turns pinned.
    Target: plugin install service integration smoke.
    Work: stage a replacement while a fixture turn remains on its known-good
    generation.
    Proof: old turn and subsequent turn have intended versions.

54. [Evidence first, P1] Make disabled plugin causes actionable.
    Target: plugin diagnostics UI.
    Work: separate disabled-by-user, missing dependency, validation failure,
    and active-runtime failure with safe next action.
    Proof: four diagnostic fixtures and no raw stack/path leakage.

55. [Evidence first, P1] Validate OpenClaw upgrades against the exact pinned
    package shape before packaging.
    Target: prepare-openclaw-vendor.cjs and upgrade compatibility tests.
    Work: fail closed if a required patched bundle, capability, or version
    contract changes.
    Proof: simulated missing/renamed bundle fixture.

## D. HTTP, files, process, and persistence reliability

56. [Implemented, P1] Cancel an already-open stalled HTTP body on timeout.
    Target: server/services/http/boundedHttpRequest.ts.
    Work: pass the owned AbortSignal to the stream reader and cancel it when
    deadline or caller cancellation fires.
    Proof: a synthetic body that ignores fetch abort receives cancellation.

57. [Evidence first, P1] Bound response decompression and text decoding costs.
    Target: boundedHttpRequest.ts.
    Work: record byte limit before expensive decode and reject invalid
    Content-Length values safely.
    Proof: huge, malformed, and chunked response fixtures.

58. [Implemented, P1] Detect cancelled body readers that still retain
    locks.
    Target: bounded HTTP test helpers.
    Work: add a cleanup assertion for reader release after timeout, abort,
    oversized body, and parser failure.
    Proof: mocked stream reports no held lock.

59. [Evidence first, P1] Apply per-stream output caps to child-process
    diagnostics.
    Target: boundedProcessService.ts.
    Work: retain a truncation marker and exit metadata rather than unbounded
    stdout/stderr.
    Proof: high-volume fake child process fixture.

60. [Evidence first, P1] Make process timeout tree termination observable.
    Target: boundedProcessService.ts and runtime ledger.
    Work: record whether child-tree termination was requested, confirmed, or
    unavailable on the platform.
    Proof: timeout fixture yields a bounded receipt.

61. [Evidence first, P1] Avoid active file-picker timers after caller exit.
    Target: pickerSessionService.ts.
    Work: register timers under one disposal owner and cancel on route,
    window, or AbortSignal teardown.
    Proof: teardown test has zero outstanding timers.

62. [Evidence first, P1] Enforce upload capacity before expensive transforms.
    Target: commandConsoleUploadService.ts and image compression.
    Work: reserve capacity using metadata, then validate actual bytes before
    compressing or copying.
    Proof: exact-boundary and concurrent-upload tests.

63. [Evidence first, P1] Keep failed deletion from resurrecting buffered
    storage.
    Target: bufferedJsonStorage.ts consumers.
    Work: audit every store for a remove/flush race and add tests only where
    a new store bypasses the shared primitive.
    Proof: delete then delayed write matrix.

64. [Evidence first, P1] Bound runtime ledger scans.
    Target: runtimeLedgerStore.ts and log service.
    Work: use page limits, reverse readers, and explicit "older evidence
    omitted" metadata for large histories.
    Proof: multi-megabyte fixture stays within a memory budget.

65. [Evidence first, P1] Avoid file-system probing for nonexistent databases.
    Target: runtime recovery adapter.
    Work: preserve current missing-database skip behavior and add a
    multi-agent fixture where another valid database still recovers.
    Proof: absent plus valid DB contract.

66. [Evidence first, P1] Add a safe error budget for recurring recovery.
    Target: runtimeRecoveryService.ts.
    Work: stop repeated retries after a bounded window, report the reason,
    and require explicit user action for a new recovery epoch.
    Proof: recurrent failure fixture avoids timer growth.

67. [Evidence first, P1] Make config-control atomic writes resilient to
    transient Windows file locks.
    Target: atomicControlFile.ts.
    Work: retain copy/rename fallback only under the known permission error
    and preserve prior bytes on every failure.
    Proof: simulated EPERM and concurrent writer tests.

68. [Evidence first, P1] Audit path containment at every new upload/preview
    entry point.
    Target: filesystem and skill services.
    Work: use the canonical regular-file and ancestor-symlink checks, not
    ad-hoc normalization.
    Proof: traversal, reparse-point, UNC, and device-path fixtures.

69. [Evidence first, P1] Add a bounded cache invalidation receipt.
    Target: server cache-owning services.
    Work: report why a cache was invalidated (auth, config, plugin, restart)
    without storing user content.
    Proof: revision-driven cache tests.

70. [Evidence first, P1] Ensure background writes do not keep the desktop
    process alive after clean exit.
    Target: buffered persistence and Electron shutdown hooks.
    Work: explicitly flush bounded critical work, cancel optional work, and
    log a redacted timeout receipt.
    Proof: shutdown harness with a hung optional writer.

## E. UI responsiveness, visual clarity, and accessibility

71. [Evidence first, P2] Eliminate Agent Chat render work for unseen rows.
    Target: AgentResponseConsole.tsx and activity selectors.
    Work: profile before virtualizing; first stabilize selectors and row
    identity so a token update changes only the active response.
    Finding: recoverable live ClawTalk turns currently send a complete
    accumulated snapshot for every text delta. In a deterministic synthetic
    run of 200 chunks of 1,000 ASCII characters for one observing client,
    JSON serialization totaled
    20,142,090 bytes for 200,000 output characters; the same event metadata
    with raw delta payloads totaled 232,290 bytes. This is payload accounting,
    not a real-user latency or compressed-network measurement. Reproduce with
    `npx tsx scripts/measure-clawtalk-snapshots.ts`.
    Proof: React render-count and serialized-byte harness, including replay,
    gap recovery, duplicate delivery, and simultaneous observers. Do not switch
    to raw deltas until those existing idempotency contracts are preserved.
    Design constraint: the existing client keeps only 500 recently seen event
    IDs, and the server replays at most 200 retained events. An optimization
    should fence deltas with a per-run generation and offset or sequence and
    recover from any mismatch using an absolute snapshot; an ID cache alone is
    insufficient for arbitrarily delayed duplicate observers.

72. [Evidence first, P2] Add a measured long-history strategy.
    Target: AgentResponseConsole.tsx.
    Work: choose pagination or virtualization only when the profile shows DOM
    cost, while preserving search, keyboard navigation, and scroll anchoring.
    Proof: 5,000-row scroll and search contract.

73. [Evidence first, P2] Keep the composer height stable during stream state
    changes.
    Target: AgentResponseConsole.tsx and chat CSS.
    Work: reserve status/error region height and prevent activity updates from
    reflowing the text input.
    Proof: layout-shift screenshot/dimension test.

74. [Evidence first, P2] Preserve deliberate history scroll during streaming.
    Target: chat scrolling state.
    Work: follow only when already near the bottom, show a count-aware jump
    control otherwise, and respect reduced motion.
    Proof: mouse wheel, scrollbar drag, keyboard, and mobile test.

75. [Already present; verify, P2] Verify the accessible copy-success signal.
    Target: CopyResponseButton.tsx.
    Current source already announces success/failure in a status region.
    Work: verify keyboard use, failure, repeated attempts, and no layout shift.
    Proof: keyboard and live-region test.

76. [Evidence first, P2] Limit Markdown layout cost for pathological links
    and code blocks.
    Target: ResponseMarkdown.tsx and markdown URL helper.
    Work: bound display length, preserve full accessible href/title, and keep
    code horizontally scrollable.
    Proof: 10,000-character URL/code fixtures at mobile width.

77. [Evidence first, P2] Respect forced colors on every custom switch.
    Target: settings and control styles.
    Work: use system Canvas and CanvasText colors for visible indicators, not
    merely hidden native inputs.
    Proof: forced-colors plus keyboard focus screenshots.

78. [Partially implemented, P2] Keep motion policy centralized.
    Target: uiSettings.ts, CSS, and Framer Motion callers.
    Work: one source combines app preference and OS preference; avoid
    different transition behavior in independent panels.
    Progress: T-031 makes the activity heading respond to both preferences
    during an active turn; T-039 removes its synchronous effect-state update.
    App-wide centralization is still outstanding.
    Proof: normal/reduced-motion matrix at five viewports.

79. [Evidence first, P2] Reduce timer-driven status repainting.
    Target: AgentResponseActivityTimeline.tsx and monitor panels.
    Work: update elapsed labels on a shared low-frequency ticker and stop
    when hidden, rather than one interval per row.
    Proof: 100-row timer-count test.

80. [Evidence first, P2] Give empty monitor panels a useful next step.
    Target: Monitor and Settings panels.
    Work: explain the condition in one sentence and point to the existing
    relevant action without auto-starting a Gateway.
    Proof: keyboard/navigation smoke at desktop and mobile.

81. [Evidence first, P2] Keep focused controls visible after pane changes.
    Target: settings navigation and Agent Chat controls.
    Work: restore or move focus intentionally after a disclosure/tab changes,
    never leave focus on a removed node.
    Proof: keyboard-only route changes.

82. [Evidence first, P2] Harden compact layout against unbounded agent names.
    Target: ActivePartyStrip.tsx, agent cards, and titles.
    Work: apply safe wrap/ellipsis with an accessible full label rather than
    clipping controls or widening the rail.
    Progress: T-035 prevents name-prefix collisions from truncating activity
    text; layout handling for long names remains unverified.
    Proof: long Unicode name at five viewports.

83. [Evidence first, P2] Preserve selected state contrast without constant
    glow.
    Target: navigation/theme styles.
    Work: prefer border/surface/text contrast tokens that remain visible in
    normal and high-contrast mode.
    Proof: contrast-token and forced-colors smoke.

84. [Evidence first, P2] Stabilize tool-detail expand/collapse heights.
    Target: activity timeline and tool detail components.
    Work: defer costly formatted rendering until expanded and reserve a
    compact summary height.
    Proof: 100 tool calls with repeated toggle profiling.

85. [Evidence first, P2] Keep image attachment previews off the main thread.
    Target: attachmentImage.ts and imageCompression worker.
    Work: decode/resize off-thread when supported, cancel preview on removal,
    and use a small fallback.
    Proof: large-image cancel and UI responsiveness fixture.

## F. Voice, attachments, and local resource lifecycle

86. [Evidence first, P1] Audit microphone permission races across components.
    Target: audioCapture.ts and Agent Chat voice path.
    Work: one pending permission must be cancelled if Voice is disabled,
    target changes, track ends, or component unmounts.
    Proof: four-way cancellation matrix.

87. [Evidence first, P1] Bound local speech worker preparation per model.
    Target: localSpeechClient.ts.
    Work: single-flight identical model warmup, abort no-longer-needed work,
    and release idle workers after a measured grace interval.
    Proof: concurrent warmup and disable-while-loading test.

88. [Evidence first, P1] Fail silent or oversized audio before provider
    upload.
    Target: speech transcription service and audio preparation.
    Work: validate WAV duration, sample limits, silence threshold, and
    language/vocabulary hints locally.
    Proof: malformed, silent, and exact-boundary fixtures.

89. [Evidence first, P1] Separate device loss from transcription failure.
    Target: microphone settings and voice status.
    Work: tell users when the selected input disappeared and offer a safe
    fallback, rather than reporting a generic model error.
    Proof: synthetic MediaStreamTrack ended event.

90. [Evidence first, P1] Enforce attachment total budget before upload work.
    Target: command console and Cursor Agent attachment paths.
    Work: sum safe metadata, reject over-budget selection, then recheck bytes
    during read to defeat misleading metadata.
    Proof: concurrent and truncated-file fixtures.

## G. Settings, channels, desktop supervision, and updates

91. [Evidence first, P1] Serialize rapid settings applies by revision.
    Target: SettingsPanel.tsx, preferences backup, and server patch routes.
    Work: the newest explicit choice wins; late earlier responses cannot
    repaint the UI or overwrite persisted state.
    Proof: delayed request A then immediate request B fixture.

92. [Evidence first, P1] Show restart-required versus hot-reloadable change
    before saving.
    Target: Telegram/plugin settings status projection.
    Work: rely on pinned OpenClaw reload-plan responses, not guesses; retain
    a clear persisted-but-pending state.
    Proof: mocked hot, restart, and failed reload outcomes.

93. [Evidence first, P1] Keep Telegram access policy changes atomic.
    Target: telegram settings patch service.
    Work: change policy and allow-list in one validated patch so moving from
    open to restricted cannot leave a wildcard authorization behind.
    Proof: OpenClaw authorization helper regression.

94. [Partially implemented, P1] Bound renderer/server restart recovery loops.
    Target: electron/main.cjs and control plane supervision.
    Work: one owner, capped exponential delay, generation fencing, and a
    visible recovery receipt; never spawn a competing Gateway.
    Proof: repeated crash simulation with a maximum child count.
    Progress: the desktop API child supervisor previously used linear retry
    delays (1s, 2s, 3s, 4s, ...), reaching its 10s cap only on the tenth
    failure. It now uses capped exponential delays (1s, 2s, 4s, 8s, 10s),
    with a regression that records the actual scheduled timeout for seven
    consecutive attempts. The regression failed against the old linear
    sequence. API child stdout/stderr forwarding is now fenced by spawn
    generation so buffered output from a retired child cannot contaminate the
    replacement child's startup diagnostics; a regression first reproduced
    that late-stream race. The desktop tray now shows when Control Center API
    recovery is scheduled or in flight, and is refreshed across those state
    transitions. A full repeated-crash/maximum-child simulation remains open.

95. [Evidence first, P1] Retain window placement safely across display
    changes.
    Target: electron/window-placement.cjs.
    Work: clamp corrupt or unplugged-monitor bounds to a visible work area
    while retaining maximized state only when meaningful.
    Proof: portrait, small display, and missing monitor fixtures.

96. [Evidence first, P1] Ensure updater checks never block app interaction.
    Target: electron/app-updater.cjs.
    Work: make update fetch timeout/cancellation independent of startup,
    validate payload size/signature, and defer optional retry while hidden.
    Proof: hung/oversized/malformed update response tests.

97. [Evidence first, P1] Reveal explicit ownership before any destructive
    runtime action.
    Target: runtime action service and UI.
    Work: show supervised, foreign, or unknown process ownership and disable
    unsafe kill/restart controls until positively identified.
    Proof: process identity fixtures.

98. [Implemented, P1] Prevent scheduled maintenance from fighting active
    turns.
    Target: gateway maintenance scheduler and lifecycle service.
    Work: defer maintenance while active/queued work exceeds a threshold,
    retry within a bounded window, and record the reason.
    Progress: Gateway Chat and OpenClaw runs drive the maintenance readiness
    check. The scheduler checks whether cleanup is due before querying work,
    records a deferral reason when active or queued turns delay it, retries for
    up to 30 minutes, then skips that cycle and checks again on a bounded daily
    cadence. Its deterministic fixture holds cleanup through separate active
    and queued work, verifies the bounded skip and reason, then proves cleanup
    resumes when the queue drains without polling readiness while not due.
    Proof: active and queued turns defer cleanup, the reason is recorded through
    a bounded retry window, cleanup resumes after idle, and readiness is not
    polled before the next maintenance cadence.

## H. Verification, observability, and release guardrails

99. [Evidence first, P1] Add a compact end-to-end turn reliability matrix.
    Target: smoke-agent-turn-stream.ts and Gateway contract smoke.
    Work: cover normal final, partial error, user cancel, disconnect,
    duplicate final, config edit, and restart recovery without real billing.
    Proof: one deterministic local report with per-case evidence.

100. [Evidence first, P1] Publish a performance and stability scorecard
     against a frozen baseline.
     Target: docs plus smoke evidence output.
     Work: track cold start, ready time, RSS, worker count, p50/p95 local
     control calls, first output, terminal result, queue depth, failed
     recovery, and UI overflow; compare only like-for-like environments.
     Proof: generated JSON/Markdown with explicit "not measured" fields
     instead of invented gains.

## Current implementation ledger

- T-040 verifies T-037 against every byte split of a final SSE frame containing
  CRLF and a non-ASCII character. Every split delivered the exact final once,
  ignored trailing output and released the reader. Focused test and lint
  passed; the full unit suite passed 1,088 with one platform-dependent skip.
- T-039 removes the activity heading's synchronous state updates inside its
  animation effect. Reduced-motion and completed headings already render from
  their current inputs; normal motion schedules and cancels its reset before
  the typing timer. The final implementation passed isolated Electron tests
  for desktop/mobile status announcements, live app/OS motion changes, label
  boundaries, completion, and initial reduced motion, plus app typecheck,
  changed-file lint, and isolated Vite build. The full unit suite passed 1,087
  with one platform skip. Repository-wide lint now has two pre-existing escape
  errors in the protected Gateway lifecycle file; the timeline error is gone.
- T-038 adds `scripts/measure-clawtalk-snapshots.ts`, a repeatable, local-only
  measurement of per-delta JSON volume. In its synthetic long-ASCII and
  long-Unicode scenarios, absolute snapshots serialize 86.71 times as many
  JSON bytes as the same raw events for one observing client. The script
  checks that the recovery snapshot retains the expected answer and excludes SSE framing, compression,
  headers, and real-user timing. It and its changed-file lint passed. Snapshots
  make replay and simultaneous observers idempotent, so replacing them with
  raw deltas without a recovery protocol could lose or duplicate text. No
  runtime change was made from this synthetic result alone.
- T-037 completes Agent Chat as soon as the server's final SSE event arrives,
  rather than waiting for a stalled connection to close. The route emits its
  final as the last route event; the client continues past an error event to
  receive its final, ignores later frames, and releases the reader without
  awaiting a stuck cancellation. In the pre-fix isolated Electron fixture,
  the chat stayed streaming after showing partial and late text. With the fix,
  desktop and mobile show the confirmed final answer and stop the run even
  when the synthetic HTTP stream stays open. This does not alter Gateway
  startup or claim a live-provider timing result.
- T-037 verification: 10 focused stream/text/store tests passed; full unit
  suite 1,087 passed, zero failed, one platform-dependent skip; changed-file
  lint, app typecheck, renderer-store boundary, and isolated Vite build passed.
  The existing Vite large-chunk warning remains; no live desktop reload,
  provider request or supervised Gateway restart was performed.
- T-036 fixes ClawTalk messages without a response ID, which use raw live
  frames even though server-side recovery snapshots exist. The client now
  keeps streamed partial output with the failure reason, avoids duplicating
  the reason when the matching final follows an error, and rejects a late
  failure after a confirmed success. A later successful final can still replace
  a failure. Real-store regressions first reproduced all three data-loss cases;
  an isolated Electron desktop fixture also showed only the error before the
  change. Afterward the failure and partial answer both appeared once on
  desktop and mobile. No real provider or supervised Gateway was contacted.
- T-036 verification: 16 focused store/snapshot/text tests passed; the full
  unit suite passed 1,085 with one platform-dependent skip; changed-file lint,
  app typecheck, renderer-store boundary smoke and isolated Vite build passed.
  Vite retains the existing large-chunk warning. The running desktop was not
  reloaded, so the live app does not yet include these source changes.
- T-035 corrects activity labels when an agent name is the beginning of a
  different word or a hyphenated adjective. For example, an agent named Ann
  previously turned "Announcing" into "ouncing". Name prefixes are removed
  only at a separator, and a name-only status falls back to "is working".
  Unit tests cover punctuation, case, Unicode, and short names; an isolated
  Electron fixture reproduced a truncated label and empty status before the
  change and passed on desktop/mobile afterward. The normal activity and motion
  fixture also passed. Full unit suite: 1,081 passed and one platform skip;
  helper/test lint, app typecheck, and isolated Vite build passed. The timeline
  synchronous-effect lint error still present at that checkpoint was later
  resolved by T-039; the live desktop was not restarted.
- The 04:42 continuation stopped producing recorded edits after 04:51 and
  resumed at 07:12. There is no evidence of engineering work in that gap; its
  cause is unknown. The scheduled sprint was not extended.
- T-034 fixes two upstream SSE boundary inconsistencies. A completed frame
  previously bypassed the per-frame bound with oversized comment/event
  metadata, while a valid data payload could be rejected solely because its
  header and data were split across reads. The reader now bounds metadata
  separately, enforces the data limit on partial and completed frames, and
  honors a terminal frame before later junk. Pre-fix tests reproduced both
  behaviors. Tests cover exact limits, one-million-character data, every
  byte split of UTF-8/CRLF, unfinished field names, early abort, and reader
  cleanup. The existing whole-stream cap remains; this is not an unbounded
  memory vulnerability or a measured latency improvement.
- T-034 verification: full unit suite 1,080 passed, 0 failed, 1 platform-
  dependent skip; provider stream fixtures, targeted lint, server typecheck,
  isolated server bundle, server-architecture smoke, and isolated Agent Turn
  SSE smoke passed. The Control Center size warning remains; no real provider
  or supervised Gateway restart was involved.
- T-033 fixes the separate direct Anthropic text adapter used by Auto Forge.
  The old code waited for a connection to close after `message_stop`, ignored
  stream error events, and treated incomplete output as success. It now
  requires a documented terminal event and stop reason, preserves previously
  emitted text on failure, reports output limits and errors without exposing
  provider details, and leaves visible refusals as responses. It does not
  alter Anthropic agent turns routed through OpenClaw's native runtime.
  Documentation: https://platform.claude.com/docs/en/build-with-claude/streaming
  and https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons.
- Combined T-032/T-033 verification: full unit suite 1,072 passed, 0 failed,
  1 platform-dependent skip; focused stream and provider-dispatch tests,
  changed-file lint, server typecheck, isolated server bundle, server-architecture
  smoke, and isolated Agent Turn SSE smoke passed. The existing Control Center
  composition-size warning remains. These are synthetic streams; no live
  provider, running desktop reload, or supervised Gateway restart was tested.
- T-032 replaces duplicated direct Gemini/Vertex stream parsing with a shared
  completion check. Before the fix, fixtures showed that premature EOF,
  provider errors, output limits, safety stops, and continuation could be
  reported as success; thought-marked text could also enter the visible reply.
  The adapter now accepts a normal STOP with visible text, preserves emitted
  partial output on failure, keeps thought parts out of visible output, and
  surfaces sanitized errors. It does not automatically spend on a continuation
  request. Both direct provider dispatch variants were exercised with mocked
  streams; interrupted turns did not save a successful conversation or retry.
  Google references: https://aistudio.google.com/api-reference/generate-content
  and https://cloud.google.com/vertex-ai/generative-ai/docs/model-reference/inference.
- T-032 verification: full unit suite 1,062 passed, 0 failed, 1 skipped;
  targeted provider/stream tests, changed-file lint, server typecheck, isolated
  server bundle, server-architecture smoke, and isolated Agent Turn SSE smoke
  passed. The existing composition-size warning remains. Live Google/Vertex
  accounts, the running desktop, and the supervised Gateway were not exercised.
- T-030 fixes the streaming activity live region: it now exposes the complete
  current status, while the visible heading retains its typing animation.
  The pre-fix isolated Electron test observed 30 live-region mutations across
  two statuses; desktop and mobile now show one mutation for the new status
  while the visible text continues animating. This verifies DOM behavior,
  not the output of a particular screen reader.
- T-031 makes the active activity heading honor the app's reduced-motion
  setting and OS preference, including changes during a stream. It cancels the
  typing timer while reduced motion is active, resumes normal typing when the
  preference returns, and subscribes to changes only for active streams.
  An isolated Electron fixture first reproduced both app and OS failures;
  desktop/mobile passed changes in both directions, new statuses, and clean
  stream completion. Initial app-reduced and OS-reduced cases also passed on
  desktop. This does not yet centralize motion policy across the whole app.
- T-030/T-031 verification: isolated Vite build and app typecheck passed;
  full unit suite passed 1,052 with zero failures and one platform-dependent
  skip; the previous approval-race desktop regression passed again. The
  timeline effect lint error remained at that checkpoint; T-039 later resolved
  it. Tests used local mock streams, not a real Gateway, screen reader, or the
  currently running desktop. Source changes have not been deployed there.
- T-024 is complete in source and focused verification: Gateway health,
  readiness, and same-size stability diagnostics are single-flight only while
  in flight; stability requests are normalized to 1 through 64 events.
  Focused diagnostics tests, server typecheck, lint, and the diagnostics smoke
  passed.
- T-025 is complete in source and focused verification: bounded HTTP response
  readers now receive the same abort signal as their request and cancel a
  stalled body after a deadline. The stalled-body regression passed.
- T-026 fixes oversized-response cleanup when a stream's cancellation promise
  never settles. Both declared and streamed oversized bodies now fail with the
  correct response_too_large error without holding a reader lock. Regression
  coverage includes timeout, caller abort, read failure, and consumer JSON parse
  failure; the two oversized-cancellation tests reproduced the old failure first.
- T-027 propagates approval-poll cancellation through the route and Gateway
  client acquisition. An abandoned poll stops sequential read work, while an
  already-dispatched stale-approval denial is allowed to finish. Disconnect
  tests cover both read stages and the in-flight denial boundary.
- T-028 reduces an idle two-second approval poll from two Gateway RPCs to one
  by skipping policy reads only when the pending list is empty. The pre-fix
  regression returned 503 because the needless second RPC was attempted;
  the new regression succeeds and existing populated-list tests still pass.
- T-029 prevents a stale approval poll from reinstating a request after a
  successful decision. An isolated real Electron fixture reproduced the bug
  before the fix; desktop and mobile now retain the next pending approval when
  the delayed old snapshot arrives. A failed decision still displays its
  request and permits a successful retry. Ordinary single-approval UI passed.
- Combined T-028/T-029 verification: unit suite 1,052 passed, 0 failed,
  1 platform-dependent skip; changed-file lint, app and server typechecks,
  isolated Vite client build, and server-architecture smoke passed. The
  Electron fixture uses mocked local responses and the running desktop was
  not reloaded; no live Gateway restart or live approval is claimed.
- Combined T-026/T-027 verification: full unit suite 1,051 passed, 0 failed,
  1 platform-dependent skip; changed-file lint and server typecheck passed;
  Gateway diagnostics, provider-setup, and server-architecture smokes passed.
  Tests use synthetic requests and local Express fixtures; the running Gateway
  and live provider flows were not restarted or exercised.
- Combined verification after both changes: 13 focused tests passed; the full
  unit suite passed 1,043 tests with one platform-dependent skip; app, server,
  and Electron typechecks passed; targeted lint and the Gateway diagnostics
  smoke passed. Repository-wide lint is not green because of three
  pre-existing findings in dirty files (gatewayLifecycleService.ts and
  AgentResponseActivityTimeline.tsx). Neither file had been modified by this
  sprint at that earlier checkpoint; T-030/T-031 later edited the timeline
  without changing its existing lint error.
- These fixes do not restart the running Gateway, alter OpenClaw plugins, add
  a startup phase, or claim an unmeasured reduction in the 363-second cold
  start.

- T-041 closes candidate 13: after a forced restart, late stdout/stderr/error
  events from the previous child could append false `ready`/`failed` phases to
  the replacement child's startup timeline and update migration state. A
  pre-fix test reproduced this with PID 4243 emitting after PID 4244 had
  started. The callbacks now ignore events unless their child is still the
  current Gateway process. Focused lifecycle tests passed 35/35, server
  typecheck, changed-file lint, Gateway lifecycle smoke, and server build
  passed. No live Gateway restart or provider-backed agent turn was run.

## Thirty-minute continuation cadence

At each continuation, read the current coordination file and this board, pick
the smallest unclaimed item with concrete evidence, preserve unrelated work,
run focused regression checks, record the exact result here and in the
coordination record, and then choose the next item. A failed test or missing
evidence is a valid outcome: record it and move to an independent item rather
than broadening a risky change.

## T-041 Current pulse (2026-11-30 02:52 EST)

- PR #176 candidate 15 remains on the shared branch. Prepared config snapshot
  reuse keeps the existing 750 ms/revision guard and refreshes after Codex
  setup repairs; turn telemetry stays bounded and redacted.
- New finding: `beginAgentTurnExecution` had no production caller, leaving the
  active-turn config-write protection and maintenance idle predicate inactive
  for Gateway Chat. Gateway Chat now begins the guard after client admission
  and releases it at terminal settlement.
- Ordinary config writes during active or overlapping turns are queued and
  serialized after the final turn, avoiding silent drops. Explicitly allowed
  writes retain their prior immediate path.
- Verification: full unit suite 1,168 passed, 0 failed, 1 platform-dependent
  skip; server typecheck, changed-file lint, config-save and Gateway Chat
  smokes, server build, server-architecture smoke, Gateway lifecycle smoke,
  and agent-turn control-plane smoke passed. No live Gateway restart or
  provider-backed turn was run.
- PR #176 includes follow-up commit `5c566037`; hosted checks are running. The
  copied-state config-revision fixture and queued-work maintenance
  simulation remain open; do not merge until current-head hosted checks pass.

## T-041 Current pulse (2026-11-30 03:28 EST)

- PR #176 merged to main as `8ca344d3`; current-head hosted PR checks and all
  post-merge main checks are green. The read-only local Gateway health probe
  returned HTTP 200 from `/healthz` on port 18789 (PID 36940).
- Candidate 41 is now covered by a copied-state Gateway Chat fixture: one
  successful completion and one `chat.send`; the config edit waits until the
  turn finishes; a newer `maxConcurrent` revision survives alongside the
  deferred UI edit. The unit suite passed 1,168 tests, with one platform skip;
  server typecheck, changed-file lint, and config-save/Gateway Chat/agent-turn
  control-plane smokes passed.
- No live Gateway restart or provider-backed turn was performed. Candidate 98's
  queued-work maintenance simulation remains open for a later pulse.
- Work is on fresh branch `codex/gateway-config-edit-turn-20261130`, based on
  merged `origin/main` at `8ca344d3`; no other non-Dependabot PR or concurrent
  Gateway branch change was found.

## T-041 Current pulse (2026-11-30 04:02 EST)

- PR #177 merged to `main` as `fd729b88` after every current-head PR check
  passed. Post-merge cross-platform validation and Control Plane CI passed;
  the hosted run had only the existing Node.js 20 deprecation annotation.
- Candidate 98 now checks the maintenance cadence before querying Gateway
  readiness, so a completed cycle does not poll active work every minute while
  cleanup is not due. Active or queued Gateway work records a deferral reason;
  retries stop after 30 minutes and the cycle is rechecked on the next bounded
  daily timer. When idle, cleanup resumes and its SQLite busy-timeout restore
  failure is contained so the maintenance timer remains scheduled.
- Verification passed: full unit suite 1,168 passed, 0 failed, 1
  platform-dependent skip; runtime-ledger maintenance tests 10/10; server
  typecheck, changed-file ESLint, Gateway log smoke, server build, and server
  architecture smoke. No live Gateway restart or provider-backed turn was run.
- Candidate 98 work is on fresh branch
  `codex/gateway-maintenance-idle-20261130`, based on `origin/main` at
  `fd729b88`.

## T-041 Current pulse (2026-11-30 04:32 EST)

- PR #178 merged to `main` as `7a9e535d`; post-merge Cross-Platform Quality,
  Control Plane CI, and both architecture workflows passed.
- Candidate 43 reproduced a settlement bug: after a Gateway final event,
  caller cancellation during transcript expansion changed the already-settled
  run to `aborted`. Gateway transcript recovery now uses bounded requests
  independent of the caller signal; Runtime Monitor keeps the terminal status
  and output preview, and a warning log records that delivery was interrupted.
  Cancellation before a Gateway terminal event still aborts the run.
- Verification passed: Gateway Chat tests 44/44; full unit suite 1,170 passed,
  0 failed, 1 platform-dependent skip; server typecheck; changed-file ESLint.
  No live Gateway restart or provider-backed turn was performed.
- Work is on `codex/gateway-requester-settlement-20261130`, based on merged
  `origin/main` at `7a9e535d`; PR and hosted checks are next.

## T-041 Current pulse (2026-11-30 05:50 EST)

- PR #180 merged to `main` as `fdaeb06b`; post-merge Cross-Platform Quality and
  Control Plane CI both passed.
- Candidate 21 exposed a mislabeled and hidden wait: the agent-turn layer
  called the full Gateway prewarm and attachment conversion `dispatch`, while
  the next progress event appeared only after both finished. Gateway turns now
  report preparation, restart admission, connection, dispatch, and startup-
  admission wait stages. Connection progress includes separately bounded
  prewarm and attachment durations. All stage times share the turn's
  monotonic elapsed clock and omit message and attachment data.
- Verification passed: focused Gateway/agent-turn tests 72/72; full unit suite
  1,172 passed, 0 failed, 1 platform skip; app/server/Electron typecheck;
  changed-file ESLint; standalone build (server bundle 4.1 MB); Gateway Chat,
  Gateway lifecycle, agent-turn control-plane, and OpenClaw integration-matrix
  smokes (154/154 tests, 20 adapter contracts). Live Gateway and Control Plane
  health probes both returned HTTP 200. No live restart or provider-backed turn
  was performed; this change adds attribution and does not claim a startup-speed
  reduction.
- Work is on `codex/gateway-turn-stage-timings-20261130`, based on merged
  `origin/main` at `fdaeb06b`; PR and hosted checks are next.

## T-041 Current pulse (2026-11-30 06:00 EST)

- Candidate 21 is pushed as commit `fc3b681c` in PR #181. The PR's Windows,
  macOS, Linux, architecture, and Control Plane checks are running; the
  architecture and report checks are green.
- Candidate 22's cancellation path was already guarded: lifecycle admission
  receives the request signal before prewarm or attachment conversion, and
  upload scanning checks cancellation. A queued-restart regression fixture
  now holds admission, cancels the turn, and proves zero attachment scans,
  Gateway starts, and chat requests.
- Verification after that fixture: 73 focused Gateway/agent-turn tests;
  full unit suite 1,173 passed, 0 failed, 1 platform skip; all typechecks and
  changed-file ESLint passed. Earlier in this pulse, Gateway Chat, lifecycle,
  agent-turn control-plane, and OpenClaw integration-matrix smokes passed.
  Local Gateway and Control Plane health both returned HTTP 200. No live
  restart or provider-backed turn was performed.
- The follow-up regression is prepared locally for PR #181; the original
  hosted checks do not yet include it.

## T-041 Current pulse (2026-11-30 06:40 EST)

- PR #181 merged to `main` as `c9c612d9`; both current-head Control Plane runs,
  Cross-Platform Quality, architecture, and report checks passed after merge.
- Candidate 4 now captures OpenClaw's existing startup phase records from the
  managed child's stdout/stderr. It keeps bounded, allowlisted metrics and
  publishes the three longest phase timings to the Gateway log/runtime ledger
  on health/readiness, timeout, or exit. Raw Gateway output is not copied to
  the summary, and no Gateway RPC or blocking startup maintenance was added.
- Verification: focused Gateway lifecycle/parser tests 39/39; full unit suite
  1,176 passed, 0 failed, 1 platform-dependent skip; app/server/Electron
  typecheck; changed-file ESLint; server bundle 4.1 MB; Gateway lifecycle smoke.
  Read-only Gateway and Control Plane health probes both returned HTTP 200.
  No live Gateway restart or provider-backed agent turn was run. This improves
  startup attribution and does not claim a measured startup-speed reduction.
- Candidate 4 follow-up is local on `codex/gateway-reliability-pulse-20261130`,
  based on merged `origin/main` at `c9c612d9`; focused PR and hosted checks are
  next.

## T-041 Current pulse (2026-11-30 09:05 EST)

- PR #187 merged to `main` as `e95690ca`. The parent run now recovers its
  terminal message from saved Gateway history after reconnect; subagent-only
  completions do not settle the parent. Both Control Plane runs, Windows
  packaged checks, macOS and Ubuntu validation, architecture, and report checks
  passed.
- Candidate 5 now exposes the latest current-start startup phase summary in
  Runtime Status. Runtime Monitor shows a short ranked diagnosis and an
  expandable panel of allowlisted timings/resource metrics. Raw Gateway output
  is excluded, and prior-start summaries are ignored.
- Verification: full unit suite 1,191 passed, 0 failed, 1 platform skip; app,
  server, and Electron typechecks; changed-file ESLint; runtime-status,
  interactive-controls, and production-shell UI smokes; production client build.
  Read-only Gateway `/healthz` and `/readyz` returned HTTP 200. No live restart
  or provider-backed turn was performed.
- Candidate 5 merged in PR #188 as `98218e9e` after all current-head hosted
  Control Plane, cross-platform, architecture, and report checks passed.

## T-042 Current pulse (2026-11-30 09:40 EST)

- A read-only scan of the newest 10,000 Gateway ledger events found a
  concentrated invalid-config recovery loop in the 07:00–08:00 EST hour:
  19 Gateway exits with code 78 and invalid-config output, followed by 18
  automatic restart schedules. The lifecycle code logged that startup repair
  would retry, but left auto-restart enabled; the health monitor could schedule
  another start while the child was gone. This is historical evidence. The
  current Gateway `/healthz` and `/readyz` both return HTTP 200, with readiness
  true, no failing checks, and a non-degraded event loop.
- The lifecycle now pauses auto-retry on invalid-config exit, runs the existing
  config validation/repair path, and schedules one retry only when validation
  succeeds. A repeated invalid-config exit pauses automatic retries until an
  explicit start or restart. A sequence guard ignores stale repair results.
- Verification: Gateway lifecycle suite 38/38; full unit suite 1,193 passed,
  0 failed, 1 platform-dependent skip; server typecheck; changed-file ESLint;
  Gateway lifecycle smoke. No live restart or provider-backed turn was run.
- The fix is committed as e7f3d7b4 on codex/gateway-invalid-config-retry-20261130, based on merged main at 98218e9e.
  PR #189 merged to main as ebadd481 after both Control Plane runs, Ubuntu/macOS validation, architecture, and report checks passed.
  Packaged desktop launch smoke and unsigned Windows installer validation passed; post-merge read-only /healthz and /readyz remain healthy.
  Candidate 6 remains evidence-first: no current-start phase records were available to correlate slow SQLite warnings, so no latency correlation or startup-speed claim is made.

## T-043 Current pulse (2026-11-30 10:19 EST)

- Candidate 8 reproduced an overlapping health probe: while the startup
  confirmation's third request was pending, a caller in
  waitForGatewayStartupHealthIfStarting issued a fourth request.
- Startup health waits now share only an in-flight request from the same
  lifecycle generation, startup timeline, and child process. No result is
  cached, and health-monitor probes remain independent. The regression test
  observed three calls after the change and still verifies startup success.
- Verification: Gateway lifecycle tests 39/39; full unit suite 1,194 passed,
  0 failed, 1 platform-dependent skip; server typecheck; changed-file ESLint;
  Gateway lifecycle and OpenClaw smokes. No live Gateway restart or
  provider-backed turn was run.
- PR #190's first hosted Control Plane run caught a stale source-contract
  assertion for the former health helper name. The assertion now checks the
  scoped startup helper; full local OpenClaw smoke passed after ignored runtime
  bundles were prepared. Hosted checks are rerunning on the updated head.
- Active leases through 11:00 EST: server/services/gateway/gatewayLifecycleService.ts,
  tests/gatewayLifecycleService.test.ts, scripts/smoke-openclaw-contracts.mjs,
  docs/automnia-100-upgrade-sprint.md, and team_communication.md.

## T-045 Deferred startup maintenance (2026-11-30 11:51 EST)

- Reproduced the deferred-maintenance race with the lifecycle test harness:
  after the managed Gateway child spawned, maintenance began at 1.5 seconds
  while the startup health probe remained unresolved. The pre-fix regression
  observed a repair before health confirmation.
- The deferred path now waits on the same startup health promise used by
  readiness. It proceeds only after a healthy result and only while the same
  lifecycle generation and child remain current. This preserves fast startup,
  adds no health request, and does not block readiness on the repairs.
- Regression coverage holds the health probe pending beyond the old timer,
  verifies zero early repairs, resolves health, and verifies one repair with
  only the original two health requests.
- Verification: lifecycle tests 41/41; full unit suite 1,196 passed, one
  platform skip; app/server/Electron typechecks; changed-file ESLint; Gateway
  lifecycle and agent-turn control-plane smokes; OpenClaw matrix 162/162
  across 20 contracts; diff check. Read-only live health/readiness were HTTP
  200 and Control Center showed zero active runs/observers. No restart or
  provider-backed turn was run.
- Current source work is on codex/gateway-deferred-maintenance-health-20261130,
  based on bf9f6e88. PR and hosted validation are pending.

## T-047 Empty-turn upload scan (2026-11-30 14:47 EST)

- Candidate 22 reproduced: a Gateway turn with no attachments ran upload
  expiry cleanup and scanned as many as 10,000 manifests. Empty and undefined
  attachment lists now return before cleanup; over-limit lists reject before
  scanning. Upload-time, explicit cleanup, and attachment-bearing validation
  retain expiry behavior.
- Focused command-console upload, Gateway Chat, and turn-preparation tests
  passed 72/72; server typecheck, changed-file ESLint, agent-turn and
  command-console-file smokes, and diff check passed. No live restart or
  provider-backed turn was run.
- PR #194 merged to `main` as `80f9ba45` after all current-head checks passed;
  the four post-merge workflows are running.

## T-048 Plugin-toggle restart deduplication (2026-11-30 15:20 EST)

- Reproduced a duplicate restart path: `config.patch` can return
  `restartPending: true` after OpenClaw has already scheduled a Gateway
  restart, but Automnia ignored that receipt and could also issue a managed
  restart for the same plugin toggle. Codex toggles always meet the managed
  restart policy, making this an unnecessary second lifecycle request.
- Plugin restart disposition now recognizes OpenClaw's pending restart and
  reports it as scheduled instead of issuing a second restart. If no restart
  is pending, existing Codex/manual-restart policy is preserved.
- Local verification: plugin restart policy, plugin routes, and plugin
  inventory tests 33/33; server typecheck; changed-file ESLint; plugin
  control-plane, Gateway lifecycle, and agent-turn smokes; diff check. No live
  Gateway restart or provider-backed turn was performed.
- Candidate 92 remains an investigation: pinned OpenClaw documents
  `config.patch` as the authoritative reload planner and exposes path-level
  `reloadKind`, but no preflight plan RPC was found in the pinned Gateway
  contract. No behavior was guessed or changed for a pre-save prediction.
- Work is on `codex/gateway-plugin-restart-dedupe-20261130`, based on
  `80f9ba45`. PR #195 (`e4c139f3`) is open; merge only after required
  current-head hosted checks pass.

## T-051 API child startup diagnostic generation fencing (2026-11-30 17:01 EST)

- Reproduced a child-output race in the desktop Control Center supervisor:
  buffered stderr from an exited API child could arrive after a replacement
  child spawned and contaminate the new child's startup diagnostic tail. The
  regression failed before the fix and recorded the stale stream as current.
- Each API spawn attempt now advances a diagnostic generation. Child stdout
  and stderr listeners forward output only while their generation is current,
  including the log stream as well as the bounded startup tail. Existing
  child exit/error ownership checks are unchanged.
- Verification: desktop shutdown/supervision tests 10 passed, 0 failed, 1
  Windows-only skip; Electron typecheck passed; changed-file ESLint passed;
  isolated Electron E2E smoke passed; `git diff --check` passed. The package
  typecheck script could not resolve TypeScript from this linked worktree's
  absent local `node_modules`, so the same project check was run successfully
  through the shared workspace dependency path. No live Gateway restart or
  provider-backed agent turn was run.
- PR #197 merged to `main` as `90c2d775` after the current-head PR-event
  Control Plane, Ubuntu, and macOS checks passed and GitHub reported the
  branch mergeable. A duplicate push-event Ubuntu dependency-install job
  failed while its same-head PR-event run passed; post-merge workflows were
  running at the next pulse check.

## T-052 Tray feedback during Control Center API recovery (2026-11-30 17:37 EST)

- Reproduced two missing recovery signals: scheduling a desktop API retry did
  not refresh the tray menu, and the menu had no indication while the API
  restart timer or restart attempt was active. Both new regressions failed
  before the implementation.
- The tray menu now shows a disabled status item for the scheduled retry delay
  or active API restart. The supervisor refreshes the menu when it schedules a
  retry, starts a retry, clears an interrupted retry, and completes or
  reschedules recovery. Gateway restart and shutdown actions remain unchanged.
- Verification: desktop shutdown/supervision tests 11 passed, 0 failed, 1
  Windows-only skip; Electron typecheck, changed-file ESLint,
  `smoke:electron-e2e`, and `git diff --check` passed. No live Gateway restart
  or provider-backed agent turn was performed.
- PR #198 merged T-052 to `main` as `b90f5b38`; its current-head PR checks and
  post-merge Cross-Platform Quality and Control Plane CI passed. No live
  Gateway restart or provider-backed agent turn was run.

## T-053 Preserve API restart backoff across short-lived ready children (2026-11-30 18:04 EST)

- Source audit found that `scheduleControlServerRestart` reset
  `serverRestartAttempts` as soon as `/api/ready` succeeded. A child that
  repeatedly passed readiness and exited shortly afterward therefore retried
  at the 1-second base delay forever instead of using the existing capped
  exponential backoff. The new simulation first reproduced this behavior.
- Restart recovery now retains its attempt count until the replacement child
  has remained alive for 30 seconds. A current-child exit or managed stop
  cancels that stability timer; only a still-current, non-exited child clears
  accumulated backoff. The initial cold-start success path remains unchanged.
- Verification: desktop shutdown/supervision tests 12 passed, 0 failed, 1
  Windows-only skip; full coverage suite 1,206 passed, 0 failed, 1 skipped;
  Electron typecheck; changed-file ESLint; `smoke:electron-e2e` (all cases);
  and `git diff --check` passed. The E2E used disposable state and dynamically
  allocated ports.
- The first hosted PR checks exposed a cross-platform fixture omission: the
  real-worker cleanup test runs on Unix but is skipped on Windows, and its VM
  context did not include the new timer state. The fixture now supplies it;
  rerun current-head checks after this correction. No live desktop/API restart
  or provider-backed agent turn was performed.
- PR #199 merged to `main` as `e2f611c1` after all current-head hosted checks
  passed. Post-merge Control Plane CI is in progress at the T-054 pulse start.

## T-054 Keep Gateway reconnect readiness pending across failed handshakes (2026-11-30 18:40 EST)

- Reproduced a premature replacement race in Gateway Chat. After a healthy
  client disconnected, `onClose` created the pending readiness promise. A
  failed reconnect handshake then called `onConnectError`, which rejected that
  promise; `ensureClient()` treated it as a completed reconnect failure and
  immediately stopped the still-retrying client instead of honoring the
  configured readiness wait. The new regression failed before the fix because
  the wait settled within 8 ms instead of remaining pending.
- Reconnect errors now leave the current readiness promise intact. The promise
  is reset only when a ready connection first transitions to reconnecting;
  repeated failed sockets no longer reject it. Initial non-transport handshake
  errors retain their existing fail-fast behavior, and callers still replace
  a client after the bounded reconnect wait expires.
- Verification on the original `e2f611c1` base: Gateway Chat and lightweight
  client tests 59/59; full unit coverage suite 1,207 passed, 0 failed, 1
  platform-dependent skip; server typecheck, targeted ESLint, Gateway Chat
  smoke, agent-turn control-plane smoke, and `git diff --check` passed. On
  current `origin/main` at `ddd05604`, the two focused suites pass 60/60.
- No live Gateway restart or provider-backed agent turn was performed. No
  startup-time reduction is claimed; the fix avoids premature client
  replacement and preserves the existing reconnect backoff.
- Commit `1f7438ca` was cherry-picked onto fresh branch
  `codex/gateway-reconnect-ready-gate-20261202`, based on current
  `origin/main` at `ddd05604`, without rewriting the prior branch. The current
  base passed the focused Gateway Chat/WebSocket suites and full unit coverage
  (1,228 passed, 0 failed, 1 platform-dependent skip); T-055 below records
  remaining current-base validation. T-054 leases were released when T-055
  took over.

## T-055 Remove hidden status typewriter work and restore activity UI smoke (2026-12-02 00:10 EST)

- Both latest `main` CI runs (Control Plane `46807484719` and Cross-Platform
  Quality `46807484757`) failed at lint on
  `AgentResponseActivityTimeline.tsx:164`: a reduced-motion effect
  synchronously set React state. Source inspection confirmed the typed status
  only feeds the visually hidden `aria-live` region; the visible empty-stream
  state already says “Thinking”. The 30 ms character queue therefore
  generated repeated React renders and screen-reader announcements without
  animating visible content.
- Removed the hidden status typewriter, timer queue, motion subscriptions,
  and synchronous state update. The live region now receives one complete
  current status per source update. The visible Thinking indicator and actual
  activity groups are unchanged. Updated the isolated UI smoke to assert
  complete stable announcements, one mutation per status update, clear
  fallback, and app/OS reduced-motion behavior without relying on removed
  visual selectors. Its agent-name fixture now reads the selected profile
  instead of parsing the first status sentence.
- Verification on current main plus T-054: full unit coverage passed 1,228
  tests with 0 failures and 1 platform-dependent skip; client build passed;
  app, server, and Electron typechecks passed; repository-wide ESLint passed;
  activity announcement and name-boundary UI smokes passed; Gateway Chat and
  agent-turn control-plane smokes passed; `git diff --check` passed. The UI
  smoke used the built client and desktop Electron fixture. No live Gateway
  restart or provider-backed turn was run.
- PR #203 is open from `codex/gateway-reconnect-ready-gate-20261202`, based
  on `origin/main` at `ddd05604`; GitHub reports it mergeable. Control Plane,
  Ubuntu/macOS, architecture, and report checks are running. The root
  checkout's unrelated edits remain untouched. T-055 file leases were
  released at 00:34 EST after the code was pushed and the PR opened.

## T-056 Defer Plugins-only CSS to the lazy workspace (2026-12-02 00:39 EST)

- PR #203 checks exposed a stale production-shell UI contract: the global
  theme imported `166-plugin-professional-layout.css` after the asserted final
  layer, and the source smoke failed on both Linux and macOS. The Plugins
  workspace is already React.lazy-loaded, but its 14 KB feature stylesheet was
  part of the eager global theme.
- Moved the import into `PluginsPanel.tsx` and extended the smoke to require
  that lazy-module import while rejecting it from the global theme. The smoke
  failed before the fix and passed after it. `npm run build:client` passed and
  emitted the stylesheet in the `PluginsPanel` CSS chunk (12.33 KB, 1.62 KB
  gzip); app typecheck, repository lint, and diff check passed.
- PR #203 head `8b804f47` passes Linux and macOS source/build validation. The
  Windows Control Plane suite exposed a separate CRLF-sensitive smoke, fixed
  under T-057 below. Architecture/report uploads still fail because GitHub
  Actions storage quota is full. A read-only query found 842 active artifacts
  totaling about 220 GB, including multi-gigabyte public-release candidates
  retained for 90 days. No workflow was weakened and no artifact was deleted.

## T-057 Make the plugin install source smoke line-ending independent (2026-12-02 00:53 EST)

- The current PR #203 Control Plane run passed lint, all three TypeScript
  project checks, and earlier hardening smokes, then failed at
  `smoke:plugin-install-service`. Its regex could not extract
  `repairCodexPluginPostInstallState` from Windows-checked-out
  `controlPlane.ts` because it expected LF-only blank lines. The source
  function does call `schedulePluginGatewayRestart` with both
  `gateNewTurns: true` and `quietDuringAgentRunDrain: true`; this was a smoke
  portability bug rather than a Gateway regression.
- Reproduced the same failure locally. Normalize CRLF input in the smoke's
  shared source reader. The smoke now passes on the Windows worktree without
  weakening its source assertion; targeted ESLint and diff check pass.
- T-057 changes are ready for PR #203. The hosted Windows run failed on this
  test-only defect; Ubuntu and macOS source/build checks pass. Architecture
  and report artifact uploads remain blocked by Actions storage quota. No live
  Gateway restart or provider-backed turn was run.

## T-058 Preserve architecture CI evidence without artifact storage (2026-12-02 01:05 EST)

- PR #203 architecture and report jobs completed the boundary and route-inventory
  checks and generated the same Markdown report, then failed only on final
  artifact upload because repository Actions storage is over quota. Repository
  search found no consumers of the named artifact; both workflows only upload
  it.
- Replaced those redundant artifact uploads with the same generated Markdown
  appended to each GitHub Actions job summary. Both verification commands and
  report generation still run; the 22.5 KB report remains reviewable from the
  run page without consuming artifact storage. The hardened Control Plane job
  also completed all validation and the packaged desktop smoke before failing
  on the same quota at its supplementary release-evidence upload. It now
  publishes an evidence file/size inventory and treats only that final
  downloadable artifact as best-effort; missing evidence still fails the
  summary step.
- Verification: all three workflow files parse as YAML; `smoke:server-architecture`
  and `smoke:route-inventory` pass; architecture report generation passes and
  emits 22,571 bytes; `git diff --check` passes. Fresh PR-head CI will start
  after the synced branch is pushed. No Gateway restart or provider-backed
  agent turn was run.
- `origin/main` advanced from `ddd05604` to `0d75c65f` while T-058 was active,
  including merged PR #204 and two Telegram routing commits. The PR branch now
  includes that head through a no-rewrite merge. Conflict resolution kept the
  newer visible activity status treatment while retaining the full, stable
  screen-reader announcement, and kept Plugins CSS out of the eager theme.
- Combined validation after syncing main: app/server/Electron typechecks,
  repository lint, client production build, production-shell and plugin-install
  smokes, server architecture and route-inventory smokes, and focused activity
  announcement/name-boundary desktop fixtures pass. Vite still places the
  12.33 KB Plugins stylesheet in the lazy PluginsPanel CSS chunk. The broad
  all-viewports `smoke:ui` returned `ok:false` in its standalone app fixture
  (which reported a reconnecting Gateway and unavailable plugin registry);
  the focused activity fixtures pass, and read-only local API health,
  Gateway `/healthz`, and `/readyz` returned 200 with `ready: true`. No live
  restart or provider-backed turn was run; the broad fixture failure is not
  treated as live Gateway health evidence.
- Current PR checks on the prior head showed Ubuntu and macOS passing; Control
  Plane, architecture, and report failed only at exhausted artifact uploads.
  The branch update triggers fresh hosted checks. T-058 owns `control-plane-ci.yml`,
  both architecture workflow files, this sprint board, `team_communication.md`,
  `scripts/smoke-shell-production-ui.ts`, and the activity timeline integration
  through 02:45 EST. Root checkout code edits remain untouched.

- Fresh main integration exposed outdated `smoke:openclaw` assertions after the Agent Chat timeline and Telegram sticky-routing commits landed. The CI failure reproduced locally: the smoke expected thinking dots in the removed inline body, hard-coded Telegram patch version 22, and encoded one-shot @ mentions. Agent Chat UI smoke also queried a removed subtitle and rejected the new stacked header layout.

- Updated the contracts to check the active timeline announcement/dot animation, match embedded and helper Telegram patch versions, enforce sticky explicit selections and fresh automatic routes, and exercise the current selected-profile and non-overlapping header UI. `npm run smoke:openclaw`, targeted ESLint, desktop UI smoke, and all five UI viewports pass. No live Gateway restart or provider-backed turn was run.

- On PR #203 head 65851d2b (base 0d75c65f), architecture, report, Ubuntu, and macOS checks passed; Windows Control Plane failed at the stale OpenClaw smoke before installer packaging. The smoke correction is locally verified and is ready for push; fresh hosted checks are pending.

- Smoke corrections were committed and pushed as `d9872aa9` to PR #203. Current-head architecture and report checks pass; Control Plane and cross-platform checks are still running. GitHub reports the open PR mergeable. No merge has been performed while required checks remain pending.

- The matching push-event Control Plane run failed only at `Upload Windows installer candidate` after the installer build, packaged launch smoke, SBOM, and release validation passed; GitHub Actions storage quota was exhausted. Added a pre-upload summary that requires the generated installer and reports its size, while treating only the convenience download upload as best-effort. `smoke:ci-workflow`, targeted ESLint, workflow YAML parsing, PowerShell parser validation, and diff check pass locally. Push and fresh hosted checks are next; no live Gateway restart or provider-backed turn was performed.


## T-059 Packaged OpenClaw first-launch staging (2026-12-02)

- Evidence: the duplicate push-event Control Plane run for PR #203 exceeded the packaged desktop launch smoke deadline while OpenClaw runtime resolution was still in progress; its log contained the start marker but no completion marker. The matching pull-request run passed, showing a timing-sensitive first launch rather than a deterministic invalid package.
- Cause: writable-runtime staging recursively materialized all bundled extension trees, including immutable plugin directories outside the known runtime-repair targets.
- Change: recurse only through directories with a known writable descendant. Leave other bundled extensions as junctions, while still staging Telegram, Codex, and ClawTalk repair files into user data.
- Regression: the existing staging functions run against a temp fixture with 150 immutable plugin files and writable Codex, ClawTalk, and Telegram targets. The untouched plugin remains linked, repairs stay isolated from the bundled files, and the targets remain writable.
- Verification: focused Electron desktop suite 13/13 passed with one platform-dependent skip; Electron typecheck, targeted ESLint, and diff check passed. A generated packaged runtime staged 12 mutable files, linked 76/77 extension directories, and completed runtime staging in 17.1s locally. The local full packaged-launch smoke was blocked after afterPack by dependency-closure validation in the linked worktree; fresh CI remains required. No live Gateway restart or provider turn was run.
- Status: implementation ready for the current PR #203 branch; wait for current-head hosted checks before merge.


## T-060 Preserve synchronous Gateway client startup errors (2026-12-02 05:35 EST)

- Evidence: when `LightweightGatewayClient.start()` synchronously reports that
  the Node runtime has no global WebSocket implementation, its error handler
  replaces the initial readiness promise before `startClient()` attaches the
  waiter. The connection then waited for the full 45-second ready timeout
  instead of failing promptly with the initialization error. This regression
  was reproduced in the prior pulse; the focused test verifies the original
  error and failed-client cleanup.
- Change: capture and observe the initial readiness promise before
  `client.start()`, then wait on that same generation even if a synchronous
  callback replaces the state's current promise.
- Verification on current main plus T-060: Gateway Chat and lightweight
  Gateway client tests 62/62; full unit suite 1,242 passed, 0 failed, 1
  platform-dependent skip; server typecheck; changed-file ESLint; Gateway Chat,
  agent-turn Control Plane, and Gateway lifecycle smokes; OpenClaw integration
  matrix 174/174 with 20 adapter contracts; server bundle 4.1 MB; diff check.
  The full suite initially lacked ignored vendored OpenClaw output directories;
  two local junctions to the existing generated outputs allowed it to pass.
  Read-only `/healthz` and `/readyz` returned live/ready with no failing checks
  and a non-degraded event loop. No live restart or provider-backed turn was
  run; no startup-time reduction is claimed.
- Status: local source, regression, and verification are ready on current
  `main`. Direct push waits for the other computer's current-main Control
  Plane run to finish and a final origin/main sync; no new PR was created.

## T-061 Expose startup auth timings and preserve reconnect admission

- Exposed nine fixed OpenClaw auth startup subphases without logging secret
  values, and aligned Gateway connection admission with OpenClaw's structured
  five-minute sidecar-startup retry window.
- Reproduced a separate message-loss case: after an uncertain `chat.send`
  acknowledgement, reconnect resend bypassed startup admission. Route the
  resend through the bounded admission loop while retaining the original
  idempotency payload.
- Integrated the shared bounded retry for selected skill discovery when a
  concurrent refresh retires its source generation before publication. Other
  worker scan errors still fail immediately; vendor preparation applies the
  fix to the generated `refresh` bundle.
- Verification: Gateway Chat and WebSocket tests 64/64; server typecheck;
  changed-file ESLint; Gateway Chat and agent-turn Control Plane smokes; diff
  check; skill patch tests 3/3; OpenClaw smoke; vendor preparation and generated
  bundle marker check. The prior-head hardened Control Plane run passed.
  Hosted jobs for `2fbc8f8a` then failed before starting because account
  payments failed or the spending limit must be raised.
- Read-only Gateway health is live and ready with one listener. Runtime status
  remains unauthenticated, so active-run count is unknown and no restart or
  provider-backed turn was attempted. No startup-time reduction is claimed;
  the safe isolated probe identified pre-auth bootstrap as the longest phase,
  but it used the host Node 24.18.1 instead of the live bundled Node 24.22.1.

## T-062 Plugin restart coalescing (2026-12-02 08:50 EST)

- Source audit found Codex toggles bypassed the debounced plugin restart coordinator, allowing a pending timer to cause a second restart after an immediate restart.
- Scheduled and immediate requests now share a coordinator. An immediate request consumes the pending timer, while config changes during an in-flight restart still get one follow-up. Shutdown cancellation clears the timer and releases any admission hold.
- Verification: focused coordinator and restart-policy tests 7/7; server typecheck; targeted ESLint; plugin Control Plane and install service smokes; server architecture smoke; diff check. Live Control Center `/api/ready` and Gateway `/healthz` and `/readyz` remain healthy. Runtime active-run status is unauthenticated, so no live restart or agent turn was attempted. No startup-time reduction is claimed.
- Commit `5c2139e6` is pushed to `origin/main`; the remote ref was independently verified.

## T-063 Preserve uncertain agent turns after startup admission exhaustion (2026-12-02 09:05 EST)

- Reconnect audit found that an uncertain first `chat.send`, followed by a resend rejected through the startup-admission deadline, can be recorded as failed even though the first request may already be running.
- Reproduced before the fix in the existing run-turn harness. The retry now preserves the original idempotency identity and waiter for terminal-event or saved-history recovery after startup-admission exhaustion.
- Verification: Gateway Chat and WebSocket tests 65/65; server typecheck; targeted ESLint; Gateway Chat and agent-turn Control Plane smokes. Live active-run count is unauthenticated, so no restart or provider-backed agent turn was attempted.
- Commit `5e171e75` is pushed to `origin/main`; the remote ref was independently verified. No hosted run is currently listed for the commit.

## T-064 Coalesce plugin UI restart entry points (2026-12-02 09:10 EST)

- The Plugins workspace restart endpoint and ClawTalk setup bypassed the shared coordinator and could leave a duplicate pending restart. Both now use the coalescer. Route, diagnostics, and coordinator tests pass 23/23; server typecheck, targeted ESLint, plugin diagnostics smoke, and plugin Control Plane smoke pass.
- Offline plugin install/update uses a separate lifecycle stop/drain/start path; its overlap with a queued plugin restart remains under review.
- Commit `4b5f6ff4` is pushed to `origin/main`; the remote head matched before the next audit.

## T-065 Coalesce lifecycle restarts with plugin offline mutations (2026-12-02 09:20 EST)

- An offline plugin install/update can restart the Gateway itself. A queued plugin restart that fires during this mutation waits behind the lifecycle queue, then restarts the already-healthy Gateway again.
- The coordinator now tracks restart generations across external lifecycle restarts. Earlier queued requests are satisfied by a successful offline mutation; config changes made after it starts still get one follow-up. A mutation that does not restart the Gateway leaves the queued request active.
- Verification: coordinator and plugin install tests 21/21; server typecheck; targeted ESLint; plugin install service and plugin Control Plane smokes. No live restart or agent turn was attempted; startup performance is unchanged and unmeasured.
- Commit `65b18317` is pushed to `origin/main`; `git ls-remote` matches the local commit.

## T-066 Wake Gateway reconnects on active demand (2026-12-02 09:30 EST)

- After a WebSocket disconnect, active `ensureClient()` callers previously waited for the shared client's exponential retry timer, which can back off to 30 seconds before opening its next socket.
- Active callers now wake that same client immediately, clear the pending retry, and rely on its socket guard plus a short wakeup throttle to prevent duplicate transports. Passive health-only callers keep the existing reconnect schedule.
- Verification: Gateway Chat and lightweight client tests 67/67; server typecheck; targeted ESLint; Gateway Chat smoke; diff check. The fake-timer test confirms the scheduled retry does not create a duplicate socket. No live reconnect or provider-backed turn was attempted; no production timing benchmark was taken.
- Commit `a372e96f` is pushed to `origin/main`; `git ls-remote` matches the local commit.

## T-067 Preserve startup-sidecar retry signaling (2026-12-02 09:35 EST)

- OpenClaw returns a retryable `UNAVAILABLE` with `details.reason: "startup-sidecars"` and a bounded `retryAfterMs`, then closes the socket. The lightweight client handled that error internally without notifying the Gateway readiness wait, so the wait could still expire at its ordinary 45-second limit instead of extending to the five-minute startup admission window. The close handler also discarded the server retry hint and used only local backoff.
- The client now forwards this structured startup signal to the readiness owner and carries the server retry delay to the replacement socket. An active request can still wake the shared reconnect immediately.
- Verification: Gateway Chat and lightweight client tests 67/67; server typecheck; targeted ESLint; Gateway Chat smoke; diff check. The structured refusal and 5-second fake retry are covered; no live restart or agent run was attempted.
- Commit `20e24bf2` is pushed to `origin/main`; `git ls-remote` matched the local commit.

## T-068 Retry per-agent Gateway admission responses (2026-12-02 09:40 EST)

- OpenClaw keeps pending optional-agent database inspection isolated from global readiness, but refuses writes for that agent with retryable `UNAVAILABLE` and `retryAfterMs`. Gateway Chat only retried a specific plain-text startup message, so the structured per-agent refusal failed immediately. An uncertain resend could also mark the run failed when that structured response exhausted its window.
- `chat.send` now retries retryable `UNAVAILABLE` responses within the existing bounded admission window, using the server delay hint and original idempotency payload. If an uncertain send's retry still cannot be admitted, its original waiter remains available for terminal/history recovery.
- Verification: Gateway Chat tests 57/57; server typecheck; targeted ESLint; Gateway Chat smoke; diff check. No live restart or provider-backed agent turn was attempted.
- Commit `cf882acd` is pushed to `origin/main`; `git ls-remote` matches the local commit.
