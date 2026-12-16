"""Sales reports built from filtered FCT seconds at advertiser and brand level."""

from collections import Counter, defaultdict


GROUP_FIELDS = {
    "category": ("category", "zone"),
    "brand": ("client", "brand_key"),
    "agency": ("master", "sister", "zone"),
    "movement": ("client",),
    "overlap": ("channel",),
    "monthly": ("client",),
}


def growth_report(facts, section, focus, channels, complete, drill=None):
    peers = [channel for channel in channels if channel != focus]
    compare = bool(peers) and complete["current"]
    if section == "movement":
        return client_movement(facts, focus, peers, all(complete.values()), drill)

    groups = defaultdict(list)
    focus_buyers = set()
    for labels, client, advertiser, brand_key, brand, channel, _, seconds, selected_brand in facts:
        if channel == focus and seconds > 0 and client:
            focus_buyers.add(client)
        if not selected_brand:
            continue
        if section == "brand":
            if not client or brand_key is None:
                continue
            labels = (advertiser, brand)
            key = (client, brand_key)
        else:
            key = tuple(label.lower() for label in labels)
        groups[key].append((labels, client, advertiser, brand_key, brand, channel, seconds))

    if drill is not None:
        return growth_details(groups.get(drill, []), focus, compare)

    results = []
    for key, entries in groups.items():
        airtime = Counter()
        clients = defaultdict(Counter)
        brands = defaultdict(Counter)
        for _, client, _, brand_key, _, channel, seconds in entries:
            airtime[channel] += seconds
            if client:
                clients[client][channel] += seconds
                if brand_key:
                    brands[client, brand_key][channel] += seconds
        peer_airtime = sum(airtime[channel] for channel in peers)
        own = airtime[focus]
        total = own + peer_airtime
        if not total:
            continue
        if section == "brand" and (not compare or own > 0 or peer_airtime <= 0 or key[0] not in focus_buyers):
            continue
        top = min((channel for channel in peers if airtime[channel] > 0),
                  key=lambda channel: (-airtime[channel], channel.lower(), channel), default=None)
        results.append({
            "key": key, "labels": min(item[0] for item in entries),
            "focus_fct": own, "peer_fct": peer_airtime if peers else None, "total": total,
            "share": own / total if compare else None,
            "active": sum(values[focus] > 0 for values in clients.values()),
            "missed": sum(values[focus] == 0 and sum(values.values()) > 0 for values in clients.values()) if compare else None,
            "missed_brands": sum(values[focus] == 0 and sum(values.values()) > 0 for values in brands.values()) if compare else None,
            "top_peer": top, "top_peer_fct": airtime[top] if top else None,
        })
    return results


def growth_details(entries, focus, compare):
    groups = defaultdict(Counter)
    labels = {}
    for _, client, advertiser, brand_key, brand, channel, seconds in entries:
        key = (client, brand_key)
        name = (advertiser or "Unassigned", brand or "Unassigned")
        labels[key] = min(labels.get(key, name), name)
        groups[key][channel] += seconds
    return sorted(({
        "advertiser": labels[key][0], "brand": labels[key][1], "airtime": dict(airtime),
        "total": sum(airtime.values()), "peer_only": bool(all(key) and airtime[focus] == 0) if compare else None,
    } for key, airtime in groups.items() if sum(airtime.values()) > 0),
        key=lambda row: (-row["total"], row["advertiser"], row["brand"]))


def advertiser_overlap(facts, focus, channels, complete_channels, drill):
    buyers = defaultdict(dict)
    names = {}
    for _, client, name, _, _, channel, _, seconds, _ in facts:
        if client and seconds > 0:
            buyers[channel][client] = seconds
            names[client] = min(names.get(client, name), name)
    reach = Counter(client for accounts in buyers.values() for client in accounts)
    focus_buyers = buyers[focus]
    all_complete = all(complete_channels.values())
    if drill:
        peer = drill[0]
        if not (complete_channels[focus] and complete_channels[peer]):
            return []
        peer_buyers = buyers[peer]
        details = []
        for client in focus_buyers.keys() | peer_buyers.keys():
            on_focus = client in focus_buyers
            on_peer = client in peer_buyers
            status = "Shared" if on_focus and on_peer else "Peer only vs focus" if on_peer else "Focus only vs peer"
            details.append({
                "advertiser": names[client], "status": status,
                "focus_fct": focus_buyers.get(client, 0), "peer_fct": peer_buyers.get(client, 0),
                "exclusive": reach[client] == 1 and on_peer if all_complete else None,
            })
        status_order = {"Peer only vs focus": 0, "Shared": 1, "Focus only vs peer": 2}
        return sorted(details, key=lambda row: (status_order[row["status"]], -row["peer_fct"], -row["focus_fct"], row["advertiser"]))

    results = []
    for peer in channels:
        if peer == focus:
            continue
        peer_buyers = buyers[peer]
        pair_complete = complete_channels[focus] and complete_channels[peer]
        shared = len(peer_buyers.keys() & focus_buyers.keys()) if pair_complete else None
        results.append({
            "key": (peer,), "labels": (peer,), "can_drill": pair_complete,
            "focus_clients": len(focus_buyers) if complete_channels[focus] else None,
            "peer_clients": len(peer_buyers) if complete_channels[peer] else None,
            "shared": shared,
            "peer_only": len(peer_buyers) - shared if pair_complete else None,
            "focus_only": len(focus_buyers) - shared if pair_complete else None,
            "exclusive": sum(reach[client] == 1 for client in peer_buyers) if all_complete else None,
            "shared_share": shared / len(peer_buyers) if pair_complete and peer_buyers else None,
        })
    return results


