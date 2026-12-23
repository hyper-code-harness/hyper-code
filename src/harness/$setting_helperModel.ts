export default {
    type: "string",
    default: "claude-code:claude-sonnet-5-6",
    title: "Helper model for foreign agents",
    description: "Ordinary model (one llm.call supports) that answers side calls (goal checks, compaction summaries) of chats run by a foreign agent such as agy. The agent itself is never used as a bare model: Google's Antigravity terms forbid that.",
};
