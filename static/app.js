/* ── Practice Scores (per video, localStorage) ── */
let practiceScores = {};   // { sentenceIdx: bestScore }
let currentVideoId = '';

function scoreKey(videoId) { return `scores_${videoId}`; }

function loadScores(videoId) {
  try { return JSON.parse(localStorage.getItem(scoreKey(videoId)) || '{}'); }
  catch { return {}; }
}

function saveScore(idx, score) {
  const best = practiceScores[idx];
  if (best === undefined || score > best) {
    practiceScores[idx] = score;
    localStorage.setItem(scoreKey(currentVideoId), JSON.stringify(practiceScores));
    updateCardBadge(idx, score);
    updateProgress();
  }
}

function updateCardBadge(idx, score) {
  const card = document.querySelector(`.sentence-card[data-idx="${idx}"]`);
  if (!card) return;
  let badge = card.querySelector('.score-badge');
  if (!badge) {
    badge = document.createElement('span');
    card.querySelector('.card-head').appendChild(badge);
  }
  const cls = score >= 80 ? 'good' : score >= 55 ? 'ok' : 'poor';
  badge.className = `score-badge ${cls}`;
  badge.textContent = `${score}分`;
}

function updateProgress() {
  const practiced = Object.keys(practiceScores).length;
  const total     = transcript.length;
  const pct       = total ? Math.round((practiced / total) * 100) : 0;
  const countEl   = document.getElementById('practiceCount');
  const fillEl    = document.getElementById('progressFill');
  if (countEl) countEl.textContent = `已练 ${practiced} / ${total} 句`;
  if (fillEl)  fillEl.style.width  = pct + '%';
}

/* ── Video Favorites (localStorage) ── */
let currentVideoMeta = null;

function loadFavs() {
  try { return JSON.parse(localStorage.getItem('videoFavorites') || '[]'); }
  catch { return []; }
}
function saveFavs(favs) { localStorage.setItem('videoFavorites', JSON.stringify(favs)); }
function isFaved(url) { return loadFavs().some(f => f.url === url); }

function syncFavBtn() {
  const btn = document.getElementById('favBtn');
  if (!btn || !currentVideoMeta) return;
  const faved = isFaved(currentVideoMeta.url);
  btn.textContent = faved ? '♥' : '♡';
  btn.classList.toggle('faved', faved);
  btn.title = faved ? '取消收藏' : '收藏此视频';
}

function toggleFav() {
  if (!currentVideoMeta) return;
  let favs = loadFavs();
  const idx = favs.findIndex(f => f.url === currentVideoMeta.url);
  if (idx >= 0) {
    favs.splice(idx, 1);
    showToast('已移除收藏');
  } else {
    favs.unshift(currentVideoMeta);
    showToast('已加入收藏');
  }
  saveFavs(favs);
  syncFavBtn();
  if (document.getElementById('panelFavs')?.classList.contains('open')) renderFavList();
}


/* ══════════════════════════════════════════
   P2: 断点续练 · 复习队列 · 打卡统计 · 弱词本
   All state is local (localStorage); no account needed.
   ══════════════════════════════════════════ */
function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
}

/* ── 断点续练: remember where each video was left ── */
function progressKey(videoId) { return `progress_${videoId}`; }

function saveProgress(idx) {
  if (!currentVideoId || idx == null || idx < 0) return;
  saveJSON(progressKey(currentVideoId), {
    lastIndex: idx,
    total: transcript.length,
    url: currentVideoMeta?.url || '',
    title: currentVideoMeta?.title || '',
    updatedAt: Date.now(),
  });
}

function loadProgress(videoId) {
  if (!videoId) return null;
  const prog = loadJSON(progressKey(videoId), null);
  return (prog && Number.isInteger(prog.lastIndex)) ? prog : null;
}

function setupResumeButton() {
  const btn = document.getElementById('resumeBtn');
  if (!btn) return;
  const prog = loadProgress(currentVideoId);
  if (prog && prog.lastIndex > 0 && prog.lastIndex < transcript.length) {
    btn.textContent = `↩ 继续上次：第 ${prog.lastIndex + 1} / ${transcript.length} 句`;
    btn.dataset.idx = prog.lastIndex;
    btn.classList.remove('hidden');
  } else {
    btn.classList.add('hidden');
  }
}

/* ── 复习队列: spaced repetition over scored sentences ── */
const REVIEW_KEY = 'reviewQueue_v1';

function loadReviewQueue() { return loadJSON(REVIEW_KEY, {}); }
function saveReviewQueue(queue) { saveJSON(REVIEW_KEY, queue); }

/* Pure scheduling rule (unit-tested): returns {intervalDays, dueAt, graduated}.
   Weak sentences come back within the day; strong ones stretch out and
   eventually graduate out of the queue. */
function nextReviewSchedule(prev, score, now = Date.now()) {
  const HOUR = 3600 * 1000, DAY = 24 * HOUR;
  if (score >= 90 && prev && prev.intervalDays >= 3) {
    return { intervalDays: prev.intervalDays, dueAt: now, graduated: true };
  }
  let intervalDays, dueAt;
  if (score < 55)       { intervalDays = 0;   dueAt = now + 10 * 60 * 1000; }
  else if (score < 70)  { intervalDays = 0.25; dueAt = now + 6 * HOUR; }
  else if (score < 85)  { intervalDays = 1;   dueAt = now + DAY; }
  else if (score < 90)  { intervalDays = Math.max(2, (prev?.intervalDays || 1) * 2);
                          dueAt = now + intervalDays * DAY; }
  else                  { intervalDays = Math.min(30, Math.max(3, (prev?.intervalDays || 1) * 2.5));
                          dueAt = now + intervalDays * DAY; }
  return { intervalDays, dueAt, graduated: false };
}

function recordReviewAttempt(score) {
  const idx = transcript.indexOf(shadowTarget);
  if (idx < 0 || !currentVideoId) return;
  const queue = loadReviewQueue();
  const key = `${currentVideoId}:${idx}`;
  const prev = queue[key];
  // Only sentences that still need work enter the queue.
  if (!prev && score >= 85) return;
  const schedule = nextReviewSchedule(prev, score);
  if (schedule.graduated) {
    delete queue[key];
    saveReviewQueue(queue);
    return;
  }
  queue[key] = {
    key,
    videoId: currentVideoId,
    idx,
    english: shadowTarget.english,
    chinese: shadowTarget.chinese || '',
    url: currentVideoMeta?.url || '',
    title: currentVideoMeta?.title || '',
    platform,
    attempts: (prev?.attempts || 0) + 1,
    lapses: (prev?.lapses || 0) + (score < 55 ? 1 : 0),
    bestScore: Math.max(prev?.bestScore || 0, score),
    lastScore: score,
    intervalDays: schedule.intervalDays,
    dueAt: schedule.dueAt,
    updatedAt: Date.now(),
  };
  saveReviewQueue(queue);
}

function dueReviewItems(now = Date.now()) {
  return Object.values(loadReviewQueue())
    .filter(item => item.dueAt <= now && item.url)
    .sort((a, b) => a.dueAt - b.dueAt || a.lastScore - b.lastScore);
}

function nextReviewDueAt() {
  const items = Object.values(loadReviewQueue()).filter(i => i.url);
  return items.length ? Math.min(...items.map(i => i.dueAt)) : null;
}

function loadReviewItem(item) {
  if (item.videoId === currentVideoId && transcript.length) {
    showPlayer(false);   // review may start from the home page
    openShadow(Math.min(item.idx, transcript.length - 1));
    return;
  }
  pendingOpenIndex = item.idx;
  document.getElementById('videoUrl').value = item.url;
  showPlayer(false);
  loadVideo();
}

function startReview() {
  const items = dueReviewItems().slice(0, 20);
  if (!items.length) {
    const next = nextReviewDueAt();
    showToast(next
      ? `暂时没有到期句子，下一批 ${new Date(next).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} 到期`
      : '复习队列是空的，先去练几句吧');
    return;
  }
  reviewSession = { items, pos: 0 };
  showToast(`开始复习 ${items.length} 句`);
  loadReviewItem(items[0]);
}

function advanceReview() {
  if (!reviewSession) return;
  reviewSession.pos++;
  if (reviewSession.pos >= reviewSession.items.length) {
    const total = reviewSession.items.length;
    reviewSession = null;
    closeShadow();
    showToast(`本轮复习完成（${total} 句）`);
    showHome();
    return;
  }
  loadReviewItem(reviewSession.items[reviewSession.pos]);
}

/* ── 打卡统计 ── */
const PRACTICE_LOG_KEY = 'practiceLog_v1';

