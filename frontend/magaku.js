/* ============================================================
 * 禍工（まがく）── 第三勢力
 *  人が捨て、壊し、気にも留めなかったものが形をとった「人の悪意の写し」。
 *  各都道府県の栄えた場所に1体ずつ現れ、半径35kmを穢す（範囲内の全員に悪影響）。
 *  祓い手も招き手も、同じ相手として退治する。穢れ値は全員で共有。
 *  API: GET /magaku, POST /magaku/attack（backend/src/handlers/magaku*.ts）
 * ============================================================ */

const MAGAKU_IMG = 'https://d1j2hi9wtnv778.cloudfront.net/magaku';

const _mg = {
  list: [],
  rules: { radius_m: 35000, cost: 20, daily_hits: 5, near_m: 1000, near_damage: 3, respawn_days: 7 },
  hitsToday: 0,
  zones: new Map(),    // pref → L.circle
  markers: new Map(),  // pref → L.marker
  renderer: null,
  busy: false,
  open: null,          // 開いている禍工の pref
};

// ---- 距離（m） ----
function _mgDist(lat1, lon1, lat2, lon2) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** いまいる場所を穢している禍工（重なれば一番近いもの） */
function magakuZoneHere() {
  const p = state.playerPos;
  if (!p) return null;
  let best = null;
  for (const m of _mg.list) {
    if (!m.active) continue;
    const d = _mgDist(p.lat, p.lon, m.lat, m.lon);
    if (d <= _mg.rules.radius_m && (!best || d < best.d)) best = { m, d };
  }
  return best;
}

// ---- 地図：穢れの瘴気と禍工の印 ----

function _mgEnsurePanes() {
  if (_mg.renderer) return true;
  if (typeof map === 'undefined' || !map) return false;
  map.createPane('magakuZone');
  map.getPane('magakuZone').style.zIndex = 350;          // タイルの上、ほかの円や印の下
  map.getPane('magakuZone').style.pointerEvents = 'none';
  map.createPane('magakuMarker');
  map.getPane('magakuMarker').style.zIndex = 620;        // 妖怪の印（600）の上
  _mg.renderer = L.svg({ pane: 'magakuZone', padding: 0.3 });
  map.on('zoomend', () => {
    _mgApplyZoomStyle();
    for (const m of _mg.list) _mg.markers.get(m.pref)?.setIcon(_mgIcon(m));
  });
  return true;
}

/** 瘴気の濃淡（中心ほど濃い）と、縁を煙のように崩すフィルタを SVG に入れる */
function _mgEnsureDefs() {
  const svg = _mg.renderer?._container;
  if (!svg || svg.querySelector('#mg-grad')) return;
  const ns = 'http://www.w3.org/2000/svg';
  const defs = document.createElementNS(ns, 'defs');
  defs.innerHTML = `
    <radialGradient id="mg-grad">
      <stop offset="0%"   stop-color="#12001c" stop-opacity="0.72"/>
      <stop offset="35%"  stop-color="#2a0a3a" stop-opacity="0.55"/>
      <stop offset="70%"  stop-color="#3d1450" stop-opacity="0.32"/>
      <stop offset="92%"  stop-color="#4a1a5e" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#4a1a5e" stop-opacity="0"/>
    </radialGradient>
    <filter id="mg-smoke" x="-20%" y="-20%" width="140%" height="140%">
      <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="7" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="38" xChannelSelector="R" yChannelSelector="G"/>
    </filter>`;
  svg.insertBefore(defs, svg.firstChild);
}

/** 寄ると円が画面より大きくなり、フィルタが重くなるので、広域のときだけ煙の縁にする */
function _mgApplyZoomStyle() {
  const z = map.getZoom();
  for (const c of _mg.zones.values()) {
    const el = c.getElement();
    if (!el) continue;
    el.setAttribute('filter', z <= 10 ? 'url(#mg-smoke)' : '');
    el.style.opacity = z <= 10 ? '1' : '0.75';
  }
}

