export default {
    type: "string",
    default: "ctx.fns",
    env: "CODE_SAFETY_DISPATCH_ROOTS",
    title: "Dispatch roots",
    description: "Comma-separated context/service-locator dispatch roots (for example `ctx.fns` or `ctx.fns,this.services`) recognized during impact and caller queries.",
};
