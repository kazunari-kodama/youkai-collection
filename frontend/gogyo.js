/* ============================================================
 * 魂の気（五行）と、はじめの流れ。設計は docs/gogyo.md
 *   魂問（問い5つ）→ 店主が気を読む → 道（ロール）を選ぶ → confirmRole（app.js）
 *   - 気はサーバーのプロフィール（gogyo）が正。はじめは無料、決め直しは還り札を1枚使う
 *   - 妖怪の気の表は gogyo-data.js（scripts/build-gogyo.mjs で生成）
 * ============================================================ */

const GOGYO_KEY = 'yk_gogyo';

const GOGYO_INFO = {
  wood:  { kanji: '木', name: '木の気', color: '#3f8f5a', trait: '伸びる。寄り添い、育てる。気長で、人の芽を待てる',
           line: '木の気だね。根を張るのに時間はかかるが、張ったら倒れない' },
  fire:  { kanji: '火', name: '火の気', color: '#c8402a', trait: '燃える。惹きつけ、交わる。思い立ったら止まらない',
           line: '火の気だ。あんたの周りは、いつも少しだけ明るい' },
  earth: { kanji: '土', name: '土の気', color: '#b8862b', trait: '受け止める。支え、守る。動かないことを恐れない',
           line: '土の気さ。あんたのそばにいると、妖まで落ち着く' },
  metal: { kanji: '金', name: '金の気', color: '#c9ccd2', trait: '研ぐ。見極め、断つ。筋を通す',
           line: '金の気。刃みたいな目をしてるよ。斬るより、見抜くほうのね' },
  water: { kanji: '水', name: '水の気', color: '#4a78c8', trait: '流れる。聴き、映す。形を変えて、どこへでも入る',
           line: '水の気だね。あんたには、あたしの顔も映って見えるのかい' },
};
/** a が勝つもの（相剋）／a が生むもの（相生） */
const GOGYO_OVERCOMES = { wood: 'earth', earth: 'water', water: 'fire', fire: 'metal', metal: 'wood' };
const GOGYO_GENERATES = { wood: 'fire', fire: 'earth', earth: 'metal', metal: 'water', water: 'wood' };

/** 問い5つ。どの気もちょうど4回ずつ出る。並びは毎回入れ替える */
const GOGYO_QUESTIONS = [
  { situation: '山深き村の祭りに、そなたは招かれた。\n村人らは皆、何かに怯えておるように見える。',
    question: 'そなたは、いかにする。',
    options: [
      { text: '怯える子らの手を引き、灯の明るいほうへ連れてゆく', g: 'wood' },
      { text: '祭りの輪に飛び込み、誰より大きな声で囃す', g: 'fire' },
      { text: '長老の傍らに座り、黙って話の続きを待つ', g: 'earth' },
      { text: '怯えの源がどこにあるか、ひとり村を見て回る', g: 'metal' },
    ] },
  { situation: '廃れた社の前を通りかかった。\n扉は半ば開き、内より微かな気配が漂う。',
    question: 'そなたは、いかにする。',
    options: [
      { text: '崩れた石段を、ひとつずつ積み直してから立ち去る', g: 'earth' },
      { text: '扉の隙間に耳を寄せ、気配が何を語るかを聴く', g: 'water' },
      { text: '鳥居の下に花を一輪手向け、また来ると告げる', g: 'wood' },
      { text: '内に踏み入り、気配の主に名を問う', g: 'fire' },
    ] },
  { situation: '夜の川辺で、ずぶ濡れの子どもがひとり泣いている。\n足もとに、影がない。',
    question: 'そなたは、いかにする。',
    options: [
      { text: '理由を問わず、隣に腰を下ろして泣きやむのを待つ', g: 'water' },
      { text: '影がないのはなぜか、確かめてから声をかける', g: 'metal' },
      { text: '焚き火をおこし、まずは暖を取らせる', g: 'fire' },
      { text: '家まで送ると申し出て、手を差し出す', g: 'wood' },
    ] },
  { situation: '長く仕えた家の主から、二つの頼みを同時に受けた。\n両方は果たせぬ。',
    question: 'そなたは、いかにする。',
    options: [
      { text: 'どちらがより道理に適うか、筋を立てて選ぶ', g: 'metal' },
      { text: '主の顔色の奥にある、本当の望みを汲む', g: 'water' },
      { text: '片方を引き受け、もう片方は信頼できる者に託す', g: 'earth' },
      { text: '寝る間を削ってでも、両方をやり遂げてみせる', g: 'fire' },
    ] },
  { situation: '',
    question: '力を得るとは、そなたにとって、いかなることか。',
    options: [
      { text: '守りたいものを、これからも育てていけること', g: 'wood' },
      { text: '揺らがぬ場所となり、誰かの拠り所になれること', g: 'earth' },
      { text: 'まことと偽りを、見誤らずにいられること', g: 'metal' },
      { text: 'どんな器にも入り、どこへでも届くようになること', g: 'water' },
    ] },
];

