// The right inspector panel is a STATIC shell with six slots. Sections are
// rendered by ui.agentMetaSection and placed into id-addressable slots; a
// pushed ui.metaSection event then makes the client re-fetch exactly one
// section through ui.agentMetaSectionHtml and swap it in place — the shell,
// the scroll position and the other sections never move.
//
// Agent settings comes first. It used to be Automation, on the reasoning that
// Automation is the only section always present — but the switches that decide
// what the agent DOES with every prompt (function retrieval, procedural
// memory) are what the user reaches for, while triggers are consulted rarely.
// Settings is also always present, so nothing above it can open the panel with
// a blank gap.
//
// This used to be one live region around the whole <aside>: every plan tick
// re-rendered everything, and every <details> lost its "open" state, so the
// panel collapsed under the user's hands while an agent was working.
/** Renders the agent inspector panel shell with its six sections. */
/**
 * Render the metadata panel for an agent.
 *
 * The returned <aside> carries no live behavior of its own. Each section slot
 * is a div with id "agent-meta-<section>-<agentId>"; the client redraws one
 * slot at a time when the server pushes ui.metaSection for it.
 *
 * @param opts.agent Agent associated with the operation.
 * @param opts.team Direct delegated children with their plans, stored models and requested reasoning preferences.
 * @param opts.archivedTeam Archived children with stored models and requested reasoning preferences displayed by the Team filter.
 * @param opts.models Models grouped by provider, used by the parked-agent switcher.
 * @param opts.accounts Credential accounts with their quota, used by the parked-agent switcher.
 * @param opts.extraSettings Trusted HTML blocks answered by the `ui.agentSettings` point, appended to the settings section.
 * @param opts.now Current time in ms since epoch, handed to the sections that count time. @default Date.now()
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent associated with the operation. */ agent: types.agent.Agent;
    /** Direct delegated children with their existing plans. */ team?: Array<{ id: string; title: string; model?: string; reasoningEffort?: types.llm.ReasoningEffort; runState: string; status: string; plan: any; summary: string | null; updatedAt: number; archivedAt?: number | null }>;
    /** Archived delegated children displayed by the Team filter. */ archivedTeam?: Array<{ id: string; title: string; model?: string; reasoningEffort?: types.llm.ReasoningEffort; runState: string; status: string; plan: any; summary: string | null; updatedAt: number; archivedAt?: number | null }>;
    /** Models grouped by provider, used by the parked-agent switcher. */ models?: Record<string, string[]>;
    /** Credential accounts with their quota, used by the parked-agent switcher. */ accounts?: Array<{ provider: string; account: string; label: string; model: string; available: boolean; usedPercent: number | null; resetsAt: number | null; parkedAgents: number }>;
    /** Active durable wake, cron and condition triggers for this agent. */ triggers?: any[];
    /** Trusted HTML blocks answered by the `ui.agentSettings` point, appended to the settings section. */ extraSettings?: string[];
    /** Current time in ms since epoch, handed to the sections that count time. @default Date.now() */ now?: number;
    /** Render the inspector as its collapsed rail. */ collapsed?: boolean }): string {
    const esc = (s: any) => ctx.fns.w.escape({ text: s });
    const agent = opts.agent;
    const slot = (section: "goal" | "knowledge" | "automation" | "settings" | "team" | "plan") =>
        `<div id="agent-meta-${section}-${esc(agent.id)}" data-meta-section="${section}">`
        + ctx.fns.ui.agentMetaSection({ agent, section, team: opts.team, archivedTeam: opts.archivedTeam, models: opts.models, accounts: opts.accounts, triggers: opts.triggers, extraSettings: opts.extraSettings, now: opts.now })
        + `</div>`;
    const collapsed = opts.collapsed === true;
    return `<aside id="agent-meta-${esc(agent.id)}" data-agent-meta-panel class="glass-panel agent-meta-panel${collapsed ? ' agent-meta-collapsed' : ''} my-2 mr-2 ml-1 flex h-[calc(100%-1rem)] w-80 shrink-0 flex-col overflow-hidden rounded-2xl border border-ui-border text-base-content shadow-sm">
      <header class="glass-bar flex h-9 shrink-0 items-center gap-2 border-b border-ui-border px-2">
        ${ctx.fns.w.pressable({ html: '<i class="ph ph-sidebar-simple" aria-hidden="true"></i>', label: collapsed ? 'Expand agent inspector' : 'Collapse agent inspector', marks: { action: 'toggle-agent-meta' }, attrs: { "data-agent-meta-toggle": true, "aria-expanded": String(!collapsed) }, class: 'agent-meta-toggle flex size-7 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-base-100/55 hover:text-base-content' })}<span data-agent-meta-label class="min-w-0 flex-1 truncate text-xs font-semibold text-base-content">Agent inspector</span>${ctx.fns.auth?.onlineRegion?.({ agentId: agent.id }) ?? ""}<span data-agent-meta-label class="font-mono text-3xs text-faint">${esc(agent.id)}</span>
      </header>
      <div data-agent-meta-content class="flex-1 overflow-y-auto bg-transparent">
        ${slot("settings")}
        ${slot("automation")}
        ${slot("goal")}
        ${slot("knowledge")}
        ${slot("team")}
        ${slot("plan")}
      </div>
    </aside>`;
}
