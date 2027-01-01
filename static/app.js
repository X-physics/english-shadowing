// Session fallback when private browsing or storage limits prevent persistence.
const storage = {
  temporary: new Map(),
  getItem(key) {
    if (this.temporary.has(key)) return this.temporary.get(key);
    try { return localStorage.getItem(key); } catch { return null; }
  },
  setItem(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      this.temporary.delete(key);
    } catch {
      if (!this.temporary.size) showToast('当前浏览器无法保存进度，记录仅在本页有效');
      this.temporary.set(key, value);
    }
  }
};

/* ── Practice Scores (per video, localStorage) ── */
let practiceScores = {};   // { sentenceIdx: bestScore }
let currentVideoId = '';

function scoreKey(videoId) { return `scores_${videoId}`; }

function loadScores(videoId) {
  try { return JSON.parse(storage.getItem(scoreKey(videoId)) || '{}'); }
  catch { return {}; }
}

function saveScore(idx, score) {
  const best = practiceScores[idx];
  if (best === undefined || score > best) {
    practiceScores[idx] = score;
    storage.setItem(scoreKey(currentVideoId), JSON.stringify(practiceScores));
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
  try { return JSON.parse(storage.getItem('videoFavorites') || '[]'); }
  catch { return []; }
}
function saveFavs(favs) { storage.setItem('videoFavorites', JSON.stringify(favs)); }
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
    showToast('❤️ 已加入收藏');
  }
  saveFavs(favs);
  syncFavBtn();
  if (document.getElementById('panelFavs')?.classList.contains('open')) renderFavList();
}

/* ══════════════════════════════════════════
   PAGE NAVIGATION (Home ↔ Player)
   ══════════════════════════════════════════ */
function isMobileLayout() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function showHome() {
  closeShadow();
  // Invalidate late transcript and player callbacks before returning home.
  videoSession++;
  resetPlayer();
  document.getElementById('homePage').classList.remove('hidden');
  document.getElementById('playerPage').classList.add('hidden');
  document.getElementById('app').className = 'app home-mode';
  document.body.style.overflow = '';
  renderHomeGrid();
  renderRecentSection();
  renderFavHomeSection();
  loadLibrary().then(() => {
    renderHomeGrid();
    renderRecentSection();
    renderFavHomeSection();
  });
}

function showPlayer(pushHistory = false) {
  document.getElementById('homePage').classList.add('hidden');
  document.getElementById('playerPage').classList.remove('hidden');
  document.getElementById('app').className = 'app player-mode';
  document.body.style.overflow = isMobileLayout() ? '' : 'hidden';
  if (pushHistory) {
    history.pushState({ page: 'player', url: document.getElementById('videoUrl').value }, '', '#study');
    window.scrollTo(0, 0);
  }
  // Sync topbar title if video already loaded
  if (currentVideoMeta?.title) {
    const t = document.getElementById('topbarTitle');
    if (t) t.textContent = currentVideoMeta.title;
  }
}

