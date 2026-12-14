---
name: apple
description: "Read-only access to local Apple data on this Mac through the loopback apple-bridge service: Messages and one-time codes, Contacts, call history, Calendar, Reminders, Notes, Safari history, Photos metadata, Voice Memos, Screen Time and Apple Mail envelopes."
---

# Apple (local Mac data)

Two parts:

- **apple-bridge** (`service/`) — a small Bun program compiled into one binary `~/.hyper/bin/apple-bridge`
  (`cd service && bun run build`, then `codesign -s - -f --identifier xyz.hyper.apple-bridge ~/.hyper/bin/apple-bridge`).
  It is the **only** process that gets macOS Full Disk Access — never bun, hyperd or Hyper. At start it re-spawns
  itself with TCC responsibility disclaimed (`src/disclaim.ts`), so macOS checks the binary's own permission,
  not that of its parent (hyperd/bun).
- **plugin** `apple.*` (`src/apple/`) — thin typed functions that call the bridge over HTTP.

Runs as hyperd unit `~/.hyper/units/apple-bridge.yaml` (`ctx.fns.hyperd.status/restart/logs({ name: "apple-bridge" })`).

## Privacy

- **Read-only.** GET endpoints only; no sending, writing, marking read, deleting. SQLite is opened read-only
  (`mode=ro`); when a database is locked by its app, a temporary snapshot (db + WAL) is read and removed at once.
- **Loopback only**: `127.0.0.1:47823`. Every request needs `Authorization: Bearer <token>`; the token lives in
  `secret://apple/bridge-token` and in the unit's env (unit file is 0600).
- **Nothing is stored** by the bridge or the plugin: no cache, no database, no logs with content (errors only).
- Photos: metadata only, never image bytes. Mail: envelopes only, never bodies. Notes: locked notes skipped.
- Tests use synthetic fixtures only (`service/test/fixture.ts`, `src/apple/apple.test.ts`); no real data in git.

## Access (Full Disk Access)

System Settings → Privacy & Security → Full Disk Access → «+» → ⌘⇧G → `~/.hyper/bin/apple-bridge` → enable →
`ctx.fns.hyperd.restart({ name: "apple-bridge" })`. Shortcut:
`open "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"`.
FDA covers every source here (they are files). After rebuilding the binary macOS may ask again (new code hash):
toggle the entry off/on or re-add it.

## Functions

| function | source | what |
|---|---|---|
| `apple.health({})` | — | bridge up?, FDA, status of each source: ok · no-fda · no-permission · not-used · not-available |
| `apple.recentMessages({ since, limit, chatId, handle, fromMe })` | `~/Library/Messages/chat.db` | recent iMessage/SMS/RCS, text decoded from `attributedBody` (typedstream) when `text` is NULL |
| `apple.searchMessages({ q, since, limit })` | chat.db | substring search |
| `apple.chats({ q, limit })` | chat.db | conversations, participants, last activity |
| `apple.codes({ since, limit })` | chat.db | one-time codes from incoming SMS with sender |
| `apple.searchContacts({ q, limit })` | AddressBook `Sources/*/AddressBook-v22.abcddb` | name/org/phone/email search |
| `apple.resolveContacts({ handles })` | AddressBook | phone/email → name (also used inside messages and calls) |
| `apple.calls({ since, limit, missed, q })` | `CallHistoryDB/CallHistory.storedata` | phone/FaceTime calls |
| `apple.calendarEvents({ from, to, q, calendar, limit })` | `group.com.apple.calendar/Calendar.sqlitedb` | local Calendar (iCloud/Exchange/subscribed); Google has its own plugin |
| `apple.reminders({ completed, q, limit })` | `group.com.apple.reminders/.../Data-*.sqlite` | open reminders by due date |
| `apple.notes({ q, folder, limit })` / `apple.note({ id })` | `group.com.apple.notes/NoteStore.sqlite` | list/search, full text (gzip + protobuf body) |
| `apple.safariHistory({ since, q, limit })` | `~/Library/Safari/History.db` | visits |
| `apple.photos({ from, to, person, album, limit })` / `apple.photoAlbums({})` | `Photos Library.photoslibrary/database/Photos.sqlite` | dates, GPS, persons, albums |
| `apple.voiceMemos({ q, limit })` | `group.com.apple.VoiceMemos.shared/Recordings/CloudRecordings.db` | recordings + `.m4a` path; transcribe with the whisper plugin if needed |
| `apple.screenTime({ since, limit })` | `~/Library/Application Support/Knowledge/knowledgeC.db` | app usage minutes; may be stale/not-available on new macOS (Biome) |
| `apple.mail({ since, q, limit })` | `~/Library/Mail/V*/MailData/Envelope Index` | envelopes; not-used when Apple Mail has no accounts |
| `apple.request({ path, query })` | — | raw transport |

Dates: Apple epoch (seconds or nanoseconds since 2001-01-01) → `at` (ISO UTC) + `atLocal` (Europe/Lisbon).
Errors carry the source status, e.g. `HTTP 503 [no-fda]`.

## Find My

Assessed, not implemented: `~/Library/Caches/com.apple.findmy.fmipcore` is absent on this Mac, and since
macOS 14.4 its Items/Devices caches are encrypted with a Keychain key — reading them would need Keychain access
beyond FDA. `health` reports `findmy: not-available`.

## Could be added

- Calendar/Reminders through EventKit (a Swift helper) for expanded recurrences — needs separate Calendar/Reminders
  TCC prompts for the binary.
- Message attachments (paths/metadata), tapbacks/threads; contact photos.
- Screen Time from Biome (`~/Library/Biome/streams/.../App/InFocus`, SEGB format) on newer macOS.
- Photos: scene labels (`ZSCENECLASSIFICATION`), Memories; Notes attachments and tables.
- Mail bodies (`.emlx`) on request; Safari tabs/reading list; Wallet passes.

## Development

- Service: `cd service && bun test ./test && bun run build` (then codesign, `hyperd.restart`).
- Plugin: `bun test ./src/apple`; after edits `ctx.fns.procs.repl.load({ name: "apple" })` and
  `ctx.fns.runtime.docs.validate({ name: "apple.<fn>", strict: true, typecheck: true })`.
