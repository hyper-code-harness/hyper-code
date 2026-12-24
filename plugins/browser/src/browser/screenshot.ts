import { resolve } from "node:path";

/**
 * Captures a screenshot of the current page and returns the path of the file.
 *
 * Without path the file is temporary: it lies in the temporary blob folder and is deleted 7 days later. To keep
 * it, pass the returned path to attachments.add({ path }).
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Logical browser session name. */
        session?: string;
        /** Destination file path; omit for a temporary file that is deleted 7 days later. */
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
    // No destination: a screenshot is looked at and forgotten, so it is a temporary file — also outside a chat.
    if (!opts.path) return (await ctx.fns.attachments.add({ bytes, name: "browser-screenshot.png", temp: true })).path;
    const path = resolve(session?.agent?.workspaceDir || process.cwd(), opts.path);
    await Bun.write(path, bytes);
    return path;
}
