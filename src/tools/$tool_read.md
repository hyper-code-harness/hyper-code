---
description: >-
  Read a file, optionally a line range. With hashline the lines come back prefixed with stable
  anchors — read that way when you intend to edit the file afterwards. An image path (.png, .jpg,
  .jpeg, .gif, .webp) returns the picture itself, so you can look at screenshots.
marker: read
promptSnippet: "read files, whole or by line range"
promptGuidelines:
  - "Read a file in hashline mode before editing it — an edit addresses anchors, not line numbers."
  - "To look at a screenshot or any image, read its path: the image is attached to the result and you see it."
parameters:
  type: object
  properties:
    host:
      type: string
      description: "SSH server alias from ~/.ssh/config (list: ctx.fns.remote.servers({})), or \"local\". Omit to act in the agent workspace — local, or remote when the workspace has a host. On the workspace host relative paths resolve against the workspace dir; on other hosts against the remote home."
    path:
      type: string
      description: "File path, relative to the workspace or absolute."
    startLine:
      type: integer
      description: "First line to return (1-based)."
    endLine:
      type: integer
      description: "Last line to return, inclusive."
    maxLines:
      type: integer
      description: "Cap on the number of lines returned."
    hashline:
      type: boolean
      description: "Return anchored lines, ready for edit."
    size:
      type: integer
      minimum: 50
      maximum: 4000
      description: "Images only: longest side of the picture to show, in pixels. An image costs about width*height/784 tokens in every later request, so ask for no more than you need; 1200 is enough for a layout."
    crop:
      type: object
      description: "Images only: show just this part, in pixels of the original, or of a smaller copy named by `of`. Use it for small text and details; combine with size for a large part."
      properties:
        x: { type: integer, minimum: 0 }
        y: { type: integer, minimum: 0 }
        width: { type: integer, minimum: 1 }
        height: { type: integer, minimum: 1 }
        of: { type: integer, minimum: 50, description: "Longest side of the copy these numbers were measured on: 400 for the thumbnail of an attached image, or the size you opened it with." }
      required: [x, y, width, height]
      additionalProperties: false
  required: [path]
  additionalProperties: false
---
### `§read`

Two body forms are supported.

Shorthand body:
    src/foo.ts

Structured body:
    path: src/foo.ts
    startLine: 120
    endLine: 180

or:
    path: src/foo.ts
    maxLines: 80

Structured keys:
- `path` — required
- `startLine` — optional, 1-based
- `endLine` — optional, inclusive
- `maxLines` — optional cap on returned lines

Rules:
- If the body is a single line with no `:`, it is treated as the path shorthand.
- If the body contains `key: value` lines, it is treated as a structured read request.
- For plain `§read`, line options return only that slice as plain text.
- Any unknown key is an error, so a typo surfaces instead of becoming part of the path.

Result:
    §result:read:src/foo.ts
    ...raw file text...

If you use a structured body, the result header echoes the original body verbatim after `§result:read:`.

### `§read:hashline`

Same body rules. Result rows carry an anchor per line:

    §result:read:hashline:src/foo.ts
    11a|first line
    22b|second line

Use this before `§edit` — the anchors are what an edit addresses.
