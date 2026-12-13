import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Bytes that are not valid UTF-8: decoding them as text would show U+FFFD and an autosave would corrupt the file.
const BINARY = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0xff, 0xfe, 0x80, 0x81, 0x00, 0xc3]);

async function withDir(fn: (dir: string) => Promise<void>) {
    const dir = await mkdtemp(join(tmpdir(), "hyper-view-"));
    try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

describe("files.view — binary, 3D and unknown files", () => {
    test("a GLB renders the local three.js viewer, never Code/Edit, with a download link", async () => {
        const ctx = await mkTestCtx();
        await withDir(async dir => {
            const path = join(dir, "part.glb");
            await writeFile(path, BINARY);
            const url = await ctx.fns.files.browserUrl({ path });
            for (const tab of ["", "preview", "code", "edit"] as const) {
                const { html } = await ctx.fns.files.view({ path, isDir: false, tab, wide: true, assetsBase: true });
                expect(html).toContain(`data-file-model data-src="${url}?raw=1"`);
                expect(html).toContain(`<script src="/files/model.js"></script>`);
                expect(html).not.toContain("cdn");
                expect(html).not.toContain(">Code<");
                expect(html).not.toContain(">Edit<");
                expect(html).not.toContain("cm-editor");
                expect(html).not.toContain("\uFFFD");
                expect(html).toContain(`download="part.glb"`);
                expect(html).toContain(`href="${url}?raw=1"`);
                expect(html).toContain("GLB · 14 B");
            }
        });
    });

    test("an unknown extension is never read as text and offers a download", async () => {
        const ctx = await mkTestCtx();
        await withDir(async dir => {
            for (const file of ["blob.bin", "weights.safetensors", "archive.xyz", "noext"]) {
                const path = join(dir, file);
                await writeFile(path, BINARY);
                for (const tab of ["", "code", "edit"] as const) {
                    const { html } = await ctx.fns.files.view({ path, isDir: false, tab });
                    expect(html).toContain(`data-file-media="binary"`);
                    expect(html).toContain(`download="${file}"`);
                    expect(html).not.toContain(">Code<");
                    expect(html).not.toContain(">Edit<");
                    expect(html).not.toContain("cm-editor");
                    expect(html).not.toContain("data-file-code");
                    expect(html).not.toContain("\uFFFD");
                }
            }
        });
    });

    test("known text types keep Code and Edit", async () => {
        const ctx = await mkTestCtx();
        await withDir(async dir => {
            for (const [file, body] of [["a.ts", "const x = 1;\n"], ["notes.txt", "hello\n"], ["data.csv", "a,b\n1,2\n"], ["Makefile", "all:\n\techo hi\n"], [".env.local", "A=1\n"], ["scene.gltf", "{\"asset\":{\"version\":\"2.0\"}}"]] as const) {
                const path = join(dir, file);
                await writeFile(path, body);
                const code = await ctx.fns.files.view({ path, isDir: false, tab: "code" });
                expect(code.html).toContain("data-file-code");
                expect(code.html).toContain(">Code<");
                expect(code.html).toContain(">Edit<");
                expect(code.html).not.toContain(`data-file-media="binary"`);
                const edit = await ctx.fns.files.view({ path, isDir: false, tab: "edit" });
                expect(edit.html).toContain("cm-editor");
            }
            const md = join(dir, "README.md");
            await writeFile(md, "# Title\n");
            expect((await ctx.fns.files.view({ path: md, isDir: false })).html).toContain("data-file-prose");
        });
    });

    test("the GLB raw endpoint streams exact bytes with the glTF type, and the viewer script is served", async () => {
        const ctx = await mkTestCtx();
        await withDir(async dir => {
            const path = join(dir, "part.glb");
            await writeFile(path, BINARY);
            const raw = await ctx.fns.files.rawResponse({ path });
            expect(raw.headers.get("content-type")).toBe("model/gltf-binary");
            expect(new Uint8Array(await raw.arrayBuffer())).toEqual(BINARY);
        });
        const script = await ctx.fns.procs.http.dispatch({ url: "/files/model.js" });
        expect(script.status).toBe(200);
        const js = await script.text();
        expect(js).toContain("data-file-model");
        expect(js).not.toMatch(/https?:\/\/(?:cdn|unpkg|esm\.sh)/);
    });
});
