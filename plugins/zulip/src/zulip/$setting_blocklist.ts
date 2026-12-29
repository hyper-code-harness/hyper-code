export default {
    type: "json",
    env: "ZULIP_BLOCKLIST",
    default: [],
    title: "Zulip stop-list: channels and topics nobody may read",
    description: "Array of { instance, streamId? | channel?, topic?, note? }. An entry without topic blocks the whole channel, with topic only that topic (case-insensitive, a leading ✔ of a resolved topic is ignored). zulip.api drops their messages and topics from every answer and refuses requests aimed at them, so no integration or agent gets their content. Fix entries in ~/.hyper/settings/$settings_zulip.json so they cannot be changed through settings.set.",
};
