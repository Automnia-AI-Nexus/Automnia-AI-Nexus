# Automnia polish and reliability working plan

Started 2026-11-27. This is a prioritized investigation and implementation backlog, not a claim that every item is already implemented. Verify the owning code and bundled OpenClaw contracts before changing behavior. Keep the interface quiet and preserve existing preferences and unrelated work. Mark completed items with evidence as work proceeds.

## 20 interface and organization candidates

1. Unify spacing inside settings sections.
2. Align headings and descriptions across workspace panels.
3. Keep primary actions in consistent locations.
4. Reduce competing borders and decorative effects.
5. Keep secondary actions available without crowding the main view.
6. Clarify selected navigation states without increasing brightness.
7. Give empty states one clear next action.
8. Make loading states stable and avoid layout jumps.
9. Make error messages actionable and visually restrained.
10. Make status colors consistent and pair them with text.
11. Allow long names to wrap or truncate with an accessible full label.
12. Prevent cards and controls from overflowing narrow containers.
13. Align agent card metadata and action affordances.
14. Keep settings navigation usable at narrow widths.
15. Give the chat composer a stable, predictable position.
16. Distinguish user messages, responses, and activity with spacing.
17. Preserve comfortable content widths on large displays.
18. Keep keyboard focus visible without persistent visual noise.
19. Respect reduced motion and high-contrast preferences.
20. Consolidate changes into existing owning styles rather than adding global overrides.

## 10 typography and responsive candidates

1. Keep body text legible at all supported text-size settings.
2. Use a consistent caption size rather than shrinking at narrow widths.
3. Preserve readable chat line height and paragraph spacing.
4. Allow long URLs and identifiers to wrap without breaking layouts.
5. Preserve horizontally scrollable code blocks.
6. Avoid clipping headings at increased text sizes.
7. Keep form labels and helper text readable on small screens.
8. Use tabular numerals for changing timestamps and counters where useful.
9. Keep responsive headings bounded rather than scaling indefinitely.
10. Audit text contrast and focus indicators in normal and high contrast modes.

## 10 OpenClaw integration candidates

The checked-in runtime identifies itself as 2026.11.6. The existing adoption audit documents the following upstream capabilities; this list means investigate and verify Automnia's use of them, not that they are newly implemented or proven end to end.

1. Gateway restart recovery for interrupted final-answer delivery.
2. Background turns surviving configuration edits.
3. Subagent turns surviving configuration edits.
4. Subagent results surviving Gateway restarts.
5. Requester settlement without consuming results twice.
6. Delivery failures remaining distinct from result consumption.
7. Append-only provider history during long turns.
8. Preserved tool-argument bytes in Responses streams.
9. Slow session-history reads not blocking transcript writes.
10. Context compaction that keeps loaded history usable.

Use `docs/OPENCLAW_2026_11_6_ADOPTION.md` and the bundled runtime contracts as the baseline; keep Gateway readiness, bounded streams and safe manual recovery in scope as cross-cutting reliability work.

## 20 quiet quality-of-life and reliability candidates

1. Keep drafts after errors or interrupted sends.
2. Prevent duplicate submissions.
3. Make cancellation and its outcome clear.
4. Preserve scroll position when reading older content.
5. Allow a quick return to latest content.
6. Keep keyboard shortcuts discoverable in context.
7. Preserve settings across restart.
8. Avoid stale async responses overwriting newer choices.
9. Make unavailable agents understandable and recoverable.
10. Handle missing clipboard access gracefully.
11. Validate attachment size before expensive uploads.
12. Report failed uploads without losing the draft.
13. Avoid unnecessary polling and repeated work.
14. Release event listeners and timers on cleanup.
15. Bound collections and logs on long sessions.
16. Handle offline and reconnect states without error storms.
17. Prevent background actions from blocking unrelated controls.
18. Make destructive actions explicit and reversible where possible.
19. Avoid silently claiming success when a request fails.
20. Verify changes with focused tests and builds where practical.

## 10 Cursor Agent candidates

1. Apply the latest settings consistently when changed quickly.
2. Prevent stale settings results from overwriting current status.
3. Handle an unavailable selected agent clearly.
4. Recover after a transient settings application failure.
5. Validate total attachment size before starting uploads where possible.
6. Keep drafts available when an upload or handoff fails.
7. Avoid duplicate quick-chat submissions.
8. Keep clipboard sharing explicit and bounded.
9. Clean up listeners and outstanding work on teardown.
10. Report handoff and later run failures accurately.

## 10 agent chat candidates

1. Preserve the user's scroll position during streaming.
2. Follow new output only when the user is already at the bottom.
3. Preserve drafts and attachments when sending fails.
4. Prevent duplicate sends and inconsistent queued states.
5. Handle cancellation, timeouts, and disconnects distinctly.
6. Preserve partial output if a stream ends unexpectedly.
7. Show useful, concise failure messages.
8. Keep multi-agent dispatch independent and report failures accurately.
9. Keep long responses, links, code, and attachments usable at narrow widths.
10. Keep keyboard composition and accessibility intact.

## Execution and evidence

Prioritize reproducible correctness bugs and low-risk improvements in shared components, then validate the touched paths. Record completed changes, checks, and remaining limitations below. A candidate is not complete merely because it was listed here.

