/**
 * Draws the Subscription type → Model → Account picker from its model, as embeddable HTML.
 *
 * The pure half of agent.modelPickerHtml (docs/draw-functions.md): it reads nothing and decides nothing, so a
 * design board or a test draws the picker with a model written by hand. Three columns: the subscription types (own
 * ones, then Hyper nodes under "via proxy"), the models of the chosen one, the accounts of the chosen model. In
 * `agent` mode an account posts its route to the agent's model route; in `form` mode a click writes the route into
 * the enclosing form's hidden `model` input.
 * @param opts.mode "agent" posts the choice for opts.agentId; "form" fills a hidden input.
 * @param opts.agentId Agent whose route an account sets, in agent mode.
 * @param opts.route Form mode: the route the hidden `model` input starts with.
 * @param opts.routeLabel Form mode: that route as shown above the picker; "—" when none is chosen.
 * @param opts.providers The subscription types in order, each with its models and their accounts; none draws "No configured model providers are available.".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** "agent" posts the choice for opts.agentId; "form" fills a hidden input. */
    mode: "agent" | "form";
    /** Agent whose route an account sets, in agent mode. */
    agentId?: string;
    /** Form mode: the route the hidden `model` input starts with. */
    route?: string;
    /** Form mode: that route as shown above the picker; "—" when none is chosen. */
    routeLabel?: string;
    /** The subscription types in order, each with its models and their accounts. */
    providers: Array<{
        /** Its name in the first column: "Claude", "OpenAI API", or the name of a Hyper node. */ name: string;
        /** A Hyper node relaying models: listed under "via proxy" with a proxy mark instead of a logo. */ proxy: boolean;
        /** Model route whose logo stands before the name (own providers). */ logo?: string;
        /** How many models it has, as shown. */ count: string;
        /** Accessible name of its row: "Show Codex models". */ label: string;
        /** The one whose models are shown when the picker opens. */ selected: boolean;
        /** Heading of its third column: "3. Account", or "3. Managed on host" for a node. */ accountsHeading: string;
        /** One sentence above the accounts: whose credentials these are and what choosing one changes. */ note: string;
        /** Its models, in order. */
        models: Array<{
            /** Model id as shown: "gpt-6-sol". */ name: string;
            /** The model the chat runs on now. */ current: boolean;
            /** The one whose accounts are shown when the picker opens. */ selected: boolean;
            /** The accounts this model can run on. */
            accounts: Array<{
                /** "main", the account's name, or "Use model on host" for a node. */ name: string;
                /** Plan and quota: "Team · 16% left". */ detail: string;
                /** On the right of the row: "current", "Quota exhausted", "Reconnect required in LLM connections". */ status?: string;
                /** It cannot be chosen: a red dot and no action. */ disabled: boolean;
                /** The route the chat runs on now. */ current: boolean;
                /** The route choosing it sets: "codex/persona:gpt-6-sol". */ route: string;
                /** Shared Claude account choosing it switches to, when the Claude pool is on. */ claudeAccount?: string;
            }>;
        }>;
    }>;
}): string {
    const esc = (value: unknown) => ctx.fns.w.escape({ text: String(value ?? "") });
    if (!opts.providers.length) return ctx.fns.w.empty({ title: "No configured model providers are available.", icon: "warning" });
    const form = opts.mode === "form";
    const navRow = (provider: (typeof opts.providers)[number], providerIndex: number) => ctx.fns.w.listRow({
        label: provider.name,
        meta: provider.proxy ? "proxy" : undefined,
        icon: provider.proxy ? "arrows-left-right" : undefined,
        lead: provider.proxy ? undefined : ctx.fns.ui.modelLogo({ model: provider.logo ?? "", bare: true, compact: true }),
        hint: provider.count,
        action: { action: "select-model-provider" },
        attrs: { "data-model-provider-tab": true, "aria-selected": String(provider.selected), "aria-label": provider.label, onclick: providerScript(providerIndex) },
    });
    const own = opts.providers.map((provider, i) => provider.proxy ? "" : navRow(provider, i)).join("");
    const proxied = opts.providers.map((provider, i) => provider.proxy ? navRow(provider, i) : "").join("");
    const providerNav = own + (proxied ? ctx.fns.w.listSection({ title: "via proxy", rows: proxied }) : "");

    const providerPanels = opts.providers.map(provider => {
        // Column 2 tabs use aria-selected alone (like column 1): w.listRow paints aria-current and aria-selected="true"
        // with the same selection highlight, so setting current here would leave two models highlighted on click.
        const modelNav = provider.models.map((model, index) => ctx.fns.w.listRow({
            label: model.name,
            action: { action: "select-picker-model" },
            attrs: { "data-picker-model-tab": true, "aria-selected": String(model.selected), onclick: modelScript(index) },
        })).join("");
        const accountPanels = provider.models.map(model => {
            const rows = model.accounts.map(account => ctx.fns.w.listRow({
                label: account.name,
                detail: account.detail,
                hint: account.status,
                dot: account.disabled ? "error" : undefined,
                current: account.current,
                action: account.disabled ? undefined : form ? { action: "select-model" } : { post: `/agent/${encodeURIComponent(opts.agentId ?? "")}/model`, vals: { model: account.route, scope: "agent", ...(account.claudeAccount !== undefined ? { claudeAccount: account.claudeAccount } : {}) } },
                attrs: {
                    "data-model-route": account.route,
                    "data-claude-account": account.claudeAccount ?? "",
                    "aria-disabled": account.disabled ? "true" : undefined,
                    onclick: !account.disabled && form ? FORM_SELECT : undefined,
                },
            })).join("");
            return `<div data-picker-model-panel${model.selected ? "" : " hidden"}>${ctx.fns.w.heading({ title: provider.accountsHeading })}${ctx.fns.w.box({ body: esc(provider.note) })}${ctx.fns.w.list({ body: rows, label: "Accounts" })}</div>`;
        }).join("");
        return `<div data-model-provider-panel${provider.selected ? "" : " hidden"}>${ctx.fns.w.masterDetail({ master: ctx.fns.w.heading({ title: "2. Model" }) + ctx.fns.w.list({ body: modelNav, label: "Models" }), detail: accountPanels })}</div>`;
    }).join("");

    const picker = ctx.fns.w.masterDetail({ master: ctx.fns.w.heading({ title: "1. Subscription type" }) + ctx.fns.w.list({ body: providerNav, label: "Subscription types" }), detail: providerPanels, attrs: { "data-model-picker": true } });
    if (form) return `<div data-model-picker-field><input type="hidden" name="model" value="${esc(opts.route)}"><input type="hidden" name="claudeAccount" value="">`
        + ctx.fns.w.box({ body: `Model: <span data-model-picker-current>${esc(opts.routeLabel)}</span>`, mix: { text: "small", ink: "muted", mono: true, padY: "s2" } })
        + picker + `</div>`;
    return picker;
}

// The three columns are switched in the browser, with no request: a click shows the panel of the chosen row.
function providerScript(index:number){return `const root=this.closest('[data-model-picker]');root.querySelectorAll('[data-model-provider-tab]').forEach((tab,i)=>tab.setAttribute('aria-selected',String(i===${index})));root.querySelectorAll('[data-model-provider-panel]').forEach((panel,i)=>panel.hidden=i!==${index})`;}
const FORM_SELECT = `const field=this.closest('[data-model-picker-field]');const route=this.dataset.modelRoute;field.querySelector('input[name=model]').value=route;field.querySelector('input[name=claudeAccount]').value=this.dataset.claudeAccount||'';field.querySelector('[data-model-picker-current]').textContent=route;field.querySelectorAll('[data-model-route]').forEach(b=>b.toggleAttribute('aria-current',b===this))`;
function modelScript(index:number){return `const panel=this.closest('[data-model-provider-panel]');panel.querySelectorAll('[data-picker-model-tab]').forEach((tab,i)=>tab.setAttribute('aria-selected',String(i===${index})));panel.querySelectorAll('[data-picker-model-panel]').forEach((item,i)=>item.hidden=i!==${index})`;}