function dayKey(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function recordPracticeLog() {
  const log = loadJSON(PRACTICE_LOG_KEY, {});
  const today = dayKey();
  log[today] = (log[today] || 0) + 1;
  saveJSON(PRACTICE_LOG_KEY, log);
}

function practiceStats() {
  const log = loadJSON(PRACTICE_LOG_KEY, {});
  const todayCount = log[dayKey()] || 0;
  // Streak counts back from today, or from yesterday if today is still 0
  // (so the streak doesn't look broken before today's first practice).
  let streak = 0;
  const cursor = new Date();
  if (!todayCount) cursor.setDate(cursor.getDate() - 1);
  while (log[dayKey(cursor)] > 0) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { todayCount, streak };
}

/* ── 弱词本 ── */
const WEAK_WORDS_KEY = 'weakWords_v1';
const STOPWORDS = new Set(('the a an and or but if of at by for with to in on is are was were ' +
  'be been it its this that these those i you he she we they my your his her our their ' +
  'me him us them as so than then there here what when where who how not no do does did ' +
  'have has had will would can could should').split(' '));

function recordWeakWords(ops) {
  const weak = loadJSON(WEAK_WORDS_KEY, {});
  let changed = false;
  for (const op of ops) {
    if ((op.type === 'missing' || op.type === 'sub') &&
        op.target.length > 2 && !STOPWORDS.has(op.target)) {
      const entry = weak[op.target] || { count: 0, lastAt: 0 };
      entry.count++;
      entry.lastAt = Date.now();
      weak[op.target] = entry;
      changed = true;
    }
  }
  if (changed) saveJSON(WEAK_WORDS_KEY, weak);
}

function topWeakWords(limit = 12) {
  return Object.entries(loadJSON(WEAK_WORDS_KEY, {}))
    .sort((a, b) => b[1].count - a[1].count || b[1].lastAt - a[1].lastAt)
    .slice(0, limit);
}

/* ── 继续上次练习 ── */
function renderContinueCard() {
  const card = document.getElementById('continueCard');
  if (!card) return;
  const recent = getRecent();
  let found = null;
  for (const v of recent) {
    const prog = loadProgress(v.video_id);
    if (prog && prog.lastIndex > 0 && prog.total && prog.lastIndex < prog.total - 1) {
      found = { v, prog };
      break;
    }
  }
  if (!found) { card.classList.add('hidden'); card.innerHTML = ''; return; }
  const { v, prog } = found;
  const pct = Math.round((prog.lastIndex + 1) / prog.total * 100);
  card.innerHTML = `
    <img class="continue-thumb" src="${ytThumb(v.url)}" alt="" loading="lazy"
         onerror="this.style.opacity=0" />
    <div class="continue-info">
      <div class="continue-eyebrow">继续练习</div>
      <div class="continue-title">${esc(v.title || prog.title || '上次的视频')}</div>
      <div class="continue-meta">第 ${prog.lastIndex + 1} / ${prog.total} 句 · 已完成 ${pct}%</div>
      <div class="progress-track continue-track"><div class="progress-fill" style="width:${pct}%"></div></div>
    </div>
    <button class="continue-btn" id="continueBtn">继续</button>`;
  card.classList.remove('hidden');
  document.getElementById('continueBtn')?.addEventListener('click', () => {
    pendingOpenIndex = prog.lastIndex;
    loadFromUrl(v.url);
  });
}

/* ── Home stats rendering ── */
function renderStats() {
  const todayEl = document.getElementById('statToday');
  if (!todayEl) return;
  const { todayCount, streak } = practiceStats();
  const due = dueReviewItems().length;
  const total = Object.keys(loadReviewQueue()).length;
  todayEl.textContent = todayCount;
  const ring = document.getElementById('goalRingValue');
  if (ring) {
    const C = 2 * Math.PI * 36;
    ring.style.strokeDasharray = C;
    ring.style.strokeDashoffset = C * (1 - Math.min(todayCount / 20, 1));
  }
  const weekRow = document.getElementById('weekRow');
  if (weekRow) {
    const log = loadJSON(PRACTICE_LOG_KEY, {});
    const days = ['日', '一', '二', '三', '四', '五', '六'];
    const cells = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const n = log[dayKey(d)] || 0;
      const h = Math.max(6, Math.min(100, n / 20 * 100));
      cells.push(`<div class="week-cell${i === 0 ? ' today' : ''}">
        <div class="week-bar-track"><div class="week-bar" style="height:${h}%"></div></div>
        <span>${i === 0 ? '今' : days[d.getDay()]}</span></div>`);
    }
    weekRow.innerHTML = cells.join('');
  }
  renderContinueCard();
  document.getElementById('statStreak').textContent = streak;
  document.getElementById('statDue').textContent = due;
  const btn = document.getElementById('startReviewBtn');
  const hint = document.getElementById('reviewHint');
  if (btn) btn.disabled = due === 0;
  if (hint) {
    hint.textContent = due
      ? `队列中共 ${total} 句，先复习到期的 ${due} 句`
      : total
        ? `队列中共 ${total} 句，暂时没有到期的`
        : '低分句子会自动进入复习队列';
  }
  const wrap = document.getElementById('weakWordsWrap');
  const list = document.getElementById('weakWords');
  const weak = topWeakWords();
  if (wrap && list) {
    wrap.classList.toggle('hidden', weak.length === 0);
    list.innerHTML = weak.map(([word, entry]) =>
      `<button class="weak-chip" data-word="${esc(word)}">${esc(word)}<span>×${entry.count}</span></button>`
    ).join('');
  }
}

/* Called after every scored attempt. */
function recordScoredAttempt(score, ops) {
  recordPracticeLog();
  recordReviewAttempt(score);
  recordWeakWords(ops);
  renderStats();
}

/* ══════════════════════════════════════════
   PAGE NAVIGATION (Home ↔ Player)
   ══════════════════════════════════════════ */
function isMobileLayout() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function withViewTransition(fn) {
  if (document.startViewTransition &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(fn);
  } else {
    fn();
  }
}

function showHome() {
  // Pause video before leaving player page
  cancelLoop();
  clearSegmentTimer();
  stopSync();
  if (platform === 'youtube' && player && player.pauseVideo) {
    try { player.pauseVideo(); } catch (_) {}
  } else if (platform === 'bilibili') {
    try {
      document.getElementById('bilibiliPlayer')
        ?.contentWindow?.postMessage(JSON.stringify({ type: 'pause' }), '*');
    } catch (_) {}
  }

  withViewTransition(() => {
    document.getElementById('homePage').classList.remove('hidden');
    document.getElementById('playerPage').classList.add('hidden');
    document.getElementById('app').className = 'app home-mode';
  });
  document.body.style.overflow = '';
  renderStats();
  renderHomeGrid();
  renderRecentSection();
  renderFavHomeSection();
  window.__observeReveals?.();
  loadLibrary().then(() => {
    renderHomeGrid();
    renderRecentSection();
    renderFavHomeSection();
    window.__observeReveals?.();
  });
}

function showPlayer(pushHistory = false) {
  withViewTransition(() => {
    document.getElementById('homePage').classList.add('hidden');
    document.getElementById('playerPage').classList.remove('hidden');
    document.getElementById('app').className = 'app player-mode';
  });
  document.body.style.overflow = isMobileLayout() ? '' : 'hidden';
  if (pushHistory) {
    history.pushState({ page: 'player' }, '', '#study');
  }
  // Sync topbar title if video already loaded
  if (currentVideoMeta?.title) {
    const t = document.getElementById('topbarTitle');
    if (t) t.textContent = currentVideoMeta.title;
  }
}

function syncViewportMode() {
  const playerVisible = !document.getElementById('playerPage')?.classList.contains('hidden');
  document.body.style.overflow = (playerVisible && !isMobileLayout()) ? 'hidden' : '';
}

/* ── Side Drawer ── */
let activePanel = null;

function openSidePanel(name) {
  // Close previously open panel
  if (activePanel && activePanel !== name) {
    document.getElementById('panel' + cap(activePanel))?.classList.remove('open');
    document.querySelector(`.side-tab[data-panel="${activePanel}"]`)?.classList.remove('active');
  }
  activePanel = name;
  document.getElementById('panel' + cap(name))?.classList.add('open');
  document.querySelector(`.side-tab[data-panel="${name}"]`)?.classList.add('active');
  document.getElementById('drawerBackdrop')?.classList.remove('hidden');

  if (name === 'favs') renderFavList();
}

function closeSidePanel(name) {
  document.getElementById('panel' + cap(name))?.classList.remove('open');
  document.querySelector(`.side-tab[data-panel="${name}"]`)?.classList.remove('active');
  if (activePanel === name) activePanel = null;
  if (!activePanel) document.getElementById('drawerBackdrop')?.classList.add('hidden');
}

function toggleSidePanel(name) {
  const panel = document.getElementById('panel' + cap(name));
  if (panel?.classList.contains('open')) closeSidePanel(name);
  else openSidePanel(name);
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ── Featured Videos (expanded, categorized) ── */
let FEATURED_VIDEOS = [];
let librarySummary = { total: 0, cached: 0 };

/* ── Category config ── */
const CAT_CONFIG = {
  ted:    { label: 'TED演讲',  color: '#E63946' },
  learn:  { label: '英语学习', color: '#0071E3' },
  life:   { label: '生活',     color: '#FF9F0A' },
  travel: { label: '旅行',     color: '#34C759' },
  biz:    { label: '商务',     color: '#AF52DE' },
  sci:    { label: '科技',     color: '#5AC8FA' },
  recent: { label: '最近观看', color: '#6E6E73' },
};

/* ── Recent videos (localStorage) ── */
const RECENT_KEY = 'recentVideos';
function getRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
function addToRecent(meta) {
  let r = getRecent().filter(v => v.url !== meta.url);
  r.unshift({ url: meta.url, title: meta.title, platform: meta.platform,
              video_id: meta.video_id, cat: 'recent', author: '' });
  localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(0, 6)));
}
function clearRecent() {
  localStorage.removeItem(RECENT_KEY);
  document.getElementById('recentSection')?.classList.add('hidden');
}

/* ── Build a featured card ── */
function makeFeatCard(v) {
  const thumb = ytThumb(v.url);
  const cfg   = CAT_CONFIG[v.cat] || {};
  const badge = cfg.label
    ? `<span class="feat-cat-badge">${cfg.label}</span>`
    : '';
  const src = (v.platform === 'bilibili') ? 'Bilibili' : 'YouTube';
  const metaPill = v.level
    ? `<span class="feat-level">${esc(v.level)}</span>`
    : '';
  const cachePill = v.cached
    ? '<span class="feat-cache ready">已缓存</span>'
    : '<span class="feat-cache pending">待缓存</span>';
  const statsLine = v.sentences
    ? `<div class="feat-stats">${Math.max(1, Math.round((v.duration_sec || 0) / 60))} 分钟 · ${v.sentences} 句${v.wpm ? ` · 约 ${v.wpm} 词/分钟` : ''}</div>`
    : '';
  const prog = loadProgress(v.video_id);
  const practicedCount = v.video_id ? Object.keys(loadScores(v.video_id)).length : 0;
  const progressLine = prog && prog.lastIndex > 0
    ? `<div class="feat-progress">已练 ${practicedCount} 句 · 上次到第 ${prog.lastIndex + 1} 句</div>`
    : '';
  return `
    <div class="feat-card" data-url="${esc(v.url)}">
      <div class="feat-thumb-wrap">
        <img class="feat-thumb" src="${thumb}" alt="${esc(v.title)}" loading="lazy"
             onerror="this.style.opacity=0" />
        <div class="feat-play-overlay">
          <div class="feat-play-icon">▶</div>
          <span>开始练习</span>
        </div>
        ${badge}
      </div>
      <div class="feat-info">
        <div class="feat-title">${esc(v.title)}</div>
        ${statsLine}
        ${progressLine}
        <div class="feat-meta">
          <span class="feat-author">${esc(v.author || '')}</span>
          <div class="feat-meta-right">
            ${metaPill}
            ${cachePill}
            <span class="feat-source">${src}</span>
          </div>
        </div>
      </div>
    </div>`;
}

