/* ============================================================
 * はじめの一体の案内（初回の封印・契約まで連れていく）
 *
 * 手ほどきの依頼「はじめの一体」（tutorial_first）が済むまで、地図の上部に帯を出す。
 *   受けられる → 妖怪屋で依頼を受けよう
 *   受けている → いちばん近い翡翠の人魂まで点線を引き、残りの距離と方角を出す
 *   報告できる → 妖怪屋へ報告に戻ろう
 * 依頼の状態は story.js の _shop.data、人魂は app.js の computedSpawns を読むだけ。
 * ============================================================ */

const _fc = {
  el: null,
  line: null,
  targetId: null,
  targetEl: null,
  fitted: false,
  pendingFocus: false,
  fetchedAt: Date.now(),
  key: '',
};

/** 近い人魂が別にあっても、この距離（m）以上近くならないと目標を変えない（行ったり来たりを防ぐ） */
const FC_SWITCH_MARGIN_M = 30;
const FC_DIRS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];

function _fcQuestState() {
  if (typeof _shop === 'undefined' || !_shop.data?.quests) return null;
  const q = _shop.data.quests.find((x) => x.id === 'tutorial_first');
  return q ? q.state : null;
}

function _fcBearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** いちばん近い人魂（今の目標が大きく遠くなければ、それを使い続ける） */
function _fcPickTarget(pos) {
  if (typeof computedSpawns === 'undefined') return null;
  const now = Date.now();
  let best = null;
  let current = null;
  for (const { data } of computedSpawns.values()) {
    if (Date.parse(data.expires_at) <= now) continue;
    const d = distanceMeters(pos.lat, pos.lon, data.lat, data.lng);
    if (!best || d < best.d) best = { data, d };
    if (data.spawn_id === _fc.targetId) current = { data, d };
  }
  if (current && best && current.d <= best.d + FC_SWITCH_MARGIN_M) return current;
  return best;
}

function _fcEnsureEl() {
  if (_fc.el) return _fc.el;
  const host = document.querySelector('.hud-top');
  if (!host) return null;
  const el = document.createElement('div');
  el.className = 'fc-guide';
  el.id = 'fc-guide';
  el.hidden = true;
  el.innerHTML = '<span class="fc-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 4 L18 18 L12 15 L6 18 Z" fill="#5fe0b0"/></svg></span>' +
    '<div class="fc-text"><div class="fc-head"></div><div class="fc-sub"></div></div>' +
    '<button type="button" class="fc-btn"></button>';
  el.querySelector('.fc-btn').addEventListener('click', _fcOnButton);
  el.querySelector('.fc-text').addEventListener('click', () => { if (_fc.key === 'nav') fcGuideFocus(); });
  host.appendChild(el);
  _fc.el = el;
  return el;
}

function _fcOnButton() {
  if (_fc.key === 'nav') fcGuideFocus();
  else if (typeof openShop === 'function') openShop();
}

function _fcClearMap() {
  if (_fc.line) { _fc.line.remove(); _fc.line = null; }
  if (_fc.targetEl) { _fc.targetEl.classList.remove('fc-target'); _fc.targetEl = null; }
}

function _fcHide() {
  _fcClearMap();
  _fc.targetId = null;
  _fc.key = '';
  if (_fc.el) _fcSet(_fc.el, 'hidden', true);
}

/** 値が変わったときだけ書き込む（1.5 秒ごとの更新で、同じ内容を書き直して描画をやり直さない） */
function _fcSet(node, prop, val) { if (node[prop] !== val) node[prop] = val; }

function _fcShow(key, { head, sub = '', btn = '', bearing = null }) {
  const el = _fcEnsureEl();
  if (!el) return;
  _fc.key = key;
  _fcSet(el, 'hidden', false);
  if (el.dataset.kind !== key) el.dataset.kind = key;
  _fcSet(el.querySelector('.fc-head'), 'textContent', head);
  const subEl = el.querySelector('.fc-sub');
  _fcSet(subEl, 'textContent', sub);
  _fcSet(subEl, 'hidden', !sub);
  const b = el.querySelector('.fc-btn');
  _fcSet(b, 'textContent', btn);
  _fcSet(b, 'hidden', !btn);
  const arrow = el.querySelector('.fc-arrow');
  _fcSet(arrow, 'hidden', bearing == null);
  if (bearing != null) _fcSet(arrow.style, 'transform', `rotate(${Math.round(bearing)}deg)`);
}

