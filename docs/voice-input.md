# Голосовой ввод в чате Hyper — design doc v3

**Цель.** Микрофон в поле ввода любого чата: говоришь — текст встаёт в поле, правишь, отправляешь Enter.
Распознавание на нашем Mac (Whisper turbo), звук не уходит наружу и **нигде не сохраняется**.
Голосовое *управление* агентами (страница `/whisper`, диспетчер) — отдельная задача.

**Не цели.** Автоотправка, команды голосом, TTS, телефон, железные кнопки.

Статус: проект после ревью Astra 6.3 (`cgve`) и Gemini Neon (`cgvd`). Кода нет. Макет: Wireframer
`designs/voice-input`. Отчёты ревью — страницы памяти `ревью-голосового-ввода-astra-6-3` и
`ревью-голосового-ввода-gemini-neon`.

## 1. Что поменялось после ревью

| # | Было (v1) | Стало (v3) | Кто нашёл |
|---|---|---|---|
| 1 | `POST /voice/transcribe` | Занят user-плагином `voice` и **пишет WAV на диск**. Свой модуль `dictation` в `plugins/whisper`, маршрут `POST /dictation/transcribe`, без истории и файлов; резидентный whisper через `ensureServer`, не CLI | оба |
| 2 | Серый черновик внутри textarea | В textarea один цвет, а её значение через 250 мс уходит в localStorage-черновик. Черновик — **отдельная строка над полем** (зона `above`), в поле попадает только итог | оба |
| 3 | Текст вставляется всегда | На старте запоминаем выделение и версию текста. Не менялись — вставляем `setRangeText` + событие `input`, один шаг ⌘Z. Менялись — показываем кнопку «Вставить» | Astra |
| 4 | Нет защиты отправки | Во время записи и ожидания блокируем отправку формы и ⌘Enter (не кнопку стоп агента). Запрос привязан к форме и сессии; Esc, `pagehide`, удаление формы HTMX → стоп треков, поздние ответы выкидываем. **Сменил чат — текст выкидываем** (было «не решено») | Astra |
| 5 | `$keymap_voice.ts`, Esc глобально | Имя файла `$keymap_<name>` — это имя раскладки, а не модуля: нужен `$keymap_default.ts` в плагине. Esc — в скоупе `dictation` (активен только во время записи), глобальный Esc = `chat.blur` | Gemini |
| 6 | Ctrl+M | `src/keys/$script_keys.js` берёт `e.key`; в русской раскладке это «ь». Чиним: для Ctrl/Meta брать букву из `e.code`. Проверить, не перехватывает ли macOS Ctrl+M в поле как Return | Gemini |
| 7 | «Единственная правка ядра — `$composertool`» | Ядро не подключает `$script_*.js` плагинов на страницу (`src/ui/layout.ts` — жёсткий список). Правок ядра две: `$composertool_<name>` и подключение скриптов плагина. Плюс sidebar-черновик тоже зовёт `ui.chatComposer` напрямую | Gemini, Astra |
| 8 | Весь кусок каждые 0,6 с | 30 с речи = 24,48 МБ вместо 0,96 МБ, а whisper-server считает по одному запросу. MVP — один POST по стопу. Черновики (этап 2): один запрос в работе, промежуточные пропускаем; при нужде — WebSocket (`src/procs/http/$loader_ws.ts`) с буфером на сервере | оба |
| 9 | Silero VAD в браузере, «~2 МБ» | Модель 2 МБ, но onnxruntime-web 12–25 МБ WASM, многопоточный требует COOP/COEP. **Спорно**: Astra — в браузере годится; Gemini — лучше на сервере (у whisper-server есть `--vad`). Решение: этап 2 начинаем с энергии в браузере (уже есть на `/whisper`) + VAD на сервере, Silero в браузере — только если не хватит | оба |
| 10 | Пауза 0,6 с, до речи 1 с | 0,6 с — порог для команд ассистента, люди в диктовке молчат 0,7–1,0 с. Пауза **0,9–1,2 с**; до речи **0,3–0,5 с** и не заходить за прошлый срез; минимум речи 250 мс (Handy) | Gemini, Astra |
| 11 | `new AudioContext({sampleRate:16000})` | Safari/iOS даёт 48 кГц. Пересчёт в 16 кГц внутри AudioWorklet; без старого ScriptProcessor | оба |
| 12 | Фильтр галлюцинаций по подстроке | Выкинет полезное («отключи субтитры»). Только точное совпадение + `verbose_json` и `no_speech_prob` | Astra, Gemini |
| 13 | prompt — 200 символов | Только из текущей диктовки, вне текущего звука, не из чата | Astra |
| 14 | Одно состояние «запись» | Различать: запрос доступа, запись, распознавание, ошибка; показать подход к лимиту 30 с | Astra |
| 15 | Реестр движков с первого этапа | **Спорно**: Astra — реестр, когда появится второй движок; Gemini — сразу, чтобы подключить Nemotron (WER 9.0 против 15.7). Решение: MVP — только whisper, `$stt_<name>` на этапе 3 | — |

