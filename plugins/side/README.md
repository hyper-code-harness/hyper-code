# side — ask aside

Ask a question about the current chat without disturbing it.

- `/btw <question>` (or `/side <question>`) in the message box.
- Select text in an agent reply → **Ask aside** — the selection is quoted, the question is "Explain this.".

A hidden fork of the chat (same history and model, none of its working state: no plan, goal, parked state or
delegation) answers in the background. It sees the main chat's compacted context and sends its exact system
prompt, so the answer reads the prompt cache instead of writing a new one. The answer appears in the main chat as a **btw** block that the main
agent never sees, and the fork is archived. The main agent keeps working while the question is answered.

Under the block:

- **Continue in chat** — the fork becomes an ordinary visible chat and opens.
- **Send to agent** — the question and the answer go to the main chat as a normal message.

`/fork [title]` (core) branches any chat into a visible chat and opens it.

Built only on core chat extension points (`docs/chat-extension-points.md`): `$command_side.ts`,
`$selection_aside.ts`, `POST /side/continue`, `POST /side/send`, and the core `btw` event card in
`agent.renderEventHtml`.

Tests: `bun test ./plugins/side` (test Postgres, no browser).
