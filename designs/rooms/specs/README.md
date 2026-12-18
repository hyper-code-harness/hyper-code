# Hyper Rooms — описание экранов

Макет: `designs/rooms` (Wireframer, вкладка «Hyper Rooms»). Один файл — один экран, номер = номер на холсте.
Интерфейс на английском, тема тёмная (палитра Google Meet: фон #202124, панели #2d2e31, акцент #8ab4f8, красный #ea4335, «говорит» #81c995). Светлая тема — позже.

## Модель
- **Space** — организация (Health Samurai). Пока одна, поэтому переключателя пространств нет.
- **Floor (этаж)** — команда: свои люди, свои комнаты. **Этаж 1 — всегда Hall**: большие события (all-hands), лобби гостей, «Away».
- **Room** — постоянная комната звонка. Shared (любой с этажа заходит) или Personal (чья-то; остальные стучатся). У каждой комнаты **уникальная иконка** в пределах space — по ней комнату узнают в свёрнутой рельсе.
- **Meeting** — событие календаря = время в комнате: в своей, в существующей или во **временной** (⏳ hourglass), которая создаётся к началу и исчезает после.
- **Guest** — человек без аккаунта по **magic link**; попадает в лобби, его впускают.
- **Live** — в комнате/на встрече сейчас кто-то есть: красная точка + «LIVE» + стек аватарок.

## Общие элементы
- **Sidebar** (`parts/shell.ts`): Calendar → Hall → Building → Today (встречи дня, идущая — LIVE со стеком) → Floors (свой этаж раскрыт: комнаты со стеком аватарок справа; чужие свёрнуты в строку со стеком) → «я» внизу. Кнопка ⫿ в шапке сворачивает в **рельсу** (экран 07), горячая клавиша `[`.
- **Звонок** (`parts/meet.ts`, `parts/tile.ts`): всегда тёмный, внизу круглые кнопки, справа боковые панели. Подробно — экран 13.
- **План здания** (`parts/plan.ts`): этажи квадратами вид сверху, по два в ряд. Экраны 05–07.

## Экраны
| № | файл | экран |
|---|---|---|
| 01 | 01-login.md | Sign in |
| 02 | 02-office.md | My room |
| 03 | 03-calendar.md | Calendar |
| 04 | 04-schedule.md | New meeting |
| 05 | 05-building.md | Building |
| 06 | 06-building-peek.md | Look inside + sit down |
| 07 | 07-rail-collapsed.md | Sidebar collapsed |
| 08 | 08-floor.md | Floor plan (cards) |
| 09 | 09-room-new.md | New / edit room |
| 10 | 10-floor-new.md | New floor |
| 11 | 11-floor-settings.md | Floor settings |
| 12 | 12-lobby.md | Before you join |
| 13 | 13-meeting.md | Meeting — anatomy |
| 14 | 14-meeting-rooms.md | Meeting — rooms sidebar |
| 15 | 15-screen-share.md | Screen sharing |
| 16 | 16-people.md | People & lobby |
| 17 | 17-invite-link.md | Invite a guest (magic link) |
| 18 | 18-reactions-more.md | Reactions & More |
| 19 | 19-notifications.md | Notifications & states |
| 20 | 20-guest-invite.md | Guest opens a link |
