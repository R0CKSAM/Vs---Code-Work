"""Page permissions shared by the dashboard and User access."""

GROUPS = {
    "Performance": {
        "overview": "Overview",
        "overview/agency/master": "Master Agency",
        "overview/agency/sister": "Sister Agency",
        "zones": "Zone",
        "activity": "Advertiser",
        "overview/brand": "Brand",
        "predictions": "Predictions",
        "testing": "Testing",
        "overview/extra": "Extra",
    },
    "Sales": {
        "opportunities": "Opportunities",
        "sales-analysis": "Sales Analysis",
        "sales-growth": "Sales Growth",
    },
    "Reports": {
        "tables/channel": "Channel Performance",
        "tables/zones": "Yearly Zone Performance",
        "tables/advertiser": "Advertiser Intelligence",
        "tables/agency": "Agency Intelligence",
        "tables/category": "Category & Brand Intelligence",
        "v4": "Data tables V4",
    },
}
SECTIONS = {key: label for items in GROUPS.values() for key, label in items.items()}
ALL_SECTIONS = frozenset(SECTIONS)
STANDARD_SECTIONS = ALL_SECTIONS - {"testing", "predictions"}
TESTING_REPORTS = ("overview/agency/master", "overview/agency/sister", "zones", "activity", "overview/brand")
MATRICES = {"master_agency": "overview/agency/master", "sister_agency": "overview/agency/sister",
            "brand": "overview/brand"}


def resolve(keys):
    """Read the former bundled reports grant without rewriting stored accounts."""
    if keys is None:
        return ALL_SECTIONS
    keys = set(keys)
    if "reports" in keys:
        # Only the previous permission model used this key.
        keys.update(GROUPS["Reports"])
        if "overview" in keys:
            keys.update(MATRICES.values())
            keys.add("overview/extra")
    return ALL_SECTIONS.intersection(keys)


def viewer_sections(row):
    # Older admin profiles stored an empty string for unrestricted access.
    if row["sections"] is None or (row["role"] == "admin" and row["sections"] == ""):
        return STANDARD_SECTIONS
    return resolve(row["sections"].split())