/* ── Home grid state ── */
let activeCat = 'all';

async function loadLibrary() {
  try {
    const res = await fetch('/api/library');
    const data = await res.json();
    FEATURED_VIDEOS = data.items || [];
    librarySummary = data.summary || { total: FEATURED_VIDEOS.length, cached: 0 };
  } catch (_) {
    FEATURED_VIDEOS = [];
    librarySummary = { total: 0, cached: 0 };
  }
  updateLibrarySummary();
}

function updateLibrarySummary() {
  const el = document.getElementById('librarySummary');
  if (!el) return;
  if (!librarySummary.total) {
    el.textContent = '内容库加载失败';
    return;
  }
  el.textContent = `已缓存 ${librarySummary.cached} / ${librarySummary.total}`;
}

function renderHomeGrid() {
  const grid = document.getElementById('featuredGrid');
  if (!grid) return;
  const baseList = FEATURED_VIDEOS.filter(v => v.cached);
  const effectiveBase = baseList.length ? baseList : FEATURED_VIDEOS;
  const list = activeCat === 'all'
    ? effectiveBase
    : effectiveBase.filter(v => v.cat === activeCat);
  grid.innerHTML = list.length
    ? list.map(makeFeatCard).join('')
    : '<div class="feat-empty">该分类下暂时还没有已缓存视频，稍后再来看看</div>';
}

function renderRecentSection() {
  const recent = getRecent();
  const sec  = document.getElementById('recentSection');
  const grid = document.getElementById('recentGrid');
  if (!sec || !grid) return;
  if (!recent.length) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  grid.innerHTML = recent.map(makeFeatCard).join('');
}

function renderFavHomeSection() {
  const favs = loadFavs();
  const sec  = document.getElementById('favSection');
  const grid = document.getElementById('favHomeGrid');
  if (!sec || !grid) return;
  if (!favs.length) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  grid.innerHTML = favs.map(v => makeFeatCard({ ...v, cat: 'recent' })).join('');
}

/* ── Load video from a URL (shared between home & player) ── */
function cleanUrlInput(raw) {
  // Accept share text like "【标题】 https://b23.tv/xxxx 点击观看":
  // keep just the first link (or the raw text, e.g. a bare BV/video id).
  const text = (raw || '').trim();
  const match = text.match(/https?:\/\/[^\s，。；、）)】]+/);
  return match ? match[0] : text;
}

function loadFromUrl(url) {
  url = cleanUrlInput(url);
  if (!url) return;
  document.getElementById('videoUrl').value = url;
  showPlayer(true);
  loadVideo();
}

function ytThumb(url) {
  const m = (url || '').match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([A-Za-z0-9_-]{11})/);
  return m ? `https://img.youtube.com/vi/${m[1]}/mqdefault.jpg` : '';
}

function makeVideoCard(v, attrs = '') {
  return `
    <div class="side-video-card" ${attrs} title="${esc(v.title)}">
      <img class="side-video-thumb" src="${ytThumb(v.url)}" alt="${esc(v.title)}" loading="lazy"
           onerror="this.style.visibility='hidden'" />
      <div class="side-video-info">
        <div class="side-video-title">${esc(v.title)}</div>
        <div class="side-video-tag">${esc(v.tag || (v.platform === 'bilibili' ? 'Bilibili' : 'YouTube'))}</div>
      </div>
    </div>`;
}

function renderFeaturedList() {
  const list = document.getElementById('featuredList');
  if (!list) return;
  list.innerHTML = FEATURED_VIDEOS.map((v, i) => makeVideoCard(v, `data-feat-idx="${i}"`)).join('');
}

function renderFavList() {
  const list = document.getElementById('favList');
  if (!list) return;
  const favs = loadFavs();
  if (!favs.length) {
    list.innerHTML = '<div class="fav-empty">还没有收藏的视频，<br>看完觉得好的点 ♡ 收藏吧～</div>';
    return;
  }
  list.innerHTML = favs.map((v, i) =>
    makeVideoCard(v, `data-fav-idx="${i}"`) .replace('</div>', `<button class="side-remove-btn" data-remove-idx="${i}" title="移除">✕</button></div>`)
  ).join('');
}

/* ── State ── */
let player = null;          // YouTube player instance
let platform = 'youtube';   // 'youtube' | 'bilibili'
let bilibiliVideoId = '';   // current BV number
let transcript = [];
let currentIndex = -1;
let syncTimer = null;
let segmentTimer = null;   // for single-sentence playback + auto-pause
let favorites = new Set();
let shadowTarget = null;
let recognition = null;
let isRecording = false;
let loopCount = 1;             // how many times to play sentence before recording
let autoAdvanceTimer = null;
let autoAdvanceInterval = null;
let starredSentences = {};     // { sentenceIdx: true } — persisted per video
let activeFilterChip = 'all';  // 'all' | 'starred' | 'unpracticed' | 'low'
let currentRate = 1;           // playback speed, kept in sync by setSpeed()
let loopTimer = null;          // pending "play next loop" timeout
let loopToken = 0;             // increments to cancel stale loop chains
let subtitleMode = localStorage.getItem('subtitleMode') || 'both'; // both|no-zh|no-en|blind
let compareTimer = null;       // pending A/B compare playback
let reviewSession = null;      // { items: [...], pos: n } during 复习
let pendingOpenIndex = null;   // sentence to open once a video finishes loading
let currentYoutubeId = '';     // for fallback actions (open/reload player)

// Own-voice recording (MediaRecorder) for A/B comparison with the original
let mediaRecorder = null;
let recordedChunks = [];
let myVoiceUrl = '';
let ownVoiceStream = null;     // set only when not sharing the meter stream
let recordingStartedAt = 0;
let lastRecordingSeconds = 0;
let hadOwnRecording = false;

// Audio level meter
let meterStream = null;
let meterCtx    = null;
let meterFrame  = null;

