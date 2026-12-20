export default {
    type: "boolean",
    default: true,
    env: "CODE_SAFETY_GUARD_WRITES",
    title: "Guard agent code writes",
    description: "Run Wingbox pre-write safety check and prompt guidance when agents write or edit code.",
};
