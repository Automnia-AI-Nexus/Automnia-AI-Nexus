# Gateway speed and reliability audit

Started 2026-12-02. Status: investigation. Each item requires evidence and an appropriate verification before completion; a 10x improvement and months of uptime remain goals to measure, not established results. Preserve the active desktop and Gateway. Use separate ports, state, config, user data and test credentials for isolated runs. Record elapsed time, outcome, and remaining uncertainty for each change.

## Baseline and isolation
1. Identify live process ownership, ports and state directories.
2. Establish isolated Control Center and Gateway ports and state.
3. Measure cold launch to Control Center health.
4. Measure Gateway spawn to HTTP health.
5. Measure Gateway spawn to readiness.
6. Measure first agent turn acceptance.
7. Measure first output and completion for a representative provider.
8. Repeat warm starts and record variance.
9. Record CPU, memory, subprocesses and event-loop stalls.
10. Capture startup phases and errors without exposing credentials.

## Startup and configuration
11. Map all operations before Gateway spawn.
12. Audit synchronous configuration reads and writes.
13. Review config validation and failure recovery.
14. Review last-good backup and concurrent config writes.
15. Audit plugin discovery and registry refresh costs.
16. Review startup plugin repairs and move optional work off the critical path where safe.
17. Check runtime and executable discovery caching.
18. Examine authentication initialization and token handoff.
19. Audit model catalog initialization and provider discovery.
20. Examine sidecar startup and whether readiness requires each sidecar.

## Restart and settings changes
21. Map every restart trigger.
22. Check whether model selection can hot reload.
23. Check model addition and removal paths.
24. Check unrelated settings changes for unnecessary restarts.
25. Review plugin change batching and restart debounce.
26. Review admission pauses and their release on errors.
27. Check restart drain behavior with active and queued work.
28. Review process ownership and port release before termination.
29. Exercise concurrent start and restart requests.
30. Check manual stop and automatic recovery interactions.

## Storage and recovery
31. Map database opens and migrations on startup.
32. Measure database migration cost with representative copied state.
33. Review migration locking and retry handling.
34. Verify interrupted migration recovery on disposable data.
35. Audit corruption detection and repair triggers.
36. Review backups and restoration without overwriting newer data.
37. Audit session lock sweep cost and ownership rules.
38. Check file locking and atomic configuration replacement on Windows.
39. Review disk-full and permission-error behavior.
40. Check retention and bounded growth of logs, sessions and databases.

## Turn execution and endurance
41. Trace Gateway chat connection and reconnection.
42. Measure admission waits and identify avoidable serialization.
43. Audit readiness probes and prevent false recovery on transient delays.
44. Verify cancellation during startup and queued turns.
45. Review provider timeout and retry behavior for duplicate work.
46. Check resource cleanup after tool calls and agent turns.
47. Investigate repeated crawler processes and their owners.
48. Run isolated repeated restart and configuration-change scenarios.
49. Run an isolated sustained workload and monitor resource trends.
50. Report measured before/after results, remaining risks and reproducible commands.

## Initial observations

- Active desktop owns Control Center and Gateway port 18789. Leave it running.
- Gateway lifecycle has an explicit maintenance mode whose documented desktop default is off; validate actual wiring and measure before changing it.
- Several crawler subprocesses are present under the active Gateway; process count alone does not establish a leak.
- Earlier repository sprint reported a roughly 363-second cold startup, but this is historical and must not be treated as the current baseline.

## Checkpoint 2026-12-02 02:18 EST

- Reviewed the plugin restart debounce and turn-admission hold in `server/controlPlane.ts` and `gatewayLifecycleService.ts`. The hold is released in the restart promise's `finally` when no later debounce timer remains, and waiting turns remove their abort listeners. Further concurrent restart and failure testing is needed before concluding this path is safe.
- The checkout contains concurrent edits in Control Center, agent routing, Agent Chat, store, and styles. They were present at this checkpoint and need to be preserved. No Gateway implementation change was made during this checkpoint.
- The earlier active Gateway health and readiness results were point-in-time checks. Isolated cold startup, first turn and repeated settings-change measurements remain outstanding.

## Checkpoint 2026-12-02 03:17 EST

- Audited database schema failure recovery and restart coordination in `server/services/gateway/gatewayLifecycleService.ts`. Exit code 78 with matching schema evidence pauses automatic retries, waits for active runs, attempts Doctor once, and resumes recovery only on success. Unknown permanent startup errors pause for attention. These findings are from source inspection, not a live database migration.
- Ran `npx tsx --test tests/gatewayLifecycleService.test.ts`: 43 passed, 0 failed, in approximately 2.8 seconds of test execution. Coverage includes schema repair failure, replacement process failure, migration-lock state, admission cancellation, and startup/restart coordination using a simulated process harness.
- No production code changed in this checkpoint. A real isolated Gateway cold-start and successful migration recovery remain unmeasured. Existing unrelated changes in the checkout remain present.

## Checkpoint 2026-12-02 04:17 EST

- Inspected the packaged Gateway smoke harness. It allocates separate ports and temporary state, suppresses desktop presentation, and disables port cleanup. The unpacked Windows launcher is absent in this checkout, so that packaged startup scenario cannot run without first producing a fresh package.
- Found a candidate for further investigation in `gatewayLifecycleService.ts`: invalid-config and migration detection inspect individual stdout/stderr chunks. A diagnostic split across chunks could escape detection. Confirm the real emitted message and add a regression covering split output before changing recovery behavior.
- No production fix, isolated cold-start measurement, or merge was completed in this checkpoint. Current unrelated changes remain in the checkout.

## Checkpoint 2026-12-02 05:22 EST

- Fixed invalid-config detection in the lifecycle service to inspect the bounded output collected for each stream, allowing an error split between process output chunks to trigger config recovery.
- Updated the existing invalid-config recovery regression to split the error across two stderr chunks. `npx tsx --test tests/gatewayLifecycleService.test.ts` passed 43/43 in approximately 2.85 seconds of test execution. `git diff --check` passed for the changed source and test.
- The fix is currently in the working tree. A real isolated Gateway startup, integration with current main, push and merge are still outstanding. The running instance was not restarted.
