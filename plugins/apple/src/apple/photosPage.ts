type DrawModel = Parameters<Context["fns"]["apple"]["photosPageDraw"]>[0];

function ymd(d: Date): string {
    return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
    return new Date(d.getTime() + days * 86_400_000);
}

function parseBool(v: unknown): boolean {
    if (typeof v === "boolean") return v;
    const s = String(v ?? "").trim().toLowerCase();
    return s === "1" || s === "true" || s === "on" || s === "yes";
}

function cleanParams(raw: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
        if (v !== undefined && v !== null && v !== "" && v !== false) out[k] = v;
    }
    return out;
}

/**
 * Interactive canvas view for browsing local Apple Photos with thumbnails, full-size preview and metadata.
 *
 * Reads photo metadata via `apple.photos` and `apple.photoAlbums`, and renders images through the
 * local read-only `/apple/photo` route. Supports date presets, custom date range, album, person,
 * media kind and favorite filters, plus single-photo detail view with prev/next navigation.
 * @view
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Window start date (YYYY-MM-DD or ISO). Defaults to 30 days ago (or `days` if set). */
    from?: string;
    /** Window end date (YYYY-MM-DD or ISO, inclusive). Defaults to today. */
    to?: string;
    /** Quick window in days (e.g. 7, 30, 90, 365, 36500 for all time); ignored when `from` is set. */
    days?: number | string;
    /** Filter by recognized person name. */
    person?: string;
    /** Filter by album title. */
    album?: string;
    /** Only show favorite assets (`true`, `"1"`, `"on"`). */
    favorite?: boolean | string;
    /** Filter by asset kind (`"photo"` or `"video"`). */
    kind?: "" | "photo" | "video";
    /** Maximum number of thumbnails to display. @default 48 @minimum 1 @maximum 500 */
    limit?: number | string;
    /** UUID of a photo to display in full-size detail view. */
    selected?: string;
    /** Return the prepared view model instead of rendered HTML (for tests). @default false */
    onlyModel?: boolean;
}): Promise<string | DrawModel> {
    const now = new Date();
    const todayStr = ymd(now);
    const daysNum = Number(opts.days);
    const activeDays = !opts.from && Number.isFinite(daysNum) && daysNum > 0 ? Math.round(daysNum) : (!opts.from ? 30 : 0);

    const fromDate = opts.from?.trim() || (activeDays >= 36500 ? "2000-01-01" : ymd(addDays(now, -activeDays)));
    const toDate = opts.to?.trim() || todayStr;
    const person = (opts.person ?? "").trim();
    const album = (opts.album ?? "").trim();
    const favorite = parseBool(opts.favorite);
    const kind = (opts.kind === "photo" || opts.kind === "video" ? opts.kind : "") as "" | "photo" | "video";
    const parsedLimit = Number(opts.limit);
    const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(500, Math.max(1, Math.round(parsedLimit))) : 48;
    const selectedUuid = (opts.selected ?? "").trim().toUpperCase();

    // End date is inclusive in UI, while apple-bridge `to` is exclusive (`<`).
    const toExclusiveIso = /^\d{4}-\d{2}-\d{2}$/.test(toDate)
        ? `${ymd(addDays(new Date(`${toDate}T00:00:00Z`), 1))}T00:00:00Z`
        : toDate;
    const fromIso = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? `${fromDate}T00:00:00Z` : fromDate;

    const queryLimit = favorite || kind ? Math.min(2000, Math.max(limit * 4, 400)) : limit;

    let error: string | null = null;
    let totalAssets = 0;
    let inRange = 0;
    let albums: Array<{ title: string; count: number | null }> = [];
    let persons: Array<{ name: string; faces: number | null }> = [];
    let rawPhotos: Array<{
        uuid: string;
        at: string | null;
        atLocal: string | null;
        kind: string;
        favorite: boolean;
        location: { lat: number; lon: number } | null;
        persons: string[];
        albums: string[];
        filename: string | null;
    }> = [];

    try {
        const [photosRes, albumsRes] = await Promise.all([
            ctx.fns.apple.photos({ from: fromIso, to: toExclusiveIso, person: person || undefined, album: album || undefined, limit: queryLimit }),
            ctx.fns.apple.photoAlbums({ limit: 200 }),
        ]);
        rawPhotos = photosRes.photos ?? [];
        inRange = photosRes.inRange ?? rawPhotos.length;
        totalAssets = albumsRes.assets ?? 0;
        albums = (albumsRes.albums ?? []).map(a => ({ title: a.title, count: a.count ?? null }));
        persons = (albumsRes.persons ?? []).map(p => ({ name: p.name, faces: p.faces ?? null }));
    } catch (e) {
        error = (e as Error).message || "Не удалось загрузить Apple Photos";
    }

    const filtered = rawPhotos.filter(p => {
        if (favorite && !p.favorite) return false;
        if (kind && p.kind !== kind) return false;
        return true;
    }).slice(0, limit);

    const baseParams = cleanParams({
        from: activeDays ? undefined : fromDate,
        to: toDate === todayStr && activeDays ? undefined : toDate,
        days: activeDays && activeDays !== 30 ? activeDays : undefined,
        person: person || undefined,
        album: album || undefined,
        favorite: favorite ? "1" : undefined,
        kind: kind || undefined,
        limit: limit !== 48 ? limit : undefined,
    });

    const pageUrl = (extra: Record<string, unknown>) =>
        ctx.fns.rpc.url({ fn: "apple.photosPage", params: cleanParams({ ...baseParams, ...extra }) });

    const presetDefs = [
        { label: "7 дней", days: 7 },
        { label: "30 дней", days: 30 },
        { label: "90 дней", days: 90 },
        { label: "Год", days: 365 },
        { label: "Всё время", days: 36500 },
    ];
    const presets = presetDefs.map(p => ({
        label: p.label,
        active: activeDays === p.days,
        href: ctx.fns.rpc.url({
            fn: "apple.photosPage",
            params: cleanParams({
                days: p.days === 30 ? undefined : p.days,
                person: person || undefined,
                album: album || undefined,
                favorite: favorite ? "1" : undefined,
                kind: kind || undefined,
                limit: limit !== 48 ? limit : undefined,
            }),
        }),
    }));

    const items = filtered.map(p => ({
        uuid: p.uuid,
        thumbSrc: `/apple/photo?uuid=${encodeURIComponent(p.uuid)}&size=thumb`,
        href: pageUrl({ selected: p.uuid }),
        dateLabel: p.atLocal ? p.atLocal.slice(0, 16) : "Без даты",
        kind: (p.kind === "video" ? "video" : "photo") as "photo" | "video",
        favorite: p.favorite,
        personsLabel: p.persons.join(", "),
        filename: p.filename ?? "",
    }));

    const selectedIdx = selectedUuid ? filtered.findIndex(p => p.uuid.toUpperCase() === selectedUuid) : -1;
    const sel = selectedIdx >= 0 ? filtered[selectedIdx] : null;

    const selected = sel ? {
        uuid: sel.uuid,
        fullSrc: `/apple/photo?uuid=${encodeURIComponent(sel.uuid)}&size=full`,
        dateLabel: sel.atLocal ?? sel.at ?? "Без даты",
        kindLabel: sel.kind === "video" ? "Видео (превью)" : "Фото",
        favorite: sel.favorite,
        filename: sel.filename ?? "",
        persons: sel.persons.map(name => ({
            name,
            href: ctx.fns.rpc.url({ fn: "apple.photosPage", params: { person: name, days: 36500 } }),
        })),
        albums: sel.albums.map(title => ({
            title,
            href: ctx.fns.rpc.url({ fn: "apple.photosPage", params: { album: title, days: 36500 } }),
        })),
        location: sel.location ? {
            label: `${sel.location.lat.toFixed(5)}, ${sel.location.lon.toFixed(5)}`,
            mapHref: `https://maps.apple.com/?ll=${sel.location.lat},${sel.location.lon}`,
        } : null,
        positionLabel: `${selectedIdx + 1} из ${filtered.length}`,
        backHref: ctx.fns.rpc.url({ fn: "apple.photosPage", params: baseParams }),
        prevHref: selectedIdx > 0 ? pageUrl({ selected: filtered[selectedIdx - 1]!.uuid }) : null,
        nextHref: selectedIdx < filtered.length - 1 ? pageUrl({ selected: filtered[selectedIdx + 1]!.uuid }) : null,
    } : null;

    const model: DrawModel = {
        mode: selected ? "detail" : "grid",
        title: "Apple Photos",
        subtitle: error
            ? "Нет доступа к библиотеке"
            : `Показано ${items.length} (в периоде ${inRange}, всего в библиотеке ${totalAssets.toLocaleString("ru-RU")})`,
        error,
        filters: { from: fromDate, to: toDate, person, album, favorite, kind, limit },
        presets,
        resetHref: ctx.fns.rpc.url({ fn: "apple.photosPage", params: {} }),
        albums,
        persons,
        items,
        selected,
        emptyMessage: "За выбранный период и фильтры фото не найдены. Попробуйте расширить период.",
    };

    if (opts.onlyModel) return model;
    return ctx.fns.apple.photosPageDraw(model);
}
