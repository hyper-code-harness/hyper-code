export default {
    type: "enum",
    default: "error",
    options: ["error", "warning"],
    env: "CODE_SAFETY_FAIL_ON",
    title: "Fail threshold",
    description: "Minimum finding severity that marks a Wingbox gate or pre-write check as blocking.",
};
