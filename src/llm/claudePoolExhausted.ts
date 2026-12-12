/**
 * Raise a parkable failure when every shared Claude subscription is exhausted
 *
 * Use only after the enabled Claude pool has no account with remaining quota, or, with model, no account on which that model is still below its own limit. Workers recognize the synthetic claude-pool provider and wait the local Claude chats until the first usable account resets: all of them, or only the chats on model; relay converts the same failure to a quota HTTP response.
 * @param opts.resetsAt Earliest time in epoch milliseconds at which a pool account can be used again; null means unknown.
 * @param opts.model Model id whose own limit is spent on every account that still has quota; omit when the accounts themselves are exhausted.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Earliest time in epoch milliseconds at which a pool account can be used again; null means unknown. */
        resetsAt: number | null;
        /** Model id whose own limit is spent on every account that still has quota; omit when the accounts themselves are exhausted. */
        model?: string;
    },
): Promise<never> {
    const reset = opts.resetsAt ? ` Next quota reset: ${new Date(opts.resetsAt).toISOString()}.` : " Reset time unknown.";
    const message = opts.model
        ? `Claude model ${opts.model} has reached its limit on every subscription account.${reset}`
        : `All Claude subscription accounts are exhausted.${reset}`;
    throw Object.assign(new Error(message), { failure: { kind: "usage_limit", provider: "claude-pool", account: "default", resetsAt: opts.resetsAt, status: 429, retryable: false, message, ...(opts.model ? { model: opts.model } : {}) } satisfies types.llm.FailureInfo });
}
