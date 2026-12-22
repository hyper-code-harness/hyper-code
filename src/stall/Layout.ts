/** Byte layout of the stall watchdog's shared buffer. */
export type Layout = {
    /** Bytes before the first slot (the heartbeat counter lives at Int32 index 0). */
    headerBytes: number;
    /** Bytes per slot: Int32 generation @0, Int32 label length @4, Float64 started-at epoch ms @8, label @16. */
    slotBytes: number;
    /** Most label bytes a slot keeps. */
    labelBytes: number;
    /** Slot ranges per kind, [first, end). */
    groups: Record<types.stall.SlotKind, [number, number]>;
    /** Total slots. */
    slots: number;
};
