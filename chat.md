can you uimpolement all this  dont stop wokring till its lal done to mak eagnet chat jsut as good in automia I reviewed the recording and Automnia’s chat/activity implementation. In the video, ChatGPT’s UI presents three separate things: a short progress narration, a grouped “Web run” activity with expandable search steps, and the final answer with a clarification question. The progress text is *not* proof of the model’s private reasoning; it’s user-facing status. The visible tool activity is a record of work the UI says was performed.

Automnia already has much of the same foundation in its agent response timeline:

It consumes streamed server-sent events (SSE) and forwards each frame to the chat UI.
It turns tool, command, file, browser, and approval events into expandable groups. Each step can show its label, status, timestamp, command/input, output, and truncation notice.
It can show commentary and a changing status while the response streams, then show the completed response.
It includes reduced-motion handling and accessible live-status announcements.
Breakdown of how to implement the video’s features well
Make the activity stream truthful and structured
Treat the server/runtime event as the source of truth. Define a stable event shape: run ID, event ID, timestamp, category, action, status, safe display label, and optional input/output.
Emit lifecycle events such as started, progress, completed, failed, and awaiting_approval; update the same step by tool-call ID instead of creating duplicate rows.
Preserve event order and deduplicate retries/replayed SSE frames by event ID.
Do not invent “searching” or “running” narration when there is no matching event. Show a neutral waiting state instead.
Keep progress narration distinct from tool history
Show brief, user-facing progress updates above or beside the expandable activity list.
Generate them from real status events, not chain-of-thought or hidden reasoning. Avoid exposing internal prompts, credentials, raw stack traces, or sensitive tool arguments.
Use concise labels (“Searching project files”, “Reading package configuration”), with a clear failure or approval state when needed.
Retain the final response independently: it should still appear if the activity panel is collapsed.
Group and explain tool calls
Group contiguous related events—e.g. web, files, commands—while preserving their original chronology.
Each row should have a readable tool/action label, a running/done/failed state, and optionally elapsed time.
Expand for carefully redacted input/output. Collapse long output by default, provide truncation indicators, and avoid dumping arbitrary command output into the chat.
Keep approval-required actions visibly pending until approval arrives; don’t mark them complete just because they were requested.
Make the animation informative, not merely decorative
Use a restrained “working” indicator while a run is active, a caret or subtle entrance animation for new text, and a clear settled state when the stream finishes.
Tie animation to actual state changes; don’t animate a tool as running if it has completed or failed.
Honor reduced-motion preferences and provide accessible status text for screen readers. Avoid announcing every streamed token.
Handle streaming failures and completion
Support reconnect/replay without duplicate steps, cancellation, timeouts, malformed events, and a connection that ends without a final event.
Distinguish “finished,” “stopped,” “failed,” and “waiting for approval”; a missing final receipt should not look like success.
Verify that the final response and activity history survive navigation/reopening as intended.
Test the behavior
Add tests for event ordering, duplicate IDs, partial lifecycle events, failure/approval states, redaction, and truncated outputs.
Add UI checks for collapsed/expanded groups, streaming-to-complete transitions, keyboard controls, screen-reader announcements, and reduced motion.
Run the relevant stream/activity tests plus the app’s typecheck/build after implementation.
Automnia-specific observations
These are code observations, not claims that I reproduced a UI defect:

The existing AgentResponseActivityTimeline already groups events and renders expandable details. agentWorkTimeline.ts joins lifecycle events only when a toolId/toolCallId is present; events without one cannot be reliably merged into one invocation.
The display maps non-failed work to “Done” only when it recognizes a completion event/state. Otherwise, a no-longer-streaming step can display “Stopped.” That distinction is useful, but should be checked against the actual runtime event vocabulary so legitimate completion events aren’t mislabeled.
The activity view uses native <details> disclosure, which is a good lightweight base. It could be polished with elapsed durations and clearer grouping labels, but those need to be backed by reliable timestamps and event data.
The SSE client stops reading at the final frame, which is sensible if the server contract guarantees that final is always the last event. That contract should stay tested, especially if future servers emit trailing usage or reconciliation events.
I haven’t changed files. The most useful next step would be to trace one real Automnia streamed turn from server event emission through timeline rendering, then add or adjust targeted tests before changing the UI.