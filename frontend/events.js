/* ============================================================
 * 催し（期間・場所の決まったオリジナル物語）
 *  - 解放: Stripe 決済（ログイン不要・端末に結びつく）または引換コード
 *  - 解放するとスタンプラリーが始まり、依頼帳に催しの物語が載る
 *  - 立ち寄り所: 地図の印に近づくと記録され、その場所の場面が流れる
 *  - 結びの妖怪: 限定妖怪をすべて集めると、現在地のそばに現れる
 * app.js の DEVICE_ID / apiGet / apiPost / showToast / rallyState / activateRallyMode / map / state、
 * story.js の playScene / openShop / _shopFetch / _storySeen を使う。
 * ============================================================ */

/** 催しごとの案内文（画面だけで使う文言） */
const EVENT_COPY = {
  yukionna2027: {
    lead: '雪は、呼ばれて降る。',
    body: '松之山温泉の湯の街に散らばった、雪女の眷属たち。各店を巡って一体ずつ迎え、すべてそろえば「雪呼びの姫」が還ってきます。妖怪屋の店主・朱野 番が語る、この冬だけの物語です。',
    note: '会場（松之山温泉）でのみ遊べます。解放はこの端末に結びつきます。',
  },
};

/** 催しの限定妖怪を迎えられなかったときの理由（app.js の封印処理から参照） */
const EVENT_CAPTURE_ERRORS = {
  PASS_REQUIRED: '催しを解放すると迎えられる',
  EVENT_CLOSED:  '催しの会期外のため、いまは迎えられない',
  FINALE_LOCKED: 'まだ眷属がそろっていない',
  OUTSIDE_AREA:  '姫は会場の湯の街でしか現れない',
};

const _ev = { list: [], el: null, spotMarkers: {}, checking: new Set(), busy: false };

const _evFmtDate = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
};
/** 会期の終わり（endsAt は「この時刻に終わる」なので、前日までと表記する） */
const _evPeriod = (ev) => `${_evFmtDate(ev.starts_at)} 〜 ${_evFmtDate(new Date(Date.parse(ev.ends_at) - 1).toISOString())}`;

async function eventsFetch() {
  try {
    const d = await apiGet(`/events?deviceId=${encodeURIComponent(DEVICE_ID)}`);
    _ev.list = d.events || [];
  } catch (e) {
    console.warn('[events] fetch failed', e);
  }
  _renderRallyEventList();
  return _ev.list;
}

const _eventById    = (id)  => _ev.list.find((e) => e.id === id);
const _eventByRally = (key) => _ev.list.find((e) => e.rally_key === key);
/** いま地図で動いている催し */
const _activeEvent  = () => (rallyState.active ? _eventByRally(rallyState.key) : null);

/** 起動時（地図ができたあと）に呼ばれる */
async function eventsInit() {
  await eventsFetch();

  const qs = new URLSearchParams(location.search);
  const id = qs.get('event');
  const checkout = qs.get('checkout');
  const urlCode = qs.get('code');
  if (id || urlCode) {
    qs.delete('event'); qs.delete('checkout'); qs.delete('code');
    history.replaceState(null, '', location.pathname + (qs.toString() ? `?${qs}` : ''));
    if (checkout === 'success') await _waitForPass(id);
    else if (checkout === 'cancel') showToast('解放の手続きを取りやめた');
  }

  // 解放済み・会期中の催しがあり、ラリーが動いていなければ自動で始める
  if (!rallyState.active) {
    const ev = _ev.list.find((e) => e.owned && e.playable);
    if (ev) await eventsStart(ev.id, { quiet: true });
  } else {
    _syncSpotMarkers();
  }

  // チケット・冊子の QR（?event=…&code=…）をスマホのカメラで読んだとき
  if (urlCode) {
    // 公開前の催しは一覧に無い（試遊の共用コードで解放すると見えるようになる）ので、そのときは画面を開かずに解放する
    if (id && _eventById(id)) openEventModal(id);
    await _evRedeem(urlCode, null);
    return;
  }

  if (id && _eventById(id)) {
    const ev = _eventById(id);
    if (checkout === 'success' && ev.owned) await eventsStart(id);
    else openEventModal(id);
  } else if (id && !checkout) {
    // 公開前の催しのリンク（ポスターの QR など）を開いたとき。テスト端末の登録に使えるよう端末IDも出す
    showNotice({
      title: '催 し は 公 開 前',
      body: `この催しは、まだ公開されていません。公開日をお待ちください。

端末ID（テスト登録用）
${DEVICE_ID}`,
      actionLabel: '端末IDをコピー',
      onAction: async () => {
        try { await navigator.clipboard.writeText(DEVICE_ID); showToast('端末IDをコピーした'); }
        catch { showToast('コピーできなかった。長押しで選んでコピーしてほしい'); }
      },
    });
  }
}