- Cursor Agent settings use one runtime application path; stale asynchronous status replies are ignored, and settings are reapplied after React effect cleanup. Cursor submissions revalidate the chosen agent/settings and register handoffs before sending; admission now waits for console clearing and agent validation.
- Cursor uploads are cancelled on runtime teardown; processed attachment totals are checked before uploading, and selected files use bounded reads. Clipboard image monitoring runs only while the feature and clipboard sharing are enabled.
- Pointer overlay updates are coalesced during mouse movement, retaining the most recent position and cancelling pending updates when hidden.
- Agent activity deduplication is bounded for long turns. The activity timeline's captions follow the user's text-size setting at compact widths.
- Renderer stream frames now have a size limit. Renderer and upstream parsers retain significant leading data whitespace. Interrupted or malformed final streams are reported as failures while preserving partial text; a full final answer takes precedence over interim text unless the final metadata was compacted.
- Input-method composition cannot send the main or quick chat. The quick composer uses larger text and more flexible space for context and attachments; its popup is bounded to the display work area. Renderer reloads retain the zoom chosen in the current session.
- Streamed response reveal respects both the app's reduced-motion setting and the operating-system setting, including changes while a response is visible. An isolated quick-composer rendering was inspected at normal and short popup sizes; it does not substitute for a full desktop walkthrough.
- Large buffered replies are revealed without a prolonged typing delay. Ordinary waiting is no longer labeled as an approval request. Edited messages remain open if their recipient is unavailable, and the edit field retains visible keyboard focus.
- Agent replies offer a hover/focus copy action, and plain web addresses are linked using the same URL validation as formatted links. Settings describe responsive card counts without promising a fixed number per screen.
- Ctrl+F or Command+F opens the existing conversation search while Agent Chat has focus.
- Pending Cursor Agent handoffs return an interruption message if the main renderer reloads or exits, and late popup context cannot reopen a dismissed composer. An isolated Electron check confirmed a 5,000-character buffered reply and an in-progress reduced-motion change both revealed their complete text.
- Gateway turns and session compaction check cancellation before preparation or dispatch. Reset invalidates older startup and prewarm attempts, keeps newer single-flight work intact, and cleans up synchronous client startup failures. Focused Gateway race and cancellation tests pass.
- OpenAI-compatible and Responses streams distinguish output limits, filtering, incomplete completion, and disconnects from successful responses; the client preserves partial text for review.
- Concurrent reuse of an active response ID returns a conflict instead of replacing its cancellation handle. The deterministic stream endpoint smoke covers this active-run case; completed-run replay prevention is a separate contract.
- A failed persistent deletion no longer leaves a buffered write that can recreate the removed item on a later flush.
- Gateway health checks no longer overlap within a monitor generation, stale checks cannot restart a stopped or paused service, and a restarted or resumed monitor can make progress even if an old check remains pending. Admission waiters wake promptly on maintenance completion or cancellation. A failed exit probe schedules bounded recovery.
- A cancelled Gateway turn does not dispatch recovery work or delete the existing conversation while preparing a retry. Independent speed and timeout settings resolve concurrently. Stream cancellation cleanup no longer waits indefinitely for a reader's cancellation promise.
- ClawTalk reconnect snapshots preserve partial output and the failure reason; an expired replay cursor now tells the existing UI that some events may be missing. A confirmed successful snapshot cannot be overwritten by a late failure.
- Retiring an agent removes drafts for exact recipient IDs only; a synchronous error in one parallel dispatch cannot prevent the other agents from starting; active work takes precedence over a queued follow-up on the agent card.
- Desktop process supervision retains ownership of a live child after an error, ignores exits from replaced children, and catches an API exit between readiness and window creation. Shutdown cleanup continues when an individual cleanup step or the logger throws.
- Scrolling up in Agent Chat remains a deliberate choice: streaming no longer forces the view back down after inactivity. Following the latest response uses an immediate jump when reduced motion is selected.
- The workspace title and connection status now use a wrapping layout instead of overlapping when the title column is narrow. Isolated desktop, compact-desktop, and mobile checks measured the title and status as separate; screenshots were reviewed for desktop and mobile. The broader layout smoke still expects removed starter buttons and therefore fails; the full UI smoke also expects recovery controls removed by a concurrent edit.
- Wheel input over a scrollable composer or menu is allowed to reach that control before it is forwarded to the conversation. Cursor Agent settings changes cancel uploads and handoffs that have not yet been admitted.
- An isolated Electron test with an active mock turn confirmed that scrolling up remains in history and the jump control returns to the bottom under reduced motion. The full UI smoke remains blocked by the separate missing recovery controls and outdated starter-button expectation.
- Focused tests for these recovery paths passed; the subsequent full unit suite passed 990 tests with one skipped. OpenClaw stream and replay-gap smoke checks passed.
- The full unit suite passed with 965 passing and one skipped; OpenClaw, typography, contrast, interactive control, and focused state/stream checks passed. A later full CI attempt found the renderer-store line budget exceeded; the new activity helpers were moved out and the boundary check now passes. The next CI attempt reached the provider-auth beta smoke, which expects recovery controls removed by a separate concurrent Agent Chat edit; preserve that work and report the mismatch. The running desktop was inspected, but it has not been reloaded with this work, so live desktop changes and provider turns remain unverified.
