// What a `$secretstore_<id>.ts` file default-exports: a pluggable secret store.
//
// The store registers a reference PREFIX — `secret://<id>/` by default, e.g.
// `secret://hypermesh/` for `$secretstore_hypermesh.ts` — and from then on every
// reference that starts with it is read (and written, listed) through the store's
// functions: secrets.get / set / list / move, bash `secrets`, hyperd env and secret
// settings. The longest registered prefix wins; two stores cannot claim one prefix.
// Handlers are ordinary functions of the plugin, named by their dotted name.
// A value that belongs to a store is never written to local_secrets.

export type SecretStore = {
    /** Human name, shown in the secrets page: "hypermesh secrets". */
    label: string;
    /** One line on what lives there and how references look. */
    describe?: string;
    /** References this store answers for. @default "secret://<id>/" */
    prefix?: string;
    /** Reads one value: `({ ref, path, refresh }) → string | null`; null = no such secret or no access. Throws only when the store is unreachable, never with the value in the message. */
    get: string;
    /** Writes one value: `({ ref, path, value, source }) → { version? }`. Absent = read-only store. */
    set?: string;
    /** Lists references, never values: `({ query, limit }) → [{ ref, name?, version?, updatedAt? }]`. */
    list?: string;
    /** How long secrets.get keeps a value in memory, ms; 0 = never. @default 60000 */
    ttlMs?: number;
    /** Local page of the store, e.g. "/rpc/hnsecrets.page". */
    href?: string;
};
