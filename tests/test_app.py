"""Unit tests for URL parsing and sentence chunking.

Run with:  python -m unittest discover -s tests
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import app  # noqa: E402


class TestExtractYoutubeId(unittest.TestCase):
    def test_watch_url(self):
        self.assertEqual(
            app.extract_youtube_id("https://www.youtube.com/watch?v=abcdefghijk&t=3"),
            "abcdefghijk")

    def test_shorts_and_live(self):
        self.assertEqual(
            app.extract_youtube_id("https://www.youtube.com/shorts/abcdefghijk"),
            "abcdefghijk")
        self.assertEqual(
            app.extract_youtube_id("https://www.youtube.com/live/abcdefghijk"),
            "abcdefghijk")

    def test_youtu_be_and_share_text(self):
        self.assertEqual(
            app.extract_youtube_id("看看这个 https://youtu.be/abcdefghijk?t=3 好"),
            "abcdefghijk")

    def test_bare_id_and_garbage(self):
        self.assertEqual(app.extract_youtube_id("abcdefghijk"), "abcdefghijk")
        self.assertIsNone(app.extract_youtube_id("https://example.com/watch?v=abcdefghijk"))
        self.assertIsNone(app.extract_youtube_id(""))


class TestExtractBilibiliId(unittest.TestCase):
    def test_url_and_share_text(self):
        self.assertEqual(
            app.extract_bilibili_id("https://www.bilibili.com/video/BV1xx411c7mD"),
            "BV1xx411c7mD")
        self.assertEqual(
            app.extract_bilibili_id("【标题】 BV1xx411c7mD 点击观看"),
            "BV1xx411c7mD")

    def test_garbage(self):
        self.assertIsNone(app.extract_bilibili_id("https://example.com/"))


class TestChunking(unittest.TestCase):
    LONG = ("When we look at the way people actually learn a language, "
            "we find that listening and repeating in small pieces, "
            "day after day, matters far more than memorizing long lists of words.")

    def test_short_sentence_untouched(self):
        self.assertEqual(app.split_long_sentence("Short sentence here."),
                         ["Short sentence here."])

    def test_long_sentence_chunked_by_clause(self):
        chunks = app.split_long_sentence(self.LONG)
        self.assertGreaterEqual(len(chunks), 2)
        for chunk in chunks:
            self.assertLessEqual(len(chunk.split()), 18)
        # No words lost or duplicated.
        self.assertEqual(" ".join(chunks).split(), self.LONG.split())

    def test_payload_chunking_preserves_timing_and_translation(self):
        payload = {"transcript": [
            {"start": 10, "duration": 12, "english": self.LONG, "chinese": "中文"},
            {"start": 30, "duration": 3, "english": "Short one.", "chinese": "短句"},
        ]}
        out = app.chunk_transcript_payload(payload)["transcript"]
        self.assertEqual(out[-1]["english"], "Short one.")
        chunked = out[:-1]
        self.assertTrue(all(e["chinese"] == "中文" for e in chunked))
        self.assertAlmostEqual(sum(e["duration"] for e in chunked), 12, delta=0.6)
        starts = [e["start"] for e in chunked]
        self.assertEqual(starts, sorted(starts))


class TestMergeSegmentsTiming(unittest.TestCase):
    def test_laughter_pause_does_not_truncate_chunk(self):
        # Regression: proportional timing ended this chunk after
        # "There have been" because laughter + pause ate its share.
        raw = [
            {"text": "(Laughter)", "start": 37.27, "duration": 3.91},
            {"text": "There have been three themes running through the conference,",
             "start": 43.1, "duration": 3.57},
            {"text": "which are relevant to what I want to talk about.",
             "start": 46.69, "duration": 2.29},
        ]
        out = app.merge_segments(raw)
        self.assertEqual(len(out), 2)
        # Starts at the speech (not the laughter), ends at "conference,".
        self.assertAlmostEqual(out[0]["start"], 43.1, delta=0.05)
        self.assertAlmostEqual(out[0]["start"] + out[0]["duration"], 46.67, delta=0.05)
        self.assertAlmostEqual(out[1]["start"], 46.69, delta=0.05)

    def test_two_sentences_one_segment(self):
        raw = [{"text": "Good morning. How are you?", "start": 27.1, "duration": 2.57}]
        out = app.merge_segments(raw)
        self.assertEqual([o["text"] for o in out], ["Good morning.", "How are you?"])
        self.assertLess(out[0]["start"] + out[0]["duration"], out[1]["start"] + 0.01)


class TestLibraryStats(unittest.TestCase):
    def test_cached_featured_videos_have_stats(self):
        items = app.build_library_items()
        cached = [i for i in items if i["cached"]]
        self.assertTrue(cached)
        for item in cached:
            self.assertGreater(item["sentences"], 0)
            self.assertGreater(item["duration_sec"], 0)
            self.assertGreater(item["wpm"], 0)


if __name__ == "__main__":
    unittest.main()
