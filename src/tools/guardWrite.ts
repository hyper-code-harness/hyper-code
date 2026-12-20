interface CheckEditViolation {
    readonly source: string;
    readonly rule: string;
    readonly severity: string;
    readonly blocking: boolean;
    readonly line: number;
    readonly message: string;
    readonly hint?: string;
}

interface CheckEditResponse {
    readonly ok: boolean;
    readonly blocking: boolean;
    readonly violations?: readonly CheckEditViolation[];
}

interface CodeSafetyNamespace {
    readonly checkEdit?: (opts: {
        path: string;
        content: string;
        workspace?: string;
        runWingbox?: boolean;
    }) => Promise<CheckEditResponse>;
}

interface SettingsNamespace {
    readonly get?: (opts: {
        module: string;
        scopeType: string;
        key: string;
    }) => Promise<unknown>;
}

async function readCodeSafetySetting(ctx: Context, key: string): Promise<unknown> {
    const fns = ctx.fns as unknown as { readonly settings?: SettingsNamespace };
    const getSetting = fns.settings?.get;
    if (typeof getSetting !== "function") return undefined;
    try {
        return await getSetting({ module: "codeSafety", scopeType: "global", key });
    } catch (error) {
        console.warn(`[tools.guardWrite] failed to read codeSafety.${key}:`, error);
        return undefined;
    }
}

function formatBlockingError(path: string, violations: readonly CheckEditViolation[]): string {
    const blocking = violations.filter(v => v.blocking);
    const items = (blocking.length ? blocking : violations).slice(0, 5);
    const details = items
        .map(v => `- [${v.rule}] ${path}:${v.line}: ${v.message}${v.hint ? ` (${v.hint})` : ""}`)
        .join("\n");
    return `Wingbox Write Guard blocked write to ${path} before touching disk:\n${details || "- checkEdit reported a blocking violation"}`;
}

/**
 * Runs the opt-in `codeSafety.checkEdit` pre-write safety check before touching disk.
 *
 * Returns immediately with zero overhead when the `code-safety` plugin is unmounted or when
 * `codeSafety.enabled` is `false` or `codeSafety.guardWrites` is not `true`. Throws an error
 * describing the blocking violations if the candidate file fails validation.
 *
 * @param opts.path Workspace-relative or absolute target path.
 * @param opts.content Candidate full file text to validate before writing.
 * @param opts.workspace Optional local workspace root directory.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative or absolute target path. */
        path: string;
        /** Candidate full file text to validate before writing. */
        content: string;
        /** Optional local workspace root directory. */
        workspace?: string;
    },
): Promise<void> {
    const fns = ctx.fns as unknown as { readonly codeSafety?: CodeSafetyNamespace };
    const checkEdit = fns.codeSafety?.checkEdit;
    if (typeof checkEdit !== "function") return;

    const [enabled, guardWrites] = await Promise.all([
        readCodeSafetySetting(ctx, "enabled"),
        readCodeSafetySetting(ctx, "guardWrites"),
    ]);
    if (enabled === false || guardWrites !== true) return;

    const stateRoot = typeof (ctx.state as { root?: unknown } | undefined)?.root === "string"
        ? (ctx.state as { root: string }).root
        : "";
    const workspace = opts.workspace || session?.agent?.workspaceDir || stateRoot || process.cwd();
    const check = await checkEdit({
        path: opts.path,
        content: opts.content,
        workspace,
        runWingbox: false,
    });
    if (check?.blocking) {
        throw new Error(formatBlockingError(opts.path, check.violations ?? []));
    }
}
