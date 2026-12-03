/* ============================================================
 * 物語の場面と妖怪屋（依頼の受注・報告）
 *  - 場面: 背景＋立ち絵＋和紙のテキスト枠で進むノベル風の画面
 *  - 妖怪屋: 店主・朱野 番から依頼を受け、達成したら報告して報酬を受け取る
 * app.js の currentRole / currentFaction / DEVICE_ID / apiGet / apiPost / showToast を使う。
 * ============================================================ */

const STORY_SEEN_KEY = 'yokai_story_seen';   // 再生済みの場面 ID（JSON 配列）

const STORY_ASSETS = {
  bg: {
    exterior: 'assets/story/bg_yokaiya_exterior.webp',
    interior: 'assets/story/bg_yokaiya_interior.webp',
    night:    'assets/story/bg_yokaiya_night.webp',
  },
  sprite: {
    ban: 'assets/story/ban_stand.webp',
  },
};

/** ロールごとの位（C→S）。見習いから始まり、ランクが上がるごとに一人前になっていく */
const ROLE_RANK_NAMES = {
  onmyoji:    { C: '陰陽生',     B: '陰陽師', A: '陰陽博士',     S: '陰陽頭' },
  kitoshi:    { C: '祈祷見習い', B: '祈祷師', A: '加持の祈祷師', S: '大祈祷師' },
  miko:       { C: '巫',         B: '神子',   A: '斎',           S: '大斎' },
  yojutsushi: { C: '契り見習い', B: '妖術師', A: '百鬼の取次',   S: '百鬼の主' },
  yamabushi:  { C: '新客',       B: '度衆',   A: '先達',         S: '大先達' },
  jujutsushi: { C: '写し手',     B: '呪術師', A: '紋の匠',       S: '書き換えの大家' },
};

function _storyCtx() {
  const role = (typeof currentRole !== 'undefined' && currentRole) || 'onmyoji';
  const faction = (typeof currentFaction !== 'undefined' && currentFaction) || 'exorcist';
  const rank = _shop.data?.rank || 'C';
  const info = (typeof ROLE_INFO !== 'undefined' && ROLE_INFO[role]) || { kanji: '視える者' };
  const sup = faction === 'supernatural';
  return {
    faction, role, rank,
    vars: {
      role: info.kanji,
      rankName: ROLE_RANK_NAMES[role]?.[rank] ?? ROLE_RANK_NAMES[role]?.C ?? '見習い',
      side: sup ? '招き手' : '祓い手',
      act: sup ? '契約' : '封印',
    },
  };
}

/* ------------------------------------------------------------
 * 台本
 *  text  : 文字列、または { exorcist, supernatural } で陣営ごとに出し分け。{role} などを差し込める
 *  who   : 'ban' なら店主の立ち絵を出す。null なら地の文
 *  name  : 名札（省略時は地の文）
 *  bg    : 背景を切り替える
 *  fx    : 'appear'（墨が滲むように登場）/ 'shadow'（赤い大きな影）/ 'bell'（鈴の音の揺れ）
 *  choices: [{ text, reply: [行…] }] 選んだ答えに応じて差し込む行
 * ------------------------------------------------------------ */
