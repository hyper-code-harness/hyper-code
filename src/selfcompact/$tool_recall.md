---
optIn: true
description: >-
  Self-compaction: read anything from your own history, including folded and compacted-away rows. One query string:
  "#44" a step whole, "#44:2000" from character 2000, "#13-#40" table of contents of a range, "cl-7" what a cleanup
  did, any other text searches your whole history and returns short hit lines.
promptSnippet: "read back any step of your own history by #idx, range, cleanup id or search"
parameters:
  type: object
  properties:
    query:
      type: string
      description: '"#idx", "#idx:offset", "#from-#to", "cl-<id>", or text to search.'
  required: [query]
  additionalProperties: false
---
