---
optIn: true
description: >-
  Self-compaction: fold a finished piece of your own context (#from–#to) into a summary. The rows stay in the
  transcript and come back with recall; from the next request the piece reads as your summary. You decide when —
  folding is never required, keeping is a fine answer.
promptSnippet: "fold a finished piece of your context into a summary (self-compaction)"
promptGuidelines:
  - "Self-compaction is on: you see [#idx · size] on tool results, [#idx] on incoming messages and a [context] line with this run's growth and the window left. When a piece of work is finished and its raw output is no longer needed, fold it: fold({ from, to?, summary, constraints? }). Fold a single large tool result too (from = to = its idx): only its text is replaced, the call stays."
  - "Write the summary so you can continue without the originals: results, decisions, what changed in the world (files, commits, database writes, messages sent) when it matters later. Put the person's requests and limits from inside the piece into constraints."
  - "For your own context use fold, recall and memory.write — not agent.compact, which is for other purposes."
parameters:
  type: object
  properties:
    from:
      description: First idx of the piece, or "turn" (everything since the person's latest message) or "task" (since the active plan task started).
      anyOf: [{ type: integer }, { type: string, enum: [turn, task] }]
    to:
      type: integer
      description: Last idx of the piece. Default — the last closed step.
    summary:
      type: string
      description: >-
        REPLACES the piece in your context: from the next request on you see only this text instead of #from–#to, so
        write it to continue from. Results, decisions, open questions, what changed in the world (files, commits, DB
        writes, messages sent) and where the sources are (paths, URLs, #idx).
    lesson:
      type: string
      description: >-
        Optional. Only a transferable takeaway — a pitfall, a rule — not a repeat of the summary. Shown with the fold;
        for knowledge later sessions or other agents need, use memory.write as well.
    constraints:
      type: string
      description: The person's requests and limits from inside the piece that must keep applying.
    unverified:
      type: string
      description: Claims in the summary that were not checked.
  required: [from, summary]
  additionalProperties: false
---
Refused, with the reason and nothing changed, when the summary is empty, the range overlaps a fold, it would cut a tool
call from its result, it contains the person's newest unanswered message, or it saves under 1K tokens.
