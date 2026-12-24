# Images and files in a chat

## Where files live

Files people attach to a chat are stored by `blobs.put` in `~/.hyper/blobs`, one folder per agent:

```
~/.hyper/blobs/<agent id>-<chat title>/2026-12-23-1435-schema-9f2c01ab.png
~/.hyper/blobs/<agent id>-<chat title>/thumbs/2026-12-23-1435-schema-9f2c01ab.png.webp
```

- The folder is named at the first file and keeps that name when the chat is renamed.
- A file is never replaced: if the name is taken by other bytes, the new one gets the whole hash in its name. There is
  deliberately no function that deletes blobs.
- The `attachments` table keeps the metadata; the message keeps a small ref (`image_ref`, `document_ref`).
- A row names its file by `blob_key`, the place inside the blob folder (`<agent folder>/<file name>`); `attachments.path`
  turns a row into a path on this machine, so the folder can move with the Hyper home. `storage_path` is still written
  beside it.
- Rows from before 2026-12-24 have no key and are opened by the absolute `storage_path` they were stored at
  (`.runtime/uploads/blobs`). They are not rewritten.
- The database backup does not contain this folder.
- Pictures from tool results are stored the same way (`attachments.keepToolImages`). Before 2026-12-24 they lay as
  base64 inside the messages; see "Moving old pictures" below.
- Tests write under their own `HYPER_HOME`, never into the checkout.

## What the model gets

A new image ref is marked `view: "described"`. Instead of the image, `attachments.resolveContent` sends
`images.describe`: the name, the size, the path and a 400 px thumbnail. Nothing else: no prices, no list of ways to
open it. The rule is the same for one image and for twenty. An image that already fits into 400 px is sent as it is.
In a chat that works on another machine the path is marked `(host: local)`.

Why so little: on 2026-12-23 six models (Opus 5.6, Sonnet 5.6, Haiku 4.5, Astra 6.3, Luna, Kimi k3) read rows of a
2600×1700 table and compared two pictures with this text, with a line about the thumbnail, and with prices plus a
hint about `size`, `crop` and `images.ask`. The longer texts gave no more right answers. How to open an image is in
the description of `read`.

The description depends only on the stored file, so its bytes are the same in every request and the prompt cache
holds. An image that cannot be decoded is marked `view: "file"` and only its path is sent. Refs written before the mark existed are still sent whole for the same reason. The person's feed is unchanged:
it shows the full image.

## What the agent can do

| Call | Result |
|---|---|
| `read({ host: "local", path, size })` | the image in this chat, longest side `size` px, never enlarged |
| `read({ host: "local", path, crop: { x, y, width, height, of? } })` | a part, up to 50 megapixels. Pixels of the original, or of the copy whose longest side is `of` (400 = the thumbnail) |
| `images.ask({ images, question, model? })` | a separate request without this chat; returns text. Claude, Codex and OpenAI-compatible models; a chat on any other model asks Claude Sonnet 5.6 unless `model` is given |

`read` returns a caption with the original size and the scale, so the agent can turn what it sees into a crop.
A phone photo stored sideways (EXIF orientation, `images.orientation`) is always written upright before it is sent,
also when it is opened whole or already fits the thumbnail: the sizes in the caption and crop count upright pixels.
`harness.turn` (Cursor, Antigravity) sends the newest ten images beside its text prompt and numbers them in the text.

An opened image stays in the chat and is sent with every later request; an answer from `images.ask` is only text.

## Files an agent makes

`attachments.add({ path })` or `attachments.add({ bytes, name })` keeps a file in the chat's blob folder and returns
`{ id, path, url, markdown, name, mimeType, size }`. `markdown` in the answer shows a picture or links a file. The row
in `attachments` has kind `made` and no message index. The same content under the same name is one file per chat; the
limit is 500 MB. The model does not see the file by this call, it opens `path` with `read`.

A file given by `path` is copied and hashed as a stream, so its size does not land in the server's memory; `bytes`
that went through JSON (a background eval) are refused, pass `path` there. The chat must exist.

`nanobanana.generate` and `hyperchats.file` keep their files this way when they run in a chat and no destination was
given; an explicit destination is respected. Only raster images, PDF, audio and video open in the browser; HTML, SVG
and everything else is downloaded, because it could run a script as the signed-in person.

### Temporary files

Not every file is worth keeping forever, and the agent decides which is which: `attachments.add({ ..., temp: true })`
stores the file for 7 days and returns `{ path, name, mimeType, size, temp: true }`. There is no row in `attachments`
and no link or markdown, because a link would die with the file. To keep such a file after all, give its path to
`attachments.add` again without `temp`. `browser.screenshot` and the pictures of `desktop.*` are temporary; outside a
chat they go to the folder `shared`.

```
<instance root>/.hyper/tmp/blobs/<agent id>-<chat title>/2026-12-24-1210-browser-screenshot-9f2c01ab.png
```

- The folder is `blobs.tempRoot`: beside the scratch folders of `workspace.tmp`, or `<HYPER_HOME>/tmp/blobs` when the
  instance runs with its own `HYPER_HOME`. A test without its own `HYPER_HOME` gets an error instead of the folder of
  the checkout, which the live server uses.
- `blobs.sweepTemp` deletes what is older than 7 days by modification time. `blobs.put` starts it after a temporary
  file, at most once in six hours; there is no timer.
