export default {
    type: "string",
    default: "",
    env: "CODE_SAFETY_WINGBOX_BIN",
    title: "Wingbox binary",
    description: "Optional path or command prefix for Wingbox (for example `/path/to/wingbox` or `/path/python -m wingbox`). Leave empty to auto-detect.",
};