const BAN = '朱野 番';
const SCENES = {
  prologue_meet: {
    title: '序 視える者',
    lines: [
      { bg: 'exterior', text: '夕暮れの帰り道。スマホの画面の端を、翡翠色の灯がよぎった。' },
      { text: '振り向いても、何もいない。けれど画面越しには、確かに視える。灯はふわりと揺れて、細い路地の奥へ消えていく。' },
      { text: '路地の突き当たりに、古びた店があった。暖簾には「妖怪屋」。' },
      { text: '――ちりん。どこかで、鈴が鳴った。', fx: 'bell' },
      { bg: 'interior', who: 'ban', name: '？？？', fx: 'appear', text: 'いらっしゃい。……おや。その灯が視えて、ここまで来たのかい。' },
      { who: 'ban', name: '？？？', text: '珍しいねえ。今どき、視える人なんて、そうはいないよ。' },
      { who: 'ban', name: '？？？', text: '聞きたいことがありそうな顔だ。', choices: [
        { text: 'ここは、何の店？', reply: [
          { who: 'ban', name: '？？？', text: '古道具屋さ。お面に鏡に、古いお札。持ち主に忘れられた物ばかりだよ。' },
          { who: 'ban', name: '？？？', text: 'それと、もうひとつ。――妖にまつわる「依頼」を、取り次いでる。' },
        ]},
        { text: 'あの翡翠色の灯は？', reply: [
          { who: 'ban', name: '？？？', text: '人魂さ。縫い目からこぼれた、小さな妖の灯だよ。' },
          { who: 'ban', name: '？？？', text: '悪さをするほどの力はない。けれど、放っておけば迷い続ける。' },
        ]},
      ]},
      { who: 'ban', name: '？？？', text: 'この国には、人の世と、人ならぬものの世がある。そのあいだには「縫い目」があってね。' },
      { who: 'ban', name: '？？？', text: '近ごろ、その縫い目があちこちで綻んでる。行き場をなくした荒魂が、町に漏れ出しているのさ。' },
      { who: 'ban', name: '？？？', text: {
        exorcist:     'あんたの目……ああ、「閉じ直す」側の目だ。荒魂を鎮めて、本来の世へ還す。祓い手の目をしてる。',
        supernatural: 'あんたの目……ああ、「開け放つ」側の目だ。居場所をなくした妖を招いて、結ぶ。招き手の目をしてる。',
      }},
      { who: 'ban', name: '？？？', text: '見たところ、{role}の素質があるね。とはいえ今はまだ「{rankName}」。見習いってところだ。' },
      { who: 'ban', name: '？？？', text: 'なに、最初はみんな見習いさ。依頼をこなして腕を上げれば、そのうち一人前の{role}になれる。' },
      { who: 'ban', name: BAN, text: '申し遅れたね。わたしは朱野 番（あけの ばん）。この店の、まあ、店番みたいなもんさ。' },
      { who: 'ban', name: BAN, text: 'わたしは、どっちの味方でもない。祓い手の依頼も、招き手の依頼も、等しく取り次ぐ。それがこの店の決まりでね。' },
      { who: 'ban', name: BAN, text: 'ただし、腕に見合わない仕事は回せない。難しい依頼は、ランクが上がってからだよ。' },
      { who: 'ban', fx: 'shadow', text: 'ふいに、提灯の灯がゆらいだ。壁に映った店主の影が、ありえないほど大きく――赤く――' },
      { who: 'ban', name: BAN, text: '……ん？　どうかしたかい。' },
      { who: 'ban', text: '瞬きをすると、影はもう、ただの影だった。' },
      { who: 'ban', name: BAN, text: 'さて。手始めに、ひとつ頼まれてくれないかい。依頼帳を見せよう。' },
    ],
  },

  tutorial_accept: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, text: '店の外に、さっきの翡翠色の灯が漂ってるだろう。あれは近くに湧いた小さな妖さ。' },
      { who: 'ban', name: BAN, text: '地図で灯を見つけたら、そばまで歩いていってごらん。十三メートルまで近づけば、手が届く。' },
      { who: 'ban', name: BAN, text: {
        exorcist:     '札で封じて、図鑑に収めておいで。それが祓い手の作法だ。',
        supernatural: '契りを結んで、図鑑に迎えておいで。術力を少し使うから、覚えておくんだよ。',
      }},
      { who: 'ban', name: BAN, text: '済んだら、またこの店に顔を出しな。報告を聞いてから、報酬を渡すよ。' },
      { who: 'ban', name: BAN, text: '暖簾はいつでも出してある。地図の右にある「妖怪屋」から来ておくれ。' },
    ],
  },

  tutorial_report: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'おかえり。……ふふ、ちゃんと{act}できたみたいだね。' },
      { who: 'ban', name: BAN, text: 'どうだい、思ったより怖くなかったろう。あの子らは小さい。本当に骨が折れるのは、名のある妖さ。' },
      { who: 'ban', name: BAN, text: 'これは約束の報酬。それと――今日からあんたは「妖怪屋の客」だ。' },
      { who: 'ban', name: BAN, text: '依頼帳に、次の仕事を出しておいたよ。腕が上がれば、もっと面白い依頼も回してあげよう。' },
      { who: 'ban', name: BAN, fx: 'shadow', text: '……楽しみにしてるよ。あんたが、どんな顔を見せてくれるのか。' },
    ],
  },
};