/** 道を選ぶ画面の説明。こんな人に向く・物語のはじまり・おすすめの気（目安） */
const ROLE_GUIDE = {
  onmyoji:    { fit: '地図を見て作戦を立てたい人。仲間と結界で陣地を取りたい人。式神で遠くの妖も封じられる',
                story: '式の紙 ── 百年前の客が置いていった式が、あなたに懐く', gogyo: ['metal', 'water'] },
  kitoshi:    { fit: '通勤路や近所など、同じ道をよく歩く人。祈祷の場所で仲間を助けたい人',
                story: '家鳴りの家 ── 夜ごと鳴る古い家から、一通の手紙が届く', gogyo: ['earth', 'wood'] },
  miko:       { fit: '毎日のおみくじなど、運と縁を楽しみたい人。荒れた妖を鎮めたい人',
                story: '布の下の鏡 ── 店主の手鏡が、あなたにだけ「みつけた」と囁く', gogyo: ['water', 'fire'] },
  yojutsushi: { fit: '妖をたくさん集めて、その力で戦いたい人。祓い手と駆け引きしたい人',
                story: '拗ねた提灯 ── 何十年も灯されていない提灯と、取引をする', gogyo: ['fire', 'metal'] },
  yamabushi:  { fit: 'とにかく歩く人。遠出や旅行が好きで、各地を踏破したい人',
                story: '草鞋の紐 ── 里開きの若者に「まだ足が町の足だね」と笑われる', gogyo: ['wood', 'earth'] },
  jujutsushi: { fit: '妖を荒ぶらせて結界を破るなど、裏をかくのが好きな人',
                story: '名を写す ── 白紙の紋帳の最初の頁に、丸い大きな顔の紋が残っている', gogyo: ['water', 'metal'] },
};

const _gq = {
  current: localStorage.getItem(GOGYO_KEY) || null, // 自分の気
  charms: 0,          // 還り札の枚数
  profileLoaded: false,
  mode: 'full',       // full=はじめて（気→道） / first=気だけ（あとから） / rebirth=還り札で問い直し
  idx: 0, score: null, last: null, orders: [], result: null, role: null,
  prompted: false,
};

function gogyoOf(yokaiId) {
  return (typeof GOGYO_YOKAI !== 'undefined' && GOGYO_YOKAI[yokaiId]) || null;
}

/** 自分の気と妖の気の相性（画面の表示用。経験値の上乗せはサーバーが決める） */
function gogyoRelation(yokaiId) {
  const yg = gogyoOf(yokaiId);
  if (!_gq.current || !yg) return null;
  if (GOGYO_OVERCOMES[_gq.current] === yg) return 'koku';
  if (GOGYO_GENERATES[yg] === _gq.current) return 'sho';
  return null;
}

/** 封印・契約・退治の結果に添える一言（サーバーの gogyo_bonus から） */
function gogyoBonusNote(d) {
  const b = d?.gogyo_bonus;
  if (!b) return '';
  return b.relation === 'koku' ? `【気で勝つ 経験+${b.pct}%】` : `【気が生まれる 経験+${b.pct}%】`;
}

