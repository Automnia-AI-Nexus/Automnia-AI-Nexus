# Meet Mira, your personal assistant

[Watch the 3:10 tutorial](https://automnia.app/#team-stories) · [Download the film](../infra/gcloud/shopify-theme/assets/an-mira.mp4) · [English captions](assets/academy/mira.vtt) · [Transcript](mira-transcript.md)

It’s Thursday afternoon. Friday’s workshop venue has canceled. You have 93 guests, 12 staff and $2,200 to find a new room. Can you get everyone to the right door by 8:30?

**Try it in chat.** If your agents are already set up, skip to [the team brief](#build-the-team) and use the [four prompts](../infra/gcloud/shopify-theme/assets/an-mira-workshop.txt). The live greeting is optional. You can run the whole venue exercise in Agent Chat.

[![Mira and the team in the workshop tutorial](../infra/gcloud/shopify-theme/assets/an-mira-poster.jpg)](https://automnia.app/#team-stories)

## Before you call

1. Open **Recruit** in the desktop app and find **Mira** under **Nuance Labs**. Enter your Nuance API key in the dedicated key field. **Get an API key** opens Nuance. Keep keys out of messages, live instructions and screenshots.
2. Choose a conversation style and facial expression, review the instructions and create the agent. Mira’s portrait appears by default. Choose **Change photo** to upload your own or **Use default** to restore it before creating the agent. To change the live face and voice, open **Agents → Edit → Profile → Character · face and voice**.
3. If you plan to speak, enable **Allow microphone**. Leave the camera off unless you want to share your video. For an existing agent, choose **Save Nuance settings** before starting a call. Saving changes ends an active call.
4. Check that each teammate can answer a short message in **Workspace**. Use any three eligible agents and substitute their names below. You can also divide the tasks between two agents.

Live calls use your Nuance balance for up to five minutes per call. Model work uses each agent’s configured provider or Automnia credits. Ordinary Agent Chat is available without starting a Nuance session.

## 0:09 · Choose who can help

Open **Agents** and choose **Live** on Mira’s card. Check the **Mode** menu before you start.

| Mode | When to use it |
| --- | --- |
| **All agents** | Delegate across the eligible roster, including new recruits, or request a schedule. The count depends on your roster. |
| **Single agent** | Pick one name to limit team assignments to that person. Check the ID if names repeat. |
| **My model** | Have Mira consult her own configured Agent Chat model. |
| **Chat only** | Talk with Mira without Automnia tools or delegation. |

![Mira in the Agent Registry with All agents selected](assets/academy/mira.png)

**Access** shows the current policy. **Ask first** presents a review before an action. Check the agent, task and scope before choosing **Approve** or **Decline**. **Full access · Auto** allows automatic actions. Each teammate still has its own permissions.

Before calling, open **Sharing**. **Follow team chats** lets Mira follow team activity. **Share reply excerpts and full workspace paths** gives her more context, including the words she needs to read a draft aloud. Select **Status only** by turning off that sharing option when the contents should stay out of the call.

## 0:25 · Start a conversation

Choose **Start call**, wait for **Live**, then turn on **Microphone** to speak. The microphone and camera start off even when allowed. You can also type first and choose **Call & send**. During a call, type a follow-up and choose **Send**.

> Hey Mira, I’m planning Friday’s design workshop. Can you help me check the numbers with the team?

The film moves from a recorded greeting to a separate team exercise in Agent Chat. End the call when you’re done speaking. Check for any work already in progress before sending a new brief.

## Build the team

At **0:47**, open **Workspace** and select Mira, Elena, Marcus and Sarah. Open **Teamwork → Team order** and move Mira to the top. Check the **Lead** label and choose **Parallel**. Each agent gets the shared brief, then the lead reviews the replies.

![Mira first in Team order with Parallel available in Teamwork](assets/academy/teamwork.png)

### 0:58 · Send one group brief

Confirm the four names above the composer. Replace them in this prompt if your roster differs.

> Friday's workshop venue cancelled. Choose the cheapest option that fits 93 guests + 12 staff under $2,200. Loft $1,700 for 112 seats minus 10 for the stage. Pier 120 seats, $1,500 rent + 20% on rent + $250 AV. Garden 110 seats, $2,150 all in. Elena check fit. Marcus audit costs. Sarah plan guest updates for 8:30 doors and 9 AM start. Mira compare risks and give a pick and backup after review. Under 60 words each. Draft only. No files, tools, messages or bookings.

Wait for the replies and the lead’s review. Select an agent’s name to read their reasoning. A **Working** indicator means that a reply is still in progress.

![Four agents working on the same brief in Parallel](assets/academy/working.png)

### 1:20 · Compare the quotes

| Room | Usable seats | Opening quote | What to verify |
| --- | ---: | ---: | --- |
| Loft | 102 | $1,700 | [Elena’s capacity check](assets/academy/elena.png) accounts for the stage. Three people would have no seat. |
| Pier | 120 | $2,050 | [Marcus’s cost check](assets/academy/marcus.png) applies the 20% fee to the $1,500 rent, then adds $250 for AV. |
| Garden | 110 | $2,150 | Five seats remain. Confirm that the price covers everything. |

Mira initially picks the Pier. It’s $100 cheaper than the Garden. She flags possible extra charges. Now test that recommendation.

### 2:06 · Give Marcus a new constraint

Select **Marcus** in Agent Chat. Check the recipient above the composer, then send the follow-up in the thread with his quote.

> Pier just added a mandatory $250 security fee on top of your quote. Recheck the total against our cap and compare Garden. Give me two short lines. No tools or actions.

The Pier now costs $2,300. That’s $100 over budget and $150 more than the Garden. [Read Marcus’s revised quote](assets/academy/revised.png).

### 2:31 · Ask Sarah to plan for a missed message

Open **Sarah** and send the new address. The street and venues in this exercise are fictional.

> Prepare drafts for the Garden, 14 Willow Lane, east entrance. Friday, doors 8:30 AM, workshop 9 AM. Guest SMS under 140 characters. Then three short timed staff tasks with owners, including someone redirecting guests at the old venue. No budget in the SMS. No tools or sending.

![Sarah’s guest message and proposed staff assignments](assets/academy/staff.png)

Check the address, east entrance, 8:30 doors and 9:00 start. Verify the actual message length before using a channel with a limit. Sarah suggests a greeter at the old venue from 8:00 and a check-in lead and AV lead at the Garden from 8:15. Confirm real staff availability before treating those roles as assigned.

### 2:50 · Ask Mira for a decision

Open **Mira**. Include the revised numbers from Marcus’s separate conversation so she has the current quote.

> Pier now costs $2,300. Garden is $2,150 for 110 with 105 expected. The east entrance is planned. Give a two-line go or hold decision. Include what must be confirmed before booking and before notifying guests. Draft only, no tools.

![Mira reviews the Garden booking and the guest update in Agent Chat](assets/readme/automnia-agent-chat.png)

**Before booking**, verify that the $2,150 contract covers all 105 people and includes weather protection. **Before notifying guests**, confirm the booking and make sure the east entrance will be open, signed and staffed. The exercise ends with drafts.

### Try one more change

Six more guests register. Ask Mira to check the same quotes again. With 111 people, neither the Loft nor the Garden fits, and the Pier exceeds the budget. Ask which constraint would have to change before you could proceed.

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

The workshop is fictional. The film pairs Mira’s greeting from a recorded Nuance call with a separate run in the desktop app. The venue comparisons, follow-ups and final review were captured in Agent Chat. A generated female voice narrates the walkthrough. The edit shortens waits, adds pointer highlights and uses a generated profile portrait based on Mira. No reservations or guest messages were sent.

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
