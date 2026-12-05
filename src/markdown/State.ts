// ctx.state.markdown — fenced-block renderers declared by `$fence_<lang>.ts` files.
// `markdown.render` looks a block's language up here; a language nobody answers
// stays an ordinary highlighted code block.

/** Renders the body of one ```<lang> fence to an HTML fragment. Throwing falls back to the plain code block. */
export type FenceRenderer = (ctx: Context, session: Session | null, opts: { source: string; lang: string; info: string }) => Promise<string> | string;

/**
 * One line telling an agent what this fence is for, spliced into the system prompt.
 *
 * A function instead of a string when availability is conditional — returning
 * null keeps a fence that is turned off out of the prompt entirely, so it costs
 * no tokens and nobody is told to use something that will refuse.
 */
export type FenceHint = string | ((ctx: Context) => string | null | Promise<string | null>);

/**
 * Whether one block's picture depends on the world outside its text — code it runs, a database, files.
 *
 * Such a block is a snapshot: a chat answer keeps the HTML it rendered when the answer was written and shows that
 * original, because rendering it again later would show something else. A block that is a pure function of its
 * text (a mermaid diagram, plain SVG, a chart with inline values) is not a snapshot and renders on every read.
 */
export type FenceSnapshot = boolean | ((opts: { source: string; info: string }) => boolean);

export type State = {
    /** Fence language (lower-case) → its renderer, its prompt hint, its snapshot rule and the file that declared it. */
    fences?: Record<string, { lang: string; module: string; rel: string; render: FenceRenderer; hint?: FenceHint; snapshot?: FenceSnapshot }>;
};
