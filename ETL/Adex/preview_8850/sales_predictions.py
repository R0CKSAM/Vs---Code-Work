"""Walk-forward sales forecasts for a single permitted India TV segment."""
from collections import defaultdict, deque
from datetime import date, timedelta

import numpy as np

DAY = timedelta(days=1)
HORIZONS = (1, 7, 30)
DIMENSIONS = ("advertiser", "brand", "category", "master_agency", "sister_agency")
# Each group stores examples, active, up, down, days on air and model errors.
LEVELS = (2, 12, 60, 180, 540)
MIN_CASES = 25


def profiles(history, width):
    """Only consider names actually seen during the 90 days before the target."""
    active = history > 0
    ids = np.flatnonzero(active.any(axis=0))
    recent = history[-width:, ids].sum(axis=0)
    previous = history[-2*width:-width, ids].sum(axis=0)
    seen = active[:, ids]
    frequency = seen.sum(axis=0)
    age = np.argmax(seen[::-1], axis=0)
    # Separate inactive names so a return is always growth and a decline impossible.
    state = (recent > 0).astype(int)
    keys = [state]
    keys.append(keys[-1]*6 + np.searchsorted([0, 2, 6, 13, 29], age))
    keys.append(keys[-1]*5 + np.searchsorted([2, 7, 21, 55], frequency))
    keys.append(keys[-1]*3 + np.sign(recent-previous).astype(int)+1)
    density = seen[-width:].sum(axis=0) / width
    keys.append(keys[-1]*3 + np.searchsorted([0.34, 0.8], density))
    return ids, keys, recent, previous, frequency, age


def predict(stats, keys):
    """Use the most specific sufficiently populated historical group."""
    counts = stats[0][keys[0]]
    depth = np.zeros(len(counts), dtype=int)
    for i in range(1, len(keys)):
        group = stats[i][keys[i]]
        enough = group[:, 0] >= MIN_CASES
        counts[enough] = group[enough]
        depth[enough] = i
    return counts, depth


def actions(pred, recent, previous):
    n, active, up, down = pred[:, :4].T
    protect = (recent > 0) & (down * 2 >= n)
    grow = (recent > 0) & ~protect & (up * 2 >= n)
    reconnect = (recent == 0) & (previous > 0) & (active * 5 >= n)
    return protect, grow, reconnect


def score(year, month, pred, actual, recent, previous, estimate, scores):
    """Compare against repeating the last period on the exact same set of names."""
    on = actual > 0
    probability = pred[:, 1]/pred[:, 0]
    up, down = pred[:, 2], pred[:, 3]
    direction = np.argmax(np.stack([pred[:, 0]-up-down, up, down]), axis=0)
    correct = direction == np.where(actual > recent, 1, np.where(actual < recent, 2, 0))
    protect, grow, reconnect = actions(pred, recent, previous)
    values = np.array([1, len(actual), on.sum(), probability.sum(),
                       np.square(probability-on).sum(), ((recent > 0) != on).sum(),
                       correct.sum(), (recent == actual).sum(), actual.sum(), estimate.sum(),
                       np.abs(estimate-actual).sum(), np.abs(recent-actual).sum(),
                       (actual != recent).sum(), (correct & (actual != recent)).sum(),
                       protect.sum(), (protect & (actual < recent)).sum(),
                       grow.sum(), (grow & (actual > recent)).sum(),
                       reconnect.sum(), (reconnect & on).sum()])
    for key in (str(year), f"{year}-{month:02d}"):
        scores[key] += values


def summary(period, measures):
    windows, n, active, expected, loss, repeat, hits, unchanged, actual, estimate, error, naive, changed, correct = measures[:14]
    return dict(period=period, windows=int(windows), cases=int(n), active=int(active),
                signals={label: [int(measures[k+1]), int(measures[k])]
                         for label,k in (("Protect",14), ("Grow",16), ("Reconnect",18))},
                expected=round(expected), brier=round(loss/n, 4), repeat=round(repeat/n, 4),
                hits=round(100*hits/n, 1), flat=round(100*unchanged/n, 1),
                changed=int(changed), correct=int(correct),
                direction=round(100*correct/changed, 1) if changed else None,
                actual=round(actual), estimate=round(estimate),
                wape=round(100*error/actual, 1) if actual else None,
                naive=round(100*naive/actual, 1) if actual else None)


def target_dates(start, cutoff, width):
    """Restart each January so no evaluation block includes two years."""
    for year in range(start.year, cutoff.year+1):
        first = date(year, 1, 1)
        stop = min(cutoff + DAY, date(year+1, 1, 1))
        while first + width*DAY <= stop:
            if first >= start + 90*DAY:
                yield first
            first += width*DAY


