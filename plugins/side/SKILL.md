# Side chats

Ask a "by the way" question without disturbing the main conversation. A side chat is a hidden fork of the chat:
it sees the whole transcript and the model, but none of the chat's working state (no plan, goal or delegation),
stays out of the agents rail and opens as a tab on the canvas beside its host chat.

## How a person uses it

- `/side <question>` or `/btw <question>` in the message box — the side chat answers in a canvas tab; the main
  chat does not see the question. Without a question an empty side chat opens.
- Select text in an agent reply → **Ask aside** — a side chat opens with the selection quoted, waiting for a question.
- Chat panel (⋯ in the header) → **Side chats** — reopen one or start a new one.

## Functions

- `ctx.fns.side.start({ agentId, question?, quote?, messageIdx?, title? })` → `{ sideId, hostId, tabId, sent }`
- `ctx.fns.side.list({ agentId, limit? })` → side chats of a host, newest first

A side chat started from inside a side chat is forked from it but opens beside the same host chat.
Built on the core chat extension points: `$command_side.ts`, `$selection_aside.ts`, `$chatcard_sides.ts`,
`$canvas_chat.ts` (kind `side.chat`, args `{ sideId }`) — see docs/chat-extension-points.md.
