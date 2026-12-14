/* ============================================================
 * 使い（家にいる間に進む依頼）とうわさ帳
 *  妖怪屋の「使い」の札で、図鑑の妖怪を1体選んで使いに出す。3・6・12時間で帰ってきて、
 *  経験値と「うわさ話」（学術モードの全国伝承データから）を持ち帰る。
 *  招き手は契った妖怪本人が、祓い手は職業ごとの術（式神・護符・神使）が出かける。
 *  使いに出している間も、妖怪はスキルでふつうに使える。
 * ============================================================ */

const _er = { data: null, picking: false, busy: false, timer: null, poll: null };

/** 職業ごとの使いの言い回し。{n} に妖怪の名前が入る */
const ERRAND_STYLE = {
  onmyoji:    { who: '式神',  send: '式 を 放 つ',     sent: '紙の式神が「{n}」の札を手がかりに、その故郷へ飛んでいった。', out: '式神が{n}の故郷を巡っている', back: '式神が戻った',   heard: '式神が読み取ってきた話' },
  kitoshi:    { who: '護符',  send: '護 符 を 届 け る', sent: '「{n}」の札を添えた護符を、ゆかりの土地の家々へ届けに出した。', out: '護符が{n}ゆかりの家々を巡っている', back: '護符の礼が届いた', heard: '護符を受け取った家で聞いた話' },
  miko:       { who: '神使',  send: '神 に 問 う',     sent: '神に「{n}」のことを問うと、神使の白狐が駆けていった。', out: '神使が{n}の故郷へ駆けている', back: '神使が戻った',   heard: '神使が運んできたお告げ' },
  jujutsushi: { who: '妖',    send: '使 い に 出 す',   sent: '紋で結んだ「{n}」に、土地を探らせに出した。', out: '{n}が土地を探っている', back: '{n}が戻った',   heard: '{n}が探ってきた話' },
  yamabushi:  { who: '妖',    send: '道 案 内 を 頼 む', sent: '山の仲間の「{n}」に、ふるさとへの道案内を頼んだ。', out: '{n}がふるさとの山を歩いている', back: '{n}が戻った',   heard: '{n}が山で聞いてきた話' },
  yojutsushi: { who: '妖',    send: '取 引 を す る',   sent: '「{n}」と取引をして、使いを頼んだ。対価は帰ってきてから。', out: '{n}が使いに出ている', back: '{n}が戻った',   heard: '{n}が仕入れてきた話' },
};

function _erStyle() {
  const role = (typeof currentRole !== 'undefined' && currentRole) || 'onmyoji';
  return ERRAND_STYLE[role] || ERRAND_STYLE.onmyoji;
}
const _erFill = (t, n) => t.replaceAll('{n}', n || '妖');

/** 図鑑に出している名前（契約していて真名を解いていない妖怪は伏せる） */
function _erName(id, fallback) {
  const y = (typeof youkaiData !== 'undefined' && youkaiData.find((x) => x.id === id))
    || (typeof zatsuyoData !== 'undefined' && zatsuyoData.find((x) => x.id === id));
  if (y && typeof zkShownName === 'function') return zkShownName(y);
  return y?.name || fallback || '妖';
}

async function errandsFetch() {
  try {
    _er.data = await apiGet(`/errands?deviceId=${encodeURIComponent(DEVICE_ID)}`);
    // 端末の時計のずれを吸収する（サーバーの時刻との差）
    _er.data._skew = Date.parse(_er.data.now) - Date.now();
    _er.fetchedAt = Date.now();
  } catch (e) {
    console.warn('[errands] fetch failed', e);
  }
  _erUpdateBadge();
  return _er.data;
}

const _erNow = () => Date.now() + (_er.data?._skew || 0);

function _erLeft(iso) {
  const ms = Date.parse(iso) - _erNow();
  if (ms <= 0) return '帰ってきた';
  const total = Math.ceil(ms / 60_000);
  const h = Math.floor(total / 60), m = total % 60;
  if (h && !m) return `あと${h}時間`;
  return h ? `あと${h}時間${m}分` : `あと${m}分`;
}

