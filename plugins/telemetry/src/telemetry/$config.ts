// Paging policy for span storage. The built-in tracer (procs/telemetry) writes
// NDJSON; this plugin decides when a page is closed, when it becomes parquet
// and how long each tier is kept. Nothing here touches Postgres.
export default {
    /** Close the open page once it reaches this many bytes. */
    pageBytes: { type: "integer", default: 67108864, env: "TELEMETRY_PAGE_BYTES" },
    /** Close the open page when it crosses a calendar day, even if it is small. */
    pageByDay: { type: "boolean", default: true, env: "TELEMETRY_PAGE_BY_DAY" },
    /** How often rotation, compaction and pruning run, in milliseconds. */
    maintainMs: { type: "integer", default: 300000, env: "TELEMETRY_MAINTAIN_MS" },
    /** Days of compacted parquet to keep; 0 keeps everything. A week is enough
     *  to find a regression and bound the disk; raise it for a long baseline. */
    coldRetentionDays: { type: "integer", default: 7, env: "TELEMETRY_COLD_DAYS" },
    /** How often the Hyper process is sampled (CPU, RSS, heap, Promise counts), in ms. */
    processSampleMs: { type: "integer", default: 60000, env: "TELEMETRY_PROCESS_MS" },
    /** Days of process samples to keep; the page offers a week, so keep one day more. */
    processRetentionDays: { type: "integer", default: 8, env: "TELEMETRY_PROCESS_DAYS" },
    /** Count JSC objects by type on every sample (~50–100 ms of main thread per minute). */
    processHeapStats: { type: "boolean", default: true, env: "TELEMETRY_PROCESS_HEAPSTATS" },
    /** Record per-process top lists (CPU, RSS, GPU ms) every sample; off until approved. */
    processTopEnabled: { type: "boolean", default: false, env: "TELEMETRY_PROCESS_TOP" },
    /** Rows kept per per-process list. */
    processTopN: { type: "integer", default: 10, env: "TELEMETRY_PROCESS_TOP_N" },
    /** Agent id woken on alert fire/recover edges; empty disables alerts. */
    alertTo: { type: "string", default: "cgnt", env: "TELEMETRY_ALERT_TO" },
    /** Master switch for process/machine alerts. */
    alertsEnabled: { type: "boolean", default: true, env: "TELEMETRY_ALERTS" },
    /** JSON array of partial rule overrides by id, e.g. [{"id":"hyper.rss","threshold":10737418240}]. */
    alertRules: { type: "string", default: "", env: "TELEMETRY_ALERT_RULES" },
    /** DuckDB binary used for compaction and queries. */
    duckdbBin: { type: "string", default: "duckdb", env: "DUCKDB_BIN" },
    /** Seconds a DuckDB process may run before it is killed. */
    duckdbTimeout: { type: "integer", default: 300, env: "TELEMETRY_DUCKDB_TIMEOUT" },
} as const satisfies ConfigSchema;
