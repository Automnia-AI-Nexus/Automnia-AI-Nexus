# Automnia workspace changes

## Agent Chat

Choose a recipient and type `/` to browse commands. These are desktop adaptations of [OpenClaw slash commands](../vendor/openclaw/docs/tools/slash-commands.md). They run in Automnia and use the current workspace, selected recipients and loaded conversation. Runtime restrictions still apply.

| Command | Result |
| --- | --- |
| `/help` | List the commands. |
| `/status` | Check the gateway and counts of active and queued runs. |
| `/sessions [search]` | Find up to 15 unarchived chats by title, ID or agent ID. |
| `/focus <title or ID>` | Open one matching chat, including a different agent’s chat. Use the full ID when titles collide. |
| `/runs` | List recent runtime records linked to replies loaded in this conversation. |
| `/run <ID or prefix>` | Resolve a unique prefix of four or more characters. Inspect the full ID, status, timing, exit code and available output previews. |
| `/failures` | Review up to eight unfinished replies and recovery suggestions. |
| `/handoff` | Compare the most recent reply and completion state from each participant. |
| `/agents` | See selected agents, IDs and roles. |
| `/tools` | Inspect configured tool profiles, allowances and denials. |
| `/model` | Inspect primary and fallback models. |
| `/models` | Open the picker for a single agent. |
| `/usage` | Sum available token estimates by agent. This does not measure billing. |
| `/context` | Count loaded replies and text in this chat. |
| `/whoami` | Show the account ID. |
| `/name Project review` | Rename the chat. Use `/name` alone to see its title. |
| `/export` | Save the conversation as readable HTML. |
| `/trajectory` | Save a JSONL log of turns and available timing and token estimates. |
| `/stop` | Request cancellation for active runs in the chat. |
| `/new` | Open a blank conversation. |

Review downloaded conversations before sharing. The export filters known sensitive patterns and omits raw tool payloads. Free text can still contain private information. To share an agent and its picture, follow the [agent file guide](AGENT_FILES.md).

## OpenClaw 2026.12.25

The [upstream release](https://github.com/openclaw/openclaw/releases/tag/v2026.12.25) bundles changes to reply recovery after restarts, Codex summary handling, subagent history, sandbox save conflicts, scheduled retries after sleep, owner permission checks and Telegram previews. Automnia pins the core, AI runtime and Codex plugin together. The desktop command picker filters commands as you type.

The commands above use the signed-in workspace’s conversation directory and runtime records. They do not execute shell commands. Browser Talk voice focus, paired-device review, OpenRouter video references and channel-specific features depend on their upstream clients, providers and permissions. They have no new dedicated desktop controls in this update. A successful local readiness check does not verify external channel delivery or a billed model turn.

### Reliability changes in this release

1. Restore the authorized chat summary hook after the upstream bundle changed.
2. Recognize Gateway exit 78 in Monitor and chat when restarts pause.
3. Allow the Gateway time to start during upgrades. Retry transient health errors only, for up to 90 seconds.
4. Accept IPv6 loopback readiness URLs and reject redirects from local probes.
5. Reject contradictory health responses that report both failure and an OK status.
6. Filter NOCA browser controls by label before truncating long results. Use `state` with `text` to find a control.
7. Exclude duplicate indices and clipped control labels from input targets.
8. Check control identity again even when the controller omits its tab ID.
9. Recheck tab destinations before switching or closing a tab. Ignore malformed entries.
10. Keep the active tab visible in long tab lists and identify unchanged pages before repeating an action.
11. Show disabled and checked states, expose explicit dropdown indices and reject disabled option groups in recovered tabs.
12. Filter desktop snapshots with `query` and report how to recover when nothing matches.
13. Reject incomplete hotkey chords before input and invalidate previous desktop observations after dispatch.

## Earlier workspace fixes and checks

### Recall and teamwork

1. Keep turns marked off the record out of automatic recall and continuity notes. This does not erase the original chat.
2. Exclude private follow-up instructions from recall.
3. Ignore released queue markers when assembling context.
4. Distinguish similar issue IDs such as PR-12 and PR-120.
5. Preserve useful matches within small recall budgets.
6. Detect blocked handoffs even when the status is formatted in Markdown.
7. Avoid treating descriptions such as “Blocked duplicate requests” as a failed handoff.
8. Reject duplicate teammates before dispatch.
9. Preserve owners, dependencies, verification and next steps in long handoffs.
10. Allow a one-member swarm to execute work.
11. Assign shared edits to the lead when responsibilities are unspecified.

### Automation and work tracking

12. NOCA stops when an explicitly selected tab closes or recovery finds ambiguous IDs.
13. NOCA rechecks controls and form destinations after input approval.
14. NOCA rejects disabled controls and unavailable options.
15. Mira withholds incomplete or blocked results and allows another attempt.
16. Mira rechecks source material after approval and handles activity reporting failures.
17. Restore access to Missions through Monitor and mission reports through the performance panel.
18. Block workboard starts when prerequisites are missing.
19. Reject stale prerequisite selections and direct dependency cycles.
20. Prevent duplicate workboard submissions while a write is pending.
21. Keep a late refresh from replacing newer board data or overwriting a newer draft.

### Reading and navigation

22. Preserve escaped table pipes, normalize carriage returns and strip Markdown heading delimiters.
23. Keep party actions accessible on compact screens and avoid splitting mission labels mid-word.
24. Clear the previous portrait when changing recruitment templates.
25. Avoid leaving a stray thread after a failed team edit.
26. Request cancellation from other agents even if one cancellation fails.

The app groups recall candidates by agent, loads mission views on demand and skips building prerequisite choices for closed task editors. These changes reduce repeated work. No end-to-end speedup has been measured.