/** 印の大きさ。日本全体を見ているときは小さくして、穢れた県が点々と見えるようにする */
function _mgSize() {
  const z = map.getZoom();
  return z <= 6 ? 'sm' : z <= 8 ? 'md' : 'lg';
}

function _mgIcon(m) {
  const pct = Math.max(0, Math.round((m.hp / m.max_hp) * 100));
  const size = _mgSize();
  const px = { sm: 20, md: 32, lg: 46 }[size];
  const bar = m.active && size !== 'sm' ? `<div class="mg-hp"><i style="width:${pct}%"></i></div>` : '';
  const html = `<div class="mg-marker ${size}${m.active ? '' : ' defeated'}"><img src="${MAGAKU_IMG}/sigil.webp" alt="">${bar}</div>`;
  const h = size === 'sm' ? px : px + 8;
  return L.divIcon({ className: 'mg-marker-wrap', html, iconSize: [px, h], iconAnchor: [px / 2, h / 2] });
}

function _mgRender() {
  if (!_mgEnsurePanes()) return;
  const seen = new Set();
  for (const m of _mg.list) {
    seen.add(m.pref);
    // 穢れの範囲（退治されたら消える）
    let c = _mg.zones.get(m.pref);
    if (m.active && !c) {
      c = L.circle([m.lat, m.lon], {
        radius: _mg.rules.radius_m, renderer: _mg.renderer, pane: 'magakuZone', interactive: false,
        stroke: true, color: '#6b2a86', weight: 1, opacity: 0.35, dashArray: '2 6',
        fillColor: 'url(#mg-grad)', fillOpacity: 1, className: 'mg-zone',
      }).addTo(map);
      _mg.zones.set(m.pref, c);
      _mgEnsureDefs();
    } else if (m.active && c) {
      c.setLatLng([m.lat, m.lon]);
    } else if (!m.active && c) {
      c.remove();
      _mg.zones.delete(m.pref);
    }
    // 禍工の印
    let mk = _mg.markers.get(m.pref);
    if (!mk) {
      mk = L.marker([m.lat, m.lon], { icon: _mgIcon(m), pane: 'magakuMarker', keyboard: false });
      mk.on('click', () => openMagaku(m.pref));
      mk.addTo(map);
      _mg.markers.set(m.pref, mk);
    } else {
      mk.setLatLng([m.lat, m.lon]);
      mk.setIcon(_mgIcon(m));
    }
  }
  for (const [pref, mk] of _mg.markers) if (!seen.has(pref)) { mk.remove(); _mg.markers.delete(pref); }
  _mgApplyZoomStyle();
  _mgUpdateBadge();
}

// ---- 穢れの表示（画面上部） ----

function _mgUpdateBadge() {
  let el = document.getElementById('magaku-badge');
  const z = magakuZoneHere();
  if (!z) { if (el) el.style.display = 'none'; return; }
  if (!el) {
    el = document.createElement('button');
    el.id = 'magaku-badge';
    el.type = 'button';
    el.className = 'magaku-badge';
    document.body.appendChild(el);
  }
  el.textContent = `穢れ：${z.m.name}（${z.m.pref_name}） ― ${z.m.debuff_label}`;
  el.onclick = () => openMagaku(z.m.pref);
  el.style.display = '';
}

// ---- 読み込み ----

async function magakuRefresh() {
  const p = state.playerPos;
  const q = `deviceId=${encodeURIComponent(DEVICE_ID)}` + (p ? `&lat=${p.lat.toFixed(5)}&lng=${p.lon.toFixed(5)}` : '');
  try {
    const d = await apiGet(`/magaku?${q}`);
    _mg.list = d.magaku || [];
    _mg.rules = d.rules || _mg.rules;
    _mg.hitsToday = d.hits_today ?? 0;
  } catch (e) {
    console.warn('[magaku] fetch failed', e);
    return;
  }
  _mgRender();
  if (_mg.open) _mgRenderModal();
}

// ---- 退治の画面 ----

