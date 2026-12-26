/** Reports whether Blender is installed on this machine, its version and executable path.
 * Use before the first run or render, or to diagnose "Blender is not installed". Looks at BLENDER_PATH,
 * then `blender` in PATH, then the standard macOS application folder.
 */
export default async function (_ctx: Context, _session: Session | null, _opts: {}): Promise<{
    installed: boolean;
    executable: string | null;
    version: string | null;
    install: string;
}> {
    const install = process.platform === "darwin" ? "brew install --cask blender" : "https://www.blender.org/download/";
    const candidates = [process.env.BLENDER_PATH, Bun.which("blender"), "/Applications/Blender.app/Contents/MacOS/Blender"];
    for (const executable of candidates) {
        if (!executable || !(await Bun.file(executable).exists())) continue;
        const proc = Bun.spawn([executable, "--version"], { stdout: "pipe", stderr: "ignore", timeout: 30_000 });
        const text = await new Response(proc.stdout).text();
        await proc.exited;
        const version = text.match(/Blender (\d+\.\d+(?:\.\d+)?)/)?.[1] ?? null;
        if (version) return { installed: true, executable, version, install };
    }
    return { installed: false, executable: null, version: null, install };
}
