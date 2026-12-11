# GMAIL-IA-03D.1

Read-only production baseline: one pilot in labeling, 30 items, 30 labeled, zero predictions. No data changes authorized. No real examples in this public repository.

C01–C04: contextual masking, kilometer addresses, commercial reference preservation and HTML residue cleanup. Rules are heuristic, not a guarantee. C05–C07: blind inbox, explicit selection, existing labels preserved, review each masked conversation before transmission. Bulk writes use existing label RPC one by one; partial successes survive retry. No schema changes. Review confirmations are local to the session and must be repeated on reload. A separate server secret ROMAX_AI_SHADOW_SEND_ENABLED defaults to off; only authorize after privacy QA. The existing production version is unchanged; keep Gemini unused until release authorization. C08: synthetic regression and CI; verify all 30 labels remain intact after eventual deployment. No merge or production deployment in this increment.

Pilot labels were assisted by ChatGPT and confirmed by operator; independent commercial review is recommended before treating them as ground truth. Holdout 300 must not be used for prompt tuning. Review must cover actual outbound payload: current Gmail refetch may differ from preview, so do not activate send until this is validated or bound to a reviewed snapshot.
