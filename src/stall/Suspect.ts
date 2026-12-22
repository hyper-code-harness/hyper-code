/** Something that was running on the main thread when it stopped answering. No code, no URLs with ids, no secrets. */
export type Suspect = {
    kind: types.stall.SlotKind;
    /** Tool name, route template, phase or task name. */
    label: string;
    agentId?: string;
    /** Tool run id, for tools.abortRun. */
    runId?: string;
    /** Short hash of the evaluated code, to tell two evals apart without storing them. */
    codeHash?: string;
    startedAt: number;
};