def monthly_buying(facts, focus, channels, months, covered, drill):
    peers = [channel for channel in channels if channel != focus]
    focus_available = {month: (focus, month) in covered for month in months}
    peers_available = {month: all((channel, month) in covered for channel in peers) for month in months}
    complete_months = [month for month in months if focus_available[month] and peers_available[month]]
    clients = defaultdict(lambda: defaultdict(Counter))
    names = {}
    for _, client, name, _, _, channel, month, seconds, _ in facts:
        if client and seconds > 0:
            clients[client][month][channel] += seconds
            names[client] = min(names.get(client, name), name)

    if drill:
        activity = clients.get(drill[0])
        if not activity:
            return []
        return [{
            "month": month, "focus_fct": activity[month][focus] if focus_available[month] else None,
            "peer_fct": sum(activity[month][channel] for channel in peers) if peers and peers_available[month] else None,
            "total": sum(activity[month].values()) if focus_available[month] and peers_available[month] else None,
        } for month in months]

    results = []
    for client, activity in clients.items():
        airtime = {month: sum(channels_fct.values()) for month, channels_fct in activity.items()}
        comparable = {month: airtime[month] for month in complete_months if month in airtime}
        results.append({
            "key": (client,), "labels": (names[client],), "months": comparable,
            "buying_months": len(comparable) if complete_months else None,
            "last_active": max(airtime),
            "focus_fct": sum(activity[month][focus] for month in comparable) if complete_months else None,
            "peer_fct": sum(sum(activity[month].values()) - activity[month][focus] for month in comparable)
            if peers and complete_months else None,
            "total": sum(comparable.values()) if complete_months else None,
        })
    return results


def client_movement(facts, focus, peers, comparable, drill):
    clients = defaultdict(lambda: {"current": Counter(), "prior": Counter()})
    names = {}
    for _, client, name, _, _, channel, period, seconds, _ in facts:
        if client and seconds > 0:
            clients[client][period][channel] += seconds
            names[client] = min(names.get(client, name), name)
    if drill is not None:
        selected = clients.get(drill[0])
        return [{"channel": channel, "current": selected["current"][channel], "prior": selected["prior"][channel]}
                for channel in (focus, *peers)] if selected else []

    results = []
    for client, periods in clients.items():
        current, prior = periods["current"], periods["prior"]
        current_total, prior_total = sum(current.values()), sum(prior.values())
        change = current[focus] - prior[focus] if comparable else None
        share_delta = (current[focus] / current_total - prior[focus] / prior_total
                       if comparable and peers and current_total and prior_total else None)
        gainer = min((channel for channel in peers if current[channel] > prior[channel]),
                     key=lambda channel: (prior[channel] - current[channel], channel.lower(), channel),
                     default=None) if comparable else None
        trend = movement_label(current[focus], prior[focus], current_total, prior_total,
                               share_delta, gainer, comparable, bool(peers))
        results.append({
            "key": (client,), "labels": (names[client],), "current": current[focus], "prior": prior[focus],
            "current_total": current_total, "prior_total": prior_total, "change": change, "share_change": share_delta,
            "gainer": gainer, "gain": current[gainer] - prior[gainer] if gainer else None, "trend": trend,
        })
    return results


def movement_label(current, prior, current_total, prior_total, share_delta, gainer, comparable, has_peers):
    if not comparable:
        return "Incomplete coverage"
    if not current_total:
        return "No current airtime"
    if current == 0 and prior > 0 and has_peers:
        return "Lapsed · active on peers"
    if current > 0 and prior == 0:
        return "New to focus in period"
    if has_peers and current < prior and current_total < prior_total and not gainer:
        return "Airtime down across scope"
    if share_delta is not None and share_delta < -1e-9:
        if current > prior:
            return "More FCT · share down"
        if gainer:
            return "Share down · peer gained"
        return "Share down"
    if current < prior:
        return "Focus airtime down"
    if current > prior:
        return "Focus airtime up"
    return "Other activity"
