/** A Hyper on hypermesh visible to this device's person, from the control-plane catalog. */
export type Hyper = { name: string; id: string; label: string; team: string; node: string; url: string; online: boolean; up: boolean; mine: boolean; access: "granted" | "visible" };
