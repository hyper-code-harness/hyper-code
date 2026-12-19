/**
 * Sends an iMessage, SMS or RCS message through the local macOS Messages app.
 *
 * By default (setting `apple.sendWithoutConfirm` is false), callers MUST get explicit human
 * confirmation (e.g. `input.request({ kind: "confirm" })`) showing the recipient and exact text,
 * then pass `confirmed: true`. When `apple.sendWithoutConfirm` is enabled in plugin settings,
 * messages send immediately without `confirmed`. With service "auto", tries iMessage then SMS.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Recipient phone number (with country code, e.g. "+351969702114") or Apple ID email. */
    to: string;
    /** Plain-text message body to send. */
    text: string;
    /** Messages service to use: "auto" tries iMessage then SMS. @default "auto" */
    service?: "auto" | "iMessage" | "SMS" | "RCS";
    /** Set true only after the person confirmed the recipient and text; ignored when apple.sendWithoutConfirm is true. @default false */
    confirmed?: boolean;
}): Promise<{ sent: true; to: string; service: string }> {
    const to = opts.to?.trim();
    const text = opts.text?.trim();
    if (!to) throw new Error("apple.sendMessage: to is required");
    if (!text) throw new Error("apple.sendMessage: text is required");
    const allowNoConfirm = Boolean(await ctx.fns.settings.get({ module: "apple", key: "sendWithoutConfirm", scopeType: "global" }));
    if (!allowNoConfirm && !opts.confirmed) {
        throw new Error("apple.sendMessage: confirmation required (ask via input.request kind 'confirm' and pass confirmed: true, or enable setting apple.sendWithoutConfirm)");
    }
    const service = opts.service ?? "auto";
    const script = `
on run argv
    set targetHandle to item 1 of argv
    set targetText to item 2 of argv
    set wantService to item 3 of argv
    tell application "Messages"
        if wantService is "auto" then
            try
                set acc to 1st account whose service type = iMessage
                send targetText to participant targetHandle of acc
                return "iMessage"
            on error
                set acc to 1st account whose service type = SMS
                send targetText to participant targetHandle of acc
                return "SMS"
            end try
        else if wantService is "iMessage" then
            set acc to 1st account whose service type = iMessage
            send targetText to participant targetHandle of acc
            return "iMessage"
        else if wantService is "SMS" then
            set acc to 1st account whose service type = SMS
            send targetText to participant targetHandle of acc
            return "SMS"
        else
            set acc to 1st account whose service type = RCS
            send targetText to participant targetHandle of acc
            return "RCS"
        end if
    end tell
end run`;
    const { stdout } = await ctx.fns.apple.osascript({ script, args: [to, text, service] });
    return { sent: true, to, service: stdout || service };
}
