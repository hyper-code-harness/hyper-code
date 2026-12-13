import { describe, expect, test } from "bun:test";
import frame from "./frame";

const ctx: any = { fns: { w: { escape: ({ text }: { text: string }) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;") } } };

describe("rpc.frame", () => {
    test("allow passes a permissions policy to the iframe, escaped", () => {
        const html = frame(ctx, null, { src: "/dicomviewer/page", title: "Study", allow: "fullscreen" });
        expect(html).toContain(' allow="fullscreen"');
        expect(frame(ctx, null, { src: "/x", title: "x", allow: 'a"b' })).toContain(' allow="a&quot;b"');
    });

    test("without allow the iframe carries no allow attribute", () => {
        expect(frame(ctx, null, { src: "/x", title: "x" })).not.toContain(" allow=");
        expect(frame(ctx, null, { srcdoc: "<p>hi</p>", title: "x" })).not.toContain(" allow=");
    });
});
