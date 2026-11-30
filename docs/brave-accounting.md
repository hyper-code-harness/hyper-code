# Brave Search API accounting

Brave accounting starts enabled after the schema migration. The migration creates a local metadata ledger and does not backfill earlier activity, replace the start timestamp, or override an owner's pause. On an existing instance, apply the migration with the normal migration workflow; reloading code in dev only registers it.

Open [`/rpc/braveUsage.page`](/rpc/braveUsage.page) as a signed-in instance owner to see period totals, UTC trends, agent and client IDs, HTTP statuses, and a quota snapshot when the last response in the period supplied documented Brave rate-limit headers. Missing values stay unknown; the snapshot is not a live balance or a billing report.

Use **Приостановить сбор** in the Canvas. Owners can also use `POST /rpc` with `braveUsage.configure({ enabled: false })` (or `true` to resume) and the normal session CSRF token. Pausing keeps all existing records; in-flight requests may still finish accounting.

Only the shared Brave transport records requests. The ledger stores timestamps, HTTP status, fixed error codes, internal IDs when known, and parsed numeric quota data. It does not store searches, response bodies, URLs, subscription tokens or raw headers. Dashboard reads and schema changes make no requests to Brave.
