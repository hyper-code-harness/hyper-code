export default {
    type: "number",
    default: 90,
    min: 50,
    max: 99,
    title: "Self-compaction: critical threshold (% of window)",
    description: "The only point at which the agent is interrupted mid-run and asked to fold, before ordinary auto-compaction takes over.",
};
