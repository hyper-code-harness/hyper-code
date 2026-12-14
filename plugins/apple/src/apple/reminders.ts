/**
 * Lists Apple Reminders from the local Reminders stores, open ones by default, ordered by due date.
 *
 * Each reminder has its list, due date (ISO UTC and Europe/Lisbon), priority, flag and notes snippet.
 * Read-only: nothing is created, completed or edited.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Include completed reminders too. @default false */
    completed?: boolean;
    /** Filter by title or notes fragment. */
    q?: string;
    /** Maximum number of reminders. @default 100 @minimum 1 @maximum 2000 */
    limit?: number;
}): Promise<{
    lists: string[];
    total: number;
    count: number;
    reminders: Array<{ title: string; list: string | null; due: string | null; dueLocal: string | null; completed: boolean; completedAt: string | null; priority: number; flagged: boolean; notes: string | null }>;
}> {
    return await ctx.fns.apple.request({ path: "/reminders", query: { completed: opts.completed || undefined, q: opts.q, limit: opts.limit } }) as any;
}
