from flask import Flask, request, jsonify, send_from_directory
import re
import os
import json
from urllib.parse import quote

app = Flask(__name__, static_folder='static')
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CACHE_DIR = os.path.join(BASE_DIR, 'cache', 'transcripts')
FEATURED_VIDEOS_PATH = os.path.join(BASE_DIR, 'featured_videos.json')
os.makedirs(CACHE_DIR, exist_ok=True)


# ── URL parsers ──────────────────────────────────────────────────────────────

def extract_youtube_id(url):
    """Extract a YouTube video id from watch/shorts/live/embed/youtu.be
    links, a bare id, or share text that contains one of those links."""
    url = (url or '').strip()
    patterns = [
        r'(?:youtube\.com\/(?:watch\?[^\s]*?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})',
        r'^([a-zA-Z0-9_-]{11})$',
    ]
    for pattern in patterns:
        match = re.search(pattern, url)
        if match:
            return match.group(1)
    return None


def extract_bilibili_id(url):
    """Extract BV number from a Bilibili URL or share text containing one."""
    match = re.search(r'(BV[0-9A-Za-z]{10})', (url or '').strip())
    return match.group(1) if match else None


def resolve_bilibili_short_link(url):
    """Resolve a b23.tv short link to a BV number (None if it fails)."""
    match = re.search(r'https?://b23\.tv/[^\s]+', url or '')
    if not match:
        return None
    try:
        import requests as req
        resp = req.get(match.group(0), timeout=10, allow_redirects=True,
                       headers={'User-Agent': 'Mozilla/5.0'})
        return extract_bilibili_id(resp.url)
    except Exception:
        return None


def _cache_path(platform, video_id):
    safe_video_id = re.sub(r'[^a-zA-Z0-9_-]', '_', video_id)
    return os.path.join(CACHE_DIR, f'{platform}_{safe_video_id}.json')


def load_cached_transcript(platform, video_id):
    path = _cache_path(platform, video_id)
    if not os.path.exists(path):
        return None
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None


def save_cached_transcript(platform, video_id, payload):
    path = _cache_path(platform, video_id)
    tmp_path = path + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False)
    os.replace(tmp_path, path)


