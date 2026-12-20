import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import photoFile from "./photoFile";
import photoRoute from "./$route_photo_GET";
import photosPage from "./photosPage";
import photosPageDraw from "./photosPageDraw";

const tmpDirs: string[] = [];
function makeTmpLib(): string {
    const dir = join(tmpdir(), `apple-photos-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    mkdirSync(join(dir, "resources", "derivatives", "A"), { recursive: true });
    mkdirSync(join(dir, "originals", "A"), { recursive: true });
    mkdirSync(join(dir, "resources", "derivatives", "B"), { recursive: true });
    tmpDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const UUID_A = "A1111111-1111-4111-8111-111111111111";
const UUID_B = "B2222222-2222-4222-8222-222222222222";

describe("apple.photoFile", () => {
    test("rejects malformed UUIDs and path traversal", async () => {
        const lib = makeTmpLib();
        expect(await photoFile({} as any, null, { uuid: "../etc/passwd", libraryDir: lib })).toBeNull();
        expect(await photoFile({} as any, null, { uuid: "", libraryDir: lib })).toBeNull();
    });

    test("prefers 105_c derivative for thumb and 102_o / direct original for full", async () => {
        const lib = makeTmpLib();
        writeFileSync(join(lib, "resources", "derivatives", "A", `${UUID_A}_1_105_c.jpeg`), "thumb-bytes");
        writeFileSync(join(lib, "resources", "derivatives", "A", `${UUID_A}_1_102_o.jpeg`), "full-bytes");
        writeFileSync(join(lib, "resources", "derivatives", "B", `${UUID_B}.THM`), "video-poster");

        const thumb = await photoFile({} as any, null, { uuid: UUID_A.toLowerCase(), size: "thumb", libraryDir: lib });
        expect(thumb?.source).toBe("derivative");
        expect(thumb?.path.endsWith("_1_105_c.jpeg")).toBe(true);
        expect(thumb?.contentType).toBe("image/jpeg");

        const full = await photoFile({} as any, null, { uuid: UUID_A, size: "full", libraryDir: lib });
        expect(full?.source).toBe("derivative");
        expect(full?.path.endsWith("_1_102_o.jpeg")).toBe(true);

        const poster = await photoFile({} as any, null, { uuid: UUID_B, size: "thumb", libraryDir: lib });
        expect(poster?.path.endsWith(".THM")).toBe(true);
        expect(poster?.contentType).toBe("image/jpeg");
    });

    test("route returns 200 image bytes and 404 when missing", async () => {
        const lib = makeTmpLib();
        const filePath = join(lib, "resources", "derivatives", "A", `${UUID_A}_1_105_c.jpeg`);
        writeFileSync(filePath, "fake-jpeg");
        const stubCtx = {
            fns: {
                apple: {
                    photoFile: (opts: any) => photoFile(stubCtx as any, null, { ...opts, libraryDir: lib }),
                },
            },
        } as unknown as Context;

        const ok = await photoRoute(stubCtx, null, { req: new Request(`http://localhost/apple/photo?uuid=${UUID_A}&size=thumb`) });
        expect(ok.status).toBe(200);
        expect(ok.headers.get("content-type")).toBe("image/jpeg");
        expect(await ok.text()).toBe("fake-jpeg");

        const miss = await photoRoute(stubCtx, null, { req: new Request(`http://localhost/apple/photo?uuid=${UUID_B}`) });
        expect(miss.status).toBe(404);
    });
});

describe("apple.photosPage", () => {
    const samplePhotos = [
        {
            uuid: UUID_A,
            at: "2026-12-19T14:00:00.000Z",
            atLocal: "2026-12-19 14:00:00",
            kind: "photo",
            favorite: true,
            location: { lat: 38.7223, lon: -9.1393 },
            persons: ["Alice"],
            albums: ["Lisbon"],
            filename: "IMG_0001.HEIC",
        },
        {
            uuid: UUID_B,
            at: "2026-12-18T10:30:00.000Z",
            atLocal: "2026-12-18 10:30:00",
            kind: "video",
            favorite: false,
            location: null,
            persons: [],
            albums: [],
            filename: "MOV_0002.MOV",
        },
    ];

    function makeCtx() {
        const ctx: any = {
            fns: {
                apple: {
                    photos: async () => ({ from: "2026-11-20", to: "2026-12-20", inRange: 2, count: 2, photos: samplePhotos }),
                    photoAlbums: async () => ({ assets: 42, albums: [{ title: "Lisbon", count: 5 }], persons: [{ name: "Alice", faces: 12 }] }),
                    photosPageDraw: (m: any) => photosPageDraw(ctx, null, m),
                },
                rpc: {
                    url: ({ fn, params }: { fn: string; params?: Record<string, unknown> }) => {
                        const keys = Object.keys(params ?? {});
                        return keys.length ? `/rpc/${fn}?${encodeURIComponent(JSON.stringify(params))}` : `/rpc/${fn}`;
                    },
                },
            },
        };
        return ctx as Context;
    }

    test("builds grid model, filters by favorite/kind, and draws HTML without scripts", async () => {
        const ctx = makeCtx();
        const model = await photosPage(ctx, null, { favorite: "1", onlyModel: true }) as any;
        expect(model.mode).toBe("grid");
        expect(model.items).toHaveLength(1);
        expect(model.items[0].uuid).toBe(UUID_A);
        expect(model.albums[0].title).toBe("Lisbon");

        const html = await photosPage(ctx, null, {}) as string;
        expect(html).toContain('data-apple-photos="grid"');
        expect(html).toContain(`/apple/photo?uuid=${UUID_A}&amp;size=thumb`);
        expect(html).not.toContain("<script");
    });

    test("builds detail model with prev/next navigation and clickable person/album links", async () => {
        const ctx = makeCtx();
        const model = await photosPage(ctx, null, { selected: UUID_A, onlyModel: true }) as any;
        expect(model.mode).toBe("detail");
        expect(model.selected.uuid).toBe(UUID_A);
        expect(model.selected.prevHref).toBeNull();
        expect(model.selected.nextHref).toContain(UUID_B);
        expect(model.selected.location.mapHref).toContain("38.7223,-9.1393");

        const html = photosPageDraw(ctx, null, model);
        expect(html).toContain('data-apple-photos="detail"');
        expect(html).toContain("Alice");
        expect(html).toContain("Lisbon");
    });
});
