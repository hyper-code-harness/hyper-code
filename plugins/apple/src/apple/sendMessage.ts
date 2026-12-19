/**
 * Sends an iMessage, SMS or RCS message through the local macOS Messages app.
 *
 * Pass `confirm: true` to send immediately (without it, the call refuses as a safety guard).
 * With service "auto", tries iMessage first and falls back to SMS if no iMessage account is available.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Recipient phone number (with country code, e.g. "+351969702114") or Apple ID email. */
    to: string;
    /** Plain-text message body to send. */
    text: string;
    /** Messages service to use: "auto" tries iMessage then SMS. @default "auto" */
    service?: "auto" | "iMessage" | "SMS" | "RCS";
    /** Must be true to actually send the message. @default false */
    confirm?: boolean;
}): Promise<{ sent: true; to: string; service: string }> {
    const to = opts.to?.trim();
    const text = opts.text?.trim();
    if (!to) throw new Error("apple.sendMessage: to is required");
    if (!text) throw new Error("apple.sendMessage: text is required");
    if (!opts.confirm) {
        throw new Error("apple.sendMessage: pass confirm: true to send");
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