def load_featured_videos():
    try:
        with open(FEATURED_VIDEOS_PATH, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return []


def build_library_items():
    items = []
    for item in load_featured_videos():
        video_id = extract_youtube_id(item.get('url', '')) or extract_bilibili_id(item.get('url', ''))
        platform = 'bilibili' if extract_bilibili_id(item.get('url', '')) else 'youtube'
        cached_payload = load_cached_transcript(platform, video_id) if video_id else None
        stats = {}
        if cached_payload:
            # Stats describe what the learner actually sees: chunked sentences.
            entries = chunk_transcript_payload(cached_payload).get('transcript') or []
            if entries:
                duration_sec = max(
                    float(e.get('start') or 0) + float(e.get('duration') or 0)
                    for e in entries)
                words = sum(len((e.get('english') or '').split()) for e in entries)
                stats = {
                    'sentences': len(entries),
                    'duration_sec': round(duration_sec),
                    'wpm': round(words / (duration_sec / 60)) if duration_sec else 0,
                }
        items.append({
            **item,
            'platform': platform,
            'video_id': video_id,
            'cached': bool(cached_payload),
            **stats,
        })
    return items


# ── Sentence helpers ──────────────────────────────────────────────────────────

def split_into_sentences(text):
    parts = re.split(r'(?<=[.!?。！？])\s+(?=[A-Z\u4e00-\u9fff])', text.strip())
    return [p.strip() for p in parts if p.strip()]


def split_long_sentence(text, max_words=18):
    """Split an over-long sentence into shadowing-sized chunks.

    Prefers clause boundaries (commas/semicolons/dashes); falls back to a
    plain word-count split. Chunks aim for <= max_words words so a learner
    can actually repeat one chunk in a single breath.
    """
    text = (text or '').strip()
    words = text.split()
    if len(words) <= max_words:
        return [text] if text else []

    clauses = [c.strip() for c in re.split(r'(?<=[,;:—–])\s+', text) if c.strip()]
    chunks, current = [], ''
    for clause in clauses:
        candidate = f'{current} {clause}'.strip()
        if current and len(candidate.split()) > max_words:
            chunks.append(current)
            current = clause
        else:
            current = candidate
        # A single clause can still be too long: hard-split by words.
        while len(current.split()) > max_words:
            head = current.split()[:max_words]
            chunks.append(' '.join(head))
            current = ' '.join(current.split()[max_words:])
    if current:
        # Avoid a tiny orphan tail: fold it into the previous chunk.
        if chunks and len(current.split()) < 4 and len(chunks[-1].split()) + len(current.split()) <= max_words:
            chunks[-1] = f'{chunks[-1]} {current}'
        else:
            chunks.append(current)
    return chunks


def chunk_transcript_payload(payload, max_words=18):
    """Chunk over-long sentences in a (possibly cached) transcript payload.

    Keeps the full Chinese translation on every chunk so context is never
    lost mid-sentence; start/duration are split by word count.
    """
    transcript = (payload or {}).get('transcript') or []
    chunked = []
    for entry in transcript:
        english = (entry.get('english') or '').strip()
        words = english.split()
        duration = float(entry.get('duration') or 0)
        if len(words) <= max_words and not (duration > 9 and len(words) > 12):
            chunked.append(entry)
            continue
        chunks = split_long_sentence(english, max_words=max_words)
        if len(chunks) <= 1:
            chunked.append(entry)
            continue
        total_words = sum(len(c.split()) for c in chunks) or 1
        t = float(entry.get('start') or 0)
        for chunk in chunks:
            frac = len(chunk.split()) / total_words
            dur = max(duration * frac, 0.5)
            chunked.append({
                **entry,
                'start': round(t, 2),
                'duration': round(dur, 2),
                'english': chunk,
            })
            t += dur
    return {**payload, 'transcript': chunked}


def merge_segments(raw):
    """Merge caption segments into shadowing sentences with real timing.

    Timing comes from a word-level timeline interpolated inside each
    caption segment, NOT from splitting the buffer duration by character
    count. Proportional splitting breaks whenever speech is not uniform:
    e.g. a "(Laughter)" segment plus a pause before the sentence starts
    made the first chunk end right after "There have been".
    """
    merged = []
    buf = []          # list of (start, duration, text) caption segments
    buf_text = ''

    def word_timeline():
        """[(word, start, end)] for the buffered segments."""
        words = []
        last_start = 0.0
        for seg_start, seg_dur, seg_text in buf:
            seg_words = seg_text.split()
            n = len(seg_words)
            for i, w in enumerate(seg_words):
                ws = seg_start + seg_dur * i / n
                we = seg_start + seg_dur * (i + 1) / n
                # Auto-captions can overlap; keep the timeline monotonic
                # so chunk starts never go backwards.
                ws = max(ws, last_start)
                we = max(we, ws + 0.05)
                last_start = ws
                words.append((w, ws, we))
        return words

    def flush():
        nonlocal buf, buf_text
        if not buf_text:
            buf = []
            return
        sentences = []
        for sentence in split_into_sentences(buf_text):
            sentences.extend(split_long_sentence(sentence))
        if not sentences:
            sentences = [buf_text.strip()]
        timeline = word_timeline()
        counts = [len(s.split()) for s in sentences]
        if sum(counts) == len(timeline) and timeline:
            pos = 0
            for s, count in zip(sentences, counts):
                chunk_words = timeline[pos:pos + count]
                pos += count
                # Skip leading stage directions like "(Laughter)" for the
                # start time: shadowing should begin at the speech, not
                # sit through seconds of laughter/pause first.
                first = 0
                while first < len(chunk_words) - 1 and re.fullmatch(
                        r'\([^)]*\)', chunk_words[first][0]):
                    first += 1
                start_t = chunk_words[first][1]
                end_t = chunk_words[-1][2]
                merged.append({
                    'start': round(start_t, 2),
                    'duration': round(max(end_t - start_t, 0.5), 2),
                    'text': s,
                })
        else:
            # Word counts diverged (exotic punctuation): fall back to the
            # old proportional split rather than dropping the sentence.
            buf_start = buf[0][0]
            buf_end = buf[-1][0] + buf[-1][1]
            total_chars = sum(len(s) for s in sentences)
            t = buf_start
            for s in sentences:
                frac = len(s) / total_chars if total_chars > 0 else 1.0
                dur = (buf_end - buf_start) * frac
                merged.append({'start': round(t, 2),
                               'duration': round(max(dur, 0.5), 2), 'text': s})
                t += dur
        buf = []
        buf_text = ''

    for i, item in enumerate(raw):
        text = item['text'].replace('\n', ' ').strip()
        if not text:
            continue
        buf.append((float(item['start']), float(item['duration']), text))
        buf_text = (buf_text + ' ' + text).strip() if buf_text else text
        buf_end = buf[-1][0] + buf[-1][1]
        ends_sentence = buf_text[-1] in '.!?。！？'
        too_long = len(buf_text) > 300
        gap = raw[i + 1]['start'] - buf_end if i + 1 < len(raw) else 999
        long_pause = gap >= 1.0 and len(buf_text) >= 15
        if ends_sentence or too_long or long_pause:
            flush()

    flush()
    # Overlapping auto-captions can still make a later buffer start before
    # the previous sentence; clamp starts to be non-decreasing.
    last_start = 0.0
    for entry in merged:
        if entry['start'] < last_start:
            end_t = entry['start'] + entry['duration']
            entry['start'] = round(last_start, 2)
            entry['duration'] = round(max(end_t - last_start, 0.5), 2)
        last_start = entry['start']
    return merged


# ── Translation ──────────────────────────────────────────────────────────────

def translate_texts(texts, source='en', target='zh-CN'):
    """Batch-translate a list of texts. Returns list of translated strings."""
    try:
        from deep_translator import GoogleTranslator
        SEPARATOR = ' ||| '
        MAX_CHARS = 4500
        results = [''] * len(texts)
        batch_indices, batch_parts, batch_chars = [], [], 0

        def translate_one(text):
            try:
                return GoogleTranslator(source=source, target=target).translate(text) or ''
            except Exception:
                try:
                    return GoogleTranslator(source='auto', target=target).translate(text) or ''
                except Exception:
                    return ''

        def flush_batch(indices, parts):
            if not indices:
                return
            joined = SEPARATOR.join(parts)
            try:
                translated = GoogleTranslator(source=source, target=target).translate(joined) or ''
                chunks = translated.split(SEPARATOR.strip())
                for k, idx in enumerate(indices):
                    results[idx] = chunks[k].strip() if k < len(chunks) else ''
            except Exception:
                for offset, idx in enumerate(indices):
                    results[idx] = translate_one(parts[offset])

        for i, text in enumerate(texts):
            if batch_chars + len(text) > MAX_CHARS and batch_indices:
                flush_batch(batch_indices, batch_parts)
                batch_indices, batch_parts, batch_chars = [], [], 0
            batch_indices.append(i)
            batch_parts.append(text)
            batch_chars += len(text) + len(SEPARATOR)

        flush_batch(batch_indices, batch_parts)

        for i, text in enumerate(texts):
            if results[i].strip():
                continue
            results[i] = translate_one(text)
        return results
    except ImportError:
        return [''] * len(texts)


def normalize_lang_code(lang):
    value = (lang or '').strip()
    if not value:
        return ''
    lower = value.lower()
    if lower.startswith('zh'):
        return 'zh'
    if lower.startswith('en'):
        return 'en'
    return lower


def is_english_text(texts):
    sample = ' '.join((texts or [])[:8]).strip()
    if not sample:
        return False

    latin_count = len(re.findall(r'[A-Za-z]', sample))
    arabic_count = len(re.findall(r'[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]', sample))
    cjk_count = len(re.findall(r'[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]', sample))
    return latin_count > max(arabic_count, cjk_count) and latin_count >= 20


# ── Bilibili WBI signature ────────────────────────────────────────────────────
# Bilibili's newer API endpoints require a signed "w_rid" parameter.
# Reference: https://socialsisteryi.github.io/bilibili-API-collect/docs/misc/sign/wbi.html

import hashlib
import time
from urllib.parse import urlencode

_WBI_MIXIN_KEY_ENC_TAB = [
    46, 47, 18,  2, 53,  8, 23, 32, 15, 50, 10, 31, 58,  3, 45, 35,
    27, 43,  5, 49, 33,  9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48,  7, 16, 24, 55, 40, 61, 26, 17,  0,  1, 60, 51, 30,  4,
    22, 25, 54, 21, 56, 59,  6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

def _get_mixin_key(raw: str) -> str:
    return ''.join(raw[i] for i in _WBI_MIXIN_KEY_ENC_TAB)[:32]

def _wbi_sign(params: dict, img_key: str, sub_key: str) -> dict:
    """Add wts + w_rid to params and return the signed dict."""
    mixin_key = _get_mixin_key(img_key + sub_key)
    params = dict(params)
    params['wts'] = int(time.time())
    # Sort and strip forbidden chars
    params = {
        k: ''.join(c for c in str(v) if c not in "!'()*")
        for k, v in sorted(params.items())
    }
    query = urlencode(params)
    params['w_rid'] = hashlib.md5((query + mixin_key).encode()).hexdigest()
    return params

def _fetch_wbi_keys(session) -> tuple:
    """Return (img_key, sub_key) from Bilibili nav API."""
    nav = session.get(
        'https://api.bilibili.com/x/web-interface/nav',
        timeout=8
    ).json()
    wbi = nav.get('data', {}).get('wbi_img', {})
    def _stem(url):
        return url.rsplit('/', 1)[-1].split('.')[0]
    return _stem(wbi.get('img_url', '')), _stem(wbi.get('sub_url', ''))


# ── Bilibili subtitle fetcher ─────────────────────────────────────────────────

def get_bilibili_transcript(bvid):
    """Return (segments, source_lang, title).
    Tries unsigned player/v2 first, then WBI-signed player/wbi/v2 as fallback.
    """
    import requests as req

    session = req.Session()
    session.headers.update({
        'User-Agent': (
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
            'AppleWebKit/537.36 (KHTML, like Gecko) '
            'Chrome/124.0.0.0 Safari/537.36'
        ),
        'Referer': 'https://www.bilibili.com',
    })

    # 1. Get video info (cid + title)
    info = session.get(
        f'https://api.bilibili.com/x/web-interface/view?bvid={bvid}',
        timeout=10
    ).json()
    if info.get('code') != 0:
        raise Exception(f'获取视频信息失败：{info.get("message", "未知错误")}')
    cid   = info['data']['cid']
    title = info['data'].get('title', bvid)

    # 2a. Try unsigned player/v2 first (works for some videos)
    subtitles = []
    try:
        r = session.get(
            f'https://api.bilibili.com/x/player/v2?bvid={bvid}&cid={cid}',
            timeout=10
        ).json()
        subtitles = r.get('data', {}).get('subtitle', {}).get('subtitles', [])
    except Exception:
        pass

    # 2b. Fallback: WBI-signed player/wbi/v2
    if not subtitles:
        try:
            img_key, sub_key = _fetch_wbi_keys(session)
            if img_key and sub_key:
                signed = _wbi_sign({'bvid': bvid, 'cid': cid}, img_key, sub_key)
                r2 = session.get(
                    'https://api.bilibili.com/x/player/wbi/v2',
                    params=signed, timeout=10
                ).json()
                subtitles = r2.get('data', {}).get('subtitle', {}).get('subtitles', [])
        except Exception:
            pass

    if not subtitles:
        raise Exception(
            '该视频没有字幕轨道。\n'
            '请确认：① 视频播放器里点击「字幕」按钮能看到字幕；'
            '② 字幕不是烧录在画面上的硬字幕。'
        )

    # 3. Choose best track: prefer English > AI-English > AI-Chinese > Chinese
    priority = ['en', 'en-US', 'en-GB', 'ai-en', 'ai-zh', 'zh-CN', 'zh-Hans', 'zh']
    chosen = None
    for lang_pref in priority:
        for sub in subtitles:
            lan = sub.get('lan', '')
            if lan == lang_pref or lan.startswith(lang_pref):
                chosen = sub
                break
        if chosen:
            break
    if not chosen:
        chosen = subtitles[0]

    source_lang = 'zh' if chosen.get('lan', '').startswith(('zh', 'ai-zh')) else 'en'
    sub_url = chosen.get('subtitle_url', '')
    if sub_url.startswith('//'):
        sub_url = 'https:' + sub_url
    if not sub_url:
        raise Exception('字幕地址为空，无法下载字幕')

    # 4. Download subtitle JSON
    body = session.get(sub_url, timeout=10).json().get('body', [])
    if not body:
        raise Exception('字幕内容为空')

    segments = [
        {
            'text': item['content'],
            'start': item['from'],
            'duration': item['to'] - item['from'],
        }
        for item in body
    ]
    return segments, source_lang, title


def get_youtube_title(video_id):
    """Fetch YouTube video title via oEmbed (no API key required)."""
    try:
        import requests as req
        resp = req.get(
            f'https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={video_id}&format=json',
            timeout=5
        )
        return resp.json().get('title', video_id)
    except Exception:
        return video_id


def _get_youtube_title_invidious(video_id):
    """Fetch title from an Invidious instance as a fallback."""
    try:
        import requests as req
        for base_url in _get_invidious_instances():
            try:
                resp = req.get(f'{base_url}/api/v1/videos/{video_id}', timeout=8)
                if resp.ok:
                    title = (resp.json() or {}).get('title', '').strip()
                    if title:
                        return title
            except Exception:
                continue
    except Exception:
        pass
    return video_id


# ── YouTube transcript fetcher ────────────────────────────────────────────────

def _get_yt_transcript_scraperapi(video_id, api_key):
    """Fetch YouTube transcript using ScraperAPI.

    Step 1 — HTML page:  ScraperAPI REST API  (confirmed working on Railway)
    Step 2 — Caption JSON: try direct with SSL disabled → fallback ScraperAPI REST
              with autoparse=false so it returns raw bytes instead of parsed HTML.
    """
    import requests as req
    import json
    import urllib3

    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

    UA = (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
        'AppleWebKit/537.36 (KHTML, like Gecko) '
        'Chrome/124.0.0.0 Safari/537.36'
    )
    HEADERS = {'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9'}

    def sa_rest(url, **extra):
        """Fetch URL via ScraperAPI REST endpoint."""
        params = {'api_key': api_key, 'url': url, **extra}
        r = req.get('http://api.scraperapi.com', params=params, timeout=30)
        r.raise_for_status()
        return r

    # ── 1. Fetch video page via ScraperAPI REST ───────────────────────────────
    page = sa_rest(f'https://www.youtube.com/watch?v={video_id}').text
    if len(page) < 500:
        raise Exception(
            f'ScraperAPI 返回内容过短（{len(page)} 字节），'
            '请确认 SCRAPERAPI_KEY 正确且账户有剩余额度'
        )

    # ── 2. Extract ytInitialPlayerResponse ────────────────────────────────────
    m = re.search(r'ytInitialPlayerResponse\s*=\s*', page)
    if not m:
        raise Exception('视频页面中未找到字幕数据，请稍后重试')
    decoder = json.JSONDecoder()
    try:
        player_data, _ = decoder.raw_decode(page, m.end())
    except Exception as e:
        raise Exception(f'无法解析视频数据：{e}')

    tracks = (player_data
              .get('captions', {})
              .get('playerCaptionsTracklistRenderer', {})
              .get('captionTracks', []))
    if not tracks:
        raise Exception('该视频未开启字幕功能')

    # ── 3. Choose English track ───────────────────────────────────────────────
    chosen = None
    for lang in ('en', 'en-US', 'en-GB'):
        chosen = next((t for t in tracks if t.get('languageCode') == lang), None)
        if chosen:
            break
    if not chosen:
        chosen = next(
            (t for t in tracks if t.get('languageCode', '').startswith('en')),
            tracks[0]
        )

    caption_url = chosen.get('baseUrl', '')
    if not caption_url:
        raise Exception('无法获取字幕地址')
    if 'fmt=' not in caption_url:
        caption_url += '&fmt=json3'

    # ── 4. Fetch caption JSON ─────────────────────────────────────────────────
    events = None
    errors = []

    # Attempt A: direct request with SSL verification disabled
    try:
        r = req.get(
            caption_url,
            headers={**HEADERS, 'Referer': f'https://www.youtube.com/watch?v={video_id}'},
            verify=False,
            timeout=15,
        )
        if r.status_code == 200 and r.text.strip():
            events = r.json().get('events', [])
    except Exception as e:
        errors.append(f'直连: {e}')

    # Attempt B: ScraperAPI REST with autoparse=false (returns raw response body)
    if events is None:
        try:
            r = sa_rest(caption_url, autoparse='false', render='false')
            if r.text.strip():
                events = r.json().get('events', [])
            else:
                errors.append('ScraperAPI REST: 返回空响应')
        except Exception as e:
            errors.append(f'ScraperAPI REST: {e}')

    if events is None:
        if not errors:
            errors.append('未拿到任何字幕响应')
        raise Exception(f'字幕文件获取失败（{"; ".join(errors)}）')

    # ── 5. Build segments ─────────────────────────────────────────────────────
    segments = []
    for e in events:
        if 'segs' not in e:
            continue
        text = ''.join(s.get('utf8', '') for s in e['segs']).replace('\n', ' ').strip()
        if text:
            segments.append({
                'text': text,
                'start': e['tStartMs'] / 1000,
                'duration': e.get('dDurationMs', 3000) / 1000,
            })
    if not segments:
        raise Exception('字幕内容为空')
    return segments


def _get_invidious_instances():
    """Return candidate Invidious base URLs.

    Priority:
      1. INVIDIOUS_INSTANCES env var (comma-separated)
      2. Official public instances API
      3. Small built-in fallback list
    """
    manual = [
        item.strip().rstrip('/')
        for item in os.environ.get('INVIDIOUS_INSTANCES', '').split(',')
        if item.strip()
    ]
    if manual:
        return manual

    fallback = [
        'https://yewtu.be',
        'https://inv.nadeko.net',
        'https://invidious.nerdvpn.de',
    ]

    try:
        import requests as req
        resp = req.get('https://api.invidious.io/instances.json', timeout=8)
        resp.raise_for_status()
        data = resp.json()
        instances = []
        for row in data:
            if not isinstance(row, list) or len(row) < 2:
                continue
            host, meta = row[0], row[1] or {}
            if not meta.get('api', False):
                continue
            if not meta.get('monitor', {}).get('up', True):
                continue
            uri = (meta.get('uri') or '').strip().rstrip('/')
            if uri.startswith('https://'):
                instances.append(uri)
            elif host:
                instances.append(f'https://{host}')
        if instances:
            deduped = []
            seen = set()
            for url in instances + fallback:
                if url not in seen:
                    seen.add(url)
                    deduped.append(url)
            return deduped
    except Exception:
        pass

    return fallback


def _parse_vtt_timestamp(ts):
    parts = ts.strip().split(':')
    if len(parts) == 3:
        hours, minutes, seconds = parts
    elif len(parts) == 2:
        hours = '0'
        minutes, seconds = parts
    else:
        raise ValueError(f'无效时间戳: {ts}')
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds.replace(',', '.'))


def _parse_vtt_captions(vtt_text):
    """Parse WebVTT into transcript segments."""
    segments = []
    block = []

    def flush(lines):
        if not lines:
            return
        cue_idx = 0
        if '-->' not in lines[0] and len(lines) > 1:
            cue_idx = 1
        if cue_idx >= len(lines) or '-->' not in lines[cue_idx]:
            return
        timing = lines[cue_idx]
        text_lines = lines[cue_idx + 1:]
        text = ' '.join(text_lines).strip()
        text = re.sub(r'<[^>]+>', '', text)
        text = re.sub(r'\s+', ' ', text).strip()
        if not text:
            return
        start_raw, end_raw = [part.strip() for part in timing.split('-->', 1)]
        end_raw = end_raw.split(' ')[0].strip()
        start = _parse_vtt_timestamp(start_raw)
        end = _parse_vtt_timestamp(end_raw)
        segments.append({
            'text': text,
            'start': start,
            'duration': max(end - start, 0.5),
        })

    for raw_line in vtt_text.splitlines():
        line = raw_line.strip('\ufeff').rstrip()
        if not line.strip():
            flush(block)
            block = []
            continue
        if line.startswith('WEBVTT') or line.startswith('Kind:') or line.startswith('Language:'):
            continue
        block.append(line.strip())
    flush(block)

    if not segments:
        raise Exception('字幕内容为空')
    return segments


def _get_yt_transcript_invidious(video_id):
    """Fetch captions from public Invidious instances."""
    import requests as req

    errors = []
    for base_url in _get_invidious_instances()[:8]:
        try:
            tracks_resp = req.get(f'{base_url}/api/v1/captions/{video_id}', timeout=10)
            if not tracks_resp.ok:
                errors.append(f'{base_url}: HTTP {tracks_resp.status_code}')
                continue
            tracks = (tracks_resp.json() or {}).get('captions', [])
            if not tracks:
                errors.append(f'{base_url}: 无字幕轨道')
                continue

            chosen = None
            for lang in ('en', 'en-US', 'en-GB'):
                chosen = next((t for t in tracks if t.get('languageCode') == lang), None)
                if chosen:
                    break
            if not chosen:
                chosen = next(
                    (t for t in tracks if t.get('languageCode', '').startswith('en')),
                    tracks[0]
                )

            query = ''
            language_code = chosen.get('languageCode', '').strip()
            label = chosen.get('label', '').strip()
            if language_code:
                query = f'lang={quote(language_code)}'
            elif label:
                query = f'label={quote(label)}'
            else:
                errors.append(f'{base_url}: 字幕轨道缺少语言信息')
                continue

            caption_resp = req.get(
                f'{base_url}/api/v1/captions/{video_id}?{query}',
                timeout=12,
            )
            if not caption_resp.ok or not caption_resp.text.strip():
                errors.append(f'{base_url}: 字幕文件下载失败')
                continue

            return _parse_vtt_captions(caption_resp.text)
        except Exception as e:
            errors.append(f'{base_url}: {str(e)}')

    preview = '; '.join(errors[:3])
    raise Exception(f'Invidious 字幕兜底失败{f"（{preview}）" if preview else ""}')


def _get_yt_transcript_transcriptapi(video_id, api_key):
    """Fetch transcript from TranscriptAPI."""
    import requests as req

    resp = req.get(
        'https://transcriptapi.com/api/v2/youtube/transcript',
        params={
            'video_url': f'https://www.youtube.com/watch?v={video_id}',
        },
        headers={
            'Authorization': f'Bearer {api_key}',
            'Accept': 'application/json',
        },
        timeout=20,
    )

    if resp.status_code == 401:
        raise Exception('TranscriptAPI 认证失败，请检查 TRANSCRIPTAPI_KEY')
    if resp.status_code == 402:
        raise Exception('TranscriptAPI credits 已用完，请充值或更换账号')
    if resp.status_code == 404:
        raise Exception('该视频没有可用字幕')
    if resp.status_code in (408, 429, 503):
        raise Exception(f'TranscriptAPI 临时不可用（HTTP {resp.status_code}）')
    if not resp.ok:
        try:
            payload = resp.json()
            detail = payload.get('error') or payload.get('message') or resp.text.strip()
        except Exception:
            detail = resp.text.strip()
        raise Exception(f'TranscriptAPI 请求失败（HTTP {resp.status_code}: {detail or "未知错误"}）')

    payload = resp.json() or {}
    raw = payload.get('transcript', [])
    if not raw:
        raise Exception('TranscriptAPI 返回的字幕内容为空')
    source_lang = normalize_lang_code(payload.get('language', ''))
    video_title = ((payload.get('metadata') or {}).get('title') or '').strip()

    segments = []
    for item in raw:
        text = str(item.get('text', '')).strip()
        if not text:
            continue
        start = float(item.get('start', 0) or 0)
        duration = float(item.get('duration', 0) or 0)
        segments.append({
            'text': text,
            'start': start,
            'duration': max(duration, 0.5),
        })

    if not segments:
        raise Exception('TranscriptAPI 返回的字幕内容为空')
    return segments, source_lang, video_title


def _fetch_yt_raw(video_id):
    """Return raw transcript segments for a YouTube video.

    Priority:
      1. TranscriptAPI        – set TRANSCRIPTAPI_KEY env var
      2. ScraperAPI REST API  – set SCRAPERAPI_KEY env var
      3. Webshare proxy       – set WEBSHARE_PROXY_USERNAME + WEBSHARE_PROXY_PASSWORD
      4. No proxy             – local dev / clean-IP host
    """
    from youtube_transcript_api import YouTubeTranscriptApi
    from youtube_transcript_api._errors import NoTranscriptFound, TranscriptsDisabled

    # ── Option 1: TranscriptAPI (recommended for public cloud deployment) ───
    transcriptapi_key = os.environ.get('TRANSCRIPTAPI_KEY', '').strip()
    if transcriptapi_key:
        segments, source_lang, video_title = _get_yt_transcript_transcriptapi(video_id, transcriptapi_key)
        return segments, source_lang or 'en', video_title

    # ── Option 2: ScraperAPI REST ────────────────────────────────────────────
    scraper_key = os.environ.get('SCRAPERAPI_KEY', '').strip()
    if scraper_key:
        try:
            return _get_yt_transcript_scraperapi(video_id, scraper_key), 'en', ''
        except Exception:
            pass

    # ── Option 3: Webshare residential proxy ─────────────────────────────────
    proxy_user = os.environ.get('WEBSHARE_PROXY_USERNAME', '').strip()
    proxy_pass = os.environ.get('WEBSHARE_PROXY_PASSWORD', '').strip()
    if proxy_user and proxy_pass:
        try:
            from youtube_transcript_api.proxies import WebshareProxyConfig
            api = YouTubeTranscriptApi(proxy_config=WebshareProxyConfig(
                proxy_username=proxy_user,
                proxy_password=proxy_pass,
            ))
        except Exception:
            api = YouTubeTranscriptApi()
    else:
        # ── Option 4: No proxy ────────────────────────────────────────────────
        api = YouTubeTranscriptApi()

    try:
        raw = api.fetch(video_id, languages=['en', 'en-US', 'en-GB'])
    except NoTranscriptFound:
        try:
            transcript_list = api.list(video_id)
            try:
                raw = transcript_list.find_generated_transcript(['en']).fetch()
            except Exception:
                raw = next(iter(transcript_list)).fetch()
        except Exception:
            return _get_yt_transcript_invidious(video_id), 'en', ''
    except TranscriptsDisabled:
        raise Exception('该视频未开启字幕功能')
    except Exception:
        return _get_yt_transcript_invidious(video_id), 'en', ''

    return [{'text': s.text, 'start': s.start, 'duration': s.duration} for s in raw], 'en', ''


# ── Routes ────────────────────────────────────────────────────────────────────

# ── PWA icons, generated server-side (no binary assets in the repo) ──
_icon_cache = {}

def _icon_png(size):
    """Draw the 语镜 waveform mark as a PNG with a tiny pure-python encoder."""
    if size in _icon_cache:
        return _icon_cache[size]
    import struct, zlib
    bg = (29, 29, 31)
    stops = [(125, 122, 255), (41, 151, 255), (50, 214, 160)]
    def grad(t):
        if t < 0.5:
            a, b, k = stops[0], stops[1], t * 2
        else:
            a, b, k = stops[1], stops[2], (t - 0.5) * 2
        return tuple(round(a[i] + (b[i] - a[i]) * k) for i in range(3))
    heights = [0.32, 0.58, 0.86, 0.5, 0.28]     # fraction of icon height
    bar_w = size * 0.078
    gap = size * 0.062
    total_w = bar_w * 5 + gap * 4
    x0 = (size - total_w) / 2
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            color = bg
            for i, h in enumerate(heights):
                bx = x0 + i * (bar_w + gap)
                bh = size * h
                by = (size - bh) / 2
                if bx <= x < bx + bar_w and by <= y < by + bh:
                    # rounded caps
                    r = bar_w / 2
                    cx = bx + r
                    cy = min(max(y, by + r), by + bh - r)
                    if (x - cx) ** 2 + (y - cy) ** 2 <= r * r + r:
                        color = grad(i / 4)
                    break
            row += bytes(color)
        rows.append(b'\x00' + bytes(row))
    raw = b''.join(rows)
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    _icon_cache[size] = png
    return png


@app.route('/icon-<int:size>.png')
def pwa_icon(size):
    if size not in (192, 512):
        return ('not found', 404)
    from flask import Response
    return Response(_icon_png(size), mimetype='image/png',
                    headers={'Cache-Control': 'public, max-age=604800'})


@app.route('/')
def index():
    return send_from_directory(BASE_DIR, 'index.html')


@app.route('/api/library')
def get_library():
    items = build_library_items()
    cached_count = sum(1 for item in items if item.get('cached'))
    return jsonify({
        'items': items,
        'summary': {
            'total': len(items),
            'cached': cached_count,
        }
    })


@app.route('/api/library/precache', methods=['POST'])
def precache_library():
    items = build_library_items()
    refreshed = []
    errors = []

    for item in items:
        video_id = item.get('video_id')
        url = item.get('url', '')
        platform = item.get('platform')
        if not video_id or not url:
            continue
        if load_cached_transcript(platform, video_id):
            refreshed.append({'video_id': video_id, 'status': 'cached'})
            continue
        try:
            if platform == 'bilibili':
                segments, source_lang, video_title = get_bilibili_transcript(video_id)
                merged = merge_segments(segments)
                raw_texts = [entry['text'] for entry in merged]
                if source_lang == 'zh':
                    english_texts = translate_texts(raw_texts, source='zh-CN', target='en')
                    chinese_texts = raw_texts
                else:
                    english_texts = raw_texts
                    chinese_texts = translate_texts(raw_texts, source='en', target='zh-CN')
                payload = {
                    'platform': 'bilibili',
                    'video_id': video_id,
                    'title': video_title,
                    'source_lang': source_lang,
                    'transcript': [
                        {
                            'start': round(entry['start'], 2),
                            'duration': round(entry['duration'], 2),
                            'english': english_texts[idx],
                            'chinese': chinese_texts[idx],
                        }
                        for idx, entry in enumerate(merged)
                    ],
                }
            else:
                raw_list, source_lang, api_title = _fetch_yt_raw(video_id)
                merged = merge_segments(raw_list)
                raw_texts = [entry['text'] for entry in merged]
                effective_lang = normalize_lang_code(source_lang)
                if effective_lang != 'en' or not is_english_text(raw_texts):
                    raise Exception('未获取到英文字幕')
                chinese_texts = translate_texts(raw_texts, source='en', target='zh-CN')
                payload = {
                    'platform': 'youtube',
                    'video_id': video_id,
                    'title': api_title or get_youtube_title(video_id),
                    'source_lang': 'en',
                    'transcript': [
                        {
                            'start': round(entry['start'], 2),
                            'duration': round(entry['duration'], 2),
                            'english': entry['text'],
                            'chinese': chinese_texts[idx],
                        }
                        for idx, entry in enumerate(merged)
                    ],
                }
            save_cached_transcript(platform, video_id, payload)
            refreshed.append({'video_id': video_id, 'status': 'cached'})
        except Exception as e:
            errors.append({'video_id': video_id, 'title': item.get('title'), 'error': str(e)})

    return jsonify({
        'ok': len(errors) == 0,
        'cached': refreshed,
        'errors': errors,
    })


@app.route('/api/transcript')
def get_transcript():
    url = request.args.get('url', '').strip()
    if not url:
        return jsonify({'error': '请提供视频链接'}), 400

    # ── Bilibili ──────────────────────────────────────────
    bvid = extract_bilibili_id(url) or resolve_bilibili_short_link(url)
    if bvid:
        cached = load_cached_transcript('bilibili', bvid)
        if cached:
            return jsonify(chunk_transcript_payload(cached))
        try:
            segments, source_lang, video_title = get_bilibili_transcript(bvid)
            merged = merge_segments(segments)
            if not merged:
                return jsonify({'error': '字幕内容为空'}), 400

            raw_texts = [item['text'] for item in merged]

            if source_lang == 'zh':
                # Chinese subtitle → translate to English
                english_texts = translate_texts(raw_texts, source='zh-CN', target='en')
                chinese_texts = raw_texts
            else:
                # English subtitle → translate to Chinese
                english_texts = raw_texts
                chinese_texts = translate_texts(raw_texts, source='en', target='zh-CN')

            result = [
                {
                    'start': round(item['start'], 2),
                    'duration': round(item['duration'], 2),
                    'english': english_texts[i],
                    'chinese': chinese_texts[i],
                }
                for i, item in enumerate(merged)
            ]
            payload = {
                'platform': 'bilibili',
                'video_id': bvid,
                'title': video_title,
                'source_lang': source_lang,
                'transcript': result,
            }
            save_cached_transcript('bilibili', bvid, payload)
            return jsonify(payload)
        except Exception as e:
            return jsonify({'error': f'获取字幕失败：{str(e)}'}), 500

    # ── YouTube ───────────────────────────────────────────
    video_id = extract_youtube_id(url)
    if not video_id:
        return jsonify({'error': '无法识别视频链接，请粘贴 YouTube 或 Bilibili 视频链接'}), 400

    cached = load_cached_transcript('youtube', video_id)
    if cached:
        return jsonify(chunk_transcript_payload(cached))

    try:
        raw_list, source_lang, api_title = _fetch_yt_raw(video_id)
        merged = merge_segments(raw_list)
        if not merged:
            return jsonify({'error': '字幕内容为空'}), 400

        raw_texts = [item['text'] for item in merged]
        effective_lang = normalize_lang_code(source_lang)
        if effective_lang != 'en' or not is_english_text(raw_texts):
            return jsonify({
                'error': '该视频当前未获取到英文字幕，请换一个带英文字幕的视频'
            }), 400

        english_texts = raw_texts
        chinese_texts = translate_texts(raw_texts, source='en', target='zh-CN')

        result = [
            {
                'start': round(item['start'], 2),
                'duration': round(item['duration'], 2),
                'english': english_texts[i],
                'chinese': chinese_texts[i],
            }
            for i, item in enumerate(merged)
        ]
        title = api_title or get_youtube_title(video_id)
        if not title or title == video_id:
            title = _get_youtube_title_invidious(video_id)

        payload = {
            'platform': 'youtube',
            'video_id': video_id,
            'title': title,
            'source_lang': 'en',
            'transcript': result,
        }
        save_cached_transcript('youtube', video_id, payload)
        return jsonify(payload)

    except Exception as e:
        return jsonify({'error': f'获取字幕失败：{str(e)}'}), 500


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5001))
    debug = os.environ.get('FLASK_ENV') != 'production'
    app.run(debug=debug, host='0.0.0.0', port=port)
