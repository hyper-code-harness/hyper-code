export default {
    type: "string",
    env: "ZULIP_CONFIDENTIAL_MARKER",
    default: "confidential",
    title: "Zulip confidential marker",
    description: "Word that marks a Zulip channel or topic as closed to Hyper (case-insensitive): a topic whose name contains it, or a channel whose name or description contains it, is treated like a stop-list entry by zulip.api. An empty value is ignored — the default word stays in force.",
};
