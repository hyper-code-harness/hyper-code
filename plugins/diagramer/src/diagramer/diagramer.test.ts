import { test, expect } from "bun:test";
import selectable from "./selectable";
import flow from "./flow";
import scenario from "./scenario";
import flowDiagram from "../../../svg/src/svg/flowDiagram";
import measureText from "../../../svg/src/svg/measureText";
import scenarioDiagram from "../../../diagrams/src/diagrams/scenarioDiagram";
import scenarioValidate from "../../../diagrams/src/diagrams/scenarioValidate";
import sequenceDiagram from "../../../diagrams/src/diagrams/sequenceDiagram";

const ctx: any = { fns: {
    svg: { measureText: (o: any) => measureText(ctx, null, o), flowDiagram: (o: any) => flowDiagram(ctx, null, o) },
    diagrams: { scenarioDiagram: (o: any) => scenarioDiagram(ctx, null, o), scenarioValidate: (o: any) => scenarioValidate(ctx, null, o), sequenceDiagram: (o: any) => sequenceDiagram(ctx, null, o) },
    diagramer: { selectable: (o: any) => selectable(ctx, null, o) },
} };
const ids = (html: string) => [...html.matchAll(/data-widget-id="([^"]*)"/g)].map(m => m[1]);

test("selectable prefixes ids with the sheet, sanitizes them and makes the svg fluid", () => {
    const html = selectable(ctx, null, { sheet: "auth", svg: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" viewBox="0 0 300 100"><g data-node-id="a b&amp;c"><rect/></g></svg>', attrs: ["data-node-id"], labels: { "a b&c": "Label <x>" } });
    expect(ids(html)).toEqual(["auth.a_b_c"]);
    expect(html).toContain('data-selection-label="Label &lt;x&gt;"');
    expect(html).toContain("max-width:300px");
    expect(html).not.toMatch(/<svg[^>]*\swidth="300"/);
    expect(() => selectable(ctx, null, { sheet: "Bad id", svg: "<svg/>", attrs: ["data-node-id"] })).toThrow();
    expect(() => selectable(ctx, null, { sheet: "ok", svg: "<svg/>", attrs: ["onclick"] })).toThrow();
});

test("flow tags every node and edge, including bundled edges", async () => {
    const nodes = [{ id: "a", label: "Start" }, { id: "b", label: "Ok?", shape: "diamond" as const }, { id: "c", label: "Done" }, { id: "stop", label: "Stop" }];
    const edges = [{ from: "a", to: "b" }, { from: "b", to: "c", label: "Yes" }, { from: "b", to: "stop", label: "No", bundle: "s" }, { from: "a", to: "stop", bundle: "s" }];
    const html = await flow(ctx, null, { sheet: "main", nodes, edges });
    const got = ids(html);
    for (const n of nodes) expect(got).toContain("main." + n.id);
    for (const e of edges) expect(got).toContain(`main.${e.from}--${e.to}`);
    expect(new Set(got).size).toBe(got.length);
    expect(html).toContain('data-selection-label="Ok? → Yes"');
    expect(html).toContain("#0f62fe");
});

test("scenario tags actors, messages, actions and nested phases with their labels", async () => {
    const model = { actors: [{ id: "u", label: "User" }, { id: "s", label: "Server" }], steps: [
        { type: "phase" as const, id: "p", title: "Phase", steps: [
            { type: "message" as const, id: "m", from: "u", to: "s", label: "Hi", kind: "request" as const },
            { type: "action" as const, id: "x", actor: "s", label: "Think" },
            { type: "phase" as const, id: "inner", title: "Inner", steps: [] },
        ] },
    ] };
    const html = await scenario(ctx, null, { sheet: "login", model });
    expect(ids(html).sort()).toEqual(["login.inner", "login.m", "login.p", "login.s", "login.u", "login.x"]);
    expect(html).toContain('data-selection-label="request: Hi"');
    await expect(scenario(ctx, null, { sheet: "login", model: { actors: [], steps: [{ type: "action", id: "x", actor: "nobody", label: "?" }] } })).rejects.toThrow();
});
