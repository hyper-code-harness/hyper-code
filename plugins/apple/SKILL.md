---
name: apple
description: "Read local Apple data on this Mac through the read-only loopback apple-bridge service (Messages, OTP codes, Contacts, Calls, Calendar, Reminders, Notes, Safari, Photos metadata, Voice Memos, Screen Time, Mail) and run safe write actions (send Messages, create/complete Reminders, create Calendar events and Notes) via AppleScript."
---

# Apple — local Mac data

Read what the Mac already knows — SMS/iMessage and one-time codes, contacts, calls, local calendars and
reminders, notes, Safari history, photo metadata, voice memos, app usage and Apple Mail headers — and
perform safe write actions through the macOS apps themselves (send Messages, create/complete Reminders,
create Calendar events and Notes). Nothing ever writes directly to SQLite databases or deletes data.

## When to use

- "Send a message / SMS to X" → `apple.sendMessage({ to, text, confirm: true })` (without `confirm: true`, refuses as a safety guard)
- "Remind me to…" / "Mark reminder done" → `apple.createReminder` / `apple.completeReminder`
- "Add an event to my local Apple Calendar" → `apple.createCalendarEvent`
- "Save a note in Apple Notes" → `apple.createNote`

- "Which code did the bank send?" → `apple.codes({ since: "15m" })`
- "What did X write me?" → `apple.chats({ q: "X" })`, then `apple.recentMessages({ chatId })`
- "Find the message about Y" → `apple.searchMessages({ q: "Y" })`
- "Who called me / missed calls" → `apple.calls({ missed: true })`
- "Whose number is this?" → `apple.resolveContacts({ handles: ["+351…"] })`
- "Where was I on date D?" → `apple.photos({ from, to })` (GPS of photos)
- Google Calendar and Gmail have their own `google` plugin; use `apple.calendarEvents` / `apple.mail` only
  for calendars and mail accounts that live in the Mac apps.

Start with `apple.health({})` when something fails: it tells which source is readable and why not.

## How it works

```
Hyper (apple.* functions) ──HTTP GET + Bearer──▶ apple-bridge (127.0.0.1:47823) ──read-only──▶ ~/Library/… SQLite
```

- **apple-bridge** (`service/`) — a small Bun program compiled into one binary `~/.hyper/bin/apple-bridge`.
  It is the **only** process with macOS Full Disk Access — never bun, hyperd or Hyper itself. At start it
  re-spawns itself with TCC responsibility disclaimed (`service/src/disclaim.ts`), so macOS checks the
  binary's own permission, not that of its parent (hyperd → bun).
- **plugin** `apple.*` (`src/apple/`) — thin typed functions; `apple.request` is the transport (base URL from
  setting `apple.baseUrl`, token from `secret://apple/bridge-token`).
- Runs as hyperd unit `apple-bridge` (`ctx.fns.hyperd.status/restart/logs({ name: "apple-bridge" })`).

## Privacy

- **Read-only.** GET endpoints only: nothing is sent, written, marked read or deleted. SQLite is opened
  read-only; when an app holds a lock, a temporary snapshot (db + WAL) is read and deleted at once.
- **Loopback only** (`127.0.0.1`), every request needs `Authorization: Bearer <token>`; the unit file holding
  the token is `0600`.
- **Nothing is stored**: no cache, no database, no content in logs (errors only).
- Photos: metadata only, never image bytes. Mail: headers only, never bodies. Locked notes are skipped.
- Tests use synthetic fixtures only; no real messages or contacts in git.

## Setup (once per Mac)

1. Build and sign the binary:
   ```bash
   cd plugins/apple/service && bun run build
   codesign -s - -f --identifier xyz.hyper.apple-bridge ~/.hyper/bin/apple-bridge
   ```
2. Token: `ctx.fns.secrets.set({ ref: "secret://apple/bridge-token", value: crypto.randomUUID() + crypto.randomUUID() })`.
3. Unit `~/.hyper/units/apple-bridge.yaml` (`chmod 600`), then `ctx.fns.hyperd.reload({})`:
   ```yaml
   kind: service
   cmd: ["/Users/<you>/.hyper/bin/apple-bridge"]
   cwd: /Users/<you>
   env: { APPLE_BRIDGE_PORT: "47823", APPLE_BRIDGE_TZ: "Europe/Lisbon", APPLE_BRIDGE_TOKEN: "<same token>" }
   ready: { tcp: 47823 }
   restart: { policy: on-failure, backoffMs: [1000, 30000], maxRestarts: 10 }
   stop: { signal: SIGTERM, timeoutMs: 5000 }
   ```
4. **Full Disk Access** for the binary: System Settings → Privacy & Security → Full Disk Access → «+» →
   ⌘⇧G → `~/.hyper/bin/apple-bridge` → Open → switch on. Shortcut:
   `open "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"` (or drag the binary from
   Finder: `open -R ~/.hyper/bin/apple-bridge`).
5. `ctx.fns.hyperd.restart({ name: "apple-bridge" })` and check `ctx.fns.apple.health({})`.

Full Disk Access covers every source (they are files), no separate Calendar/Photos prompts. **After a rebuild**
the code hash changes and macOS may stop honouring the grant: switch the entry off and on, or re-add it.

## Functions