/** 妖怪屋の「使い」の札を描く（story.js の _shopRender から呼ばれる） */
async function errandsRender(list) {
  // 1分以内に読んだばかりなら、そのまま使う（受け取りや出発の直後に二度読まない）
  const fresh = _er.data && _er.fetchedAt && Date.now() - _er.fetchedAt < 60_000;
  if (!fresh) list.innerHTML = '<div class="shop-empty">帳場を確かめている…</div>';
  const d = fresh ? _er.data : await errandsFetch();
  if (!d) { list.innerHTML = '<div class="shop-empty">帳場を開けなかった。電波の良い場所で、もう一度。</div>'; return; }
  if (_shop.tab !== 'errands') return;
  list.innerHTML = '';
  if (_er.picking) { _erRenderPicker(list); return; }

  const st = _erStyle();
  const intro = document.createElement('div');
  intro.className = 'quest-hint er-intro';
  intro.textContent = `図鑑の妖怪を手がかりに、${st.who === '妖' ? '妖' : st.who}を使いに出せる。帰ってきたら、その土地のうわさ話を持ち帰る。使いに出しても、妖怪はふつうに使えるよ。`;
  list.appendChild(intro);

  const h = document.createElement('div');
  h.className = 'shop-section';
  h.textContent = `使い　${d.out.length}/${d.slots}`;
  list.appendChild(h);

  for (const e of d.out) list.appendChild(_erOutCard(e));
  if (d.out.length < d.slots) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quest-btn er-new';
    b.textContent = '＋ 使 い を 出 す';
    b.addEventListener('click', () => { _er.picking = true; errandsRender(list); });
    list.appendChild(b);
  } else if (d.slots < 3) {
    const n = document.createElement('div');
    n.className = 'quest-hint';
    n.textContent = 'ランクが上がると、同時に出せる使いが増える。';
    list.appendChild(n);
  }
  const cap = document.createElement('div');
  cap.className = 'er-cap';
  cap.textContent = `使いで得た経験　今日 ${d.daily_exp_used}/${d.daily_exp_cap}（上限を超えても、うわさ話は持ち帰る）`;
  list.appendChild(cap);

  // うわさ帳
  const rh = document.createElement('div');
  rh.className = 'shop-section';
  rh.textContent = `うわさ帳　${d.rumors.length}`;
  list.appendChild(rh);
  if (!d.rumors.length) {
    const e = document.createElement('div');
    e.className = 'shop-empty';
    e.textContent = '使いが持ち帰ったうわさ話が、ここに溜まっていくよ。';
    list.appendChild(e);
  }
  for (const r of d.rumors) list.appendChild(rumorCard(r));

  clearInterval(_er.timer);
  _er.timer = setInterval(() => {
    if (!_shop.el?.classList.contains('show') || _shop.tab !== 'errands' || _er.picking) { clearInterval(_er.timer); return; }
    list.querySelectorAll('[data-returns]').forEach((el) => {
      const ready = Date.parse(el.dataset.returns) <= _erNow();
      el.querySelector('.er-left').textContent = _erLeft(el.dataset.returns);
      if (ready && !el.classList.contains('ready')) errandsRender(list);
    });
  }, 30_000);
}

function _erOutCard(e) {
  const st = _erStyle();
  const name = _erName(e.youkai_id, e.youkai_name);
  const ready = Date.parse(e.returns_at) <= _erNow();
  const card = document.createElement('div');
  card.className = 'quest-card er-card' + (ready ? ' state-ready ready' : ' state-active');
  card.dataset.returns = e.returns_at;
  const total = e.hours * 3600_000;
  const pct = Math.min(100, Math.max(0, Math.round((1 - (Date.parse(e.returns_at) - _erNow()) / total) * 100)));
  card.innerHTML = `
    <div class="quest-head"><span class="quest-grade">${e.hours}時間</span><span class="quest-title"></span></div>
    <div class="quest-obj"><span class="er-what"></span><span class="quest-count er-left"></span><div class="quest-bar"><div style="width:${pct}%"></div></div></div>`;
  card.querySelector('.quest-title').textContent = ready ? _erFill(st.back, name) : name;
  card.querySelector('.er-what').textContent = _erFill(st.out, name);
  card.querySelector('.er-left').textContent = _erLeft(e.returns_at);
  if (ready) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quest-btn ready';
    b.textContent = 'う わ さ を 聞 く';
    b.addEventListener('click', () => _erClaim(e, b));
    card.appendChild(b);
  }
  return card;
}