/* ------------------------------------------------------------
 * 場面の再生
 * ------------------------------------------------------------ */
const _scene = { el: null, queue: [], idx: 0, typing: null, onEnd: null, waitingChoice: false };

function _storyEnsureDom() {
  if (_scene.el) return _scene.el;
  const el = document.createElement('div');
  el.className = 'modal-overlay story-overlay';
  el.id = 'story-overlay';
  el.innerHTML = `
    <div class="story-bg" id="story-bg"></div>
    <div class="story-shadow" id="story-shadow"></div>
    <img class="story-sprite" id="story-sprite" alt="">
    <div class="story-title" id="story-title"></div>
    <button class="story-skip" id="story-skip" type="button">スキップ ▶▶</button>
    <div class="story-box" id="story-box">
      <div class="story-name" id="story-name"></div>
      <div class="story-text" id="story-text"></div>
      <div class="story-choices" id="story-choices"></div>
      <div class="story-next" id="story-next">▼</div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('#story-box').addEventListener('click', _storyAdvance);
  el.querySelector('#story-sprite').addEventListener('click', _storyAdvance);
  el.querySelector('#story-bg').addEventListener('click', _storyAdvance);
  el.querySelector('#story-skip').addEventListener('click', (e) => { e.stopPropagation(); _storyEnd(); });
  _scene.el = el;
  return el;
}

function _storyFill(text, ctx) {
  const raw = typeof text === 'string' ? text : (text?.[ctx.faction] ?? text?.exorcist ?? '');
  return raw.replace(/\{(\w+)\}/g, (m, k) => ctx.vars[k] ?? m);
}

function _storySeen() {
  try { return new Set(JSON.parse(localStorage.getItem(STORY_SEEN_KEY) || '[]')); } catch { return new Set(); }
}
function _storyMarkSeen(id) {
  try { const s = _storySeen(); s.add(id); localStorage.setItem(STORY_SEEN_KEY, JSON.stringify([...s])); } catch {}
}

/** 場面を再生する。終わったら onEnd を呼ぶ */
function playScene(id, onEnd) {
  const sc = SCENES[id];
  if (!sc) { onEnd?.(); return; }
  const el = _storyEnsureDom();
  _scene.queue = [...sc.lines];
  _scene.idx = 0;
  _scene.onEnd = onEnd || null;
  _scene.id = id;
  _scene.ctx = _storyCtx();
  const title = el.querySelector('#story-title');
  title.textContent = sc.title || '';
  title.classList.toggle('show', !!sc.title);
  el.querySelector('#story-sprite').classList.remove('show', 'appear');
  el.classList.add('show');
  _storyShowLine();
}

function _storyShowLine() {
  const el = _scene.el;
  const line = _scene.queue[_scene.idx];
  if (!line) { _storyEnd(); return; }
  if (_scene.idx > 0) el.querySelector('#story-title').classList.remove('show');

  if (line.bg) el.querySelector('#story-bg').style.backgroundImage = `url(${STORY_ASSETS.bg[line.bg]})`;

  const sprite = el.querySelector('#story-sprite');
  if (line.who) {
    if (!sprite.src.endsWith(STORY_ASSETS.sprite[line.who])) sprite.src = STORY_ASSETS.sprite[line.who];
    if (!sprite.classList.contains('show') || line.fx === 'appear') {
      sprite.classList.remove('appear'); void sprite.offsetWidth;
      sprite.classList.add('show', 'appear');
    }
  } else {
    sprite.classList.remove('show');
  }

  const shadow = el.querySelector('#story-shadow');
  shadow.classList.remove('on'); void shadow.offsetWidth;
  if (line.fx === 'shadow') shadow.classList.add('on');
  if (line.fx === 'bell') { el.classList.remove('bell'); void el.offsetWidth; el.classList.add('bell'); }

  const nameEl = el.querySelector('#story-name');
  nameEl.textContent = line.name || '';
  nameEl.style.visibility = line.name ? 'visible' : 'hidden';
  el.querySelector('#story-text').classList.toggle('narration', !line.name);

  const choicesEl = el.querySelector('#story-choices');
  choicesEl.innerHTML = '';
  _scene.waitingChoice = false;
  el.querySelector('#story-next').style.visibility = 'hidden';

  _storyType(_storyFill(line.text, _scene.ctx), () => {
    if (line.choices?.length) {
      _scene.waitingChoice = true;
      for (const ch of line.choices) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'story-choice';
        b.textContent = ch.text;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          _scene.queue.splice(_scene.idx + 1, 0, ...(ch.reply || []));
          _scene.waitingChoice = false;
          _scene.idx++;
          _storyShowLine();
        });
        choicesEl.appendChild(b);
      }
    } else {
      el.querySelector('#story-next').style.visibility = 'visible';
    }
  });
}

function _storyType(text, done) {
  const t = _scene.el.querySelector('#story-text');
  clearInterval(_scene.typing?.timer);
  let i = 0;
  t.textContent = '';
  const timer = setInterval(() => {
    i++;
    t.textContent = text.slice(0, i);
    if (i >= text.length) { clearInterval(timer); _scene.typing = null; done(); }
  }, 38);
  _scene.typing = { timer, text, done };
}

function _storyAdvance() {
  if (_scene.typing) {
    // 文字送りの途中なら、全文を出す
    clearInterval(_scene.typing.timer);
    const { text, done } = _scene.typing;
    _scene.typing = null;
    _scene.el.querySelector('#story-text').textContent = text;
    done();
    return;
  }
  if (_scene.waitingChoice) return;
  _scene.idx++;
  _storyShowLine();
}

function _storyEnd() {
  clearInterval(_scene.typing?.timer);
  _scene.typing = null;
  if (_scene.id) _storyMarkSeen(_scene.id);
  _scene.el?.classList.remove('show', 'bell');
  const cb = _scene.onEnd;
  _scene.onEnd = null;
  cb?.();
}

/* ------------------------------------------------------------
 * 妖怪屋（依頼帳）
 * ------------------------------------------------------------ */
const _shop = { el: null, data: null, busy: false };

const SHOP_GREETINGS = [
  'いらっしゃい。今日はどの依頼にする？',
  '腕に見合う仕事を選びな。無理は禁物だよ。',
  '縫い目の綻びは待っちゃくれない。さあ、どれにする？',
  'おや、また来たね。茶でも出そうか。……冗談さ。',
];

function _shopEnsureDom() {
  if (_shop.el) return _shop.el;
  const el = document.createElement('div');
  el.className = 'modal-overlay shop-overlay';
  el.id = 'shop-overlay';
  el.innerHTML = `
    <div class="shop-bg"></div>
    <img class="shop-sprite" src="${STORY_ASSETS.sprite.ban}" alt="朱野 番">
    <div class="shop-bubble" id="shop-bubble"></div>
    <button class="shop-close" type="button" aria-label="店を出る">×</button>
    <div class="shop-ledger">
      <div class="shop-head">
        <div class="shop-title">妖 怪 屋 <span>依頼帳</span></div>
        <div class="shop-status" id="shop-status"></div>
      </div>
      <div class="shop-list" id="shop-list"></div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('.shop-close').addEventListener('click', closeShop);
  _shop.el = el;
  return el;
}

