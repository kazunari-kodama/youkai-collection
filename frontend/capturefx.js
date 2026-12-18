/* ============================================================
 * 封印・召喚の演出
 *  - playCaptureFlash  : 「封じる／契る」を押したときの全画面の演出（スキル発動と同じ作り・約1.5秒）
 *  - showCaptureReveal : 封印・契約が成ったとき、その妖怪が現れて一言しゃべる。タップで閉じる（Promise）
 * 台詞は妖怪ごとに kodama_db の lines.seal / lines.bond。無ければ下の汎用の台詞から選ぶ。
 * ============================================================ */

const CAPTURE_FLASH = {
  seal: { color: '#e0482a', motion: 'descend', img: 'assets/images/seal/ofuda-seal.webp',           name: '封 印' },
  bond: { color: '#a46bff', motion: 'swirl',   img: 'assets/images/seal/ofuda-summon-active.webp',  name: '召 喚' },
};

/** 台詞の無い妖怪の汎用の一言（妖怪ごとに決まった1つを選ぶ） */
const CAPTURE_LINES_FALLBACK = {
  seal: [
    '……見事な腕よ。しばし、この札の内で眠ろう。',
    'ふん、人の子に封じられるとはな。',
    'これも縁か。おぬしの図鑑で待っておるぞ。',
    '静かになるのも、悪くはない。',
    'わしを封じたこと、覚えておくがよい。',
  ],
  bond: [
    'よかろう。おぬしと共に歩んでやる。',
    '契りは結ばれた。呼べば応えよう。',
    '面白い人の子だ。退屈はせずに済みそうだ。',
    'わしの力、存分に使うがよい。',
    '人と歩むのも、久方ぶりよ。',
  ],
};

function _cfxHash(s) {
  let h = 0;
  for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}

function captureLine(detail, kind) {
  const own = detail?.lines?.[kind];
  if (own) return own;
  const list = CAPTURE_LINES_FALLBACK[kind];
  return list[_cfxHash(detail?.id ?? detail?.name ?? '') % list.length];
}

/** 「封じる／契る」を押した瞬間の全画面の演出 */
function playCaptureFlash(isSupernatural) {
  const v = CAPTURE_FLASH[isSupernatural ? 'bond' : 'seal'];
  document.querySelector('.skill-flash')?.remove();
  const el = document.createElement('div');
  el.className = `skill-flash capture-flash m-${v.motion}`;
  el.style.setProperty('--fx', v.color);
  el.innerHTML = `
    <div class="sf-bg"></div>
    <div class="sf-ring"></div><div class="sf-ring r2"></div>
    <div class="sf-rays"></div>
    <img class="sf-icon" alt="">
    <div class="sf-name"></div>`;
  el.querySelector('.sf-icon').src = v.img;
  el.querySelector('.sf-name').textContent = v.name;
  document.body.appendChild(el);
  try { navigator.vibrate?.(isSupernatural ? [20, 30, 20, 30, 80] : [60, 40, 120]); } catch { /* 振動に対応しない端末 */ }
  setTimeout(() => el.remove(), 1500);
}

/**
 * 封印・契約が成ったときの登場の場面。妖怪の絵が光の中から現れ、名前と一言が出る。
 * opts.label … 名前の上に出す小さな見出し（【ランク】など）
 * タップで閉じ、閉じたら resolve する。
 */
function showCaptureReveal(detail, isSupernatural, opts = {}) {
  return new Promise((resolve) => {
    const kind = isSupernatural ? 'bond' : 'seal';
    const v = CAPTURE_FLASH[kind];
    document.querySelector('.capture-reveal')?.remove();

    const el = document.createElement('div');
    el.className = `capture-reveal cr-${kind}`;
    el.style.setProperty('--fx', v.color);
    el.innerHTML = `
      <div class="cr-bg"></div>
      <div class="cr-rays"></div>
      <div class="cr-stage">
        <div class="cr-glow"></div>
        <img class="cr-img" alt="">
      </div>
      <div class="cr-text">
        <div class="cr-kicker"></div>
        <div class="cr-name"></div>
        <div class="cr-bubble"><span class="cr-line"></span></div>
        <div class="cr-tap">タップで閉じる</div>
      </div>`;
    const img = el.querySelector('.cr-img');
    if (detail.camera_url) img.src = detail.camera_url; else img.remove();
    img.alt = detail.name ?? '';
    img.draggable = false;
    el.querySelector('.cr-kicker').textContent =
      `${opts.label ?? ''}${isSupernatural ? '共存の契りを結んだ' : '図鑑に封じた'}`;
    el.querySelector('.cr-name').textContent = detail.name ?? '';
    document.body.appendChild(el);

    // 一言は一文字ずつ出す
    const line = captureLine(detail, kind);
    const lineEl = el.querySelector('.cr-line');
    // 何文字出すかは経過時間で決める（端末が一瞬詰まっても遅れを持ち越さない）
    let i = 0;
    let typer = null;
    const startTyping = setTimeout(() => {
      const t0 = performance.now();
      const step = () => {
        const n = Math.min(line.length, Math.floor((performance.now() - t0) / 55) + 1);
        if (n !== i) { i = n; lineEl.textContent = line.slice(0, i); }
        if (i >= line.length) { typer = null; el.classList.add('cr-done'); return; }
        typer = setTimeout(step, 55);
      };
      step();
    }, 1100);

    let closable = false;
    setTimeout(() => { closable = true; }, 700);
    el.addEventListener('click', () => {
      if (!closable) return;
      // 文字送りの途中なら、まず全文を出す
      if (typer || i < line.length) {
        clearTimeout(startTyping);
        if (typer) clearTimeout(typer);
        typer = null; i = line.length; lineEl.textContent = line; el.classList.add('cr-done');
        return;
      }
      el.classList.add('cr-out');
      setTimeout(() => { el.remove(); resolve(); }, 320);
    });
  });
}
