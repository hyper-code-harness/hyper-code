import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("widgets emit an escaped optional canvas identity without replacing automation IDs", async () => {
    const { fns: { w } } = await mkTestCtx();
    const widgetId = 'deal"<north>';
    const samples = [
        w.badge({ text: "New", widgetId, marks: { id: "north" } }),
        w.button({ label: "Open", widgetId, marks: { id: "north" } }),
        w.card({ title: "Deal", body: "", widgetId }),
        w.heading({ title: "Deals", widgetId }),
        w.listRow({ label: "North", widgetId }),
    ];
    for (const html of samples) expect(html).toContain('data-widget-id="deal&quot;&lt;north&gt;"');
    for (const html of samples.slice(0, 2)) expect(html).toContain('data-id="north"');
    expect(w.card({ body: "" })).not.toContain("data-widget-id");
});
