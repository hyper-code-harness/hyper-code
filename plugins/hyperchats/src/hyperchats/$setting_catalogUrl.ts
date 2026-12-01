export default {
    type: "string",
    default: "https://control.hn.hyper-mesh.xyz/v1/net/catalog?kind=hyper",
    title: "Hypermesh Hyper catalog",
    description: "Where hyperchats.hypers asks hypermesh which Hypers you may reach. The control plane answers for the device that calls it (mesh-only), with the Hypers a grant gives you. Empty turns discovery off: only hyperchats.peers are used.",
};