## 2. Интерфейс

- **Покой** — серый микрофон перед кнопкой отправки, того же диаметра (`--w-control-sm`, как `.w-send`).
- **Запись** — красный круг с 4 полосками уровня (как в Logic/Ableton). Полоски стоят — не слышно.
- **Распознаю** — круг без полосок, крутится; отправка заблокирована.
- **Ошибка / нет доступа** — серый микрофон с перечёркиванием, подсказка в `title`.
- **Черновик** (этап 2) — серая строка над полем; итог вставляется в поле чёрным.
- **Клавиши**: `Ctrl+M` старт/стоп, `Esc` в записи — отмена (поле как было), `⌘Z` — откат всей диктовки.

## 3. Путь звука

```
Ctrl+M → getUserMedia (echoCancellation off)
       → AudioWorklet: пересчёт в 16 кГц Int16 + уровень на полоски
       → [MVP] по стопу один WAV → POST /dictation/transcribe
       → dictation.transcribe → ensureServer → whisper-server :8872 (в памяти, без файлов)
       → { text } → вставка в #input (setRangeText + input) или кнопка «Вставить»
       → Enter → обычная отправка формы
```

Этап 2: браузер досылает новые ~0,2–0,6 с PCM в сессию на сервере (HTTP или WebSocket), сервер режет по VAD,
считает черновик текущего куска (один в работе, последний побеждает) и final по паузе. Сессия живёт в памяти,
удаляется по стопу/отмене/таймауту 2 мин.

## 4. Нарезка (этап 2)