function syncViewportMode() {
  const playerVisible = !document.getElementById('playerPage')?.classList.contains('hidden');
  if (shadowTarget) positionShadow();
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
  try { return JSON.parse(storage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
function addToRecent(meta, idx) {
  const recent = getRecent().filter(v => v.video_id !== meta.video_id);
  recent.unshift({ ...meta, idx, line: transcript[idx].english, sentence_count: transcript.length });
  storage.setItem(RECENT_KEY, JSON.stringify(recent.slice(0, 6)));
}
function clearRecent() {
  storage.setItem(RECENT_KEY, null);
  renderRecentSection();
}

/* ── Build a featured card ── */
function makeFeatCard(v) {
  const thumb = ytThumb(v.url);
  const total = Number.isSafeInteger(v.sentence_count) ? v.sentence_count : 0;
  const done = total ? Object.keys(loadScores(v.video_id)).filter(i => +i < total).length : 0;
  const progress = total ? `<div class="feat-progress">${done ? `已练 ${done} / ${total} 句` : `${total} 句`}
    ${done ? `<progress value="${done}" max="${total}" aria-label="跟读进度"></progress>` : ''}
  </div>` : '';
  const cfg   = CAT_CONFIG[v.cat] || {};
  const badge = cfg.label
    ? `<span class="feat-cat-badge" style="background:${cfg.color}">${cfg.label}</span>`
    : '';
  const src = (v.platform === 'bilibili') ? '📺 Bilibili' : '▶️ YouTube';
  const metaPill = v.level
    ? `<span class="feat-level">${esc(v.level)}</span>`
    : '';
  const cachePill = v.cached === undefined ? '' : v.cached
    ? '<span class="feat-cache ready">字幕已缓存</span>'
    : '<span class="feat-cache pending">待缓存</span>';
  return `
    <button type="button" class="feat-card" data-url="${esc(v.url)}">
      <div class="feat-thumb-wrap">
        <span class="thumb-placeholder" aria-hidden="true">▶</span>
        ${thumb ? `<img class="feat-thumb" src="${esc(thumb)}" alt="" loading="lazy"
             onerror="this.style.opacity=0" />` : ''}
        <div class="feat-play-overlay">
          <div class="feat-play-icon">▶</div>
          <span>开始练习</span>
        </div>
        ${badge}
      </div>
      <div class="feat-info">
        <div class="feat-title">${esc(v.title)}</div>
        <div class="feat-meta">
          <span class="feat-author">${esc(v.author || '')}</span>
          <div class="feat-meta-right">
            ${metaPill}
            ${cachePill}
            <span class="feat-source">${src}</span>
          </div>
        </div>
        ${progress}
      </div>
    </button>`;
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
  el.textContent = `字幕已缓存 ${librarySummary.cached} / ${librarySummary.total}`;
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
    : '<div class="feat-empty">该分类下暂时还没有已缓存视频，稍后再来看看 ✨</div>';
}

function renderRecentSection() {
  const recent = getRecent();
  const sec  = document.getElementById('recentSection');
  const grid = document.getElementById('recentGrid');
  if (!sec || !grid) return;
  const resume = document.getElementById('resumeBtn');
  const last = recent[0];
  resume.classList.toggle('hidden', !last?.line);
  if (last?.line) {
    const course = FEATURED_VIDEOS.find(v => v.video_id === last.video_id);
    document.getElementById('resumeMeta').textContent = `继续练习 · 第 ${last.idx + 1} / ${last.sentence_count} 句`;
    document.getElementById('resumeTitle').textContent = course?.title || last.title;
    document.getElementById('resumeLine').textContent = last.line;
  }
  if (!recent.length) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  grid.innerHTML = recent.map(v => makeFeatCard({ ...v, ...FEATURED_VIDEOS.find(f => f.video_id === v.video_id), cat: 'recent' })).join('');
}

function renderFavHomeSection() {
  const favs = loadFavs();
  const sec  = document.getElementById('favSection');
  const grid = document.getElementById('favHomeGrid');
  if (!sec || !grid) return;
  if (!favs.length) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  grid.innerHTML = favs.map(v => makeFeatCard(FEATURED_VIDEOS.find(f => f.video_id === v.video_id) || v)).join('');
}

/* ── Load video from a URL (shared between home & player) ── */
function loadFromUrl(url, resume = false) {
  if (!url) return;
  document.getElementById('videoUrl').value = url;
  showPlayer(true);
  loadVideo(resume);
}

function ytThumb(url) {
  const m = url.match(/(?:v=|youtu\.be\/)([^&?#\s]{11})/);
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
let loopCount = 1;             // how many times to play sentence before recording
let autoAdvanceInterval = null;
let starredSentences = {};     // { sentenceIdx: true } — persisted per video
let activeFilterChip = 'all';  // 'all' | 'starred' | 'unpracticed' | 'low'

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
let ytLoading;
let videoSession = 0;
let playerTimeout;

// Load on demand. A slow third-party script must never delay the home page.
function waitForYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(true);
  if (!ytLoading) {
    ytLoading = new Promise(resolve => {
      const script = document.createElement('script');
      const finish = ok => {
        clearTimeout(timer);
        script.onerror = null;
        window.onYouTubeIframeAPIReady = null;
        if (!ok) { script.remove(); ytLoading = null; }
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 10000);
      window.onYouTubeIframeAPIReady = () => finish(!!window.YT?.Player);
      script.onerror = () => finish(false);
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    });
  }
  return ytLoading;
}

// Offer synthetic speech only after a player error and an explicit tap.
let reading = null;
function stopReading() {
  reading = null;
  window.speechSynthesis?.cancel();
}

function setPlaybackFallback(failed) {
  const available = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  document.getElementById('playerHint').textContent = available
    ? '可点「合成朗读」听设备朗读英文字幕。'
    : '字幕已加载，可以继续跟读。';
  document.querySelectorAll('.listen-label').forEach(label => {
    label.textContent = failed ? (available ? '合成朗读' : '原音不可用') : '听原音';
    label.closest('button').disabled = Boolean((failed && !available) ||
      (label.closest('#shadowModal') && (recordingActive || countdownTimer || recognition)));
  });
  document.querySelector('.speed-group').classList.toggle('hidden',
    platform === 'bilibili' || (failed && !available));
}

function resetPlayer() {
  stopReading();
  clearTimeout(playerTimeout);
  clearSegmentTimer();
  stopSync();
  const previous = player;
  player = null;
  try { previous?.destroy(); } catch {}
  document.getElementById('playerNotice').classList.add('hidden');
  // Some embeds remove the mount point on destroy instead of restoring it.
  let mount = document.getElementById('player');
  if (!mount || mount.tagName === 'IFRAME') {
    mount?.remove();
    mount = document.createElement('div');
    mount.id = 'player';
    document.getElementById('videoSection').prepend(mount);
  }
  mount.style.display = 'none';
  const bili = document.getElementById('bilibiliPlayer');
  bili.style.display = 'none';
  bili.removeAttribute('src');
}

function showPlayerNotice() {
  resetPlayer();
  setPlaybackFallback(true);
  document.getElementById('playerNotice').classList.remove('hidden');
}

async function initYouTubePlayer(videoId) {
  const session = videoSession;
  resetPlayer();
  setPlaybackFallback(false);
  const ok = await waitForYouTubeApi();
  if (session !== videoSession) return;
  if (!ok) return showPlayerNotice();

  document.getElementById('player').style.display = '';
  try {
    // The API replaces #player with an iframe. Keep errors in a sibling element.
    playerTimeout = setTimeout(showPlayerNotice, 12000);
    player = new YT.Player('player', {
      videoId,
      playerVars: { playsinline: 1, rel: 0 },
      events: {
        onReady(e) {
          if (player !== e.target) return;
          clearTimeout(playerTimeout);
          setSpeed(Number(document.querySelector('.speed-btn.active').dataset.rate));
        },
        onStateChange(e) {
          if (player !== e.target) return;
          if (e.data === YT.PlayerState.PLAYING) startSync();
          else stopSync();
        },
        onError(e) { if (player === e.target) showPlayerNotice(); }
      }
    });
  } catch { showPlayerNotice(); }
}

function initBilibiliPlayer(bvid) {
  setPlaybackFallback(false);
  bilibiliVideoId = bvid;
  document.getElementById('player').style.display = 'none';
  const iframe = document.getElementById('bilibiliPlayer');
  iframe.style.display = '';
  iframe.src = bilibiliEmbedUrl(bvid, 0, false);
  // Cross-origin Bilibili embeds only support manual sentence selection.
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
async function loadVideo(resume = false) {
  const url = document.getElementById('videoUrl').value.trim();
  if (!url) return;

  const loadBtn = document.getElementById('loadBtn');
  const loading = document.getElementById('loadingState');
  const vidSec  = document.getElementById('videoSection');
  const list    = document.getElementById('sentencesList');

  const session = ++videoSession;
  closeShadow();
  resetPlayer();
  currentIndex = -1;
  transcript = [];
  currentVideoMeta = null;
  document.getElementById('topbarTitle').textContent = '语镜';
  for (const id of ['controlBar', 'searchBar', 'emptyFilter', 'filterChips', 'favBtn', 'translationBtn', 'leftEmpty']) {
    document.getElementById(id).classList.add('hidden');
  }
  loadBtn.disabled = true;
  loadBtn.textContent = '加载中…';
  loading.classList.remove('hidden');
  vidSec.classList.add('hidden');
  showSkeletons(list);

  try {
    const res  = await fetch(`/api/transcript?url=${encodeURIComponent(url)}`);
    const data = await res.json();

    if (session !== videoSession) return;
    if (data.error || !data.transcript?.length) {
      showError(data.error || '未找到可练习的字幕，请尝试其他视频', list);
      return;
    }

    transcript    = data.transcript;
    platform      = data.platform || 'youtube';
    currentVideoId = data.video_id;
    practiceScores    = loadScores(data.video_id);
    starredSentences  = loadStars(data.video_id);
    document.getElementById('searchBar').classList.remove('hidden');
    document.getElementById('filterChips').classList.remove('hidden');

    // Show control bar and reset speed to 1x
    document.getElementById('controlBar').classList.remove('hidden');
    document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', b.dataset.rate === '1'));
    document.getElementById('translationBtn').classList.remove('hidden');
    document.querySelector('.speed-group').classList.toggle('hidden', platform === 'bilibili');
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

    const last = getRecent().find(v => v.video_id === currentVideoId);
    const idx = transcript[last?.idx] ? last.idx : 0;
    addToRecent(currentVideoMeta, idx);

    // Close any open side panel when video loads
    if (activePanel) closeSidePanel(activePanel);

    // Render subtitles first so a player failure never hides them
    renderCards(list);
    resetFilters();

    vidSec.classList.remove('hidden');
    if (resume && idx > 0) {
      currentIndex = idx;
      highlightCard(idx);
    }
    try {
      if (platform === 'bilibili') {
        initBilibiliPlayer(data.video_id);
      } else {
        initYouTubePlayer(data.video_id);
      }
    } catch (err) {
      console.error('Player init failed', err);
    }

  } catch {
    if (session !== videoSession) return;
    showError('网络错误，请检查连接后重试', list);
  } finally {
    if (session === videoSession) {
      loading.classList.add('hidden');
      loadBtn.disabled = false;
      loadBtn.textContent = '加载';
    }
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

// Keep the queue fixed while reviewing, even when a new score changes membership.
let visibleIndices = [];
function adjacentSentence(step) {
  const pos = visibleIndices.indexOf(transcript.indexOf(shadowTarget));
  return pos < 0 ? undefined : visibleIndices[pos + step];
}

function moveShadow(step) {
  const idx = adjacentSentence(step);
  if (idx !== undefined) openShadow(idx);
}

/* ── Auto-advance after scoring ── */
function startAutoAdvance() {
  cancelAutoAdvance();
  if (adjacentSentence(1) === undefined) return;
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
  if (adjacentSentence(1) === undefined) closeShadow();
  else moveShadow(1);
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
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || recordingActive || countdownTimer || recognition) return;
  pauseSource();
  cancelAutoAdvance();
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

/* ── Starred sentences (per video, localStorage) ── */
function starKey(videoId) { return `stars_${videoId}`; }
function loadStars(videoId) {
  try { return JSON.parse(storage.getItem(starKey(videoId)) || '{}'); }
  catch { return {}; }
}
function saveStars() {
  storage.setItem(starKey(currentVideoId), JSON.stringify(starredSentences));
}

/* ── Unified filter (text search + chip) ── */
function applyFilters() {
  const q = document.getElementById('searchInput').value.toLowerCase().trim();
  visibleIndices = [];
  document.querySelectorAll('#filterChips .chip').forEach(chip => {
    const active = chip.dataset.filter === activeFilterChip;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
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
    const visible = Boolean(matchText && matchChip);
    card.style.display = visible ? '' : 'none';
    if (visible) visibleIndices.push(idx);
  });
  const count = visibleIndices.length;
  document.getElementById('emptyFilter').classList.toggle('hidden', count > 0);
  document.getElementById('matchCount').textContent = q || activeFilterChip !== 'all' ? count + ' 句' : '';
  document.querySelector('.kbd-hint')?.classList.toggle('hidden', !count);
  if (!count) {
    const empty = {
      starred: '还没有收藏，点句子旁的 ☆ 即可收藏。',
      unpracticed: '这段视频的每一句都练过了。',
      low: '还没有低于 60 分的句子。'
    };
    document.getElementById('emptyMessage').textContent = q ? '没有匹配的句子，试试其他关键词。' : empty[activeFilterChip];
  }
  document.getElementById('subtitlesPanel').scrollTop = 0;
}

function resetFilters() {
  document.getElementById('searchInput').value = '';
  document.getElementById('searchClear').classList.add('hidden');
  activeFilterChip = 'all';
  applyFilters();
}

/* ── Audio level meter ── */
async function startMeter(session) {
  stopMeter();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    if (session !== recordingSession || !recordingActive) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    meterStream = stream;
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
  } catch { if (session === recordingSession) stopMeter(); }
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
  const position = visibleIndices.indexOf(idx);
  pos.textContent = `${position + 1} / ${visibleIndices.length}`;
  prev.disabled = position <= 0;
  next.disabled = position >= visibleIndices.length - 1;
  document.getElementById('nextBtn').textContent = next.disabled ? '完成练习' : '下一句 →';
}

/* ── Render sentence cards ── */
function renderCards(listEl) {
  listEl.innerHTML = '';

  transcript.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'sentence-card';
    card.dataset.idx = idx;

    const best = practiceScores[idx];
    const badgeHtml = Number.isFinite(best)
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
          <span class="listen-label">听原音</span>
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
  hint.textContent = '⌨️ 空格播放/暂停 · ← → 切换句子 · S 跟读';
  listEl.appendChild(hint);
}

/* ── Jump to sentence by index ── */
function jumpToSentence(idx) {
  if (idx < 0 || idx >= transcript.length) return;
  currentIndex = idx;
  addToRecent(currentVideoMeta, idx);
  highlightCard(idx);
  const s = transcript[idx];
  playLine(s, 1);
}

/* Cancel any pending single-sentence timer */
function clearSegmentTimer() {
  if (segmentTimer) { clearTimeout(segmentTimer); segmentTimer = null; }
}

function playLine(line, repeats, automatic = false) {
  clearSegmentTimer();
  stopReading();
  if (document.getElementById('playerNotice').classList.contains('hidden')) {
    return seekAndPlay(line.start, line.duration, repeats);
  }
  if (automatic || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
  const utterance = new SpeechSynthesisUtterance(line.english);
  reading = utterance;
  utterance.lang = 'en-US';
  utterance.rate = Number(document.querySelector('.speed-btn.active').dataset.rate);
  utterance.onend = () => {
    if (reading !== utterance) return;
    reading = null;
    if (repeats > 1) segmentTimer = setTimeout(() => playLine(line, repeats - 1), 600);
  };
  utterance.onerror = () => {
    if (reading !== utterance) return;
    reading = null;
    showToast('朗读失败，请检查设备的英语语音设置');
  };
  window.speechSynthesis.speak(utterance);
}

function pauseSource() {
  stopReading();
  clearSegmentTimer();
  if (platform === 'bilibili') {
    document.getElementById('bilibiliPlayer').contentWindow?.postMessage(
      JSON.stringify({ type: 'pause' }), 'https://player.bilibili.com');
  } else {
    player?.pauseVideo?.();
  }
}

function seekAndPlay(start, duration, repeats = 1) {
  clearSegmentTimer();
  const finish = () => {
    pauseSource();
    if (repeats > 1) {
      segmentTimer = setTimeout(() => seekAndPlay(start, duration, repeats - 1), 600);
    }
  };
  if (platform === 'bilibili') {
    // No cross-origin media clock on Bilibili. Pause is best effort.
    document.getElementById('bilibiliPlayer').src = bilibiliEmbedUrl(bilibiliVideoId, start, true);
    segmentTimer = setTimeout(finish, (duration + 0.3) * 1000);
    return;
  }
  if (!player?.seekTo) {
    if (!shadowTarget) showToast('视频正在加载，请稍后再试');
    return;
  }
  player.seekTo(start, true);
  player.playVideo();
  // Use media time so buffering and changes to playback rate don't cut a line short.
  const deadline = performance.now() + (duration * 2 + 15) * 1000;
  let reachedStart = false;
  const tick = () => {
    const time = player.getCurrentTime();
    if (time >= start - 0.2 && time < start + duration) reachedStart = true;
    if (reachedStart && time >= start + duration) return finish();
    if (performance.now() > deadline) return clearSegmentTimer();
    segmentTimer = setTimeout(tick, 50);
  };
  segmentTimer = setTimeout(tick, 50);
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
  if (!transcript[idx]) return;
  discardRecording();
  shadowTarget = transcript[idx];
  addToRecent(currentVideoMeta, idx);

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

  positionShadow();
  updateSentencePos(idx);
  cancelAutoAdvance();
  document.getElementById('shadowModal').classList.add('open');
  document.querySelector('.main-layout').inert = true;
  document.querySelector('.modal-box').focus({ preventScroll: true });
  document.querySelector('.modal-box').scrollTop = 0;
  playLine(shadowTarget, loopCount, true);
}

function positionShadow() {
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
}

function closeShadow() {
  cancelAutoAdvance();
  const overlay = document.getElementById('shadowModal');
  document.querySelector('.main-layout').inert = false;
  overlay.classList.remove('open', 'desktop-modal');
  overlay.style.cssText = '';
  discardRecording();
  if (shadowTarget) {
    pauseSource();
    const idx = transcript.indexOf(shadowTarget);
    shadowTarget = null;
    document.querySelector(`.btn-card-shadow[data-idx="${idx}"]`)?.focus({ preventScroll: true });
    if (activeFilterChip === 'low' || activeFilterChip === 'unpracticed') applyFilters();
  }
}

function listenAgain() {
  if (recordingActive || countdownTimer || recognition) return;
  cancelAutoAdvance();
  if (shadowTarget) playLine(shadowTarget, loopCount);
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
  btn.disabled = false;
  document.getElementById('listenAgainBtn').disabled =
    !document.getElementById('playerNotice').classList.contains('hidden') &&
    !(window.speechSynthesis && window.SpeechSynthesisUtterance);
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

let recordingSession = 0;
let restartTimer = null;
let proactiveTimer = null;

// Navigating away discards the attempt. Only an explicit stop should score it.
function discardRecording() {
  recordingSession++;
  recordingActive = false;
  clearTimeout(restartTimer);
  clearTimeout(proactiveTimer);
  clearRecordTimers();
  killRecognition();
  stopMeter();
  resetRecordBtn();
  accumulatedText = '';
}

function toggleRecord() {
  if (!shadowTarget) return;
  if (recordingActive) return stopRecording();
  if (countdownTimer || recognition) return;
  const status = document.getElementById('recordStatus');
  srClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!srClass) {
    status.textContent = '当前浏览器不支持语音识别，可以对照字幕自主跟读。';
    return;
  }

  cancelAutoAdvance();
  discardRecording();
  pauseSource();
  const session = recordingSession;
  const btn = document.getElementById('recordBtn');
  document.getElementById('resultBox').classList.add('hidden');
  document.getElementById('listenAgainBtn').disabled = true;
  btn.disabled = true;
  let count = 3;
  status.textContent = count + ' 秒后开始录音…';
  countdownTimer = setInterval(() => {
    if (--count > 0) {
      status.textContent = count + ' 秒后开始录音…';
      return;
    }
    clearRecordTimers();
    recordingActive = true;
    btn.disabled = false;
    btn.className = 'btn-record recording';
    btn.textContent = '停止录音';
    status.textContent = '正在启动麦克风…';
    let remaining = MAX_RECORD_SECONDS;
    autoStopTimer = setTimeout(stopRecording, remaining * 1000);
    countdownTimer = setInterval(() => {
      status.textContent = '录音中，剩余 ' + (--remaining) + ' 秒';
    }, 1000);
    startMeter(session);
    spawnRec(session, status);
  }, 1000);
}

function spawnRec(session, status) {
  if (!recordingActive || session !== recordingSession) return;
  try {
    const rec = new srClass();
    recognition = rec;
    rec.lang = 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    rec.onstart = () => {
      if (!recordingActive) return;
      status.textContent = '录音中，读完后点停止录音';
      // Keep recognition sessions short for browsers that limit continuous speech.
      proactiveTimer = setTimeout(() => {
        if (recordingActive && recognition === rec) {
          try { rec.stop(); } catch {}
        }
      }, 7000);
    };
    rec.onresult = e => {
      // Final words may arrive between stop() and onend.
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i][0].transcript;
        if (e.results[i].isFinal) accumulatedText += text + ' ';
        else interim += text;
      }
      if (interim) status.textContent = '识别中：' + interim;
    };
    rec.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      discardRecording();
      const messages = {
        'not-allowed': '请在浏览器设置中允许麦克风权限后重试',
        'network': '网络错误，语音识别需要联网',
        'audio-capture': '未检测到麦克风，请检查设备',
      };
      status.textContent = messages[e.error] || '识别出错：' + e.error;
    };
    rec.onend = () => {
      clearTimeout(proactiveTimer);
      recognition = null;
      if (!recordingActive) return finishRecording();
      restartTimer = setTimeout(() => spawnRec(session, status), 250);
    };
    rec.start();
  } catch {
    discardRecording();
    status.textContent = '无法启动语音识别，请检查麦克风权限后重试。';
  }
}

function finishRecording() {
  const text = accumulatedText.trim();
  discardRecording();
  if (!shadowTarget) return;
  if (text) showResult(text);
  else document.getElementById('recordStatus').textContent = '未识别到内容，请再试一次';
}

function stopRecording() {
  recordingActive = false;
  clearRecordTimers();
  clearTimeout(restartTimer);
  clearTimeout(proactiveTimer);
  stopMeter();
  if (!recognition) return finishRecording();
  document.getElementById('recordBtn').disabled = true;
  // Recover even if the browser never sends onend.
  restartTimer = setTimeout(finishRecording, 2000);
  try { recognition.stop(); } catch { finishRecording(); }
}

/* ── Scoring ── */
function normalise(text) {
  return text.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();
}

function lcsMatch(target, user) {
  const m = target.length, n = user.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = target[i-1] === user[j-1] ? dp[i-1][j-1] + 1 : Math.max(dp[i-1][j], dp[i][j-1]);

  const matched = new Array(m).fill(false);
  let i = m, j = n;
  while (i > 0 && j > 0) {
    if (target[i-1] === user[j-1]) { matched[i-1] = true; i--; j--; }
    else if (dp[i-1][j] >= dp[i][j-1]) i--;
    else j--;
  }
  return matched;
}

function showResult(userText) {
  const targetWords = normalise(shadowTarget.english).split(' ');
  const userWords   = normalise(userText).split(' ');
  const matched     = lcsMatch(targetWords, userWords);

  const correct = matched.filter(Boolean).length;
  const score   = Math.round((correct / targetWords.length) * 100);

  const scoreEl = document.getElementById('scoreText');
  if (score >= 80) {
    scoreEl.className = 'score-text good';
    scoreEl.textContent = `${score} 分  🎉 太棒了！`;
  } else if (score >= 55) {
    scoreEl.className = 'score-text ok';
    scoreEl.textContent = `${score} 分  👍 不错，继续！`;
  } else {
    scoreEl.className = 'score-text poor';
    scoreEl.textContent = `${score} 分  💪 再练练！`;
  }

  document.getElementById('wordComp').innerHTML = targetWords.map((w, i) =>
    `<span class="${matched[i] ? 'w-correct' : 'w-missing'}">${esc(w)}</span>`
  ).join(' ');

  document.getElementById('userSaid').textContent = `你说的：${userText}`;
  document.getElementById('resultBox').classList.remove('hidden');
  document.getElementById('recordStatus').textContent = '';

  // Persist score
  const sentenceIdx = transcript.indexOf(shadowTarget);
  if (sentenceIdx >= 0) saveScore(sentenceIdx, score);

  // Celebrate high scores
  if (score >= 80 && !matchMedia('(prefers-reduced-motion: reduce)').matches) fireConfetti();

  // Auto-advance countdown
  startAutoAdvance();
}

/* ── Speed control ── */
function setSpeed(rate) {
  if (player && player.setPlaybackRate) player.setPlaybackRate(rate);
  document.querySelectorAll('.speed-btn').forEach(b => {
    b.classList.toggle('active', parseFloat(b.dataset.rate) === rate);
  });
}

/* ── DOM ready ── */
document.addEventListener('DOMContentLoaded', () => {

  // ── Page init: start on home ──
  history.replaceState({ page: 'home' }, '', location.pathname);
  showHome();
  window.addEventListener('resize', syncViewportMode);
  window.addEventListener('popstate', e => {
    if (e.state?.page === 'player') {
      showPlayer(false);
      document.getElementById('videoUrl').value = e.state.url;
      loadVideo(true);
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

  // Recent entries resume their own position.
  document.getElementById('recentGrid')?.addEventListener('click', e => {
    const card = e.target.closest('.feat-card');
    if (card) loadFromUrl(card.dataset.url, true);
  });

  // ── Home page: fav home grid click ──
  document.getElementById('favHomeGrid')?.addEventListener('click', e => {
    const card = e.target.closest('.feat-card');
    if (card) loadFromUrl(card.dataset.url);
  });

  // ── Home page: clear recent ──
  document.getElementById('clearRecentBtn')?.addEventListener('click', clearRecent);

  // ── Player: back button ──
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

  // Bind only once: the list survives video changes.
  document.getElementById('sentencesList').addEventListener('click', e => {
    const button = e.target.closest('button[data-idx]');
    if (!button) return;
    const idx = Number(button.dataset.idx);
    if (button.matches('.btn-card-listen')) jumpToSentence(idx);
    if (button.matches('.btn-card-shadow')) openShadow(idx);
    if (button.matches('.star-btn')) toggleStar(idx, button);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (shadowTarget || segmentTimer || reading)) {
      cancelAutoAdvance();
      pauseSource();
      if (countdownTimer || recognition || recordingActive) {
        discardRecording();
        document.getElementById('recordStatus').textContent = '页面已切到后台，录音已取消。';
      }
    }
  });
  document.getElementById('retryPlayer').addEventListener('click', () => {
    if (platform === 'youtube') initYouTubePlayer(currentVideoId);
  });

  const translation = document.getElementById('translationBtn');
  function showTranslation(visible) {
    document.getElementById('playerPage').classList.toggle('english-only', !visible);
    translation.textContent = visible ? '双语' : '英文';
    translation.setAttribute('aria-pressed', String(visible));
  }
  try { showTranslation(storage.getItem('showTranslation') !== 'false'); } catch {}
  translation.addEventListener('click', () => {
    const visible = translation.getAttribute('aria-pressed') !== 'true';
    showTranslation(visible);
    try { storage.setItem('showTranslation', String(visible)); } catch {}
  });

  // Speed buttons
  document.querySelectorAll('.speed-btn').forEach(btn => {
    btn.addEventListener('click', () => setSpeed(parseFloat(btn.dataset.rate)));
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    if (document.getElementById('playerPage').classList.contains('hidden')) return;
    if (e.target.tagName === 'BUTTON' && e.code === 'Space') return;
    // Don't hijack input fields
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    // Don't hijack when modal is open
    const modalOpen = document.getElementById('shadowModal').classList.contains('open');

    if (!modalOpen) {
      const pos = visibleIndices.indexOf(currentIndex);
      if (!visibleIndices.length) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (transcript.length === 0) return;
        if (platform === 'youtube' && player) {
          const state = player.getPlayerState?.();
          if (state === YT.PlayerState.PLAYING) player.pauseVideo();
          else jumpToSentence(visibleIndices[Math.max(0, pos)]);
        }
      }
      if ((e.key === 'ArrowRight' || e.key === 'l') && transcript.length) {
        e.preventDefault();
        jumpToSentence(visibleIndices[Math.min(visibleIndices.length - 1, pos + 1)]);
      }
      if ((e.key === 'ArrowLeft' || e.key === 'j') && transcript.length) {
        e.preventDefault();
        jumpToSentence(visibleIndices[Math.max(0, pos - 1)]);
      }
      if (e.key === 's') {
        openShadow(visibleIndices[Math.max(0, pos)]);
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

  document.getElementById('resetFilters').addEventListener('click', resetFilters);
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

  // TTS: click a word in the modal to hear its pronunciation
  document.getElementById('modalEnglish').addEventListener('click', e => {
    const word = e.target.closest('.tts-word');
    if (word) speakWord(word.textContent, word);
  });

  // Filter chips
  document.getElementById('filterChips')?.addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    activeFilterChip = chip.dataset.filter;
    applyFilters();
  });

  document.getElementById('prevSentenceBtn').addEventListener('click', () => moveShadow(-1));
  document.getElementById('nextSentenceNavBtn').addEventListener('click', () => moveShadow(1));

  // Modal keyboard shortcuts
  document.addEventListener('keydown', e => {
    const modalOpen = document.getElementById('shadowModal').classList.contains('open');
    if (!modalOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); closeShadow(); return; }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleRecord(); }
    if (e.key === 'r' || e.key === 'R')     { e.preventDefault(); listenAgain(); }
    if (e.key === 'ArrowRight' || e.key === 'n') {
      e.preventDefault(); moveShadow(1);
    }
    if (e.key === 'ArrowLeft' || e.key === 'p') {
      e.preventDefault();
      moveShadow(-1);
    }
  });

  document.getElementById('resumeBtn').addEventListener('click', () => {
    loadFromUrl(getRecent()[0]?.url, true);
  });
  homeInput.addEventListener('input', () => { homeBtn.disabled = !homeInput.value.trim(); });

  // Tab switching (UI only; subtitles tab is the functional one)
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
    });
  });
});
