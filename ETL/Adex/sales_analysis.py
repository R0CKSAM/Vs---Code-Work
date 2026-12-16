"""Aggregate FCT for comparable sales periods and selected channels."""

from collections import Counter, defaultdict

PERIODS = ("prior", "current")


def rate_metrics(totals, complete):
    eligible, rated, value = (totals[key] for key in ("eligible", "rated", "inr"))
    return {
        "coverage": rated / eligible if eligible else None,
        "estimated_inr": value if complete and eligible > 0 and eligible == rated else None,
    }


def sales_analysis(rows, channels, periods, focus, benchmark, price_scope):
    airtime = {period: Counter() for period in PERIODS}
    clients = defaultdict(lambda: {period: Counter() for period in PERIODS})
    agencies = defaultdict(lambda: {period: Counter() for period in PERIODS})
    channel_rates, client_rates, agency_rates, market_rates = (defaultdict(Counter) for _ in range(4))
    names, agency_names = {}, {}
    for period, agency, label, client, name, channel, seconds, eligible, rated, value in rows:
        airtime[period][channel] += seconds
        agencies[agency][period][channel] += seconds
        agency_names[agency] = min(agency_names.get(agency, label), label)
        if price_scope:
            rates = {"eligible": eligible, "rated": rated, "inr": value}
            channel_rates[period, channel].update(rates)
            agency_rates[period, agency].update(rates)
            market_rates[period].update(rates)
            if client is not None:
                client_rates[period, client].update(rates)
        if client is not None:
            clients[client][period][channel] += seconds
            names[client] = min(names.get(client, name), name)

    has_peers = len(channels) > 1
    scorecard = []
    for period in PERIODS:
        totals = airtime[period]
        market = sum(totals.values())
        by_channel = defaultdict(list)
        exclusive = Counter()
        market_clients = []
        for periods_by_client in clients.values():
            values = [(channel, value) for channel, value in periods_by_client[period].items() if value > 0]
            if values:
                market_clients.append(sum(value for _, value in values))
            if len(values) == 1:
                exclusive[values[0][0]] += 1
            for channel, value in values:
                by_channel[channel].append(value)
        for channel in channels:
            channel_clients = by_channel[channel]
            covered = periods[period]["covered"][channel]
            seconds = totals[channel]
            scorecard.append({
                "period": period, "channel": channel, "seconds": seconds if covered else None,
                "share": seconds / market if market and covered else None,
                "rank": fct_rank(totals, channel) if periods[period]["complete"] else None,
                "clients": len(channel_clients) if covered else None,
                "missed": len(market_clients) - len(channel_clients) if has_peers and periods[period]["complete"] else None,
                "exclusive": exclusive[channel] if has_peers and periods[period]["complete"] else None,
                "top20": sum(sorted(channel_clients, reverse=True)[:20]) / seconds
                if seconds > 0 and covered == len(periods[period]["months"]) else None,
                "pricing": rate_metrics(channel_rates[period, channel], covered == len(periods[period]["months"]))
                if price_scope else None,
            })
        any_coverage = any(periods[period]["covered"].values())
        scorecard.append({
            "period": period, "channel": "Total", "is_total": True, "seconds": market if any_coverage else None,
            "share": 1 if market else None, "clients": len(market_clients) if any_coverage else None,
            "top20": sum(sorted(market_clients, reverse=True)[:20]) / market if market > 0 and periods[period]["complete"] else None,
            "pricing": rate_metrics(market_rates[period], periods[period]["complete"]) if price_scope else None,
        })

    complete = all(periods[period]["complete"] for period in PERIODS)
    top_focus_clients = set(sorted(
        (client for client, values in clients.items() if values["current"][focus] > 0),
        key=lambda client: (-clients[client]["current"][focus], names[client].casefold(), client),
    )[:20])

    def comparison(values, rates, key):
        current, prior = values["current"], values["prior"]
        current_total, prior_total = sum(current.values()), sum(prior.values())
        peer = benchmark or min((channel for channel in channels if channel != focus and current[channel] > 0),
                                key=lambda channel: (-current[channel], channel.casefold()), default=None)
        return {
            "current": dict(current), "prior": dict(prior),
            "current_total": current_total if any(periods["current"]["covered"].values()) else None,
            "prior_total": prior_total if any(periods["prior"]["covered"].values()) else None,
            "focus_rank": fct_rank(current, focus) if periods["current"]["complete"] else None,
            "focus_share": current[focus] / current_total if current_total else None,
            "focus_change": current[focus] - prior[focus] if complete else None,
            "benchmark": peer,
            "gap": current[focus] - current[peer] if peer and periods["current"]["complete"] else None,
            "pricing": {period: rate_metrics(rates[period, key], periods[period]["complete"]) for period in PERIODS}
            if price_scope else None,
        }

    advertisers = []
    for client, values in clients.items():
        current, prior = values["current"], values["prior"]
        cohorts = []
        if current[focus] > 0:
            cohorts.append("active")
            if client in top_focus_clients:
                cohorts.append("top20")
            if has_peers and periods["current"]["complete"] and sum(value > 0 for value in current.values()) == 1:
                cohorts.append("exclusive")
            if complete and prior[focus] > current[focus]:
                cohorts.append("declining")
        elif periods["current"]["complete"] and any(value > 0 for value in current.values()):
            cohorts.append("missed")
            if complete and prior[focus] > 0:
                cohorts.append("winback")
        if complete and not any(value > 0 for value in current.values()) and any(value > 0 for value in prior.values()):
            cohorts.append("stopped")
        advertisers.append({"name": names[client], "cohorts": cohorts, **comparison(values, client_rates, client)})
    return scorecard, advertisers, [
        {"name": agency_names[key], **comparison(values, agency_rates, key)} for key, values in agencies.items()
    ]


def fct_rank(values, channel):
    seconds = values[channel]
    return 1 + sum(value > seconds for value in values.values()) if seconds > 0 else None
