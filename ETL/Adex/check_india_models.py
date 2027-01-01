"""Run in the optional forecast environment with -m unittest check_india_models."""
from datetime import date, timedelta
from unittest import TestCase

import numpy as np

from preview_8850.train_india import METHODS, Samples, choose, probabilities, build
from preview_8850.sales_predictions import outlook


class IndiaModelChecks(TestCase):
    def test_independent_year_guard(self):
        def trial(base, c, l):
            return {m:dict(changed=500,direction=68.,loss=e,activityLoss=.04)
                    for m,e in zip(METHODS,(base,c,l))}
        tests = [trial(.09,.08,.085),trial(.08,.07,.05)]
        self.assertEqual(choose(tests), "CatBoost")
        tests[1]["CatBoost"]["activityLoss"] = .06
        self.assertEqual(choose(tests), "Historical")
        self.assertEqual(choose(tests[:1]), "Historical")

    def test_off_state_is_not_a_decline_for_inactive_names(self):
        raw = np.array([[.4,.3,.2,.1]]*2)
        result = probabilities(raw, np.array([0,45]))
        np.testing.assert_allclose(result, [[1,.6,.6,0],[1,.6,.3,.6]])

    def test_walk_forward_inputs_precede_target(self):
        first = date(2024,1,1)
        rows = [(first+timedelta(days=i),"Test agency",100) for i in range(510)]
        before, after = Samples(), Samples()
        cutoff = rows[-1][0]
        outlook(rows,cutoff,7,capture=before)
        item = before.years[2025][0]
        outlook(rows+[(item["target"],"Test agency",300)],cutoff,7,capture=after)
        newer = after.years[2025][0]
        np.testing.assert_array_equal(item["x"],newer["x"])
        self.assertNotEqual(item["y"][0],newer["y"][0])

    def test_three_year_comparison(self):
        first = date(2024,1,1)
        rng = np.random.default_rng(22)
        rows = [(first+timedelta(days=i),name,int(rng.integers(5))*30)
                for i in range(1060) for name in "ABCDEF"]
        result = build(rows,rows[-1][0],7)
        self.assertEqual([m["year"] for m in result["model"]["tests"]],["2025"]*3+["2026"]*3)
        for row in result["rows"]:
            self.assertLess(abs(row["up"]+row["down"]+row["same"]-100),.2)
