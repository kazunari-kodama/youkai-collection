/* ============================================================
 * お知らせ（催しの開催・キャンペーン・メンテナンスなど）
 *  - 中身は notices.json。書き換えて main に push すると出る（書き方は docs/notices.md）
 *  - 起動時：メンテナンスで止めている間（closed）は、先へ進めない案内を出す
 *  - 地図が出たあと：まだ見ていない popup のお知らせを1つ開く
 *  - 地図の上：banner: true のお知らせを細い帯で出す。押すと開く。× で1日隠せる
 *  - いつでも：右上のメニュー「お知らせ」から一覧を見られる。未読があるとメニューに印
 *  - ボタンで催しの画面（解放＝購入）を直接開ける（action.type = "event"）
 * app.js の showNotice / showToast、events.js の openEventModal / _eventById / eventsFetch を使う。
 * ============================================================ */

const NOTICE_SEEN_KEY = 'yk_notices_seen';
const NOTICE_BANNER_HIDE_KEY = 'yk_notice_banner_hidden'; // { id: 隠す期限(ms) }
const NOTICE_BANNER_HIDE_MS = 24 * 3600_000;
const NOTICE_KIND = {
  event:       { label: '催し',           cls: 'nt-event' },
  campaign:    { label: 'キャンペーン',   cls: 'nt-campaign' },
  maintenance: { label: 'メンテナンス',   cls: 'nt-maint' },
  info:        { label: 'お知らせ',       cls: 'nt-info' },
};
const NOTICE_KIND_ORDER = ['maintenance', 'event', 'campaign', 'info'];

const _nt = { all: [], el: null, timer: null, started: false };

/** いまの時刻。URL に ?now=2027-02-01（または ISO の日時）を付けると、その時点として見られる（確認用） */
function _ntNow() {
  // URL の「+09:00」の + は空白として読まれるので戻す
  const q = new URLSearchParams(location.search).get('now')?.replace(/ /g, '+');
  if (q) {
    const t = Date.parse(q.length <= 10 ? `${q}T12:00:00+09:00` : q);
    if (!Number.isNaN(t)) return t;
  }
  return Date.now();
}

const _ntMs = (s) => (s ? Date.parse(s) : NaN);
/** from〜until の間か（どちらかが無ければ、その側は限りなし） */
function _ntInRange(r, now) {
  const a = _ntMs(r?.from), b = _ntMs(r?.until);
  return (Number.isNaN(a) || now >= a) && (Number.isNaN(b) || now <= b);
}

async function _ntFetch() {
  try {
    // 電波が悪くても起動を待たせすぎないよう、4秒で打ち切る
    const r = await fetch('notices.json', { cache: 'no-cache', signal: AbortSignal.timeout?.(4000) });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    _nt.all = (Array.isArray(d.notices) ? d.notices : []).filter((n) => n && typeof n.id === 'string' && typeof n.title === 'string');
  } catch (e) {
    console.warn('[notices] fetch failed', e); // 読めなくても遊べるようにする
  }
}

/** いま出すお知らせ。上に留めるもの → 種類 → 新しい順 */
function noticesActive() {
  const now = _ntNow();
  const rank = (k) => { const i = NOTICE_KIND_ORDER.indexOf(k); return i < 0 ? 9 : i; };
  return _nt.all
    .filter((n) => _ntInRange(n, now))
    .sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || rank(x.kind) - rank(y.kind) || (_ntMs(y.from) || 0) - (_ntMs(x.from) || 0));
}

function _ntLoadSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(NOTICE_SEEN_KEY)) || []); } catch { return new Set(); }
}
function _ntMarkSeen(id) {
  const seen = _ntLoadSeen();
  seen.add(id);
  // 期間の終わったお知らせの記録はたまらないように捨てる
  const live = new Set(noticesActive().map((n) => n.id));
  localStorage.setItem(NOTICE_SEEN_KEY, JSON.stringify([...seen].filter((x) => live.has(x))));
  _ntUpdateBadge();
}
function noticesUnreadCount() {
  const seen = _ntLoadSeen();
  return noticesActive().filter((n) => !seen.has(n.id)).length;
}
function _ntUpdateBadge() {
  document.getElementById('btn-menu')?.classList.toggle('has-unread', noticesUnreadCount() > 0);
  if (_nt.started) _ntRenderBanner();
}