/* ── Helpers ── */
function fmt(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function esc(str) {
  if (!str) return '';
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

/* ── YouTube IFrame API ── */
window.onYouTubeIframeAPIReady = function () {};

function showYtFallback() {
  document.getElementById('ytFallback')?.classList.remove('hidden');
}
function hideYtFallback() {
  document.getElementById('ytFallback')?.classList.add('hidden');
}

function initYouTubePlayer(videoId) {
  currentYoutubeId = videoId;
  if (player) { player.destroy(); player = null; }
  document.getElementById('player').style.display = '';
  document.getElementById('bilibiliPlayer').style.display = 'none';
  document.getElementById('ytHelpBtn')?.classList.remove('hidden');

  player = new YT.Player('player', {
    videoId,
    // Default youtube.com host (NOT youtube-nocookie): the nocookie host
    // withholds cookies, so a signed-in browser still looks anonymous to
    // the embed and gets the bot check more often.
    playerVars: {
      playsinline: 1, rel: 0, modestbranding: 1,
      enablejsapi: 1, origin: window.location.origin,
    },
    events: {
      onReady() {
        startSync();
        if (shadowTarget && document.getElementById('shadowModal').classList.contains('open')) {
          playNTimes(loopCount, shadowTarget.start, shadowTarget.duration, null, shadowTarget.en);
        }
      },
      onStateChange(e) {
        if (e.data === YT.PlayerState.PLAYING) { startSync(); hideYtFallback(); }
        else { stopSync(); syncNow(); }
      },
      onError() { showYtFallback(); },
    }
  });
}

function initBilibiliPlayer(bvid) {
  bilibiliVideoId = bvid;
  document.getElementById('player').style.display = 'none';
  const iframe = document.getElementById('bilibiliPlayer');
  iframe.style.display = '';
  iframe.src = bilibiliEmbedUrl(bvid, 0, false);
  // Bilibili can't push state changes, so we rely on manual sync
  startSync();
}

function bilibiliEmbedUrl(bvid, t, autoplay) {
  return `https://player.bilibili.com/player.html?bvid=${bvid}&page=1&t=${Math.floor(t)}&autoplay=${autoplay ? 1 : 0}&danmaku=0&high_quality=1`;
}

function startSync() {
  stopSync();
  syncTimer = setInterval(syncNow, 250);
}

function stopSync() {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
}

function syncNow() {
  if (platform === 'bilibili') {
    // Bilibili can't expose currentTime to cross-origin JS; skip highlight sync
    return;
  }
  if (!player || !player.getCurrentTime) return;
  const t = player.getCurrentTime();
  let idx = -1;

  for (let i = 0; i < transcript.length; i++) {
    const { start, duration } = transcript[i];
    if (t >= start && t < start + duration) { idx = i; break; }
    if (i + 1 < transcript.length && t >= start + duration && t < transcript[i + 1].start) {
      idx = i; break;
    }
  }

  if (idx !== currentIndex) {
    currentIndex = idx;
    highlightCard(idx);
  }
}

function highlightCard(idx) {
  document.querySelectorAll('.sentence-card').forEach((card, i) => {
    if (i === idx) {
      card.classList.add('active');
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
      card.classList.remove('active');
    }
  });
}

/* ── Load video ── */
async function loadVideo() {
  const url = document.getElementById('videoUrl').value.trim();
  if (!url) return;

  const loadBtn = document.getElementById('loadBtn');
  const loading = document.getElementById('loadingState');
  const vidSec  = document.getElementById('videoSection');
  const list    = document.getElementById('sentencesList');

  loadBtn.disabled = true;
  loadBtn.textContent = '加载中…';
  loading.classList.remove('hidden');
  vidSec.classList.add('hidden');
  showSkeletons(list);

  try {
    const res  = await fetch(`/api/transcript?url=${encodeURIComponent(url)}`);
    const data = await res.json();

    if (data.error) {
      pendingOpenIndex = null;
      reviewSession = null;
      showError(data.error, list);
      return;
    }

    transcript    = data.transcript;
    platform      = data.platform || 'youtube';
    currentVideoId = data.video_id;
    practiceScores    = loadScores(data.video_id);
    starredSentences  = loadStars(data.video_id);
    activeFilterChip  = 'all';
    document.querySelectorAll('.chip').forEach(c =>
      c.classList.toggle('active', c.dataset.filter === 'all'));
    document.getElementById('filterChips')?.classList.remove('hidden');

    // Show control bar and reset speed to 1x
    document.getElementById('controlBar').classList.remove('hidden');
    document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', b.dataset.rate === '1'));
    currentRate = 1;
    cancelLoop();
    if (player && player.setPlaybackRate) player.setPlaybackRate(1);
    updateProgress();

    // Save current video meta for the favorite button
    currentVideoMeta = {
      url:      url,
      title:    data.title || data.video_id,
      platform: data.platform || 'youtube',
      video_id: data.video_id,
    };
    document.getElementById('favBtn').classList.remove('hidden');
    syncFavBtn();

    // Hide empty state
    document.getElementById('leftEmpty').classList.add('hidden');
    // Update topbar title to video name
    const topbarTitle = document.getElementById('topbarTitle');
    if (topbarTitle) topbarTitle.textContent = data.title || '语镜';

    // Persist last watched URL + add to recent history
    saveLastUrl(url);
    addToRecent(currentVideoMeta);

    // Close any open side panel when video loads
    if (activePanel) closeSidePanel(activePanel);

    vidSec.classList.remove('hidden');
    if (platform === 'bilibili') {
      initBilibiliPlayer(data.video_id);
    } else {
      initYouTubePlayer(data.video_id);
    }
    renderCards(list);
    setupResumeButton();
    if (pendingOpenIndex != null) {
      const idx = Math.min(pendingOpenIndex, transcript.length - 1);
      pendingOpenIndex = null;
      if (idx >= 0) openShadow(idx);
    }

  } catch {
    showError('网络错误，请检查连接后重试', list);
  } finally {
    loading.classList.add('hidden');
    loadBtn.disabled = false;
    loadBtn.textContent = '加载';
  }
}

function showError(msg, listEl) {
  listEl.innerHTML = `<div class="error-msg">${esc(msg)}</div>`;
}

/* ── Skeleton loading cards ── */
function showSkeletons(listEl) {
  listEl.innerHTML = Array.from({ length: 6 }, () => `
    <div class="skeleton-card">
      <div class="skel skel-s" style="margin-bottom:2px"></div>
      <div class="skel skel-l"></div>
      <div class="skel skel-m"></div>
      <div class="skel skel-xs"></div>
    </div>`).join('');
}

/* ── Search filter (delegates to unified applyFilters) ── */
function filterCards() { applyFilters(); }

/* ── TTS fallback ("朗读原音模式") ──
   When YouTube's bot check blocks the embedded player (flagged IP /
   shared proxy node), sentence audio can come from system TTS instead,
   so the practice loop still works end to end. */
let ttsMode = false;
try { ttsMode = localStorage.getItem('ttsFallback') === '1'; } catch (_) {}

function syncTtsModeBtn() {
  const btn = document.getElementById('ttsModeBtn');
  if (btn) btn.textContent = ttsMode ? '关闭朗读原音模式' : '开启朗读原音模式';
}

function speakSentence(text, onDone) {
  if (!window.speechSynthesis || !text) { if (onDone) onDone(); return; }
  window.speechSynthesis.cancel();
  const utt = new SpeechSynthesisUtterance(text);
  utt.lang = 'en-US';
  utt.rate = Math.min(1.5, Math.max(0.5, 0.95 * currentRate));
  const voice = (window.speechSynthesis.getVoices?.() || [])
    .find(v => /^en[-_]/i.test(v.lang));
  if (voice) utt.voice = voice;
  let finished = false;
  const done = () => { if (!finished) { finished = true; if (onDone) onDone(); } };
  utt.onend = done;
  utt.onerror = done;
  window.speechSynthesis.speak(utt);
}

/* ── Play sentence N times ── */
function cancelLoop() {
  loopToken++;
  if (loopTimer) { clearTimeout(loopTimer); loopTimer = null; }
  if (compareTimer) { clearTimeout(compareTimer); compareTimer = null; }
  if (ttsMode && window.speechSynthesis) window.speechSynthesis.cancel();
}

function playNTimes(n, start, duration, onDone, text) {
  cancelLoop();
  const token = loopToken;
  if (ttsMode && platform !== 'bilibili' && text) {
    const speakStep = (remaining) => {
      if (token !== loopToken) return;
      if (remaining <= 0) { if (onDone) onDone(); return; }
      speakSentence(text, () => {
        loopTimer = setTimeout(() => speakStep(remaining - 1), 350);
      });
    };
    speakStep(n);
    return;
  }
  const step = (remaining) => {
    if (token !== loopToken) return;               // superseded / cancelled
    if (remaining <= 0) { if (onDone) onDone(); return; }
    seekAndPlay(start, duration, text);
    // Wall-clock time for one pass depends on the playback rate.
    const passMs = (duration / currentRate + 0.6) * 1000;
    loopTimer = setTimeout(() => step(remaining - 1), passMs);
  };
  step(n);
}

/* ── Auto-advance after scoring ── */
function startAutoAdvance() {
  cancelAutoAdvance();
  const sentenceIdx = transcript.indexOf(shadowTarget);
  if (sentenceIdx < 0 || sentenceIdx >= transcript.length - 1) return; // no next
  const bar  = document.getElementById('autoAdvanceBar');
  const fill = document.getElementById('autoAdvanceFill');
  const text = document.getElementById('autoAdvanceText');
  bar.classList.remove('hidden');
  const totalMs = 3000;
  const startTime = Date.now();
  fill.style.width = '100%';
  autoAdvanceInterval = setInterval(() => {
    const elapsed = Date.now() - startTime;
    const remaining = Math.max(0, totalMs - elapsed);
    fill.style.width = ((remaining / totalMs) * 100) + '%';
    text.textContent = `${Math.ceil(remaining / 1000)} 秒后自动下一句`;
    if (elapsed >= totalMs) {
      cancelAutoAdvance();
      goNextSentence();
    }
  }, 50);
}

function cancelAutoAdvance() {
  if (autoAdvanceInterval) { clearInterval(autoAdvanceInterval); autoAdvanceInterval = null; }
  document.getElementById('autoAdvanceBar')?.classList.add('hidden');
}

function goNextSentence() {
  if (reviewSession) { advanceReview(); return; }
  const sentenceIdx = transcript.indexOf(shadowTarget);
  const nextIdx = sentenceIdx + 1;
  if (nextIdx < transcript.length) openShadow(nextIdx);
  else closeShadow();
}

/* ── Confetti ── */
function fireConfetti() {
  let canvas = document.getElementById('confettiCanvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'confettiCanvas';
    document.body.appendChild(canvas);
  }
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext('2d');
  const colors = ['#34C759','#0071E3','#FF9F0A','#FF3B30','#AF52DE','#5AC8FA','#FFD60A'];
  const particles = Array.from({ length: 90 }, () => ({
    x:  Math.random() * canvas.width,
    y: -10 - Math.random() * 120,
    vx: (Math.random() - 0.5) * 4,
    vy: 2 + Math.random() * 3.5,
    r: 4 + Math.random() * 5,
    color: colors[Math.floor(Math.random() * colors.length)],
    angle: Math.random() * Math.PI * 2,
    va: (Math.random() - 0.5) * 0.25,
    opacity: 1,
  }));
  let frame;
  const deadline = Date.now() + 4000;
  function animate() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    particles.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.vy += 0.07; p.angle += p.va;
      if (p.y < canvas.height + 20) alive = true;
      if (p.y > canvas.height - 80) p.opacity = Math.max(0, p.opacity - 0.025);
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.angle);
      ctx.globalAlpha = p.opacity;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 1.7);
      ctx.restore();
    });
    if (alive && Date.now() < deadline) {
      frame = requestAnimationFrame(animate);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (canvas.parentNode) canvas.remove();
    }
  }
  frame = requestAnimationFrame(animate);
}

