"""Offline India TV model contest. Run from Adex with python -m preview_8850.train_india."""
import argparse
from collections import defaultdict, deque
from pathlib import Path
from time import monotonic

import duckdb
import numpy as np
from catboost import CatBoostClassifier
import lightgbm as lgb

from . import forecast_store as store
from .sales_predictions import DIMENSIONS, HORIZONS, actions, outlook, score, summary

METHODS = ("Historical", "CatBoost", "LightGBM")


def features(target, history, covered, recent, previous):
    """All columns known at target start. Observed zeros and missed dates differ."""
    n = len(recent)
    running = history > 0
    age = np.argmax(running[::-1], axis=0)
    last = history[-1-age, np.arange(n)]
    columns = [recent, previous, age, last, recent-previous,
               (recent-previous)/(recent+previous+1),
               np.full(n, target.weekday()), np.full(n, target.month),
               np.full(n, target.day), np.full(n, target.day <= 7)]
    for days in (1, 3, 7, 14, 30, 60, 90):
        values = history[-days:][covered[-days:]]
        if not len(values):
            columns.extend([np.full(n, -1.)] * 6)
            continue
        observed = (values > 0).sum(axis=0)
        total = values.sum(axis=0)
        columns.extend([total, observed, total/np.maximum(observed, 1),
                        values.max(axis=0), values.std(axis=0), np.full(n, len(values))])
    for shift in (0, 7, 14, 21):
        week = history[-7-shift:len(history)-shift]
        flags = covered[-7-shift:len(history)-shift]
        columns.append(week.sum(axis=0) if flags.all() else np.full(n, -1.))
    same_day = history[-84::7][covered[-84::7]]
    columns.extend([same_day.mean(axis=0), (same_day > 0).mean(axis=0)])
    return np.column_stack(columns).astype(np.float32)


class Samples:
    def __init__(self):
        self.years = defaultdict(list)
        self.pending = None

    def observe(self, target, history, covered, recent, previous, counts, valid, estimate, ids):
        self.pending = dict(target=target, x=features(target, history, covered, recent, previous),
                            recent=recent, previous=previous, baseline=counts[:, :4].copy(),
                            valid=valid, estimate=estimate, ids=ids)

    def reveal(self, actual):
        item = self.pending
        item["actual"] = actual
        # 0 off, 1 grew, 2 declined while active, 3 unchanged while active.
        item["y"] = np.select([actual == 0, actual > item["recent"], actual < item["recent"]],
                              [0, 1, 2], default=3)
        self.years[item["target"].year].append(item)
        self.pending = None


def fit(method, blocks, x):
    inputs = np.concatenate([b["x"] for b in blocks])
    labels = np.concatenate([b["y"] for b in blocks])
    if method == "CatBoost":
        model = CatBoostClassifier(iterations=64, learning_rate=.11, depth=5, thread_count=3,
                                   random_seed=27, verbose=False, allow_writing_files=False,
                                   loss_function="MultiClass", classes_count=4)
        model.fit(inputs, labels)
        return model.predict_proba(x, thread_count=3)
    model = lgb.train(dict(objective="multiclass", num_class=4, num_leaves=15, min_data_in_leaf=25,
                           verbosity=-1, num_threads=3, learning_rate=.09, seed=27,
                           deterministic=True, force_col_wise=True),
                      lgb.Dataset(inputs, label=labels), num_boost_round=64)
    return model.predict(x, num_threads=3)


def probabilities(raw, recent):
    # When the last window was zero, returning is growth and staying off is flat.
    on = 1-raw[:, 0]
    up = np.where(recent > 0, raw[:, 1], on)
    down = np.where(recent > 0, raw[:, 0]+raw[:, 2], 0.)
    return np.column_stack((np.ones(len(on)), on, up, down))


