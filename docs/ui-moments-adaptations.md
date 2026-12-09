# UI Moments adaptations

These are interaction adaptations for existing Automnia controls, not 50 separate gallery components. The source is [UI Moments](https://github.com/guanmo-ai/ui-moments), revision `a82d4693aa965034e676f0abf3bd4fcbdac8243c`; its MIT license is in `THIRD_PARTY_UI_MOMENTS.txt`. Selection, progress and action feedback use the real application state.

The following 50 control targets are covered by the workspace pass:

1. Recruit navigation action — press feedback and navigation transition.
2. Workspace navigation — selected indicator.
3. Agents navigation — selected indicator.
4. Monitor navigation — selected indicator.
5. Plugins navigation — selected indicator.
6. Settings navigation — selected indicator.
7. Help navigation action — press feedback and navigation transition.
8. Monitor tabs — selected indicator.
9. Recruit file tabs — selected indicator.
10. Recruit template categories — selected indicator.
11. Recruit persona-detail choices — selected indicator.
12. Model catalog filters — selected indicator.
13. Model provider filters — selected indicator.
14. Plugin filters — selected indicator and pressed state semantics.
15. Settings segmented choices — selected indicator.
16. Mission templates — selection outline.
17. Mission collaboration choices — selection outline.
18. Mission type choices — selection outline.
19. Mission duration choices — selection outline.
20. Recruit template cards — selection outline.
21. Recruit behavior cards — selection outline.
22. Model result rows — selection outline.
23. Bookmark cards — hover and focus outline.
24. Recruit template search — focus boundary.
25. Model search — focus boundary.
26. Plugin search — focus boundary.
27. Settings search — focus boundary.
28. Help composer — focus boundary.
29. Agent Chat composer — focus boundary.
30. Saved-team name field — focus boundary.
31. Recruit capabilities — checked treatment.
32. Recruit capabilities — visible keyboard focus.
33. Recruit setup steps — completed-step indicator.
34. Mission readiness checklist — ready-state mark.
35. Mission readiness and tuning meters — value transition.
36. Mission tuning sliders — focus halo.
37. Recruit persona slider — focus halo.
38. Agent Chat send — paper-plane hover and press.
39. Help send — paper-plane hover and press.
40. Agent Chat microphone — press feedback.
41. Agent Chat jump to latest — press feedback.
42. Agent add/remove action — press feedback.
43. Agent Chat launch action — press feedback.
44. Active-party actions — press feedback.
45. Mission launch action — press feedback.
46. Plugin setup — press feedback.
47. Plugin sync — press feedback.
48. Plugin start/stop — press feedback.
49. Plugin management — press and expanded-state feedback.
50. Monitor Doctor — press feedback.

Additional controls share the same action feedback. The earlier settings-switch and chat-copy adaptations remain in `168-ui-moments.css`. Both the app's reduced-motion setting and the operating system preference suppress the new transitions.
