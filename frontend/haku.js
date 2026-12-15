/* ============================================================
 * 魄（ハク）— 妖怪屋のゲーム内のお金（docs/haku.md）
 *   ・画面の上に残高を小さく出す（押すと財布の画面）
 *   ・封印や依頼で手に入ったら「+5 魄」を軽く出す（_apiSend が haku_gained を見つけたら呼ぶ）
 *   ・ログインしていないあいだは、端末の記録に溜まる（haku_pending・上限 1000）。連携でアカウントへ移る
 * app.js・account.js の後に読み込む。
 * ============================================================ */

const HAKU_PENDING_MAX = 1000;
const _haku = { total: null, paid: 0, free: 0, pending: 0, loggedIn: false, history: [] };

const HAKU_REASON_LABEL = {
  capture: '封印・縁結び',
  first_yokai: '初めて迎えた妖怪',
  zukan_10: '図鑑の節目',
  quest: '依頼の報酬',
  link_pending: 'この端末で貯めた魄を移した',
  shop: '妖怪屋で品を引き換えた',
  checkin: '催しへの来場',
  survey: '催しのアンケート',
};

function _hakuHasLogin() {
  try { return !!localStorage.getItem('ac_refresh_token'); } catch { return false; }
}

/** 残高を読み直す（ログイン中はアカウントの財布、そうでなければ端末の記録に溜めた分） */
let _hakuSeq = 0;
let _hakuInflight = Promise.resolve();
function hakuRefresh() { return (_hakuInflight = _hakuDoRefresh()); }
/** 重なった読み直しがすべて終わるまで待つ */
async function _hakuSettled() { let p; do { p = _hakuInflight; await p; } while (p !== _hakuInflight); }
async function _hakuDoRefresh() {
  // 読み直しが重なったら、最後に始めたものだけを使う（ログイン直後に古い結果で上書きしないため）
  const seq = ++_hakuSeq;
  const token = _hakuHasLogin() ? await _adminIdToken() : null;
  try {
    if (token) {
      const res = await fetch(`${API_BASE_URL}/haku`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(String(res.status));
      const d = await res.json();
      if (seq !== _hakuSeq) return;
      Object.assign(_haku, { loggedIn: true, total: d.total, paid: d.paid, free: d.free, history: d.history ?? [], pending: 0 });
    } else {
      const p = await apiGet(`/player/profile?deviceId=${encodeURIComponent(DEVICE_ID)}`);
      if (seq !== _hakuSeq) return;
      const pending = Number(p?.haku_pending ?? 0);
      Object.assign(_haku, { loggedIn: false, pending, total: pending, paid: 0, free: pending, history: [] });
    }
  } catch (e) {
    console.warn('[haku] refresh failed', e);
  }
  hakuRenderPill();
}

function hakuRenderPill() {
  const pill = document.getElementById('haku-pill');
  if (!pill) return;
  if (_haku.total == null) { pill.hidden = true; return; }
  pill.hidden = false;
  pill.querySelector('.hk-num').textContent = Number(_haku.total).toLocaleString();
  pill.classList.toggle('unsaved', !_haku.loggedIn && _haku.total > 0);
  pill.title = _haku.loggedIn ? '魄（アカウントの財布）' : '魄（この端末に貯めています。ログインするとアカウントに保存）';
}

let _hakuRefreshTimer = null;
/** 手に入ったとき: 「+N 魄」を出し、残高を先に足しておく（少しあとで読み直す） */
function hakuOnGained(n) {
  if (!(n > 0)) return;
  _haku.total = (_haku.total ?? 0) + n;
  hakuRenderPill();
  const pill = document.getElementById('haku-pill');
  const pop = document.createElement('div');
  pop.className = 'hk-pop';
  pop.textContent = `+${n} 魄`;
  (pill && !pill.hidden ? pill : document.body).appendChild(pop);
  setTimeout(() => pop.remove(), 1600);
  clearTimeout(_hakuRefreshTimer);
  _hakuRefreshTimer = setTimeout(hakuRefresh, 2500);
}

/** 財布の画面 */
async function openHakuWallet() {
  if (typeof toggleMainMenu === 'function') toggleMainMenu(false);
  hakuRefresh();
  await _hakuSettled();
  document.querySelector('.hk-wallet')?.remove();
  const el = document.createElement('div');
  el.className = 'reward-overlay show fb-overlay hk-wallet';
  const rows = _haku.history.map((t) => {
    const d = new Date(t.at);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const sign = t.delta >= 0 ? '+' : '';
    return `<li><span class="hk-when">${when}</span><span class="hk-why"></span><span class="hk-delta ${t.delta < 0 ? 'minus' : ''}">${sign}${t.delta}</span></li>`;
  }).join('');
  el.innerHTML = `
    <div class="reward-card fb-card">
      <div class="reward-head">魄 の 財 布</div>
      <div class="hk-total"><span class="hk-total-num">${Number(_haku.total ?? 0).toLocaleString()}</span> 魄</div>
      <div class="fb-lead hk-lead"></div>
      ${_haku.loggedIn ? `<div class="hk-breakdown">遊んで得た魄 ${Number(_haku.free).toLocaleString()} ・ 買った魄 ${Number(_haku.paid).toLocaleString()}</div>` : ''}
      ${rows ? `<ul class="hk-history">${rows}</ul>` : ''}
      <div class="fb-note">魄は妖怪を封印・縁結びしたとき、初めて迎えたとき、図鑑の節目、依頼の報酬などで手に入ります。妖怪屋の「品を買う」で品と引き換えられます。</div>
      ${_haku.loggedIn ? '' : '<button type="button" class="quest-btn hk-login">ログインして保存する</button>'}
      <button type="button" class="btn-secondary fb-cancel">閉じる</button>
    </div>`;
  el.querySelectorAll('.hk-history .hk-why').forEach((s, i) => {
    const t = _haku.history[i];
    const label = HAKU_REASON_LABEL[t.reason] ?? t.reason ?? '';
    s.textContent = t.reason === 'shop' && t.item_id ? `${label}（${typeof goodsName === 'function' ? goodsName(t.item_id) : t.item_id}）` : label;
  });
  el.querySelector('.hk-lead').textContent = _haku.loggedIn
    ? '妖怪屋のアカウントの財布です。逢魔ヶ関・妖怪ぐらしで受け取った魄も、ここに入ります。'
    : `この端末に貯めています（${HAKU_PENDING_MAX.toLocaleString()} 魄まで）。ログインするとアカウントに移り、機種変更しても残ります。`;
  el.querySelector('.fb-cancel').addEventListener('click', () => el.remove());
  el.querySelector('.hk-login')?.addEventListener('click', () => { el.remove(); openLoginModal(); });
  document.body.appendChild(el);
}

// 残高の札は、上の帯（称号・陣営の帯が出ると高さが変わる）のすぐ下に置く
(function hakuFollowHud() {
  const hud = document.querySelector('.hud-top');
  const pill = document.getElementById('haku-pill');
  if (!hud || !pill) return;
  const place = () => {
    pill.style.top = `${Math.round(hud.getBoundingClientRect().bottom) + 6}px`;
    // お知らせの帯（notices.js）は札の下に置くので、札が動いたら置き直す
    if (typeof _ntPlaceBanner === 'function') _ntPlaceBanner();
  };
  place();
  // 札そのものが出た・消えた（大きさが 0 ⇄ 実寸）ときも置き直す
  if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(place); ro.observe(hud); ro.observe(pill); }
  window.addEventListener('resize', place);
})();

hakuRefresh();