def evaluate(method, training, tests):
    """Freeze the model for the test year. Each window gets fresh past-only inputs."""
    probs = None
    if method != METHODS[0]:
        inputs = np.concatenate([b["x"] for b in tests])
        probs = fit(method, training, inputs)
    scores = defaultdict(lambda: np.zeros(20))
    traces = defaultdict(lambda: deque(maxlen=6))
    offset = 0
    loss = 0.
    for b in tests:
        end = offset + len(b["recent"])
        p = b["baseline"] if probs is None else probabilities(probs[offset:end], b["recent"])
        offset = end
        day = b["target"]
        ok = b["valid"]
        if not ok.any():
            continue
        actual, recent = b["actual"][ok], b["recent"][ok]
        score(day.year, day.month, p[ok], actual, recent, b["previous"][ok], b["estimate"][ok], scores)
        active, up, down = p[ok, 1:].T / p[ok, 0]
        loss += np.sum((active-(actual>0))**2 + (up-(actual>recent))**2 + (down-(actual<recent))**2)
        for j in np.flatnonzero(ok):
            traces[b["ids"][j]].append([day.isoformat(), round(100*p[j, 1]/p[j, 0]),
                                         int(b["estimate"][j]), round(b["actual"][j])])
    results = [summary(k, scores[k]) for k in sorted(scores)]
    if not results:
        return None
    year = results[0]
    metrics = dict(method=method, year=year["period"], cases=year["cases"], changed=year["changed"],
                   direction=year["direction"], activityLoss=year["brier"],
                   loss=round(float(loss)/(3*year["cases"]), 5))
    return metrics, results, traces


def choose(trials):
    """Choose on year two, then require independent improvement in year three."""
    if len(trials) < 2:
        return METHODS[0]
    validation, verification = trials[:2]
    winner = min(validation, key=lambda m: validation[m]["loss"])
    for test in (validation, verification):
        challenger, base = test[winner], test[METHODS[0]]
        if (base["changed"] < 100 or challenger["loss"] >= base["loss"]
                or challenger["activityLoss"] > base["activityLoss"]
                or challenger["direction"] < base["direction"]):
            return METHODS[0]
    return winner


def build(rows, cutoff, width):
    samples = Samples()
    report = outlook(rows, cutoff, width, capture=samples)
    if "rows" not in report or samples.pending is None:
        return report
    training, trials = [], []
    summaries = defaultdict(list)
    histories = {method: defaultdict(lambda: deque(maxlen=6)) for method in METHODS}
    for year, tests in sorted(samples.years.items()):
        if training and sum(len(b["y"]) for b in training) >= 100 and any(b["valid"].any() for b in tests):
            if len(np.unique(np.concatenate([b["y"] for b in training]))) < 2:
                return report
            result = {}
            for method in METHODS:
                metrics, scores, trace = evaluate(method, training, tests)
                result[method] = metrics
                summaries[method].extend(scores)
                for key, values in trace.items():
                    histories[method][key].extend(values)
            trials.append(result)
        training.extend(tests)
    if len(trials)<2 or summaries[METHODS[0]] != report["scores"]:
        return report
    winner = choose(trials)
    report["model"] = dict(method=winner, tests=[m for t in trials for m in t.values()],
                           trainingCases=sum(len(b["y"]) for b in training))
    if winner == METHODS[0]:
        return report
    live = samples.pending
    pred = probabilities(fit(winner, training, live["x"]), live["recent"])
    labels = np.select(actions(pred, live["recent"], live["previous"]),
                       ["Protect", "Grow", "Reconnect"], default="Monitor")
    report["scores"] = summaries[winner]
    for j, row in enumerate(report["rows"]):
        row["tests"] = list(histories[winner][live["ids"][j]])
        if live["valid"][j]:
            _, active, up, down = pred[j]
            row.update(active=round(100*float(active),1), up=round(100*float(up),1),
                       down=round(100*float(down),1), same=round(100*max(0.,float(1-up-down)),1),
                       action=str(labels[j]))
    return report


def train(snapshot, force=False):
    version = snapshot.stat().st_mtime_ns
    with duckdb.connect(config={"threads":2}) as db:
        cutoff = db.execute("SELECT max(air_date::DATE) FROM read_parquet(?) WHERE trim(channel)='India TV'",
                            [str(snapshot)]).fetchone()[0]
    if not cutoff:
        return
    for field in DIMENSIONS:
        with duckdb.connect(config={"threads":2}) as db:
            rows = store.daily_rows(db, "read_parquet", field, "inhouse = ?", ["#N/A"], snapshot, cutoff)
        identity = store.history_id(rows)
        for width in (7, 1, 30):
            if version != snapshot.stat().st_mtime_ns:
                return
            path = store.location(snapshot, field, width, cutoff, identity)
            if path.is_file() and not force:
                continue
            start = monotonic()
            result = build(rows, cutoff, width)
            if "rows" in result:
                result["settled"] = store.settled(snapshot, field, width, cutoff, rows)
                store.save(path, result)
            print(field, width, result.get("model",{}).get("method","baseline only"),
                  round(monotonic()-start,2), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", type=Path, default=Path("instance/preview/adex.parquet"))
    parser.add_argument("--force", action="store_true")
    opts = parser.parse_args()
    train(opts.snapshot, opts.force)