/* ── Toast notification ── */
let toastTimer = null;
function showToast(msg, duration = 2000) {
  let el = document.getElementById('appToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appToast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

/* ── TTS word pronunciation ── */
function speakWord(text, el) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utt = new SpeechSynthesisUtterance(text.replace(/[^a-zA-Z'\-]/g, ''));
  utt.lang = 'en-US';
  utt.rate = 0.82;
  if (el) {
    document.querySelectorAll('.tts-word.speaking').forEach(w => w.classList.remove('speaking'));
    el.classList.add('speaking');
    utt.onend = () => el.classList.remove('speaking');
    utt.onerror = () => el.classList.remove('speaking');
  }
  window.speechSynthesis.speak(utt);
}

/* ── Last session persistence ── */
const LAST_URL_KEY = 'lastVideoUrl';
function saveLastUrl(url) {
  try { localStorage.setItem(LAST_URL_KEY, url); } catch (_) {}
}
function loadLastUrl() {
  try { return localStorage.getItem(LAST_URL_KEY) || ''; } catch (_) { return ''; }
}

/* ── Starred sentences (per video, localStorage) ── */
function starKey(videoId) { return `stars_${videoId}`; }
function loadStars(videoId) {
  try { return JSON.parse(localStorage.getItem(starKey(videoId)) || '{}'); }
  catch { return {}; }
}
function saveStars() {
  localStorage.setItem(starKey(currentVideoId), JSON.stringify(starredSentences));
}

/* ── Unified filter (text search + chip) ── */
function applyFilters() {
  const q = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  document.querySelectorAll('.sentence-card').forEach(card => {
    const idx  = +card.dataset.idx;
    const item = transcript[idx];
    if (!item) { card.style.display = 'none'; return; }
    const matchText = !q ||
      item.english.toLowerCase().includes(q) ||
      (item.chinese && item.chinese.toLowerCase().includes(q));
    let matchChip = true;
    if (activeFilterChip === 'starred')     matchChip = !!starredSentences[idx];
    if (activeFilterChip === 'unpracticed') matchChip = practiceScores[idx] === undefined;
    if (activeFilterChip === 'low')         matchChip = practiceScores[idx] !== undefined && practiceScores[idx] < 60;
    card.style.display = (matchText && matchChip) ? '' : 'none';
  });
}

/* ── Audio level meter ── */
async function startMeter() {
  stopMeter();
  try {
    meterStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    meterCtx    = new (window.AudioContext || window.webkitAudioContext)();
    const src   = meterCtx.createMediaStreamSource(meterStream);
    const analyser = meterCtx.createAnalyser();
    analyser.fftSize = 128;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const fill = document.getElementById('audioMeterFill');
    const bar  = document.getElementById('audioMeter');
    if (bar) bar.classList.remove('hidden');
    const tick = () => {
      analyser.getByteFrequencyData(data);
      const avg = data.reduce((s, v) => s + v, 0) / data.length;
      const pct = Math.min(100, (avg / 80) * 100);
      if (fill) fill.style.width = pct + '%';
      meterFrame = requestAnimationFrame(tick);
    };
    tick();
  } catch (_) { /* mic already in use or denied — degrade gracefully */ }
}

function stopMeter() {
  if (meterFrame) { cancelAnimationFrame(meterFrame); meterFrame = null; }
  if (meterCtx)   { meterCtx.close().catch(() => {}); meterCtx = null; }
  if (meterStream){ meterStream.getTracks().forEach(t => t.stop()); meterStream = null; }
  const bar = document.getElementById('audioMeter');
  if (bar) {
    document.getElementById('audioMeterFill').style.width = '0%';
    bar.classList.add('hidden');
  }
}

/* ── Modal sentence position + navigation ── */
function updateSentencePos(idx) {
  const pos  = document.getElementById('sentencePos');
  const prev = document.getElementById('prevSentenceBtn');
  const next = document.getElementById('nextSentenceNavBtn');
  if (pos)  pos.textContent = `${idx + 1} / ${transcript.length}`;
  if (prev) prev.disabled = idx <= 0;
  if (next) next.disabled = idx >= transcript.length - 1;
}

/* ── Render sentence cards ── */
function renderCards(listEl) {
  listEl.innerHTML = '';

  transcript.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'sentence-card';
    card.dataset.idx = idx;

    const best = practiceScores[idx];
    const badgeHtml = best !== undefined
      ? `<span class="score-badge ${best >= 80 ? 'good' : best >= 55 ? 'ok' : 'poor'}">${best}分</span>`
      : '';

    card.innerHTML = `
      <div class="card-head">
        <span class="ts"><span class="card-num">${idx + 1}</span>${fmt(item.start)}</span>
        <div style="display:flex;align-items:center;gap:6px">
          ${badgeHtml}
          <button class="star-btn ${starredSentences[idx] ? 'starred' : ''}" data-idx="${idx}" title="收藏">${starredSentences[idx] ? '★' : '☆'}</button>
        </div>
      </div>
      <div class="en-text">${esc(item.english)}</div>
      <div class="zh-text">${esc(item.chinese) || '<em style="color:#ccc">翻译加载中…</em>'}</div>
      <div class="card-btns">
        <button class="btn-card-listen" data-idx="${idx}">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>
          听原音
        </button>
        <button class="btn-card-shadow" data-idx="${idx}">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 15c1.66 0 3-1.34 3-3V6c0-1.66-1.34-3-3-3S9 4.34 9 6v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 15 6.7 12H5c0 3.42 2.72 6.23 6 6.72V22h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>
          跟读
        </button>
      </div>`;

    // Stagger entrance animation for the first 20 cards
    if (idx < 20) {
      card.style.animation = `cardEnter .35s ${idx * 40}ms both cubic-bezier(.4,0,.2,1)`;
    }

    card.addEventListener('click', e => {
      if (e.target.closest('button')) return;
      jumpToSentence(idx);
    });

    listEl.appendChild(card);
  });

  // Keyboard hint at bottom
  const hint = document.createElement('div');
  hint.className = 'kbd-hint';
  hint.textContent = '空格播放/暂停 · ← → 切换句子 · S 跟读';
  listEl.appendChild(hint);

  // Event delegation for card buttons — bind ONCE. renderCards runs on
  // every video load; re-binding would stack listeners so one tap on the
  // star button toggles it several times and looks broken.
  if (listEl.dataset.delegated) return;
  listEl.dataset.delegated = '1';
  listEl.addEventListener('click', e => {
    const listenBtn = e.target.closest('.btn-card-listen');
    const shadowBtn = e.target.closest('.btn-card-shadow');
    const starBtn   = e.target.closest('.star-btn');
    if (listenBtn) { const s = transcript[+listenBtn.dataset.idx]; seekAndPlay(s.start, s.duration, s.en); }
    if (shadowBtn) openShadow(+shadowBtn.dataset.idx);
    if (starBtn)   toggleStar(+starBtn.dataset.idx, starBtn);
  });
}

/* ── Jump to sentence by index ── */
function jumpToSentence(idx) {
  if (idx < 0 || idx >= transcript.length) return;
  currentIndex = idx;
  saveProgress(idx);
  highlightCard(idx);
  const s = transcript[idx];
  seekAndPlay(s.start, s.duration, s.en);
}

/* Cancel any pending single-sentence timer */
function clearSegmentTimer() {
  // segmentTimer may be a timeout (Bilibili) or an interval (YouTube);
  // clearing both ways is safe since browsers share one timer pool.
  if (segmentTimer) {
    clearTimeout(segmentTimer);
    clearInterval(segmentTimer);
    segmentTimer = null;
  }
}

/**
 * Seek to `start` and play.
 * If `duration` is provided, pause automatically after that many seconds.
 */
function seekAndPlay(start, duration, text) {
  clearSegmentTimer();

  if (ttsMode && platform !== 'bilibili' && text) {
    speakSentence(text);
    return;
  }

  if (platform === 'bilibili') {
    // Reload iframe with new timestamp + autoplay
    const iframe = document.getElementById('bilibiliPlayer');
    iframe.src = bilibiliEmbedUrl(bilibiliVideoId, start, true);
    if (duration > 0) {
      segmentTimer = setTimeout(() => {
        try {
          iframe.contentWindow.postMessage(
            JSON.stringify({ type: 'pause' }), '*'
          );
        } catch (_) {}
        segmentTimer = null;
      }, (duration + 0.3) * 1000);
    }
    return;
  }

  // YouTube: poll the player's clock and pause at the sentence end.
  // A fixed setTimeout(duration) breaks at any speed != 1x (0.5x would
  // cut the sentence in half, 1.5x would run into the next sentence),
  // and seek/buffering latency makes wall-clock timing drift anyway.
  if (!player || !player.seekTo) return;
  // Small lead-in/tail padding: caption timings are approximate, and
  // clipping the first/last syllable hurts more than a breath of pause.
  player.seekTo(Math.max(0, start - 0.08), true);
  player.playVideo();
  if (duration > 0) {
    const end = start + duration + 0.35;
    const startedAt = Date.now();
    const safetyMs = (duration / currentRate + 8) * 1000;
    segmentTimer = setInterval(() => {
      if (!player || !player.getCurrentTime) { clearSegmentTimer(); return; }
      const t = player.getCurrentTime();
      const elapsed = Date.now() - startedAt;
      // Ignore the first moments: currentTime may still show the
      // pre-seek position, which could already be past `end`.
      const reachedEnd = elapsed > 500 && t >= start - 0.5 && t >= end - 0.05;
      if (reachedEnd || elapsed > safetyMs) {
        player.pauseVideo();
        clearSegmentTimer();
      }
    }, 100);
  }
}

function toggleStar(idx, btn) {
  if (starredSentences[idx]) {
    delete starredSentences[idx];
    btn.textContent = '☆';
    btn.classList.remove('starred');
  } else {
    starredSentences[idx] = true;
    btn.textContent = '★';
    btn.classList.add('starred');
  }
  saveStars();
  // Re-apply filters so starred chip updates live
  if (activeFilterChip !== 'all') applyFilters();
}

/* ── Shadowing Modal ── */
function openShadow(idx) {
  shadowTarget = transcript[idx];

  // Render English text with per-word TTS spans
  const words = shadowTarget.english.trim().split(/(\s+)/);
  document.getElementById('modalEnglish').innerHTML = words
    .map(chunk => chunk.match(/^\s+$/)
      ? chunk
      : `<span class="tts-word">${esc(chunk)}</span>`)
    .join('');
  document.getElementById('modalChinese').textContent = shadowTarget.chinese;
  document.getElementById('resultBox').classList.add('hidden');
  document.getElementById('recordStatus').textContent = '';
  resetRecordBtn();

  // On desktop, pin the overlay to the right column so it stays in that 1/3 area
  const overlay  = document.getElementById('shadowModal');
  const rightCol = document.querySelector('.right-col');
  if (window.innerWidth > 768 && rightCol) {
    const r = rightCol.getBoundingClientRect();
    overlay.style.left   = r.left + 'px';
    overlay.style.width  = r.width + 'px';
    overlay.style.top    = '0';
    overlay.style.height = '100%';
    overlay.classList.add('desktop-modal');
  } else {
    overlay.style.cssText = '';
    overlay.classList.remove('desktop-modal');
  }

  updateSentencePos(idx);
  saveProgress(idx);
  const nextBtn = document.getElementById('nextBtn');
  if (nextBtn) {
    nextBtn.textContent = reviewSession
      ? `下一条复习（${reviewSession.pos + 1}/${reviewSession.items.length}）→`
      : '下一句 →';
  }
  cancelAutoAdvance();
  resetMyVoice();
  applySubtitleMode();
  overlay.classList.add('open');
  playNTimes(loopCount, shadowTarget.start, shadowTarget.duration, null, shadowTarget.en);
}

function closeShadow() {
  cancelAutoAdvance();
  cancelLoop();
  reviewSession = null;   // closing the modal ends any review session
  const overlay = document.getElementById('shadowModal');
  overlay.classList.remove('open', 'desktop-modal');
  overlay.style.cssText = '';
  // Discard any in-flight recording instead of scoring into a closed modal.
  recordingActive = false;
  clearRecordTimers();
  killRecognition();
  stopOwnVoiceRecording(true);
  stopMeter();
  isRecording = false;
  resetRecordBtn();
  shadowTarget = null;
}

/* ── Subtitle display modes: 双语 / 遮中文 / 遮英文 / 盲跟 ── */
function applySubtitleMode() {
  const en = document.getElementById('modalEnglish');
  const zh = document.getElementById('modalChinese');
  const hint = document.getElementById('ttsHint');
  if (!en || !zh) return;
  en.classList.toggle('sub-hidden', subtitleMode === 'no-en' || subtitleMode === 'blind');
  zh.classList.toggle('sub-hidden', subtitleMode === 'no-zh' || subtitleMode === 'blind');
  en.classList.remove('peeked');
  zh.classList.remove('peeked');
  document.querySelectorAll('.submode-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.submode === subtitleMode));
  if (hint) {
    hint.textContent = subtitleMode === 'both'
      ? '点击单词听发音'
      : '先盲跟，卡住时点击模糊处偷看一眼';
  }
}

function setSubtitleMode(mode) {
  subtitleMode = mode;
  try { localStorage.setItem('subtitleMode', mode); } catch (_) {}
  applySubtitleMode();
}

function listenAgain() {
  if (shadowTarget) playNTimes(loopCount, shadowTarget.start, shadowTarget.duration, null, shadowTarget.en);
}

/* ── Recording & Speech Recognition ── */

// recordingActive: user's intent — true = keep recording, false = stop & score
let recordingActive = false;
let accumulatedText = '';   // text collected across all auto-restart cycles
let srClass = null;         // cached SR constructor
let autoStopTimer = null;   // fires after MAX_RECORD_SECONDS to auto-stop
let countdownTimer = null;  // updates the status bar every second
const MAX_RECORD_SECONDS = 60;

function resetRecordBtn() {
  const btn = document.getElementById('recordBtn');
  btn.className = 'btn-record';
  btn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 15c1.66 0 3-1.34 3-3V6c0-1.66-1.34-3-3-3S9 4.34 9 6v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 15 6.7 12H5c0 3.42 2.72 6.23 6 6.72V22h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>
    开始跟读`;
}

function killRecognition() {
  // Silence all callbacks then abort so nothing stale fires
  if (recognition) {
    recognition.onstart  = null;
    recognition.onresult = null;
    recognition.onerror  = null;
    recognition.onend    = null;
    try { recognition.abort(); } catch (_) {}
    recognition = null;
  }
}

function clearRecordTimers() {
  if (autoStopTimer)  { clearTimeout(autoStopTimer);   autoStopTimer  = null; }
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
}

/* ── Own-voice recording for A/B comparison ──
   Runs alongside speech recognition when available, and is the fallback
   on browsers without it (e.g. iPhone Safari): record, then compare
   against the original and self-assess. */
async function startOwnVoiceRecording() {
  resetMyVoice();
  if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return;
  try {
    let stream = meterStream;
    if (!stream || !stream.active) {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      ownVoiceStream = stream;
    }
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = e => {
      if (e.data && e.data.size) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      if (ownVoiceStream) {
        ownVoiceStream.getTracks().forEach(t => t.stop());
        ownVoiceStream = null;
      }
      if (recordedChunks.length) {
        myVoiceUrl = URL.createObjectURL(
          new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'audio/webm' }));
        showVoiceCompare();
      }
      mediaRecorder = null;
    };
    mediaRecorder.start();
    hadOwnRecording = true;
  } catch (_) {
    mediaRecorder = null;   // degrade to recognition-only
  }
}

function stopOwnVoiceRecording(discard = false) {
  if (recordingStartedAt) {
    lastRecordingSeconds = (Date.now() - recordingStartedAt) / 1000;
    recordingStartedAt = 0;
  }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    if (discard) {
      mediaRecorder.ondataavailable = null;
      mediaRecorder.onstop = () => {
        if (ownVoiceStream) {
          ownVoiceStream.getTracks().forEach(t => t.stop());
          ownVoiceStream = null;
        }
        mediaRecorder = null;
      };
    }
    try { mediaRecorder.stop(); } catch (_) {}
  }
}

function resetMyVoice() {
  if (myVoiceUrl) { URL.revokeObjectURL(myVoiceUrl); myVoiceUrl = ''; }
  hadOwnRecording = false;
  lastRecordingSeconds = 0;
  const box = document.getElementById('voiceCompare');
  if (box) box.classList.add('hidden');
  const audio = document.getElementById('myVoiceAudio');
  if (audio) { audio.pause(); audio.removeAttribute('src'); }
}

function showVoiceCompare() {
  if (!myVoiceUrl) return;
  const box = document.getElementById('voiceCompare');
  const audio = document.getElementById('myVoiceAudio');
  if (!box || !audio) return;
  if (audio.src !== myVoiceUrl) audio.src = myVoiceUrl;
  box.classList.remove('hidden');
}

function showRecordingOnlyResult() {
  const scoreEl = document.getElementById('scoreText');
  scoreEl.className = 'score-text ok';
  scoreEl.textContent = '录好了';
  document.getElementById('scoreDetail').textContent =
    '此浏览器不支持语音识别评分，听听原音和你的录音，差距最明显的地方就是下一次的重点。';
  document.getElementById('wordComp').innerHTML = '';
  document.getElementById('userSaid').textContent = '';
  document.getElementById('resultBox').classList.remove('hidden');
  document.getElementById('recordStatus').textContent = '';
  showVoiceCompare();
  recordPracticeLog();
  renderStats();
}

function playMine() {
  const audio = document.getElementById('myVoiceAudio');
  if (audio && myVoiceUrl) { audio.currentTime = 0; audio.play().catch(() => {}); }
}

function playCompare() {
  if (!shadowTarget) return;
  cancelLoop();
  playNTimes(1, shadowTarget.start, shadowTarget.duration, null, shadowTarget.en);
  const waitMs = (shadowTarget.duration / currentRate + 0.5) * 1000;
  compareTimer = setTimeout(playMine, waitMs);
}

function toggleRecord() {
  if (isRecording) { stopRecording(); return; }

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = !!window.MediaRecorder && !!navigator.mediaDevices?.getUserMedia;
  if (!SR && !canRecord) {
    document.getElementById('recordStatus').textContent =
      '您的浏览器不支持录音和语音识别，请使用 Chrome 或新版 Safari';
    return;
  }
  srClass = SR || null;   // null = record-only mode (compare & self-assess)

  const btn    = document.getElementById('recordBtn');
  const status = document.getElementById('recordStatus');

  // Fully kill previous session
  recordingActive = false;
  killRecognition();
  accumulatedText = '';

  // Pause video so it doesn't feed into the mic
  cancelLoop();
  clearSegmentTimer();
  if (platform === 'bilibili') {
    try {
      const iframe = document.getElementById('bilibiliPlayer');
      iframe.contentWindow.postMessage(JSON.stringify({ type: 'pause' }), '*');
    } catch (_) {}
  } else if (player && player.pauseVideo) {
    player.pauseVideo();
  }

  // 3-second countdown
  let count = 3;
  status.textContent = `${count} 秒后开始录音…`;
  btn.disabled = true;

  const cd = setInterval(() => {
    count--;
    if (count > 0) {
      status.textContent = `${count} 秒后开始录音…`;
    } else {
      clearInterval(cd);
      btn.disabled = false;
      // Modal may have been closed during the countdown.
      if (!shadowTarget || !document.getElementById('shadowModal').classList.contains('open')) return;
      recordingActive = true;          // set BEFORE spawning

      // Auto-stop after MAX_RECORD_SECONDS
      clearRecordTimers();
      let remaining = MAX_RECORD_SECONDS;
      autoStopTimer = setTimeout(() => {
        if (recordingActive) stopRecording();
      }, MAX_RECORD_SECONDS * 1000);

      // Countdown display in status bar
      countdownTimer = setInterval(() => {
        remaining--;
        if (remaining <= 0) { clearInterval(countdownTimer); countdownTimer = null; }
        else if (recordingActive) {
          status.textContent = `录音中… 剩余 ${remaining}s（读完后点停止录音）`;
        }
      }, 1000);

      recordingStartedAt = Date.now();
      startMeter().then(() => startOwnVoiceRecording());
      if (srClass) {
        setTimeout(() => spawnRec(btn, status), 200);
      } else {
        isRecording = true;
        btn.className = 'btn-record recording';
        btn.innerHTML = `
          <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
          停止录音`;
        status.textContent = '录音中…读完后点停止录音';
      }
    }
  }, 1000);
}

/**
 * Spawn one SpeechRecognition instance.
 *
 * Chrome's Web Speech API has an internal hard limit of ~10 seconds per
 * session. We cannot prevent it from firing onend. Instead we PROACTIVELY
 * call rec.stop() after 7 seconds (before Chrome's limit), which gives us
 * full control of the restart timing. The gap between stop and the next
 * start is ~100 ms — almost nothing.
 *
 * Text is accumulated across restarts in accumulatedText.
 */
const PROACTIVE_RESTART_MS = 7000;   // restart every 7 s to beat Chrome's ~10 s limit

function spawnRec(btn, status) {
  if (!recordingActive) return;

  const rec = new srClass();
  recognition = rec;
  rec.lang = 'en-US';
  rec.continuous = false;      // false is more reliable for short sessions
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  let proactiveTimer = null;   // fires at 7 s to proactively restart

  rec.onstart = () => {
    isRecording = true;
    btn.className = 'btn-record recording';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
      停止录音`;

    // Schedule proactive stop before Chrome's internal timeout
    proactiveTimer = setTimeout(() => {
      if (recordingActive && recognition === rec) {
        try { rec.stop(); } catch (_) {}
        // onend will restart us
      }
    }, PROACTIVE_RESTART_MS);
  };

  rec.onresult = e => {
    if (!recordingActive) return;
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) {
        accumulatedText += e.results[i][0].transcript + ' ';
      } else {
        interim += e.results[i][0].transcript;
      }
    }
    if (interim) status.textContent = `识别中：${interim}`;
  };

  rec.onerror = e => {
    clearTimeout(proactiveTimer);
    if (e.error === 'no-speech' || e.error === 'aborted') return; // non-fatal
    recordingActive = false;
    isRecording = false;
    clearRecordTimers();
    stopOwnVoiceRecording();
    setTimeout(stopMeter, 300);
    resetRecordBtn();
    const msgs = {
      'not-allowed':   '请在浏览器设置中允许麦克风权限后重试',
      'network':       '网络错误，语音识别需要联网',
      'audio-capture': '未检测到麦克风，请检查设备',
    };
    status.textContent = msgs[e.error] || `识别出错：${e.error}`;
  };

  rec.onend = () => {
    clearTimeout(proactiveTimer);
    if (recordingActive) {
      // Chrome's audio pipeline can get "stuck" on macOS after the first session
      // ends — subsequent start() calls succeed visually but capture no audio.
      // Fix: briefly acquire then immediately release the mic via getUserMedia to
      // force Chrome to fully reset its internal audio stack, then restart.
      status.textContent = '重新连接麦克风…';
      navigator.mediaDevices.getUserMedia({ audio: true })
        .then(stream => {
          stream.getTracks().forEach(t => t.stop()); // release immediately
          setTimeout(() => spawnRec(btn, status), 200);
        })
        .catch(() => {
          // getUserMedia failed (permission revoked?) — retry anyway
          setTimeout(() => spawnRec(btn, status), 300);
        });
    } else {
      // User pressed stop (or 60 s timer fired) — finalize and score
      isRecording = false;
      resetRecordBtn();
      const text = accumulatedText.trim();
      if (text) showResult(text);
      else if (hadOwnRecording) showRecordingOnlyResult();
      else status.textContent = '未识别到内容，请再试一次';
    }
  };

  try {
    rec.start();
  } catch (_) {
    // start() threw (e.g. called too soon) — back off and retry
    if (recordingActive) setTimeout(() => spawnRec(btn, status), 300);
  }
}