| function | source | returns |
|---|---|---|
| `apple.health({})` | — | bridge up, `fullDiskAccess`, per source `ok` · `no-fda` · `no-permission` · `not-used` · `not-available` |
| `apple.recentMessages({ since, limit, chatId, handle, fromMe })` | `~/Library/Messages/chat.db` | iMessage/SMS/RCS newest first; text from `attributedBody` when `text` is NULL; sender names from Contacts |
| `apple.searchMessages({ q, since, limit })` | chat.db | substring search (default last 365 days) |
| `apple.chats({ q, limit })` | chat.db | conversations, participants, last activity |
| `apple.codes({ since, limit })` | chat.db | one-time codes from incoming messages with sender (default last day) |
| `apple.searchContacts({ q, limit })` | `AddressBook/Sources/*/AddressBook-v22.abcddb` | name / organization / phones / emails |
| `apple.resolveContacts({ handles })` | AddressBook | phone or email → name |
| `apple.calls({ since, limit, missed, q })` | `CallHistoryDB/CallHistory.storedata` | phone and FaceTime calls |
| `apple.calendarEvents({ from, to, q, calendar, limit })` | `group.com.apple.calendar/Calendar.sqlitedb` | events of local / iCloud / Exchange / subscribed calendars |
| `apple.reminders({ completed, q, limit })` | `group.com.apple.reminders/…/Data-*.sqlite` | reminders by due date |
| `apple.notes({ q, folder, limit })`, `apple.note({ id })` | `group.com.apple.notes/NoteStore.sqlite` | list and search; full text (gzip + protobuf body) |
| `apple.safariHistory({ since, q, limit })` | `~/Library/Safari/History.db` | visits |
| `apple.photos({ from, to, person, album, limit })`, `apple.photoAlbums({})` | `Photos Library.photoslibrary/database/Photos.sqlite` | date, GPS, favourite, persons, albums |
| `apple.photosPage({ from?, to?, days?, person?, album?, favorite?, kind?, limit?, selected? })` (`@view`), `apple.photoFile({ uuid, size })` | `Photos Library.photoslibrary/{resources/derivatives,originals}` + `/apple/photo` | interactive canvas gallery with thumbnails, filters, full-size JPEG preview (HEIC auto-converted via `sips`) and metadata |
| `apple.voiceMemos({ q, limit })` | `group.com.apple.VoiceMemos.shared/Recordings/CloudRecordings.db` | recordings with `.m4a` path (transcribe with `whisper` if needed) |
| `apple.screenTime({ since, limit })` | `Knowledge/knowledgeC.db` | minutes and sessions per app |
| `apple.mail({ since, q, limit })` | `~/Library/Mail/V*/MailData/Envelope Index` | message headers |
| `apple.request({ path, query })` | — | raw transport to any bridge endpoint |

### Write actions (via macOS AppleScript, never SQLite)

Write functions call `apple.osascript` (passing all values via `argv`, never string interpolation) so
`apple-bridge` stays strictly read-only and never needs to be rebuilt. On first use macOS may ask once
for Automation permission (`System Settings → Privacy & Security → Automation`).

| function | app | what |
|---|---|---|
| `apple.sendMessage({ to, text, service?, confirm? })` | Messages | send iMessage/SMS/RCS (`service`: `auto` \| `iMessage` \| `SMS` \| `RCS`). Pass `confirm: true` to send. |
| `apple.createReminder({ title, list?, notes?, due?, priority? })` | Reminders | add a reminder to a list (default list when omitted) |
| `apple.completeReminder({ title, list? })` | Reminders | mark the first matching open reminder completed |
| `apple.createCalendarEvent({ calendar, title, start, end?, allDay?, location?, notes? })` | Calendar | create an event in a local/iCloud calendar |
| `apple.createNote({ title, body, folder? })` | Notes | create a plain-text note in a folder (default `Notes`) |
| `apple.osascript({ script, args?, timeoutMs? })` | — | low-level AppleScript runner |

`since` takes a duration (`15m`, `2h`, `7d`, `1y`) or an ISO date. Times come as `at` (ISO UTC) and
`atLocal` (Europe/Lisbon, `YYYY-MM-DD HH:MM:SS`); Apple epoch (seconds or nanoseconds since 2001-01-01) is
converted by the bridge. An unreadable source answers HTTP 503 with its status, e.g. `[no-fda]`.

## Not supported

- **Find My** — `~/Library/Caches/com.apple.findmy.fmipcore` is absent on current macOS, and since 14.4 its
  caches are encrypted with a Keychain key; `health` reports `not-available`.
- Deleting anything, editing contacts, placing calls, message attachments' content, image files, mail bodies.

## Could be added

- Calendar / Reminders through EventKit (Swift helper) for expanded recurring events.
- Message attachments metadata, reactions and threads; contact photos.
- Screen Time from Biome (`~/Library/Biome`, SEGB format) if knowledgeC stops updating.
- Photos scene labels and Memories; Notes attachments and tables.
- Mail bodies (`.emlx`) on request; Safari tabs and Reading List.

## Development

- Service: `cd plugins/apple/service && bun test ./test && bun run build`, then codesign and
  `hyperd.restart({ name: "apple-bridge" })` (and re-check Full Disk Access).
- Plugin: `bun test ./plugins/apple/src/apple`; after edits `ctx.fns.procs.repl.load({ name: "apple" })` and
  `ctx.fns.runtime.docs.validate({ name: "apple.<fn>", strict: true, typecheck: true })`.
- Fixtures: `service/test/fixture.ts` builds a fake home with synthetic SQLite stores.
