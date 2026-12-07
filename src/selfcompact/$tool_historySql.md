---
optIn: true
description: >-
  Self-compaction: one read-only SELECT over your own history. Views: my_messages(idx, role, type, tool, args, size,
  ts, author, folded, content) — your whole line, folded and compacted-away rows included; my_cleanups(id, reason,
  status, before_tokens, after_tokens, created_at, finished_at, undone, note, folds). snippet(content, term, width) cuts
  text around a hit. Long values are cut; full text through recall("#idx"). Nothing else is readable.
promptSnippet: "SELECT over your own history (my_messages, my_cleanups)"
parameters:
  type: object
  properties:
    sql:
      type: string
      description: >-
        One SELECT, e.g. select idx, tool, size from my_messages where role = 'tool' order by size desc limit 10;
        select idx, snippet(content, 'timeout', 120) from my_messages where content ilike '%timeout%' order by idx.
        For ranked full-text search use recall("words") instead.
    maxRows:
      type: integer
      description: Row limit, default 50, at most 500.
  required: [sql]
  additionalProperties: false
---
