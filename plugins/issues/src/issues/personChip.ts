/**
 * An assignee chip of the issue form: face, name, a hidden input carrying the reference and a remove ×
 *
 * Pure; also the `<template>` an assignee search row carries, so a picked person looks the same as a stored one.
 * @param opts.person The person or agent.
 * @param opts.name Name of the hidden input. @default "assignees"
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** The person or agent. */
    person: types.issues.Person;
    /** Name of the hidden input. @default "assignees" */
    name?: string;
}): string {
    const ico = ctx.fns.issues.icons({});
    const p = opts.person;
    return `<span class="is-chip is-pchip-person" data-ref="${ico.esc(p.ref)}">${ico.actor(p)}${ico.esc(p.name)}`
        + `<input type="hidden" name="${ico.esc(opts.name ?? "assignees")}" value="${ico.esc(p.ref)}">`
        + `<button type="button" class="is-x" data-unpick title="Remove">×</button></span>`;
}
