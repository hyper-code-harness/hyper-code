/**
 * Render the labels and tables for the Brave journal dashboard
 *
 * Pure HTML rendering from already formatted labels. Does not read data or check identities.
 * @param opts.note Coverage note: what is recorded, the period and the price.
 * @param opts.periods Period choices with one selected period.
 * @param opts.sections Sections with a formatted note, optional table headings and display rows.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Coverage note: what is recorded, the period and the price. */
        note: string;
        /** Period choices with one selected period. */
        periods: Array<{ href: string; label: string; selected: boolean }>;
        /** Sections with a formatted note, optional table headings and display rows. */
        sections: Array<{ title: string; note?: string; headings?: string[]; rows?: string[][] }>;
    },
): Promise<string> {
    const esc = Bun.escapeHTML;
    const periods = opts.periods.map(p => `<a href="${esc(p.href)}" ${p.selected ? 'aria-current="page"' : ''}>${esc(p.label)}</a>`).join(' · ');
    const sections = opts.sections.map(s => `<section><h3>${esc(s.title)}</h3>
        ${s.note ? `<p>${esc(s.note)}</p>` : ''}
        ${s.rows?.length && s.headings ? `<table class="table"><thead><tr>${s.headings.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${s.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}</section>`).join('');
    return `<section data-brave-usage><h2>Brave Search API</h2><p>${esc(opts.note)}</p>
        <nav aria-label="Период учёта">${periods}</nav>${sections}</section>`;
}