function stopRecording() {
  const wasRecording = recordingActive || isRecording;
  recordingActive = false;          // onend will see this and finalize
  clearRecordTimers();
  stopOwnVoiceRecording();
  // Give MediaRecorder a beat to flush before the meter stream stops.
  setTimeout(stopMeter, 300);
  if (recognition) {
    try { recognition.stop(); } catch (_) {}
    // Do NOT null callbacks here — onend must fire to show the result
  } else if (wasRecording && shadowTarget) {
    showRecordingOnlyResult();
  }
  isRecording = false;
  resetRecordBtn();
}

/* ── Scoring ──
   Browser speech recognition + word-level alignment. This measures
   "did the recogniser hear the right words", not pronunciation quality,
   so the UI calls it 语音识别评分 rather than AI pronunciation scoring. */

const CONTRACTIONS = {
  "can't": 'can not', "won't": 'will not', "shan't": 'shall not',
  "ain't": 'is not', "let's": 'let us', "gonna": 'going to',
  "wanna": 'want to', "gotta": 'got to', "kinda": 'kind of',
};

const NUMBER_WORDS = ['zero','one','two','three','four','five','six','seven',
  'eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen',
  'sixteen','seventeen','eighteen','nineteen'];
const TENS_WORDS = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];

function numberToWords(n) {
  if (n < 20) return NUMBER_WORDS[n];
  if (n < 100) return TENS_WORDS[Math.floor(n / 10)] + (n % 10 ? ' ' + NUMBER_WORDS[n % 10] : '');
  if (n < 1000) return NUMBER_WORDS[Math.floor(n / 100)] + ' hundred' +
    (n % 100 ? ' ' + numberToWords(n % 100) : '');
  return String(n);
}

