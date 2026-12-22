// Stall watchdog config. Read at boot, before the database is up, so it is config (env), not settings.
export default {
    enabled:             { type: "boolean", default: true,  env: "STALL_ENABLED" },
    thresholdMs:         { type: "integer", default: 1000,  env: "STALL_THRESHOLD_MS" },
    beatMs:              { type: "integer", default: 100,   env: "STALL_BEAT_MS" },
    sampleAfterMs:       { type: "integer", default: 30000, env: "STALL_SAMPLE_AFTER_MS" },
    sampleEveryMs:       { type: "integer", default: 600000, env: "STALL_SAMPLE_EVERY_MS" },
    abortSuspectAfterMs: { type: "integer", default: 10000, env: "STALL_ABORT_SUSPECT_AFTER_MS" },
    quarantine:          { type: "boolean", default: true,  env: "STALL_QUARANTINE" },
} as const satisfies ConfigSchema;
