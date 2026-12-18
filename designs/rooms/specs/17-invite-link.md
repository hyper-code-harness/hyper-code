# 17 · Invite a guest (magic link)
Макет: `boards/meetInvite.ts`

Открывается кнопкой **Invite** (user-plus) на нижней панели, из People или из события календаря.
- Сегмент: **Into Daily now** (ссылка в текущую комнату, по умолчанию живёт 24 ч) / **To a meeting** (ссылка привязана к событию: лобби открывается за ~1 ч до начала, ссылка умирает после конца).
- Выбранная встреча с **Change**.
- Ссылка `rooms.hs/j/<code>` + **Copy**.
- Опции: Wait in the lobby — I admit · срок действия · One person only · Tell the guest the call is recorded.
- Email + **Send**; «share via…» Telegram / WhatsApp / Slack / QR.
- Подсказка пути гостя: ссылка → имя и проверка камеры (20) → лобби → «Guest wants to join» с Admit.
- Все выданные ссылки видны и отзываются в Meeting details.