def outlook(rows, cutoff, width, *, capture=None):
    """Rows contain (report date, label, FCT) plus a date marker for coverage."""
    days = set()
    names = {}
    entries = []
    for day, label, value in rows:
        if day > cutoff:
            continue
        days.add(day)
        if label and label.casefold() != "unassigned" and value and value > 0:
            key = label.casefold()
            index = names.setdefault(key, (len(names), label))[0]
            entries.append((day, index, float(value)))
    if not entries:
        return dict(message="No matching India TV activity. Check the selected channels, dates and filters.")
    start = min(days)
    length = (cutoff - start).days+1
    if length < 90 or any(cutoff-i*DAY not in days for i in range(2*width)):
        return dict(message="Choose a cutoff with 90 days of history and two complete recent periods. Missing reporting days cannot be counted as zero.")
    # The default data has well under 2 million name-days. Bound the dense working set.
    if length * len(names) > 12_000_000:
        return dict(message="Narrow the filters to reduce the number of names in the forecast.")
    data = np.zeros((length, len(names)))
    for day, index, value in entries:
        data[(day-start).days, index] += value
    labels = [label for _, label in names.values()]
    covered = np.array([start+i*DAY in days for i in range(length)])
    stats = [np.zeros((size, 9)) for size in LEVELS]
    scores = defaultdict(lambda: np.zeros(20))
    traces = defaultdict(lambda: deque(maxlen=6))
    skipped = 0
    targets = list(target_dates(start, cutoff, width))
    targets.append(cutoff+DAY)
    for target in targets:
        i = (target-start).days
        live = i == length
        if not live and (not covered[i-2*width:i+width].all() or covered[i-90:i].sum() < 80):
            skipped += 1
            continue
        history = data[i-90:i]
        ids, keys, recent, previous, frequency, age = profiles(history, width)
        counts, depth = predict(stats, keys)
        valid = counts[:, 0] >= MIN_CASES
        # Compare four simple volume forecasts on completed periods in this group.
        # Choose the lowest cumulative absolute error before seeing the next block.
        typical = history[:, ids].sum(axis=0)/frequency
        expected_days = counts[:, 4]/np.maximum(counts[:, 0], 1)
        latest = history[89-age, ids]
        candidates = np.rint(np.column_stack((recent, latest*expected_days, typical*expected_days, latest*width)))
        method = np.argmin(counts[:, 5:], axis=1)
        estimate = candidates[np.arange(len(ids)), method]
        if capture is not None and len(ids):
            # Features are fixed before the next block is read, including in replay.
            capture.observe(target, history[:, ids], covered[i-90:i], recent, previous,
                            counts, valid, estimate, ids)
        if live:
            break
        # The test block is revealed only after forecasts have been calculated.
        block = data[i:i+width, ids]
        actual = block.sum(axis=0)
        if capture is not None and len(ids):
            capture.reveal(actual)
        if target.year > start.year and valid.any():
            score(target.year, target.month, counts[valid], actual[valid], recent[valid],
                  previous[valid], estimate[valid], scores)
            for j in np.flatnonzero(valid):
                traces[ids[j]].append([target.isoformat(), round(100*counts[j, 1]/counts[j, 0]),
                                       int(estimate[j]), round(actual[j])])
        outcomes = np.column_stack([np.ones(len(ids)), actual > 0, actual > recent,
                                    actual < recent, (block > 0).sum(axis=0),
                                    np.abs(candidates-actual[:, None])])
        for level, key in zip(stats, keys):
            np.add.at(level, key, outcomes)
    if covered[-90:].sum() < 80:
        return dict(message="Too many missing reporting days. Choose a cutoff with at least 80 of the past 90 days recorded.")
    if not len(ids):
        return dict(message="No matching activity in the last 90 days. Try broader filters.")
    result = []
    labels_by_action = np.select(actions(counts, recent, previous),
                                 ["Protect", "Grow", "Reconnect"], default="Monitor")
    for j, index in enumerate(ids):
        n, on, up, down = counts[j, :4]
        def chance(number):
            return round(100*number/n, 1) if valid[j] else None
        series = history[:, index]
        weekly = [round(series[a:a+7].sum()) if covered[i-90+a:i-90+a+7].all() else None
                  for a in range(6, 90, 7)]
        last = cutoff - DAY*int(age[j])
        base = length - 364
        prior = (round(data[base:base+width, index].sum())
                 if base >= 0 and covered[base:base+width].all() else None)
        # Expose timing evidence independently of the activity probabilities.
        weeks = series[6:].reshape(12, 7)
        weekdays = weeks[covered[-84:].reshape(12, 7).all(axis=1)]
        timing = np.rint(weekdays.mean(axis=0)).astype(int).tolist() if len(weekdays) else []
        result.append(dict(name=labels[index], current=round(recent[j]), previous=round(previous[j]),
                           action=str(labels_by_action[j]) if valid[j] else "Limited history",
                           days=int(frequency[j]), last=last.isoformat(), weekly=weekly,
                           prior=prior, daily=timing, method=int(method[j]),
                           cases=int(n), level=int(depth[j]), active=chance(on), up=chance(up),
                           down=chance(down), same=chance(n-up-down),
                           estimate=int(estimate[j]) if valid[j] else None,
                           tests=list(traces[index])))
    return dict(rows=result, width=width, cutoff=cutoff.isoformat(), trainYear=start.year,
                start=(cutoff+DAY).isoformat(), end=(cutoff+width*DAY).isoformat(),
                skipped=skipped, coverage=int(covered[-90:].sum()),
                scores=[summary(k, scores[k]) for k in sorted(scores)])
