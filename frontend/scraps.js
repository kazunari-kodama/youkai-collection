/* ============================================================
 * 紙切れ（地図に散らばる学術データ）
 *  全国の伝承地に、古い紙切れの印を散らしておく。その場所まで行かなくても、
 *  術力を使ってタップで開ける。見せるのは名前・場所・書き出しまでで、
 *  原文と出典は学術モードで読む（学術モードの値打ちを守るため）。
 *  一度開いた紙切れは、何度でも無料で読み直せる。
 * ============================================================ */

const _sc = { layer: null, markers: new Map(), cost: 10, timer: null, busy: false, minZoom: 12 };

/** id から決まる小さな傾き（紙切れが一枚ずつ違う向きに落ちているように） */
function _scTilt(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (Math.abs(h) % 50) - 25;
}

function _scIcon(id, opened) {
  const tilt = _scTilt(id);
  const svg = `
    <svg viewBox="0 0 24 28" width="22" height="26" aria-hidden="true">
      <path d="M3 2 L19 1 L21 6 L20 11 L22 17 L20 26 L12 25 L4 27 L2 20 L4 13 L2 7 Z"
            fill="${opened ? '#cdbf9f' : '#efe2c2'}" stroke="#6b4a2a" stroke-width="1"/>
      <path d="M6 7 H17 M6 11 H16 M6 15 H17 M6 19 H13" stroke="${opened ? '#9a8a6c' : '#5a3a22'}" stroke-width="1.1" stroke-linecap="round" opacity="0.75"/>
      ${opened ? '<circle cx="17" cy="21" r="3.2" fill="none" stroke="#b0302a" stroke-width="1.2"/>' : ''}
    </svg>`;
  return L.divIcon({
    className: 'scrap-marker' + (opened ? ' opened' : ''),
    html: `<div style="transform:rotate(${tilt}deg)">${svg}</div>`,
    iconSize: [22, 26],
    iconAnchor: [11, 13],
  });
}

function _scEnsureLayer() {
  if (_sc.layer || typeof map === 'undefined' || !map) return !!_sc.layer;
  map.createPane('scraps');
  map.getPane('scraps').style.zIndex = 450; // 妖怪の印（600）より下
  _sc.layer = L.layerGroup().addTo(map);
  map.on('moveend zoomend', () => { clearTimeout(_sc.timer); _sc.timer = setTimeout(scrapsRefresh, 400); });
  scrapsRefresh();
  return true;
}

async function scrapsRefresh() {
  if (!_sc.layer) return;
  if (map.getZoom() < _sc.minZoom) {
    _sc.layer.clearLayers();
    _sc.markers.clear();
    return;
  }
  const b = map.getBounds().pad(0.2);
  const q = `deviceId=${encodeURIComponent(DEVICE_ID)}&minLat=${b.getSouth().toFixed(4)}&maxLat=${b.getNorth().toFixed(4)}&minLng=${b.getWest().toFixed(4)}&maxLng=${b.getEast().toFixed(4)}`;
  let d;
  try { d = await apiGet(`/scraps?${q}`); } catch (e) { console.warn('[scraps] fetch failed', e); return; }
  _sc.cost = d.cost ?? _sc.cost;
  // 印が増えすぎたら（スマホで重くなるので300個まで）、見えている範囲のものだけ置き直す
  if (_sc.markers.size > 300) { _sc.layer.clearLayers(); _sc.markers.clear(); }
  for (const s of d.scraps || []) {
    const had = _sc.markers.get(s.id);
    if (had) {
      if (!!s.opened !== had.opened) { had.marker.setIcon(_scIcon(s.id, !!s.opened)); had.opened = !!s.opened; }
      continue;
    }
    const m = L.marker([s.lat, s.lon], { icon: _scIcon(s.id, !!s.opened), pane: 'scraps', keyboard: false });
    m.on('click', () => _scTap(s.id));
    m.addTo(_sc.layer);
    _sc.markers.set(s.id, { marker: m, opened: !!s.opened });
  }
}

