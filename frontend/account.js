/* ============================================================
 * アカウント（妖怪屋のアカウント。無料で登録でき、逢魔ヶ関と共通）
 *   ログインすると、どの端末でも同じ記録で遊べる。
 *   ゲームの記録は端末IDに結びついているので、アカウントの「代表の端末ID」に
 *   クッキーを切り替えて開き直す（POST /account/link）。
 *   ログイン・新規登録・パスワード再設定は、妖怪屋の共通ログイン画面（Cognito のマネージドログイン）で行う
 *   （2026-12-15〜。妖怪ぐらしと共通。片方でログインすれば、もう片方にもそのまま入れる。docs/account.md §3.6）。
 *   トークンは今までと同じキー（ac_id_token / ac_refresh_token）に置くので、学術モードもそのまま開ける。
 *   確認コードのメールの名義は、共有プールの CustomMessage がクライアント ID で決める。
 * app.js の後に読み込む。
 * ============================================================ */

const AC_CLIENT_ID = '69d8l7kr2s2bv6js49jkjfuir9';

function _acParse(token) {
  try { return JSON.parse(decodeURIComponent(escape(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); }
  catch { return null; }
}
function _acGroups(token) {
  const g = _acParse(token)?.['cognito:groups'];
  return Array.isArray(g) ? g : String(g ?? '').split(',').filter(Boolean);
}
const _acIsMember = (token) => { const g = _acGroups(token); return g.includes('premium') || g.includes('yc_admin'); };
/** 連携できるか（ログインしていれば誰でも） */
const _acCanLink = (token) => !!_acParse(token)?.sub;

/** 端末IDを切り替えて開き直す（getDeviceId と同じクッキー） */
function _acSwitchPlayer(playerId, { reload = true } = {}) {
  try { localStorage.setItem('ac_player', playerId); } catch { /* 無視 */ }
  const exp = new Date(); exp.setFullYear(exp.getFullYear() + 10);
  document.cookie = `yokai_device_id=${encodeURIComponent(playerId)}; expires=${exp.toUTCString()}; path=/; SameSite=Lax`;
  try { localStorage.removeItem('rallyKey'); } catch { /* 無視 */ }
  if (reload) location.reload();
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
    if (!quiet) showToast(r.status === 401 ? 'ログインの期限が切れた。もう一度ログインしてほしい' : 'アカウント連携に失敗した。電波の良い場所で、もう一度');
    return;
  }
  const d = r.data;
  if (d.haku_moved > 0) {
    showToast(`この端末で貯めた ${d.haku_moved} 魄を、アカウントの財布に移した`, 3500);
  }
  if (typeof hakuRefresh === 'function') hakuRefresh();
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

/** 起動時: ログイン済みなら、黙って連携を確かめる（同じ端末IDなら何もしない） */
async function accountAutoLink() {
  if (await _acReturn) return; // 共通ログイン画面から戻ってきたときは、そちらで連携する
  let done = null;
  try { done = sessionStorage.getItem('ac_linked'); } catch { /* 無視 */ }
  if (done === DEVICE_ID) return;
  const token = await _adminIdToken();
  if (!token || !_acCanLink(token)) return;
  _acHandle(await _acLink(token), { quiet: true });
}

/** アカウントの画面（ログイン中なら記録の確認・ログアウト、未ログインならログインのダイアログ） */
async function openAccountModal() {
  const token = await _adminIdToken();
  if (!token) { openLoginModal(); return; }
  const email = _acParse(token)?.email ?? '';
  const member = _acIsMember(token);
  const body = `${email} でログイン中です。${member ? '（プレミアム）' : ''}

この端末の記録がアカウントに保存されているかを確かめます。`;
  const actionLabel = '記 録 を 確 か め る';
  const onAction = async () => _acHandle(await _acLink(token));
  showNotice({ title: 'ア カ ウ ン ト', body, actionLabel, onAction });
  {
    // ログアウトの小さなリンクを添える
    const box = document.getElementById('notice-modal');
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'ac-logout';
    out.textContent = 'ログアウト';
    out.addEventListener('click', () => { closeNotice(); accountLogout(); });
    box.querySelector('.modal')?.appendChild(out);
    // 次に開いたときに残らないよう、閉じたら外す
    const obs = new MutationObserver(() => { if (!box.classList.contains('show')) { out.remove(); obs.disconnect(); } });
    obs.observe(box, { attributes: true, attributeFilter: ['class'] });
  }
}

/** ログアウト。アカウントの記録で遊んでいた端末は、新しい記録に切り替える */
function accountLogout() {
  let linked = false;
  // 共通ログイン画面でログインしていたら、そちらのログイン中の印も消す（消さないと、次にログインを押しただけで入れてしまう）
  const hosted = acHostedLogin();
  const hostedLogout = () => {
    location.assign(`${AC_AUTH_DOMAIN}/logout?${new URLSearchParams({ client_id: AC_CLIENT_ID, logout_uri: _acRedirect() })}`);
  };
  try {
    linked = localStorage.getItem('ac_player') === DEVICE_ID;
    localStorage.removeItem('ac_id_token'); localStorage.removeItem('ac_refresh_token');
    localStorage.removeItem('ac_player'); sessionStorage.removeItem('ac_linked');
    localStorage.removeItem(AC_HOSTED_KEY);
  } catch { /* 無視 */ }
  accountRenderChip();
  if (typeof hakuRefresh === 'function') hakuRefresh();
  if (linked) {
    // アカウントの記録はログインが無いと開けないので、この端末は新しい記録に切り替える
    showNotice({
      title: 'ロ グ ア ウ ト',
      body: 'ログアウトしました。\nこの端末は新しい記録で始まります。アカウントの記録は、ログインすればいつでも戻せます。',
      actionLabel: 'わ か っ た',
      onAction: () => {
        _acSwitchPlayer(crypto.randomUUID(), { reload: !hosted });
        if (hosted) hostedLogout();
      },
      dismissible: false,
    });
  } else {
    showToast('ログアウトした（この端末の記録はそのまま）');
    if (hosted) setTimeout(hostedLogout, 900);
  }
}

/* ---------- ログイン・新規登録・パスワード再設定（共通ログイン画面。docs/account.md §3.6） ---------- */

const AC_AUTH_DOMAIN = 'https://youkaiya.auth.ap-northeast-1.amazoncognito.com';
const AC_FLOW_KEY = 'ac_oauth'; // 共通ログイン画面へ行っているあいだ覚えておくもの { state, verifier }（sessionStorage）
const AC_HOSTED_KEY = 'ac_hosted'; // 共通ログイン画面でログインした印（妖怪ぐらしへ &login=1 を付ける・ログアウトで印を消す）
const _acRedirect = () => `${location.origin}/`; // CollectionClient の callbackUrls / logoutUrls と同じ

const _acB64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 共通ログイン画面でログインしたか */
function acHostedLogin() {
  try { return localStorage.getItem(AC_HOSTED_KEY) === '1' && !!localStorage.getItem('ac_refresh_token'); } catch { return false; }
}

/** 共通ログイン画面へ移る。screen: 'login' | 'signup' | 'forgot' */
async function _acGoHosted(screen = 'login') {
  const verifier = _acB64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = _acB64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = _acB64url(crypto.getRandomValues(new Uint8Array(16)));
  try { sessionStorage.setItem(AC_FLOW_KEY, JSON.stringify({ state, verifier })); } catch { /* 無視 */ }
  const q = new URLSearchParams({
    client_id: AC_CLIENT_ID, response_type: 'code', redirect_uri: _acRedirect(),
    scope: 'openid email profile aws.cognito.signin.user.admin',
    state, code_challenge: challenge, code_challenge_method: 'S256', lang: 'ja',
  });
  const path = { login: 'oauth2/authorize', signup: 'signup', forgot: 'forgotPassword' }[screen] ?? 'oauth2/authorize';
  location.assign(`${AC_AUTH_DOMAIN}/${path}?${q}`);
}

/**
 * 共通ログイン画面から戻ってきたとき（?code=…&state=…）。コードをトークンに替えて、今までと同じ場所に置く。
 * 読み込んだときに始め、accountAutoLink はこれが終わるのを待つ。
 */
const _acReturn = (async () => {
  const q = new URLSearchParams(location.search);
  const code = q.get('code'), state = q.get('state'), error = q.get('error');
  if (!state || (!code && !error)) return null;
  ['code', 'state', 'error', 'error_description'].forEach((k) => q.delete(k));
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  let flow = null;
  try { flow = JSON.parse(sessionStorage.getItem(AC_FLOW_KEY)); sessionStorage.removeItem(AC_FLOW_KEY); } catch { /* 無視 */ }
  if (!flow || flow.state !== state) return null; // ほかで始めたもの・二度目の読み込みは相手にしない
  if (error) return { ok: false };
  try {
    const res = await fetch(`${AC_AUTH_DOMAIN}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: AC_CLIENT_ID, code, redirect_uri: _acRedirect(), code_verifier: flow.verifier }),
    });
    const t = await res.json();
    if (!res.ok || !t.id_token || !t.refresh_token) throw new Error(t.error || String(res.status));
    localStorage.setItem('ac_id_token', t.id_token);
    localStorage.setItem('ac_refresh_token', t.refresh_token);
    localStorage.setItem(AC_HOSTED_KEY, '1');
    sessionStorage.removeItem('ac_linked');
    return { ok: true, id: t.id_token };
  } catch (e) {
    console.warn('[account] ログインのコードをトークンに替えられなかった', e);
    return { ok: false };
  }
})();

/** 戻ってきたあと：今までのダイアログでログインしたときと同じことをする */
_acReturn.then(async (r) => {
  if (!r) return;
  if (!r.ok) { showToast('ログインできなかった。もう一度お試しください', 3000); return; }
  accountRenderChip();
  if (!IS_DEV && typeof _adminDebugInit === 'function') _adminDebugInit();
  showToast('ログインした', 2000);
  // この端末の記録とアカウントの記録をつなぐ（切り替え・選択が要るときは案内が出る）
  _acHandle(await _acLink(r.id));
});

/**
 * ログインの窓。mode: 'login' | 'signup' | 'forgot'
 * 入力は共通ログイン画面でするので、ここは「どこへ行くか」と、規約への同意の一文だけ。
 */
function openLoginModal({ mode = 'login', lead = '' } = {}) {
  toggleMainMenu(false);
  if (mode === 'forgot') { _acGoHosted('forgot'); return; }
  document.querySelector('.ac-login')?.remove();
  const el = document.createElement('div');
  el.className = 'reward-overlay show fb-overlay ac-login';
  el.innerHTML = `
    <div class="reward-card fb-card">
      <div class="reward-head">ア カ ウ ン ト</div>
      <div class="fb-lead ac-lead"></div>
      <button type="button" class="quest-btn ac-go" data-screen="login">ロ グ イ ン</button>
      <button type="button" class="quest-btn ac-go" data-screen="signup">新 規 登 録（無 料）</button>
      <button type="button" class="ac-link ac-go" data-screen="forgot">パスワードを忘れた方</button>
      <div class="fb-note">妖怪屋の共通のログイン画面へ移ります。妖怪屋のアカウントは、催事予約サイト「逢魔ヶ関」・「妖怪ぐらし」と共通です。登録すると<a href="terms.html" target="_blank">利用規約</a>と<a href="privacy.html" target="_blank">プライバシーポリシー</a>に同意したものとします。</div>
      <button type="button" class="btn-secondary fb-cancel">閉じる</button>
    </div>`;
  el.querySelector('.ac-lead').textContent = lead || (mode === 'signup'
    ? 'アカウントを作ると（無料）、記録をクラウドに保存して、機種変更しても・どの端末でも同じ記録で遊べます。'
    : 'ログインすると、アカウントに保存した記録で遊べます。');
  el.querySelectorAll('.ac-go').forEach((b) => b.addEventListener('click', () => {
    el.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    _acGoHosted(b.dataset.screen);
  }));
  el.querySelector('.fb-cancel').addEventListener('click', () => el.remove());
  document.body.appendChild(el);
}

/** 右上のログイン状態の表示（押すとログイン、またはアカウントの画面） */
async function accountRenderChip() {
  const chip = document.getElementById('btn-account');
  if (!chip) return;
  let has = false;
  try { has = !!localStorage.getItem('ac_refresh_token'); } catch { /* 無視 */ }
  const token = has ? await _adminIdToken() : null;
  const email = token ? _acParse(token)?.email : '';
  chip.classList.toggle('in', !!token);
  // 幅の狭い画面では人の印だけにする（緑の点＝ログイン中）。文字は CSS で隠す
  chip.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="5" r="3" fill="currentColor"/><path d="M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5z" fill="currentColor"/></svg><span class="ac-chip-label"></span>';
  chip.querySelector('.ac-chip-label').textContent = token ? 'ログイン中' : 'ログイン';
  chip.title = token ? `${email} でログイン中` : 'ログイン・新規登録（無料）';
  chip.setAttribute('aria-label', chip.title);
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
    <button type="button" class="mm-item" data-act="haku">魄の財布${typeof _haku !== 'undefined' && _haku.total != null ? `<span class="mm-sub">${Number(_haku.total).toLocaleString()} 魄</span>` : ''}</button>
    <button type="button" class="mm-item" data-act="gogyo">魂の気${typeof _gq !== 'undefined' && _gq.current ? `<span class="mm-sub">${GOGYO_INFO[_gq.current].name}</span>` : ''}</button>
    ${token
      ? '<button type="button" class="mm-item" data-act="account">アカウント（記録の引継ぎ）</button><button type="button" class="mm-item" data-act="logout">ログアウト</button>'
      : '<button type="button" class="mm-item" data-act="login">ログイン</button><button type="button" class="mm-item" data-act="signup">新規登録（無料）</button>'}
    ${member ? '<a class="mm-item" href="academic.html">学術モード</a>' : ''}
    <button type="button" class="mm-item" data-act="feedback">不具合・感想を送る <span class="beta-mark">β</span></button>
    <a class="mm-item" href="about/beta/">ベータテストのご案内</a>
    <a class="mm-item" href="about/">妖怪コレクションとは</a>
    <div class="mm-sep"></div>
    <a class="mm-item small" href="terms.html">利用規約</a>
    <a class="mm-item small" href="privacy.html">プライバシーポリシー</a>
    <a class="mm-item small" href="tokushoho.html">特定商取引法に基づく表記</a>`;
  if (email) menu.querySelector('.mm-status b').textContent = email;
  menu.querySelector('[data-act="account"]')?.addEventListener('click', () => { toggleMainMenu(false); openAccountModal(); });
  menu.querySelector('[data-act="logout"]')?.addEventListener('click', () => { toggleMainMenu(false); accountLogout(); });
  menu.querySelector('[data-act="login"]')?.addEventListener('click', () => openLoginModal());
  menu.querySelector('[data-act="signup"]')?.addEventListener('click', () => openLoginModal({ mode: 'signup' }));
  menu.querySelector('[data-act="notices"]').addEventListener('click', () => { toggleMainMenu(false); openNotices(); });
  menu.querySelector('[data-act="haku"]').addEventListener('click', () => openHakuWallet());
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

accountRenderChip();
accountAutoLink();
// 学術モードの画面の「パスワードを忘れた方」（./?account=reset）から来たとき
if (new URLSearchParams(location.search).get('account') === 'reset') {
  history.replaceState(null, '', location.pathname);
  openLoginModal({ mode: 'forgot' });
}
