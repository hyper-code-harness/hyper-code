# Ask aside (btw)

A side question answered by a hidden fork of the chat; the answer shows up in the chat as a `btw` block that is
not part of the main agent's context. The fork is archived after it answers.

## Use

- `/btw <question>` or `/side <question>` in the message box.
- Select text in an agent reply → **Ask aside**.
- Block buttons: **Continue in chat** (the fork becomes a visible chat) and **Send to agent** (question + answer
  go to the main chat as a message).

## Functions

- `ctx.fns.side.ask({ agentId, question?, quote?, messageIdx?, wait? })` → `{ sideId, hostId, eventIdx }`
- `ctx.fns.side.answer({ sideId })` → `{ status, answer, error? }` (called by `ask`)
- `ctx.fns.side.continue({ sideId })` → `{ agentId }`
- `ctx.fns.side.send({ sideId })` → `{ agentId, messageIdx }`

Built on the core chat extension points: `$command_side.ts` (`/side`, alias `/btw`), `$selection_aside.ts`,
`POST /side/continue`, `POST /side/send`; the `btw` event card lives in `agent.renderEventHtml`.