/** 目標の人魂と現在地が両方入るように地図を寄せる */
function fcGuideFocus() {
  if (typeof map === 'undefined' || !map || !state.playerPos) return;
  const t = _fc.targetId && computedSpawns.get(_fc.targetId);
  if (!t) { map.setView([state.playerPos.lat, state.playerPos.lon], 17); return; }
  map.fitBounds(
    [[state.playerPos.lat, state.playerPos.lon], [t.data.lat, t.data.lng]],
    { padding: [70, 70], maxZoom: 18 },
  );
  _fc.fitted = true;
}

function fcGuideUpdate() {
  // 職業が決まる前は出さない（決まると物語と依頼帳が始まる）
  if (typeof currentRole === 'undefined' || !currentRole) return _fcHide();
  const st = _fcQuestState();
  // 起動時に依頼帳を読めなかったときは、間を置いて読み直す
  if (!st && typeof _shopFetch === 'function' && Date.now() - _fc.fetchedAt > 30_000) {
    _fc.fetchedAt = Date.now();
    _shopFetch();
  }
  if (!st || st === 'done' || st === 'locked') return _fcHide();

  const act = currentFaction === 'supernatural' ? '契約' : '封印';

  if (st === 'available') {
    _fcClearMap();
    return _fcShow('accept', {
      head: 'はじめの一体',
      sub: '妖怪屋で、最初の依頼を受けよう',
      btn: '妖怪屋へ',
    });
  }
  if (st === 'ready') {
    _fcClearMap();
    return _fcShow('report', {
      head: `はじめの一体を${act}した`,
      sub: '妖怪屋へ報告に戻ろう',
      btn: '妖怪屋へ',
    });
  }

  // 受けている：人魂まで案内
  const pos = state.playerPos;
  if (!pos) {
    _fcClearMap();
    return _fcShow('wait', {
      head: '現在地を探しています…',
      sub: '位置情報を「許可」にすると、人魂の居場所が分かります',
    });
  }
  const t = _fcPickTarget(pos);
  if (!t) {
    _fcClearMap();
    _fc.targetId = null;
    const mins = 60 - new Date().getMinutes();
    return _fcShow('none', {
      head: '近くに人魂の気配がない',
      sub: `少し歩いてみよう。人魂は毎時0分に湧き直す（あと${mins}分）`,
    });
  }

  const changed = t.data.spawn_id !== _fc.targetId;
  _fc.targetId = t.data.spawn_id;
  const d = Math.round(t.d);
  const bearing = _fcBearing(pos.lat, pos.lon, t.data.lat, t.data.lng);
  const dir = FC_DIRS[Math.round(bearing / 45) % 8];
  const acc = state.playerAccuracy;
  const accNote = acc != null && acc > 50
    ? `位置が定まらない（±${Math.round(acc)}m）。空の開けた所へ` : '';

  if (d <= CAPTURE_RADIUS_M) {
    _fcShow('nav', {
      head: '手が届く！',
      sub: accNote || `地図の人魂に触れて、${act}しよう`,
      btn: '地図で見る',
    });
  } else {
    _fcShow('nav', {
      head: `翡翠の人魂まで あと${d}m（${dir}）`,
      sub: accNote || `${CAPTURE_RADIUS_M}mまで近づくと、${act}できる`,
      btn: '地図で見る',
      bearing,
    });
  }

  // 地図に点線と目印
  if (typeof map === 'undefined' || !map) return;
  const pts = [[pos.lat, pos.lon], [t.data.lat, t.data.lng]];
  if (_fc.line) _fc.line.setLatLngs(pts);
  else {
    _fc.line = L.polyline(pts, {
      color: '#5fe0b0', weight: 3, opacity: 0.85, dashArray: '2 8', lineCap: 'round',
      interactive: false, className: 'fc-line',
    }).addTo(map);
  }
  const mEl = computedSpawns.get(t.data.spawn_id)?.marker.getElement()?.querySelector('.hitodama-marker');
  if (mEl !== _fc.targetEl) {
    if (_fc.targetEl) _fc.targetEl.classList.remove('fc-target');
    _fc.targetEl = mEl || null;
  }
  if (mEl) mEl.classList.add('fc-target');
  if (!_fc.fitted || (changed && _fc.pendingFocus)) {
    _fc.pendingFocus = false;
    fcGuideFocus();
  }
}

/** 依頼を受けた直後に呼ぶ（story.js）。店を閉じて、人魂へ地図を寄せる */
function fcGuideStart() {
  if (typeof closeShop === 'function') closeShop();
  _fc.fitted = false;
  _fc.pendingFocus = true;
  fcGuideUpdate();
}

// 画面が裏に回っている（別のアプリ・タブ）間は更新しない
setInterval(() => { if (!document.hidden) fcGuideUpdate(); }, 1500);
