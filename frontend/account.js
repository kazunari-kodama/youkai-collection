/* ============================================================
 * アカウント（妖怪屋のアカウント。無料で登録でき、逢魔ヶ関と共通）
 *   ログインすると、どの端末でも同じ記録で遊べる。
 *   ゲームの記録は端末IDに結びついているので、アカウントの「代表の端末ID」に
 *   クッキーを切り替えて開き直す（POST /account/link）。
 *   ログイン・新規登録・確認コードはこの画面のダイアログで行う（2026-12-10〜。以前は学術モードの画面へ移っていた）。
 *   トークンは学術モードと同じキー（ac_id_token / ac_refresh_token）に置くので、学術モードもそのまま開ける。
 *   パスワード再設定もこのダイアログで行う。アカウントは逢魔ヶ関（event.youkaiya.jp）と共通だが、画面は共有しない
 *   （確認コードのメールも ClientMetadata app=collection で妖怪コレクション名義になる。docs/account.md）。
 * app.js の後に読み込む。
 * ============================================================ */

const AC_POOL_ID = 'ap-northeast-1_CAug8JqiF';
const AC_CLIENT_ID = '69d8l7kr2s2bv6js49jkjfuir9';
// 確認コードのメールを「妖怪コレクション」名義にする目印（共有プールの CustomMessage が見る）
const AC_CLIENT_METADATA = { app: 'collection' };
const AC_COGNITO_SDK = 'https://cdn.jsdelivr.net/npm/amazon-cognito-identity-js@6/dist/amazon-cognito-identity.min.js';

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
    if (!quiet) showToast(r.status === 401 ? 'ログインの期限が切れた。もう一度ログインしてほしい' : 'アカウント連携に失敗した。電波の良い場所で、もう一度');
    return;
  }
  const d = r.data;
  if (d.haku_moved > 0) {
    showToast(`この端末で貯めた ${d.haku_moved} 魄を、アカウントの財布に移した`, 3500);
  }
  if (d.haku_gained > 0 && typeof hakuOnGained === 'function') hakuOnGained(d.haku_gained); // アカウントを作った御礼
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
  try {
    linked = localStorage.getItem('ac_player') === DEVICE_ID;
    localStorage.removeItem('ac_id_token'); localStorage.removeItem('ac_refresh_token');
    localStorage.removeItem('ac_player'); sessionStorage.removeItem('ac_linked');
  } catch { /* 無視 */ }
  accountRenderChip();
  if (typeof hakuRefresh === 'function') hakuRefresh();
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
}

/* ---------- ログイン・新規登録・確認コード（この画面のダイアログ） ---------- */

let _acSdkPromise = null;
/** Cognito の SDK は、ログインするときだけ読み込む（ゲームの起動を重くしない） */
function _acLoadSdk() {
  if (window.AmazonCognitoIdentity) return Promise.resolve();
  _acSdkPromise ??= new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = AC_COGNITO_SDK;
    sc.onload = () => resolve();
    sc.onerror = () => { _acSdkPromise = null; reject(new Error('sdk')); };
    document.head.appendChild(sc);
  });
  return _acSdkPromise;
}
const _acPool = () => new AmazonCognitoIdentity.CognitoUserPool({ UserPoolId: AC_POOL_ID, ClientId: AC_CLIENT_ID });
const _acUser = (email) => new AmazonCognitoIdentity.CognitoUser({ Username: email, Pool: _acPool() });

function _acErrorText(err) {
  const s = String(err?.code || err?.name || err?.message || err || '');
  if (s.includes('NotAuthorized') || s.includes('Incorrect')) return 'メールアドレスかパスワードが違います。';
  if (s.includes('UserNotFound')) return 'アカウントが見つかりません。';
  if (s.includes('LimitExceeded') || s.includes('TooManyRequests')) return '試した回数が多すぎます。しばらく待ってからお試しください。';
  if (s.includes('UsernameExists')) return 'このメールアドレスは登録済みです。ログインしてください（逢魔ヶ関のアカウントも使えます）。';
  if (s.includes('InvalidPassword')) return 'パスワードは8文字以上で、小文字の英字と数字を含めてください。';
  if (s.includes('CodeMismatch')) return '確認コードが違います。';
  if (s.includes('ExpiredCode')) return '確認コードの期限が切れています。もう一度送ってください。';
  if (s.includes('InvalidParameter')) return '入力内容を確かめてください。';
  if (s.includes('PasswordResetRequired')) return 'パスワードの再設定が必要です。「パスワードを忘れた方」から再設定してください。';
  return 'うまくいかなかった。電波の良い場所で、もう一度お試しください。';
}