function expandToken(token) {
  if (CONTRACTIONS[token]) return CONTRACTIONS[token].split(' ');
  if (/^\d+$/.test(token)) return numberToWords(parseInt(token, 10)).split(' ');
  const suffixes = [["n't", 'not'], ["'re", 'are'], ["'ve", 'have'],
                    ["'ll", 'will'], ["'d", 'would'], ["'m", 'am'], ["'s", 'is']];
  for (const [suffix, word] of suffixes) {
    if (token.endsWith(suffix) && token.length > suffix.length) {
      return [token.slice(0, -suffix.length), word];
    }
  }
  return [token.replace(/'/g, '')];
}

function normaliseWords(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
    .flatMap(expandToken)
    .filter(Boolean);
}

/* Edit-distance alignment: each op is correct / missing (target word not
   said) / sub (said a different word) / extra (said an extra word). */
function alignWords(target, user) {
  const m = target.length, n = user.length;
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      // Substitution costs a bit more than 1 so the alignment prefers
      // "missing + correct" over a cascade of substitutions when tied.
      dp[i][j] = target[i - 1] === user[j - 1]
        ? dp[i - 1][j - 1]
        : Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + 1.4);
    }
  }
  const ops = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && target[i - 1] === user[j - 1]) {
      ops.push({ type: 'correct', target: target[i - 1] }); i--; j--;
    } else if (i > 0 && j > 0 && Math.abs(dp[i][j] - (dp[i - 1][j - 1] + 1.4)) < 1e-9) {
      ops.push({ type: 'sub', target: target[i - 1], user: user[j - 1] }); i--; j--;
    } else if (j > 0 && (i === 0 || Math.abs(dp[i][j] - (dp[i][j - 1] + 1)) < 1e-9)) {
      ops.push({ type: 'extra', user: user[j - 1] }); j--;
    } else {
      ops.push({ type: 'missing', target: target[i - 1] }); i--;
    }
  }
  return ops.reverse();
}

