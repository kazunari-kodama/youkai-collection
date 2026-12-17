/* ============================================================
 * 妖怪屋の売り場（魄で品を買う）と、輪廻の数珠での生まれ変わり（docs/shop.md）
 *   ・妖怪屋の「品を買う」の札（story.js の _shopRender から shopGoodsRender を呼ぶ）
 *   ・職業の札を押したときのダイアログ（app.js の handleBadgeClick から openRebirthDialog を呼ぶ）
 * 品を買う・使うのはログインした人だけ（品と魄はアカウントに持つ）。
 * app.js・story.js・account.js・haku.js の後に読み込む。
 * ============================================================ */

const REBIRTH_ITEM_ID = 'rinne_juzu';
const KAERI_ITEM_ID = 'kaeri_fuda';
const ISOGI_ITEM_ID = 'isogi_fuda';
const _goods = { items: null, owned: {}, busy: false };

async function _goodsToken() {
  return (typeof _hakuHasLogin === 'function' && _hakuHasLogin()) ? await _adminIdToken() : null;
}

async function _goodsFetch(path, { method = 'GET', body } = {}) {
  const token = await _goodsToken();
  if (!token) return { ok: false, status: 401, data: {} };
  try {
    const res = await fetch(API_BASE_URL + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
}

/** 売っている品と、自分の持ち物を読む */
async function shopGoodsLoad() {
  try {
    if (!_goods.items) _goods.items = (await apiGet('/shop/items')).items ?? [];
  } catch (e) { console.warn('[shop] items failed', e); }
  _goods.owned = {};
  const r = await _goodsFetch(`/shop/owned?deviceId=${encodeURIComponent(DEVICE_ID)}`);
  if (r.ok) for (const x of r.data.items ?? []) _goods.owned[x.item_id] = x.count;
  // 還り札は記録に持つ（ログインしていなくても、記録を読んだときの枚数が gogyo.js にある）
  if (!r.ok && typeof _gq !== 'undefined' && _gq.charms > 0) _goods.owned[KAERI_ITEM_ID] = _gq.charms;
  return _goods;
}

const goodsCount = (id) => Number(_goods.owned[id] ?? 0);
const goodsName = (id) => _goods.items?.find((x) => x.id === id)?.name ?? id;

function _gEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** 妖怪屋の「品を買う」の札 */
async function shopGoodsRender(list) {
  list.innerHTML = '<div class="shop-empty">品を並べている…</div>';
  await Promise.all([shopGoodsLoad(), hakuRefresh()]);
  if (_shop.tab !== 'goods') return; // 読んでいるあいだに札を替えた
  list.innerHTML = '';
  const loggedIn = !!_haku.loggedIn;

  const purse = _gEl('div', 'goods-purse');
  const num = _gEl('span', 'goods-purse-num', `${Number(_haku.total ?? 0).toLocaleString()}`);
  purse.append(_gEl('span', 'hk-mark', '魄'), num, _gEl('span', null, ' 魄 を 持 っ て い る'));
  purse.addEventListener('click', openHakuWallet);
  list.appendChild(purse);

  if (!loggedIn) {
    const note = _gEl('div', 'goods-note', '品と引き換えるには、妖怪屋のアカウントでログインしてほしい。品と魄はアカウントに入るので、機種を変えても残る。');
    const b = _gEl('button', 'quest-btn', 'ロ グ イ ン す る');
    b.type = 'button';
    b.addEventListener('click', () => { closeShop(); openLoginModal(); });
    list.append(note, b);
  }

  if (!_goods.items?.length) {
    list.appendChild(_gEl('div', 'shop-empty', '今は売っている品が無い。また来ておくれ。'));
    return;
  }
  list.appendChild(_gEl('div', 'shop-section', '便利な品'));
  for (const it of _goods.items) list.appendChild(_goodsCard(it, loggedIn));
  list.appendChild(_gEl('div', 'fb-note', '魄で引き換えた品は返品できない。品が届かないときは、問い合わせから知らせてほしい。'));
}

function _goodsCard(it, loggedIn) {
  const card = _gEl('div', 'quest-card goods-card');
  const head = _gEl('div', 'quest-head');
  head.append(_gEl('span', 'goods-price', `${it.price.toLocaleString()} 魄`), _gEl('span', 'quest-title', it.name));
  if (it.kana) head.appendChild(_gEl('span', 'goods-kana', it.kana));
  card.appendChild(head);
  card.appendChild(_gEl('div', 'quest-summary', it.desc));

  const have = goodsCount(it.id);
  const max = it.category === 'consumable' ? (it.max_hold ?? 99) : 1;
  if (loggedIn) card.appendChild(_gEl('div', 'quest-reward', `持っている数　${have} / ${max}`));

  const b = _gEl('button', 'quest-btn');
  b.type = 'button';
  const short = it.price - Number(_haku.total ?? 0);
  if (!loggedIn) {
    b.textContent = 'ログインして引き換える';
    b.addEventListener('click', () => { closeShop(); openLoginModal(); });
  } else if (have >= max) {
    b.textContent = 'もう持てない';
    b.disabled = true;
  } else if (short > 0) {
    b.textContent = `魄が足りない（あと ${short.toLocaleString()} 魄）`;
    b.disabled = true;
  } else {
    b.textContent = `${it.price.toLocaleString()} 魄 で 引 き 換 え る`;
    b.addEventListener('click', () => _goodsConfirmBuy(it));
  }
  card.appendChild(b);
  if (it.id === REBIRTH_ITEM_ID && have > 0) {
    card.appendChild(_gEl('div', 'quest-hint', '使うときは、画面右上の職業の札を押しておくれ。'));
  }
  if (it.id === KAERI_ITEM_ID && have > 0) {
    card.appendChild(_gEl('div', 'quest-hint', '使うときは、職業の札の左の気の印（またはメニューの「魂の気」）から。'));
  }
  return card;
}

/** 確かめの札（買う・生まれ変わるの前に出す） */
function _goodsDialog({ title, lead, lines = [], note, okLabel, onOk, danger = false, cancelLabel = 'や め る' }) {
  document.querySelector('.goods-dialog')?.remove();
  const el = _gEl('div', 'reward-overlay show fb-overlay goods-dialog');
  const card = _gEl('div', 'reward-card fb-card');
  card.appendChild(_gEl('div', 'reward-head', title));
  if (lead) card.appendChild(_gEl('div', 'fb-lead', lead));
  if (lines.length) {
    const ul = _gEl('ul', 'goods-lines');
    for (const l of lines) ul.appendChild(_gEl('li', null, l));
    card.appendChild(ul);
  }
  if (note) card.appendChild(_gEl('div', 'fb-note', note));
  if (okLabel) {
    const ok = _gEl('button', 'quest-btn' + (danger ? ' danger' : ''), okLabel);
    ok.type = 'button';
    ok.addEventListener('click', () => { el.remove(); onOk(); });
    card.appendChild(ok);
  }
  const cancel = _gEl('button', 'btn-secondary fb-cancel', cancelLabel);
  cancel.type = 'button';
  cancel.addEventListener('click', () => el.remove());
  card.appendChild(cancel);
  el.appendChild(card);
  document.body.appendChild(el);
  return el;
}

function _goodsConfirmBuy(it) {
  const after = Number(_haku.total ?? 0) - it.price;
  _goodsDialog({
    title: '品 を 引 き 換 え る',
    lead: `「${it.name}」を ${it.price.toLocaleString()} 魄 で引き換える。`,
    lines: [`いまの魄　${Number(_haku.total ?? 0).toLocaleString()} 魄`, `引き換えたあと　${after.toLocaleString()} 魄`],
    note: '遊んで得た魄から先に使う。引き換えた品は返品できない。',
    okLabel: '引 き 換 え る',
    onOk: () => _goodsBuy(it),
  });
}

async function _goodsBuy(it) {
  if (_goods.busy) return;
  _goods.busy = true;
  const buyId = (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const body = { itemId: it.id, buyId, deviceId: DEVICE_ID };
  let r = await _goodsFetch('/shop/buy', { method: 'POST', body });
  // 通信が切れたら、同じ購入IDでもう一度だけ（二重には買わない）
  if (r.status === 0) r = await _goodsFetch('/shop/buy', { method: 'POST', body });
  _goods.busy = false;
  if (r.ok) {
    _goods.owned[it.id] = r.data.count;
    if (it.id === KAERI_ITEM_ID && typeof _gq !== 'undefined') _gq.charms = r.data.count;
    showToast(`「${it.name}」が届いた`, 3000);
    if (typeof gtag === 'function') gtag('event', 'shop_purchase', { item_id: it.id, value: it.price });
  } else if (r.status === 402) {
    showToast('魄が足りなかった');
  } else if (r.status === 409 && r.data?.error === 'NOT_LINKED') {
    showToast('この記録がアカウントに保存されていない。一度ログインし直してから、もう一度', 3500);
  } else if (r.status === 409) {
    showToast('その品は、もう持てない');
  } else if (r.status === 401) {
    showToast('ログインの期限が切れた。もう一度ログインしてほしい');
  } else {
    showToast('引き換えられなかった。電波の良い場所で、もう一度');
  }
  await hakuRefresh();
  if (_shop.el?.classList.contains('show') && _shop.tab === 'goods') _shopRender();
}

/* ---------- 職業の札 → 生まれ変わり ---------- */

/** 職業の札を押したとき: 職業の説明と、輪廻の数珠で生まれ変わる道を出す */
async function openRebirthDialog() {
  const info = ROLE_INFO[currentRole];
  if (!info) return;
  const loggedIn = typeof _hakuHasLogin === 'function' && _hakuHasLogin();
  if (loggedIn) await shopGoodsLoad();
  const have = goodsCount(REBIRTH_ITEM_ID);

  const base = {
    title: `${info.kanji}（${info.reading}）`,
    lead: `${info.factionName}・${info.tagline}\n\n${info.desc}`,
    cancelLabel: '閉 じ る',
  };
  if (!loggedIn) {
    _goodsDialog({ ...base,
      note: '職業を選び直すには、妖怪屋で「輪廻の数珠」を魄と引き換えて使う（ログインが必要）。',
      okLabel: 'ロ グ イ ン す る', onOk: () => openLoginModal() });
  } else if (have < 1) {
    _goodsDialog({ ...base,
      note: '職業を選び直すには「輪廻の数珠」が要る。輪廻の数珠は妖怪屋で魄と引き換えられる。',
      okLabel: '妖 怪 屋 で 数 珠 を 見 る', onOk: () => openShop('goods') });
  } else {
    _goodsDialog({ ...base,
      note: `輪廻の数珠を ${have} つ持っている。使うと職業を選び直して生まれ変われる。`,
      okLabel: '生 ま れ 変 わ る', onOk: _rebirthConfirm });
  }
}

function _rebirthConfirm() {
  _goodsDialog({
    title: '生 ま れ 変 わ る',
    lead: '輪廻の数珠を繰ると、これまでの歩みがすべて消える。',
    lines: ['封印した妖怪（図鑑）', '結界石・結界', '積んだ石・祈祷・術の状態', 'ランクと経験値・依頼の進み', '輪廻の数珠が 1 つ減る'],
    note: '消えないもの：魄、妖怪屋で引き換えた品。消えた歩みは元に戻せない。',
    okLabel: '数 珠 を 繰 っ て 生 ま れ 変 わ る',
    danger: true,
    onOk: _rebirthDo,
  });
}

async function _rebirthDo() {
  if (_goods.busy) return;
  _goods.busy = true;
  showToast('輪廻の数珠を繰っている…', 6000);
  const r = await _goodsFetch('/shop/rebirth', { method: 'POST', body: { deviceId: DEVICE_ID } });
  _goods.busy = false;
  if (!r.ok) {
    const msg = {
      402: '輪廻の数珠を持っていない',
      409: 'この記録がアカウントに保存されていない。一度ログインし直してから、もう一度',
      401: 'ログインの期限が切れた。もう一度ログインしてほしい',
    }[r.status] ?? '生まれ変われなかった（数珠は減っていない）。電波の良い場所で、もう一度';
    showToast(msg, 3500);
    return;
  }
  if (typeof gtag === 'function') gtag('event', 'shop_rebirth', { from_role: currentRole });
  // 職業を消して読み込み直し、初めの職業診断から
  localStorage.removeItem(ROLE_KEY);
  localStorage.removeItem(FACTION_KEY);
  localStorage.removeItem('curse_expires_at');
  location.reload();
}

/* ---- 急ぎ札: 封印・契約の試し間隔を消す（app.js の _renderTryWait がボタンを出す。docs/shop.md §2-7） ---- */

/** 急ぎ札のボタンに持っている枚数を添える（ログインしていなければ求め方を添える） */
async function isogiLabelRefresh() {
  const btn = document.getElementById('btn-isogi');
  if (!btn) return;
  btn.textContent = '急 ぎ 札 を 使 う';
  if (!(await _goodsToken())) return;
  await shopGoodsLoad();
  btn.textContent = `急 ぎ 札 を 使 う（${goodsCount(ISOGI_ITEM_ID)}枚）`;
}

async function useIsogiFuda() {
  const y = state.pendingUnseal;
  if (!y || _goods.busy) return;
  if (!(await _goodsToken())) {
    showToast('急ぎ札は、ログインすると妖怪屋で魄と引き換えに求められる');
    return;
  }
  if (_goods.owned[ISOGI_ITEM_ID] === 0) {
    showToast('急ぎ札を持っていない。妖怪屋で魄と引き換えに求められる');
    return;
  }
  const btn = document.getElementById('btn-isogi');
  _goods.busy = true;
  if (btn) btn.disabled = true;
  const r = await _goodsFetch('/shop/isogi', { method: 'POST', body: { deviceId: DEVICE_ID, youkaiId: y.id } });
  _goods.busy = false;
  if (btn) btn.disabled = false;
  const clearWait = () => {
    const p = sealProgress.get(y.id);
    if (p) sealProgress.set(y.id, { ...p, nextTryAt: undefined });
    _renderTryWait(y.id);
  };
  if (r.ok) {
    _goods.owned[ISOGI_ITEM_ID] = Math.max(0, goodsCount(ISOGI_ITEM_ID) - 1);
    clearWait();
    showToast('急ぎ札で妖の気を鎮めた。すぐに札を投げられる');
    if (typeof gtag === 'function') gtag('event', 'shop_use', { item_id: ISOGI_ITEM_ID });
    return;
  }
  const err = r.data?.error;
  if (r.status === 402) {
    _goods.owned[ISOGI_ITEM_ID] = 0;
    isogiLabelRefresh();
    showToast('急ぎ札を持っていない。妖怪屋で魄と引き換えに求められる');
  } else if (err === 'NOT_WAITING') {
    clearWait();
    showToast('もう待たずに札を投げられる（急ぎ札は減っていない）');
  } else if (err === 'NOT_LINKED' || err === 'NOT_OWNER') {
    showToast('この記録はログイン中のアカウントに結ばれていないので、急ぎ札を使えない');
  } else {
    showToast('急ぎ札を使えなかった。時間をおいて試してください');
  }
}
