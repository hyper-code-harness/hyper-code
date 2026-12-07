export default {
    type: "number",
    default: 150,
    min: 10,
    max: 3600,
    title: "Self-compaction: pause before the sleep turn (seconds)",
    description: "How long the person must stay silent after a run that grew past the threshold before the agent tidies its context in a hidden sleep turn. The prompt cache lives about 5 minutes.",
};
