// LEGACY — `secrets.provider.<namespace>` hook, kept for one version so stores written before
// `$secretstore_<id>.ts` (secrets/Store.ts) keep working. New stores declare a $secretstore_ file.
// A handler is called with `{ op: 'get' | 'set' | 'list', namespace, ref?, path?, refresh?, value?, source?, query?, limit? }`
// and answers get → { value, ttlMs? } · set → { stored: true, version? } · list → { items }.
// secrets.store routes `secret://<namespace>/…` to it unless a $secretstore_ registered that prefix.
export default {
    family: true,
    calledWith: "{ op: 'get' | 'set' | 'list', namespace: string, ref?: string, path?: string, refresh?: boolean, value?: string, source?: string, query?: string, limit?: number }",
    answerWith: "get → { value: string | null, ttlMs? } · set → { stored: true, version? } · list → { items } — or undefined/null to stay out",
};
