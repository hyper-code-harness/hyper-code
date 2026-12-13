import { test, expect } from "bun:test";
import { testCtx } from "../../../../../src/$test";

const mk = async () => (await testCtx({ env: { PROCS_PLUGINS: "./plugins" } })) as any;

test("helpers: cards in frames, a labelled gap, arrows routed in done() without problems", async () => {
    const ctx = await mk();
    const h = ctx.fns.diagramer.draw.helpers({ sheet: "t" });
    const api = h.card("kube-apiserver", "REST", { tone: "purple", id: "api" });
    const etcd = h.store("etcd", "state", { tone: "purple", id: "etcd" });
    const plane = h.frame("Control plane", h.row([api, etcd], "stores"), { tone: "purple" });
    const node = h.group("node-1", [h.card("pod-a", undefined, { id: "pa" }), h.card("pod-b", undefined, { id: "pb" })], { tone: "green", id: "n1" });
    h.arrow(api, etcd, { label: "stores" });
    h.arrow(plane, node, { label: "pods", straight: true });
    const r = h.done(h.col([plane, node], "pods"));
    expect(r.problems).toEqual([]);
    expect(r.html).toContain("<svg");
    for (const word of ["kube-apiserver", "etcd", "Control plane", "node-1", "stores", "pods"]) expect(r.html).toContain(word);
    expect(r.html).not.toContain("#da1e28");
});

test("helpers: overlapping pieces are reported as problems and shown in red", async () => {
    const ctx = await mk();
    const h = ctx.fns.diagramer.draw.helpers({ sheet: "t" });
    const a = h.card("a", undefined, { id: "a" }), b = h.card("b", undefined, { id: "b" });
    // A gap of 0 between two cards leaves no room for the label of the arrow between them.
    h.arrow(a, b, { label: "a very long arrow label that cannot fit" });
    const r = h.done(h.row([a, b], 0));
    expect(r.problems.length).toBeGreaterThan(0);
    expect(r.html).toContain("#da1e28");
});

test("helpers: done() consumes declared arrows, a second done() starts clean", async () => {
    const ctx = await mk();
    const h = ctx.fns.diagramer.draw.helpers({ sheet: "t" });
    const a = h.card("a", undefined, { id: "a" }), b = h.card("b", undefined, { id: "b" });
    h.arrow(a, b);
    const first = h.done(h.col([a, b], 4));
    const second = h.done(h.col([h.card("c", undefined, { id: "c" })]));
    expect(first.problems).toEqual([]);
    expect(second.problems).toEqual([]);
    expect(second.html).not.toContain("t.a");
});
