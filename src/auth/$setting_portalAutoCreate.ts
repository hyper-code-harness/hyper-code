export default {
    type: "boolean",
    env: "HYPER_PORTAL_AUTO_CREATE",
    default: true,
    title: "Create users on first hypermesh portal visit",
    description: "When on, anyone the hypermesh hub lets through gets a member user on first visit. When off, only people already added to this Hyper (matched by email or linked identity) are signed in through the portal; everyone else gets the ordinary sign-in page.",
};
