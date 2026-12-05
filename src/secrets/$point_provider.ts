// `secrets.provider.<namespace>` — a plugin that owns a remote secret store answers
// for every `secret://<namespace>/<path…>` reference, e.g. the hnsecrets plugin
// answers `secrets.provider.hn` for `secret://hn/<vault>/<item>/<field>`.
//
// The contract:
//   - called with `{ ref, path, namespace, refresh }`, where path is everything
//     after `secret://<namespace>/`
//   - answer `{ value: string }` when resolved, `{ value: null }` when the store
//     has no such secret or refuses access; throw only when the store is
//     unreachable — the error must not name or contain the value
//   - the value is NOT persisted in local_secrets: access, revocation and
//     audit belong to the remote store; secrets.get keeps it in memory only
//     for `ttlMs` (default 60 s, 0 = no caching)
//   - no handler → secrets.get falls back to the local store as before
export default {
    family: true,
    calledWith: "{ ref: string, namespace: string, path: string, refresh: boolean }",
    answerWith: "{ value: string | null, ttlMs?: number } — or undefined/null to stay out",
};