async function _shopFetch() {
  try {
    _shop.data = await apiGet(`/quests?deviceId=${encodeURIComponent(DEVICE_ID)}`);
  } catch (e) {
    console.warn('[shop] quests fetch failed', e);
  }
  _updateShopBadge();
  return _shop.data;
}

/** 妖怪屋を開く */
async function openShop() {
  const el = _shopEnsureDom();
  el.classList.add('show');
  el.querySelector('#shop-bubble').textContent = SHOP_GREETINGS[Math.floor(Math.random() * SHOP_GREETINGS.length)];
  el.querySelector('#shop-list').innerHTML = '<div class="shop-empty">依頼帳をめくっている…</div>';
  const data = await _shopFetch();
  if (!data) {
    el.querySelector('#shop-list').innerHTML = '<div class="shop-empty">依頼帳を開けなかった。電波の良い場所で、もう一度。</div>';
    return;
  }
  _shopRender();
}

function closeShop() {
  _shop.el?.classList.remove('show');
}

const QUEST_STATE_ORDER = { ready: 0, active: 1, available: 2, locked: 3, done: 4 };
const QUEST_SECTION = {
  ready:     '報告できる依頼',
  active:    '受けている依頼',
  available: '受けられる依頼',
  locked:    'まだ受けられない依頼',
  done:      '済んだ依頼',
};

