/* ============================================================
 * 妖怪図鑑（地域の巻物式）
 *   - 上に地域のタブと達成率。地域を選ぶと都道府県で絞れる
 *   - 名前で探す・並べ替え・状態（迎えた／未発見）・妖力で絞る
 *   - 未発見は図鑑番号つきの影で並べ、押すと地図でその場所へ飛ぶ
 *   - 迎えた妖怪は妖力で枠の色が変わり、封・契・解の判を押す
 *   - 詳細は左右にめくれる（いま並んでいる順）
 * スキルの対象選び（openCollection(skillId)）も同じ画面で行う。
 * app.js の後に読み込み、openCollection を置き換える。
 * ============================================================ */

const ZK_RANKS = { 1: '迷霊', 2: '物怪', 3: '精霊', 4: '御魂', 5: '権現' };

// 都道府県（JIS の順）と地方
const ZK_PREFS = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県',
  '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県',
  '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'];
const ZK_REGIONS = [
  { id: 'tohoku',  name: '北海道・東北', from: 0,  to: 6 },
  { id: 'kanto',   name: '関東',         from: 7,  to: 13 },
  { id: 'chubu',   name: '中部',         from: 14, to: 22 },
  { id: 'kinki',   name: '近畿',         from: 23, to: 29 },
  { id: 'chugoku', name: '中国・四国',   from: 30, to: 38 },
  { id: 'kyushu',  name: '九州・沖縄',   from: 39, to: 46 },
];
const zkPrefIndex = (p) => { const i = ZK_PREFS.indexOf(p); return i < 0 ? 99 : i; };
const zkRegionOf = (p) => ZK_REGIONS.find((r) => { const i = zkPrefIndex(p); return i >= r.from && i <= r.to; })?.id ?? 'other';

const _zk = {
  region: 'all', pref: null, status: 'all', sort: 'no', rank: 0, q: '',
  skillId: null, numbered: null, numberedLen: -1,
  view: [],          // いま並んでいる妖怪（詳細をめくる順）
  detailIndex: -1,
};

const zkGot = (id) => { const a = capturedIds.get(id); return a === 'seal' || a === 'bond' || a === 'release'; };

/** 図鑑番号: 都道府県（北から）→ 読みの順。雑妖は「雑01」〜 */
function zkNumbered() {
  if (_zk.numbered && _zk.numberedLen === youkaiData.length + zatsuyoData.length) return _zk.numbered;
  const main = [...youkaiData].sort((a, b) =>
    (zkPrefIndex(a.prefecture) - zkPrefIndex(b.prefecture))
    || String(a.kana || a.name).localeCompare(String(b.kana || b.name), 'ja'));
  main.forEach((y, i) => { y._no = i + 1; y._noLabel = `No.${String(i + 1).padStart(3, '0')}`; });
  zatsuyoData.forEach((y, i) => { y._no = 1000 + i; y._noLabel = `雑${String(i + 1).padStart(2, '0')}`; });
  _zk.numbered = main;
  _zk.numberedLen = youkaiData.length + zatsuyoData.length;
  return main;
}

/* ------------------------------------------------------------ */
openCollection = function (skillId = null) {
  _zk.skillId = skillId;
  // スキルの対象選びでは、迎えた妖怪だけを出す
  if (skillId) _zk.status = 'got';
  else if (_zk.status === 'got' && _zk.lastWasSkill) _zk.status = 'all';
  _zk.lastWasSkill = !!skillId;
  const modal = document.getElementById('collection-modal');
  modal.classList.add('zukan-modal');
  zkRender();
  modal.classList.add('show');
};

