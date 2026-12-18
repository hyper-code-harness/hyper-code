# Hyper Rooms UI — состояние экранов (реализация в ~/media-server, lib/ui + lib/app)

Общая база: виджеты Hyper w.* (lib/w) + тема Meet + Tailwind в один app.css, правила lib/ui/README.md. Каждый экран = модель `ui.x` + чистый `ui.xDraw`.
Прод: https://rooms.hyper-mesh.xyz (автодеплой из master, на сервере гоняются тесты). «Браузер» = Chrome Николая на его локальной
копии (https://media.niquola.in.hn.hyper-mesh.xyz → :7790), правки через REPL. Проход 01–20: 20.12 (cgxw), 151 тест зелёный.

| # | экран | состояние | тест | браузер | осталось / ждёт |
|---|---|---|---|---|---|
| 01 | Sign in | готово | ui-login 4 | да | — |
| 02 | My room / Today | готово: панель Today в своей комнате, «here, in my room» | ui-meet | да; переход из Today в другую комнату (вопрос, Отмена, OK → сразу в звонок) — 18.12 | DND + knock в личную комнату — ROOM-29 (лобби, след. этап) |
| 03 | Calendar | переделан по просьбе Николая: один день (сегодня / завтра), линия времени, пересечения рядом (ROOM-40), Edit/Cancel (ROOM-39), Transcript → 18 | ui-calendar 8 | да | — |
| 04 | Schedule meeting | готово, meeting.create, конфликт → Temporary, часовой пояс браузера | ui-calendar | да | — |
| 05 | Building (Welcome) | готово, демо-полировка | ui-building 3 | да | — |
| 06 | Building peek | готово + Listen in (карточка 12 поверх страницы) | ui-peek 3 | да (две вкладки) | — |
| 07 | Rail collapsed | готово, свёрнутость хранится у человека (prefs) | ui-sidebar 5, ui-rooms-rail 5 | да | — |
| 08 | Floor | готово | ui-floor 4 | да | — |
| 09 | New room | готово (room.create) | ui-forms | да | — |
| 10 | New floor | готово (floor.create) | ui-forms | да | — |
| 11 | Floor settings | готово (members, order, archive) | ui-forms 6 | да: диалог, 422, перетаскивание (порядок сохранился после перезагрузки) | — |
| 12 | Before you join | карточка поверх страницы (ROOM-36), Listen in, «Don't show again»; mic/cam/проверка — из настроек человека (092d6de) | ui-meet, ui-settings | да | ожидание в лобби — ROOM-34 |
| 13 | Meeting | готово: сцена, панели, More, раскладки, тосты | ui-meet 15 | да (две вкладки, звук 0 байт при выкл. мике) | переход комната→комната без разрыва звонка — ROOM-47; host Leave/End — ROOM-34 |
| 14 | Meeting rooms rail | готово | ui-rooms-rail | да | — |
| 15 | Screen share | готово, перехват | ui-share 3 | да (два контекста) | звук вкладки и запись — только живым браузером с Николаем |
| 16 | People + lobby | список, поиск, Pin, руки, бейдж | ui-people 3 | да | Admit/Deny, Mute/Remove — ROOM-34 |
| 17 | Invite link | готово (f81dd92): «Into this room now» / «To a meeting», One person only, запись, выданные ссылки с Revoke | ui-meet | да: создание и отзыв | «Wait in the lobby» — ROOM-34; email Send — ROOM-48 (ticket.send у cgjm) |
| 18 | Reactions & More | готово + страница встречи с транскриптом (ffb133e) | ui-meet, ui-meeting-page 3 | да; реплики на странице встречи видны (боты cgyh, тестовая фраза 18.12) | full screen: в управляемой вкладке браузер отказывает (тост «Full screen is not available here») — проверить руками у Николая |
| 19 | Notifications | готово в оговорённом объёме (ROOM-25) + полоса Reconnecting | ui-notify 6, ui-meet | да; полоса Reconnecting — обрыв потока событий в Chrome Николая 18.12, звонок вернулся сам | — |
| 20 | Guest landing | готово: early / expired / used / revoked, запись | ui-guest 3 | да | лобби — ROOM-34 |
| — | Transcript tab | готово (cgyp/cgyh) | ui-transcript 7 | да | — |
| — | Account menu + Settings | готово (ROOM-46) | ui-sidebar, ui-settings 6 | да; смена человека на одном компьютере — в браузере (чужой ms.owner → сброс) и тестом A→B, A→гость; ревью Astra OK | — |

Кнопка Blur (ROOM-41, cgjm 36b7ee0): вид проверен, само размытие — нет (камера Николая занята).

Вне текущего этапа (решение Николая через cgjm): лобби и действия хоста — ROOM-34.


## Проход 01–20 в Chrome Николая — 18.12, 15:20 (локальная копия)
- 03 календарь: день как лента, LIVE, встречи рядом при пересечении ✓; исправлено 5b11f3a: линия «сейчас» под карточками, Calendar в сайдбаре подсвечен только на своей странице.
- 04 Schedule a meeting: диалог, поля, Where My room/Room…/Temporary, опции ✓.
- 05 план здания: люди на стульях, бейдж «N · мин», живая комната подсвечена ✓.
- 06 просмотр: поповер с плитками, Join/Listen in/сообщение ✓; исправлено b0a88b0: «X is talking» показывало id пира вместо имени.
- 08 этаж Team: карточки комнат, Join/Take, шестерёнка ✓.
- 09/10 диалоги новой комнаты и этажа открываются, Esc закрывает ✓.
- 11 настройки этажа: участники, комнаты с перетаскиванием, Invite, Archive ✓.
- 12 карточка перед входом поверх test-bots: устройства, M/V, Cancel → назад ✓; камера была занята — текст «Camera unavailable… you can still join without it» ✓.
- 18 страница встречи: живая догрузка и склейка подряд идущих фраз одного человека ✓ (боты cgyh в test-bots).
- Остались в этом проходе: 01 вход (нужен выход из аккаунта), 02/07/13–17/19–20 в звонке test-bots без звука.
- 13 звонок в test-bots (микрофон выключен): вход, плитка, кнопки, M ✓; исправлено c835335: при занятой камере плитка была серым квадратом без аватара. 14 рельса комнат в звонке ✓, 16 People ✓, 17 Invite (Into this room now / To a meeting, ссылки) ✓, 18 More ✓, чат ✓, Leave → /app ✓.
- Ещё не пройдено заново: 01 вход/выход, 02 моя комната, 07 рельса вне звонка, 15 показ экрана (нужен человек), 19 уведомления, 20 гость.
- 07 рельса вне звонка: только активное (LIVE-встречи и комнаты с людьми, счётчики), «…» все комнаты, разворот на месте ✓. 20 гость по неверной ссылке: «This link no longer works…» ✓.
- Осталось заново: 01 вход/выход (выход разлогинит Николая — только с ним), 02 моя комната (у Николая нет личной комнаты на копии), 15 показ экрана и 19 уведомления — нужен второй живой участник.

## 18.12, 15:45 — действия хоста (16/13)
- 3503a33: People ⋮ Mute for everyone / Remove from call → call.host. Красная кнопка у хоста → меню Leave call / End call for everyone → POST /app/r/:room/end → call.end. Если движок присылает removed / ended, на карточке написано, что случилось. Пока функций нет на сервере, показывается понятная строка «… not on this server yet». Тест ui-host 3, всего 165/0. Браузер: изолированные профили Chrome Николая, движок-заглушка ✓.
- Нужно от cgjm (ROOM-34): call.host, call.end({user,room}), события движка removed / ended.
- Смена камеры в звонке (13): не проверена. На :7790 /call/engine.js отдаёт 500 (Bundle failed: import("/call/blur.js") в 65702b6), сообщил cgjm.
- 18.12, 16:00: cgjm eb6ad3e починил /call/engine.js. Смена камеры в звонке (13, ROOM-28) проверена: настоящий движок, изолированный профиль, две поддельные камеры. В настройках обе камеры, выбор второй меняет картинку у себя (кадр серый → красный), трек live, без тостов и ошибок ✓.
- 18.12, 16:05 — проверено на настоящем движке, двое в test-bots, изолированные профили:
  - 13: B видит смену камеры у A (кадр серый → красный на плитке A у B) ✓.
  - 15: A показывает экран → у B плитка screen, «Niquola is presenting», дорожка screen-audio live (звук вкладки доходит) ✓. Запись: REC у обоих, тосты «started/stopped recording», в Recordings «0:03 · 6 tracks · transcript pending» ✓. Full screen через CDP-клик браузер не разрешает (тост «Full screen is not available here») — нужен живой клик человека.
- 16:10: cgjm остановил такие проверки: изолированные контексты открывают у Николая окна с тестовой камерой. Правило в памяти rooms-browser-check-no-studio-chrome (v2): на студии больше не запускать, только плагин browser или ноутбук.

## 18.12, 16:20 — сверка канона по коду (lib/ui, 01–20)
- Каждый экран = модель ui.x (с onlyModel) + чистый ui.xDraw: building, calendar, floor, floorForm, floorSettings, guest, login, meet, meetingPage, meetPanel, notify, peek, people, prejoin, roomForm, scheduleForm, settings, sidebar, stage, today, transcript. Только Draw, без своей модели (их кормит модель экрана): tileDraw (stage), chatLogDraw (meetPanel), waitDraw (meet). Помощники без рисования: api, ava, face, form, has, icon, page, prefsAttr, saved, shell.
- В *Draw.ts нет обращений к базе, ctx.state, часам и форматированию дат (grep пуст).
- fetch в браузерных скриптах: End for everyone переведён на hx-post (коммит после 3503a33). Остался один fetch: prefs.js POST /prefs с keepalive при уходе со страницы — HTMX так не умеет, это допустимое исключение.
- Тесты: 18 файлов ui-*, 166/0. По спекам: 01 login, 02 meet+today, 03/04 calendar, 05 building, 06 peek, 07 sidebar+rooms-rail, 08 floor, 09–11 forms, 12 meet(prejoin)+host(wait), 13 meet, 14 rooms-rail, 15 share, 16 people+host, 17 meet(invite), 18 meet(more)+meeting-page, 19 notify, 20 guest.

## 18.12, 16:40 — сверка спек 01–20 по требованиям (тексты, элементы, поведение)
Прочитал каждую спеку и сверил её пункты с кодом lib/ui. Найдено и сделано:
- 19: не было плашки Reconnecting. Сделано: жёлтая плашка «Reconnecting… your mic and camera will come back by themselves» по status reconnecting движка, через 30 с кнопка Rejoin, исчезает на joined. Тест ui-host.
- 02: клик по событию Today в другой комнате теперь спрашивает «Leave <здесь> and join <комната>?» (data-hop, как в рельсе 14). Тест ui-host + ui-meet.
- 13/16: End for everyone кликнут в Chrome Николая (плагин browser, test-bots, mic/cam off): меню Leave call / End call for everyone, ответ 503 → тост «Ending the call for everyone is not on this server yet» ✓.
Сознательные отличия от спек (решения Николая): 03 — один день (сегодня/завтра) вместо недели. 01 — кнопки только включённых провайдеров (Google не включён).
Не сделано, нужен сервер или решение:
- 03: Copy guest link в поповере, повторяющиеся встречи (this/all). Ждут ticket для встречи и repeat в meeting.*.
- 05: «пересаживание» анимацией, тултип «в звонке с …».
- 06: видео в поповере (кадр раз в несколько секунд). По контракту §5 «позже».
- 10: «Start with rooms» — галочки есть, создаёт ли их floor.create, не проверял.
- 12/16/20: лобби, Admit/Deny, Mute/Remove, End — ROOM-34. 17: письмо — ROOM-48. 14: переход без обрыва — ROOM-47.
- Full screen: клик через плагин browser (CDP) браузер не принимает как жест — «Full screen is not available here». Нужен живой клик человека.

### 18.12 16:00 — фото людей
Один компонент лица (ui.ava / ui.avaSvg для плана). Тестовое фото Niquola (avatars + users.picture) видно: сайдбар, Today, план здания, этаж, плитка звонка, People, вкладка Transcript, страница встречи — Chrome Николая, локальная копия; тестовые данные удалены. Тест ui-avatar. Загрузка своего фото в Settings — ROOM-51 (сервер avatar.upload у cgjm, UI мой).

## 18.12 вечер — стабилизация (Николай: «stop and stabilize»)

| № | что добавилось | тест | браузер | осталось |
|---|---|---|---|---|
| 03 | Copy guest link в карточке встречи (9d8945d, ticket.create на встречу) | ui-calendar 9 | ссылка создаётся и показывается; копирование настоящим кликом не проверено | Daily-повторы — ROOM-52, контракт cgjm, сервер позже |
| 12 | ROOM-60: Cancel отпускает камеру, в т.ч. после Join во время захвата (7260b22); в звонок идёт выбранное устройство | ui-captures 6 | нет — после демо | ревью Astra OK |
| 13 | ROOM-54: поток событий переоткрывается после рестарта, сцена перечитывается при смене участников (e67bf48, b92bdb0) | ui-meet | обрыв потока — да; рестарт с двумя людьми — нет | выкладка на прод не подтверждена |
| 13 | ROOM-58: невидимые камеры на паузе через engine.view(peer, 0) (92c21ed) | — (движок cgjm) | нет — боты 10+ после демо | ревью |
| 14 | переход между комнатами без обрыва (ROOM-47): engine.switch у cgjm готов | — | — | UI на паузе (стабилизация) |