| Правило | Значение | Откуда |
|---|---|---|
| Речь/тишина | VAD на сервере (whisper `--vad` или Silero), в браузере — энергия | [Handy chunking.rs L31-37](https://github.com/cjpais/Handy/blob/HEAD/src-tauri/src/audio_toolkit/chunking.rs#L31-L37) |
| Закрыть кусок | тишина 0,9–1,2 с | ревью; у [RealtimeSTT L73](https://github.com/KoljaB/RealtimeSTT/blob/HEAD/RealtimeSTT/audio_recorder.py#L73) 0,6 с — для команд |
| До начала речи | 0,3–0,5 с, не за прошлый срез | ревью; [RealtimeSTT L77](https://github.com/KoljaB/RealtimeSTT/blob/HEAD/RealtimeSTT/audio_recorder.py#L77) 1 с |
| Минимум речи | 250 мс | [Handy chunking.rs](https://github.com/cjpais/Handy/blob/HEAD/src-tauri/src/audio_toolkit/chunking.rs#L31-L37) |
| Длина куска | ≤ 30 с, минимум 5 с; без пауз — резать в минимуме вероятности речи | [Handy chunking.rs L1-30](https://github.com/cjpais/Handy/blob/HEAD/src-tauri/src/audio_toolkit/chunking.rs#L1-L30) |
| Связь кусков | prompt ≤ 200 символов текущей диктовки + словарь | [whisper_streaming L458](https://github.com/ufal/whisper_streaming/blob/HEAD/whisper_online.py#L458) |
| Черновики | один запрос в работе, промежуточные пропускаем | ревью; [WhisperLive base.py](https://github.com/collabora/WhisperLive/blob/HEAD/whisper_live/backend/base.py#L313) — буфер на сервере |
| Длинная речь (позже) | сравнить с LocalAgreement | [whisper_streaming L359](https://github.com/ufal/whisper_streaming/blob/HEAD/whisper_online.py#L359) |

## 5. Ядро и плагин

**Ядро (2 правки):**
1. `$composertool_<name>.ts` — кнопки перед «отправить». Через `chat.register` (id модуля, order, render),
   рисуются в `metersHtml` у `src/chat/composerDraw.ts`; работать и в sidebar-черновике (`src/sidebar/draft.ts`).
2. Подключение скриптов плагина на страницу (сейчас список в `src/ui/layout.ts` жёсткий): поле `scripts` у
   `$composertool` или общий механизм.
3. Мелкое: `src/keys/$script_keys.js` — Ctrl/Meta + буква по `e.code` (русская раскладка).

**plugins/whisper, модуль `dictation`:** `$composertool_mic.ts`, `$script_dictation.js`
(запись, AudioWorklet, полоски, вставка, блок отправки, делегирование событий), `$keymap_default.ts`
(`Ctrl-m` → `dictation.toggle`; скоуп `dictation`: `Escape` → `dictation.cancel`), `$route_transcribe_POST.ts`,
`transcribe.ts`. Этап 3: `$loader_stt.ts`, `$stt_whisper.ts`, user-плагин `voice` даёт `$stt_nemotron.ts`.

Контракт движка (этап 3): `{ label, where: server|browser, audioLeaves: local|google|cloud, partials,
transcribe(ctx, { pcm, prompt, lang, final }) → { text } }`. Выбирает человек, без тихой подмены; облако — с
разрешения.

## 6. Риски, проверить

- Safari/iOS: HTTPS, AudioContext только по нажатию, 48 кГц, звонок и уход в фон.
- Две вкладки одного чата — запись принадлежит одной.
- Смесь русского и английского: `ru` против `auto` на «да», «добавь git commit», именах, коде.
- Задержка от конца речи до вставки для 6 и 30 с: медиана, 95-й процентиль, холодный старт.
- macOS Ctrl+M в поле ввода.

## 7. Этапы

1. **MVP**: 2 правки ядра + `Ctrl+M`; запись до 30 с с полосками уровня → стоп → один POST → вставка или
   «Вставить»; блок отправки; Esc/смена чата отменяют. Замер задержки.
2. Нарезка по паузам на сервере, строка черновика над полем, без очереди черновиков.
3. Реестр движков `$stt_*`, Nemotron, Web Speech, выбор языка.
4. Облако с разрешения, учёт секунд.
5. Чистка текста маленькой LLM, телефон, железная кнопка.

## 8. Примеры для чтения

- [cjpais/Handy](https://github.com/cjpais/Handy) — [chunking.rs](https://github.com/cjpais/Handy/blob/HEAD/src-tauri/src/audio_toolkit/chunking.rs), [chunked.rs](https://github.com/cjpais/Handy/blob/HEAD/src-tauri/src/managers/transcription/chunked.rs), [actions.rs L162](https://github.com/cjpais/Handy/blob/HEAD/src-tauri/src/actions.rs#L162) (LLM post-process).
- [KoljaB/RealtimeSTT audio_recorder.py L67-84](https://github.com/KoljaB/RealtimeSTT/blob/HEAD/RealtimeSTT/audio_recorder.py#L67-L84) — пороги.
- [ufal/whisper_streaming](https://github.com/ufal/whisper_streaming/blob/HEAD/whisper_online.py#L359) — LocalAgreement, prompt (L458).
- [collabora/WhisperLive base.py](https://github.com/collabora/WhisperLive/blob/HEAD/whisper_live/backend/base.py#L630) — буфер на сервере, финал по стабильности.
- [OpenWhispr whisper.js](https://github.com/OpenWhispr/openwhispr/blob/HEAD/src/helpers/whisper.js), [VoiceInk](https://github.com/Beingpax/VoiceInk), [ricky0123/vad](https://github.com/ricky0123/vad).

Ссылки на строки — по текущему HEAD репозиториев, могут съехать.
