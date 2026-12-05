// `secrets.provider.<namespace>` — a plugin that owns a remote secret store answers
// for every `secret://<namespace>/<path…>` reference, e.g. the hnsecrets plugin
// answers `secrets.provider.hn` for `secret://hn/<vault>/<item>/<field>`.
// Callers never talk to a store directly: secrets.get / set / list / move go
// through secrets.store, which calls the handler with an `op`.
//
// The contract — one handler, called with `{ op, namespace, … }`:
//   op "get"  { ref, path, refresh } → { value: string | null, ttlMs? }
//             (a handler written before `op` existed sees no op and answers get)
//             `{ value: null }` when the store has no such secret or refuses
//             access; throw only when the store is unreachable — the error must
//             not name or contain the value. The value is NOT persisted in
//             local_secrets: secrets.get keeps it in memory for `ttlMs`
//             (default 60 s, 0 = no caching).
//   op "set"  { ref, path, value, source } → { stored: true, version? }
//             anything else (or undefined) means the store is read-only here.
//   op "list" { query, limit } → { items: [{ ref, name, source?, version?, updatedAt? }] }
//             metadata only, never values.
//   no handler → secrets.* fall back to the local store as before.
export default {
    family: true,
    calledWith: "{ op: 'get' | 'set' | 'list', namespace: string, ref?: string, path?: string, refresh?: boolean, value?: string, source?: string, query?: string, limit?: number }",
    answerWith: "get → { value: string | null, ttlMs? } · set → { stored: true, version? } · list → { items: [{ ref, name, source?, version?, updatedAt? }] } — or undefined/null to stay out",
};