function _shopRender() {
  const el = _shop.el;
  const d = _shop.data;
  const ctx = _storyCtx();
  el.querySelector('#shop-status').textContent =
    `ランク${d.rank}・${ctx.vars.rankName}　受注 ${d.active_count}/${d.active_limit}`;

  const list = el.querySelector('#shop-list');
  list.innerHTML = '';
  const sorted = [...d.quests].sort((a, b) => (QUEST_STATE_ORDER[a.state] - QUEST_STATE_ORDER[b.state]) || (a.grade - b.grade));
  let lastState = null;
  for (const q of sorted) {
    if (q.state !== lastState) {
      const h = document.createElement('div');
      h.className = 'shop-section';
      h.textContent = QUEST_SECTION[q.state];
      list.appendChild(h);
      lastState = q.state;
    }
    list.appendChild(_shopCard(q));
  }
}

function _shopCard(q) {
  const card = document.createElement('div');
  card.className = `quest-card state-${q.state}`;

  const head = document.createElement('div');
  head.className = 'quest-head';
  const grade = document.createElement('span');
  grade.className = 'quest-grade';
  grade.textContent = q.grade_label;
  grade.title = `難度${q.grade_label}（ランク${q.required_rank}以上）`;
  const title = document.createElement('span');
  title.className = 'quest-title';
  title.textContent = q.title;
  head.append(grade, title);
  if (q.kind === 'tutorial') {
    const tag = document.createElement('span');
    tag.className = 'quest-tag';
    tag.textContent = '手ほどき';
    head.appendChild(tag);
  }
  card.appendChild(head);

  const sum = document.createElement('div');
  sum.className = 'quest-summary';
  sum.textContent = q.summary;
  card.appendChild(sum);

  for (const o of q.objectives) {
    const row = document.createElement('div');
    row.className = 'quest-obj';
    const label = document.createElement('span');
    label.textContent = o.label;
    const count = document.createElement('span');
    count.className = 'quest-count';
    count.textContent = `${o.current}/${o.count}`;
    const bar = document.createElement('div');
    bar.className = 'quest-bar';
    const fill = document.createElement('div');
    fill.style.width = `${Math.round((o.current / o.count) * 100)}%`;
    bar.appendChild(fill);
    row.append(label, count, bar);
    card.appendChild(row);
  }

  const rw = document.createElement('div');
  rw.className = 'quest-reward';
  rw.textContent = `報酬：経験 +${q.rewards.exp}` + (q.rewards.title ? `・称号「${q.rewards.title}」` : '');
  card.appendChild(rw);

  if (q.state === 'locked') {
    const lr = document.createElement('div');
    lr.className = 'quest-lock';
    lr.textContent = q.lock_reasons.join('／');
    card.appendChild(lr);
  }

  const btnLabel = { available: '依 頼 を 受 け る', ready: '報 告 す る' }[q.state];
  if (btnLabel) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quest-btn' + (q.state === 'ready' ? ' ready' : '');
    b.textContent = btnLabel;
    b.addEventListener('click', () => (q.state === 'ready' ? _shopReport(q) : _shopAccept(q)));
    card.appendChild(b);
  } else if (q.state === 'active') {
    const p = document.createElement('div');
    p.className = 'quest-hint';
    p.textContent = '目標を果たしたら、この店に報告に来ておくれ。';
    card.appendChild(p);
  }
  return card;
}

