# Chat extension points

What a plugin can add to the chat without touching the core: header parts (`$chatbadge_`, `$chatbutton_`,
`$chatcard_`, `$chattool_`, see `src/chat/register.ts`) and the three points below — slash commands, actions on
selected text and actions on a message — plus the fork rule they rely on. Each is a `$<kind>_<name>.ts` file
in a module's `src/<module>/` folder, loaded by a `$loader_<kind>.ts` in the core and registered under the id
`<module>.<name>`, so two plugins never shadow each other.

A complete example is `plugins/side` (ask aside: `/btw` and `/side`, "Ask aside" on selected text; a hidden
fork of the chat answers and the answer appears in the chat as a `btw` block outside the agent's context).

## Fork: a child starts clean

`session.fork({ id, title?, offset?, visibility?, withPlan? })` gives the child the parent's transcript up to
`offset` and its **knowledge**, never its **work in progress**.

| copied | not copied |
|---|---|
| `compaction`, `selfCompaction`, `worldState`, `workspaceInstructions`, agent notes and other plain keys | `plan`, `planHistory`, `goal`, `goalSidecar`, `parked`, `delegation`, `delegateTask`, `sharedAgentTask`, `sleepFor`, `side`, `knowledgeSidecarFor`, `goalSidecarFor`, `activeStatusLine`, legacy `results` / `resultSeq` |

The list lives in one place, `NOT_INHERITED` in `src/session/fork.ts`. A fork that copied the plan would see an
active task and run it on its own (the plan reminder, `docs/plan-reminders.md`, makes sure of that), so a side
chat or a sidecar would start doing the parent's work. `withPlan: true` copies the plan **paused**
(`pausedAt`, `pauseReason: "fork"`): visible, editable, started only by a person's Continue.

Callers that used to strip state by hand (`agent.delegate`, `agent.delegateTask`, `agent.sleepTurn`,
`agent.updateGoalSidecar`, `knowledge.updateSidecar`, `sharedAgent.delegate`, `POST /agent/:id/fork`) rely on
this rule and only add their own marker.

**What a fork sees and sends.** The child must look to the model exactly like its parent at the fork point, so a
side question costs a prompt-cache read, not a new 600K-token write:

- **Context.** A fork without its own compaction uses its parent's *projection* — the parent's folds and
  compaction checkpoint applied, recursively up the chain — cut at the fork point, then its own rows with its own
  folds (`agent.contextProjection`). Without this a fork of a long self-compacted chat replays the parent's raw
  history and overflows the window.
- **System prompt.** Byte for byte the parent's: `session.fork` copies the parent's `meta` and project, the canvas
  section is dropped only for team members and their forks, and self-compaction settings and folds are looked up
  along `agent.promptLineage` (the chat itself, then its parents up to a team member).
- **`/fork [title]`** (core command, `src/agent/$command_fork.ts`) branches the current chat into an ordinary
  visible chat and opens it.

## `$command_<name>.ts` — `/name` in the message box

```ts
// plugins/side/src/side/$command_side.ts
export default {
    description: "Ask a question in a side chat that sees this conversation",
    hint: "<question>",
    aliases: ["btw"],
    order: 50,
    run: async (ctx: Context, session: Session | null, input: types.chat.CommandInput) => {
        await ctx.fns.side.ask({ agentId: input.agentId, question: input.args });
        return {};
    },
};
```

- **Suggestions.** Typing `/` at the start of the message lists commands and the agent's skills together
  (`GET /chat/commands?agent=<id>`); a command shows `name`, `hint` and `description`. Each alias is listed too, as its
  own row pointing at the command (`aliasOf`), so `/btw` is found by typing `/b`.
- **Dispatch.** `agent.submitMessage` checks the text before it writes anything: `/name args` with a registered
  name or alias runs `run` instead of sending a message. Only a person's message from the composer (or the mobile
  API) is a command; an agent message, a job result or a plan nudge that starts with `/` is plain text.
- **Input.** `{ agentId, name, args, text, requestId }` (`types.chat.CommandInput`). `args` is everything after the name, trimmed.
- **Result.** `{ notice?, canvas?, message? }` (`types.chat.CommandResult`) — a toast, a canvas tab to open, or a text to post to the
  agent after all (a command may rewrite the message). Nothing is written to the transcript unless `message`
  says so.
- **Idempotency.** The composer's `requestId` is the key: a repeated submit with the same id returns the first
  result and does not run `run` twice.
- **Clashes.** A command wins over a skill of the same name; the clash is logged once per load. An unknown `/x`
  goes to the agent as text, as today. Built-ins keep working: `/selfcompact` becomes the core's own
  `$command_selfcompact.ts`.

## `$selection_<name>.ts` — actions on selected text

```ts
// src/chat/$selection_quote.ts
export default {
    label: "Quote",
    icon: "quotes",
    order: 10,
    run: async (_ctx, _session, input: types.chat.ChatActionInput) => ({ composer: { insert: quote(input.text) } }),
} satisfies types.chat.ChatAction;
```

