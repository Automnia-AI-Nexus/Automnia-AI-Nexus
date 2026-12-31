# Automnia workspace changes

## Agent Chat

Choose a recipient and type `/` to browse commands. These are desktop adaptations of [OpenClaw slash commands](../vendor/openclaw/docs/tools/slash-commands.md). They run in Automnia and use the current workspace, selected recipients and loaded conversation. Runtime restrictions still apply.

| Command | Result |
| --- | --- |
| `/help` | List the commands. |
| `/status` | Check the gateway and counts of active and queued runs. |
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

## Fixes and checks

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