/** 使いに出す妖怪を選ぶ（迎えた＝封じた・契った妖怪） */
function _erRenderPicker(list) {
  const d = _er.data;
  const outIds = new Set(d.out.map((e) => e.youkai_id));
  const all = [...(typeof youkaiData !== 'undefined' ? youkaiData : []), ...(typeof zatsuyoData !== 'undefined' ? zatsuyoData : [])];
  const mine = all.filter((y) => ['seal', 'bond'].includes(capturedIds.get(y.id)))
    .sort((a, b) => String(capturedAtMap?.get(b.id) || '').localeCompare(String(capturedAtMap?.get(a.id) || '')));

  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'er-back';
  back.textContent = '‹ 帳場にもどる';
  back.addEventListener('click', () => { _er.picking = false; errandsRender(list); });
  list.appendChild(back);

  const h = document.createElement('div');
  h.className = 'shop-section';
  h.textContent = 'どの妖怪を手がかりにする？';
  list.appendChild(h);
  const hint = document.createElement('div');
  hint.className = 'quest-hint';
  hint.textContent = 'その妖怪の伝承地のあたりから、うわさ話を持ち帰る。長く出すほど、まだ会っていない妖怪の手がかりが混じりやすい。';
  list.appendChild(hint);

  // 時間の選択
  const durs = document.createElement('div');
  durs.className = 'er-durs';
  if (!_er.hours) _er.hours = 6;
  for (const du of d.durations) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'er-dur' + (du.hours === _er.hours ? ' on' : '');
    b.innerHTML = `<b>${du.hours}時間</b><span>経験 +${du.exp}</span>`;
    b.addEventListener('click', () => { _er.hours = du.hours; durs.querySelectorAll('.er-dur').forEach((x) => x.classList.toggle('on', x === b)); });
    durs.appendChild(b);
  }
  list.appendChild(durs);

  if (!mine.length) {
    const e = document.createElement('div');
    e.className = 'shop-empty';
    e.textContent = 'まだ迎えた妖怪がいない。地図で妖怪を封じるか契ってから、また来ておくれ。';
    list.appendChild(e);
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'er-grid';
  for (const y of mine) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'er-pick';
    const busy = outIds.has(y.id);
    b.disabled = busy;
    b.innerHTML = '<img alt="" loading="lazy"><span></span>';
    b.querySelector('img').src = y.thumb_url || y.camera_url || '';
    b.querySelector('span').textContent = busy ? '使いに出ている' : _erName(y.id, y.name);
    b.addEventListener('click', () => _erStart(y, list));
    grid.appendChild(b);
  }
  list.appendChild(grid);
}

async function _erStart(y, list) {
  if (_er.busy) return;
  _er.busy = true;
  const r = await apiPost('/errands', { deviceId: DEVICE_ID, youkaiId: y.id, hours: _er.hours || 6 });
  _er.busy = false;
  if (!r.ok) {
    const msg = { 'No free slot': '今は、これ以上使いを出せない。', 'Already out': 'その妖怪は、もう使いに出ている。', 'Not captured': 'まだ迎えていない妖怪は選べない。' }[r.data?.error];
    showToast(msg || r.data?.error || '使いを出せなかった');
    return;
  }
  const name = _erName(y.id, y.name);
  showToast(_erFill(_erStyle().sent, name), 3500);
  _er.picking = false;
  await errandsFetch();
  errandsRender(list);
  if (r.data?.daily_done?.length && typeof onDailyDone === 'function') setTimeout(() => onDailyDone(r.data.daily_done), 1200);
}

async function _erClaim(e, btn) {
  if (_er.busy) return;
  _er.busy = true;
  btn.disabled = true;
  btn.textContent = '聞 い て い る …';
  const r = await apiPost('/errands/claim', { deviceId: DEVICE_ID, errand_id: e.errand_id });
  _er.busy = false;
  if (!r.ok) {
    btn.disabled = false;
    btn.textContent = 'う わ さ を 聞 く';
    showToast(r.data?.error === 'Not returned yet' ? 'まだ帰ってきていない。' : (r.data?.error || 'うわさを聞けなかった'));
    return;
  }
  await errandsFetch();
  _erShowRumor(e, r.data);
  if (_shop.el?.classList.contains('show') && _shop.tab === 'errands') errandsRender(document.getElementById('shop-list'));
  // 経験値でランクが上がったら、依頼帳とスキルの解放を更新する
  if (r.data.rank_up) {
    showToast(`ランク${r.data.rank}に上がった！`, 3500);
    if (typeof _shopFetch === 'function') _shopFetch();
    if (typeof refreshJutsuHUD === 'function') refreshJutsuHUD();
  }
}

/** 受け取ったうわさ話を大きく見せる */
function _erShowRumor(e, res) {
  const st = _erStyle();
  const name = _erName(e.youkai_id, e.youkai_name);
  const ov = document.createElement('div');
  ov.className = 'modal-overlay show er-rumor-overlay';
  ov.innerHTML = `
    <div class="er-rumor-paper">
      <div class="er-rumor-from"></div>
      <div class="er-rumor-body"></div>
      <div class="er-rumor-exp"></div>
      <button type="button" class="quest-btn">う わ さ 帳 に 綴 じ る</button>
    </div>`;
  ov.querySelector('.er-rumor-from').textContent = _erFill(st.back, name) + '。';
  const body = ov.querySelector('.er-rumor-body');
  if (res.rumor) body.appendChild(rumorCard({ ...res.rumor, youkai_id: e.youkai_id, youkai_name: e.youkai_name }, true));
  else body.textContent = 'めぼしい話は、もう聞き尽くしてしまったようだ。';
  ov.querySelector('.er-rumor-exp').textContent = res.exp_gained > 0
    ? `経験 +${res.exp_gained}${res.exp_capped ? '（今日の上限に達した）' : ''}`
    : '今日は使いで得られる経験の上限に達している。';
  ov.querySelector('button').addEventListener('click', () => ov.remove());
  document.body.appendChild(ov);
}

