/**
 * Extracts one-time verification codes (OTP, 2FA, login codes) from recent incoming SMS/iMessages.
 *
 * Use when a login asks for a code sent to the phone. Returns code, sender (resolved to a contact
 * name when known), time and the message text, newest first. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Window start: duration ("15m", "1d") or ISO date. @default "1d" */
    since?: string;
    /** Maximum codes. @default 20 @minimum 1 @maximum 200 */
    limit?: number;
}): Promise<{ since: string; count: number; codes: Array<{ code: string; sender: string | null; senderName: string | null; at: string; atLocal: string; service: string; text: string }> }> {
    return await ctx.fns.apple.request({ path: "/messages/codes", query: { since: opts.since, limit: opts.limit } }) as any;
}
