/** Result of building the Wingbox 3D surfaces and layers map (`<workspace>/.wingbox/map.html`). */
export type BuildMapResult = {
    /** True when `wingbox build` succeeded and `<workspace>/.wingbox/map.html` is readable inside `.wingbox/`. */
    ok: boolean;
    /** Absolute workspace directory built. */
    workspace: string;
    /** Resolved path to `<workspace>/.wingbox/map.html` when available inside `.wingbox/`, or null. */
    mapPath: string | null;
    /** Whether `<workspace>/.wingbox/map.html` exists inside `.wingbox/` after the build attempt. */
    hasMap: boolean;
    /** Execution duration in milliseconds. */
    elapsedMs: number;
    /** Process exit code, or null when spawning failed or timed out. */
    exitCode: number | null;
    /** Diagnostic error message when the build failed, timed out, or Wingbox is unavailable. */
    error?: string;
};