/** うわさ話の札。図鑑の詳細でも使う */
function rumorCard(r, open = false) {
  const st = _erStyle();
  const name = _erName(r.youkai_id, r.youkai_name);
  const c = document.createElement('div');
  c.className = 'er-rumor' + (open ? ' open' : '');
  c.innerHTML = `
    <div class="er-r-head"><span class="er-r-name"></span><span class="er-r-cat"></span></div>
    <div class="er-r-meta"></div>
    <div class="er-r-text"></div>
    <div class="er-r-foot"></div>`;
  c.querySelector('.er-r-name').textContent = r.name;
  c.querySelector('.er-r-cat').textContent = r.category || '';
  c.querySelector('.er-r-meta').textContent = `${_erFill(st.heard, name)}${r.place ? `　── ${r.place}` : ''}`;
  c.querySelector('.er-r-text').textContent = r.summary;
  const foot = c.querySelector('.er-r-foot');
  if (r.hint) {
    const hb = document.createElement('button');
    hb.type = 'button';
    hb.className = 'er-hint';
    hb.textContent = `それと、${r.hint.prefecture || 'このあたり'}で見慣れない影を見たという話も ── 地図で見る`;
    hb.addEventListener('click', (ev) => {
      ev.stopPropagation();
      document.querySelectorAll('.er-rumor-overlay').forEach((o) => o.remove());
      if (typeof closeShop === 'function') closeShop();
      if (typeof closeDetail === 'function') closeDetail();
      if (typeof map !== 'undefined' && map) map.flyTo([r.hint.lat, r.hint.lon], 16);
    });
    foot.appendChild(hb);
  }
  const a = document.createElement('a');
  a.className = 'er-academic';
  a.href = 'academic.html';
  a.textContent = '原文と出典は学術モードで';
  a.addEventListener('click', (ev) => ev.stopPropagation());
  foot.appendChild(a);
  c.addEventListener('click', () => c.classList.toggle('open'));
  return c;
}

/** 地図の「妖怪屋」ボタンの印に、帰ってきた使いを足す */
function _erUpdateBadge() {
  const btn = document.getElementById('btn-yokaiya');
  if (!btn || !_er.data) return;
  const back = _er.data.out.some((e) => Date.parse(e.returns_at) <= _erNow());
  if (back) {
    btn.dataset.badge = '帰';
    btn.classList.add('has-badge', 'badge-ready');
  } else if (btn.dataset.badge === '帰') {
    btn.dataset.badge = '';
    btn.classList.remove('has-badge', 'badge-ready');
    if (typeof _updateShopBadge === 'function') _updateShopBadge();
  }
}

// 依頼帳の印を描き直したあとにも、帰ってきた使いの印を重ねる
if (typeof _updateShopBadge === 'function') {
  const _origShopBadge = _updateShopBadge;
  _updateShopBadge = function () { _origShopBadge(); _erUpdateBadge(); };
}

// 図鑑の詳細に、その妖怪の使いが持ち帰ったうわさ話を出す
if (typeof zkDecorateDetail === 'function') {
  const _origDecorate = zkDecorateDetail;
  zkDecorateDetail = function (id) {
    _origDecorate(id);
    let box = document.getElementById('detail-rumors');
    if (!box) {
      box = document.createElement('div');
      box.id = 'detail-rumors';
      box.className = 'er-detail';
      const nav = document.getElementById('zk-detail-nav');
      (nav?.parentElement || document.querySelector('#detail-modal .modal')).insertBefore(box, nav || null);
    }
    const rs = (_er.data?.rumors || []).filter((r) => r.youkai_id === id);
    box.innerHTML = '';
    box.style.display = rs.length ? '' : 'none';
    if (!rs.length) return;
    const h = document.createElement('div');
    h.className = 'er-detail-h';
    h.textContent = `この妖怪を手がかりに聞いたうわさ　${rs.length}`;
    box.appendChild(h);
    for (const r of rs) box.appendChild(rumorCard(r));
  };
}

// 起動後と、画面に戻ってきたときに使いの様子を確かめる（帰ってきたら印を出す）
function _erStartPolling() {
  if (typeof DEVICE_ID === 'undefined' || !DEVICE_ID) return;
  errandsFetch();
  clearInterval(_er.poll);
  _er.poll = setInterval(() => { if (!document.hidden) _erUpdateBadge(); }, 60_000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && _er.data) errandsFetch(); });
setTimeout(_erStartPolling, 4000);

// 店を開き直したら、選びかけの画面ではなく帳場から見せる
if (typeof openShop === 'function') {
  const _origOpenShop = openShop;
  openShop = function (...args) { _er.picking = false; return _origOpenShop(...args); };
}
