import { expect, test } from 'bun:test';
import render from './planTaskRow';
import { renderCtx } from './testRender.entry';

const ctx = await renderCtx();
const now = 1_000_000;
const time = (task: Record<string, unknown>) => /<span class="text-3xs text-faint">([^<]*)<\/span>/.exec(render(ctx, null, { task: { id: 't1', title: 'Build', ...task }, now }))?.[1];

test('plan task row uses ordinary repeated form fields', () => {
    const html = render(ctx, null, { task: { id: 't1', title: 'Build', instructions: 'Do it', status: 'pending', elapsedMs: 0 }, now });
    expect(html).toContain('name="task_id" value="t1"');
    expect(html).toContain('name="task_title"');
    expect(html).toContain('name="task_instructions"');
    expect(html).toContain('data-plan-remove');
});

test('the time of a task is what it already took, plus — only while it is active — the time since it started, counted to the given `now`', () => {
    expect(time({ status: 'pending', elapsedMs: 42_000 })).toBe('42s');
    expect(time({ status: 'active', elapsedMs: 42_000, activeSince: now - 30_000 })).toBe('1m 12s');
    // A finished task no longer counts, whatever its start says.
    expect(time({ status: 'done', elapsedMs: 42_000, activeSince: now - 30_000 })).toBe('42s');
    expect(time({ status: 'active' })).toBe('0s');
});
