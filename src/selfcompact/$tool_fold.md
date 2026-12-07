---
optIn: true
description: >-
  Self-compaction: fold a finished piece of your own context (#from–#to) into a lesson. The rows stay in the
  transcript and come back with recall; from the next request the piece reads as your lesson. You decide when —
  folding is never required, keeping is a fine answer.
promptSnippet: "fold a finished piece of your context into a lesson (self-compaction)"
promptGuidelines:
  - "Self-compaction is on: you see [#idx · size] on tool results, [#idx] on incoming messages and a [context] line with this run's growth and the window left. When a piece of work is finished and its raw output is no longer needed, fold it: fold({ from, to?, lesson, constraints? }). Fold a single large result too (from = to)."
  - "Write the lesson so you can continue without the originals: results, decisions, what changed in the world (files, commits, database writes, messages sent) when it matters later. Put the person's requests and limits from inside the piece into constraints."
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
    lesson:
      type: string
      description: What to keep from the piece. Results, decisions, what changed in the world.
    constraints:
      type: string
      description: The person's requests and limits from inside the piece that must keep applying.
    unverified:
      type: string
      description: Claims in the lesson that were not checked.
  required: [from, lesson]
  additionalProperties: false
---
Refused, with the reason and nothing changed, when the lesson is empty, the range overlaps a fold, it would cut a tool
call from its result, it contains the person's newest unanswered message, or it saves under 1K tokens.