function zkRender() {
  const content = document.getElementById('collection-content');
  const main = zkNumbered();
  const gotMain = main.filter((y) => zkGot(y.id)).length;
  const gotZ = zatsuyoData.filter((y) => zkGot(y.id)).length;

  // ---- 見出し（全体の達成率） ----
  const pct = main.length ? Math.round((gotMain / main.length) * 100) : 0;
  let html = '';
  if (_zk.skillId) html += `<div class="zk-skill-head">${zkSkillTitle(_zk.skillId)} ── 対象を選べ</div>`
    + ((typeof skillShortage === 'function' && skillShortage(_zk.skillId) > 0)
      ? `<div class="zk-skill-short">術力が足りません（あと ${skillShortage(_zk.skillId)}）。歩くか、時間を置くと回復します。</div>`
      : '<div class="zk-skill-hint">妖怪の下の<b>ボタン</b>を押すと発動します。暗くなっている妖怪には使えません。</div>')
    + zkSkillNote(_zk.skillId);
  html += `<div class="zk-progress">
      <div class="zk-progress-label">全国 <b>${gotMain}</b> / ${main.length}<span>雑妖 ${gotZ} / ${zatsuyoData.length}</span></div>
      <div class="zk-progress-bar"><div style="width:${pct}%"></div></div>
    </div>`;

  // ---- 地域のタブ ----
  const regionStats = ZK_REGIONS.map((r) => {
    const ys = main.filter((y) => zkRegionOf(y.prefecture) === r.id);
    return { ...r, total: ys.length, got: ys.filter((y) => zkGot(y.id)).length };
  }).filter((r) => r.total > 0);
  const other = main.filter((y) => zkRegionOf(y.prefecture) === 'other');
  html += '<div class="zk-tabs" role="tablist">';
  html += zkTab('all', '全国', gotMain, main.length);
  for (const r of regionStats) html += zkTab(r.id, r.name, r.got, r.total);
  if (other.length) html += zkTab('other', 'その他', other.filter((y) => zkGot(y.id)).length, other.length);
  if (zatsuyoData.length) html += zkTab('zatsuyo', '雑妖', gotZ, zatsuyoData.length);
  html += '</div>';

  // ---- 都道府県（地域を選んだとき、2県以上あれば） ----
  if (_zk.region !== 'all' && _zk.region !== 'zatsuyo') {
    const prefs = [...new Set(main.filter((y) => zkRegionOf(y.prefecture) === _zk.region).map((y) => y.prefecture))]
      .sort((a, b) => zkPrefIndex(a) - zkPrefIndex(b));
    if (prefs.length > 1) {
      html += '<div class="zk-prefs">';
      html += `<button type="button" class="zk-chip${!_zk.pref ? ' on' : ''}" data-pref="">すべて</button>`;
      for (const p of prefs) {
        const ys = main.filter((y) => y.prefecture === p);
        html += `<button type="button" class="zk-chip${_zk.pref === p ? ' on' : ''}" data-pref="${_attr(p)}">${_escapeHtml(p.replace(/[都府県]$/, ''))} ${ys.filter((y) => zkGot(y.id)).length}/${ys.length}</button>`;
      }
      html += '</div>';
    }
  }

  // ---- 探す・並べ替え・絞り込み ----
  html += `<div class="zk-tools">
      <input type="search" class="zk-search" placeholder="名前で探す" value="${_attr(_zk.q)}" aria-label="名前で探す">
      <select class="zk-sort" aria-label="並べ替え">
        ${[['no', '図鑑番号順'], ['new', '新しく迎えた順'], ['name', '名前順'], ['rank', '妖力の高い順'], ['near', '近い順']]
          .map(([v, t]) => `<option value="${v}"${_zk.sort === v ? ' selected' : ''}>${t}</option>`).join('')}
      </select>
    </div>
    <div class="zk-filters">
      ${[['all', 'すべて'], ['got', '迎えた'], ['unseen', '未発見']]
        .map(([v, t]) => `<button type="button" class="zk-chip${_zk.status === v ? ' on' : ''}" data-status="${v}">${t}</button>`).join('')}
      <select class="zk-rank" aria-label="妖力で絞る">
        <option value="0">妖力：すべて</option>
        ${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${_zk.rank === n ? ' selected' : ''}>${'★'.repeat(n)} ${ZK_RANKS[n]}</option>`).join('')}
      </select>
    </div>`;

  // ---- 並べる ----
  const list = zkFilteredList(main);
  _zk.view = list.filter((y) => zkGot(y.id));
  if (!list.length) {
    html += '<div class="zk-empty">この条件に当てはまる妖怪はいない。</div>';
  } else {
    html += '<div class="zk-grid">' + list.map(zkCard).join('') + '</div>';
  }
  if (_zk.region === 'zatsuyo') html = html.replace('<div class="zk-grid">', '<div class="zk-note">翡翠の人魂に紛れて湧く、小物の妖たち。</div><div class="zk-grid">');

  content.innerHTML = html;
  zkBind(content);
}

function zkTab(id, name, got, total) {
  const done = got === total && total > 0;
  return `<button type="button" class="zk-tab${_zk.region === id ? ' on' : ''}${done ? ' done' : ''}" data-region="${id}">
    <span>${_escapeHtml(name)}</span><small>${got}/${total}</small></button>`;
}

function zkFilteredList(main) {
  let list = _zk.region === 'zatsuyo' ? [...zatsuyoData]
    : _zk.region === 'all' ? [...main]
    : main.filter((y) => zkRegionOf(y.prefecture) === _zk.region && (!_zk.pref || y.prefecture === _zk.pref));
  if (_zk.status === 'got') list = list.filter((y) => zkGot(y.id));
  if (_zk.status === 'unseen') list = list.filter((y) => !zkGot(y.id));
  if (_zk.rank) list = list.filter((y) => (y.youryoku ?? 1) === _zk.rank);
  if (_zk.q) {
    const q = _zk.q.trim();
    // 未発見の名前では探せない（名前が分かってしまうため）
    list = list.filter((y) => zkGot(y.id) && zkShownName(y) !== '？？？'
      && (y.name.includes(q) || String(y.kana || '').includes(q)));
  }
  const byNo = (a, b) => a._no - b._no;
  const at = (y) => (typeof capturedAtMap !== 'undefined' && capturedAtMap.get(y.id)) || '';
  const sorters = {
    no: byNo,
    new: (a, b) => (zkGot(b.id) - zkGot(a.id)) || at(b).localeCompare(at(a)) || byNo(a, b),
    name: (a, b) => (zkGot(b.id) - zkGot(a.id)) || String(a.kana || a.name).localeCompare(String(b.kana || b.name), 'ja'),
    rank: (a, b) => ((b.youryoku ?? 1) - (a.youryoku ?? 1)) || byNo(a, b),
    near: (a, b) => zkDist(a) - zkDist(b) || byNo(a, b),
  };
  list.sort(sorters[_zk.sort] || byNo);
  // スキルの対象選びでは、まだ使える妖怪を前に並べる
  if (_zk.skillId) {
    const usable = (y) => { const b = zkSkillButton(y, capturedIds.get(y.id)); return b && !b.includes('disabled') ? 0 : 1; };
    list.sort((a, b) => usable(a) - usable(b));
  }
  return list;
}

function zkDist(y) {
  if (!state.playerPos || !Number.isFinite(y.lat)) return Infinity;
  return distanceMeters(state.playerPos.lat, state.playerPos.lon, y.lat, y.lon);
}

/** 契約したが真名を解いていない妖怪は名前を伏せる（従来どおり） */
function zkShownName(y) {
  const a = capturedIds.get(y.id);
  if (!zkGot(y.id)) return '？？？';
  if (a === 'bond' && !trueNameLearned.has(y.id)) return '？？？';
  return y.name;
}

function zkCard(y) {
  const a = capturedIds.get(y.id);
  const rank = Math.min(5, Math.max(1, y.youryoku ?? 1));
  const no = `<div class="zk-no">${y._noLabel ?? ''}</div>`;
  if (!zkGot(y.id)) {
    const prog = a === 'in_progress' ? sealProgress.get(y.id) : null;
    const sub = a === 'in_progress'
      ? `封印中 ${prog ? `${prog.progress}/${prog.required}` : ''}`
      : (y.zatsuyo ? '未遭遇' : (y.prefecture ? `${y.prefecture.replace(/[都府県]$/, '')}のどこか` : '未発見'));
    const canFly = !y.zatsuyo && Number.isFinite(y.lat) && !_zk.skillId;
    return `<div class="zk-card unseen${canFly ? ' tappable' : ''}" data-id="${_attr(y.id)}" ${canFly ? `data-fly="${_attr(y.id)}"` : ''}>
      ${no}<div class="zk-img"><img src="${_attr(y.thumb_url || y.camera_url)}" alt="" loading="lazy" onerror="zkImgFallback(this)"></div>
      <div class="zk-label"><div class="zk-name">？？？</div><div class="zk-sub">${_escapeHtml(sub)}</div></div></div>`;
  }
  const stamp = { seal: '封', bond: '契', release: '解' }[a] || '';
  const skillBtn = _zk.skillId ? zkSkillButton(y, a) : '';
  // スキルの対象選びで、使えない（済み・対象外）妖怪は暗く沈める
  const usable = !_zk.skillId || (skillBtn && !skillBtn.includes('disabled'));
  return `<div class="zk-card got rank-${rank}${usable ? '' : ' zk-unusable'}" data-id="${_attr(y.id)}" ${_zk.skillId ? '' : `data-open="${_attr(y.id)}"`}>
    ${no}<div class="zk-img"><img src="${_attr(y.thumb_url || y.camera_url)}" alt="" loading="lazy" onerror="zkImgFallback(this)"></div>
    <div class="zk-label"><div class="zk-name">${_escapeHtml(zkShownName(y))}</div>
    <div class="zk-stars" title="${ZK_RANKS[rank]}">${'★'.repeat(rank)}</div></div>
    ${stamp ? `<div class="zk-stamp s-${a}">${stamp}</div>` : ''}
    ${aragamiSet.has(y.id) ? '<div class="zk-aragami">荒</div>' : ''}
    ${skillBtn}</div>`;
}

/** 絵が読めないとき（画像が未登録など）: サムネ → 大きい絵 → 人魂の印 の順に替える */
function zkImgFallback(img) {
  const card = img.closest('.zk-card');
  const id = card?.dataset.open || card?.dataset.fly || card?.dataset.id;
  const y = id && (youkaiData.find((x) => x.id === id) || zatsuyoData.find((x) => x.id === id));
  if (y && y.camera_url && img.dataset.tried !== 'camera' && img.src !== y.camera_url) {
    img.dataset.tried = 'camera';
    img.src = y.camera_url;
    return;
  }
  img.onerror = null;
  img.src = 'assets/images/hitodama.webp';
  img.classList.add('zk-noimg');
}

function zkBind(root) {
  root.querySelectorAll('.zk-tab').forEach((b) => b.addEventListener('click', () => {
    _zk.region = b.dataset.region; _zk.pref = null; zkRender();
    root.querySelector('.zk-tab.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }));
  root.querySelectorAll('[data-pref]').forEach((b) => b.addEventListener('click', () => { _zk.pref = b.dataset.pref || null; zkRender(); }));
  root.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => { _zk.status = b.dataset.status; zkRender(); }));
  root.querySelector('.zk-sort')?.addEventListener('change', (e) => {
    _zk.sort = e.target.value;
    if (_zk.sort === 'near' && !state.playerPos) showToast('現在地が分からないので、近い順にできない');
    zkRender();
  });
  root.querySelector('.zk-rank')?.addEventListener('change', (e) => { _zk.rank = Number(e.target.value) || 0; zkRender(); });
  const search = root.querySelector('.zk-search');
  search?.addEventListener('input', () => {
    _zk.q = search.value;
    clearTimeout(_zk.qTimer);
    _zk.qTimer = setTimeout(() => {
      const pos = search.selectionStart;
      zkRender();
      const s2 = document.querySelector('#collection-content .zk-search');
      s2?.focus(); try { s2?.setSelectionRange(pos, pos); } catch { /* 古い端末 */ }
    }, 250);
  });
  root.querySelectorAll('[data-open]').forEach((c) => c.addEventListener('click', () => zkOpenDetail(c.dataset.open)));
  root.querySelectorAll('[data-fly]').forEach((c) => c.addEventListener('click', () => {
    const y = youkaiData.find((x) => x.id === c.dataset.fly);
    if (!y) return;
    closeCollection();
    map.flyTo([y.lat, y.lon], 17, { duration: 1.2 });
    const d = zkDist(y);
    showToast(Number.isFinite(d)
      ? `この辺りに、まだ見ぬ妖の気配がする（${d >= 1000 ? `約 ${(d / 1000).toFixed(1)}km` : `約 ${Math.round(d)}m`}）`
      : 'この辺りに、まだ見ぬ妖の気配がする');
  }));
}

/* ---------- 詳細（左右にめくる） ---------- */
async function zkOpenDetail(id) {
  _zk.detailIndex = _zk.view.findIndex((y) => y.id === id);
  closeCollection();
  await showDetail(id);
  zkDecorateDetail(id);
}

function zkDecorateDetail(id) {
  const modal = document.getElementById('detail-modal');
  const inner = modal.querySelector('.modal');
  inner.classList.add('zk-detail');
  // 図鑑番号・迎えた日と場所
  let info = document.getElementById('detail-zukan-info');
  if (!info) {
    info = document.createElement('div');
    info.id = 'detail-zukan-info';
    info.className = 'zk-detail-info';
    document.getElementById('detail-name').insertAdjacentElement('beforebegin', info);
  }
  const y = youkaiData.find((x) => x.id === id) || zatsuyoData.find((x) => x.id === id);
  if (y && zkGot(id)) {
    const a = capturedIds.get(id);
    const verb = { seal: '封印', bond: '契約', release: '解き放った' }[a] || '';
    const at = typeof capturedAtMap !== 'undefined' ? capturedAtMap.get(id) : null;
    const date = at ? zkWareki(at) : '';
    const place = y.zatsuyo ? '翡翠の人魂から' : (y.prefecture ? `${y.prefecture}で` : '');
    const rank = Math.min(5, Math.max(1, y.youryoku ?? 1));
    info.innerHTML = `<span class="zk-d-no">${_escapeHtml(y._noLabel ?? '')}</span>`
      + `<span class="zk-d-rank rank-${rank}">${'★'.repeat(rank)} ${ZK_RANKS[rank]}</span>`
      + `<div class="zk-d-when">${_escapeHtml([date, place, verb].filter(Boolean).join(' '))}</div>`;
    info.style.display = '';
    // 契約していて真名を解いていない妖怪は、詳細でも名前を伏せる（図鑑の一覧と揃える）
    if (zkShownName(y) === '？？？') document.getElementById('detail-name').textContent = '？？？（真名は未だ解けず）';
  } else {
    info.style.display = 'none';
  }
  // めくるボタン
  let nav = document.getElementById('zk-detail-nav');
  if (!nav) {
    nav = document.createElement('div');
    nav.id = 'zk-detail-nav';
    nav.className = 'zk-detail-nav';
    nav.innerHTML = '<button type="button" class="zk-prev" aria-label="前の妖怪">‹</button><span class="zk-pos"></span><button type="button" class="zk-next" aria-label="次の妖怪">›</button>';
    inner.appendChild(nav);
    nav.querySelector('.zk-prev').addEventListener('click', () => zkFlip(-1));
    nav.querySelector('.zk-next').addEventListener('click', () => zkFlip(1));
    zkBindSwipe(inner);
  }
  const has = _zk.detailIndex >= 0 && _zk.view.length > 1;
  nav.style.display = has ? '' : 'none';
  if (has) nav.querySelector('.zk-pos').textContent = `${_zk.detailIndex + 1} / ${_zk.view.length}`;
}

async function zkFlip(dir) {
  if (_zk.detailIndex < 0 || _zk.view.length < 2) return;
  _zk.detailIndex = (_zk.detailIndex + dir + _zk.view.length) % _zk.view.length;
  const id = _zk.view[_zk.detailIndex].id;
  const inner = document.querySelector('#detail-modal .modal');
  inner.classList.remove('flip-l', 'flip-r');
  void inner.offsetWidth;
  inner.classList.add(dir > 0 ? 'flip-l' : 'flip-r');
  await showDetail(id);
  zkDecorateDetail(id);
}

function zkBindSwipe(el) {
  let x0 = null, y0 = null;
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) zkFlip(dx < 0 ? 1 : -1);
  }, { passive: true });
}

/** 地図のマーカーなど、図鑑以外から詳細を開いたときは「めくる」を出さない */
const _zkOrigCloseDetail = closeDetail;
closeDetail = function () {
  _zk.detailIndex = -1;
  const nav = document.getElementById('zk-detail-nav');
  if (nav) nav.style.display = 'none';
  const info = document.getElementById('detail-zukan-info');
  if (info) info.style.display = 'none';
  return _zkOrigCloseDetail();
};

function zkWareki(iso) {
  try {
    return new Intl.DateTimeFormat('ja-JP-u-ca-japanese', { era: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));
  } catch { return iso.slice(0, 10); }
}

/* ---------- スキルの対象選び（従来の openCollection(skillId) と同じボタン） ---------- */
/* 図鑑から妖怪を選ぶスキルの共通部品: 発動中はボタンを止め、ほかのボタンも受け付けない */
let _zkBusy = false;
async function zkRun(button, fn) {
  if (_zkBusy) return;
  _zkBusy = true;
  const label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = '発動中…'; }
  try {
    await fn();
  } finally {
    _zkBusy = false;
    // 結果を反映して並べ直したあとは、新しいボタンに入れ替わっている
    if (button && document.body.contains(button)) { button.disabled = false; button.textContent = label; }
  }
}

function zkSkillTitle(skillId) {
  const revealName = currentRole && (SKILL_DEFS[currentRole] ?? []).find((s) => s.id === 'reveal')?.name;
  return { reveal: revealName || '真名解明', utsushidori: '写し取り', tamafuri: '魂振', noroi: '妖術', shoujutsu: '召喚術' }[skillId] || '';
}

function zkSkillNote(skillId) {
  if (skillId !== 'noroi' && skillId !== 'shoujutsu') return '';
  const released = [...capturedIds.values()].filter((v) => v === 'release').length;
  return `<div class="skill-note">${skillId === 'noroi' ? '妖術' : '召喚術'}は「解除済み」の妖怪に使う。いま解除済みは ${released} 体。<br>契約した妖怪を「解き放つ」と解除済みになる（図鑑には残る）。</div>`;
}

function zkSkillButton(y, a) {
  const job = _currentJob();
  // 術力が足りなければ、発動ボタンは止める（解き放つは術力を使わないので止めない）
  const short = typeof skillShortage === 'function' ? skillShortage(_zk.skillId) : 0;
  const costBtn = (label, call, extra) => short > 0
    ? `<button type="button" class="skill-action-btn zk-skill-btn zk-done" disabled>術力不足（あと${short}）</button>`
    : btn(label, call, extra);
  const id = _attr(y.id);
  // どのスキルも zkRun を通す（発動中はボタンを止め、二重押しを防ぐ）
  const btn = (label, call, extra = '') => `<button type="button" class="skill-action-btn zk-skill-btn ${extra}" onclick="event.stopPropagation();zkRun(this, () => ${call})">${label}</button>`;
  const sk = _zk.skillId;
  if (sk === 'reveal' && (a === 'seal' || a === 'bond')) {
    if (trueNameLearned.has(y.id)) return '<button type="button" class="skill-action-btn zk-skill-btn zk-done" disabled>真名判明済</button>';
    return costBtn('真名を解く', `activateReveal('${id}')`, 'zk-act');
  }
  if (sk === 'utsushidori' && a === 'bond' && job === 'jujutsushi') return costBtn('力を写し取る', `openUtsushidoriPicker('${id}')`, 'juju-btn');
  if (sk === 'tamafuri' && (a === 'seal' || a === 'bond') && job === 'jujutsushi') {
    return aragamiSet.has(y.id)
      ? '<button type="button" class="skill-action-btn zk-skill-btn juju-btn" disabled>荒魂化済</button>'
      : costBtn('魂を振る', `activateTamafuri('${id}')`, 'juju-btn');
  }
  if ((sk === 'noroi' || sk === 'shoujutsu') && (a === 'seal' || a === 'bond') && job === 'yojutsushi') return btn('解き放つ', `releaseYoukai('${id}')`, 'zk-release');
  if (sk === 'noroi' && a === 'release' && job === 'yojutsushi') return costBtn('妖術を施す', `activateNoroi('${id}')`, 'zk-noroi');
  if (sk === 'shoujutsu' && a === 'release' && job === 'yojutsushi') return costBtn('この妖怪を召喚', `selectShoujutsuSummon('${id}')`, 'zk-summon');
  return '';
}
