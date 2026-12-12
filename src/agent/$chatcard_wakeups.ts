// Panel card: the chat's wake-ups, schedules and watches that are still active; hidden when there are none.
// A row opens jobs.wakePopup.
export default {
    title: "Wake-ups",
    icon: "ph-alarm",
    order: 50,
    async render(ctx: Context, _session: Session | null, view: types.chat.RenderContext): Promise<types.chat.CardRow[] | null> {
        // The same words as the alarm beside the chat input (jobs.wakeups), in the server's zone; a click opens the
        // wake-ups popup with Run now, Cancel and the add form.
        const wakes = await ctx.fns.jobs.wakeups({ agentId: view.agent.id }).catch(() => []);
        if (!wakes.length) return null;
        const popup = { method: "jobs.wakePopup", params: { agentId: view.agent.id } };
        return wakes.slice(0, 4).map((w) => ({ icon: `ph-${w.icon}`, label: w.what.slice(0, 80), hint: w.kind === "watch" ? w.repeat : w.when, popup }));
    },
} satisfies types.chat.Card;
