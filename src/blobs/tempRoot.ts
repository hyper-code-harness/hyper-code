/**
 * Returns the folder of temporary blobs: files agents make that are deleted a week later
 *
 * It is `<instance root>/.hyper/tmp/blobs`, beside the scratch folders of workspace.tmp; an instance started with
 * its own HYPER_HOME keeps them in `<HYPER_HOME>/tmp/blobs`. A test must have its own HYPER_HOME (mkTestCtx gives
 * one): the instance root of a test is the checkout the live server runs from, and blobs.sweepTemp deletes files.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {}): Promise<string> {
    const { join, resolve } = await import("node:path");
    const home = String(ctx.env.HYPER_HOME ?? "").trim();
    if (home) return join(resolve(home), "tmp", "blobs");
    if (ctx.env.NODE_ENV === "test") throw new Error("blobs.tempRoot: a test needs its own HYPER_HOME (mkTestCtx gives one)");
    return join(ctx.fns.procs.project.projectRoot({}), ".hyper", "tmp", "blobs");
}