/** 陰陽師だけ、地図の妖に気の色の縁取りを付ける（マーカーの style に足す文字列） */
function gogyoMarkerStyle(yokaiId) {
  if (typeof currentRole === 'undefined' || currentRole !== 'onmyoji') return '';
  const g = gogyoOf(yokaiId);
  return g ? `--gogyo:${GOGYO_INFO[g].color}` : '';
}
function gogyoMarkerClass(yokaiId) {
  return gogyoMarkerStyle(yokaiId) ? ' gogyo-ring' : '';
}

function _gqSetCurrent(g) {
  _gq.current = g;
  if (g) localStorage.setItem(GOGYO_KEY, g); else localStorage.removeItem(GOGYO_KEY);
  gogyoRenderMark();
}

/** 上の帯の、職業の札の左に出す気の印（漢字一字・気の色）。押すと「魂の気」の画面 */
function gogyoRenderMark() {
  const m = document.getElementById('gogyo-mark');
  if (!m) return;
  const info = _gq.current && GOGYO_INFO[_gq.current];
  if (!info) { m.hidden = true; return; }
  m.hidden = false;
  m.textContent = info.kanji;
  m.style.setProperty('--gogyo', info.color);
  m.title = `魂の気：${info.name}`;
  m.setAttribute('aria-label', `魂の気：${info.name}`);
}

/** プロフィールを読んだときに呼ばれる（app.js の _reconcileRoleWithRecord） */
function gogyoOnProfile(p) {
  _gq.profileLoaded = true;
  _gq.charms = Number(p?.rebirth_charms ?? 0);
  if (p?.gogyo && GOGYO_INFO[p.gogyo]) _gqSetCurrent(p.gogyo);
  else if (_gq.current) {
    // 端末にだけ気がある（保存に失敗していた）→ 記録にも残す
    apiPut('/player/gogyo', { deviceId: DEVICE_ID, gogyo: _gq.current }).catch(() => {});
  }
}

/* ---------- 画面の切り替え ---------- */

function _gqShow(id) {
  ['rq-intro', 'rq-question', 'rq-reading', 'rq-roles', 'rq-result'].forEach((s) => {
    const el = document.getElementById(s);
    if (el) el.style.display = s === id ? 'flex' : 'none';
  });
  document.querySelector('#role-quiz-modal .rq-wrap')?.scrollTo(0, 0);
}

function _gqOpen(mode) {
  _gq.mode = mode;
  const intro = document.getElementById('rq-intro-text');
  const later = document.getElementById('rq-later');
  if (mode === 'full') {
    intro.innerHTML = '——問う。<br><br>そなたの内に流れる、いまだ名のない気を。<br>これより五つの問いを授ける。<br>正しき答えは、ない。<br><br>答え終えたら、店主がそなたの気を読もう。<br>歩む道は、そのあとで、そなた自身が選ぶがよい。';
  } else if (mode === 'first') {
    intro.innerHTML = '店主が帳場から顔を上げた。<br><br>「そういや、あんたの気を<br>まだ読んでなかったね」<br><br>五つの問いに答えると、<br>あなたの魂の気が決まる。<br>相性の良い妖からは、多くの経験を得られる。';
  } else {
    intro.innerHTML = '還り札を一枚、燃やす。<br><br>そなたの気は、いちど白紙に戻る。<br>五つの問いに、いまのそなたで答えよ。<br><br>（同じ気がまた出ることもある）';
  }
  later.hidden = mode === 'full';
  later.textContent = mode === 'rebirth' ? 'や め る' : 'あ と で';
  document.getElementById('role-quiz-modal').classList.add('show');
  _gqShow('rq-intro');
}

/** はじめて遊ぶ人（ロールが決まっていない）。app.js から呼ばれる */
function showRoleQuiz() {
  if (_gq.current) {
    // 気はもうある（職業を選び直した人など）→ 道を選ぶところから
    _gq.mode = 'full';
    _gq.result = _gq.current;
    document.getElementById('role-quiz-modal').classList.add('show');
    gogyoShowRoles();
    return;
  }
  _gqOpen('full');
}

function gogyoLater() {
  document.getElementById('role-quiz-modal').classList.remove('show');
  if (_gq.mode === 'first') showToast('魂の気は、右上のメニューからいつでも読んでもらえます');
}

/* ---------- 問い ---------- */

