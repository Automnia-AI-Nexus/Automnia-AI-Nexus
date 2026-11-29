# Agent-turn latency optimizations

## What the supplied Gateway trace shows

- Gateway startup took 224.7 seconds to reach the listening message. The
  `plugins.runtime-post-bind` phase alone took 162.7 seconds; an earlier
  startup in the same log spent 233.1 seconds in that phase.
- A recorded chat send took 204.6 seconds, with 202.4 seconds attributed to
  preparation. Two overlapping turn traces each spent about 46–49 seconds
  assembling plugin tools. One also spent 51.4 seconds in tool bundling; the
  other spent 54.7 seconds in workspace setup.
- The trace also reports a full SQLite worker queue and main-thread stalls up
  to 66 seconds. These point to local runtime and I/O contention in addition
  to provider response time.

## Ten optimizations incorporated

1. Removed the per-turn full party roster lookup from the normal path. The run
   context supplies the selected agent's local display name; a roster fallback
   remains only for callers that do not provide a name.
2. Coalesced concurrent workspace hydration for the same agent into one
   in-flight operation, deduplicated recursive directory creation, and removed
   later repeated `workspace` and `memory` mkdir calls.
3. Removed the duplicate resource seed and profile-copy pass that ran directly
   before the derived-file mirror.
4. Read the OpenClaw config and party profiles concurrently during the single
   model and sandbox projection pass.
5. Reconciled the model and sandbox projection from one config snapshot,
   removing the separate model-sync read. Unchanged projections do not write
   the config file.
6. Resolved workspace context, fast-mode preference, and timeout preference
   concurrently.
7. Removed the second Gateway default check in `runTurn`; the owning turn
   service passes an explicit ready signal, while other callers still use the
   normal default check.
8. Shared concurrent filename inventory scans for the same workspace.
9. Kept MDS generation time stable across unchanged config and skipped writes
   when mirrored MDS content is identical; independent mirror work now runs
   concurrently.
10. Queued prompt-dump writes off the dispatch path, preserving a one-microtask
    cancellation check, and emit a runtime-config progress update before
    configuration preparation begins.

These changes target repeated Control Center work and improve early feedback.
They do not change which Gateway plugins or agent tools are enabled. The
provided trace's long plugin startup, plugin-tool assembly, and workspace
`mkdir` stalls are inside the vendored OpenClaw runtime; the Automnia-layer
changes alone cannot establish a before/after improvement for those phases.

No tests, builds, runtime restarts, or live Gateway changes were run as part of
this pass. The running app needs the updated code and a restart before these
changes can affect new turns.
