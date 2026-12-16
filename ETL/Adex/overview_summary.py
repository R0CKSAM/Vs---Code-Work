"""Build the Overview charts from the same filtered FCT scope as the channel table."""

from collections import defaultdict


def summarize_overview(months, prior_months, latest_year, monthly, covered, selected, rankings, advertisers, focus):
    focus_row = next((row for row in rankings if row["channel"] == focus), None)
    focus_in_scope = not selected or focus in selected
    ranked_channels = [row["channel"] for row in rankings]
    chart_channels = list(dict.fromkeys(([focus] if focus_in_scope else []) + ranked_channels))[:5]
    if not rankings:
        chart_channels = []

    airtime = defaultdict(dict)
    for period, month, channel, seconds in monthly:
        airtime[period, month][channel] = seconds

    def has_market(month):
        return all((channel, month) in covered for channel in selected) if selected else (None, month) in covered

    def point(period, month):
        totals = airtime[period, month]
        market = sum(totals.values())
        comparable = has_market(month)
        seconds = [totals.get(channel, 0) if (channel, month) in covered else None for channel in chart_channels]
        return {
            "month": month.strftime("%Y-%m"), "seconds": seconds,
            "shares": [value / market if value is not None and comparable and market else None for value in seconds],
            "covered": comparable,
        }

    trend = [point("current", month) for month in months]
    prior = [point("prior", month) for month in prior_months] if len(months) == 1 else []
    comparison = None
    current_cut = [month for month in months if month.year == latest_year]
    if focus_in_scope and current_cut and prior_months and all(
        has_market(month) and (focus, month) in covered for month in [*current_cut, *prior_months]
    ):
        current_fct = sum(airtime["current", month].get(focus, 0) for month in current_cut)
        prior_fct = sum(airtime["prior", month].get(focus, 0) for month in prior_months)
        current_market = sum(sum(airtime["current", month].values()) for month in current_cut)
        prior_market = sum(sum(airtime["prior", month].values()) for month in prior_months)
        comparison = {
            "current": [month.strftime("%Y-%m") for month in current_cut],
            "prior": [month.strftime("%Y-%m") for month in prior_months],
            "growth": (current_fct - prior_fct) / prior_fct if prior_fct else None,
            "share_change": current_fct / current_market - prior_fct / prior_market if current_market and prior_market else None,
        }
    return {
        "focus": focus, "focus_in_scope": focus_in_scope, "focus_row": focus_row,
        "chart_channels": chart_channels, "trend": trend, "prior_trend": prior, "comparison": comparison,
        "complete": bool(months) and all(has_market(month) for month in months),
        "focus_complete": bool(months) and all((focus, month) in covered for month in months),
        "advertisers": advertisers,
    }
