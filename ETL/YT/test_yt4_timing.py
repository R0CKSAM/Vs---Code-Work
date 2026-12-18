import unittest
from unittest.mock import patch

import YT4


class PollTimingTests(unittest.TestCase):
    def test_early_wake_rechecks_wall_clock(self):
        with patch.object(YT4.time, "time", side_effect=[55, 59, 60]), patch.object(
            YT4.time, "sleep"
        ) as sleep:
            YT4.sleep_until_next_boundary(60, 0)
            self.assertEqual([call.args[0] for call in sleep.call_args_list], [5, 1])

    def test_slow_cycle_starts_current_slot_immediately(self):
        for now in (60, 65, 125):
            with patch.object(YT4.time, "time", return_value=now), patch.object(
                YT4.time, "sleep"
            ) as sleep:
                YT4.sleep_until_next_boundary(60, 0)
                sleep.assert_not_called()

    def test_clock_rollback_realigns(self):
        with patch.object(YT4.time, "time", side_effect=[55, 55, 55, 60]), patch.object(
            YT4.time, "sleep"
        ) as sleep:
            YT4.sleep_until_next_boundary(60, 60)
            sleep.assert_called_once_with(5)