async function _shopAccept(q) {
  if (_shop.busy) return;
  _shop.busy = true;
  const res = await apiPost('/quests/accept', { deviceId: DEVICE_ID, quest_id: q.id });
  _shop.busy = false;
  if (!res.ok) {
    const why = res.data?.reasons?.join('／') || res.data?.error || '受注できなかった';
    showToast(`受注できない：${why}`);
    await _shopFetch(); _shopRender();
    return;
  }
  await _shopFetch();
  const after = () => { _shopRender(); showToast(`依頼「${q.title}」を受けた`); };
  if (q.scenes?.accept) { playScene(q.scenes.accept, after); } else { after(); }
}

async function _shopReport(q) {
  if (_shop.busy) return;
  _shop.busy = true;
  const res = await apiPost('/quests/report', { deviceId: DEVICE_ID, quest_id: q.id });
  _shop.busy = false;
  if (!res.ok) {
    showToast(`報告できない：${res.data?.error || 'エラー'}`);
    await _shopFetch(); _shopRender();
    return;
  }
  const r = res.data;
  await _shopFetch();
  const after = () => {
    _shopRender();
    let msg = `依頼「${q.title}」達成　経験 +${r.exp_gained}`;
    if (r.title) msg += `\n称号「${r.title}」を得た`;
    if (r.rank_up) {
      const ctx = _storyCtx();
      msg += `\nランク${r.rank}に上がった——「${ROLE_RANK_NAMES[ctx.role]?.[r.rank] ?? ''}」`;
    }
    showToast(msg, 4000);
  };
  if (r.scene) { playScene(r.scene, after); } else { after(); }
}

/** 地図の「妖怪屋」ボタンに、報告できる・受けられる依頼があるかを印で出す */
function _updateShopBadge() {
  const btn = document.getElementById('btn-yokaiya');
  if (!btn || !_shop.data) return;
  const qs = _shop.data.quests || [];
  const ready = qs.some((q) => q.state === 'ready');
  const avail = qs.some((q) => q.state === 'available');
  btn.dataset.badge = ready ? '報' : (avail ? '依' : '');
  btn.classList.toggle('has-badge', ready || avail);
  btn.classList.toggle('badge-ready', ready);
}

/** 封印・契約で依頼が進んだとき（app.js の封印処理から呼ばれる） */
async function onQuestsAdvanced(questIds) {
  const before = new Map((_shop.data?.quests || []).map((q) => [q.id, q.state]));
  const data = await _shopFetch();
  if (!data) return;
  for (const id of questIds) {
    const q = data.quests.find((x) => x.id === id);
    if (!q) continue;
    if (q.state === 'ready' && before.get(id) !== 'ready') {
      showToast(`依頼「${q.title}」の目標を果たした\n妖怪屋へ報告に戻ろう`, 3500);
    } else if (q.state === 'active') {
      const o = q.objectives[0];
      showToast(`依頼「${q.title}」 ${o.current}/${o.count}`, 2200);
    }
  }
}

/** ロールが決まったとき・起動時に呼ばれる。初めてなら出会いの場面から始める */
function storyOnRoleReady() {
  _shopFetch();
  if (_storySeen().has('prologue_meet')) return;
  setTimeout(() => playScene('prologue_meet', () => openShop()), 400);
}
