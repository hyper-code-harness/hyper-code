/**
 * Resolve the installed Codex CLI version for subscription requests
 *
 * Prefer the Codex executable on the runtime PATH. Cache detection for one minute so CLI upgrades reach catalogue and inference requests without restarting Hyper. CODEX_CLI_VERSION overrides detection.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {},
): Promise<string> {
    const explicit = String(ctx.env.CODEX_CLI_VERSION ?? "").trim();
    if (explicit) return explicit;
    const state = ((ctx.state as any).llm ??= {});
    if (state.codexCliVersion && Date.now() < state.codexCliVersionExpiresAt) return state.codexCliVersion;
    const home = ctx.env.HOME ?? process.env.HOME ?? "";
    const path = [ctx.env.PATH ?? process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", `${home}/.bun/bin`].filter(Boolean).join(":");
    const bin = Bun.which("codex", { PATH: path });
    let version: string | undefined;
    if (bin) {
        try {
            const proc = Bun.spawnSync([bin, "--version"], { stdout: "pipe", stderr: "ignore", env: { ...process.env, ...ctx.env, PATH: path } });
            if (proc.exitCode === 0) version = proc.stdout.toString().match(/\b(\d+\.\d+\.\d+)\b/)?.[1];
        } catch { /* executable disappeared during upgrade; retry after cache expiry */ }
    }
    state.codexCliVersionExpiresAt = Date.now() + 60_000;
    return state.codexCliVersion = version ?? "0.157.1";
}
