# voice-server — speech to text for Hyper instances

Standalone Bun server (no Hyper inside), run as the hyperd unit `voice-server`:

    bun voice-server/serve.ts              # :8900, token file ~/.hyper/voice-server/tokens

- API: `docs/voice-server-openapi.yaml` (implemented now: `/health`, `/engines`, `POST /stt`, `/usage`).
- Engines: one file per engine in `voice-server/engines/` (`Engine.ts` is the contract). Paid or cloud engines go into
  another directory listed in `VOICE_ENGINES` and read their keys from the environment.
- Clients: core module `src/dictation` in every Hyper — settings `dictation.serverUrl`, `dictation.engine`, `dictation.language`; token in `secret://voice/token` (`dictation.tokenRef`). Check with `ctx.fns.dictation.status({})`.
- Tokens: `~/.hyper/voice-server/tokens`, one `name token` per line; read at start. Restart the unit after editing.
- Published in hypermesh as `https://voice.niquola.in.hn.hyper-mesh.xyz` (hyperlet → 127.0.0.1:8900).
