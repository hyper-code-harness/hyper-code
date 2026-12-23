import { resolve } from "node:path";

const FALLBACK_MODEL = "claude-code:claude-opus-5";

type AgentFns = {
    start?: (o: {
        model: string;
        title?: string;
        workspaceDir?: string;
    }) => Promise<{ id: string }>;
    deliver?: (o: {
        to: string;
        type: string;
        text: string;
        key?: string;
        source?: string;
        event?: Record<string, unknown>;
        wake?: "keep" | "now" | "batch" | "none";
    }) => Promise<{ delivered: boolean; duplicate?: boolean; reason?: string }>;
};

function resolveWorkspace(ctx: Context, explicit?: string): string {
    if (explicit && explicit.trim()) return resolve(explicit.trim());
    const projectRootFn = (ctx.fns as { procs?: { project?: { projectRoot?: (o: Record<string, never>) => string } } })?.procs?.project?.projectRoot;
    if (typeof projectRootFn === "function") {
        try {
            const root = projectRootFn({});
            if (typeof root === "string" && root.trim()) return resolve(root);
        } catch {
            return typeof ctx.state?.root === "string" && ctx.state.root.trim() ? resolve(ctx.state.root) : resolve(process.cwd());
        }
    }
    if (typeof ctx.state?.root === "string" && ctx.state.root.trim()) return resolve(ctx.state.root);
    return resolve(process.cwd());
}

async function resolveModel(ctx: Context, explicit?: string): Promise<string> {
    if (explicit && explicit.trim()) return explicit.trim();

    // 1. Prefer last-used model from Hyper's kv store (matches agent.createFromValues).
    const dbSelect = (ctx.fns as { procs?: { db?: { select?: (o: { sql: string; params: unknown[] }) => Promise<Array<{ value?: unknown }>> } } })?.procs?.db?.select;
    if (typeof dbSelect === "function") {
        try {
            const rows = await dbSelect({ sql: "SELECT value FROM kv WHERE key = ?", params: ["last-model"] });
            const val = typeof rows?.[0]?.value === "string" ? rows[0].value.trim() : "";
            if (val) return val;
            // Best-effort lookup in kv completed with no saved model.
        } catch {
            // Optional kv table may be unavailable in isolated test contexts.
        }
    }

    // 2. Fall back to declared default model setting.
    const modelDefaultFn = (ctx.fns as { settings?: { modelDefault?: (o: Record<string, never>) => Promise<string> } })?.settings?.modelDefault;
    if (typeof modelDefaultFn === "function") {
        try {
            const val = String(await modelDefaultFn({}) ?? "").trim();
            if (val) return val;
            // Best-effort default model setting lookup.
        } catch {
            // Optional settings module may be absent in isolated test contexts.
        }
    }

    // 3. Fall back to first model from llm.listModels if available.
    const llmNs = (ctx.fns as unknown as {
        llm?: { listModels?: (o: Record<string, never>) => Promise<unknown> };
    })?.llm;
    const listModelsFn = llmNs?.listModels;
    if (typeof listModelsFn === "function") {
        try {
            const models = await listModelsFn({});
            if (Array.isArray(models) && models.length > 0) {
                const first = models[0] as { id?: unknown; model?: unknown } | string;
                const id = typeof first === "string" ? first : String(first?.id ?? first?.model ?? "");
                if (id.trim()) return id.trim();
            } else if (models && typeof models === "object") {
                for (const [provider, ids] of Object.entries(models as Record<string, unknown>)) {
                    if (Array.isArray(ids) && typeof ids[0] === "string" && ids[0].trim()) {
                        return ids[0].includes(":") ? ids[0].trim() : `${provider}:${ids[0].trim()}`;
                    }
                }
            }
            // Best-effort model list lookup.
        } catch {
            // Optional llm module may be absent in isolated test contexts.
        }
    }

    return String(ctx.env?.MODEL ?? "").trim() || FALLBACK_MODEL;
}

