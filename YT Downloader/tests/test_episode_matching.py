import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from find_language_episodes import title_matches,full_episode

class EpisodeChecks(unittest.TestCase):
    def test_guest_is_not_a_similar_but_different_person(self):
        self.assertFalse(title_matches('Anil Kapoor in Aap Ki Adalat',['anil agarwal','anil agarawal']))
        self.assertFalse(title_matches('Yashwant Sinha in Aap Ki Adalat',['yash']))
        self.assertTrue(title_matches('Yash in Aap Ki Adalat | India TV',['yash']))

    def test_archive_live_is_allowed_but_ongoing_and_long_loops_are_not(self):
        self.assertTrue(full_episode({'duration':3800,'title':'Bobby Deol in Aap Ki Adalat','live_status':'was_live'}))
        self.assertFalse(full_episode({'duration':3800,'title':'Bobby Deol in Aap Ki Adalat','live_status':'is_live'}))
        self.assertFalse(full_episode({'duration':36000,'title':'Bobby Deol in Aap Ki Adalat LIVE','live_status':'was_live'}))

    def test_clips_and_parts_do_not_become_full_episodes(self):
        for title,seconds in [('Bobby Deol | Short clip',120),('Bobby Deol | Part 1',2400),('Bobby Deol Highlights',2500),('Bobby Deol Promo',2100)]:
            with self.subTest(title=title):self.assertFalse(full_episode({'title':title,'duration':seconds}))

if __name__=='__main__':unittest.main()
