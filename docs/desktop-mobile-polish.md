# Desktop and mobile workspace refinements

Open **Agent Chat → Recent → Clear all conversations…** to clear the library. The same action is available when the menu reads Pinned, Unread or Archived. It still requires confirmation and applies to the whole library. For a single conversation, use **… → Delete chat** on that row.

## 50 other interface changes

### Chat history

1. New chat has its own full-width area alongside search and collapse.
2. A single menu shows the selected history view with a check mark.
3. The history count sits beside the view selector.
4. Agents and Teams have separate counts and section headings.
5. Larger round portraits anchor each group, with overlapping faces for teams.
6. A vertical guide connects each agent to their conversations.
7. Each saved conversation can show a reply preview beneath its title.
8. A colored marker and a tinted row identify the current chat.
9. Row options fade in for pointer users and stay visible on touch screens.
10. Search uses the sidebar width and a visible keyboard focus outline.
11. Narrow rows reserve space for actions before truncating the subject.
12. Wide sidebars show timestamps in the action area until the pointer enters.

### Phone navigation and chat

13. All workspaces share a navigation drawer so content can use the screen width.
14. Navigation rows show names beside the icons.
15. An Automnia header and close control mark the top of the drawer.
16. The usage ring has a visible remaining credit count in the drawer.
17. Each workspace header offers a menu button in the same position.
18. The phone chat header gives history its own clock button.
19. The recipient subtitle shows the model or the current connection issue.
20. Larger header controls make it easier to open the right panel.
21. The chat actions panel scrolls independently on short screens.
22. The history drawer has a rounded edge, shaded backdrop and safe-area padding.
23. History uses larger row text and a 16px search input on phones.
24. The Worked heading has a larger touch target.
25. The composer clears the bottom safe area and uses larger message text.
26. Send and voice controls have larger touch targets.

### Chat and agents

27. Selected profiles have a soft fill and an outline.
28. The profile strip uses a thin scrollbar and adds scroll padding near the edges.
29. Recipient chips use a quieter surface with circular portraits.
30. User messages wrap long strings inside asymmetrical bubbles.
31. Agent names have stronger emphasis than role descriptions.
32. Reply times use aligned digits for easier scanning.
33. The composer highlights its border when the text area has focus.
34. The enabled send button has a circular accent fill.
35. Registry paging and filtering controls share a consistent shape and border.
36. Saved teams show member names and identify unavailable members.
37. On phones, saved team actions sit below the roster in a two-column row.

### Missions, Monitor, Plugins and Settings

38. The mobile mission header removes a duplicate heading to make room for actions.
39. Mission template headings wrap above their controls on small screens.
40. Selected mission templates and configuration options use matching highlights.
41. Mobile mission inputs and template tiles have more room for tapping.
42. Monitor tabs share a recessed strip with a distinct active state.
43. Mobile Monitor tools wrap below the horizontally scrollable tabs.
44. Performance figures use aligned digits and a consistent panel treatment.
45. Expanded agent reports highlight their summary and separate the detail rows.
46. Performance filters expand to the available width on phones.
47. Plugin rows use a softer surface with more space between description lines.
48. Settings search uses one background and a single focus outline.
49. The phone Settings toolbar puts the category selector and search side by side.
50. Mobile dictation choices stack vertically so the service descriptions fit.

## 20 logic fixes

| # | Failure case | Corrected behavior |
| --- | --- | --- |
| 1 | Duplicate or empty preset IDs | Reject ambiguous entries when loading the team library. |
| 2 | A saved roster contains blanks or duplicate members | Exclude the malformed roster from selection. |
| 3 | Another window saved teams while a dialog was open | Refresh on storage changes and check the stored snapshot before writing. |
| 4 | A damaged team library looks empty | Refuse to overwrite unreadable entries on save. |
| 5 | A team change lands during mission startup | Block team resets and loads during launch as well as execution. |
| 6 | A selected team disappears before scheduling | Require a valid team selection and recheck the roster at submission. |
| 7 | The user clears the future start field | Treat the field as incomplete and keep the launch disabled. |
| 8 | An impossible date rolls over into a different day or hour | Check that parsing preserves the selected local value. |
| 9 | A chosen time passes before launch | Revalidate the clock at submission. |
| 10 | The user clears the interval and switches to instant mode | Supply a valid cadence independent of the hidden field. |
| 11 | Newly added agents are absent from a saved execution order | Include them when moving agents up or down. |
| 12 | Mixed UTC offsets misorder chats and unread markers | Compare instants instead of sorting date strings. |
| 13 | Late events replace newer conversation metadata | Keep the latest title, source and team selection. |
| 14 | A blank recovery event replaces a saved answer | Retain the available text in storage and in the merged view. |
| 15 | An agent was removed or renamed | Match the member names recorded in the conversation during search. |
| 16 | A long pasted attachment hides the request | Locate the request section before applying the title size limit. |
| 17 | An export includes control characters or a split emoji in its filename | Strip invalid controls and truncate on code point boundaries. |
| 18 | Different runs reuse the same event or tool IDs | Separate their worked steps in the timeline, counts and archive. |
| 19 | A sparse performance update omits recorded timing or model data | Retain prior observations, including a zero queue time. |
| 20 | A malformed timestamp enters the performance report | Skip the invalid sample before charting. |

## Performance and verification

Unchanged history rows reuse their rendered content during streaming. The performance view reuses the merged archive when only the display clock changes. The activity archive accounts for the separators in its storage budget.

The focused regressions are in `tests/workspacePolish.test.ts`. The isolated Electron scenario in `scripts/lib/chat-history-smoke.cjs` exercises navigation, team selection, scheduling, transcript recovery, search, deletion and a 125-message database upgrade using generated data.