function _mgEnsureModal() {
  let el = document.getElementById('magaku-modal');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'magaku-modal';
  el.className = 'modal-overlay magaku-overlay';
  el.innerHTML = `<div class="magaku-card"><button type="button" class="modal-close" aria-label="閉じる">×</button><div class="magaku-body"></div></div>`;
  el.querySelector('.modal-close').addEventListener('click', closeMagaku);
  el.addEventListener('click', (e) => { if (e.target === el) closeMagaku(); });
  document.body.appendChild(el);
  return el;
}

function openMagaku(pref) {
  _mg.open = pref;
  _mgEnsureModal().classList.add('show');
  _mgRenderModal();
}

function closeMagaku() {
  _mg.open = null;
  document.getElementById('magaku-modal')?.classList.remove('show');
}

function _mgH(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function _mgRenderModal() {
  const m = _mg.list.find((x) => x.pref === _mg.open);
  const body = document.querySelector('#magaku-modal .magaku-body');
  if (!m || !body) return;
  body.replaceChildren();

  body.appendChild(_mgH('div', 'magaku-faction', '禍 工 ― 人 の 悪 意 の 写 し'));
  const fig = _mgH('div', 'magaku-figure' + (m.active ? '' : ' defeated'));
  const img = _mgH('img');
  img.src = `${MAGAKU_IMG}/${m.type_id}.webp`;
  img.alt = m.name;
  fig.appendChild(img);
  body.appendChild(fig);

  const head = _mgH('div', 'magaku-head');
  head.append(_mgH('span', 'magaku-name', m.name), _mgH('span', 'magaku-kana', m.kana));
  body.appendChild(head);
  body.appendChild(_mgH('div', 'magaku-where', `${m.pref_name}・${m.place}あたり`));
  body.appendChild(_mgH('div', 'magaku-theme', `映すもの：${m.theme}`));
  body.appendChild(_mgH('p', 'magaku-lore', m.lore));

  const hp = _mgH('div', 'magaku-hpbox');
  const bar = _mgH('div', 'magaku-hpbar');
  const fill = _mgH('i');
  fill.style.width = `${Math.max(0, (m.hp / m.max_hp) * 100)}%`;
  bar.appendChild(fill);
  hp.append(_mgH('div', 'magaku-hplabel', `穢れ値 ${m.hp} / ${m.max_hp}（みんなで削る）`), bar);
  body.appendChild(hp);

  if (!m.active) {
    const days = m.respawn_at ? Math.max(0, Math.ceil((Date.parse(m.respawn_at) - Date.now()) / 86400000)) : _mg.rules.respawn_days;
    body.appendChild(_mgH('div', 'magaku-defeated', `退治された。穢れは晴れている。\nおよそ ${days} 日後、別の禍工がこの地に戻ってくる。`));
    return;
  }

  body.appendChild(_mgH('div', 'magaku-debuff', `穢れの範囲（半径${Math.round(_mg.rules.radius_m / 1000)}km）にいる者は、${m.debuff_label}`));

  const p = state.playerPos;
  const dist = p ? _mgDist(p.lat, p.lon, m.lat, m.lon) : null;
  const inRange = dist != null && dist <= _mg.rules.radius_m;
  const near = dist != null && dist <= _mg.rules.near_m;
  const left = Math.max(0, _mg.rules.daily_hits - _mg.hitsToday);
  const sup = currentFaction === 'supernatural';
  const verb = sup ? '鎮める' : '祓う';

  const info = dist == null ? '現在地がわからない'
    : near ? `すぐそば（${Math.round(dist)}m）── 一撃で ${_mg.rules.near_damage} 削れる`
      : inRange ? `穢れの中（${(dist / 1000).toFixed(1)}km）── 一撃で 1 削れる。${_mg.rules.near_m / 1000}km 以内まで近づけば ${_mg.rules.near_damage}`
        : `穢れの範囲の外（あと ${((dist - _mg.rules.radius_m) / 1000).toFixed(1)}km）`;
  body.appendChild(_mgH('div', 'magaku-dist' + (near ? ' near' : ''), info));

  const btn = _mgH('button', 'btn-primary magaku-go' + (sup ? ' sup' : ''), `${verb}（術力 ${_mg.rules.cost}）`);
  btn.type = 'button';
  btn.disabled = !inRange || left <= 0 || _mg.busy;
  btn.addEventListener('click', () => _mgAttack(m.pref));
  body.appendChild(btn);
  body.appendChild(_mgH('div', 'magaku-left', left > 0 ? `今日はあと ${left} 回（1日 ${_mg.rules.daily_hits} 回まで）` : '今日の分は使い切った。明日また'));
}

async function _mgAttack(pref) {
  if (_mg.busy || !state.playerPos) return;
  _mg.busy = true;
  _mgRenderModal();
  const r = await apiPost('/magaku/attack', {
    deviceId: DEVICE_ID, pref, lat: state.playerPos.lat, lng: state.playerPos.lon,
    faction: currentFaction, job: currentRole,
  });
  _mg.busy = false;
  const d = r.data || {};
  if (!r.ok) {
    const msg = {
      OUT_OF_RANGE: '穢れの範囲の外からは届かない',
      DAILY_LIMIT: '今日の分は使い切った。明日また',
      NOT_ENOUGH_JUTSU: `術力が足りない（${d.current ?? 0}）`,
      DEFEATED: 'ひと足先に、誰かが退治した',
    }[d.error] || '一撃が届かなかった';
    showToast(msg, 3000);
    if (d.magaku) _mgReplace(d.magaku);
    if (d.error === 'DAILY_LIMIT') _mg.hitsToday = _mg.rules.daily_hits;
    _mgRenderModal();
    return;
  }
  if (d.jutsu && typeof _jutsu !== 'undefined') {
    _jutsu.current = d.jutsu.current; _jutsu.max = d.jutsu.max;
    if (typeof _renderJutsuHUD === 'function') _renderJutsuHUD();
  }
  _mg.hitsToday = d.hits_today ?? _mg.hitsToday + 1;
  _mgReplace(d.magaku);
  _mgRenderModal();
  _mgHitEffect(d.damage, currentFaction === 'supernatural');
  if (d.defeated) {
    const lines = [`${d.magaku.name}を退治した。${d.magaku.pref_name}の穢れが晴れた。`, `関わった ${d.contributors} 人に経験値 +20`];
    if (d.last_hit) lines.push('称号「禍断ち」を得た');
    if (d.top) lines.push('称号「穢れ払いの要」を得た');
    setTimeout(() => showNotice({ title: '禍 工 退 治', body: lines.join('\n') }), 900);
  } else {
    showToast(`穢れ値を ${d.damage} 削った（経験 +${d.exp_gained}）`, 2500);
  }
  if (d.rank_up) showToast(`ランク${d.rank}に上がった！`, 3500);
}

function _mgReplace(v) {
  const i = _mg.list.findIndex((x) => x.pref === v.pref);
  if (i >= 0) _mg.list[i] = v; else _mg.list.push(v);
  _mgRender();
}

/** 一撃の演出：絵が揺れ、削った数が浮かぶ */
function _mgHitEffect(damage, sup) {
  const fig = document.querySelector('#magaku-modal .magaku-figure');
  if (!fig) return;
  fig.classList.remove('hit');
  void fig.offsetWidth;
  fig.classList.add('hit');
  const n = _mgH('div', 'magaku-dmg' + (sup ? ' sup' : ''), `-${damage}`);
  fig.appendChild(n);
  setTimeout(() => n.remove(), 1200);
}

// ---- つなぎ込み ----

// 現在地が変わったら、穢れの表示を更新する
if (typeof updatePlayerPosition === 'function') {
  const _mgOrigUpdatePos = updatePlayerPosition;
  updatePlayerPosition = function (lat, lon, accuracy) {
    _mgOrigUpdatePos(lat, lon, accuracy);
    _mgUpdateBadge();
  };
}

// 地図ができたら読み込み、以後3分ごとと、画面に戻ったときに読み直す
(function _mgWaitMap() {
  if (!_mgEnsurePanes()) { setTimeout(_mgWaitMap, 1000); return; }
  magakuRefresh();
  setInterval(magakuRefresh, 3 * 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) magakuRefresh(); });
})();
