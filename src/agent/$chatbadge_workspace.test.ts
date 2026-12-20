import { describe, expect, test } from "bun:test";
import badge from "./$chatbadge_workspace";

function mkCtx(home = "/home/alice"): Context {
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
        const item = badge.render(mkCtx("/home/alice"), null, mkView("/home/alice/projects/demo-app"));
        expect(item).toEqual({
            icon: "ph-folder-open",
            label: "~/projects/demo-app",
            title: "Files · /home/alice/projects/demo-app",
            popup: {
                method: "ui.previewFile",
                params: { path: "/home/alice/projects/demo-app", mode: "auto", title: "/home/alice/projects/demo-app" },
            },
        });

        const homeExact = badge.render(mkCtx("/home/alice/"), null, mkView("/home/alice/"));
        expect(homeExact?.label).toBe("~");
        expect(homeExact?.title).toBe("Files · /home/alice/");

        // Sibling directory sharing HOME as a string prefix must not be rewritten to ~.
        const sibling = badge.render(mkCtx("/home/alice"), null, mkView("/home/alice2/proj"));
        expect(sibling?.label).toBe("/home/alice2/proj");
    });

    test("shortens long paths while keeping the repo basename visible", () => {
        const deepHome = badge.render(
            mkCtx("/home/alice"),
            null,
            mkView("/home/alice/work/clients/acme-corp/services/billing-api"),
        );
        expect(deepHome?.label).toBe("…/services/billing-api");
        expect(deepHome?.title).toBe("Files · /home/alice/work/clients/acme-corp/services/billing-api");

        const deepAbs = badge.render(
            mkCtx("/home/alice"),
            null,
            mkView("/var/lib/containers/deployments/prod/api-server"),
        );
        expect(deepAbs?.label).toBe("…/prod/api-server");
        expect(deepAbs?.title).toBe("Files · /var/lib/containers/deployments/prod/api-server");

        // Long two-segment paths under ~ elide the parent so the repo basename is not clipped.
        const twoSegHome = badge.render(
            mkCtx("/home/alice"),
            null,
            mkView("/home/alice/very-long-organization-name/repo"),
        );
        expect(twoSegHome?.label).toBe("…/repo");
        expect(twoSegHome?.title).toBe("Files · /home/alice/very-long-organization-name/repo");

        const twoSegLongRepo = badge.render(
            mkCtx("/home/alice"),
            null,
            mkView("/home/alice/very-long-parent-directory/very-long-repo-name"),
        );
        expect(twoSegLongRepo?.label).toBe("…/very-long-repo-name");

        // Deep paths whose last two segments still exceed the max length fall back to the basename.
        const deepLongParent = badge.render(
            mkCtx("/home/alice"),
            null,
            mkView("/srv/very-long-organization-name/repo"),
        );
        expect(deepLongParent?.label).toBe("…/repo");
    });

    test("formats remote paths as host:shortDir without replacing local HOME", () => {
        const shortRemote = badge.render(mkCtx("/home/alice"), null, mkView("/srv/app", "prod"));
        expect(shortRemote).toEqual({
            icon: "ph-hard-drives",
            label: "prod:/srv/app",
            title: "Remote files · prod:/srv/app",
            popup: {
                method: "ui.previewFile",
                params: { path: "/srv/app", host: "prod", mode: "auto", title: "prod:/srv/app" },
            },
        });

        const samePrefixRemote = badge.render(mkCtx("/home/alice"), null, mkView("/home/alice/repo", "devbox"));
        expect(samePrefixRemote?.label).toBe("devbox:/home/alice/repo");

        const deepRemote = badge.render(
            mkCtx("/home/alice"),
            null,
            mkView("/mnt/data/experiments/2026/transformers/run-42", "gpu-1"),
        );
        expect(deepRemote?.label).toBe("gpu-1:…/transformers/run-42");
        expect(deepRemote?.title).toBe("Remote files · gpu-1:/mnt/data/experiments/2026/transformers/run-42");
    });
});
