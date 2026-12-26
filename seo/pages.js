module.exports = {
    index: {
        path: "/",
        title: "StratOps | Geospatial Intelligence & Multi-Domain Situational Awareness",
        description: "StratOps unifies curated warzone OSINT, satellite monitoring and military tracking into one layered 3D battlespace across air, land, sea, space and cyber.",
        robots: "noindex, nofollow",
        ogAlt: "StratOps live multi-domain battlespace intelligence platform by BattlespaceX",
        breadcrumbs: [
            { name: "Home", item: "https://app.stratops.space/" }
        ],
        preload: [
            { href: "/assets/images/web/stratops-og-preview.jpg" }
        ]
    },

    "404": {
        path: "/404",
        title: "404 | StratOps",
        description: "The requested StratOps page could not be found.",
        robots: "noindex, nofollow",
        ogAlt: "StratOps page not found",
        breadcrumbs: [
            { name: "Home", item: "https://app.stratops.space/" },
            { name: "404", item: "https://app.stratops.space/404" }
        ]
    },

    report: {
        path: "/reports/stratops-report",
        title: "StratOps Operational Report",
        description: "Secure StratOps operational intelligence report viewer.",
        robots: "noindex, nofollow",
        ogAlt: "StratOps operational intelligence report",
        breadcrumbs: [
            { name: "Home", item: "https://app.stratops.space/" },
            { name: "Reports", item: "https://app.stratops.space/reports/stratops-report" }
        ]
    }
};