function _gqShuffle(n) {
  const a = [...Array(n).keys()];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function gogyoStartQuiz() {
  _gq.idx = 0;
  _gq.score = { wood: 0, fire: 0, earth: 0, metal: 0, water: 0 };
  _gq.last = [];
  _gq.orders = GOGYO_QUESTIONS.map((q) => _gqShuffle(q.options.length));
  _gqShow('rq-question');
  _gqRender();
  if (typeof gtag === 'function') gtag('event', 'gogyo_quiz_start', { mode: _gq.mode });
}

function _gqRender() {
  const q = GOGYO_QUESTIONS[_gq.idx];
  document.getElementById('rq-num').textContent = _gq.idx + 1;
  const situ = document.getElementById('rq-situation');
  situ.textContent = q.situation;
  situ.style.display = q.situation ? '' : 'none';
  document.getElementById('rq-question-text').textContent = q.question;
  const opts = document.getElementById('rq-options');
  opts.innerHTML = '';
  for (const i of _gq.orders[_gq.idx]) {
    const opt = q.options[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rq-option';
    btn.textContent = opt.text;
    btn.onclick = () => _gqSelect(opt.g);
    opts.appendChild(btn);
  }
}

function _gqSelect(g) {
  _gq.score[g]++;
  _gq.last.push(g);
  _gq.idx++;
  if (_gq.idx < GOGYO_QUESTIONS.length) { _gqRender(); return; }
  // 一番多い気。同点なら、同点の中で最後に選んだ答えの気
  const max = Math.max(...Object.values(_gq.score));
  const tied = Object.keys(_gq.score).filter((k) => _gq.score[k] === max);
  let result = tied[0];
  for (let i = _gq.last.length - 1; i >= 0; i--) if (tied.includes(_gq.last[i])) { result = _gq.last[i]; break; }
  _gqDecide(result);
}

async function _gqDecide(g) {
  // 記録に残す（決め直しは還り札を使う。はじめての人は通信に失敗しても端末に残し、あとで記録へ）
  const r = await apiPut('/player/gogyo', { deviceId: DEVICE_ID, gogyo: g });
  if (!r.ok && _gq.mode === 'rebirth') {
    document.getElementById('role-quiz-modal').classList.remove('show');
    showToast(r.status === 402 ? '還り札がありません' : (r.data?.error || '気を記録できませんでした'));
    return;
  }
  if (r.ok && r.data?.rebirth_charms != null) _gq.charms = r.data.rebirth_charms;
  const before = _gq.current;
  _gqSetCurrent(g);
  _gq.result = g;
  if (typeof gtag === 'function') gtag('event', 'gogyo_decided', { gogyo: g, mode: _gq.mode, changed: before && before !== g });

  const info = GOGYO_INFO[g];
  const kanji = document.getElementById('gq-kanji');
  kanji.textContent = info.kanji;
  kanji.style.color = info.color;
  kanji.style.borderColor = info.color;
  document.getElementById('gq-name').textContent = info.name;
  document.getElementById('gq-trait').textContent = info.trait;
  document.getElementById('gq-line').textContent = `「${info.line}」`;
  const beat = GOGYO_INFO[GOGYO_OVERCOMES[g]];
  const born = Object.keys(GOGYO_GENERATES).find((k) => GOGYO_GENERATES[k] === g);
  document.getElementById('gq-effect').textContent =
    `${beat.kanji}の妖に勝ち、${GOGYO_INFO[born].kanji}の妖から生まれる。\nこれらの妖を封じる・契るとき、得られる経験が増える。`;
  document.getElementById('gq-next').textContent = _gq.mode === 'full' ? '道 を 選 ぶ' : '受 け 取 る';
  _gqShow('rq-reading');
}

function gogyoAfterReading() {
  if (_gq.mode === 'full') { gogyoShowRoles(); return; }
  document.getElementById('role-quiz-modal').classList.remove('show');
  showToast(`魂の気：${GOGYO_INFO[_gq.result].name}`);
  if (typeof refreshMarkersForGogyo === 'function') refreshMarkersForGogyo();
}

/* ---------- 道を選ぶ ---------- */

function gogyoShowRoles() {
  const g = _gq.result || _gq.current;
  const lead = document.getElementById('gq-roles-lead');
  const recs = Object.keys(ROLE_GUIDE).filter((r) => g && ROLE_GUIDE[r].gogyo.includes(g));
  lead.textContent = g
    ? `あなたは${GOGYO_INFO[g].name}。${recs.map((r) => ROLE_INFO[r].kanji).join('と')}が合うかもしれない。\nどの道を選んでも、損はない。気になる道を開いて、説明を読んでほしい。`
    : '気になる道を開いて、説明を読んでほしい。';
  const box = document.getElementById('gq-roles');
  box.innerHTML = '';
  for (const [key, info] of Object.entries(ROLE_INFO)) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `gq-role ${info.faction}`;
    card.innerHTML = `<img class="gq-role-emblem" alt=""><span class="gq-role-name"></span><span class="gq-role-faction"></span><span class="gq-role-tag"></span>${recs.includes(key) ? '<span class="gq-role-rec">合う気</span>' : ''}`;
    card.querySelector('img').src = info.emblemImg;
    card.querySelector('.gq-role-name').textContent = info.kanji;
    card.querySelector('.gq-role-faction').textContent = info.factionName;
    card.querySelector('.gq-role-tag').textContent = info.tagline;
    card.onclick = () => _gqShowRole(key);
    box.appendChild(card);
  }
  _gqShow('rq-roles');
}

function _gqShowRole(role) {
  _gq.role = role;
  const info = ROLE_INFO[role];
  const guide = ROLE_GUIDE[role];
  _renderEmblem(document.getElementById('rq-emblem'), info);
  document.getElementById('rq-role-name').textContent = info.kanji;
  document.getElementById('rq-role-reading').textContent = `（${info.reading}）`;
  const fe = document.getElementById('rq-role-faction');
  fe.textContent = `${info.factionName}陣営`;
  fe.style.color = info.faction === 'exorcist' ? '#c8302a' : '#9b59f0';
  document.getElementById('rq-role-tagline').textContent = info.tagline;

  const RANK_LABEL = { C: 'はじめから', B: 'ランクBから', A: 'ランクAから', S: 'ランクSから', SS: 'ランクSSから' };
  const skills = (typeof SKILL_DEFS !== 'undefined' ? SKILL_DEFS[role] : []) ?? [];
  const order = { C: 0, B: 1, A: 2, S: 3, SS: 4 };
  const rankOf = (id) => (typeof SKILL_MIN_RANK !== 'undefined' && SKILL_MIN_RANK[id]) || 'C';
  const g = _gq.result || _gq.current;
  const box = document.getElementById('gq-detail');
  box.innerHTML = `
    <div class="gq-sec"><div class="gq-sec-h">思想</div><p class="gq-desc"></p></div>
    <div class="gq-sec"><div class="gq-sec-h">こんな人に向く</div><p class="gq-fit"></p></div>
    <div class="gq-sec"><div class="gq-sec-h">使える術</div><ul class="gq-skills"></ul></div>
    <div class="gq-sec"><div class="gq-sec-h">物語のはじまり</div><p class="gq-story"></p></div>
    <div class="gq-sec"><div class="gq-sec-h">合う気（目安）</div><p class="gq-rec"></p></div>`;
  box.querySelector('.gq-desc').textContent = info.desc;
  box.querySelector('.gq-fit').textContent = guide.fit;
  box.querySelector('.gq-story').textContent = guide.story;
  box.querySelector('.gq-rec').textContent =
    guide.gogyo.map((k) => GOGYO_INFO[k].name).join('・') +
    (g ? (guide.gogyo.includes(g) ? `（あなたの${GOGYO_INFO[g].name}と合う）` : `（あなたは${GOGYO_INFO[g].name}。どの道でも損はない）`) : '');
  const ul = box.querySelector('.gq-skills');
  [...skills].sort((a, b) => order[rankOf(a.id)] - order[rankOf(b.id)]).forEach((s) => {
    const li = document.createElement('li');
    li.innerHTML = '<b></b><span class="gq-skill-rank"></span><div class="gq-skill-desc"></div>';
    li.querySelector('b').textContent = s.name;
    li.querySelector('.gq-skill-rank').textContent = RANK_LABEL[rankOf(s.id)];
    li.querySelector('.gq-skill-desc').textContent = s.desc.split('。')[0] + '。';
    ul.appendChild(li);
  });
  _gqShow('rq-result');
}

function gogyoConfirmRole() {
  if (!_gq.role) return;
  if (typeof gtag === 'function') {
    const g = _gq.result || _gq.current;
    gtag('event', 'role_chosen', { role: _gq.role, gogyo: g, recommended: !!(g && ROLE_GUIDE[_gq.role].gogyo.includes(g)) });
  }
  confirmRole(_gq.role);
}

/* ---------- あとから遊ぶ人・問い直し ---------- */

/** 魂の気がない人に、他の画面が落ち着いてから一度だけ問いを勧める */
function gogyoPromptIfMissing() {
  if (_gq.prompted || _gq.current || !_gq.profileLoaded) return;
  _gq.prompted = true;
  let tries = 0;
  const tick = () => {
    if (_gq.current) return;
    const busy = document.querySelector('.modal-overlay.show, .reward-overlay, #intro:not(.hide)');
    if (busy && tries++ < 40) { setTimeout(tick, 3000); return; }
    if (!busy) _gqOpen('first');
  };
  setTimeout(tick, 4000);
}

/** メニューの「魂の気」 */
function openGogyoPanel() {
  const g = _gq.current;
  const el = document.createElement('div');
  el.className = 'reward-overlay show gq-panel';
  const info = g && GOGYO_INFO[g];
  el.innerHTML = `
    <div class="reward-card">
      <div class="reward-head">魂 の 気</div>
      ${info ? `<div class="gq-kanji small"></div><div class="gq-panel-name"></div><div class="gq-panel-trait"></div><div class="gq-panel-rel"></div>`
             : '<div class="gq-panel-trait">まだ気を読んでもらっていない。五つの問いに答えると、魂の気が決まる。</div>'}
      <div class="gq-panel-charm"></div>
      <button type="button" class="quest-btn gq-panel-go"></button>
      <button type="button" class="quest-btn gq-panel-close">閉 じ る</button>
    </div>`;
  if (info) {
    const k = el.querySelector('.gq-kanji');
    k.textContent = info.kanji; k.style.color = info.color; k.style.borderColor = info.color;
    el.querySelector('.gq-panel-name').textContent = info.name;
    el.querySelector('.gq-panel-trait').textContent = info.trait;
    const beat = GOGYO_INFO[GOGYO_OVERCOMES[g]];
    const born = GOGYO_INFO[Object.keys(GOGYO_GENERATES).find((x) => GOGYO_GENERATES[x] === g)];
    el.querySelector('.gq-panel-rel').textContent = `${beat.kanji}の妖に勝つ（経験+20%）／${born.kanji}の妖から生まれる（経験+10%）` +
      (currentRole === 'onmyoji' ? '\n陰陽師は、どちらも+10%多く、地図で妖の気が見える' : '');
  }
  const go = el.querySelector('.gq-panel-go');
  const charm = el.querySelector('.gq-panel-charm');
  if (!g) {
    go.textContent = '気 を 読 ん で も ら う';
    go.onclick = () => { el.remove(); _gqOpen('first'); };
    charm.remove();
  } else {
    charm.textContent = `還り札：${_gq.charms}枚（使うと、魂の気を問い直せる）`;
    if (_gq.charms >= 1) {
      go.textContent = '還 り 札 で 問 い 直 す';
      go.onclick = () => { el.remove(); _gqOpen('rebirth'); };
    } else {
      // 還り札は妖怪屋で魄と引き換えられる（shop.js）
      charm.textContent += '\n還り札は、妖怪屋で魄と引き換えられる。';
      go.textContent = '妖 怪 屋 で 還 り 札 を 見 る';
      go.onclick = () => { el.remove(); openShop('goods'); };
    }
  }
  el.querySelector('.gq-panel-close').onclick = () => el.remove();
  el.addEventListener('click', (e) => { if (e.target === el) el.remove(); });
  document.body.appendChild(el);
}

gogyoRenderMark();
