---
name: suno
description: Create songs and instrumentals in Suno from a style, lyrics and title, check progress, list the library and download mp3/m4a through the signed-in Chrome.
---
Suno has no public API: everything runs in the background tab `suno-auto` of the shared Chrome, where the
person must be signed in to suno.com. A closed tab is opened again by itself. Site changes can break it.

1. `suno.account({})` shows credits left and the monthly download allowance.
2. `suno.create({ style, lyrics?, title?, exclude? })` fills the form and returns `{ dryRun: true }`. Without lyrics it is an instrumental.
3. Only after the person agreed to spend credits: the same call with `confirmSpend: true`. Suno makes two variants; their ids are returned.
   The outgoing request is compared with what was asked and blocked when it differs.
   If Suno shows a captcha, the person solves it; never try to get around it.
4. `suno.status({ ids })` until `done`.
5. `suno.download({ id, out, format })` unlocks the song (`suno.unlock`, one of the monthly downloads, once per song) and saves the file.
6. `suno.songs({ page })` lists the library.

Describe the sound (tempo, instruments, voice, mood) instead of naming artists. Publishing is not supported.
