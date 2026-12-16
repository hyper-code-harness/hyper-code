export default {
    type: "boolean",
    default: true,
    title: "Record LLM usage",
    description: "Enable the metadata-only LLM call and attempt ledger. Enabled by default; provider requests continue normally when accounting fails. Does not estimate token usage or monetary costs.",
};
