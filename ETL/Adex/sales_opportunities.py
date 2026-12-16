"""Build a comparable-period sales shortlist from scoped Adex airtime."""

from collections import Counter, defaultdict


DEFAULT_CHANNEL = "India TV"
DECK_CHANNELS = (DEFAULT_CHANNEL, "Aaj Tak", "News18 India", "ABP News", "TV9 Bharatvarsh")
DECK_FROM, DECK_TO = "2026-01", "2026-10"


def build_opportunities(rows, focus, compare_peers, trend_available, period_sizes=(1, 1)):
    agencies = defaultdict(dict)
    for zone, agency, client, label, channel, current, prior in rows:
        advertisers = agencies[zone, agency]
        advertiser = advertisers.setdefault(client, {"name": label, "channels": {}})
        if label is not None:
            advertiser["name"] = min(advertiser["name"] or label, label)
        advertiser["channels"][channel] = (current, prior)

    summary, details = [], []
    for (zone, agency), advertisers in agencies.items():
        agency_airtime = Counter()
        counts = Counter()
        prior_total = 0
        for client, advertiser in advertisers.items():
            airtime = advertiser["channels"]
            agency_airtime.update({channel: values[0] for channel, values in airtime.items()})
            current, prior = airtime.get(focus, (0, 0))
            prior_total += prior
            if client is None or not trend_available:
                continue
            metrics = (peer_signal(airtime, focus, current, prior, period_sizes) if compare_peers
                       else channel_signal(current, prior, period_sizes))
            if not metrics:
                continue
            counts[metrics["status"]] += 1
            details.append({"zone": zone, "agency": agency, "advertiser": advertiser["name"],
                            "current": current, "prior": prior, **metrics})
        current = agency_airtime[focus]
        market = agency_airtime.total()
        if not market and (compare_peers or not trend_available or not prior_total):
            continue
        if compare_peers:
            peer = leading_peer(agency_airtime, focus)
            metrics = {"share": current / market, "leading_peer": peer, "gap": max(0, agency_airtime[peer] - current)}
            statuses = ("winback", "new", "protect")
        else:
            metrics = {"prior": prior_total if trend_available else None,
                       "fct_change": airtime_change(current, prior_total, period_sizes) if trend_available else None}
            statuses = ("lapsed", "new_on_channel", "declining", "growing")
        summary.append({"zone": zone, "agency": agency, "current": current, **metrics,
                        **{status: counts[status] if trend_available else None for status in statuses}})
    return summary, details


def airtime_change(current, prior, period_sizes):
    current_months, prior_months = period_sizes
    if current_months == prior_months:
        return current - prior
    return current / current_months - prior / prior_months


def channel_signal(current, prior, period_sizes):
    change = airtime_change(current, prior, period_sizes)
    if not change:
        return None
    if not current:
        status = "lapsed"
    elif not prior:
        status = "new_on_channel"
    else:
        status = "declining" if change < 0 else "growing"
    return {"status": status, "fct_change": change}


def peer_signal(airtime, focus, current, prior, period_sizes):
    current_airtime = {channel: values[0] for channel, values in airtime.items()}
    market = sum(current_airtime.values())
    prior_market = sum(values[1] for values in airtime.values())
    peer_fct = market - current
    share = current / market if market else None
    prior_share = prior / prior_market if prior_market else None
    change = (share - prior_share) * 100 if share is not None and prior_share is not None else None
    if not current and peer_fct > 0:
        status = "winback" if prior > 0 else "new"
    elif current > 0 and prior > 0 and change is not None and change < -1e-10 and airtime_change(market, prior_market, period_sizes) >= 0:
        status = "protect"
    else:
        return None
    return {"status": status, "peer_fct": peer_fct, "leading_peer": leading_peer(current_airtime, focus),
            "share": share, "share_change_pp": change}


def leading_peer(airtime, focus):
    return min((channel for channel, value in airtime.items() if channel != focus and value > 0),
               key=lambda channel: (-airtime[channel], channel.casefold(), channel), default=None)
