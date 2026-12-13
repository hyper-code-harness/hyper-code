// Persisted state of one alert rule (in .runtime/telemetry/alerts.json), so a
// restart neither repeats a firing alert nor forgets a cooldown.
export type AlertState = {
    ruleId: string;
    status: "ok" | "firing";
    /** pid:<n> for process rules, "machine" for machine rules. */
    key: string;
    since: number;
    lastFiredAt?: number;
    lastClearedAt?: number;
    value?: number | null;
};
