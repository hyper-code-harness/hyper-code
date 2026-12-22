# side

An official Hyper Code plugin for side chats: ask a "by the way" question without disturbing the main
conversation.

## User interface

- `/side <question>` or `/btw <question>` in the message box opens a side chat on the canvas beside the chat.
- Select text in an agent reply and press **Ask aside**: a side chat opens with the selection quoted.
- Chat panel → **Side chats**: reopen a side chat or start a new one.

## How it works

A side chat is a hidden fork of the host chat (`session.fork`, `visibility: "hidden"`). It sees the transcript
and the model, but none of the host's working state — no plan, goal, parked state or delegation. Side chats
started from inside a side chat open beside the same host. The plugin owns no tables: side chats are ordinary
agents marked with `scratchpad.side = { hostId, sourceId, quote?, messageIdx?, createdAt }`.

Built only on core chat extension points (`docs/chat-extension-points.md`): `$command_side.ts`,
`$selection_aside.ts`, `$chatcard_sides.ts`, `$canvas_chat.ts` and `POST /side/open`.

## Tests

`bun test ./plugins/side` (test Postgres, no browser).
