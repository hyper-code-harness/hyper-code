import { resolve } from "node:path";

type IssueRecord = {
    id?: number | string;
    key?: string;
    title?: string;
};

type IssuesFns = {
    list?: (o: { category?: string; q?: string; limit?: number }) => Promise<IssueRecord[]>;
    create?: (o: {
        title: string;
        body?: string;
        priority?: number;
        labels?: string[];
    }) => Promise<IssueRecord>;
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

function mapPriority(severity: string): number {
    const norm = severity.trim().toLowerCase();
    if (norm === "error" || norm === "critical" || norm === "high") return 2;
    if (norm === "warning" || norm === "warn" || norm === "medium") return 3;
    return 4;
}

function buildIssueHref(issueKey: string): string {
    const dash = issueKey.indexOf("-");
    if (dash > 0) {
        const prefix = issueKey.slice(0, dash);
        return `/issues?project=${encodeURIComponent(prefix)}&open=${encodeURIComponent(issueKey)}`;
    }
    return `/issues?open=${encodeURIComponent(issueKey)}`;
}

/**
 * Creates a Hyper Issue for a Wingbox gate finding, deduplicating against existing open issues with the same title.
 *
 * Maps Wingbox severity to Hyper issue priority (`error` -> high/2, `warning` -> medium/3, `info` -> low/4)
 * and fails gracefully when the `issues` plugin is not mounted.
 *
 * @param opts.ruleId Wingbox rule code (for example `SEC001`, `COMP002`, `ARCH004`).
 * @param opts.family Wingbox check family (for example `security`, `quality`, `arch`).
 * @param opts.severity Wingbox finding severity (`"error" | "warning" | "info"`).
 * @param opts.file Workspace-relative file path reported by Wingbox.
 * @param opts.line 1-based line number of the finding.
 * @param opts.message Finding description emitted by Wingbox.
 * @param opts.hint Optional remediation hint emitted by Wingbox.
 * @param opts.workspace Optional workspace root path for context in the issue body.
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
    },
): Promise<types.codeSafety.CreateIssueResult> {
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

    const location = file ? `${file}:${lineNum}` : `line:${lineNum}`;
    const title = `[Wingbox ${ruleId}] ${location}`;

    const issuesFns = (ctx.fns as { issues?: IssuesFns })?.issues;
    if (typeof issuesFns?.create !== "function") {
        return {
            ok: false,
            created: false,
            issueId: null,
            issueHref: null,
            title,
            error: "Hyper issues plugin is not mounted.",
        };
    }

    if (!file || !message) {
        return {
            ok: false,
            created: false,
            issueId: null,
            issueHref: null,
            title,
            error: "Finding file and message are required to create an issue.",
        };
    }

    // Deduplicate against open issues sharing the exact `[Wingbox <ruleId>] <file>:<line>` title.
    if (typeof issuesFns.list === "function") {
        try {
            const existing = await issuesFns.list({ category: "open", q: title, limit: 50 });
            const match = Array.isArray(existing)
                ? existing.find(item => String(item?.title ?? "").trim() === title)
                : undefined;
            if (match) {
                const key = String(match.key ?? match.id ?? "").trim();
                if (key) {
                    return {
                        ok: true,
                        created: false,
                        issueId: key,
                        issueHref: buildIssueHref(key),
                        title,
                    };
                }
            }
            // Best-effort dedup lookup finished with no match.
        } catch {
            // Optional list lookup failed; fall through to create.
        }
    }

    const bodyLines = [
        "Detected by Wingbox Code Safety gate.",
        "",
        `- **Rule:** \`${ruleId}\` (${family})`,
        `- **Severity:** \`${severity}\``,
        `- **Location:** \`${location}\``,
        `- **Workspace:** \`${workspace}\``,
        "",
        "### Finding",
        message,
    ];
    if (hint) {
        bodyLines.push("", "### Hint", hint);
    }

    const labels = [...new Set(["wingbox", family, ruleId].map(s => s.trim()).filter(Boolean))];

    try {
        const created = await issuesFns.create({
            title,
            body: bodyLines.join("\n"),
            priority: mapPriority(severity),
            labels,
        });
        const key = String(created?.key ?? created?.id ?? "").trim();
        if (!key) {
            return {
                ok: false,
                created: false,
                issueId: null,
                issueHref: null,
                title,
                error: "Hyper issues.create returned no issue key.",
            };
        }
        return {
            ok: true,
            created: true,
            issueId: key,
            issueHref: buildIssueHref(key),
            title,
        };
    } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            created: false,
            issueId: null,
            issueHref: null,
            title,
            error: `Failed to create issue: ${detail}`,
        };
    }
}
