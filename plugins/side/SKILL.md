# Ask aside (btw)

A side question answered by a hidden fork of the chat; the answer shows up in the chat as a `btw` block that is
not part of the main agent's context. The fork is archived after it answers.

## Use

- `/btw <question>` or `/side <question>` in the message box.
- Select text in an agent reply → **Ask aside**.
- Block buttons: **Continue in chat** (the fork becomes a visible chat) and **Send to agent** (question + answer
  go to the main chat as a message).
- `/fork [title]` (core) branches the chat itself into a visible chat.

## Functions

- `ctx.fns.side.ask({ agentId, question?, quote?, messageIdx?, wait? })` → `{ sideId, hostId, eventIdx }`
  (`messageIdx` is the quoted message; it is stored on the block as `quoteIdx`)
- `ctx.fns.side.answer({ sideId })` → `{ status, answer, error? }` (called by `ask`)
- `ctx.fns.side.continue({ sideId })` → `{ agentId }`
- `ctx.fns.side.send({ sideId })` → `{ agentId, messageIdx }`

Built on the core chat extension points: `$command_side.ts` (`/side`, alias `/btw`), `$selection_aside.ts`,
`POST /side/continue`, `POST /side/send`; the `btw` event card lives in `agent.renderEventHtml`.

The fork sees the main chat's compacted context and sends its exact system prompt, so the answer reads the
prompt cache. Event: `{ type: "btw", sideId, question, quote?, quoteIdx?, status, answer?, error? }` on the main
chat. Details: `docs/chat-extension-points.md`.
