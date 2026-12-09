# Brave Search API journal

Every request Hyper sends to the Brave Search API is written to one table, `brave_usage_requests` — one row per HTTP request, always. There is no switch and no pause: `braveUsage.observe` wraps the shared Brave transport (`brave.search`, and through it `websearch.search`) and writes the row whether the request succeeded or not.

A row holds:

- the search text (first 2000 characters) and the other parameters sent to Brave (`count`, `offset`, `country`, …) in `params`;
- who asked: the agent id or signed-in user id, and `source` — a name the caller passes (`brave.search({ source: "dealInsights.leadResearch" })`), stored only when it is 1–64 letters, digits or `_.:-`;
- timing in milliseconds since the epoch: `started_at`, `responded_at` (first byte), `finished_at`;
- the outcome: HTTP status, `error_kind` (`http`, `transport`, `timeout`, or `response` for an answer whose body could not be used — including an HTTP 200 that is not valid JSON), Brave's own `error_code` such as `CREDIT_EXHAUSTED`, and the number of results;
- a parsed quota snapshot when the response carried Brave's documented rate-limit headers.

It never holds the subscription token, response bodies or raw headers.

Reading it:

- [`/rpc/braveUsage.page`](/rpc/braveUsage.page) — counts, estimated spend, UTC trend, sources, agents, statuses, the latest 100 requests with their text, and the last quota snapshot. Open to everyone who can open the page; search text may contain names and e-mail addresses, so treat the page like the chats themselves.
- `braveUsage.totals({ days, groupBy })` — the same counts for agents: requests, billed (HTTP 2xx), failed, estimated cost and average duration by day, source or agent, plus the last failure inside the period. `days` must be a whole number from 1 to 366.

Spend is an estimate: billed requests times the `braveUsage.costPerRequestUsd` setting (default 0.005). The quota snapshot is what Brave said in one response, not a live balance.

History: the first version (2026-11) stored no search text and could be paused by the owner; the crm server ran a second journal, `brave.calls`, beside it. Migration `20331210120000_brave_journal` added the columns, moved the rows of `brave.calls` in (completing the existing row where both journals saw the same request) and dropped that table. The `brave_usage_control` table is left in place and unused.

The table grows by about 250 bytes per request with indexes (300 000 requests ≈ 77 MB); there is no retention yet. A Parquet export for old rows can follow the `telemetry.compact` pattern.
