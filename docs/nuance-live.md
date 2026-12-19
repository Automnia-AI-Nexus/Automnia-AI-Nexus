# Nuance calls in Automnia

Choose **Orchestration** in the Agent Registry to work with the team. **Regular** uses the calling agent's own model. **Conversation only** has no Automnia actions. In Cursor, the orchestration switch controls team access. Emma on the Nuance website is a separate demo.

For example, try “Ask Elena to check the launch dates and Marcus to check the budget. Once both are back, give me the biggest risk and your recommendation.” The call can dispatch the two checks together, wait for the evidence, and use the coordinator to synthesize it. A review may appear before dispatch, depending on your access settings.

## Tools available to the call

| Tool | Regular | Orchestration | Purpose |
| --- | --- | --- | --- |
| `workspace_status` | Yes | Yes | Check the coordinator, local time, available roles, activity and shared evidence. |
| `ask_model` | Yes | Yes | Ask the coordinator's own Agent Chat model to research, act or combine results. |
| `get_task_status` | Yes | Yes | Answer a progress question from the user. |
| `open_target` | Yes | Yes | Open a requested local file or web link subject to desktop permissions. |
| `list_workers` | | Yes | Discover eligible workers, including new recruits in all-workers mode. |
| `delegate_task` | | Yes | Assign work by ID or unambiguous name. Only successful, shared results from this call can be passed as sources. |
| `schedule_task` | | Yes | Schedule an explicit request once or on a recurring calendar. |

## Turn taking

Automnia keeps routine progress on the card. An accepted handoff returns a silent receipt. A result that arrives before admission goes directly into the tool response. Later answers share a spoken summary when they arrive close together. If other assignments are still running, the first result waits up to five seconds for them. A blocker can take the next free turn sooner. Speech, quiet periods and outstanding tool calls take priority. Asking for status can consume a pending update so it is only heard once.

Nuance controls speech detection and interruption timing. Its built-in tools can wait, check call time and end a call. The app uses a temporary floor hold during approval. After a complete spoken summary, Automnia gives you the next turn to avoid another recap when [Nuance signals that time is running out](https://docs.nuancelabs.ai/limits). Speaking ends the [hold](https://docs.nuancelabs.ai/talk). A typed question, tool output or new result also releases it. Session tool availability comes from Nuance, and each agent's local permissions still apply.

## API references

The [API overview](https://docs.nuancelabs.ai/reference/api) lists token creation, conversation creation, state, event polling, abandonment, transcripts, active sessions, termination and usage. Automnia uses a desktop token exchange, the conversation lifecycle and the live data channel. It does not need to fetch stored transcripts for these updates.

See [configuration](https://docs.nuancelabs.ai/configure), [tools](https://docs.nuancelabs.ai/tools), [native tool rounds](https://docs.nuancelabs.ai/native-apps), [live controls](https://docs.nuancelabs.ai/talk), [conversation events](https://docs.nuancelabs.ai/follow), [limits](https://docs.nuancelabs.ai/limits) and [errors](https://docs.nuancelabs.ai/errors).