function showResult(userText) {
  const targetWords = normaliseWords(shadowTarget.english);
  const userWords   = normaliseWords(userText);
  const ops = alignWords(targetWords, userWords);

  const count = type => ops.filter(o => o.type === type).length;
  const correct = count('correct');
  // F1 of precision/recall: extra words hurt too, not just missing ones.
  const precision = userWords.length ? correct / userWords.length : 0;
  const recall    = targetWords.length ? correct / targetWords.length : 0;
  const score = (precision + recall)
    ? Math.round(100 * 2 * precision * recall / (precision + recall))
    : 0;

  const scoreEl = document.getElementById('scoreText');
  const verdict = score >= 80 ? '太棒了' : score >= 55 ? '不错，继续' : '再练练';
  scoreEl.className = 'score-text ' + (score >= 80 ? 'good' : score >= 55 ? 'ok' : 'poor');
  if (navigator.vibrate) navigator.vibrate(score >= 80 ? [12, 40, 12] : 12);
  const t0 = performance.now();
  const tick = now => {
    const k = Math.min((now - t0) / 650, 1);
    const shown = Math.round(score * (1 - Math.pow(1 - k, 3)));
    scoreEl.textContent = `${shown} 分 · ${verdict}`;
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // Detail line: what went wrong + speaking-rate comparison.
  const detail = [`读对 ${correct}/${targetWords.length}`];
  if (count('missing')) detail.push(`漏读 ${count('missing')}`);
  if (count('sub'))     detail.push(`读错 ${count('sub')}`);
  if (count('extra'))   detail.push(`多读 ${count('extra')}`);
  if (shadowTarget.duration > 0 && targetWords.length) {
    const origWpm = Math.round(targetWords.length / (shadowTarget.duration / 60));
    if (lastRecordingSeconds > 1 && userWords.length) {
      const myWpm = Math.round(userWords.length / (lastRecordingSeconds / 60));
      detail.push(`语速 你约 ${myWpm} / 原音 ${origWpm} 词/分钟`);
    } else {
      detail.push(`原音语速 ${origWpm} 词/分钟`);
    }
  }
  document.getElementById('scoreDetail').textContent = detail.join(' · ');

  document.getElementById('wordComp').innerHTML = ops.map(op => {
    if (op.type === 'correct') return `<span class="w-correct">${esc(op.target)}</span>`;
    if (op.type === 'missing') return `<span class="w-missing">${esc(op.target)}</span>`;
    if (op.type === 'sub') return `<span class="w-wrong" title="你读：${esc(op.user)}">${esc(op.target)}</span>`;
    return `<span class="w-extra" title="多读的词">+${esc(op.user)}</span>`;
  }).join(' ');

  document.getElementById('userSaid').textContent = `你说的：${userText}`;
  document.getElementById('resultBox').classList.remove('hidden');
  document.getElementById('recordStatus').textContent = '';
  showVoiceCompare();

  // Persist score + feed review queue / streak / weak words
  const sentenceIdx = transcript.indexOf(shadowTarget);
  if (sentenceIdx >= 0) saveScore(sentenceIdx, score);
  recordScoredAttempt(score, ops);

  // Celebrate high scores
  if (score >= 80) fireConfetti();

  // Auto-advance only when the sentence is basically nailed; otherwise
  // stay put so the learner repeats the weak sentence (the point of
  // shadowing) instead of being carried to the next one.
  if (score >= 80) startAutoAdvance();
  else cancelAutoAdvance();
}

/* ── Speed control ── */
function setSpeed(rate) {
  currentRate = rate;
  if (player && player.setPlaybackRate) player.setPlaybackRate(rate);
  document.querySelectorAll('.speed-btn').forEach(b => {
    b.classList.toggle('active', parseFloat(b.dataset.rate) === rate);
  });
}

/* ── DOM ready ── */
document.addEventListener('DOMContentLoaded', () => {

  // ── PWA: installable + offline shell ──
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/static/sw.js').catch(() => {});
  }

  // ── Reveal-on-scroll for home sections ──
  const revealIO = ('IntersectionObserver' in window)
    ? new IntersectionObserver(entries => {
        entries.forEach(e => {
          if (e.isIntersecting) { e.target.classList.add('revealed'); revealIO.unobserve(e.target); }
        });
      }, { threshold: 0.08 })
    : null;
  window.__observeReveals = () => {
    document.querySelectorAll('.home-section, .feat-card, .hero-feature').forEach(el => {
      if (!el.classList.contains('reveal')) {
        el.classList.add('reveal');
        if (revealIO) revealIO.observe(el); else el.classList.add('revealed');
      }
    });
  };

  // ── Page init: start on home ──
  history.replaceState({ page: 'home' }, '', location.pathname);
  showHome();
  window.addEventListener('resize', syncViewportMode);
  window.addEventListener('popstate', e => {
    if (e.state?.page === 'player') {
      showPlayer(false);
    } else {
      showHome();
    }
  });

  // ── Home page: URL input ──
  const homeInput = document.getElementById('homeUrlInput');
  const homeBtn   = document.getElementById('homeLoadBtn');
  if (homeBtn)   homeBtn.addEventListener('click',  () => loadFromUrl(homeInput?.value.trim()));
  if (homeInput) homeInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') loadFromUrl(homeInput.value.trim());
  });

  // ── Home page: category tabs ──
  document.getElementById('catTabs')?.addEventListener('click', e => {
    const tab = e.target.closest('.cat-tab');
    if (!tab) return;
    activeCat = tab.dataset.cat;
    document.querySelectorAll('.cat-tab').forEach(t =>
      t.classList.toggle('active', t === tab));
    renderHomeGrid();
  });

  // ── Home page: featured grid click ──
  document.getElementById('featuredGrid')?.addEventListener('click', e => {
    const card = e.target.closest('.feat-card');
    if (card) loadFromUrl(card.dataset.url);
  });

  // ── Home page: recent grid click ──
  document.getElementById('recentGrid')?.addEventListener('click', e => {
    const card = e.target.closest('.feat-card');
    if (card) loadFromUrl(card.dataset.url);
  });

  // ── Home page: fav home grid click ──
  document.getElementById('favHomeGrid')?.addEventListener('click', e => {
    const card = e.target.closest('.feat-card');
    if (card) loadFromUrl(card.dataset.url);
  });

  // ── Home page: clear recent ──
  document.getElementById('clearRecentBtn')?.addEventListener('click', clearRecent);

  // Home: start review + weak-word pronunciation
  document.getElementById('startReviewBtn')?.addEventListener('click', startReview);
  document.getElementById('weakWords')?.addEventListener('click', e => {
    const chip = e.target.closest('.weak-chip');
    if (chip) speakWord(chip.dataset.word, chip);
  });

  // YouTube sign-in / bot-check fallback actions
  document.getElementById('ytHelpBtn')?.addEventListener('click', () => {
    document.getElementById('ytFallback')?.classList.toggle('hidden');
  });
  document.getElementById('copySiteBtn')?.addEventListener('click', async () => {
    const url = window.location.origin + '/';
    try {
      await navigator.clipboard.writeText(url);
      showToast('链接已复制，去 Safari 或 Chrome 粘贴打开');
    } catch (_) {
      showToast('复制失败，请手动复制地址栏链接');
    }
  });
  document.getElementById('openYtBtn')?.addEventListener('click', () => {
    if (currentYoutubeId) {
      window.open(`https://www.youtube.com/watch?v=${currentYoutubeId}`, '_blank');
    }
  });
  document.getElementById('reloadPlayerBtn')?.addEventListener('click', () => {
    if (currentYoutubeId) initYouTubePlayer(currentYoutubeId);
  });
  syncTtsModeBtn();
  document.getElementById('ttsModeBtn')?.addEventListener('click', () => {
    ttsMode = !ttsMode;
    try { localStorage.setItem('ttsFallback', ttsMode ? '1' : '0'); } catch (_) {}
    syncTtsModeBtn();
    if (!ttsMode && window.speechSynthesis) window.speechSynthesis.cancel();
    showToast(ttsMode
      ? '朗读原音模式已开启：听原音将用系统朗读代替视频声音'
      : '朗读原音模式已关闭，恢复视频原音');
  });

  // Player: resume from last position
  document.getElementById('resumeBtn')?.addEventListener('click', e => {
    const idx = +e.currentTarget.dataset.idx;
    if (Number.isInteger(idx)) {
      jumpToSentence(idx);
      openShadow(idx);
    }
  });

  // Player: back button
  document.getElementById('backBtn').addEventListener('click', () => {
    if (history.state?.page === 'player') history.back();
    else showHome();
  });

  // ── Side drawer tab buttons ──
  document.querySelectorAll('.side-tab').forEach(btn => {
    btn.addEventListener('click', () => toggleSidePanel(btn.dataset.panel));
  });
  // Close buttons inside panels
  document.querySelectorAll('.side-panel-close').forEach(btn => {
    btn.addEventListener('click', () => closeSidePanel(btn.dataset.panel));
  });
  // Backdrop closes all panels
  document.getElementById('drawerBackdrop')?.addEventListener('click', () => {
    if (activePanel) closeSidePanel(activePanel);
  });

  // Click on favorites cards / remove buttons
  document.getElementById('favList')?.addEventListener('click', e => {
    const removeBtn = e.target.closest('.side-remove-btn');
    if (removeBtn) {
      e.stopPropagation();
      let favs = loadFavs();
      favs.splice(+removeBtn.dataset.removeIdx, 1);
      saveFavs(favs);
      syncFavBtn();
      renderFavList();
      return;
    }
    const card = e.target.closest('[data-fav-idx]');
    if (!card) return;
    const v = loadFavs()[+card.dataset.favIdx];
    if (!v) return;
    document.getElementById('videoUrl').value = v.url;
    closeSidePanel('favs');
    loadVideo();
  });

  // Favorite (heart) button in topbar
  document.getElementById('favBtn').addEventListener('click', toggleFav);

  // Speed buttons
  document.querySelectorAll('.speed-btn').forEach(btn => {
    btn.addEventListener('click', () => setSpeed(parseFloat(btn.dataset.rate)));
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    // Don't hijack input fields
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    // Don't hijack when modal is open
    const modalOpen = document.getElementById('shadowModal').classList.contains('open');

    if (!modalOpen) {
      if (e.code === 'Space') {
        e.preventDefault();
        if (transcript.length === 0) return;
        if (platform === 'youtube' && player) {
          const state = player.getPlayerState?.();
          if (state === YT.PlayerState.PLAYING) player.pauseVideo();
          else if (currentIndex >= 0) jumpToSentence(currentIndex);
          else jumpToSentence(0);
        }
      }
      if ((e.key === 'ArrowRight' || e.key === 'l') && transcript.length) {
        e.preventDefault();
        jumpToSentence(Math.min(transcript.length - 1, (currentIndex < 0 ? 0 : currentIndex) + 1));
      }
      if ((e.key === 'ArrowLeft' || e.key === 'j') && transcript.length) {
        e.preventDefault();
        jumpToSentence(Math.max(0, (currentIndex < 0 ? 0 : currentIndex) - 1));
      }
      if (e.key === 's' && transcript.length && currentIndex >= 0) {
        openShadow(currentIndex);
      }
    }
  });

  // Load button (hidden in player, but kept for compatibility)
  document.getElementById('loadBtn')?.addEventListener('click', loadVideo);
  document.getElementById('videoUrl')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') loadVideo();
  });

  // Modal controls
  document.getElementById('closeModal').addEventListener('click', closeShadow);
  document.getElementById('listenAgainBtn').addEventListener('click', listenAgain);
  document.getElementById('recordBtn').addEventListener('click', toggleRecord);
  document.getElementById('retryBtn').addEventListener('click', () => {
    cancelAutoAdvance();
    cancelLoop();
    resetMyVoice();
    document.getElementById('resultBox').classList.add('hidden');
    document.getElementById('recordStatus').textContent = '';
  });
  document.getElementById('nextBtn').addEventListener('click', () => {
    cancelAutoAdvance();
    goNextSentence();
  });
  document.getElementById('cancelAdvance').addEventListener('click', cancelAutoAdvance);

  // Loop control buttons
  document.querySelectorAll('.loop-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      loopCount = +btn.dataset.loops;
      document.querySelectorAll('.loop-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  // Search input (optional — element removed from player page)
  const searchInput = document.getElementById('searchInput');
  const searchClear = document.getElementById('searchClear');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      searchClear?.classList.toggle('hidden', !searchInput.value);
      applyFilters();
    });
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      if (searchInput) { searchInput.value = ''; }
      searchClear.classList.add('hidden');
      applyFilters();
      searchInput?.focus();
    });
  }

  // Close modal on backdrop tap
  document.getElementById('shadowModal').addEventListener('click', e => {
    if (e.target.id === 'shadowModal') closeShadow();
  });

  // Subtitle mode switcher （双语/遮中文/遮英文/盲跟）
  document.getElementById('submodeSeg')?.addEventListener('click', e => {
    const btn = e.target.closest('.submode-btn');
    if (btn) setSubtitleMode(btn.dataset.submode);
  });

  // Clicking blurred subtitles peeks at them (without leaving blind mode)
  ['modalEnglish', 'modalChinese'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', e => {
      const el = e.currentTarget;
      if (el.classList.contains('sub-hidden') && !el.classList.contains('peeked')) {
        el.classList.add('peeked');
        e.stopPropagation();
      }
    }, true);
  });

  // A/B voice comparison buttons
  document.getElementById('playOriginalBtn')?.addEventListener('click', () => {
    if (shadowTarget) playNTimes(1, shadowTarget.start, shadowTarget.duration, null, shadowTarget.en);
  });
  document.getElementById('playMineBtn')?.addEventListener('click', playMine);
  document.getElementById('playCompareBtn')?.addEventListener('click', playCompare);

  // TTS: click a word in the modal to hear its pronunciation
  document.getElementById('modalEnglish').addEventListener('click', e => {
    if (e.currentTarget.classList.contains('sub-hidden') &&
        !e.currentTarget.classList.contains('peeked')) return;
    const word = e.target.closest('.tts-word');
    if (word) speakWord(word.textContent, word);
  });

  // Filter chips
  document.getElementById('filterChips')?.addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    activeFilterChip = chip.dataset.filter;
    document.querySelectorAll('.chip').forEach(c =>
      c.classList.toggle('active', c === chip));
    applyFilters();
  });

  // Modal prev / next navigation buttons
  document.getElementById('prevSentenceBtn').addEventListener('click', () => {
    const idx = transcript.indexOf(shadowTarget);
    if (idx > 0) { cancelAutoAdvance(); openShadow(idx - 1); }
  });
  document.getElementById('nextSentenceNavBtn').addEventListener('click', () => {
    const idx = transcript.indexOf(shadowTarget);
    if (idx < transcript.length - 1) { cancelAutoAdvance(); openShadow(idx + 1); }
  });

  // Modal keyboard shortcuts
  document.addEventListener('keydown', e => {
    const modalOpen = document.getElementById('shadowModal').classList.contains('open');
    if (!modalOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); closeShadow(); return; }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleRecord(); }
    if (e.key === 'r' || e.key === 'R')     { e.preventDefault(); listenAgain(); }
    if (e.key === 'ArrowRight' || e.key === 'n') {
      e.preventDefault(); cancelAutoAdvance(); goNextSentence();
    }
    if (e.key === 'ArrowLeft' || e.key === 'p') {
      e.preventDefault();
      const prevIdx = transcript.indexOf(shadowTarget) - 1;
      if (prevIdx >= 0) { cancelAutoAdvance(); openShadow(prevIdx); }
    }
  });

  // Restore last watched URL into home input
  const lastUrl = loadLastUrl();
  if (lastUrl) {
    const homeIn = document.getElementById('homeUrlInput');
    if (homeIn) homeIn.value = lastUrl;
    document.getElementById('videoUrl').value = lastUrl;
  }

  // Tab switching (UI only; subtitles tab is the functional one)
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
    });
  });
});
