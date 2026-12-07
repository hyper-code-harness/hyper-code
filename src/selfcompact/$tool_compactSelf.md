---
optIn: true
description: >-
  Self-compaction: hand your whole context over as a stage summary you write — everything since your last fold up to
  the person's newest message becomes { state, next }. Use at a stage boundary (a task done, a new one starting) or
  when the context is near its limit. keep lists indices to keep verbatim (tool pairs stay whole). Everything stays
  recallable.
promptSnippet: "hand the whole context over as a stage summary (self-compaction)"
parameters:
  type: object
  properties:
    state:
      type: string
      description: Where things stand — results, decisions, what changed in the world (files, commits, DB writes, messages sent).
    next:
      type: string
      description: What comes next.
    keep:
      type: array
      items: { type: integer }
      description: Indices to keep verbatim.
    constraints:
      type: string
      description: The person's requests and limits that must keep applying.
  required: [state]
  additionalProperties: false
---
