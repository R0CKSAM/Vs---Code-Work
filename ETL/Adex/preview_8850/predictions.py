"""India TV FCT projections. Inputs are reported days, including genuine zeroes."""
from datetime import timedelta
from statistics import fmean

DAY = timedelta(days=1)


def months(start, offset):
    year, month = divmod(start.year * 12 + start.month - 1 + offset, 12)
    return start.replace(year=year, month=month + 1, day=1)


def boundaries(origin, mode):
    """Exclusive right edges. Skip the unfinished week, month or year."""
    if mode == "daily":
        return [origin + DAY * i for i in range(1, 9)]
    if mode == "weekly":
        monday = origin + DAY * (7 - origin.weekday())
        return [monday + DAY * (7 * i) for i in range(5)]
    if mode == "monthly":
        return [months(origin, i) for i in range(1, 8)]
    return [months(origin.replace(month=1), i) for i in range(12, 25)]


def model(series, origin):
    """Blend weekday levels, progressively reducing the effect of short-lived changes."""
    levels = {}
    for offset in range(7):
        day = origin - offset * DAY
        values = [series.get(day - i * 7 * DAY) for i in range(16)]
        if sum(v is not None for v in values[:8]) < 6:
            return None
        baseline = fmean(v for v in values if v is not None)
        middle = fmean(v for v in values[:4] if v is not None)
        latest = fmean(values[:2]) if None not in values[:2] else middle
        levels[day.weekday()] = latest, middle, baseline

    def estimate(first, end):
        total = 0
        day = first
        while day < end:
            latest, middle, baseline = levels[day.weekday()]
            lead = (day - origin).days
            # Both corrections decay, so the three weights stay positive and sum to one.
            total += (baseline + (middle - baseline) * 2 ** (-lead / 42)
                      + (latest - middle) * 2 ** (-lead / 10.5))
            day += DAY
        return round(total)

    return estimate


def observed(series, first, end):
    values = [series.get(first + DAY * i) for i in range((end - first).days)]
    return None if None in values else round(sum(values))


def backtest(series, cutoff, mode, edges):
    """Repeat the full forecast at earlier cutoffs. Reject incomplete actuals."""
    absolute = volume = samples = 0
    lead = edges[0] - cutoff
    for i in range(1, 9):
        if mode in ("daily", "weekly"):
            start = edges[0] - DAY * (i * (7 if mode == "daily" else 28))
        else:
            start = months(edges[0], -i * (6 if mode == "monthly" else 12))
        prior = start - lead
        past = boundaries(start - DAY, mode)
        if past[-1] - DAY > cutoff:
            continue
        actual = observed(series, past[0], past[-1])
        if actual is None:
            continue
        predict = model(series, prior)
        if predict is None:
            continue
        estimate = sum(predict(a, b) for a, b in zip(past, past[1:]))
        absolute += abs(actual - estimate)
        volume += actual
        samples += 1
    return dict(samples=samples, error=round(100 * absolute / volume, 1) if volume and samples >= 3 else None)


def forecast(series, cutoff, today=None):
    series = {day: float(value) for day, value in series.items() if day <= cutoff}
    if not series or not any(series.values()):
        return dict(message="No India TV FCT matches this selection. Check channel access and shared filters.")
    recent = [value for day, value in series.items() if day > cutoff - 56 * DAY]
    predict = model(series, cutoff)
    if not predict or max(series) < cutoff - 6 * DAY:
        return dict(message="More recent India TV history is needed. Choose a later end date with at least six readings for each weekday in the last eight weeks.")
    if sum(v > 0 for v in recent) < 14:
        return dict(message="Too few active days for a reliable pattern. Broaden the filters to include at least 14 active days in the last eight weeks.")
    # At the live edge, skip unpublished dates that have already passed.
    # An explicitly earlier cutoff replays the forecast from that day.
    origin = max(today - DAY, cutoff) if today else cutoff
    if origin - cutoff > 56 * DAY:
        return dict(message="The latest data is over eight weeks old. Update the workbook or choose an earlier end date to replay a historical forecast.")
    views = {}
    for mode in ("daily", "weekly", "monthly", "yearly"):
        edges = boundaries(origin, mode)
        rows = []
        for start, end in zip(edges, edges[1:]):
            # Match weekdays for short periods and whole calendar months for long ones.
            a, b = ((start - 364 * DAY, end - 364 * DAY) if mode in ("daily", "weekly")
                    else (months(start, -12), months(end, -12)))
            rows.append(dict(start=start.isoformat(), end=(end - DAY).isoformat(),
                             priorStart=a.isoformat(), priorEnd=(b - DAY).isoformat(),
                             estimate=predict(start, end), actual=observed(series, a, b)))
        views[mode] = dict(rows=rows, **backtest(series, cutoff, mode, edges))
    averages = []
    for weeks in (2, 4, 16):
        sample = [v for d, v in series.items() if d > cutoff - DAY * (7 * weeks)]
        averages.append(dict(weeks=weeks, days=len(sample), average=round(fmean(sample))))
    return dict(views=views, cutoff=cutoff.isoformat(), replay=today is None,
                lag=(origin - cutoff).days, recent=len(recent), averages=averages)
