import { test, expect, beforeAll } from "bun:test";
import { readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testCtx } from "../../../../src/$test";

// Every sheet in examples/demo is drawn on the ctx a wireframer board gets (all functions, empty state, no session):
// the examples are the engine's regression suite. A sheet that throws, or whose drawing prints
// diagramer.draw.check problems in its red note, fails here.
const repo = join(import.meta.dir, "../../../..");
const dir = join(repo, "plugins/diagramer/examples/demo/boards");
let ctx: any;

beforeAll(async () => {
    // svg and diagrams are optional official plugins: a workspace that names them mounts them.
    const workdir = join(repo, ".test-tmp/diagramer-examples");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(join(workdir, "workspace.json"), JSON.stringify({ modules: { svg: {}, diagrams: {} } }));
    const registry = (await testCtx({ workdir, env: { PROCS_PLUGINS: "./plugins" } })).state.registry;
    const bare: any = { state: {}, env: {}, session: null };
    const at = (node: any): any => new Proxy(node, {
        get(target, key) {
            const v = target[key as any];
            if (typeof v === "function") return (opts?: any) => v(bare, null, opts);
            return v && typeof v === "object" ? at(v) : v;
        },
    });
    bare.fns = at(registry);
    ctx = bare;
}, 60_000);

for (const file of readdirSync(dir).filter(f => f.endsWith(".ts"))) {
    test(`example ${file} draws without problems`, async () => {
        const id = file.replace(/\.ts$/, "");
        let body = "";
        const scope = { id, number: "01", title: "demo", folder: "plugins/diagramer/examples/demo", parts: {}, board: (o: { body: string }) => (body = o.body) };
        await (await import(join(dir, file))).default(ctx, scope);
        expect(body).toContain("<svg");
        expect(body).not.toContain("color:#da1e28");
    });
}
