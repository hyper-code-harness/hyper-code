import { resolve } from "node:path";

/**
 * Captures a screenshot of the current page and returns the path of the file.
 *
 * Without path the file is kept in the chat's blob folder (attachments.add).
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Logical browser session name. */
        session?: string;
        /** Destination file path; omit to keep the file with the chat. */
        path?: string;
        /** Whether to capture the entire scrollable page. */
        fullPage?: boolean;
    } = {},
): Promise<string> {
    const result = await ctx.fns.cdp.send({
        session: opts.session,
        method: "Page.captureScreenshot",
        params: { format: "png", captureBeyondViewport: opts.fullPage === true },
    });
    if (!result?.data) throw new Error("screenshot: Chrome returned no image data");
    const bytes = Buffer.from(result.data, "base64");
    // No destination: the screenshot belongs to the chat and stays in its blob folder.
    if (!opts.path && session?.agent?.id) return (await ctx.fns.attachments.add({ bytes, name: "browser-screenshot.png" })).path;
    const base = session?.agent?.workspaceDir || process.cwd();
    const path = resolve(base, opts.path || `.hyper/browser-${Date.now()}.png`);
    await Bun.write(path, bytes);
    return path;
}