- **Where.** Selecting text inside one agent reply shows a small toolbar above the selection. The toolbar is
  rendered on the server with the chat page (`chat.selectionPanel`, a form posting to `POST /chat/action`); the
  chat client only places it, fills in the text and message index, and hides it on scroll, Escape or after a press.
  A selection across two messages, or in a person's message, shows nothing.
- **Input** (`types.chat.ChatActionInput`): `{ kind: "selection", agentId, messageIdx, text, requestId }`. `text`
  is the selection as plain text, at most 16 KB.
- **Result** (`types.chat.ChatActionResult`): `{ composer?: { insert }, clipboard?, canvas?, notice? }` — text
  for the message box (at the caret), text for the clipboard, a canvas tab to open, a toast.
- **Built-in.** `Quote` puts `> …` lines into the message box with a blank line after them.

## `$messageaction_<name>.ts` — actions on a message

```ts
// plugins/x/src/x/$messageaction_pin.ts
export default {
    label: "Pin",
    icon: "push-pin",
    roles: ["agent"],
    order: 20,
    run: async (ctx, _session, input: types.chat.ChatActionInput) => ({ notice: "Pinned" }),
} satisfies types.chat.ChatAction;
```

- **Where.** An extra item in the message's existing right-click menu, between "Copy text" and the delete items.
  `roles` limits which messages get it (`agent`, `user`; default both).
- **Input.** `{ kind: "messageaction", agentId, messageIdx, text, requestId }`. The browser sends only the index;
  the server reads the message's text.
- **Result.** Same as for selections.

## Feed blocks outside the model context

An agent's chat shows **events**; the model sees only **messages**. A plugin that wants something visible in the
chat but not in the agent's context appends an event to that chat (`session.appendEvent`) and updates it in place
(`session.replaceEventAt`); `agent.renderEventHtml` draws it. The `btw` block of `plugins/side` works this way:
an event `{ type: "btw", question, quote?, quoteIdx?, sideId, status: "pending" | "done" | "error", answer? }`
appended to the main chat, rendered as a card while the hidden fork answers (`ui.live` topic `btw:<sideId>`), then
replaced with the answer. The main agent never sees it unless the person presses **Send to agent**. Blocks without
a message index stay in the compact-context view of the chat (`agent.renderSleepContextHtml`).

## Shared rules

- **Trust.** A `run` executes on the server with the caller's session, behind the sign-in gate.
- **One round trip.** Every press is one `POST /chat/action` (form fields `kind, id, agentId, messageIdx, text,
  requestId`) sent by htmx. The answer is empty with `HX-Trigger` events: `hyper-chat-action` `{ agentId,
  composer, clipboard }`, which the chat tab of that agent applies, and `hyper-toast` for errors. No plugin ships
  browser code for these points.
- **Once.** A repeated `requestId` returns the first outcome without running again.
- **Errors.** A throw becomes a red toast with the message; nothing else changes.
- **Time.** `run` gets 30 s; longer work starts a job or an agent and returns at once.
- **Discovery.** `chat.listActions({ kind, role? })` lists what is installed, in order.

## Files

| file | role |
|---|---|
| `src/session/fork.ts` | `NOT_INHERITED`, `withPlan` |
| `src/chat/$loader_command.ts` + `registerCommands.ts` | register commands by name and alias in `ctx.state.chat.commands` |
| `src/chat/runCommand.ts` | runs one `/name args` (30 s, requestId once, notice/canvas/message) |
| `src/agent/$command_selfcompact.ts` | the core's own `/selfcompact` |
| `src/chat/$route_commands_GET.ts` | suggestions: commands + skills |
| `src/agent/submitMessage.ts` | dispatches `/name` before writing the message |
| `src/chat/$loader_selection.ts`, `$loader_messageaction.ts` + `registerActions.ts` | register actions in `ctx.state.chat.actions` |
| `src/chat/listActions.ts`, `runAction.ts` | list and run one action (30 s, requestId once) |
| `src/chat/$route_action_POST.ts` | `POST /chat/action` → `HX-Trigger` events |
| `src/chat/selectionPanel.ts`, `$selection_quote.ts` | the toolbar and the built-in Quote |
| `src/agent/renderEventHtml.ts` | message menu with plugin items |
| `src/agent/$script_chat.js` | suggestions, placing the toolbar, applying `hyper-chat-action` |
| `src/agent/contextProjection.ts` | a fork's model context: the parent's projection cut at the fork point |
| `src/agent/promptLineage.ts` | the chain whose settings and folds a fork's prompt uses |
| `src/agent/$command_fork.ts` | the core's own `/fork` |
| `src/agent/renderEventHtml.ts` (`btw`), `renderSleepContextHtml.ts` | feed blocks outside the model context |
