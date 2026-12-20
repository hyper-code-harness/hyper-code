export default {
    type: "boolean",
    env: "HYPER_TOOLS_HOOKS_ENABLED",
    default: true,
    title: "Enable plugin tool middleware hooks",
    description: "When off, all $toolhook_*.ts plugin middleware hooks are skipped during tools.call.",
};
