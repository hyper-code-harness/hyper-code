/**
 * Store a secret value under a secret://namespace/name reference — in a plugged-in remote store for its namespace, else in encrypted local storage
 *
 * Writes the value into encrypted Postgres storage and returns only the reference,
 * so later calls (bash secrets option, secrets.get) can use the value without it
 * ever appearing in the transcript. Use this to persist a value the agent already
 * holds in memory (for example inside one eval right after secureInput.prompt);
 * prefer secureInput.prompt({ saveAs }) when the human should type it directly.
 * When a plugin owns the namespace (secrets.provider.<ns>, e.g. hn), the value goes to that store instead and
 * nothing is written locally. The plain value is never logged, returned or included in errors.
 * @param opts.ref Destination reference in the form secret://namespace/name.
 * @param opts.value Plain-text secret value to encrypt and persist.
 * @param opts.source Origin metadata recorded with the entry. @default agent
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Destination reference in the form secret://namespace/name. */
        ref: string;
        /** Plain-text secret value to encrypt and persist. */
        value: string;
        /** Origin metadata recorded with the entry. @default agent */
        source?: string;
    },
): Promise<{ ref: string; version: number }> {
    const value = String(opts.value ?? "");
    if (!value) throw new Error("secret value is required");
    // A namespace with a remote store (secrets/$point_provider.ts) keeps the value there, not locally.
    const ref = String(opts.ref ?? "").trim();
    const remote = /^secret:\/\/([A-Za-z0-9][\w.-]*)\/(.+)$/.exec(ref);
    if (remote) {
        const answer: any = await ctx.fns.secrets.store({ op: "set", namespace: remote[1], args: { ref, path: remote[2], value, source: String(opts.source ?? "agent") } });
        if (answer && answer.stored) {
            (ctx.state as any).secrets?.remote?.delete(ref);
            return { ref, version: Number(answer.version ?? 1) };
        }
        if ((await ctx.fns.secrets.store({ op: "stores" })).includes(remote[1]!)) throw new Error(`secret store ${remote[1]} did not accept the value`);
    }
    const { namespace, name } = ctx.fns.secrets.parseRef({ ref });
    const result = await ctx.fns.secrets.putLocal({ namespace, name, value, source: String(opts.source ?? "agent") });
    const root = ((ctx.state as any).secrets ??= {});
    const cache: Map<string, string> = (root.values ??= new Map());
    cache.set(`${namespace}/${name}`, value);
    return { ref: `secret://${namespace}/${name}`, version: result.version };
}
