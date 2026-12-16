import { expect, test } from "bun:test";
import { testCtx } from "../$test";

const ctx = await testCtx();

test("git.diffPageDraw renders accordion with highlighted diff lines", () => {
    const html = ctx.fns.git.diffPageDraw({
        dir: "/repo",
        branch: "main",
        totalFiles: 1,
        totalAdded: 2,
        totalRemoved: 1,
        files: [
            {
                path: "src/app.ts",
                scope: "unstaged",
                statusLabel: "unstaged",
                added: 2,
                removed: 1,
                openByDefault: true,
                lines: [
                    { kind: "hunk", text: "@@ -1,3 +1,4 @@" },
                    { kind: "del", text: "-old()" },
                    { kind: "add", text: "+newOne()" },
                    { kind: "add", text: "+newTwo()" },
                ],
            },
        ],
    });

    expect(html).toContain("<details class=\"gd-file\" open>");
    expect(html).toContain("src/app.ts");
    expect(html).toContain("gd-l-add");
    expect(html).toContain("gd-l-del");
    expect(html).toContain("+2");
    expect(html).toContain("-1");
});

test("git.diffPage builds model for current repo", async () => {
    const model = await ctx.fns.git.diffPage({ onlyModel: true });
    expect(typeof model).toBe("object");
    expect((model as types.git.DiffPageModel).dir).toBeTruthy();
    expect((model as types.git.DiffPageModel).branch).toBeTruthy();
});
