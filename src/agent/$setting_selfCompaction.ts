export default {
    type: "boolean",
    default: false,
    title: "Self-compaction mode",
    description: "When on, the agent sees its context sizes, gets suggestions to fold finished work at the end of a run, in a pause and at the critical threshold, and can fold/recall/query its history through agent functions. Off: only ordinary auto-compaction. Can be overridden per agent (ⓘ panel or /selfcompact on|off). Design: docs/proposals/self-compaction.md.",
};
