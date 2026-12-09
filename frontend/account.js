/* ============================================================
 * アカウント連携（プレミアム：1,500円・買い切り。学術モードとセット）
 *   ログインすると、どの端末でも同じ記録で遊べる。
 *   ゲームの記録は端末IDに結びついているので、アカウントの「代表の端末ID」に
 *   クッキーを切り替えて開き直す（POST /account/link）。
 *   ログインは学術モードの画面（academic.html）で行い、トークンを共有する。
 * app.js の後に読み込む。
 * ============================================================ */

const ACCOUNT_LOGIN_URL = 'academic.html?from=game';

function _acParse(token) {
  try { return JSON.parse(decodeURIComponent(escape(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); }
  catch { return null; }
}
function _acGroups(token) {
  const g = _acParse(token)?.['cognito:groups'];
  return Array.isArray(g) ? g : String(g ?? '').split(',').filter(Boolean);
}
const _acIsMember = (token) => { const g = _acGroups(token); return g.includes('premium') || g.includes('admin'); };

/** 端末IDを切り替えて開き直す（getDeviceId と同じクッキー） */
function _acSwitchPlayer(playerId) {
  try { localStorage.setItem('ac_player', playerId); } catch { /* 無視 */ }
  const exp = new Date(); exp.setFullYear(exp.getFullYear() + 10);
  document.cookie = `yokai_device_id=${encodeURIComponent(playerId)}; expires=${exp.toUTCString()}; path=/; SameSite=Lax`;
  try { localStorage.removeItem('rallyKey'); } catch { /* 無視 */ }
  location.reload();
}

async function _acLink(token, choose) {
  try {
    const res = await fetch(`${API_BASE_URL}/account/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: DEVICE_ID, ...(choose ? { choose } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
}

const _acSummary = (s) => `妖怪 ${s.captured} 体・ランク${s.rank}・経験 ${s.exp}`;

/** 連携の結果に応じて、切り替え・選択・完了を案内する */
function _acHandle(r, { quiet = false } = {}) {
  if (!r.ok) {
    if (!quiet) showToast(r.data?.error === 'PREMIUM_REQUIRED' ? 'プレミアムに入るとアカウント連携できる' : 'アカウント連携に失敗した。電波の良い場所で、もう一度');
    return;
  }
  const d = r.data;
  if (d.status === 'linked') {
    try { sessionStorage.setItem('ac_linked', DEVICE_ID); localStorage.setItem('ac_player', DEVICE_ID); } catch { /* 無視 */ }
    if (!quiet) showToast(d.created ? 'この端末の記録をアカウントに保存した。ほかの端末でもログインすれば続きから遊べる' : 'アカウントの記録で遊んでいる', 3500);
    return;
  }
  if (d.status === 'switch') {
    showNotice({
      title: '記 録 を 引 き 継 ぐ',
      body: d.reason === 'device_owned_by_other'
        ? 'この端末の記録は、別のアカウントのものです。\nこのアカウント用に新しい記録で始めます。'
        : `アカウントに保存された記録に切り替えます。${d.account ? `\n\n${_acSummary(d.account)}` : ''}`,
      actionLabel: '切 り 替 え る',
      onAction: () => _acSwitchPlayer(d.player_id),
    });
    return;
  }
  if (d.status === 'conflict') {
    _acChoose(d.account, d.device);
  }
}

/** 端末にもアカウントにも記録があるとき、どちらを残すか選んでもらう */
function _acChoose(account, device) {
  const el = document.createElement('div');
  el.className = 'reward-overlay show ac-choose';
  el.innerHTML = `
    <div class="reward-card">
      <div class="reward-head">記 録 を 選 ぶ</div>
      <div class="reward-item-desc">この端末とアカウントに、別々の記録があります。どちらで遊びますか？<br>選ばなかった記録は、この端末からは見えなくなります。</div>
      <button type="button" class="quest-btn ac-pick" data-c="account">アカウントの記録<br><small>${_acSummary(account)}</small></button>
      <button type="button" class="quest-btn ac-pick" data-c="device">この端末の記録をアカウントに保存<br><small>${_acSummary(device)}</small></button>
      <button type="button" class="btn-secondary ac-cancel">あとで決める</button>
    </div>`;
  el.querySelector('.ac-cancel').addEventListener('click', () => el.remove());
  el.querySelectorAll('.ac-pick').forEach((b) => b.addEventListener('click', async () => {
    const token = await _adminIdToken();
    if (!token) { el.remove(); showToast('ログインの期限が切れた。もう一度ログインしてほしい'); return; }
    b.disabled = true;
    const r = await _acLink(token, b.dataset.c);
    el.remove();
    if (r.ok && r.data.status === 'switch') _acSwitchPlayer(r.data.player_id);
    else _acHandle(r);
  }));
  document.body.appendChild(el);
}

/** 起動時: プレミアムでログイン済みなら、黙って連携を確かめる（同じ端末IDなら何もしない） */
async function accountAutoLink() {
  let done = null;
  try { done = sessionStorage.getItem('ac_linked'); } catch { /* 無視 */ }
  if (done === DEVICE_ID) return;
  const token = await _adminIdToken();
  if (!token || !_acIsMember(token)) return;
  _acHandle(await _acLink(token), { quiet: true });
}

/** 「引継」ボタン */
async function openAccountModal() {
  const token = await _adminIdToken();
  const email = token ? _acParse(token)?.email : null;
  let body, actionLabel, onAction;
  if (!token) {
    body = 'プレミアム（1,500円・買い切り）に入ると、記録をクラウドに保存して、機種変更しても・どの端末でも同じ記録で遊べます。学術モードも使えます。\n\nすでにアカウントをお持ちなら、ログインしてください。';
    actionLabel = 'ロ グ イ ン';
    onAction = () => { location.href = ACCOUNT_LOGIN_URL; };
  } else if (!_acIsMember(token)) {
    body = `${email ?? ''} でログイン中です。\n\nアカウント連携はプレミアム（1,500円・買い切り）の機能です。`;
    actionLabel = 'プ レ ミ ア ム へ';
    onAction = () => { location.href = ACCOUNT_LOGIN_URL; };
  } else {
    body = `${email ?? ''} でログイン中です。\n\nこの端末の記録がアカウントに保存されているかを確かめます。`;
    actionLabel = '記 録 を 確 か め る';
    onAction = async () => _acHandle(await _acLink(token));
  }
  showNotice({ title: 'ア カ ウ ン ト 連 携', body, actionLabel, onAction });
  if (token) {
    // ログアウトの小さなリンクを添える
    const box = document.getElementById('notice-modal');
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'ac-logout';
    out.textContent = 'ログアウト';
    out.addEventListener('click', () => {
      let linked = false;
      try {
        linked = localStorage.getItem('ac_player') === DEVICE_ID;
        localStorage.removeItem('ac_id_token'); localStorage.removeItem('ac_refresh_token');
        localStorage.removeItem('ac_player'); sessionStorage.removeItem('ac_linked');
      } catch { /* 無視 */ }
      closeNotice();
      if (linked) {
        // アカウントの記録はログインが無いと開けないので、この端末は新しい記録に切り替える
        showNotice({
          title: 'ロ グ ア ウ ト',
          body: 'ログアウトしました。\nこの端末は新しい記録で始まります。アカウントの記録は、ログインすればいつでも戻せます。',
          actionLabel: 'わ か っ た',
          onAction: () => _acSwitchPlayer(crypto.randomUUID()),
          dismissible: false,
        });
      } else {
        showToast('ログアウトした（この端末の記録はそのまま）');
      }
    });
    box.querySelector('.modal')?.appendChild(out);
    // 次に開いたときに残らないよう、閉じたら外す
    const obs = new MutationObserver(() => { if (!box.classList.contains('show')) { out.remove(); obs.disconnect(); } });
    obs.observe(box, { attributes: true, attributeFilter: ['class'] });
  }
}

/* ---------- 右上のメニュー（アカウント・ログイン・規約など） ---------- */
async function toggleMainMenu(force) {
  const menu = document.getElementById('main-menu');
  const btn = document.getElementById('btn-menu');
  const open = force ?? menu.hidden;
  if (!open) { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }

  const token = await _adminIdToken();
  const email = token ? _acParse(token)?.email : null;
  const member = token && _acIsMember(token);
  menu.innerHTML = `
    <div class="mm-status">${token ? `ログイン中<br><b></b>${member ? '<span class="mm-premium">プレミアム</span>' : ''}` : 'ログインしていません'}</div>
    <button type="button" class="mm-item" data-act="notices">お知らせ${typeof noticesUnreadCount === 'function' && noticesUnreadCount() ? `<span class="mm-badge">${noticesUnreadCount()}</span>` : ''}</button>
    <button type="button" class="mm-item" data-act="gogyo">魂の気${typeof _gq !== 'undefined' && _gq.current ? `<span class="mm-sub">${GOGYO_INFO[_gq.current].name}</span>` : ''}</button>
    <button type="button" class="mm-item" data-act="account">${member ? 'アカウント引継ぎ（記録の確認）' : token ? 'アカウント引継ぎ（プレミアム）' : 'ログイン／アカウント引継ぎ'}</button>
    ${member ? '<a class="mm-item" href="academic.html">学術モード</a>' : ''}
    <button type="button" class="mm-item" data-act="feedback">不具合・感想を送る <span class="beta-mark">β</span></button>
    <a class="mm-item" href="about/beta/">ベータテストのご案内</a>
    <a class="mm-item" href="about/">妖怪コレクションとは</a>
    <div class="mm-sep"></div>
    <a class="mm-item small" href="terms.html">利用規約</a>
    <a class="mm-item small" href="privacy.html">プライバシーポリシー</a>
    <a class="mm-item small" href="tokushoho.html">特定商取引法に基づく表記</a>`;
  if (email) menu.querySelector('.mm-status b').textContent = email;
  menu.querySelector('[data-act="account"]').addEventListener('click', () => { toggleMainMenu(false); openAccountModal(); });
  menu.querySelector('[data-act="notices"]').addEventListener('click', () => { toggleMainMenu(false); openNotices(); });
  menu.querySelector('[data-act="gogyo"]').addEventListener('click', () => { toggleMainMenu(false); openGogyoPanel(); });
  menu.querySelector('[data-act="feedback"]').addEventListener('click', () => { toggleMainMenu(false); openFeedback(); });
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
}

/* ---------- 不具合・感想を送る（ベータテスト） ---------- */
function openFeedback() {
  const el = document.createElement('div');
  el.className = 'reward-overlay show fb-overlay';
  el.innerHTML = `
    <form class="reward-card fb-card" novalidate>
      <div class="reward-head">不 具 合 ・ 感 想</div>
      <div class="fb-lead">ベータテストにご協力いただき、ありがとうございます。気づいたことを何でもお送りください。</div>
      <label>種類
        <select name="topic">
          <option>不具合</option><option>感想</option><option>要望・アイデア</option><option>妖怪の情報の誤り</option><option>その他</option>
        </select>
      </label>
      <label>内容 <small>（どの画面で・何をしたら・どうなったか）</small>
        <textarea name="message" rows="6" maxlength="4000" required></textarea>
      </label>
      <label>返信先メール <small>（任意）</small>
        <input name="email" type="email" maxlength="200" autocomplete="email">
      </label>
      <input name="website" class="fb-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <div class="fb-note">送信すると、端末の種類・画面の大きさ・職業など、調査に必要な情報も一緒に送られます。</div>
      <div class="fb-err"></div>
      <button type="submit" class="quest-btn">送 る</button>
      <button type="button" class="btn-secondary fb-cancel">やめる</button>
    </form>`;
  const form = el.querySelector('form');
  el.querySelector('.fb-cancel').addEventListener('click', () => el.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const message = String(fd.get('message') || '').trim();
    const err = form.querySelector('.fb-err');
    if (!message) { err.textContent = '内容を書いてください'; return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = '送信中…';
    const app = [
      navigator.userAgent, `${screen.width}x${screen.height}`, `職業:${currentRole ?? '-'}`,
      `位置:${state.playerPos ? `${state.playerPos.lat.toFixed(3)},${state.playerPos.lon.toFixed(3)}` : '-'}`,
    ].join(' / ');
    try {
      const res = await fetch(`${API_BASE_URL}/contact`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'feedback', topic: fd.get('topic'), message, email: String(fd.get('email') || ''),
          website: String(fd.get('website') || ''), page: location.href.slice(0, 300), device_ref: DEVICE_ID, app,
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      el.remove();
      showToast('送信した。ご協力ありがとうございます', 3000);
    } catch {
      btn.disabled = false; btn.textContent = '送 る';
      err.textContent = '送れなかった。電波の良い場所で、もう一度';
    }
  });
  document.body.appendChild(el);
  form.querySelector('textarea').focus();
}

// メニューの外を押したら閉じる
document.addEventListener('click', (e) => {
  const menu = document.getElementById('main-menu');
  if (!menu || menu.hidden) return;
  if (e.target.closest('#main-menu, #btn-menu')) return;
  toggleMainMenu(false);
});

accountAutoLink();