/** 決済から戻ったとき、Webhook が解放を付けるまで少し待つ */
async function _waitForPass(id) {
  showToast('解放を確かめている…', 2500);
  for (let i = 0; i < 10; i++) {
    if (_eventById(id)?.owned) { showToast('催しを解放した'); return; }
    await new Promise((r) => setTimeout(r, 1500));
    await eventsFetch();
  }
  if (!_eventById(id)?.owned) showToast('解放の確認に時間がかかっている。しばらくしてから開き直してほしい', 4000);
}

/* ------------------------------------------------------------
 * 催しの画面
 * ------------------------------------------------------------ */
function _evEnsureDom() {
  if (_ev.el) return _ev.el;
  const el = document.createElement('div');
  el.className = 'modal-overlay';
  el.id = 'event-modal';
  el.innerHTML = '<div class="modal event-modal"><button class="modal-close" type="button">×</button><div id="event-body"></div></div>';
  el.querySelector('.modal-close').addEventListener('click', closeEventModal);
  document.body.appendChild(el);
  _ev.el = el;
  return el;
}

function closeEventModal() { _ev.el?.classList.remove('show'); }

function openEventModal(id) {
  const ev = _eventById(id);
  if (!ev) { showToast('催しの情報を取得できなかった'); return; }
  const el = _evEnsureDom();
  _renderEvent(ev);
  el.classList.add('show');
}