const _NT_WEEK = '日月火水木金土';
/** 日本時間で「2月13日（土）」。時刻があれば「10:00」を足す（0:00・23:59 は日付だけ） */
function _ntDate(s) {
  const t = _ntMs(s);
  if (Number.isNaN(t)) return '';
  const d = new Date(t + 9 * 3600_000);
  const day = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${_NT_WEEK[d.getUTCDay()]}）`;
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  if ((h === 0 && m === 0) || (h === 23 && m === 59)) return day;
  return `${day}${h}:${String(m).padStart(2, '0')}`;
}

/** リンクは https か、このサイトの中だけ */
function _ntSafeUrl(url) {
  try {
    const u = new URL(url, location.href);
    if (u.protocol === 'https:' || u.origin === location.origin) return u.href;
  } catch { /* 出さない */ }
  return null;
}

function _ntTrack(name, n) {
  try { if (typeof gtag === 'function') gtag('event', name, { notice_id: n.id }); } catch { /* 計測できなくてもよい */ }
}

/* ------------------------------------------------------------
 * 起動のとき
 * ------------------------------------------------------------ */

/**
 * 地図を読み込む前に呼ぶ。メンテナンスで止めている間なら、先へ進めない案内を出して true を返す。
 * API が止まっていても読めるよう、お知らせはサイトと同じ場所の静的ファイルに置いている。
 */
async function noticesInit() {
  await _ntFetch();
  _ntUpdateBadge();
  // 開きっぱなしの人にも届くよう、10分ごとに読み直す
  clearInterval(_nt.timer);
  _nt.timer = setInterval(async () => {
    await _ntFetch();
    _ntUpdateBadge();
    if (_ntClosed()) _ntShowClosed();
  }, 10 * 60 * 1000);
  // 上の帯の高さが変わったら（称号の欄が出たときなど）、バナーの位置を合わせる
  const hud = document.querySelector('.hud-top');
  if (hud && 'ResizeObserver' in window) new ResizeObserver(_ntPlaceBanner).observe(hud);
  window.addEventListener('resize', _ntPlaceBanner);

  if (_ntClosed()) { _ntShowClosed(); return true; }
  return false;
}

function _ntClosed() {
  const now = _ntNow();
  return _nt.all.find((n) => n.kind === 'maintenance' && n.closed && _ntInRange(n.closed, now)) || null;
}

function _ntShowClosed() {
  const n = _ntClosed();
  const until = _ntDate(n.closed.until);
  showNotice({
    title: 'メ ン テ ナ ン ス 中',
    body: `${n.body || n.title}${until ? `\n\n再開の予定：${until}` : ''}`,
    actionLabel: '開 き 直 す',
    onAction: () => location.reload(),
    dismissible: false,
  });
}

/** 地図と催しの一覧ができたあとに呼ぶ。まだ見ていない popup のお知らせを1つ開く */
function noticesAfterStart() {
  _nt.started = true;
  _ntRenderBanner();
  const seen = _ntLoadSeen();
  const n = noticesActive().find((x) => x.popup && !seen.has(x.id));
  if (!n) return;
  // ほかの画面（物語・催し・職業えらびなど）が開いている間は待つ。1分待っても空かなければ、メニューの印だけにする
  let tries = 0;
  const tryOpen = () => {
    const busy = document.querySelector('.modal-overlay.show, .reward-overlay.show, #intro:not(.hide)');
    if (!busy) { openNotice(n.id); return; }
    if (++tries < 20) setTimeout(tryOpen, 3000);
  };
  setTimeout(tryOpen, 1500);
}

/* ------------------------------------------------------------
 * 地図の上のバナー
 * ------------------------------------------------------------ */

function _ntBannerHidden() {
  try { return JSON.parse(localStorage.getItem(NOTICE_BANNER_HIDE_KEY)) || {}; } catch { return {}; }
}

function _ntRenderBanner() {
  const hidden = _ntBannerHidden();
  const now = Date.now();
  const n = noticesActive().find((x) => x.banner && !(hidden[x.id] > now));
  let el = document.getElementById('notice-banner');
  if (!n) { el?.remove(); document.body.classList.remove('has-nt-banner'); return; }
  if (!el) {
    el = _ntEl('div', 'nt-banner');
    el.id = 'notice-banner';
    document.body.appendChild(el);
  }
  if (el.dataset.id === n.id && el.dataset.seen === String(_ntLoadSeen().has(n.id))) return;
  el.dataset.id = n.id;
  el.dataset.seen = String(_ntLoadSeen().has(n.id));
  el.innerHTML = '';

  const main = _ntEl('button', 'nt-banner-main');
  main.type = 'button';
  const src = n.image && _ntSafeUrl(n.image);
  if (src) {
    const img = _ntEl('img', 'nt-banner-img');
    img.src = src;
    img.alt = '';
    main.appendChild(img);
  }
  const txt = _ntEl('span', 'nt-banner-text');
  const head = _ntEl('span', 'nt-banner-head');
  head.append(_ntKindTag(n));
  if (el.dataset.seen !== 'true') head.append(_ntEl('span', 'nt-new', 'NEW'));
  txt.append(head, _ntEl('span', 'nt-banner-title', n.bannerText || n.title));
  main.append(txt, _ntEl('span', 'nt-banner-go', '›'));
  main.addEventListener('click', () => { _ntTrack('notice_banner', n); openNotice(n.id); });

  const close = _ntEl('button', 'nt-banner-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'きょうは隠す');
  close.addEventListener('click', () => {
    const h = _ntBannerHidden();
    for (const k of Object.keys(h)) if (h[k] <= Date.now()) delete h[k];
    h[n.id] = Date.now() + NOTICE_BANNER_HIDE_MS;
    localStorage.setItem(NOTICE_BANNER_HIDE_KEY, JSON.stringify(h));
    el.remove();
    document.body.classList.remove('has-nt-banner');
    showToast('お知らせは、右上のメニューからいつでも見られます');
  });

  el.append(main, close);
  _ntPlaceBanner();
}

/** 上の帯（タイトル・陣営・称号）のすぐ下に置く */
function _ntPlaceBanner() {
  const el = document.getElementById('notice-banner');
  const hud = document.querySelector('.hud-top');
  if (!el || !hud) return;
  // 魄の札（haku.js、上の帯のすぐ下・左端）が出ているときは、その下に置いて重ねない
  const hudBottom = Math.round(hud.getBoundingClientRect().bottom);
  let top = hudBottom + 8;
  const pill = document.getElementById('haku-pill');
  if (pill && !pill.hidden && pill.getBoundingClientRect().height > 0) top = Math.max(top, Math.round(pill.getBoundingClientRect().bottom) + 6);
  el.style.top = `${top}px`;
  // 地図の拡大・縮小ボタンを、バナーの下へずらす（札の分だけ下がったときはその分も）
  document.body.style.setProperty('--nt-banner-h', `${top - hudBottom + el.offsetHeight}px`);
  // 穢れの表示（magaku.js）など、上部中央の表示はバナーの下へずらす
  document.body.style.setProperty('--nt-banner-bottom', `${top + el.offsetHeight}px`);
  document.body.classList.add('has-nt-banner');
}

/* ------------------------------------------------------------
 * 画面
 * ------------------------------------------------------------ */

function _ntEnsureDom() {
  if (_nt.el) return _nt.el;
  const el = document.createElement('div');
  el.className = 'modal-overlay';
  el.id = 'notices-modal';
  el.innerHTML = '<div class="modal notices-modal"><button class="modal-close" type="button" aria-label="閉じる">×</button><div id="notices-body"></div></div>';
  el.querySelector('.modal-close').addEventListener('click', closeNotices);
  el.addEventListener('click', (e) => { if (e.target === el) closeNotices(); });
  document.body.appendChild(el);
  _nt.el = el;
  return el;
}

function closeNotices() { _nt.el?.classList.remove('show'); }

function _ntEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function _ntKindTag(n) {
  const k = NOTICE_KIND[n.kind] || NOTICE_KIND.info;
  return _ntEl('span', `nt-kind ${k.cls}`, k.label);
}

function _ntPeriod(n) {
  const r = n.period || null; // 催しの会期などを、出す期間とは別に書けるようにする
  if (!r) return '';
  const a = _ntDate(r.from), b = _ntDate(r.until);
  return a && b ? (a === b ? a : `${a} 〜 ${b}`) : a || b;
}

/** メニューから：いまのお知らせの一覧 */
async function openNotices() {
  await _ntFetch();
  const el = _ntEnsureDom();
  const body = el.querySelector('#notices-body');
  const list = noticesActive();
  const seen = _ntLoadSeen();
  body.innerHTML = '';
  body.appendChild(_ntEl('div', 'modal-headline', 'お 知 ら せ'));
  if (!list.length) {
    body.appendChild(_ntEl('p', 'nt-empty', 'いまお知らせはありません。'));
  } else {
    const ul = _ntEl('ul', 'nt-list');
    for (const n of list) {
      const b = _ntEl('button', 'nt-row');
      b.type = 'button';
      const head = _ntEl('div', 'nt-row-head');
      head.append(_ntKindTag(n));
      if (!seen.has(n.id)) head.append(_ntEl('span', 'nt-new', 'NEW'));
      const p = _ntPeriod(n);
      if (p) head.append(_ntEl('span', 'nt-row-date', p));
      b.append(head, _ntEl('div', 'nt-row-title', n.title));
      if (n.summary) b.append(_ntEl('div', 'nt-row-sum', n.summary));
      b.addEventListener('click', () => openNotice(n.id, { fromList: true }));
      const li = _ntEl('li');
      li.appendChild(b);
      ul.appendChild(li);
    }
    body.appendChild(ul);
  }
  el.classList.add('show');
}

/** 1件を開く */
function openNotice(id, { fromList = false } = {}) {
  const n = _nt.all.find((x) => x.id === id);
  if (!n) return;
  const el = _ntEnsureDom();
  const body = el.querySelector('#notices-body');
  body.innerHTML = '';
  if (n.image) {
    const src = _ntSafeUrl(n.image);
    if (src) {
      const img = _ntEl('img', 'nt-image');
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      body.appendChild(img); // 宣伝画像は見出しより上に大きく出す
    }
  }
  const head = _ntEl('div', 'nt-detail-head');
  head.append(_ntKindTag(n));
  body.append(head, _ntEl('div', 'nt-title', n.title));
  const p = _ntPeriod(n);
  if (p) body.appendChild(_ntEl('div', 'nt-period', p));
  if (n.body) body.appendChild(_ntEl('p', 'nt-body', n.body));

  const act = _ntActionButton(n);
  if (act) {
    body.appendChild(act);
    // 画像を押しても、ボタンと同じこと（購入画面を開くなど）をする
    const img = body.querySelector('.nt-image');
    if (img) { img.classList.add('nt-image-link'); img.addEventListener('click', () => act.click()); }
  }

  const back = _ntEl('button', 'nt-back', fromList ? '‹ 一覧にもどる' : 'あとで見る（メニューの「お知らせ」から見られます）');
  back.type = 'button';
  back.addEventListener('click', () => (fromList ? openNotices() : closeNotices()));
  body.appendChild(back);

  el.classList.add('show');
  _ntMarkSeen(n.id);
  _ntTrack('notice_open', n);
}

/**
 * お知らせのボタン。
 *  action: { type: "event", event: "yukionna2027", label: "…" }  催しの画面（解放＝購入）を開く
 *  action: { type: "link",  url: "https://…",      label: "…" }  ページを開く
 */
function _ntActionButton(n) {
  const a = n.action;
  if (!a || !a.label) return null;
  const btn = _ntEl('button', 'btn-primary nt-action', a.label);
  btn.type = 'button';
  if (a.type === 'event') {
    btn.addEventListener('click', async () => {
      _ntTrack('notice_action', n);
      if (typeof _eventById === 'function' && !_eventById(a.event) && typeof eventsFetch === 'function') await eventsFetch();
      if (typeof _eventById === 'function' && _eventById(a.event)) {
        closeNotices();
        openEventModal(a.event);
      } else {
        showToast('催しの情報を取得できなかった。少し待ってから、もう一度');
      }
    });
    return btn;
  }
  if (a.type === 'link') {
    const url = _ntSafeUrl(a.url);
    if (!url) return null;
    btn.addEventListener('click', () => {
      _ntTrack('notice_action', n);
      const external = new URL(url).origin !== location.origin;
      if (external) window.open(url, '_blank', 'noopener');
      else location.href = url;
    });
    return btn;
  }
  return null;
}
