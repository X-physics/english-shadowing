"""Run with 'python -m unittest discover -s tests' after installing requirements,
playwright and 'python -m playwright install chromium'. No external video or mic needed.
"""
import os
import threading
import unittest

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server

from app import app


class Practice(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = make_server('127.0.0.1', 0, app)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=os.getenv('TEST_CHROMIUM'))

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        self.page = p = self.browser.new_page(viewport={'width': 390, 'height': 844})
        self.errors = []
        p.on('pageerror', lambda e: self.errors.append(str(e)))
        p.route('https://**/*', lambda route: route.abort())
        p.add_init_script("""
          window.starts = 0;
          window.SpeechRecognition = class {
            start() { starts++; this.onstart(); }
            stop() {
              const row = [{transcript: document.querySelector('#modalEnglish').textContent}];
              row.isFinal = true;
              this.onresult({results:[row], resultIndex:0});
              this.onend();
            }
            abort() {}
          };
        """)
        p.goto(f'http://127.0.0.1:{self.server.server_port}')
        p.set_default_timeout(6000)

    def tearDown(self):
        self.page.close()
        self.assertEqual(self.errors, [])

    def open_video(self, idx=0):
        p = self.page
        p.locator('#featuredGrid .feat-card').nth(idx).click()
        p.locator('.sentence-card').first.wait_for()

    def test_cached_library(self):
        client = app.test_client()
        videos = client.get('/api/library').json['items']
        self.assertTrue(videos)
        for item in videos:
            if item['cached']:
                result = client.get('/api/transcript', query_string={'url': item['url']})
                self.assertTrue(result.json['transcript'])
                self.assertEqual(len(result.json['transcript']), item['sentence_count'])
                self.assertEqual(result.json['video_id'], item['video_id'])

    def test_subtitles_and_stars(self):
        p = self.page
        self.open_video()
        expect(p.locator('#retryPlayer')).to_be_visible()
        p.locator('#translationBtn').click()
        expect(p.locator('.zh-text').first).to_be_hidden()
        p.locator('#backBtn').click()
        self.open_video(1)
        p.locator('.star-btn').first.click()
        expect(p.locator('.star-btn').first).to_have_text('★')
        p.locator('.btn-card-shadow').first.click()
        expect(p.locator('#modalChinese')).to_be_hidden()
        p.locator('#closeModal').click()
        p.reload()
        self.open_video(1)
        expect(p.locator('.star-btn').first).to_have_text('★')
        expect(p.locator('.zh-text').first).to_be_hidden()
        p.locator('#translationBtn').click()
        expect(p.locator('.zh-text').first).to_be_visible()
        for width in (320, 390, 1280):
            p.set_viewport_size({'width': width, 'height': 844})
            self.assertTrue(p.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_cancel_before_mic_start(self):
        p = self.page
        self.open_video()
        p.locator('.btn-card-shadow').first.click()
        p.locator('#recordBtn').click()
        p.locator('#nextSentenceNavBtn').click()
        expect(p.locator('#recordBtn')).to_be_enabled()
        p.locator('#recordBtn').click()
        p.locator('#closeModal').click()
        p.wait_for_timeout(3500)
        self.assertEqual(p.evaluate('starts'), 0)

    def test_recording_and_navigation(self):
        p = self.page
        self.open_video()
        p.locator('.btn-card-shadow').first.click()
        p.locator('#recordBtn').click()
        p.wait_for_function('starts === 1')
        p.locator('#recordBtn').click()
        expect(p.locator('#scoreText')).to_contain_text('100')
        p.locator('#cancelAdvance').click()
        p.locator('#nextSentenceNavBtn').click()
        p.locator('#recordBtn').click()
        p.wait_for_function('starts === 2')
        p.go_back()
        expect(p.locator('#homePage')).to_be_visible()
        self.assertTrue(p.evaluate('!recordingActive && !recognition && !shadowTarget'))
        self.assertEqual(p.locator('.score-badge').count(), 1)

    def test_retry_speed_and_cancel_loop(self):
        p = self.page
        self.open_video()
        p.evaluate("""() => {
          window.pauses = window.plays = 0;
          window.YT = {Player:class {
            constructor(id, opts) { this.events=opts.events; window.mock=this; }
            getCurrentTime(){ return this.time; }
            seekTo(t) { this.time=t; }
            playVideo(){ plays++; }
            pauseVideo(){ pauses++; }
            destroy(){ document.querySelector('#player').remove(); }
          }};
        }""")
        p.locator('#retryPlayer').click()
        p.wait_for_function('window.mock')
        p.locator('.btn-card-shadow').first.click()
        p.locator('[data-loops="3"]').click()
        p.locator('#listenAgainBtn').click()
        p.wait_for_timeout(150)
        self.assertEqual(p.evaluate('pauses'), 0)
        p.evaluate('mock.time += shadowTarget.duration + 0.01')
        p.wait_for_function('pauses === 1')
        p.locator('#closeModal').click()
        p.wait_for_timeout(800)
        self.assertEqual(p.evaluate('plays'), 2)
        p.evaluate('mock.events.onError({target:mock})')
        expect(p.locator('#retryPlayer')).to_be_visible()
        expect(p.locator('.sentence-card').first).to_be_visible()

    def test_resume_and_clear_history(self):
        p = self.page
        self.open_video()
        card = p.locator('.sentence-card').nth(12)
        line = card.locator('.en-text').inner_text()
        card.locator('.btn-card-shadow').click()
        p.go_back()
        p.reload()
        expect(p.locator('#resumeLine')).to_have_text(line)
        expect(p.locator('#resumeMeta')).to_contain_text('第 13 /')
        p.locator('#resumeBtn').click()
        expect(card).to_have_class('sentence-card active')
        expect(card).to_be_in_viewport()
        self.assertEqual(p.evaluate('starts'), 0)
        p.go_back()
        p.go_forward()
        expect(card).to_have_class('sentence-card active')
        p.go_back()
        p.locator('#clearRecentBtn').click()
        p.reload()
        expect(p.locator('#resumeBtn')).to_be_hidden()
        expect(p.locator('#recentSection')).to_be_hidden()

    def test_blocked_storage(self):
        p = self.page
        p.evaluate("""Object.defineProperty(window, 'localStorage', {
            get() { throw new Error('disabled'); }
        })""")
        self.open_video()
        p.locator('.star-btn').first.click()
        p.locator('#favBtn').click()
        p.go_back()
        expect(p.locator('#favHomeGrid .feat-card')).to_have_count(1)
        p.locator('#resumeBtn').click()
        expect(p.locator('.star-btn').first).to_have_text('★')

    def test_review_only_matching_lines(self):
        p = self.page
        self.open_video()
        cards = p.locator('.sentence-card')
        for i in (1, 7):
            cards.nth(i).locator('.star-btn').click()
        p.locator('[data-filter="starred"]').click()
        expect(p.locator('.sentence-card:visible')).to_have_count(2)
        p.locator('#searchInput').fill('没有这样的句子xyz')
        expect(p.locator('#emptyFilter')).to_be_visible()
        p.locator('#searchClear').click()
        p.locator('#searchInput').fill(cards.nth(7).locator('.zh-text').inner_text())
        expect(p.locator('#matchCount')).to_have_text('1 句')
        p.locator('#searchClear').click()
        cards.nth(1).locator('.btn-card-shadow').click()
        expect(p.locator('#sentencePos')).to_have_text('1 / 2')
        p.locator('#nextSentenceNavBtn').click()
        line = cards.nth(7).locator('.en-text').inner_text()
        expect(p.locator('#modalEnglish')).to_have_text(line)
        expect(p.locator('#nextSentenceNavBtn')).to_be_disabled()
        p.keyboard.press('ArrowLeft')
        expect(p.locator('#sentencePos')).to_have_text('1 / 2')
        p.evaluate("showResult(shadowTarget.english)")
        expect(p.locator('#sentencePos')).to_have_text('2 / 2')
        expect(p.locator('#modalEnglish')).to_have_text(line)
        p.evaluate("showResult(shadowTarget.english)")
        expect(p.locator('#autoAdvanceBar')).to_be_hidden()
        p.locator('#nextBtn').click()
        expect(p.locator('#shadowModal')).to_be_hidden()
        p.locator('[data-filter="unpracticed"]').click()
        expect(cards.nth(1)).to_be_hidden()
        expect(cards.nth(7)).to_be_hidden()
        p.locator('[data-filter="low"]').click()
        expect(p.locator('#emptyFilter')).to_be_visible()
        p.locator('#resetFilters').click()
        expect(cards.first).to_be_visible()

    def test_long_sentence_on_small_phone(self):
        p = self.page
        self.open_video()
        p.set_viewport_size({'width': 320, 'height': 568})
        p.locator('.btn-card-shadow').first.click()
        p.evaluate("""document.querySelector('#modalEnglish').textContent = 'long line '.repeat(80)""")
        p.locator('#recordBtn').click()
        expect(p.locator('#closeModal')).to_be_in_viewport()
        p.set_viewport_size({'width': 900, 'height': 430})
        p.locator('#closeModal').click()
        expect(p.locator('#shadowModal')).to_be_hidden()

    def test_synthetic_voice_requires_tap_and_cancels_stale_repeats(self):
        p = self.page
        p.evaluate("""() => {
          window.spoken = [];
          window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
          Object.defineProperty(window, 'speechSynthesis', {value: {
            speak(line) { spoken.push(line); }, cancel() {}
          }});
        }""")
        self.open_video()
        expect(p.locator('.btn-card-listen').first).to_have_text('合成朗读')
        p.locator('[data-rate="0.75"]').click()
        p.locator('.btn-card-shadow').first.click()
        self.assertEqual(p.evaluate('spoken.length'), 0)
        p.locator('[data-loops="2"]').click()
        p.locator('#listenAgainBtn').click()
        self.assertEqual(p.evaluate('spoken[0].rate'), 0.75)
        self.assertEqual(p.evaluate('spoken[0].text'), p.locator('#modalEnglish').inner_text())
        p.evaluate('spoken[0].onend()')
        p.wait_for_function('spoken.length === 2')
        p.locator('#nextSentenceNavBtn').click()
        p.evaluate('spoken[1].onend()')
        p.locator('#listenAgainBtn').click()
        p.evaluate('spoken[2].onend()')
        p.locator('#nextSentenceNavBtn').click()
        p.wait_for_timeout(700)
        self.assertEqual(p.evaluate('spoken.length'), 3)
        p.locator('#closeModal').click()
        self.assertTrue(p.locator('.btn-card-shadow').nth(2).evaluate('btn => document.activeElement === btn'))

    def test_no_audio_services(self):
        p = self.page
        p.evaluate("""() => {
          for (const key of ['speechSynthesis', 'SpeechRecognition', 'webkitSpeechRecognition']) {
            Object.defineProperty(window, key, {value: undefined});
          }
        }""")
        self.open_video()
        expect(p.locator('.btn-card-listen').first).to_be_disabled()
        p.locator('.btn-card-shadow').first.click()
        expect(p.locator('#listenAgainBtn')).to_be_disabled()
        p.locator('#recordBtn').click()
        expect(p.locator('#recordStatus')).to_contain_text('自主跟读')
