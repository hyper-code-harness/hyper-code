const esc = (s: unknown): string => Bun.escapeHTML(String(s ?? ""));

/**
 * Pure renderer for the Apple Photos canvas view (`apple.photosPage`).
 *
 * Takes a fully prepared view model — grid items or a single selected photo with metadata,
 * filter options, presets and navigation links — and returns a self-contained HTML fragment
 * with scoped CSS and plain canvas links/forms (no scripts, no htmx attributes).
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Active view mode: thumbnail grid or single-photo detail viewer. */
    mode: "grid" | "detail";
    /** Page heading, e.g. "Apple Photos". */
    title: string;
    /** Summary line shown next to the heading, e.g. "Показано 48 из 120 за период (всего 3 780)". */
    subtitle: string;
    /** Optional error banner text when the bridge or Photos library cannot be read. */
    error?: string | null;
    /** Current filter values reflected in the filter form. */
    filters: {
        from: string;
        to: string;
        person: string;
        album: string;
        favorite: boolean;
        kind: "" | "photo" | "video";
        limit: number;
    };
    /** Quick date-range preset links. */
    presets: Array<{ label: string; href: string; active: boolean }>;
    /** URL that resets all filters to defaults. */
    resetHref: string;
    /** Available user albums for the filter dropdown. */
    albums: Array<{ title: string; count: number | null }>;
    /** Available named persons for the filter dropdown. */
    persons: Array<{ name: string; faces: number | null }>;
    /** Thumbnail grid cards. */
    items: Array<{
        uuid: string;
        thumbSrc: string;
        href: string;
        dateLabel: string;
        kind: "photo" | "video";
        favorite: boolean;
        personsLabel: string;
        filename: string;
    }>;
    /** Selected photo details when `mode === "detail"`. */
    selected?: {
        uuid: string;
        fullSrc: string;
        dateLabel: string;
        kindLabel: string;
        favorite: boolean;
        filename: string;
        persons: Array<{ name: string; href: string }>;
        albums: Array<{ title: string; href: string }>;
        location: { label: string; mapHref: string } | null;
        positionLabel: string;
        backHref: string;
        prevHref: string | null;
        nextHref: string | null;
    } | null;
    /** Empty-state message when no items match the current filters. */
    emptyMessage: string;
}): string {
    const css = `<style>
.ap-wrap{max-width:1280px;margin:0 auto;padding:16px 20px 32px;font-family:var(--font-sans,system-ui,-apple-system,sans-serif);color:var(--fg,#1f2328)}
.ap-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px 16px;margin-bottom:12px}
.ap-title{margin:0;font-size:20px;font-weight:650;letter-spacing:-0.01em}
.ap-sub{font-size:13px;color:var(--fg-muted,#57606a)}
.ap-presets{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.ap-pill{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;font-size:12px;text-decoration:none;border:1px solid var(--border,#d0d7de);color:var(--fg,#1f2328);background:var(--bg-subtle,#f6f8fa)}
.ap-pill:hover{border-color:var(--accent,#0969da)}
.ap-pill.is-active{background:var(--accent,#0969da);border-color:var(--accent,#0969da);color:#fff;font-weight:600}
.ap-filters{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;padding:10px 12px;border:1px solid var(--border,#d0d7de);border-radius:10px;background:var(--bg-subtle,#f6f8fa);margin-bottom:16px}
.ap-field{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--fg-muted,#57606a)}
.ap-field input,.ap-field select{font:inherit;font-size:13px;padding:5px 8px;border-radius:6px;border:1px solid var(--border,#d0d7de);background:var(--bg,#fff);color:var(--fg,#1f2328)}
.ap-check{display:inline-flex;align-items:center;gap:5px;font-size:13px;padding:6px 4px;cursor:pointer}
.ap-btn{font:inherit;font-size:13px;font-weight:500;padding:6px 12px;border-radius:6px;border:1px solid var(--accent,#0969da);background:var(--accent,#0969da);color:#fff;cursor:pointer;text-decoration:none}
.ap-btn-ghost{background:transparent;color:var(--fg,#1f2328);border-color:var(--border,#d0d7de)}
.ap-btn-ghost:hover{border-color:var(--accent,#0969da)}
.ap-err{padding:12px 14px;border-radius:8px;border:1px solid #d1242f55;background:#ffebe9;color:#a40e26;font-size:13px;margin-bottom:16px}
.ap-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:10px}
.ap-card{display:flex;flex-direction:column;border-radius:10px;overflow:hidden;border:1px solid var(--border,#d0d7de);background:var(--bg,#fff);text-decoration:none;color:inherit;transition:transform .12s ease,border-color .12s ease}
.ap-card:hover{transform:translateY(-1px);border-color:var(--accent,#0969da)}
.ap-thumb-box{position:relative;aspect-ratio:1/1;background:#111418;overflow:hidden}
.ap-thumb{width:100%;height:100%;object-fit:cover;display:block}
.ap-badges{position:absolute;top:6px;right:6px;display:flex;gap:4px}
.ap-badge{background:rgba(0,0,0,.65);color:#fff;font-size:11px;line-height:1;padding:4px 6px;border-radius:6px;backdrop-filter:blur(4px)}
.ap-badge-fav{color:#ffd43b}
.ap-meta{padding:7px 9px;display:flex;flex-direction:column;gap:2px}
.ap-date{font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ap-people{font-size:11px;color:var(--fg-muted,#57606a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ap-empty{padding:40px 16px;text-align:center;color:var(--fg-muted,#57606a);border:1px dashed var(--border,#d0d7de);border-radius:10px}
.ap-detail-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:14px}
.ap-detail-nav{display:flex;align-items:center;gap:6px}
.ap-stage{background:#0d1117;border-radius:12px;display:flex;align-items:center;justify-content:center;min-height:280px;max-height:72vh;overflow:hidden;margin-bottom:16px}
.ap-stage img{max-width:100%;max-height:72vh;object-fit:contain;display:block}
.ap-info{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;padding:14px 16px;border:1px solid var(--border,#d0d7de);border-radius:10px;background:var(--bg-subtle,#f6f8fa)}
.ap-kv-k{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--fg-muted,#57606a);margin-bottom:4px}
.ap-kv-v{font-size:13px;word-break:break-word}
.ap-tags{display:flex;flex-wrap:wrap;gap:6px}
</style>`;

    const errorHtml = opts.error ? `<div class="ap-err">${esc(opts.error)}</div>` : "";

    if (opts.mode === "detail" && opts.selected) {
        const s = opts.selected;
        const personsHtml = s.persons.length
            ? `<div class="ap-tags">${s.persons.map(p => `<a class="ap-pill" href="${esc(p.href)}">${esc(p.name)}</a>`).join("")}</div>`
            : `<span class="ap-sub">—</span>`;
        const albumsHtml = s.albums.length
            ? `<div class="ap-tags">${s.albums.map(a => `<a class="ap-pill" href="${esc(a.href)}">${esc(a.title)}</a>`).join("")}</div>`
            : `<span class="ap-sub">—</span>`;
        const locHtml = s.location
            ? `<a class="ap-pill" href="${esc(s.location.mapHref)}" target="_blank" rel="noopener">${esc(s.location.label)} ↗</a>`
            : `<span class="ap-sub">—</span>`;
        return `<div class="ap-wrap" data-apple-photos="detail">${css}
<div class="ap-detail-bar">
  <div class="ap-detail-nav">
    <a class="ap-btn ap-btn-ghost" href="${esc(s.backHref)}">← К сетке</a>
    <span class="ap-sub">${esc(s.positionLabel)}</span>
  </div>
  <div class="ap-detail-nav">
    ${s.prevHref ? `<a class="ap-btn ap-btn-ghost" href="${esc(s.prevHref)}" data-canvas-open="replace">‹ Предыдущее</a>` : `<span class="ap-btn ap-btn-ghost" style="opacity:.4">‹ Предыдущее</span>`}
    ${s.nextHref ? `<a class="ap-btn ap-btn-ghost" href="${esc(s.nextHref)}" data-canvas-open="replace">Следующее ›</a>` : `<span class="ap-btn ap-btn-ghost" style="opacity:.4">Следующее ›</span>`}
    <a class="ap-btn ap-btn-ghost" href="${esc(s.fullSrc)}" target="_blank" rel="noopener">Открыть файл ↗</a>
  </div>
</div>
${errorHtml}
<div class="ap-stage"><img src="${esc(s.fullSrc)}" alt="${esc(s.filename || s.uuid)}"></div>
<div class="ap-info">
  <div><div class="ap-kv-k">Дата и время</div><div class="ap-kv-v">${esc(s.dateLabel)}</div></div>
  <div><div class="ap-kv-k">Тип</div><div class="ap-kv-v">${esc(s.kindLabel)}${s.favorite ? " · ★ Избранное" : ""}</div></div>
  <div><div class="ap-kv-k">Файл</div><div class="ap-kv-v">${esc(s.filename || s.uuid)}</div></div>
  <div><div class="ap-kv-k">Локация</div><div class="ap-kv-v">${locHtml}</div></div>
  <div><div class="ap-kv-k">Люди</div><div class="ap-kv-v">${personsHtml}</div></div>
  <div><div class="ap-kv-k">Альбомы</div><div class="ap-kv-v">${albumsHtml}</div></div>
</div>
</div>`;
    }

    const f = opts.filters;
    const presetsHtml = opts.presets
        .map(p => `<a class="ap-pill${p.active ? " is-active" : ""}" href="${esc(p.href)}" data-canvas-open="replace">${esc(p.label)}</a>`)
        .join("");
    const albumOptions = `<option value="">Все альбомы</option>` + opts.albums
        .map(a => `<option value="${esc(a.title)}"${a.title === f.album ? " selected" : ""}>${esc(a.title)}${a.count !== null ? ` (${a.count})` : ""}</option>`)
        .join("");
    const personOptions = `<option value="">Все люди</option>` + opts.persons
        .map(p => `<option value="${esc(p.name)}"${p.name === f.person ? " selected" : ""}>${esc(p.name)}${p.faces !== null ? ` (${p.faces})` : ""}</option>`)
        .join("");
    const limitOptions = [48, 120, 300]
        .map(n => `<option value="${n}"${f.limit === n ? " selected" : ""}>${n}</option>`)
        .join("");

    const gridHtml = opts.items.length
        ? `<div class="ap-grid">${opts.items.map(it => `<a class="ap-card" href="${esc(it.href)}">
  <div class="ap-thumb-box">
    <img class="ap-thumb" src="${esc(it.thumbSrc)}" alt="${esc(it.filename || it.uuid)}" loading="lazy">
    <div class="ap-badges">
      ${it.favorite ? `<span class="ap-badge ap-badge-fav" title="Избранное">★</span>` : ""}
      ${it.kind === "video" ? `<span class="ap-badge" title="Видео">▶ Видео</span>` : ""}
    </div>
  </div>
  <div class="ap-meta">
    <div class="ap-date">${esc(it.dateLabel)}</div>
    ${it.personsLabel ? `<div class="ap-people">${esc(it.personsLabel)}</div>` : ""}
  </div>
</a>`).join("")}</div>`
        : `<div class="ap-empty">${esc(opts.emptyMessage)}</div>`;

    return `<div class="ap-wrap" data-apple-photos="grid">${css}
<div class="ap-head">
  <h2 class="ap-title">${esc(opts.title)}</h2>
  <div class="ap-sub">${esc(opts.subtitle)}</div>
</div>
${errorHtml}
<div class="ap-presets">${presetsHtml}</div>
<form class="ap-filters" method="get" action="/rpc/apple.photosPage" data-canvas-open="replace">
  <label class="ap-field">С даты<input type="date" name="from" value="${esc(f.from)}"></label>
  <label class="ap-field">По дату<input type="date" name="to" value="${esc(f.to)}"></label>
  <label class="ap-field">Альбом<select name="album">${albumOptions}</select></label>
  <label class="ap-field">Человек<select name="person">${personOptions}</select></label>
  <label class="ap-field">Тип<select name="kind">
    <option value=""${f.kind === "" ? " selected" : ""}>Все</option>
    <option value="photo"${f.kind === "photo" ? " selected" : ""}>Фото</option>
    <option value="video"${f.kind === "video" ? " selected" : ""}>Видео</option>
  </select></label>
  <label class="ap-field">Лимит<select name="limit">${limitOptions}</select></label>
  <label class="ap-check"><input type="checkbox" name="favorite" value="1"${f.favorite ? " checked" : ""}>★ Избранное</label>
  <button class="ap-btn" type="submit">Показать</button>
  <a class="ap-btn ap-btn-ghost" href="${esc(opts.resetHref)}" data-canvas-open="replace">Сбросить</a>
</form>
${gridHtml}
</div>`;
}
