# 19 · Notifications & states
Макет: `boards/meetEvents.ts`

- **Toasts** — стопкой слева снизу над панелью, новые внизу, 4 с (предупреждения 8 с), одно действие: mic off while talking (Unmute) · X started recording · сообщение чата (Reply) · гость хочет войти (Admit) · расшифровка готова (Open).
- **Reconnecting** — жёлтая плашка сверху «your mic and camera will come back by themselves», управление остаётся; через 30 с — **Rejoin**.
- **Start recording?** — диалог: все будут уведомлены, раздельные дорожки, расшифровка после звонка; Cancel / Start.
- Сброс SFU сервером → тихая перезагрузка звонка.
