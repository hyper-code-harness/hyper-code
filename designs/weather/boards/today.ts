/** Today: the weather of one city — now, by the hour and the week ahead. All data is fictional. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    // A widget without a `widgetId` of its own is made selectable by the wrapper that names it.
    const pick = (id: string, label: string, html: string) => `<div data-widget-id="${d.id}.${id}" data-selection-label="${label}">${html}</div>`;

    const controls = pick("controls", "Город и единицы", w.toolbar({
        start: w.input({ name: "city", type: "search", value: "Лиссабон", placeholder: "Город", width: "short" }),
        end: w.segmented({ name: "units", value: "c", items: [{ label: "°C", value: "c" }, { label: "°F", value: "f" }] })
            + w.button({ label: "Обновить", icon: "arrows-clockwise", size: "sm", widgetId: d.id + ".refresh" }),
    }));
    const heading = w.heading({ widgetId: d.id + ".title", title: "Лиссабон", meta: "Переменная облачность, к вечеру дождь · воскресенье, 29 ноября · обновлено в 17:40" });
    const alert = w.card({ widgetId: d.id + ".alert", tone: "warning", icon: "warning", title: "Жёлтый уровень: ветер", body: "Порывы до 65 км/ч на побережье с 21:00 до 06:00." });

    const now = pick("now", "Сейчас", w.stats({ items: [
        { label: "Сейчас", value: "17°", sub: "ощущается как 15°" },
        { label: "Ветер", value: "14 км/ч", sub: "северо-западный, порывы до 32", tone: "warning" },
        { label: "Дождь", value: "40%", sub: "после 19:00", tone: "info" },
    ] }));

    const hours = [
        { time: "18:00", temp: 17, sky: "Облачно", rain: "10%", wind: "14 км/ч" },
        { time: "19:00", temp: 16, sky: "Небольшой дождь", rain: "40%", wind: "18 км/ч" },
        { time: "20:00", temp: 15, sky: "Дождь", rain: "70%", wind: "22 км/ч" },
        { time: "21:00", temp: 14, sky: "Дождь", rain: "80%", wind: "28 км/ч" },
        { time: "22:00", temp: 14, sky: "Дождь", rain: "75%", wind: "31 км/ч" },
        { time: "23:00", temp: 13, sky: "Небольшой дождь", rain: "45%", wind: "30 км/ч" },
    ];
    const hourly = w.card({ widgetId: d.id + ".hourly", icon: "clock", title: "По часам",
        body: w.sparkline({ values: hours.map(h => h.temp), size: "lg", tone: "info" })
            + w.table({ rows: hours.map(h => ({ ...h, temp: { html: `<strong>${h.temp}°</strong>` } })), columns: [
                { key: "time", label: "Время" }, { key: "temp", label: "Темп." }, { key: "sky", label: "Небо" }, { key: "rain", label: "Дождь" }, { key: "wind", label: "Ветер" },
            ] }) });

    // Day and night temperature go to the right edge (`hint`); the chance of rain is said in the second line.
    const days: Array<[id: string, day: string, sky: string, icon: string, temps: string, rain: number]> = [
        ["mon", "Понедельник", "Дождь, сильный ветер", "cloud-rain", "16° / 11°", 80],
        ["tue", "Вторник", "Небольшой дождь", "cloud-rain", "15° / 10°", 55],
        ["wed", "Среда", "Облачно с прояснениями", "cloud-sun", "17° / 11°", 15],
        ["thu", "Четверг", "Ясно", "sun", "19° / 12°", 0],
        ["fri", "Пятница", "Ясно", "sun", "20° / 13°", 0],
        ["sat", "Суббота", "Облачно", "cloud", "18° / 12°", 20],
    ];
    const week = w.card({ widgetId: d.id + ".week", icon: "calendar-blank", title: "Неделя", flush: true, body: w.list({ label: "Неделя", body: days.map(([id, day, sky, icon, temps, rain]) =>
        w.listRow({ widgetId: `${d.id}.day.${id}`, icon, label: day, detail: rain ? `${sky} · дождь ${rain}%` : sky, hint: temps })).join("") }) });

    const details = w.card({ widgetId: d.id + ".details", icon: "info", title: "Подробности", body: w.keyValue({ items: [
        { key: "Влажность", value: "72%" },
        { key: "Давление", value: "1014 гПа" },
        { key: "Видимость", value: "10 км" },
        { key: "УФ-индекс", value: "2, низкий" },
        { key: "Восход", value: "07:31" },
        { key: "Закат", value: "17:16" },
        { key: "Осадки за сутки", value: "6 мм" },
        { key: "Вода в океане", value: "16°" },
    ] }) });

    return d.board({ title: "Сегодня", body: controls + heading + `<div class="wf-stack">${alert}${now}${hourly}<div class="wf-cols">${week}${details}</div></div>` });
}