/**
 * ログインのダイアログ。mode: 'login' | 'signup'
 * ログインできたらトークンを保存し、そのままアカウント連携（記録の引継ぎ）を確かめる。
 */
function openLoginModal({ mode = 'login', lead = '' } = {}) {
  toggleMainMenu(false);
  document.querySelector('.ac-login')?.remove();
  const el = document.createElement('div');
  el.className = 'reward-overlay show fb-overlay ac-login';
  el.innerHTML = `
    <form class="reward-card fb-card" novalidate autocomplete="on">
      <div class="reward-head">ア カ ウ ン ト</div>
      <div class="fb-lead ac-lead"></div>
      <div class="ac-tabs" role="tablist">
        <button type="button" class="ac-tab" data-mode="login">ログイン</button>
        <button type="button" class="ac-tab" data-mode="signup">新規登録（無料）</button>
      </div>
      <div class="ac-pane" data-pane="cred">
        <label>メールアドレス<input name="email" type="email" maxlength="200" autocomplete="username" inputmode="email" required></label>
        <label>パスワード<input name="password" type="password" maxlength="200" autocomplete="current-password" required></label>
        <div class="fb-note ac-pw-hint" hidden>8文字以上・小文字の英字と数字を含めてください。</div>
      </div>
      <div class="ac-pane" data-pane="reset" hidden>
        <div class="fb-lead ac-reset-lead"></div>
        <label>確認コード<input name="rcode" type="text" maxlength="10" autocomplete="one-time-code" inputmode="numeric"></label>
        <label>新しいパスワード<input name="newpw" type="password" maxlength="200" autocomplete="new-password"></label>
        <div class="fb-note">8文字以上・小文字の英字と数字を含めてください。</div>
        <button type="button" class="ac-link ac-reset-resend">コードをもう一度送る</button>
      </div>
      <div class="ac-pane" data-pane="confirm" hidden>
        <div class="fb-lead ac-confirm-lead"></div>
        <label>確認コード<input name="code" type="text" maxlength="10" autocomplete="one-time-code" inputmode="numeric"></label>
        <button type="button" class="ac-link ac-resend">コードをもう一度送る</button>
      </div>
      <div class="fb-err" role="alert"></div>
      <button type="submit" class="quest-btn ac-submit"></button>
      <button type="button" class="ac-link ac-forgot">パスワードを忘れた方</button>
      <button type="button" class="ac-link ac-back" hidden>ログインに戻る</button>
      <div class="fb-note">妖怪屋のアカウントは、催事予約サイト「逢魔ヶ関」と共通です。登録すると<a href="terms.html" target="_blank">利用規約</a>と<a href="privacy.html" target="_blank">プライバシーポリシー</a>に同意したものとします。</div>
      <button type="button" class="btn-secondary fb-cancel">閉じる</button>
    </form>`;
  const form = el.querySelector('form');
  const $ = (sel) => el.querySelector(sel);
  const err = $('.fb-err');
  const submit = $('.ac-submit');
  let step = mode; // 'login' | 'signup' | 'confirm' | 'forgot'（メールを入れる）| 'reset'（コードと新しいパスワード）
  let pendingEmail = '', pendingPassword = '';

  const LABEL = { login: 'ロ グ イ ン', signup: '登 録 す る', confirm: '確 認 す る', forgot: 'コ ー ド を 送 る', reset: '再 設 定 す る' };
  const LEAD = {
    login: 'ログインすると、アカウントに保存した記録で遊べます。',
    signup: 'アカウントを作ると（無料）、記録をクラウドに保存して、機種変更しても・どの端末でも同じ記録で遊べます。',
    forgot: '登録したメールアドレスを入れてください。パスワード再設定の確認コードをお送りします。',
  };
  const render = () => {
    err.textContent = '';
    const tabStep = step === 'login' || step === 'signup';
    $('.ac-lead').textContent = (step === 'login' || step === 'signup') && lead ? lead : LEAD[step] ?? '';
    $('.reward-head').textContent = step === 'forgot' || step === 'reset' ? 'パ ス ワ ー ド 再 設 定' : 'ア カ ウ ン ト';
    el.querySelectorAll('.ac-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === step));
    $('.ac-tabs').hidden = !tabStep;
    $('[data-pane="cred"]').hidden = !(tabStep || step === 'forgot');
    form.password.closest('label').hidden = step === 'forgot';
    $('[data-pane="confirm"]').hidden = step !== 'confirm';
    $('[data-pane="reset"]').hidden = step !== 'reset';
    $('.ac-pw-hint').hidden = step !== 'signup';
    $('.ac-forgot').hidden = step !== 'login';
    $('.ac-back').hidden = !(step === 'forgot' || step === 'reset');
    form.password.autocomplete = step === 'signup' ? 'new-password' : 'current-password';
    submit.textContent = LABEL[step];
    if (step === 'confirm') {
      $('.ac-confirm-lead').textContent = `${pendingEmail} 宛に確認コードを送りました。メールに書かれた6桁のコードを入れてください（届かないときは迷惑メールのフォルダもご確認ください）。`;
      form.code.focus();
    }
    if (step === 'reset') {
      $('.ac-reset-lead').textContent = `${pendingEmail} 宛にパスワード再設定の確認コードを送りました。コードと新しいパスワードを入れてください（届かないときは迷惑メールのフォルダもご確認ください）。`;
      form.rcode.focus();
    }
  };
  const busy = (on, text) => { submit.disabled = on; submit.textContent = on ? text : LABEL[step]; };
  const toConfirm = (email, password) => { pendingEmail = email; pendingPassword = password; step = 'confirm'; render(); };

  const login = (email, password) => new Promise((resolve) => {
    const details = new AmazonCognitoIdentity.AuthenticationDetails({ Username: email, Password: password });
    _acUser(email).authenticateUser(details, {
      onSuccess: (r) => resolve({ ok: true, id: r.getIdToken().getJwtToken(), refresh: r.getRefreshToken().getToken() }),
      onFailure: (e) => resolve({ ok: false, err: e }),
      newPasswordRequired: () => resolve({ ok: false, err: 'PasswordResetRequired' }),
    });
  });

  const finishLogin = async (email, password) => {
    busy(true, 'ログイン中…');
    const r = await login(email, password);
    if (!r.ok) {
      busy(false);
      if (String(r.err?.code || r.err?.name || '').includes('UserNotConfirmed')) {
        // 登録したがメール確認がまだ：コードを送り直して確認へ
        toConfirm(email, password);
        resend(true);
        return;
      }
      err.textContent = _acErrorText(r.err);
      return;
    }
    try { localStorage.setItem('ac_id_token', r.id); localStorage.setItem('ac_refresh_token', r.refresh); sessionStorage.removeItem('ac_linked'); } catch { /* 無視 */ }
    el.remove();
    accountRenderChip();
    if (!IS_DEV) _adminDebugInit();
    showToast('ログインした', 2000);
    track('login', { method: 'email' });
    // この端末の記録とアカウントの記録をつなぐ（切り替え・選択が要るときは案内が出る）
    _acHandle(await _acLink(r.id));
  };

  const resend = (silent) => {
    _acUser(pendingEmail).resendConfirmationCode((e) => {
      if (e) {
        // もう確認済みならそのままログイン
        if (String(e.code || e.message).includes('NotAuthorized') && pendingPassword) { finishLogin(pendingEmail, pendingPassword); return; }
        err.textContent = _acErrorText(e);
        return;
      }
      if (!silent) showToast('確認コードを送り直した', 2000);
    }, AC_CLIENT_METADATA);
  };

  /** パスワード再設定の確認コードを送る（未登録のアドレスでも Cognito は同じ応答を返す） */
  const sendReset = (email, again) => new Promise((resolve) => {
    _acUser(email).forgotPassword({
      onSuccess: () => resolve(true),
      inputVerificationCode: () => resolve(true),
      onFailure: (e2) => { err.textContent = _acErrorText(e2); resolve(false); },
    }, AC_CLIENT_METADATA);
  }).then((ok) => { if (ok && again) showToast('確認コードを送り直した', 2000); return ok; });

  el.querySelectorAll('.ac-tab').forEach((b) => b.addEventListener('click', () => { step = b.dataset.mode; render(); }));
  $('.ac-forgot').addEventListener('click', () => { step = 'forgot'; render(); form.email.focus(); });
  $('.ac-back').addEventListener('click', () => { step = 'login'; render(); });
  $('.ac-reset-resend').addEventListener('click', async () => { try { await _acLoadSdk(); } catch { return; } sendReset(pendingEmail, true); });
  $('.ac-resend').addEventListener('click', () => resend(false));
  $('.fb-cancel').addEventListener('click', () => el.remove());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    try { await _acLoadSdk(); } catch { err.textContent = '読み込めなかった。電波の良い場所で、もう一度お試しください。'; return; }

    if (step === 'confirm') {
      const code = form.code.value.trim();
      if (!code) { err.textContent = '確認コードを入れてください。'; return; }
      busy(true, '確認中…');
      _acUser(pendingEmail).confirmRegistration(code, true, (e2) => {
        busy(false);
        if (e2) { err.textContent = _acErrorText(e2); return; }
        if (pendingPassword) { finishLogin(pendingEmail, pendingPassword); return; }
        step = 'login'; render(); form.email.value = pendingEmail;
        err.textContent = '登録が完了しました。パスワードを入れてログインしてください。';
      });
      return;
    }

    if (step === 'reset') {
      const code = form.rcode.value.trim();
      const newpw = form.newpw.value;
      if (!code || !newpw) { err.textContent = '確認コードと新しいパスワードを入れてください。'; return; }
      busy(true, '再設定中…');
      _acUser(pendingEmail).confirmPassword(code, newpw, {
        onSuccess: () => { busy(false); showToast('パスワードを再設定した', 2000); finishLogin(pendingEmail, newpw); },
        onFailure: (e2) => { busy(false); err.textContent = _acErrorText(e2); },
      }, AC_CLIENT_METADATA);
      return;
    }

    const email = form.email.value.trim();
    if (step === 'forgot') {
      if (!email) { err.textContent = 'メールアドレスを入れてください。'; return; }
      busy(true, '送信中…');
      const ok = await sendReset(email);
      busy(false);
      if (ok) { pendingEmail = email; step = 'reset'; render(); }
      return;
    }
    const password = form.password.value;
    if (!email || !password) { err.textContent = 'メールアドレスとパスワードを入れてください。'; return; }

    if (step === 'login') { finishLogin(email, password); return; }

    busy(true, '登録中…');
    const attrs = [new AmazonCognitoIdentity.CognitoUserAttribute({ Name: 'email', Value: email })];
    _acPool().signUp(email, password, attrs, null, (e2, result) => {
      busy(false);
      if (e2) { err.textContent = _acErrorText(e2); return; }
      track('sign_up', { method: 'email' });
      if (result?.userConfirmed) { finishLogin(email, password); return; }
      toConfirm(email, password);
    }, AC_CLIENT_METADATA);
  });

  document.body.appendChild(el);
  render();
  _acLoadSdk().catch(() => { /* 送信のときにもう一度試す */ });
  form.email.focus();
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
      const out = await res.json().catch(() => ({}));
      el.remove();
      showToast('送信した。ご協力ありがとうございます', 3000);
      if (out.haku_gained > 0 && typeof hakuOnGained === 'function') hakuOnGained(out.haku_gained); // βの御礼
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
