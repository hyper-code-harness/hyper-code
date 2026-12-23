/**
 * Render a theme-aware provider mark with the model route in its accessible label.
 * Use in chat headers and model pickers. Known providers use local SVG paths;
 * unknown providers use a CPU glyph, and Hyper relay routes add a proxy indicator.
 * @param opts.model Provider-qualified model route; omitted renders the generic mark.
 * @param opts.active Animate the mark while the model is working. @default false
 * @param opts.bare Omit the border and surface for placement inside another component. @default false
 * @param opts.compact Use the smaller dense-navigation mark. @default false
 */
export default function (ctx: Context, _session: Session | null, opts: {
        /** Model identifier to use. */ model?: string | null;
        /** Whether to render the active state. */ active?: boolean;
        /** Whether to omit the surrounding logo container. */ bare?: boolean;
        /** Whether to render the compact variant. */ compact?: boolean }): string {
    const model = String(opts.model ?? '?');
    const esc = (value: string) => ctx.fns.w.escape({ text: value });
    const key = model.toLowerCase();

    // Simple Icons paths (CC0): OpenAI, Anthropic and Kimi/Moonshot.
    const openai = 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z';
    const anthropic = 'M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z';
    const kimi = 'M21.765.351C22.998.351 24 1.353 24 2.586S22.998 4.82 21.765 4.82h-1.974c-.15 0-.26-.12-.26-.26V2.586A2.237 2.237 0 0 1 21.765.35M9.41 13.388l8.447-8.377c.16-.16.07-.471-.14-.471h-4.55s-.1.02-.14.06l-9.099 9.029c-.14.14-.35.02-.35-.21V4.81c0-.15-.1-.27-.221-.27H.22c-.12 0-.22.12-.22.27v18.57c0 .15.1.27.22.27h3.137c.12 0 .22-.12.22-.27v-3.79c0-.08.03-.16.08-.21l2.826-2.796c.07-.07.16-.08.241-.03l7.546 5.551a8.9 8.9 0 0 0 4.018 1.493c.12.01.23-.11.23-.27V19.76c0-.14-.08-.25-.19-.26a5.8 5.8 0 0 1-2.355-.942l-6.533-4.73c-.14-.09-.15-.32-.03-.441';

    // Grok mark from @lobehub/icons-static-svg (MIT), normalized to 24×24.
    const grok = 'M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815';

    // Cursor mark from Simple Icons (CC0).
    const cursor = 'M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23';

    // Google Gemini mark from Simple Icons (CC0).
    const gemini = 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81';

    // Provider prefix decides the mark; the loose `includes` fallbacks only
    // catch bare model ids. kimi-coding: is the Kimi subscription and must not
    // fall through to the generic chip.
    //
    // Cursor is asked FIRST on purpose: it resells other vendors' models, so
    // `cursor:claude-opus-5-5` and `cursor:gpt-5.6-sol` would otherwise be
    // claimed by the Anthropic/OpenAI name fallbacks below. The badge names the
    // subscription being billed, which is the thing a user needs to see.
    const path = key.startsWith('cursor:') || key.startsWith('cursor/')
        ? cursor
        : key.startsWith('codex:') || key.startsWith('codex/') || key.startsWith('openai:') || key.startsWith('openai/') || key.includes('gpt-')
            ? openai
            : key.startsWith('claude-code:') || key.startsWith('claude-code/') || key.startsWith('anthropic:') || key.startsWith('anthropic/') || key.startsWith('anthropic-oauth:') || key.startsWith('anthropic-oauth/') || key.includes('claude')
                ? anthropic
                : key.startsWith('xai:') || key.startsWith('xai/') || key.includes('grok')
                    ? grok
                    : key.startsWith('kimi:') || key.startsWith('kimi/') || key.startsWith('kimi-coding:') || key.startsWith('kimi-coding/') || key.startsWith('moonshot:') || key.includes('kimi')
                        ? kimi
                        : key.startsWith('agy:') || key.startsWith('google-ultra:') || key.startsWith('google-ultra/') || key.startsWith('google:') || key.startsWith('google/') || key.startsWith('gemini:') || key.startsWith('gemini/') || key.includes('gemini')
                            ? gemini
                            : null;

    const motion = opts.active ? ' animate-spin' : '';
    const markSize = opts.compact ? 'size-2.5' : 'size-3.5';
    const mark = path
        ? `<svg viewBox="0 0 24 24" fill="currentColor" class="${markSize}${motion}" aria-hidden="true"><path d="${path}"></path></svg>`
        : `<i class="ph ph-cpu ${markSize} ${opts.compact ? 'text-xs' : 'text-sm'}${motion}" aria-hidden="true"></i>`;

    const frameSize = opts.compact ? 'size-4' : 'size-6';
    const tone = opts.compact ? 'text-faint' : 'text-subtle';
    const frame = opts.bare
        ? `inline-flex ${frameSize} shrink-0 items-center justify-center ${tone}`
        : `inline-flex ${frameSize} shrink-0 items-center justify-center rounded-md border border-base-300 bg-base-100 ${tone}`;
    // A model relayed through another Hyper (hyper/<node>:<model>) keeps the
    // upstream vendor mark and gets a small proxy arrow in the corner.
    const proxy = key.startsWith('hyper/') ? `<i class="ph ph-arrows-left-right absolute -bottom-1 -right-1 rounded-full bg-base-100 text-micro leading-none text-warning" aria-hidden="true"></i>` : '';
    const title = proxy ? `${model} (via Hyper node ${model.slice(6).split(':')[0]})` : model;
    return `<span class="${frame}${proxy ? ' relative' : ''}" title="${esc(title)}" aria-label="Model: ${esc(title)}">${mark}${proxy}</span>`;
}
