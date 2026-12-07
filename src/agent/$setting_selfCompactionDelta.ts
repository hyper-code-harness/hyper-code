export default {
    type: "number",
    default: 30000,
    min: 5000,
    max: 500000,
    title: "Self-compaction: growth threshold (tokens)",
    description: "X — how much a run may add to the context since the last cleanup before the agent is asked whether to fold. The smaller of this and 15% of the model window applies.",
};