- It has no options — no folder, no age, no clock — so no call can do more than the server does by itself. It deletes
  only plain files with a name `blobs.put` gives, lying directly in an agent's folder; it follows no link and enters no
  deeper folder. Nothing in `~/.hyper/blobs` is ever deleted.

## Images a tool returned

`read` of a picture, a screenshot, an `eval` that returns an image: `agent.run` hands the parts of every tool result
to `attachments.keepToolImages` before the row is written. Each image becomes a file in the chat's blob folder
(`2026-12-24-0931-read-schema-9f2c01ab.png`), a row in `attachments` with kind `tool`, and an `image_ref` marked
`view: "shown"` in the message. `attachments.resolveContent` puts the very same bytes back into every request, so the
model and the prompt cache see no difference; the message row holds a few hundred bytes instead of the base64. The
same picture opened twice in one chat is one file. If storing fails, the image stays in the row as before.

Rows written before 2026-12-24 keep their base64 and are sent as they are. They are not rewritten.

## How many images one request carries

`llm.limitImages` is the one place that decides it, on the request messages right before the provider's converter.
The limit belongs to the protocol: Claude gets at most 20 (past 20 it applies a stricter size limit to every image),
and older ones leave ten at a time, so an old message does not change on every request and the prompt cache holds.
The newest message with images always keeps them. Other protocols have no limit of their own. A caller with its own
limit passes `max` (a harness that sends images beside its text prompt takes the newest ten). The stored history is
never changed.
The request does not see the chat: the question has to carry the context. A variant with the chat in front
(`withChat`) was removed on 2026-12-24: in a chat that already had images it changed which old images were sent and
lost the prompt cache, and the open tool call it ran inside reached the model as a made-up result.

## Cost

`compaction.estimateTokens` follows Claude's rule: one token per 28×28 px patch, at most 4784 for an image. 1200×750 is about
1160 tokens, 2000×1250 about 3240.

## Files

| File | Role |
|---|---|
| `src/blobs/put.ts` | stores a file under a readable name, kept or temporary |
| `src/blobs/tempRoot.ts`, `sweepTemp.ts` | folder of temporary files; deletes those older than 7 days |
| `src/attachments/add.ts` | a file an agent made: kept with a link, or temporary |
| `src/blobs/path.ts`, `src/attachments/path.ts` | key or row → path on this machine |
| `src/attachments/saveUploads.ts` | upload checks, blob, thumbnail, ref |
| `src/attachments/resolveContent.ts` | refs → what the provider receives |
| `src/attachments/keepToolImages.ts` | images of a tool result → files and refs |
| `src/images/describe.ts`, `thumb.ts` | description and thumbnail |
| `src/images/view.ts`, `crop.ts` | whole, smaller copy or part, with a caption |
| `src/images/orientation.ts` | how a JPEG says it must be turned |
| `src/llm/limitImages.ts`, `fitImages.ts` | how many images a request carries; each one within the provider's size |
| `src/images/ask.ts` | separate request about images, without the chat |

## Moving old pictures

A Hyper updated from a version before 2026-12-24 still has the pictures of old tool calls inside its messages, as
base64. It works with them as they are; moving them to files makes the database, its backups and the memory of open
chats smaller. Nothing is moved by itself. No restart is needed, and chats keep working during the move.

1. **Back up `~/.hyper/blobs`.** After the move the pictures are only there; database backups keep the old copies only
   as long as those backups live.
2. **Start the move.** It answers at once and works in the background, archived chats first:

   ```bash
   bun script/repl.ts 'ctx.fns.attachments.moveAllInlineImages({})'
   ```

3. **Look at the progress and the result.** `start: false` only reports; without it a call after the end starts a new
   move, which is harmless and finds only what is left:

   ```bash
   bun script/repl.ts 'ctx.fns.attachments.moveAllInlineImages({ start: false })'
   ```

   | Field | Good result | Otherwise |
   |---|---|---|
   | `state` | `done` | `failed`: read `error`, fix the cause, start again |
   | `files` | `missing: 0, wrong: 0` | a picture file is gone or damaged: restore `~/.hyper/blobs` from its backup |
   | `busy` | empty | these chats were at work every time: start again later |
   | `kept` | empty | these messages were left as they were, `why` says the reason |
   | `failed` | empty | these chats threw an error; the move stops after five |

4. **Give the space back to the disk (optional).** The table file does not shrink by itself. In `psql`:

   ```sql
   VACUUM (FULL, ANALYZE) public.messages;
   ```

   The table is locked meanwhile and all chats wait, so do it when agents are idle; it also needs free disk space for a
   new copy of the table. A plain `VACUUM` locks nothing, but only makes the space free for new messages. If `psql`
   answers `invalid URI query parameter: "path"`, the `DATABASE_URL` points at a socket: pass `PGHOST` (the folder of
   the socket), `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` instead of the URL.

A message is changed only after its file was written, read back and found equal, so a restart in the middle loses
nothing. The report lives in memory: after a restart it is empty, start the move again and it goes on with what is left.

For scale, on a Mac Studio with 765 thousand messages: 4260 messages with pictures moved, 1.2 GB of files, `VACUUM FULL`
took 21 s, and the table went from 4.3 GB to 1.4 GB.