function _h(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function _renderEvent(ev) {
  const body = _ev.el.querySelector('#event-body');
  const copy = EVENT_COPY[ev.id] || {};
  body.innerHTML = '';
  body.append(
    _h('div', 'modal-headline', '催 し'),
    _h('div', 'event-place', ev.place),
    _h('div', 'event-title', ev.title),
  );
  if (ev.subtitle) body.appendChild(_h('div', 'event-sub', ev.subtitle));
  body.appendChild(_h('div', 'event-period', `会期　${_evPeriod(ev)}`));
  if (copy.lead) body.appendChild(_h('div', 'event-lead', copy.lead));
  if (copy.body) body.appendChild(_h('p', 'event-desc', copy.body));

  if (ev.area) {
    const where = _h('button', 'btn-secondary event-map-btn', '⛩ 開催地を地図で見る');
    where.type = 'button';
    where.addEventListener('click', () => {
      closeEventModal();
      // ラリー中ならスタンプと立ち寄り所が全部入る範囲へ、そうでなければ会場の中心へ
      if (rallyState.active && rallyState.key === ev.rally_key) flyToRallyArea();
      else flyToRallyArea(ev.area);
    });
    body.appendChild(where);
  }

  if (ev.owned) {
    const p = ev.progress;
    const line = p.complete
      ? '雪呼びの姫が還った。ビジターセンターでスタンプ帳を見せよう'
      : `眷属 ${p.collected} / ${p.total}` + (p.finale_unlocked ? '　姫を呼べる' : '');
    body.appendChild(_h('div', 'event-progress', line));
    const go = _h('button', 'btn-primary', ev.playable ? '物 語 を 進 め る' : '依 頼 帳 を 見 る');
    go.type = 'button';
    go.addEventListener('click', () => { closeEventModal(); ev.playable ? eventsStart(ev.id) : openShop(); });
    body.appendChild(go);
    if (!ev.playable) body.appendChild(_h('div', 'event-note', ev.phase === 'ended' ? '会期は終わりました。' : `限定妖怪は会期（${_evFmtDate(ev.starts_at)}〜）に会場で現れます。`));
    if (ev.code) {
      const box = _h('div', 'event-code-box');
      box.append(
        _h('div', 'event-code-label', '復元コード（機種変更・ブラウザを変えたときに入力）'),
        _h('div', 'event-code', ev.code),
      );
      body.appendChild(box);
    }
  } else if (ev.purchasable) {
    const buy = _h('button', 'btn-primary', `解 放 す る（${ev.price_label ?? '有料'}）`);
    buy.type = 'button';
    buy.addEventListener('click', () => _evCheckout(ev, buy));
    body.appendChild(buy);

    body.appendChild(_h('div', 'event-or', '飲み歩きチケット・冊子のコードをお持ちの方'));
    const row = _h('div', 'event-code-row');
    const input = _h('input', 'rally-key-input');
    Object.assign(input, { type: 'text', placeholder: 'XXXX-XXXX-XXXX', maxLength: 20, autocomplete: 'off', autocapitalize: 'characters' });
    const redeem = _h('button', 'btn-secondary', 'コードで解放');
    redeem.type = 'button';
    redeem.addEventListener('click', () => _evRedeem(input.value, redeem));
    row.append(input, redeem);
    body.appendChild(row);
    const scan = _h('button', 'btn-secondary event-qr-btn', '▣ QRコードで読み取る');
    scan.type = 'button';
    scan.addEventListener('click', () => _evScanQr(input));
    body.appendChild(scan);
  } else {
    body.appendChild(_h('div', 'event-note', ev.phase === 'ended' ? '会期は終わりました。' : 'まだ解放を受け付けていません。'));
  }

  if (copy.note) body.appendChild(_h('div', 'event-note', copy.note));
  if (ev.paid) {
    const legal = _h('a', 'event-legal', '特定商取引法に基づく表記');
    legal.href = 'tokushoho.html';
    legal.target = '_blank';
    body.appendChild(legal);
  }
  body.appendChild(_h('div', 'rally-entry-error', ''));
  body.lastChild.id = 'event-error';
}

function _evError(msg) {
  const e = _ev.el?.querySelector('#event-error');
  if (e) e.textContent = msg;
}

async function _evCheckout(ev, btn) {
  if (_ev.busy) return;
  _ev.busy = true; btn.disabled = true;
  const res = await apiPost('/events/checkout', { deviceId: DEVICE_ID, event_id: ev.id });
  _ev.busy = false; btn.disabled = false;
  if (res.ok && res.data?.url) { location.href = res.data.url; return; }
  if (res.ok && res.data?.alreadyOwned) { await eventsFetch(); _renderEvent(_eventById(ev.id)); return; }
  _evError(res.data?.error === 'CLOSED' ? 'いまは解放を受け付けていません' : '決済画面を開けなかった。電波の良い場所で、もう一度');
}

const REDEEM_ERRORS = {
  NOT_FOUND:      'コードが見つからない。打ち間違いがないか確かめてほしい',
  CLOSED:         'いまは解放を受け付けていません',
  TRANSFER_LIMIT: 'このコードは端末を移せる回数を使い切っている。受付に相談してほしい',
  USED_UP:        'このコードは使える台数の上限に達している。受付に相談してほしい',
  EXPIRED:        'このコードは使える期限を過ぎている',
  RETRY:          'もう一度試してほしい',
};

/** QR の中身から引換コードを取り出す（?code= 付きの URL でも、コードそのものでも） */
function _evCodeFromQr(text) {
  try {
    const u = new URL(text);
    const c = u.searchParams.get('code');
    if (c) return c;
  } catch {}
  const plain = String(text).normalize('NFKC').toUpperCase().replace(/[\s\-_]/g, '');
  return /^[A-Z2-9]{12}$/.test(plain) ? plain : null;
}

function _evScanQr(input) {
  if (typeof openQrScanner !== 'function') return;
  closeEventModal();
  openQrScanner(null, (text) => {
    const code = _evCodeFromQr(text);
    if (!code) return false;
    input.value = code;
    _ev.el.classList.add('show');
    _evRedeem(code, null);
    return true;
  });
}

async function _evRedeem(raw, btn) {
  if (_ev.busy) return;
  if (!String(raw || '').trim()) { _evError('コードを入力してほしい'); return; }
  _ev.busy = true; if (btn) btn.disabled = true;
  const res = await apiPost('/events/redeem', { deviceId: DEVICE_ID, code: raw });
  _ev.busy = false; if (btn) btn.disabled = false;
  if (!res.ok) {
    const msg = REDEEM_ERRORS[res.data?.error] || 'コードを確かめられなかった';
    if (_ev.el?.classList.contains('show')) _evError(msg); else showToast(msg, 4000);
    return;
  }
  track('event_unlock', { event_id: res.data.event_id, transferred: !!res.data.transferred });
  await eventsFetch();
  showToast(res.data.transferred ? '解放をこの端末に移した（集めた妖怪は前の端末に残る）' : '催しを解放した', 3500);
  closeEventModal();
  await eventsStart(res.data.event_id);
}

/* ------------------------------------------------------------
 * 催しのラリーを始める
 * ------------------------------------------------------------ */
async function eventsStart(id, { quiet = false } = {}) {
  const ev = _eventById(id);
  if (!ev?.owned) { openEventModal(id); return; }
  if (rallyState.active && rallyState.key !== ev.rally_key) exitRallyMode();
  if (!rallyState.active && ev.playable) {
    try {
      const data = await apiGet(`/rally?key=${encodeURIComponent(ev.rally_key)}&deviceId=${encodeURIComponent(DEVICE_ID)}`);
      await activateRallyMode(ev.rally_key, data);
      if (!quiet) track('rally_start', { rally_key: ev.rally_key, event_id: ev.id, total: data.yokai.length });
    } catch (e) {
      if (!quiet) showToast('スタンプラリーを始められなかった');
    }
  }
  _syncSpotMarkers();
  if (typeof _shopFetch === 'function') _shopFetch();
  if (quiet) return;
  const seen = typeof _storySeen === 'function' ? _storySeen() : new Set();
  if (ev.open_scene && !seen.has(ev.open_scene)) playScene(ev.open_scene, () => openShop());
  else openShop();
}

/* ------------------------------------------------------------
 * 立ち寄り所
 * ------------------------------------------------------------ */
function _syncSpotMarkers() {
  Object.values(_ev.spotMarkers).forEach((m) => map.removeLayer(m));
  _ev.spotMarkers = {};
  const ev = _activeEvent();
  if (!ev?.owned || typeof L === 'undefined' || !map) return;
  for (const s of ev.spots) {
    const icon = L.divIcon({
      className: 'youkai-icon-wrapper',
      html: `<div class="event-spot-marker${s.visited ? ' visited' : ''}" title="">${s.visited ? '✓' : '◎'}</div>`,
      iconSize: [34, 34], iconAnchor: [17, 17],
    });
    const m = L.marker([s.lat, s.lon], { icon }).addTo(map);
    m.on('click', () => {
      const d = state.playerPos ? Math.round(distanceMeters(state.playerPos.lat, state.playerPos.lon, s.lat, s.lon)) : null;
      showToast(`${s.name}${s.note ? `\n${s.note}` : ''}${s.visited ? '\n（立ち寄り済み）' : d != null ? `\nあと ${d}m` : ''}`, 3000);
    });
    _ev.spotMarkers[s.id] = m;
  }
}

/** 現在地が変わるたびに呼ばれる（app.js の位置更新から） */
async function eventsOnPosition(lat, lon) {
  const ev = _activeEvent();
  if (!ev?.owned || !ev.playable) return;
  _placePendingFinale();
  for (const s of ev.spots) {
    if (s.visited || _ev.checking.has(s.id)) continue;
    if (distanceMeters(lat, lon, s.lat, s.lon) > s.radius) continue;
    if (isAnyModalOpen()) return; // ほかの画面が開いていれば、次の位置更新で
    _ev.checking.add(s.id);
    const res = await apiPost('/events/checkin', { deviceId: DEVICE_ID, event_id: ev.id, spot_id: s.id, lat, lng: lon });
    _ev.checking.delete(s.id);
    if (!res.ok) continue;
    s.visited = true;
    _syncSpotMarkers();
    showToast(`「${s.name}」に立ち寄った`);
    const after = () => { if (typeof onQuestsAdvanced === 'function') onQuestsAdvanced([]); else _shopFetch(); };
    if (res.data.first && res.data.scene) playScene(res.data.scene, after);
    else after();
  }
}

/* ------------------------------------------------------------
 * 結びの妖怪
 * ------------------------------------------------------------ */
/** 座標を持たない結びの妖怪を、現在地のそば（約8m）に置く */
function _placePendingFinale() {
  if (!state.playerPos) return;
  for (const y of rallyState.yokai) {
    if (!y.finale || y.lat != null) continue;
    y.lat = state.playerPos.lat + 0.00005;
    y.lon = state.playerPos.lon + 0.00005;
    addRallyMarker(y);
  }
}

/** 催しのラリーで1体集めるたびに呼ばれる（app.js の封印処理から） */
async function eventsOnRallyCapture() {
  const ev = _activeEvent();
  if (!ev) return;
  if (rallyState.finalePending) {
    try {
      const data = await apiGet(`/rally?key=${encodeURIComponent(ev.rally_key)}&deviceId=${encodeURIComponent(DEVICE_ID)}`);
      const fresh = data.yokai.filter((y) => !rallyState.yokai.some((o) => o.id === y.id));
      rallyState.finalePending = !!data.event?.finale_pending;
      if (fresh.length) {
        rallyState.yokai.push(...fresh);
        updateRallyStats();
        setTimeout(() => showToast('湯の街の空気が、しんと冷えた。\n手鏡に冬の空を映すときが来た', 4000), 2600);
        _placePendingFinale();
      }
    } catch (e) {
      console.warn('[events] rally refresh failed', e);
    }
  }
  eventsFetch();
}

function eventsOnRallyExit() {
  Object.values(_ev.spotMarkers).forEach((m) => map.removeLayer(m));
  _ev.spotMarkers = {};
}

/* ------------------------------------------------------------
 * スタンプラリーの入口に、催しの案内を出す
 * ------------------------------------------------------------ */
function _renderRallyEventList() {
  const box = document.getElementById('rally-event-list');
  if (!box) return;
  box.innerHTML = '';
  for (const ev of _ev.list) {
    const b = _h('button', 'event-card');
    b.type = 'button';
    b.append(
      _h('span', 'event-card-place', ev.place),
      _h('span', 'event-card-title', ev.title),
      _h('span', 'event-card-state', ev.owned ? '解放済み' : (ev.price_label ? `${ev.price_label}で解放` : '参加する')),
    );
    b.addEventListener('click', () => { closeRallyEntry(); openEventModal(ev.id); });
    box.appendChild(b);
  }
  box.style.display = _ev.list.length ? '' : 'none';
}
