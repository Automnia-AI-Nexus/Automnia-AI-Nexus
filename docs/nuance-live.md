# Meet Mira, your personal assistant

[Watch the 2:58 tutorial](https://automnia.app/#team-stories) · [Download the film](../infra/gcloud/shopify-theme/assets/an-mira.mp4) · [English captions](assets/academy/mira.vtt) · [Transcript](mira-transcript.md)

A design workshop has 120 seats. Staff need 12 and 93 customers already have tickets. Can you offer 20 more at $40 each? In this walkthrough you’ll ask Mira to check with three agents, challenge her recommendation and revise the invitation in Agent Chat.

[![Mira and the team in the workshop tutorial](../infra/gcloud/shopify-theme/assets/an-mira-poster.jpg)](https://automnia.app/#team-stories)

## Before you call

1. Open **Recruit** in the desktop app and find **Mira** under **Nuance Labs**. Enter your Nuance API key in the dedicated key field. **Get an API key** opens Nuance. Keep keys out of messages, live instructions and screenshots.
2. Choose a conversation style and facial expression, review the instructions and create the agent. Mira’s portrait appears by default. Choose **Change photo** to upload your own or **Use default** to restore it before creating the agent. To change the live face and voice, open **Agents → Edit → Profile → Character · face and voice**.
3. If you plan to speak, enable **Allow microphone**. Leave the camera off unless you want to share your video. For an existing agent, choose **Save Nuance settings** before starting a call. Saving changes ends an active call.
4. Check that each teammate can answer a short message in **Workspace**. Use any three eligible agents and substitute their names below. You can also divide the tasks between two agents.

Live calls use your Nuance balance for up to five minutes per call. Model work uses each agent’s configured provider or Automnia credits. Ordinary Agent Chat is available without starting a Nuance session.

## 0:10 · Choose who can help

Open **Agents** and choose **Live** on Mira’s card. Check the **Mode** menu before you start.

| Mode | When to use it |
| --- | --- |
| **All agents** | Delegate across the eligible roster, including new recruits, or request a schedule. The count depends on your roster. |
| **Single agent** | Pick one name to limit team assignments to that person. Check the ID if names repeat. |
| **My model** | Have Mira consult her own configured Agent Chat model. |
| **Chat only** | Talk with Mira without Automnia tools or delegation. |

![Mira in the Agent Registry with All agents selected](assets/academy/mira.png)

**Access** shows the current policy. **Ask first** presents a review before an action. Check the agent, task and scope before choosing **Approve** or **Decline**. **Full access · Auto** allows automatic actions. Each teammate still has its own permissions.

At **0:29**, open **Sharing**. **Follow team chats** lets Mira follow team activity. **Share reply excerpts and full workspace paths** gives her more context, including the words she needs to read a draft aloud. Select **Status only** by turning off that sharing option when the contents should stay out of the call.

## 0:39 · Speak or type the brief

Choose **Start call**, wait for **Live**, then turn on **Microphone** to speak. The microphone and camera start off even when allowed. You can also type first and choose **Call & send**. During a call, type a follow-up and choose **Send**.

> Hey Mira, I’m planning Friday’s design workshop. Can you help me check the numbers with the team?

At **0:53**, send the figures in writing. Replace the names with your own agents.

> Friday design workshop. Delegate all 3 now. Elena: seats remaining from 120 total, 12 for staff, 93 sold? Marcus: sales for 15 tickets at $40? Sarah: one-line invitation offering 15 tickets at $40. Draft only. Use only these figures, no tools or files. Give me the verdict and read the draft.

## 1:17 · Follow the assignments

Expand **Team activity** and open a name to inspect the latest update. A **Working** label means the task is in progress. Wait for the replies before treating the first calculation as the team's conclusion. You can ask for an update during the call.

![Mira’s team activity with three agents working on the workshop](assets/academy/teamwork.png)

At **1:27**, ask “How many tickets should we release, and what would that bring in?” Then ask “What if we release 20?” That second question tests whether the recommendation respects the room limit.

**Interrupt reply** stops Mira’s current reply. **End call** closes the session. Work already assigned can continue. Check **Workspace** and **Monitor** before retrying a task.

## 1:59 · Check the answers

| Agent | Result | Check it yourself |
| --- | --- | --- |
| [Elena](assets/academy/elena.png) | 15 seats left | 12 staff + 93 bookings + 15 open seats = 120. |
| [Marcus](assets/academy/marcus.png) | $600 potential gross sales | 15 tickets × $40 = $600 if every seat sells. |
| [Sarah](assets/readme/automnia-agent-chat.png) | A one-line invitation | Check the date, event, quantity and price before sharing. |

Selling 20 tickets would bring in $800 but put five people over capacity. Keep the offer at 15.

## 2:21 · Refine the invitation

Open **Workspace** and select **Sarah Cooper** in **Agent Chat**. Her original assignment and answer are in the conversation. Send one specific revision.

> Lead with the 15 seats. Keep Friday, the design workshop, and the $40 price. Under 20 words, draft only.

![Agent Chat showing the original invitation and the revision after the follow-up](assets/readme/automnia-agent-chat.png)

Sarah’s revision reads “Only 15 seats available for this Friday’s design workshop—grab yours now for $40!” No invitation was sent.

## Try Mira from the pointer

Open **Settings → Cursor Agent**. Choose Mira under **Agent for the pointer**, then set **Automnia Nuance replies** to **Voice only** or **Circular video + voice**. Choose **Agent Chat only** for text conversations. Enable **Orchestration mode** for team assignments and schedules.

Turn on **Enable cursor agent**, leave Automnia running and hide the main window. Hold the left mouse button for three seconds. Review the selected text, clipboard and files before sending. Use **Team** for assignments. Close the popup to end the call. See [data handling](../DATA_HANDLING.md) for the information shared by this workflow.

## If something goes wrong

| Symptom | What to check |
| --- | --- |
| No **Live** button | Use the desktop app and a Nuance Labs agent. Verify its saved profile and key. |
| No sound or microphone | Choose **Play sound** if shown. Check the profile permission, the in-call toggle and the operating system’s microphone setting. You can still type. |
| A call will not start | Check Nuance credits and any existing session. A balance below the requested session length may prevent startup. Test the agent separately in Agent Chat. |
| No delegation | Check **Mode**, the eligible agent count and any pending review. Test a direct message to the intended agent. |
| Mira knows the status but cannot quote a reply | Check **Sharing**. You can read the answer privately in Agent Chat without sharing it with the call. |
| An agent still shows **Working** | Inspect the conversation and Monitor for a pending approval, provider error or completed result before sending again. |

## How the demo was made

The film combines two recorded Nuance calls, desktop captures and an AI-generated host voice. The workshop is fictional. The three assignments and replies are from the app. The edit shortens waits, adds pointer highlights and uses a generated profile portrait based on Mira. The speaking video and voice come from the live sessions.

## Tools available to the call

**Chat only** exposes no Automnia tools. Selecting one agent limits assignments to that worker. Scheduling requires **All agents**.

| Tool | My model | All agents | Purpose |
| --- | --- | --- | --- |
| `workspace_status` | Yes | Yes | Check the coordinator, local time, available roles, activity and shared evidence. |
| `ask_model` | Yes | Yes | Ask the coordinator's own Agent Chat model to research, act or combine results. |
| `get_task_status` | Yes | Yes | Answer a progress question from the user. |
| `open_target` | Yes | Yes | Open a requested local file or web link subject to desktop permissions. |
| `list_workers` | | Yes | Discover eligible workers, including new recruits in all-workers mode. |
| `delegate_task` | | Yes | Assign work by ID or unambiguous name. Only successful, shared results from this call can be passed as sources. |
| `schedule_task` | | Yes | Schedule an explicit request once or on a recurring calendar. |

## How Mira takes turns

The card shows routine progress. Mira can group results that arrive close together and may wait up to five seconds for other assignments. A blocker can take the next available turn sooner. If you ask for status, the answer can include a pending update so you hear it once.

Nuance handles speech detection and interruptions. Automnia pauses spoken updates while you review an action. After a summary near the [call limit](https://docs.nuancelabs.ai/limits), Mira leaves space for you to respond. Speaking, typing or receiving new results can [resume the conversation](https://docs.nuancelabs.ai/talk).

## API references

The [API overview](https://docs.nuancelabs.ai/reference/api) lists token creation, conversation creation, state, event polling, abandonment, transcripts, active sessions, termination and usage. Automnia uses a desktop token exchange, the conversation lifecycle and the live data channel. It does not need to fetch stored transcripts for these updates.

See [configuration](https://docs.nuancelabs.ai/configure), [tools](https://docs.nuancelabs.ai/tools), [native tool rounds](https://docs.nuancelabs.ai/native-apps), [live controls](https://docs.nuancelabs.ai/talk), [conversation events](https://docs.nuancelabs.ai/follow), [limits](https://docs.nuancelabs.ai/limits) and [errors](https://docs.nuancelabs.ai/errors).
