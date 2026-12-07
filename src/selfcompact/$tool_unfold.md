---
optIn: true
description: >-
  Self-compaction: bring a folded piece of your context back in full — "#13-#40", "#44" or a whole cleanup "cl-7".
  From the next request you see the originals again. Use when you need to work with the details, not just read them
  once (for that, recall is cheaper).
promptSnippet: "bring a folded piece back in full"
parameters:
  type: object
  properties:
    target:
      type: string
      description: '"#from-#to", "#idx" or "cl-<id>".'
  required: [target]
  additionalProperties: false
---
