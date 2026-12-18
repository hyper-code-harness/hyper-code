# 04 · Calendar — new meeting
Макет: `boards/schedule.ts`

## Поля
- **Title**; **When** (дата, начало–конец, повтор).
- **Where** — сегмент: **My room** / **Room…** (выбор комнаты) / **Temporary** (по умолчанию для гостей). 
- **Invite** — люди из space и email-адреса гостей.
- **Options**: Guests without an account via link · Recording and transcript · Lobby (I let people in).
- **Cancel** / **Create and send**.

## Поведение
- Конфликт по времени в выбранной комнате — предупреждение и предложение «Temporary».
- Create → событие в календаре, письма/сообщения приглашённым с magic link (17), гостям — ссылка на экран 20.
- Временная комната появляется в Today и в Building за 15 мин до начала, исчезает после конца + пустоты 10 мин.