function _scTap(id) {
  const rec = _sc.markers.get(id);
  if (rec?.opened) { _scOpen(id); return; }
  const cur = typeof _jutsu !== 'undefined' ? _jutsu.current : null;
  const enough = cur === null || cur >= _sc.cost;
  const ov = document.createElement('div');
  ov.className = 'modal-overlay show scrap-overlay';
  ov.innerHTML = `
    <div class="scrap-paper scrap-ask">
      <div class="scrap-ask-icon">${_scIcon(id, false).options.html}</div>
      <div class="scrap-ask-text">古い紙切れが落ちている。<br>何かの伝承が書きつけてあるようだ。</div>
      <button type="button" class="quest-btn scrap-go"></button>
      <button type="button" class="scrap-cancel">そのままにしておく</button>
    </div>`;
  const go = ov.querySelector('.scrap-go');
  go.textContent = enough ? `術力 ${_sc.cost} を使って開く` : `術力が足りない（${cur}/${_sc.cost}）`;
  go.disabled = !enough;
  go.addEventListener('click', () => { ov.remove(); _scOpen(id); });
  ov.querySelector('.scrap-cancel').addEventListener('click', () => ov.remove());
  ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
}

async function _scOpen(id) {
  if (_sc.busy) return;
  _sc.busy = true;
  const r = await apiPost('/scraps/open', { deviceId: DEVICE_ID, id });
  _sc.busy = false;
  if (!r.ok) {
    if (r.status === 402) {
      showToast(`術力不足（${r.data?.current ?? 0}/${r.data?.cost ?? _sc.cost}）— 歩くか時間を置いて回復`);
      if (typeof _jutsu !== 'undefined' && r.data?.current !== undefined) { _jutsu.current = r.data.current; if (typeof _renderJutsuHUD === 'function') _renderJutsuHUD(); }
    } else {
      showToast(r.data?.error || '紙切れを開けなかった');
    }
    return;
  }
  const d = r.data;
  if (d.jutsu && typeof _jutsu !== 'undefined') { _jutsu.current = d.jutsu.current; _jutsu.max = d.jutsu.max; if (typeof _renderJutsuHUD === 'function') _renderJutsuHUD(); }
  const rec = _sc.markers.get(id);
  if (rec && !rec.opened) { rec.marker.setIcon(_scIcon(id, true)); rec.opened = true; }
  _scShow(d);
  if (d.rank_up) {
    showToast(`ランク${d.rank}に上がった！`, 3500);
    if (typeof refreshJutsuHUD === 'function') refreshJutsuHUD();
  }
}

function _scShow(d) {
  const s = d.scrap;
  const ov = document.createElement('div');
  ov.className = 'modal-overlay show scrap-overlay';
  ov.innerHTML = `
    <div class="scrap-paper">
      <div class="scrap-head"><span class="scrap-name"></span><span class="scrap-cat"></span></div>
      <div class="scrap-place"></div>
      <div class="scrap-teaser"></div>
      <div class="scrap-torn">── ここから先は、紙が破れて読めない ──</div>
      <a class="scrap-academic" href="academic.html?from=game">続きと出典は学術モードで読める</a>
      <div class="scrap-exp"></div>
      <button type="button" class="quest-btn">閉 じ る</button>
    </div>`;
  ov.querySelector('.scrap-name').textContent = s.name;
  ov.querySelector('.scrap-cat').textContent = s.category || '';
  ov.querySelector('.scrap-place').textContent = s.place ? `── ${s.place}` : '';
  ov.querySelector('.scrap-teaser').textContent = s.teaser;
  ov.querySelector('.scrap-exp').textContent = d.already ? '前に開いた紙切れ' : (d.exp_gained > 0 ? `経験 +${d.exp_gained}` : '');
  ov.querySelector('button').addEventListener('click', () => ov.remove());
  ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
}

// 地図ができたら紙切れを散らす（app.js の initMap は妖怪データを読んだあとに走る）
(function _scWaitMap() {
  if (_scEnsureLayer()) return;
  setTimeout(_scWaitMap, 1000);
})();
