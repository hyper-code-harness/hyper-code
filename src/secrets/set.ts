/**
 * Store a secret value under a secret://namespace/name reference — in the plugged-in store that registered its prefix, else in encrypted local storage
 *
 * Writes the value into encrypted Postgres storage and returns only the reference,
 * so later calls (bash secrets option, secrets.get) can use the value without it
 * ever appearing in the transcript. Use this to persist a value the agent already
 * holds in memory (for example inside one eval right after secureInput.prompt);
 * prefer secureInput.prompt({ saveAs }) when the human should type it directly.
 * When a $secretstore_ registered the reference's prefix (e.g. secret://hypermesh/), the value goes to that store and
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
    // A plugged-in store ($secretstore_<id>.ts) that owns the reference keeps the value; nothing is written locally.
    const ref = String(opts.ref ?? "").trim();
    if (await ctx.fns.secrets.store({ op: "owner", ref })) {
        const answer: any = await ctx.fns.secrets.store({ op: "set", ref, args: { value, source: String(opts.source ?? "agent") } });
        (ctx.state as any).secrets?.remote?.delete(ref);
        return { ref, version: Number(answer?.version ?? 1) };
    }
    const { namespace, name } = ctx.fns.secrets.parseRef({ ref });
    const result = await ctx.fns.secrets.putLocal({ namespace, name, value, source: String(opts.source ?? "agent") });
    const root = ((ctx.state as any).secrets ??= {});
    const cache: Map<string, string> = (root.values ??= new Map());
    cache.set(`${namespace}/${name}`, value);
    return { ref: `secret://${namespace}/${name}`, version: result.version };
}