/**
 * Launches a focused Hyper agent to investigate a Wingbox gate finding and optionally tracks it as a Hyper Issue.
 *
 * By default (`createIssue: true`) creates or deduplicates a Hyper Issue first via `codeSafety.createIssue`,
 * starts a workspace-scoped agent via `agent.start`, and queues the initial technical investigation prompt
 * via `agent.deliver({ wake: "now" })`.
 *
 * @param opts.ruleId Wingbox rule code (for example `SEC001`, `COMP002`, `ARCH004`).
 * @param opts.family Wingbox check family (for example `security`, `quality`, `arch`).
 * @param opts.severity Finding severity (`"error" | "warning" | "info"`).
 * @param opts.file Workspace-relative file path reported by Wingbox.
 * @param opts.line 1-based line number of the finding.
 * @param opts.message Finding message emitted by Wingbox.
 * @param opts.hint Optional remediation hint emitted by Wingbox.
 * @param opts.workspace Optional workspace directory assigned to the agent.
 * @param opts.createIssue When true (default), creates or links a Hyper Issue first.
 * @param opts.model Optional explicit model identifier override for the launched agent.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Wingbox rule code (for example `SEC001`). */
        ruleId: string;
        /** Wingbox rule family (for example `security`). */
        family: string;
        /** Finding severity (`"error" | "warning" | "info"`). */
        severity: string;
        /** Workspace-relative file path. */
        file: string;
        /** 1-based line number. */
        line: number;
        /** Finding message from Wingbox. */
        message: string;
        /** Optional remediation hint from Wingbox. */
        hint?: string;
        /** Optional workspace root directory. */
        workspace?: string;
        /** Whether to create or reuse a tracking Hyper Issue first (default true). */
        createIssue?: boolean;
        /** Optional explicit model identifier override. */
        model?: string;
    },
): Promise<types.codeSafety.InvestigateResult> {
    const ruleId = String(opts?.ruleId ?? "").trim() || "UNKNOWN";
    const family = String(opts?.family ?? "").trim() || "general";
    const severity = String(opts?.severity ?? "warning").trim().toLowerCase();
    const file = String(opts?.file ?? "").trim();
    const lineNum = typeof opts?.line === "number" && Number.isFinite(opts.line) && opts.line > 0
        ? Math.floor(opts.line)
        : 1;
    const message = String(opts?.message ?? "").trim();
    const hint = typeof opts?.hint === "string" && opts.hint.trim() ? opts.hint.trim() : "";
    const workspace = resolveWorkspace(ctx, opts?.workspace);

    if (!file || !message) {
        return {
            ok: false,
            issueId: null,
            issueHref: null,
            agentId: null,
            agentHref: null,
            model: null,
            error: "Finding file and message are required to start an investigation.",
        };
    }

    let issueId: string | null = null;
    let issueHref: string | null = null;
    if (opts?.createIssue !== false) {
        const issueRes = await ctx.fns.codeSafety.createIssue({
            ruleId,
            family,
            severity,
            file,
            line: lineNum,
            message,
            ...(hint ? { hint } : {}),
            workspace,
        });
        if (issueRes.ok) {
            issueId = issueRes.issueId;
            issueHref = issueRes.issueHref;
        }
    }

    const agentFns = (ctx.fns as { agent?: AgentFns })?.agent;
    if (typeof agentFns?.start !== "function" || typeof agentFns?.deliver !== "function") {
        return {
            ok: false,
            issueId,
            issueHref,
            agentId: null,
            agentHref: null,
            model: null,
            error: "Hyper agent runtime (agent.start / agent.deliver) is not available.",
        };
    }

    const model = await resolveModel(ctx, opts?.model);
    const location = `${file}:${lineNum}`;
    const agentTitle = `Investigate ${ruleId}: ${location}`.slice(0, 120);

    const promptLines = [
        `Investigate Wingbox finding \`${ruleId}\` (${family}, severity: \`${severity}\`) at \`${location}\`.`,
        "",
        `Message: ${message}`,
    ];
    if (hint) promptLines.push(`Hint: ${hint}`);
    if (issueId) promptLines.push(`Tracking issue: ${issueId}${issueHref ? ` (${issueHref})` : ""}`);
    promptLines.push(
        "",
        "Steps:",
        `1. Read \`${file}\` around line ${lineNum} and inspect the surrounding code.`,
        `2. Check callers and blast radius using \`ctx.fns.codeSafety.impact({ target: "${file}", workspace: "${workspace}" })\`.`,
        "3. Determine whether this finding is a real bug/risk or a false positive.",
        "4. If real, propose or apply a minimal fix, validate with `ctx.fns.codeSafety.checkEdit` and focused tests, and summarize the verification result.",
    );
    if (issueId) {
        promptLines.push(`5. Record your verdict and fix summary on issue \`${issueId}\` via \`ctx.fns.issues.comment({ key: "${issueId}", body })\`.`);
    }
    const prompt = promptLines.join("\n");

    try {
        const agent = await agentFns.start({
            model,
            title: agentTitle,
            workspaceDir: workspace,
        });
        const agentId = String(agent?.id ?? "").trim();
        if (!agentId) {
            return {
                ok: false,
                issueId,
                issueHref,
                agentId: null,
                agentHref: null,
                model,
                error: "agent.start returned no agent id.",
            };
        }

        const delivery = await agentFns.deliver({
            to: agentId,
            type: "user",
            text: prompt,
            key: `code-safety:investigate:${agentId}`,
            source: "code-safety",
            event: { type: "user", text: prompt, ts: Date.now() },
            wake: "now",
        });

        const agentHref = `/agent/${encodeURIComponent(agentId)}`;
        if (!delivery?.delivered && !delivery?.duplicate) {
            return {
                ok: false,
                issueId,
                issueHref,
                agentId,
                agentHref,
                model,
                error: `Agent ${agentId} was started, but initial prompt delivery failed (${delivery?.reason ?? "unknown"}).`,
            };
        }

        return {
            ok: true,
            issueId,
            issueHref,
            agentId,
            agentHref,
            model,
        };
    } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            issueId,
            issueHref,
            agentId: null,
            agentHref: null,
            model,
            error: `Failed to start investigation agent: ${detail}`,
        };
    }
}
