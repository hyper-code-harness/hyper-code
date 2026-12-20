import { describe, expect, test } from "bun:test";
import badge from "./$chatbadge_workspace";

function mkCtx(home = "/Users/alice"): Context {
    return { env: { HOME: home } } as unknown as Context;
}

function mkView(workspaceDir: string | undefined, workspaceHost = ""): types.chat.RenderContext {
    return {
        agent: { id: "a1", workspaceDir, workspaceHost },
        parent: null,
        inheritedCount: 0,
    } as unknown as types.chat.RenderContext;
}

describe("$chatbadge_workspace", () => {
    test("returns null when workspaceDir is empty or whitespace", () => {
        expect(badge.render(mkCtx(), null, mkView(undefined))).toBeNull();
        expect(badge.render(mkCtx(), null, mkView(""))).toBeNull();
        expect(badge.render(mkCtx(), null, mkView("   "))).toBeNull();
    });

    test("formats local paths relative to HOME and keeps the full path in title", () => {
        const item = badge.render(mkCtx("/Users/alice"), null, mkView("/Users/alice/aileron/wingbox"));
        expect(item).toEqual({
            icon: "ph-folder-open",
            label: "~/aileron/wingbox",
            title: "Files · /Users/alice/aileron/wingbox",
            popup: {
                method: "ui.previewFile",
                params: { path: "/Users/alice/aileron/wingbox", mode: "auto", title: "/Users/alice/aileron/wingbox" },
            },
        });

        const homeExact = badge.render(mkCtx("/Users/alice/"), null, mkView("/Users/alice/"));
        expect(homeExact?.label).toBe("~");
        expect(homeExact?.title).toBe("Files · /Users/alice/");

        // Sibling directory sharing HOME as a string prefix must not be rewritten to ~.
        const sibling = badge.render(mkCtx("/Users/alice"), null, mkView("/Users/alice2/proj"));
        expect(sibling?.label).toBe("/Users/alice2/proj");
    });

    test("shortens deep paths longer than 32 characters to the last two segments", () => {
        const deepHome = badge.render(
            mkCtx("/Users/alice"),
            null,
            mkView("/Users/alice/work/clients/acme-corp/services/billing-api"),
        );
        expect(deepHome?.label).toBe("…/services/billing-api");
        expect(deepHome?.title).toBe("Files · /Users/alice/work/clients/acme-corp/services/billing-api");

        const deepAbs = badge.render(
            mkCtx("/Users/alice"),
            null,
            mkView("/var/lib/containers/deployments/prod/api-server"),
        );
        expect(deepAbs?.label).toBe("…/prod/api-server");
        expect(deepAbs?.title).toBe("Files · /var/lib/containers/deployments/prod/api-server");

        // Two-segment paths under ~ have no intermediate segment to elide.
        const twoSegHome = badge.render(
            mkCtx("/Users/alice"),
            null,
            mkView("/Users/alice/very-long-parent-directory/very-long-repo-name"),
        );
        expect(twoSegHome?.label).toBe("~/very-long-parent-directory/very-long-repo-name");
    });

    test("formats remote paths as host:shortDir without replacing local HOME", () => {
        const shortRemote = badge.render(mkCtx("/Users/alice"), null, mkView("/srv/app", "prod"));
        expect(shortRemote).toEqual({
            icon: "ph-hard-drives",
            label: "prod:/srv/app",
            title: "Remote files · prod:/srv/app",
            popup: {
                method: "ui.previewFile",
                params: { path: "/srv/app", host: "prod", mode: "auto", title: "prod:/srv/app" },
            },
        });

        const samePrefixRemote = badge.render(mkCtx("/Users/alice"), null, mkView("/Users/alice/repo", "devbox"));
        expect(samePrefixRemote?.label).toBe("devbox:/Users/alice/repo");

        const deepRemote = badge.render(
            mkCtx("/Users/alice"),
            null,
            mkView("/mnt/data/experiments/2026/transformers/run-42", "gpu-1"),
        );
        expect(deepRemote?.label).toBe("gpu-1:…/transformers/run-42");
        expect(deepRemote?.title).toBe("Remote files · gpu-1:/mnt/data/experiments/2026/transformers/run-42");
    });
});
