// ============================================================
// 妖怪コレクション Web版
// ============================================================

// --- Device ID (Cookie, 10年) --------------------------------
function getDeviceId() {
  const KEY = 'yokai_device_id';
  const match = document.cookie.match(new RegExp('(?:^|; )' + KEY + '=([^;]+)'));
  if (match) return decodeURIComponent(match[1]);
  const id = crypto.randomUUID();
  const exp = new Date();
  exp.setFullYear(exp.getFullYear() + 10);
  document.cookie = `${KEY}=${id}; expires=${exp.toUTCString()}; path=/; SameSite=Lax`;
  return id;
}

const DEVICE_ID = getDeviceId();
const CAPTURE_RADIUS_M = 20;
const IS_QR_TEST = new URLSearchParams(location.search).get('qr') === '1';

// デバッグボタン（地図を押した場所へ移動）は dev 環境と、Cognito の yc_admin グループの人だけに出す。
// 管理者はゲームのメニュー（または学術モード）からログインしておくと、そのトークンをここで読む
document.getElementById('btn-debug').style.display = IS_DEV ? '' : 'none';
if (!IS_DEV) _adminDebugInit();

async function _adminDebugInit() {
  const token = await _adminIdToken();
  if (!token) return;
  try {
    const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    const groups = Array.isArray(p['cognito:groups']) ? p['cognito:groups'] : String(p['cognito:groups'] ?? '').split(',');
    if (groups.includes('yc_admin')) document.getElementById('btn-debug').style.display = '';
  } catch { /* 壊れたトークンは無視 */ }
}

function _isSharedPoolToken(t) {
  try { return String(JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).iss).endsWith('/ap-northeast-1_CAug8JqiF'); }
  catch { return false; }
}

/** ログインで保存したトークン（ゲーム・学術モード共通）。期限切れならリフレッシュトークンで取り直す */
async function _adminIdToken() {
  let token = null, refresh = null;
  try { token = localStorage.getItem('ac_id_token'); refresh = localStorage.getItem('ac_refresh_token'); } catch { return null; }
  // 旧プール（2026-12-10 に共有プールへ乗せ換え）のトークンは使えないので捨てる
  if (token && !_isSharedPoolToken(token)) {
    try { localStorage.removeItem('ac_id_token'); localStorage.removeItem('ac_refresh_token'); } catch { /* 無視 */ }
    return null;
  }
  const expired = (t) => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000 < Date.now() + 60_000; } catch { return true; } };
  if (token && !expired(token)) return token;
  if (!refresh) return null;
  try {
    const res = await fetch('https://cognito-idp.ap-northeast-1.amazonaws.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      body: JSON.stringify({ AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: '69d8l7kr2s2bv6js49jkjfuir9', AuthParameters: { REFRESH_TOKEN: refresh } }),
    });
    if (!res.ok) return null;
    const t = (await res.json()).AuthenticationResult?.IdToken;
    if (t) { try { localStorage.setItem('ac_id_token', t); } catch { /* 保存できなくても今回は使える */ } }
    return t ?? null;
  } catch { return null; }
}
document.getElementById('btn-clear-collection').style.display = IS_DEV ? '' : 'none';
document.getElementById('btn-clear-kekkai').style.display = IS_DEV ? '' : 'none';
document.getElementById('btn-clear-takusen').style.display = IS_DEV ? '' : 'none';

const AIZU_CASTLE = { lat: 37.4946, lon: 139.9293 };
const TOKYO_STATION = { lat: 35.6812, lon: 139.7671 };

let youkaiData = [];      // YokaiListItem[]
let zatsuyoData = [];     // 雑妖（翡翠の人魂からだけ出る小物の妖）。地図には置かず、図鑑の「雑妖」の欄に並べる
let capturedIds  = new Map(); // youkaiId → actionType ('seal' | 'bond' | 'in_progress')
let capturedAtMap = new Map(); // youkaiId → 迎えた日時（図鑑の「新しく迎えた順」と詳細の日付）
let sealProgress = new Map(); // youkaiId → { progress, required }
let trueNameLearned = new Set(); // youkaiId — bond 済みで言霊術使用済み

// --- Stamp Rally state --------------------------------------
const rallyState = {
  active: false,
  key: null,
  yokai: [],
  capturedIds: new Set(),
  /** 催しの結びの妖怪が、まだ一覧に出ていない（眷属がそろうと現れる） */
  finalePending: false,
  /** 催しのラリーなら、その催しの名前（スタンプ帳の会場ボタンに出す） */
  eventTitle: null,
};
let rallyMarkers = {};
let _wakeLock = null;

const state = {
  playerPos: null,
  playerAccuracy: null, // m（GPS の coords.accuracy）。計算配置の捕獲で送る
  pendingSpawn: null,   // 計算配置から開いた封印モーダルの出現
  debugMode: false,
  initialCentered: false,
  pendingUnseal: null,  // YokaiDetail
  currentDetail: null,  // YokaiDetail
  pendingQrCode: null,  // string | null
};

const FACTION_KEY = 'yokai_faction';
let currentFaction = localStorage.getItem(FACTION_KEY) || null;

const ROLE_KEY = 'yokai_role';
let currentRole = localStorage.getItem(ROLE_KEY) || null;

// 魂問（魂の気＝五行を決める問い）と道の選び方は gogyo.js

const ROLE_INFO = {
  onmyoji:    {kanji:'陰陽師', reading:'おんみょうじ', faction:'exorcist',    factionName:'祓い手', emblem:'陰', emblemImg:'assets/images/emblems/onmyoji.webp', color:'#1e5fa8', tagline:'暦と式で秩序を読む者',         desc:'世界には法則がある。星の運行、五行の巡り、暦の節目——すべては読み解ける。妖怪もまた、その法則の中にある現象に過ぎない。理解できれば、制御できる。感情より論理、式神は道具——それが陰陽師の道。'},
  kitoshi:    {kanji:'祈祷師', reading:'きとうし',     faction:'exorcist',    factionName:'祓い手', emblem:'祈', emblemImg:'assets/images/emblems/kitoshi.webp', color:'#e8e0d0', tagline:'個別の祈りで穢れを祓う者',   desc:'理屈ではなく、祈りの力で人と土地を守る。一軒の家、一人の病者、一つの土地——目の前の具体的な誰かのために、術を尽くす。派手な術より、毎日の祈祷の積み重ねを重んじる——それが祈祷師の道。'},
  miko:       {kanji:'神子',   reading:'みこ',         faction:'exorcist',    factionName:'祓い手', emblem:'神', emblemImg:'assets/images/emblems/miko.webp', color:'#c8302a', tagline:'神意を聴き、判別し、橋渡す者', desc:'神意を聴き、判別し、人と神の境を結ぶ。自らの意志を前に出すことはないが、何を伝え、何を留めるかを判別する鋭さを持つ。「これは神の声か、自分の声か」——その問いを生涯問い続ける者。'},
  yojutsushi: {kanji:'妖術師', reading:'ようじゅつし', faction:'supernatural', factionName:'招き手', emblem:'妖', emblemImg:'assets/images/emblems/yojutsushi.webp', color:'#b8860b', tagline:'妖の力を借り、契約する者',   desc:'妖怪は契約相手だ。互いに利のある取り決めをすれば、共に在れる。使役でも服従でもなく、交渉——それが妖術師の矜持。妖怪を「取引相手」として尊重する。情に流されない、契約は契約。'},
  yamabushi:  {kanji:'山伏',   reading:'やまぶし',     faction:'supernatural', factionName:'招き手', emblem:'山', emblemImg:'assets/images/emblems/yamabushi.webp', color:'#2d6e3e', tagline:'自ら山に分け入り、近づく者', desc:'山に入り、滝に打たれ、火を焚く中で、人は妖に近づく。妖もまた、人に近づく。人と妖の境など、本来なかった。自らが変容することで、世界の縫い目に近づく——それが山伏の道。'},
  jujutsushi: {kanji:'呪術師', reading:'じゅじゅつし', faction:'supernatural', factionName:'招き手', emblem:'呪', emblemImg:'assets/images/emblems/jujutsushi.webp', color:'#8b2fc9', tagline:'呪を編み、世界を書き換える者', desc:'言葉と象徴には力がある。呪を編み、紋を描き、名を与えることで世界は書き換えられる。妖の力もまた、写し取れる。陰陽師が「読み解く」なら、呪術師は「書き換える」——描くほど、世界はずれていく。'},
};

/** エンブレム表示要素に画像（あれば）か漢字をセットする共通処理 */
function _renderEmblem(el, info) {
  if (!el || !info) return;
  if (info.emblemImg) {
    el.innerHTML = `<img src="${info.emblemImg}" alt="${info.emblem}" class="emblem-img">`;
    el.style.border = 'none';
    el.style.background = 'none';
  } else {
    el.textContent = info.emblem;
    el.style.color = info.color;
    el.style.borderColor = info.color;
  }
}


let map, playerMarker, rangeCircle;
let youkaiMarkers = {};  // id -> { marker, data }

// --- API helpers --------------------------------------------
// アカウント連携した記録は、ログインの証（ID トークン）が無いとサーバーが受け付けない（なりすまし対策）。
// ログインしているときは、すべての通信にトークンを添える
async function _authHeaders() {
  let has = false;
  try { has = !!localStorage.getItem('ac_refresh_token') || !!localStorage.getItem('ac_id_token'); } catch { /* 無視 */ }
  if (!has) return {};
  const t = await _adminIdToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

let _ownerAuthNotified = false;
let _ownerLockedShown = false;

/** 起動時に記録を開けなかったとき: ログインするか、この端末で新しい記録で始めるかを選んでもらう */
function _showOwnerLockedNotice() {
  _ownerLockedShown = true;
  showNotice({
    title: 'ロ グ イ ン が 必 要',
    body: 'この端末は、アカウントに保存された記録で遊んでいました。\n続きを遊ぶには、もう一度ログインしてください。\n\n（アカウントの記録は消えていません）',
    actionLabel: 'ロ グ イ ン',
    onAction: () => { closeNotice(); openLoginModal(); },
    dismissible: false,
  });
  const box = document.querySelector('#notice-modal .modal');
  const fresh = document.createElement('button');
  fresh.type = 'button';
  fresh.className = 'notice-dismiss';
  fresh.textContent = 'この端末では新しい記録で始める';
  fresh.addEventListener('click', () => {
    if (!confirm('この端末を新しい記録に切り替えます。\nアカウントの記録は、あとでログインすればいつでも戻せます。')) return;
    const exp = new Date(); exp.setFullYear(exp.getFullYear() + 10);
    document.cookie = `yokai_device_id=${crypto.randomUUID()}; expires=${exp.toUTCString()}; path=/; SameSite=Lax`;
    try { localStorage.removeItem('ac_player'); localStorage.removeItem('rallyKey'); } catch { /* 無視 */ }
    location.reload();
  });
  box?.appendChild(fresh);
}

function _onOwnerAuthRequired() {
  if (_ownerAuthNotified) return;
  _ownerAuthNotified = true;
  if (_ownerLockedShown) return;
  showNotice({
    title: 'ロ グ イ ン が 必 要',
    body: 'この記録はアカウントに保存されています。\n続けて遊ぶには、もう一度ログインしてください。',
    actionLabel: 'ロ グ イ ン',
    onAction: () => { closeNotice(); openLoginModal(); },
  });
}

async function apiGet(path) {
  const res = await fetch(API_BASE_URL + path, { headers: await _authHeaders() });
  if (res.status === 401) _onOwnerAuthRequired();
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

// 通信断・JSON でない応答（502 の HTML など）でも例外を投げず { ok:false, status:0 } を返す。
// 呼び出し側は res.ok を見るだけでよく、封印演出などが途中で止まったままにならない。
async function _apiSend(method, path, body) {
  const payload = state.debugMode ? { ...body, debug: true } : body;
  try {
    const res = await fetch(API_BASE_URL + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(await _authHeaders()) },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) _onOwnerAuthRequired();
    const data = await res.json().catch(() => ({}));
    // スキルの通信が通ったら、そのスキル専用の演出を出す（どのスキルでも漏れなく出るよう、ここで一括で）
    if (res.ok && typeof playSkillFlashForPath === 'function') playSkillFlashForPath(path);
    // 魄（ハク）が手に入ったら「+N 魄」を出す（封印・依頼の報告など。haku.js）
    if (res.ok && data?.haku_gained > 0 && typeof hakuOnGained === 'function') hakuOnGained(data.haku_gained);
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    console.warn(`[api] ${method} ${path} failed`, e);
    return { ok: false, status: 0, data: { error: '通信エラー。電波の良い場所で再度お試しください' } };
  }
}

const apiPost = (path, body) => _apiSend('POST', path, body);
const apiPut  = (path, body) => _apiSend('PUT', path, body);

// --- 案内モーダル（先へ進めないときに理由と次の一手を示す） ---
function showNotice({ title, body, actionLabel, onAction, dismissible = true }) {
  document.getElementById('notice-title').textContent = title;
  document.getElementById('notice-body').textContent = body;
  const action = document.getElementById('notice-action');
  action.textContent = actionLabel;
  action.onclick = () => { closeNotice(); onAction(); };
  const dismiss = document.getElementById('notice-dismiss');
  dismiss.style.display = dismissible ? '' : 'none';
  dismiss.onclick = closeNotice;
  document.getElementById('notice-modal').classList.add('show');
}

function closeNotice() {
  document.getElementById('notice-modal').classList.remove('show');
}

// --- Initial data load --------------------------------------
async function loadData() {
  setStatus('データを読み込み中…');
  try {
    const [youkai, collection] = await Promise.all([
      apiGet('/youkai'),
      apiGet(`/collection?deviceId=${encodeURIComponent(DEVICE_ID)}`),
    ]);
    // 座標が数値でない妖怪は描画できない（1件で地図全体が止まる）ので除く
    zatsuyoData = youkai.filter((y) => y.zatsuyo);
    youkaiData = youkai.filter((y) => !y.zatsuyo && Number.isFinite(y.lat) && Number.isFinite(y.lon));
    capturedIds  = new Map(collection.map((c) => [c.youkaiId, c.actionType ?? 'seal']));
    capturedAtMap = new Map(collection.filter((c) => c.capturedAt).map((c) => [c.youkaiId, c.capturedAt]));
    sealProgress = new Map(
      collection
        .filter((c) => c.actionType === 'in_progress' && c.seal_progress != null)
        .map((c) => [c.youkaiId, { progress: c.seal_progress, required: c.seal_required, nextTryAt: c.next_try_at }])
    );
    trueNameLearned = new Set(
      collection.filter((c) => c.true_name_learned).map((c) => c.youkaiId)
    );
    return true;
  } catch (e) {
    setStatus('データ読込失敗: ' + e.message);
    return false;
  }
}

/** 読込に成功するまで、案内モーダルの「再読み込み」で何度でもやり直せるようにする */
function _loadDataWithRetry() {
  return new Promise((resolve) => {
    const attempt = async () => {
      if (await loadData()) { resolve(); return; }
      // アカウントに連携した記録で、ログインしていない（なりすまし対策で断られた）とき
      if (_ownerAuthNotified) { _showOwnerLockedNotice(attempt); return; }
      showNotice({
        title: '妖 気 が 届 か ぬ',
        body: '妖怪の記録を読み込めませんでした。\n電波の良い場所で、もう一度お試しください。',
        actionLabel: '再 読 み 込 み',
        onAction: attempt,
        dismissible: false,
      });
    };
    attempt();
  });
}

// --- Haversine (クライアント側 事前チェック) -----------------
function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6_371_000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// --- Map ----------------------------------------------------
function initMap() {
  map = L.map('map', {
    center: [TOKYO_STATION.lat, TOKYO_STATION.lon],
    zoom: 16,
    zoomControl: false,
    attributionControl: false,
  });

  const osmLayer = () => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OSM',
  });

  // 昼も夜も CARTO のタイルを使う（昼: voyager / 夜: dark_all）。
  // tile.openstreetmap.org はタイル利用方針で公開アプリからの常用が認められていないため、
  // OSM 標準タイルは CARTO のキー未設定時・連続失敗時の非常用にだけ使う。
  // （CARTO はキーが無いとタイルに "API KEY REQUIRED" の透かしが入る）
  const useCarto = !!CARTO_API_KEY;
  const cartoStyle = IS_NIGHT ? 'dark_all' : 'voyager';

  const cartoTiles = (style) => L.tileLayer(`https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_API_KEY)}`, {
    maxZoom: 19,
    attribution: '© OSM © CARTO',
  });
  const cartoLayer = useCarto ? cartoTiles(cartoStyle) : null;
  // CARTO はズーム 12 以下だと都市名が英語になる。引いた地図は地名なしのタイルに日本語の地名を重ねる（placeLabels.js）
  const cartoNoLabels = useCarto ? cartoTiles(IS_NIGHT ? 'dark_nolabels' : 'voyager_nolabels') : null;
  (cartoLayer ?? osmLayer()).addTo(map);
  const syncPlaceLabels = (cartoLayer && typeof initPlaceLabels === 'function')
    ? initPlaceLabels(map, { withLabels: cartoLayer, noLabels: cartoNoLabels }) : null;

  L.control.zoom({ position: 'topleft' }).addTo(map);
  const attributionCtl = L.control
    .attribution({ position: 'bottomleft', prefix: false })
    .addAttribution(useCarto ? '© OSM © CARTO' : '© OSM')
    .addTo(map);

  // キーの失効・無料枠超過・Referer 制限漏れで CARTO が 403 を返すと、
  // 夜間の地図が真っ暗なまま復帰しない。連続失敗したら OSM に切り替える。
  if (cartoLayer) {
    let tileErrors = 0;
    let fellBack = false;
    const onTileError = () => {
      if (++tileErrors < 5 || fellBack) return;
      fellBack = true;
      [cartoLayer, cartoNoLabels].forEach((l) => { if (l && map.hasLayer(l)) map.removeLayer(l); });
      if (syncPlaceLabels) syncPlaceLabels(); // 日本語の地名の層も下げる（OSM の地名は日本語）
      osmLayer().addTo(map);
      attributionCtl.removeAttribution('© OSM © CARTO').addAttribution('© OSM');
      console.warn('[map] CARTO タイルの取得に失敗したため OSM にフォールバックしました');
    };
    cartoLayer.on('tileerror', onTileError);
    if (cartoNoLabels) cartoNoLabels.on('tileerror', onTileError);
  }

  const visibleYoukai = youkaiData.filter((y) => !y.night_only || IS_NIGHT);
  _markerViewBounds = map.getBounds().pad(MARKER_VIEW_PAD);
  visibleYoukai.forEach((y) => addYoukaiMarker(y));
  map.on('moveend', cullMarkers);
  cullMarkers();

  map.on('click', (e) => {
    if (state.debugMode) updatePlayerPosition(e.latlng.lat, e.latlng.lng);
  });

  // 地図を動かしている間は印のアニメーションを止める（スマホで指に追従させるため）
  const mapEl = map.getContainer();
  map.on('movestart zoomstart', () => mapEl.classList.add('map-moving'));
  map.on('moveend zoomend', () => mapEl.classList.remove('map-moving'));

  document.getElementById('stat-total').textContent = visibleYoukai.length;
  updateStats();
}

// --- 画面の外の印を地図から外す -------------------------------
// Leaflet は画面の外の印も DOM に持ち続ける。全国の妖怪（約300体）がそれぞれ揺れのアニメーションと
// 光の影を持つため、そのままでは地図を開いているだけでスマホの描画が詰まり、物語のセリフ送りまで止まる。
// 画面（＋周り半画面ぶん）に入る印だけを地図に載せ、地図を動かし終えるたびに入れ替える。
const MARKER_VIEW_PAD = 0.5;
const MARKER_FAR_ZOOM = 13;   // これ以下に引いた地図では、印の揺れを止める（数が多く、揺れも見分けられない）
let _markerViewBounds = null;

function _placeMarker(marker) {
  if (!_markerViewBounds || _markerViewBounds.contains(marker.getLatLng())) marker.addTo(map);
  return marker;
}

function cullMarkers() {
  if (!map) return;
  _markerViewBounds = map.getBounds().pad(MARKER_VIEW_PAD);
  let added = false;
  for (const { marker } of Object.values(youkaiMarkers)) {
    const want = _markerViewBounds.contains(marker.getLatLng());
    const has = map.hasLayer(marker);
    if (want && !has) { marker.addTo(map); added = true; }
    else if (!want && has) map.removeLayer(marker);
  }
  map.getContainer().classList.toggle('map-far', map.getZoom() <= MARKER_FAR_ZOOM);
  // 載せ直した印は作り直されるので、手の届く印の光り方を付け直す（封印画面は開かない）
  if (added && state.playerPos) _updateYoukaiRange(state.playerPos.lat, state.playerPos.lon, false);
}

function _hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 属性値に安全に埋め込める形にする（マーカーHTMLを文字列組み立てしているため） */
function _attr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** マーカー画像の読み込み失敗時: thumb → camera → 頭文字 の順に退避する */
function _markerImgFallback(img, initial, fallbackClass, ringStyle) {
  const camera = img.dataset.camera;
  if (camera && img.src !== camera) { img.src = camera; return; }
  const parent = img.parentElement;
  parent.className = fallbackClass;
  if (ringStyle) parent.setAttribute('style', ringStyle);
  img.remove();
  parent.textContent = initial;
}

/** 封印済みマーカーの <img>。44px 表示なので thumb_url（平均5KB）を優先する */
function _markerImgHtml(youkai, fallbackClass, ringStyle) {
  const src = youkai.thumb_url || youkai.camera_url;
  // JSON.stringify で JS リテラル化 → _attr で属性値としてエスケープ（二重エスケープを避けるため一度ずつ）
  const args = [youkai.name.charAt(0), fallbackClass, ringStyle].map((v) => JSON.stringify(String(v)));
  const onerror = `_markerImgFallback(this,${args.join(',')})`;
  return `<img src="${_attr(src)}" alt="${_attr(youkai.name)}" loading="lazy" decoding="async" ` +
    (youkai.thumb_url && youkai.camera_url ? `data-camera="${_attr(youkai.camera_url)}" ` : '') +
    `onerror="${_attr(onerror)}">`;
}

function capturedMarkerHtml(youkai, actionType) {
  const isBond = actionType === 'bond';
  const roleInfo = currentRole && ROLE_INFO[currentRole];
  // 荒魂化している妖怪は、枠を赤く染める（地図を拡大・縮小しても印と一緒に見える）
  const isAragami = aragamiSet.has(youkai.id);
  const border  = isAragami ? '#ff2a1a' : roleInfo ? roleInfo.color : (isBond ? '#9b59f0' : '#c8302a');
  const glow    = _hexToRgba(border, isAragami ? 0.95 : 0.7);
  const ringStyle = isAragami
    ? `border:3px solid ${border};box-shadow:0 0 16px ${glow},0 0 4px ${glow},0 4px 8px rgba(0,0,0,0.6)`
    : `border:2px solid ${border};box-shadow:0 0 14px ${glow},0 4px 8px rgba(0,0,0,0.6)`;
  const ring = (isBond ? 'bond' : 'seal') + (isAragami ? ' aragami' : '');
  if (youkai.thumb_url || youkai.camera_url) {
    return `<div class="captured-marker ${ring}" style="${ringStyle}" data-id="${youkai.id}">` +
      _markerImgHtml(youkai, `captured-marker-fallback ${ring}`, ringStyle) +
      `</div>`;
  }
  return `<div class="captured-marker-fallback ${ring}" style="${ringStyle}" data-id="${youkai.id}">${youkai.name.charAt(0)}</div>`;
}

// 人魂の大きさ（px）: 妖力が強い＝封印に要る回数が多いほど、魂が大きい（迷霊 1回 … 権現 8回）
const HITODAMA_SIZE = { 1: 28, 2: 34, 3: 40, 4: 48, 5: 58 };
function hitodamaSize(youryoku) { return HITODAMA_SIZE[youryoku] ?? HITODAMA_SIZE[1]; }

function addYoukaiMarker(youkai) {
  const actionType = capturedIds.get(youkai.id);
  const isCaptured = actionType === 'seal' || actionType === 'bond';
  const isInProgress = actionType === 'in_progress';
  const prog = sealProgress.get(youkai.id);

  const yr = Number(youkai.youryoku) || 1;
  const sz = hitodamaSize(yr);
  const szStyle = `width:${sz}px;height:${sz}px;`;
  let markerHtml;
  if (isCaptured) {
    markerHtml = capturedMarkerHtml(youkai, actionType);
  } else if (isInProgress && prog) {
    const pct = Math.round((prog.progress / prog.required) * 100);
    markerHtml = `<div class="hitodama-marker yr-${yr}" data-id="${youkai.id}" style="position:relative;${szStyle}">` +
      `<img src="assets/images/hitodama.webp" alt="">` +
      `<div class="marker-progress-wrap"><div class="marker-progress-fill" style="width:${pct}%"></div></div>` +
      `</div>`;
  } else if (aragamiSet.has(youkai.id)) {
    markerHtml = `<div class="hitodama-marker aragami-marker yr-${yr}" data-id="${youkai.id}" style="${szStyle}"><img src="assets/images/aratama.webp" alt=""></div>`;
  } else {
    // 陰陽師には、妖の気の色の縁取りが見える（gogyo.js）
    const gStyle = typeof gogyoMarkerStyle === 'function' ? gogyoMarkerStyle(youkai.id) : '';
    markerHtml = `<div class="hitodama-marker yr-${yr}${gStyle ? ' gogyo-ring' : ''}" data-id="${youkai.id}" style="${szStyle}${gStyle}"><img src="assets/images/hitodama.webp" alt=""></div>`;
  }

  const icon = L.divIcon({
    className: 'youkai-icon-wrapper',
    html: markerHtml,
    iconSize: isCaptured ? [44, 44] : [sz, sz],
    iconAnchor: isCaptured ? [22, 22] : [sz / 2, sz / 2],
  });
  const marker = _placeMarker(L.marker([youkai.lat, youkai.lon], { icon }));
  marker.on('click', () => handleMarkerTap(youkai));
  youkaiMarkers[youkai.id] = { marker, data: youkai };
}

function refreshMarker(youkaiId) {
  const item = youkaiMarkers[youkaiId];
  if (!item) return;
  map.removeLayer(item.marker);
  delete youkaiMarkers[youkaiId];
  addYoukaiMarker(item.data);
}

async function handleMarkerTap(youkai) {
  // 飛翔式神モード中はこのマーカーを目標に発射
  if (state.hishoMode) {
    await _launchHishoTo(youkai.id);
    return;
  }
  // 召喚術モード中はこのマーカーを目標に発動
  if (_shoujutsuMode) {
    await launchShoujutsu(youkai.id);
    return;
  }
  const _at = capturedIds.get(youkai.id);
  if (_at === 'seal' || _at === 'bond') {
    await showDetail(youkai.id);
    return;
  }
  if (!state.playerPos) {
    showToast('まず現在地を取得してください');
    return;
  }
  const d = distanceMeters(state.playerPos.lat, state.playerPos.lon, youkai.lat, youkai.lon);
  if (d <= CAPTURE_RADIUS_M) {
    if (youkai.require_qr && (!state.debugMode || IS_QR_TEST)) {
      openQrScanner(youkai.id);
    } else {
      if (youkai.require_qr) state.pendingQrCode = youkai.id;
      await triggerUnseal(youkai.id);
    }
  } else if (d <= DOKAISHU_RANGE_M && currentRole === 'onmyoji') {
    _showDokaishuOption(youkai, Math.round(d));
  } else {
    showToast(`封印まで残り ${Math.round(d)}m`);
  }
}

// --- Player position ----------------------------------------
function updatePlayerPosition(lat, lon, accuracy) {
  _onWalkPosition(lat, lon);
  state.playerPos = { lat, lon };
  // デバッグ（dev のみ）の地図クリックは精度を持たないので良好扱い
  state.playerAccuracy = accuracy ?? (state.debugMode ? 5 : null);
  _checkPrayerProximity(lat, lon);
  _checkCleanse(lat, lon);
  if (!state.initialCentered) {
    state.initialCentered = true;
    map.setView([lat, lon], 16);
  }

  if (!playerMarker) {
    const icon = L.divIcon({
      className: 'player-icon-wrapper',
      html: '<div class="player-marker"></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
    playerMarker = L.marker([lat, lon], { icon, zIndexOffset: 1000 }).addTo(map);
    // 封印の届く範囲の円は専用の層に置き、明滅は層ごとの不透明度で行う（style.css .range-pane）。
    // 円そのものの不透明度を動かすと、ほかの円や線と共有している地図の SVG を毎フレーム描き直してしまう
    if (!map.getPane('rangePane')) {
      const pane = map.createPane('rangePane');
      pane.style.zIndex = 400;
      pane.classList.add('range-pane');
    }
    rangeCircle = L.circle([lat, lon], {
      radius: CAPTURE_RADIUS_M,
      color: '#c8302a',
      fillColor: '#c8302a',
      fillOpacity: 0.12,
      weight: 2,
      dashArray: '6 4',
      className: 'range-circle',
      pane: 'rangePane',
    }).addTo(map);
  } else {
    playerMarker.setLatLng([lat, lon]);
    rangeCircle.setLatLng([lat, lon]);
  }

  _updateYoukaiRange(lat, lon, true);

  _checkComputedSpawnsInRange(lat, lon);
  _maybeFetchSpawns(lat, lon);

  // Rally yokai proximity check
  if (rallyState.active) {
    Object.values(rallyMarkers).forEach(({ marker, data }) => {
      if (rallyState.capturedIds.has(data.id)) return;
      const d = distanceMeters(lat, lon, data.lat, data.lon);
      const el = marker.getElement();
      if (!el) return;
      const sealEl = el.querySelector('.rally-marker');
      if (!sealEl) return;
      if (d <= CAPTURE_RADIUS_M) {
        sealEl.classList.add('in-range');
        if (!isAnyModalOpen() && (!data.require_qr || (state.debugMode && !IS_QR_TEST))) {
          if (data.require_qr) state.pendingQrCode = data.id;
          triggerUnseal(data.id);
        }
      } else {
        sealEl.classList.remove('in-range');
      }
    });
    if (typeof eventsOnPosition === 'function') eventsOnPosition(lat, lon);
  }

  setStatus(
    state.debugMode
      ? `デバッグ位置: ${lat.toFixed(5)}, ${lon.toFixed(5)}`
      : `現在地取得済 (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
  );
}

/** 手の届く妖怪の印を光らせ、allowTrigger なら封印画面を開く。
 *  印が画面の外で地図から外れていても（cullMarkers）、近さの判定と封印画面は止めない */
function _updateYoukaiRange(lat, lon, allowTrigger) {
  for (const { marker, data } of Object.values(youkaiMarkers)) {
    if (capturedIds.has(data.id)) continue;
    const inRange = distanceMeters(lat, lon, data.lat, data.lon) <= CAPTURE_RADIUS_M;
    const sealEl = marker.getElement()?.querySelector('.hitodama-marker');
    if (sealEl && sealEl.classList.contains('in-range') !== inRange) sealEl.classList.toggle('in-range', inRange);
    if (inRange && allowTrigger && !isAnyModalOpen() && (!data.require_qr || (state.debugMode && !IS_QR_TEST))) {
      if (data.require_qr) state.pendingQrCode = data.id;
      triggerUnseal(data.id);
    }
  }
}

function startGeolocation() {
  if (!('geolocation' in navigator)) {
    autoEnableDebug();
    return;
  }
  setStatus('位置情報取得中…');
  if (_geoWatchId != null) navigator.geolocation.clearWatch(_geoWatchId);
  _geoWatchId = navigator.geolocation.watchPosition(
    (pos) => { if (!state.debugMode) updatePlayerPosition(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy); },
    (err) => {
      console.warn('Geolocation error:', err);
      setStatus(IS_DEV ? '位置情報拒否/失敗 — デバッグONで地図クリック' : '位置情報を取得できませんでした');
      autoEnableDebug();
      if (!IS_DEV) _showGeoHelp(err);
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
  );
}

let _geoWatchId = null;
let _geoHelpShown = false;

/** 位置情報が使えないと遊べないので、理由と直し方を一度だけ案内する（タイムアウトは静かに再試行） */
function _showGeoHelp(err) {
  if (_geoHelpShown || err.code === err.TIMEOUT || state.playerPos) return;
  _geoHelpShown = true;
  const denied = err.code === err.PERMISSION_DENIED;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const howTo = isIOS
    ? '「設定」→「プライバシーとセキュリティ」→「位置情報サービス」をオンにし、\n「Safari の Web サイト」を「使用中のみ許可」にしてください。\nその後、このページを再読み込みしてください。'
    : 'アドレスバーの錠前（またはサイト情報）から、このサイトの「位置情報」を「許可」にしてください。\nその後、このページを再読み込みしてください。';
  showNotice({
    title: denied ? '居 所 が 掴 め ぬ' : '居 所 を 探 し て お る',
    body: denied
      ? `妖怪は、そなたが歩む先にのみ現れます。\n位置情報の利用が許可されていません。\n\n${howTo}`
      : '現在地を取得できませんでした。\n空の開けた場所で、しばらくお待ちください。',
    actionLabel: denied ? 'ページを再読み込み' : 'もう一度試す',
    onAction: () => { _geoHelpShown = false; denied ? location.reload() : startGeolocation(); },
  });
}

function autoEnableDebug() {
  if (!IS_DEV) return;
  if (!state.debugMode) toggleDebug();
  updatePlayerPosition(AIZU_CASTLE.lat, AIZU_CASTLE.lon);
}

function centerOnPlayer() {
  if (state.playerPos) {
    map.setView([state.playerPos.lat, state.playerPos.lon], 17);
  } else {
    showToast('位置情報がまだ取得できていません');
  }
}

// --- Unseal flow --------------------------------------------
function isAnyModalOpen() {
  return document.querySelector('.modal-overlay.show') !== null;
}

// --- 画面（モーダル）の開閉を body の印に写す -------------------------
// style.css で「画面が開いている間は裏の地図・HUD のアニメーションを止める／描かない」ために使う。
//   body.ov-modal: 何かの画面が開いている  body.ov-full: 物語か妖怪屋（不透明の全画面）が開いている
//   body.ov-story: 物語が開いている
// CSS の :has() で書くと、セリフの文字送りのたびにページ全体のスタイル計算がやり直しになって重いので、
// 画面の開け閉め（body 直下の要素の class の変化）のときだけ付け直す。
(function watchOverlays() {
  const body = document.body;
  const sync = () => {
    let modal = false, full = false, story = false;
    for (const el of body.children) {
      const c = el.classList;
      if (!c.contains('show')) continue;
      if (c.contains('modal-overlay') || c.contains('reward-overlay')) modal = true;
      if (c.contains('story-overlay') || c.contains('shop-overlay')) full = true;
      if (c.contains('story-overlay')) story = true;
    }
    if (body.classList.contains('ov-modal') !== modal) body.classList.toggle('ov-modal', modal);
    if (body.classList.contains('ov-full') !== full) body.classList.toggle('ov-full', full);
    if (body.classList.contains('ov-story') !== story) body.classList.toggle('ov-story', story);
  };
  const classObserver = new MutationObserver(sync);
  const watch = (el) => { if (el.nodeType === 1) classObserver.observe(el, { attributes: true, attributeFilter: ['class'] }); };
  new MutationObserver((records) => {
    for (const r of records) r.addedNodes.forEach(watch);
    sync();
  }).observe(body, { childList: true });
  [...body.children].forEach(watch);
  sync();
})();

const _unsealing = new Set();

/** spawn: 計算配置から開くときの出現（固定配置は null）。図鑑に在る妖怪でも出現なら開ける（再会） */
async function triggerUnseal(youkaiId, spawn = null) {
  const at = capturedIds.get(youkaiId);
  const lockKey = spawn ? spawn.spawn_id : youkaiId;
  if ((!spawn && (at === 'seal' || at === 'bond')) || rallyState.capturedIds.has(youkaiId) || _unsealing.has(lockKey)) return;
  // はじめの問い（職業選び）が済むまでは開かない。陣営が決まらないと文言（封印/共存）も決まらない
  if (!currentRole) return;
  _unsealing.add(lockKey);

  let detail;
  try {
    detail = await apiGet(`/youkai/${encodeURIComponent(youkaiId)}`);
  } catch {
    showToast('データ取得失敗');
    _unsealing.delete(lockKey);
    return;
  }
  _unsealing.delete(lockKey);

  // 読み込みを待つ間に問い・物語・お知らせなど別の画面が開いていたら、重ねて出さない（近づき直せばまた開く）
  if (!currentRole || isAnyModalOpen()) return;

  state.pendingUnseal = detail;
  state.pendingSpawn = spawn;

  const talisman = document.getElementById('unseal-talisman');
  const nameEl = document.getElementById('unseal-name');
  talisman.classList.remove('breaking');
  nameEl.classList.remove('appear');

  const isSupernatural = currentFaction === 'supernatural';
  document.getElementById('unseal-headline').textContent = isSupernatural ? '妖 怪 共 存' : '封 印 解 除';
  // 初期表示は両者共通の破れ札（封印が緩んだ未解除状態）
  talisman.classList.remove('breaking', 'sealing');
  talisman.innerHTML = `<img class="talisman-img" id="talisman-img" src="assets/images/seal/ofuda-break.webp" alt="${isSupernatural ? '召喚' : '封印'}">`;
  talisman.classList.add('has-image');
  talisman.classList.toggle('supernatural', isSupernatural);

  document.getElementById('unseal-name').textContent = detail.name;
  document.getElementById('unseal-desc').textContent = detail.notes || detail.appearance || '(伝承不明)';
  const [metaLat, metaLon] = spawn ? [spawn.lat, spawn.lng] : [detail.lat, detail.lon];
  document.getElementById('unseal-meta').textContent =
    `北緯 ${metaLat.toFixed(5)}  東経 ${metaLon.toFixed(5)}`;

  const btn = document.getElementById('btn-confirm-capture');
  btn.disabled = false;
  btn.textContent = isSupernatural ? '共 存 の 契 り を 結 ぶ' : '図 鑑 に 封 じ る';

  // 鎮魂術ボタン: 神子 かつ 荒魂化されている場合のみ表示
  const chinkonBtn = document.getElementById('btn-chinkon');
  const isAragami  = aragamiSet.has(youkaiId);
  chinkonBtn.style.display = (currentRole === 'miko' && isAragami) ? '' : 'none';
  chinkonBtn.disabled = false;
  chinkonBtn.textContent = '鎮 魂 術 を 施 す';

  // 試し間隔: 前の札から間がないときは、次に投げられるまでの時間を見せる（計算配置の妖怪は一回勝負なので出ない）
  _renderTryWait(spawn ? null : youkaiId);

  // 破れ札を静止表示。アニメは「封じる/契る」ボタン押下時に再生する
  talisman.classList.remove('breaking', 'sealing');
  nameEl.classList.remove('appear');
  document.getElementById('unseal-modal').classList.add('show');
}

// ---- 封印・契約の試し間隔（docs/shop.md §6-1 急ぎ札） ----------------------
// 札を投げたあと、妖力に応じて数分は次の札が効かない。封印の画面に残り時間を出し、急ぎ札で消せる。
let _tryWaitTimer = null;

/** 次の札まであと何ミリ秒か（デバッグ中はサーバーも待たせないので 0） */
function tryWaitLeftMs(youkaiId) {
  if (!youkaiId || state.debugMode) return 0;
  const at = sealProgress.get(youkaiId)?.nextTryAt;
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : 0;
}

function _fmtWait(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 封印の画面の「次の札まで あと m:ss」と急ぎ札のボタン。youkaiId が null なら消す */
function _renderTryWait(youkaiId) {
  clearInterval(_tryWaitTimer);
  _tryWaitTimer = null;
  const box   = document.getElementById('unseal-wait');
  const isogi = document.getElementById('btn-isogi');
  const btn   = document.getElementById('btn-confirm-capture');
  if (!box || !isogi || !btn) return;
  const tick = () => {
    const left = tryWaitLeftMs(youkaiId);
    const showing = youkaiId && state.pendingUnseal?.id === youkaiId;
    if (!showing || left <= 0) {
      clearInterval(_tryWaitTimer);
      _tryWaitTimer = null;
      box.style.display = 'none';
      isogi.style.display = 'none';
      if (showing) btn.disabled = false;
      return;
    }
    box.textContent = `妖の気が乱れている。次の札まで あと ${_fmtWait(left)}`;
    box.style.display = '';
    btn.disabled = true;
    if (isogi.style.display === 'none') {
      isogi.style.display = '';
      if (typeof isogiLabelRefresh === 'function') isogiLabelRefresh();
    }
  };
  tick();
  if (tryWaitLeftMs(youkaiId) > 0) _tryWaitTimer = setInterval(tick, 1000);
}

/** 封印/召喚アニメを再生（ボタン押下時に呼ぶ） */
function _playSealAnimation(isSupernatural) {
  const talisman = document.getElementById('unseal-talisman');
  const nameEl   = document.getElementById('unseal-name');
  const timg     = document.getElementById('talisman-img');
  talisman.classList.remove('breaking', 'sealing');
  nameEl.classList.remove('appear');
  void talisman.offsetWidth;  // reflow強制で必ず再生
  if (isSupernatural) {
    // 招き手: 破れ目から弾けて妖怪が現れる（召喚）
    if (timg) timg.src = 'assets/images/seal/ofuda-summon-active.webp';
    talisman.classList.add('breaking');
  } else {
    // 払い手: 破れた封印を封じ直し、封の札が光って封印成立
    if (timg) timg.src = 'assets/images/seal/ofuda-seal.webp';
    talisman.classList.add('sealing');
  }
  nameEl.classList.add('appear');
}

async function confirmCapture() {
  if (!state.pendingUnseal) return;
  const detail = state.pendingUnseal;

  if (!state.playerPos) {
    showToast('位置情報が取得できていません');
    return;
  }

  const isSupernatural = currentFaction === 'supernatural';
  const btn = document.getElementById('btn-confirm-capture');
  const waitLeft = state.pendingSpawn ? 0 : tryWaitLeftMs(detail.id);
  if (waitLeft > 0) {
    showToast(`まだ妖の気が乱れている。次の札まで あと ${_fmtWait(waitLeft)}`);
    _renderTryWait(detail.id);
    return;
  }
  btn.disabled = true;
  btn.textContent = isSupernatural ? '契り結び中…' : '封じ込め中…';

  const spawn = state.pendingSpawn;
  const captureBody = {
    deviceId: DEVICE_ID,
    youkaiId: detail.id,
    userLat: state.playerPos.lat,
    userLon: state.playerPos.lon,
    actionType: isSupernatural ? 'bond' : 'seal',
    faction: currentFaction ?? 'exorcist',
    job: currentRole,
  };
  if (spawn) {
    // 計算配置: 判定はすべてサーバー側。位置精度は必ず送る
    Object.assign(captureBody, {
      spawn_id: spawn.spawn_id,
      lat: state.playerPos.lat,
      lng: state.playerPos.lon,
      accuracy: state.playerAccuracy,
    });
  }
  if (detail.rally_key) captureBody.rallyKey = detail.rally_key;
  if (state.pendingQrCode) captureBody.qrCode = state.pendingQrCode;

  // ボタン押下で全画面の演出と札のアニメを再生し、見せ終えてから結果を反映
  _playSealAnimation(isSupernatural);
  if (typeof playCaptureFlash === 'function') playCaptureFlash(isSupernatural);
  const [result] = await Promise.all([
    apiPost('/capture', captureBody),
    new Promise((r) => setTimeout(r, 1500)),
  ]);

  if (!result.ok) {
    btn.disabled = false;
    btn.textContent = isSupernatural ? '共 存 の 契 り を 結 ぶ' : '図 鑑 に 封 じ る';
    // 失敗時は札を破れ状態に戻して再挑戦できるようにする
    const timg2 = document.getElementById('talisman-img');
    document.getElementById('unseal-talisman').classList.remove('breaking', 'sealing');
    document.getElementById('unseal-name').classList.remove('appear');
    if (timg2) timg2.src = 'assets/images/seal/ofuda-break.webp';
    const spawnMsg = spawn && SPAWN_REJECT_MESSAGES[result.data?.code];
    if (spawnMsg) {
      showToast(result.data.code === 'TOO_FAR' && result.data.distance != null
        ? `${spawnMsg}（残り ${result.data.distance}m）` : spawnMsg);
      // もう捕まえられない出現は地図から下げる
      if (['INVALID_SPAWN', 'EXPIRED', 'ALREADY_CAPTURED'].includes(result.data.code)) {
        _removeComputedSpawn(spawn.spawn_id);
        closeUnseal();
      }
    } else if (typeof EVENT_CAPTURE_ERRORS !== 'undefined' && EVENT_CAPTURE_ERRORS[result.data?.error]) {
      showToast(EVENT_CAPTURE_ERRORS[result.data.error]);
    } else if (result.status === 429 && result.data?.error === 'TRY_COOLDOWN') {
      // 別の端末で投げた・時計がずれている等。サーバーの時刻に合わせて待ちを出す
      const p = sealProgress.get(detail.id) ?? { progress: 0, required: 0 };
      sealProgress.set(detail.id, { ...p, nextTryAt: result.data.retry_at });
      _renderTryWait(detail.id);
      showToast(`まだ妖の気が乱れている。次の札まで あと ${_fmtWait((result.data.wait_s ?? 0) * 1000)}`);
    } else if (result.status === 403) {
      showToast('位置が離れすぎています');
    } else if (result.status === 402) {
      const cur = result.data?.current ?? 0;
      const req = result.data?.required ?? 0;
      showToast(`術力不足（${cur}/${req}）— 歩くか時間を置いて回復`);
      _jutsu.current = cur;
      _renderJutsuHUD();
    } else {
      showToast('封印失敗: ' + (result.data?.error ?? 'エラー'));
    }
    return;
  }

  const isRally   = !!detail.rally_key;
  const resData   = result.data ?? {};
  // 妖怪屋の依頼が進んだら、封印の結果を見せたあとで知らせる（登場の場面を出すときは、閉じたあと）
  let notifyQuests = () => {
    if (resData.quests_advanced?.length && typeof onQuestsAdvanced === 'function') onQuestsAdvanced(resData.quests_advanced);
    if (resData.daily_done?.length && typeof onDailyDone === 'function') onDailyDone(resData.daily_done);
  };
  const _questTimer = setTimeout(() => notifyQuests(), 2400);
  const deferQuests = () => { clearTimeout(_questTimer); const n = notifyQuests; notifyQuests = () => {}; return n; };

  if (spawn) {
    _removeComputedSpawn(spawn.spawn_id);
    if (resData.already_in_zukan) {
      closeUnseal();
      const gNote = typeof gogyoBonusNote === 'function' ? gogyoBonusNote(resData) : '';
      showToast(`${gNote}「${detail.name}」と再び相見え、修練を積んだ（経験 +${resData.exp_gained ?? 0}）`);
      return;
    }
  }
  const isSealed  = resData.sealed === true;
  const inProgress = resData.sealed === false;

  if (inProgress) {
    // 封印途中 — 進捗を更新してマーカーゲージを再描画
    sealProgress.set(detail.id, { progress: resData.progress, required: resData.required, nextTryAt: resData.next_try_at });
    capturedIds.set(detail.id, 'in_progress');
    refreshMarker(detail.id);
    closeUnseal();
    state.pendingUnseal = null;
    const bonusNote      = resData.kekkai_bonus      ? '【結界】 '      : '';
    const nigitamaNote   = resData.nigitama_bonus    ? '【和魂印】 '    : '';
    const chukichiNote   = resData.chukichi_bonus    ? '【中吉】 '      : '';
    const debuffNote     = resData.aragami_debuff    ? '【荒魂】 '      : '';
    const yamabushiNote  = resData.yamabushi_bonus   ? `【踏破-${resData.yamabushi_bonus}】 ` : '';
    const waitNote = resData.next_try_at
      ? ` — 次の札は ${new Date(resData.next_try_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })} から` : '';
    showToast(`${debuffNote}${bonusNote}${nigitamaNote}${chukichiNote}${yamabushiNote}封印進行中 ${resData.progress}/${resData.required}（${resData.rank_name ?? ''}）${waitNote}`, 3500);
    return;
  }

  if (isRally) {
    rallyState.capturedIds.add(detail.id);
    refreshRallyMarker(detail.id);
    updateRallyStats();
  } else {
    capturedIds.set(detail.id, isSupernatural ? 'bond' : 'seal');
    capturedAtMap.set(detail.id, new Date().toISOString());
    sealProgress.delete(detail.id);
    refreshMarker(detail.id);
    updateStats();
  }

  closeUnseal();
  state.pendingUnseal = null;

  // 成った妖怪が現れて一言しゃべる。閉じてから、ラリーの完集・依頼の進み・憑依を知らせる
  const rankLabel = resData.rank_name ? `【${resData.rank_name}】` : '';
  if (typeof showCaptureReveal === 'function') {
    const afterReveal = deferQuests();
    await showCaptureReveal(detail, isSupernatural, { label: rankLabel });
    afterReveal();
  }

  // 魂の気の相性で経験が増えたら知らせる
  if (resData.gogyo_bonus && typeof gogyoBonusNote === 'function') {
    showToast(`${gogyoBonusNote(resData)} 経験 +${resData.exp_gained ?? 0}`, 2500);
  }

  if (isRally && typeof eventsOnRallyCapture === 'function') eventsOnRallyCapture();
  if (isRally && !rallyState.finalePending && rallyState.capturedIds.size === rallyState.yokai.length) {
    showToast('スタンプコンプリート！受付に図鑑を提示してください');
    setTimeout(() => openRallyCollection(), 1200);
  } else {
    if (typeof showCaptureReveal !== 'function') {
      showToast(isSupernatural
        ? `${rankLabel}「${detail.name}」と共存の契りを結んだ`
        : `${rankLabel}「${detail.name}」を図鑑に封じた`);
    }

    if (resData.curse_applied) {
      const until = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      _curseExpiresAt = until;
      localStorage.setItem('curse_expires_at', until);
      _updateCurseHUD();
      setTimeout(() => showToast('🔮 憑依された…！\nスキル使用時に術力が全消費される（24時間）\n祈祷・結界エリアで解呪できる', 4000), 1500);
    }
  }
}

async function confirmChinkon() {
  if (!state.pendingUnseal || !state.playerPos) return;
  const detail = state.pendingUnseal;
  const btn = document.getElementById('btn-chinkon');
  btn.disabled = true;
  btn.textContent = '鎮魂中…';

  const res = await apiPost('/skill/chinkon', {
    deviceId: DEVICE_ID,
    youkaiId: detail.id,
    userLat:  state.playerPos.lat,
    userLon:  state.playerPos.lon,
  });

  if (!res.ok) {
    btn.disabled = false;
    btn.textContent = '鎮 魂 術 を 施 す';
    const errMap = {
      'Miko only':       '神子のみ使用できる',
      'Too far':         '位置が離れすぎている',
      'Not aragami':     'この妖怪は荒魂化していない',
      'Rank too low':    `ランクが足りない（${res.data?.youryoku_name ?? ''}以上が必要）`,
      'Insufficient jutsuriyoku': '術力が不足している',
    };
    showToast(`鎮魂術失敗: ${errMap[res.data?.error] ?? res.data?.error ?? 'エラー'}`);
    return;
  }

  const d = res.data;
  aragamiSet.delete(detail.id);
  refreshMarker(detail.id);
  closeUnseal();
  showSkillResult(
    '鎮 魂 術 — 和 魂 化',
    `${d.youkaiName}の荒魂を鎮めた。\n\n和魂印が宿り、次の封印がより容易になる。\n\n（EXP +${d.exp_gained}、術力 -15）`,
  );
}

function closeUnseal() {
  document.getElementById('unseal-modal').classList.remove('show');
  state.pendingUnseal = null;
  _renderTryWait(null);
  state.pendingQrCode = null;
  state.pendingSpawn = null;
}

// --- 計算配置（computed spawns） ------------------------------
// 出現の計算はサーバーだけが行う。ここでは GET /spawns の結果を表示するだけ。
// 計算配置は雑妖（座標を持たない小物の妖・10種）だけ。1回で封印でき、図鑑に在る雑妖でも経験値が入る。
// 地図では最後まで翡翠の人魂のまま見せ、何が出るかは封印画面を開くまで分からない。
// 固定配置は従来どおり GET /youkai で描画し、/spawns の source:'fixed' は使わない。

const SPAWN_REFETCH_MOVE_M = 50;
const SPAWN_REFETCH_MS     = 60_000;
const SPAWN_REJECT_MESSAGES = {
  INVALID_SPAWN:    'その気配は、既に霧と消えたり',
  EXPIRED:          '刻は過ぎ、妖は闇へと還りぬ',
  TOO_FAR:          '未だ遠し。今少し歩み寄られよ',
  LOW_ACCURACY:     '己が居所、定まらず。空の開けし処にて暫し待たれよ',
  SPEED_ANOMALY:    '足取り常ならず。暫し刻を置かれよ',
  ALREADY_CAPTURED: 'この妖とは、既に縁を結びたり',
};

let computedSpawns = new Map(); // spawn_id -> { marker, data }
const _spawnFetch = { at: 0, lat: null, lon: null, busy: false };

// 足元にいきなり出さない: まだ地図に出していない人魂が、この距離（m）以内にあるときは出さずに待つ。
// 封じられる距離（20m）に GPS の揺れの分（10m）を足している（出た直後に揺れで届いてしまわないように）。
// 一度地図に出した人魂は覚えておき（再読み込みしても）、その後は近くても出す。
const SPAWN_APPEAR_MIN_M = CAPTURE_RADIUS_M + 10;
const SPAWN_SEEN_KEY = 'youkai_seen_spawns';
const _withheldSpawns = new Map(); // spawn_id -> data（近すぎて出すのを待っている人魂）
const _seenSpawns = (() => {
  try {
    const now = Date.now();
    const o = JSON.parse(localStorage.getItem(SPAWN_SEEN_KEY) || '{}');
    return new Map(Object.entries(o).filter(([, exp]) => exp > now));
  } catch { return new Map(); }
})(); // spawn_id -> 期限（ms）

function _markSpawnSeen(spawn) {
  _seenSpawns.set(spawn.spawn_id, Date.parse(spawn.expires_at) || Date.now() + 3600_000);
  try {
    const now = Date.now();
    for (const [id, exp] of _seenSpawns) if (exp <= now) _seenSpawns.delete(id);
    localStorage.setItem(SPAWN_SEEN_KEY, JSON.stringify(Object.fromEntries(_seenSpawns)));
  } catch { /* 保存できなくても動く */ }
}

/** 人魂を地図に出す。まだ見せていない人魂が足元に近すぎるときは、離れるまで待たせる */
function _showOrWithholdSpawn(spawn, here = null) {
  const pos = here ?? state.playerPos
    ?? (_spawnFetch.lat != null ? { lat: _spawnFetch.lat, lon: _spawnFetch.lon } : null);
  if (!_seenSpawns.has(spawn.spawn_id) && pos
      && distanceMeters(pos.lat, pos.lon, spawn.lat, spawn.lng) <= SPAWN_APPEAR_MIN_M) {
    _withheldSpawns.set(spawn.spawn_id, spawn);
    return;
  }
  _withheldSpawns.delete(spawn.spawn_id);
  _markSpawnSeen(spawn);
  _addComputedSpawnMarker(spawn);
}

/** 待たせている人魂のうち、十分に離れたものを地図に出す */
function _releaseWithheldSpawns(lat, lon) {
  const now = Date.now();
  for (const [id, data] of [..._withheldSpawns]) {
    if (Date.parse(data.expires_at) <= now) { _withheldSpawns.delete(id); continue; }
    if (distanceMeters(lat, lon, data.lat, data.lng) > SPAWN_APPEAR_MIN_M) _showOrWithholdSpawn(data, { lat, lon });
  }
}

function _maybeFetchSpawns(lat, lon) {
  if (_spawnFetch.busy) return;
  const moved = _spawnFetch.lat == null
    ? Infinity : distanceMeters(_spawnFetch.lat, _spawnFetch.lon, lat, lon);
  if (moved < SPAWN_REFETCH_MOVE_M && Date.now() - _spawnFetch.at < SPAWN_REFETCH_MS) return;
  fetchSpawns(lat, lon);
}

async function fetchSpawns(lat, lon) {
  _spawnFetch.busy = true;
  try {
    const q = `lat=${lat.toFixed(6)}&lng=${lon.toFixed(6)}&deviceId=${encodeURIComponent(DEVICE_ID)}`;
    const { spawns } = await apiGet(`/spawns?${q}`);
    Object.assign(_spawnFetch, { at: Date.now(), lat, lon });
    const keep = new Set();
    for (const s of spawns) {
      if (s.source !== 'computed' || s.captured) continue;
      if (Date.parse(s.expires_at) <= Date.now()) continue;
      keep.add(s.spawn_id);
      const cur = computedSpawns.get(s.spawn_id);
      if (!cur) _showOrWithholdSpawn(s);
      else if (cur.data.lat !== s.lat || cur.data.lng !== s.lng) {
        // 道の形が後から取れたなどで置き場所が変わったときは、印を動かす
        cur.data = s;
        cur.marker.setLatLng([s.lat, s.lng]);
      }
    }
    // 範囲外になった出現・捕獲済みになった出現は下げる
    for (const id of [...computedSpawns.keys()]) if (!keep.has(id)) _removeComputedSpawn(id);
    for (const id of [..._withheldSpawns.keys()]) if (!keep.has(id)) _withheldSpawns.delete(id);
    if (state.playerPos) _checkComputedSpawnsInRange(state.playerPos.lat, state.playerPos.lon);
  } catch (e) {
    // 取得失敗は次の機会に再取得（60秒後 or 50m 移動後）
    Object.assign(_spawnFetch, { at: Date.now(), lat, lon });
    console.warn('[spawns] fetch failed', e);
  } finally {
    _spawnFetch.busy = false;
  }
}

function _addComputedSpawnMarker(spawn) {
  if (!map) return;
  const gStyle = typeof gogyoMarkerStyle === 'function' ? gogyoMarkerStyle(spawn.yokai_id) : '';
  const icon = L.divIcon({
    className: 'youkai-icon-wrapper',
    html: `<div class="hitodama-marker computed-spawn${gStyle ? ' gogyo-ring' : ''}" data-spawn="${_attr(spawn.spawn_id)}" style="${gStyle}">` +
      `<img src="assets/images/hitodama.webp" alt=""></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
  const marker = L.marker([spawn.lat, spawn.lng], { icon, zIndexOffset: -100 }).addTo(map);
  // 置き場所が後から動くことがあるので、押したときの最新の値で判定する
  marker.on('click', () => handleSpawnTap(computedSpawns.get(spawn.spawn_id)?.data ?? spawn));
  computedSpawns.set(spawn.spawn_id, { marker, data: spawn });
}

/** 魂の気やロールが変わったとき、地図の妖の縁取りを描き直す */
function refreshMarkersForGogyo() {
  Object.keys(youkaiMarkers).forEach((id) => { if (!capturedIds.has(id)) refreshMarker(id); });
  for (const [id, { data }] of [...computedSpawns]) { _removeComputedSpawn(id); _addComputedSpawnMarker(data); }
}

function _removeComputedSpawn(spawnId) {
  const item = computedSpawns.get(spawnId);
  if (!item) return;
  map.removeLayer(item.marker);
  computedSpawns.delete(spawnId);
}

function _pruneExpiredSpawns() {
  const now = Date.now();
  for (const [id, { data }] of [...computedSpawns]) {
    if (Date.parse(data.expires_at) <= now) _removeComputedSpawn(id);
  }
}

function _checkComputedSpawnsInRange(lat, lon) {
  _releaseWithheldSpawns(lat, lon);
  for (const { marker, data } of computedSpawns.values()) {
    const el = marker.getElement()?.querySelector('.hitodama-marker');
    if (!el) continue;
    const inRange = distanceMeters(lat, lon, data.lat, data.lng) <= CAPTURE_RADIUS_M;
    el.classList.toggle('in-range', inRange);
    // 計算配置は経験値稼ぎの雑魚妖怪。図鑑に在るものも含め、近づけば封印画面を開く
    if (inRange && !isAnyModalOpen()) triggerUnseal(data.yokai_id, data);
  }
}

async function handleSpawnTap(spawn) {
  if (!state.playerPos) {
    showToast('まず現在地を取得してください');
    return;
  }
  const d = distanceMeters(state.playerPos.lat, state.playerPos.lon, spawn.lat, spawn.lng);
  if (d <= CAPTURE_RADIUS_M) await triggerUnseal(spawn.yokai_id, spawn);
  else showToast(`${SPAWN_REJECT_MESSAGES.TOO_FAR}（残り ${Math.round(d)}m）`);
}

setInterval(() => {
  _pruneExpiredSpawns();
  if (state.playerPos) _maybeFetchSpawns(state.playerPos.lat, state.playerPos.lon);
}, 15_000);

// --- Detail modal -------------------------------------------
async function showDetail(youkaiId) {
  let detail;
  try {
    detail = await apiGet(`/youkai/${encodeURIComponent(youkaiId)}`);
  } catch {
    showToast('詳細データ取得失敗');
    return;
  }

  state.currentDetail = detail;

  document.getElementById('detail-name').textContent = detail.name;
  document.getElementById('detail-desc').textContent =
    detail.notes || detail.appearance || '(伝承不明)';
  const metaEl = document.getElementById('detail-meta');
  if (Number.isFinite(detail.lat) && Number.isFinite(detail.lon)) {
    metaEl.textContent = `北緯 ${detail.lat.toFixed(5)}  東経 ${detail.lon.toFixed(5)}`;
    metaEl.style.cursor = 'pointer';
    metaEl.onclick = () => { closeDetail(); map.flyTo([detail.lat, detail.lon], 17); };
  } else {
    // 雑妖は決まった棲み処を持たない
    metaEl.textContent = detail.zatsuyo ? '雑妖 ── 翡翠の人魂に紛れて、どこにでも湧く' : '';
    metaEl.style.cursor = '';
    metaEl.onclick = null;
  }

  // 外部イラストレーターの作品はクレジットを出す（契約上の表記義務）。
  // 生成AIの絵は、そうと分かる印を必ず出す（絵にも「AI生成」を焼き込んである）
  const creditEl = document.getElementById('detail-credit');
  creditEl.replaceChildren();
  if (detail.art_source === 'ai') {
    const chip = document.createElement('span');
    chip.className = 'ai-chip';
    chip.textContent = 'AI生成';
    creditEl.append(chip, '画：生成AI（妖怪屋）');
  } else if (detail.illustrator) {
    creditEl.textContent = `絵：${detail.illustrator}`;
  }
  creditEl.style.display = creditEl.textContent ? '' : 'none';

  const img = document.getElementById('detail-img');
  if (detail.camera_url) {
    img.src = detail.camera_url;
    img.style.display = 'block';
    img.onerror = () => { img.style.display = 'none'; };
  } else {
    img.style.display = 'none';
  }

  document.getElementById('detail-modal').classList.add('show');

  // 妖怪別勢力メーター（非同期・失敗しても表示に影響しない）
  loadYokaiStats(youkaiId);
}

function closeDetail() {
  document.getElementById('detail-modal').classList.remove('show');
}

async function loadYokaiStats(youkaiId) {
  const wrap = document.getElementById('yokai-meter-wrap');
  wrap.style.display = 'none';
  try {
    const s = await apiGet(`/youkai/${encodeURIComponent(youkaiId)}/stats`);
    const total = (s.seal_count || 0) + (s.bond_count || 0);
    if (total === 0) {
      document.getElementById('yokai-meter-counts').textContent = 'まだ記録なし';
      document.getElementById('yokai-meter-fill').style.width = '50%';
    } else {
      const sealPct = Math.round((s.seal_count / total) * 100);
      document.getElementById('yokai-meter-fill').style.width = sealPct + '%';
      document.getElementById('yokai-meter-counts').textContent =
        `封印 ${s.seal_count}件  /  共存 ${s.bond_count}件`;
    }
    wrap.style.display = 'block';
  } catch {
    // サーバーエラー時は非表示のまま
  }
}

// --- Yokai Camera -------------------------------------------
let _cameraStream = null;

// Overlay drag / pinch state
const _ov = {
  stage: null,
  x: 0, y: 0,       // center position within stage (px)
  w: 0,              // display width (px)
  corsImg: null,     // crossOrigin='anonymous' copy for canvas drawing
  drag: false,
  dragOx: 0, dragOy: 0,
  pinch: false,
  pinchDist0: 1,
  pinchW0: 0,
  pinchMx: 0, pinchMy: 0,
  pinchX0: 0, pinchY0: 0,
};

function _ovApply() {
  const el = document.getElementById('camera-youkai-overlay');
  el.style.left = `${_ov.x}px`;
  el.style.top  = `${_ov.y}px`;
  el.style.width = `${_ov.w}px`;
}

function _ovInit() {
  _ov.stage = document.getElementById('camera-stage');
  const sw = _ov.stage.offsetWidth;
  const sh = _ov.stage.offsetHeight;
  _ov.w = sw * 0.40;
  _ov.x = sw * 0.72;
  _ov.y = sh * 0.68;
  _ovApply();

  const el = document.getElementById('camera-youkai-overlay');
  el.addEventListener('touchstart',  _ovTouchStart,  { passive: false });
  el.addEventListener('touchmove',   _ovTouchMove,   { passive: false });
  el.addEventListener('touchend',    _ovTouchEnd);
  el.addEventListener('touchcancel', _ovTouchEnd);
  el.addEventListener('mousedown',   _ovMouseDown);
}

function _ovCleanup() {
  const el = document.getElementById('camera-youkai-overlay');
  el.removeEventListener('touchstart',  _ovTouchStart);
  el.removeEventListener('touchmove',   _ovTouchMove);
  el.removeEventListener('touchend',    _ovTouchEnd);
  el.removeEventListener('touchcancel', _ovTouchEnd);
  el.removeEventListener('mousedown',   _ovMouseDown);
  _ov.drag = false;
  _ov.pinch = false;
  _ov.stage = null;
  _ov.corsImg = null;
}

function _ovTouchStart(e) {
  e.preventDefault();
  const r = _ov.stage.getBoundingClientRect();
  if (e.touches.length === 1) {
    _ov.pinch = false;
    _ov.drag  = true;
    _ov.dragOx = _ov.x - (e.touches[0].clientX - r.left);
    _ov.dragOy = _ov.y - (e.touches[0].clientY - r.top);
  } else if (e.touches.length >= 2) {
    _ov.drag  = false;
    _ov.pinch = true;
    const t0 = e.touches[0], t1 = e.touches[1];
    _ov.pinchDist0 = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
    _ov.pinchW0    = _ov.w;
    _ov.pinchMx    = (t0.clientX + t1.clientX) / 2 - r.left;
    _ov.pinchMy    = (t0.clientY + t1.clientY) / 2 - r.top;
    _ov.pinchX0    = _ov.x;
    _ov.pinchY0    = _ov.y;
  }
}

function _ovTouchMove(e) {
  e.preventDefault();
  const r = _ov.stage.getBoundingClientRect();
  if (_ov.drag && e.touches.length === 1) {
    _ov.x = e.touches[0].clientX - r.left + _ov.dragOx;
    _ov.y = e.touches[0].clientY - r.top  + _ov.dragOy;
    _ovApply();
  } else if (_ov.pinch && e.touches.length >= 2) {
    const t0 = e.touches[0], t1 = e.touches[1];
    const dist  = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    const ratio = dist / _ov.pinchDist0;
    _ov.w = Math.max(60, Math.min(_ov.pinchW0 * ratio, _ov.stage.offsetWidth * 0.95));
    const mx = (t0.clientX + t1.clientX) / 2 - r.left;
    const my = (t0.clientY + t1.clientY) / 2 - r.top;
    _ov.x = _ov.pinchX0 + (mx - _ov.pinchMx);
    _ov.y = _ov.pinchY0 + (my - _ov.pinchMy);
    _ovApply();
  }
}

function _ovTouchEnd(e) {
  if (e.touches.length === 0) {
    _ov.drag = false;
    _ov.pinch = false;
  } else if (e.touches.length === 1 && _ov.pinch) {
    // ピンチ → ドラッグへ切り替え
    _ov.pinch = false;
    _ov.drag  = true;
    const r = _ov.stage.getBoundingClientRect();
    _ov.dragOx = _ov.x - (e.touches[0].clientX - r.left);
    _ov.dragOy = _ov.y - (e.touches[0].clientY - r.top);
  }
}

function _ovMouseDown(e) {
  e.preventDefault();
  _ov.drag = true;
  const r = _ov.stage.getBoundingClientRect();
  _ov.dragOx = _ov.x - (e.clientX - r.left);
  _ov.dragOy = _ov.y - (e.clientY - r.top);
  const onMove = (ev) => {
    const r2 = _ov.stage.getBoundingClientRect();
    _ov.x = ev.clientX - r2.left + _ov.dragOx;
    _ov.y = ev.clientY - r2.top  + _ov.dragOy;
    _ovApply();
  };
  const onUp = () => {
    _ov.drag = false;
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup',   onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup',   onUp);
}

async function openCamera() {
  const detail = state.currentDetail;
  if (!detail) return;

  document.getElementById('camera-result').classList.remove('show');
  document.getElementById('camera-video').style.display = 'block';
  document.getElementById('btn-shutter').disabled = false;
  document.getElementById('camera-modal').classList.add('show');

  const overlay = document.getElementById('camera-youkai-overlay');
  if (detail.camera_url) {
    overlay.src = detail.camera_url;
    overlay.style.display = 'none'; // JS で位置確定後に表示
    requestAnimationFrame(() => {
      overlay.style.display = 'block';
      _ovInit();
    });
    // canvas 描画用: crossOrigin='anonymous' で別途ロード (tainted canvas 回避)
    const ci = new Image();
    ci.crossOrigin = 'anonymous';
    ci.src = detail.camera_url;
    _ov.corsImg = ci;
  } else {
    overlay.style.display = 'none';
    _ov.corsImg = null;
  }

  try {
    _cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    const vid = document.getElementById('camera-video');
    vid.srcObject = _cameraStream;
    vid.play().catch(() => {});
  } catch {
    showToast('カメラの起動に失敗しました');
    closeCamera();
  }
}

async function capturePhoto() {
  const video   = document.getElementById('camera-video');
  const canvas  = document.getElementById('camera-canvas');
  const overlay = document.getElementById('camera-youkai-overlay');

  // ビデオフレームがまだ来ていない場合は待機を促す
  if (video.readyState < 2) {
    showToast('カメラ準備中… もう一度押してください');
    return;
  }

  const w = video.videoWidth  || 640;
  const h = video.videoHeight || 480;
  canvas.width  = w;
  canvas.height = h;

  const ctx = canvas.getContext('2d');

  try {
    // ミラー反転 (インカメ自然表示)
    ctx.save();
    ctx.scale(-1, 1);
    ctx.drawImage(video, -w, 0, w, h);
    ctx.restore();
  } catch (e) {
    showToast('撮影に失敗しました: ' + e.message);
    return;
  }

  // 妖怪オーバーレイ: crossOrigin 済み画像を使って tainted canvas を回避
  if (_ov.corsImg && _ov.stage) {
    await new Promise((resolve) => {
      const img = _ov.corsImg;
      const draw = () => {
        const sw = _ov.stage.offsetWidth;
        const sh = _ov.stage.offsetHeight;
        const scX = w / sw;
        const scY = h / sh;
        const cw  = _ov.w * scX;
        const ch  = (img.naturalHeight / img.naturalWidth) * cw;
        ctx.globalAlpha = 0.90;
        ctx.drawImage(img, _ov.x * scX - cw / 2, _ov.y * scY - ch / 2, cw, ch);
        ctx.globalAlpha = 1.0;
        resolve();
      };
      if (img.complete && img.naturalWidth > 0) {
        draw();
      } else {
        img.onload  = draw;
        img.onerror = () => resolve(); // 画像なしで続行
      }
    });
  }

  // ウォーターマーク
  const fs = Math.max(12, Math.round(h * 0.028));
  ctx.font      = `bold ${fs}px 'Shippori Mincho B1', serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.textAlign = 'left';
  ctx.fillText('妖怪コレクション', w * 0.025, h - fs * 0.6);

  document.getElementById('result-img').src = canvas.toDataURL('image/jpeg', 0.92);
  document.getElementById('camera-video').style.display = 'none';
  document.getElementById('camera-result').classList.add('show');
}

function retakePhoto() {
  document.getElementById('camera-result').classList.remove('show');
  document.getElementById('camera-video').style.display = 'block';
}

function savePhoto() {
  const canvas   = document.getElementById('camera-canvas');
  const name     = state.currentDetail?.name ?? 'yokai';
  const filename = `yokai_${name}_${Date.now()}.jpg`;

  canvas.toBlob((blob) => {
    if (navigator.share) {
      const file = new File([blob], filename, { type: 'image/jpeg' });
      navigator.share({ files: [file], title: `妖怪コレクション — ${name}` }).catch(() => {
        _openImageTab(blob);
      });
    } else {
      _openImageTab(blob);
    }
  }, 'image/jpeg', 0.92);
}

function _openImageTab(blob) {
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  // ポップアップブロック時はフォールバック
  if (!win) {
    const a = document.createElement('a');
    a.href     = url;
    a.download = `yokai_${Date.now()}.jpg`;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function closeCamera() {
  _ovCleanup();
  if (_cameraStream) {
    _cameraStream.getTracks().forEach((t) => t.stop());
    _cameraStream = null;
  }
  const video = document.getElementById('camera-video');
  video.srcObject = null;
  document.getElementById('camera-result').classList.remove('show');
  document.getElementById('camera-modal').classList.remove('show');
}

// --- Collection modal ---------------------------------------
// 図鑑（openCollection）は zukan.js にある。地域のタブ・絞り込み・並べ替え・スキルの対象選びもそちら。
function openCollection() { /* zukan.js で置き換える */ }

function closeCollection() {
  document.getElementById('collection-modal').classList.remove('show');
}

async function closeCollectionAndDetail(id) {
  closeCollection();
  await showDetail(id);
}

// --- Misc ---------------------------------------------------
function updateStats() {
  document.getElementById('stat-captured').textContent = capturedIds.size;
}

function setStatus(msg) {
  const el = document.getElementById('status-bar');
  if (el.textContent !== msg) el.textContent = msg;
}

let _toastTimer = null;
function showToast(msg, durationMs = 2200) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove('show'), durationMs);
}

function toggleDebug() {
  state.debugMode = !state.debugMode;
  document.body.classList.toggle('debug-on', state.debugMode);
  const btn = document.getElementById('btn-debug');
  const label = document.getElementById('debug-state');
  if (state.debugMode) {
    btn.classList.add('active');
    label.textContent = 'ON';
    showToast('デバッグ ON: 地図をタップで現在地に／術力の霊玉をタップで術力回復');
  } else {
    btn.classList.remove('active');
    label.textContent = 'OFF';
    showToast('デバッグ OFF: GPSに切替');
    startGeolocation();
  }
}

async function clearCollection() {
  if (!confirm('図鑑データをすべてクリアしますか？\n（この操作はサーバーのデータも削除します）')) return;
  try {
    const res = await fetch(`${API_BASE_URL}/collection?deviceId=${encodeURIComponent(DEVICE_ID)}`, {
      headers: await _authHeaders(),
      method: 'DELETE',
    });
    if (!res.ok) throw new Error(await res.text());
    const { deleted } = await res.json();
    capturedIds = new Map();
    rallyState.capturedIds = new Set();
    // マーカーを未捕獲状態に更新
    Object.values(youkaiMarkers).forEach(({ marker, data }) => {
      const el = marker.getElement();
      if (el) el.classList.remove('captured');
    });
    Object.values(rallyMarkers).forEach(({ marker }) => {
      const el = marker.getElement();
      if (el) el.classList.remove('captured');
    });
    document.getElementById('stat-captured').textContent = '0';
    showToast(`図鑑クリア完了 (${deleted}件削除)`);
  } catch (e) {
    showToast('クリアに失敗しました: ' + e.message, true);
  }
}

async function clearTakusen() {
  if (!confirm('託宣の発動状態をクリアしますか？')) return;
  try {
    const res = await fetch(`${API_BASE_URL}/debug/takusen?deviceId=${encodeURIComponent(DEVICE_ID)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error(await res.text());
    _clearTakusenGlow();
    showToast('託宣クリア完了');
  } catch (e) {
    showToast('クリアに失敗しました: ' + e.message);
  }
}

async function clearKekkai() {
  if (!confirm('結界石・結界データをすべてクリアしますか？\n（この操作はサーバーのデータも削除します）')) return;
  try {
    const res = await fetch(`${API_BASE_URL}/debug/kekkai?deviceId=${encodeURIComponent(DEVICE_ID)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error(await res.text());
    const d = await res.json();
    _kekkaiStoneLayers.forEach((l) => map.removeLayer(l));
    _kekkaiStoneLayers = [];
    _kekkaiMyStones = [];
    _kekkaiBarrierLayers.forEach((l) => map.removeLayer(l));
    _kekkaiBarrierLayers = [];
    document.querySelector('.kekkai-hint')?.remove();
    showToast(`結界クリア完了（石${d.stones_deleted}個・結界${d.barriers_deleted}陣）`);
  } catch (e) {
    showToast('クリアに失敗しました: ' + e.message);
  }
}

function waitForLeaflet(callback, attempt = 0) {
  if (typeof L !== 'undefined' && L.map) { callback(); return; }
  if (attempt > 100) { setStatus('Leaflet読込失敗'); return; }
  setTimeout(() => waitForLeaflet(callback, attempt + 1), 100);
}

/**
 * 職業を記録（サーバーのプロフィール）と端末で揃える。記録のほうを正とする。
 * アカウント連携で別の端末の記録に切り替わったときも、職業がついてくる。
 *  - 記録に職業があり、端末と違う → 記録に合わせる
 *  - 記録に無く、端末にある → 端末の職業を記録に保存する
 *  - どちらにも無い → 職業診断
 */
async function _reconcileRoleWithRecord() {
  let serverJob = null, serverFaction = null;
  try {
    const p = await apiGet(`/player/profile?deviceId=${encodeURIComponent(DEVICE_ID)}`);
    serverJob = p.job && ROLE_INFO[p.job] ? p.job : null;
    serverFaction = p.faction || (serverJob ? ROLE_INFO[serverJob].faction : null);
    if (typeof gogyoOnProfile === 'function') gogyoOnProfile(p);
  } catch { /* 読めなければ端末の職業のまま */ }

  if (serverJob && serverJob !== currentRole) {
    const changed = !!currentRole;
    currentRole = serverJob;
    currentFaction = serverFaction;
    localStorage.setItem(ROLE_KEY, currentRole);
    localStorage.setItem(FACTION_KEY, currentFaction);
    updateFactionHUD();
    _initSkillUI();
    if (changed) showToast(`記録の職業「${ROLE_INFO[currentRole].kanji}」に合わせた`, 3000);
  } else if (!serverJob && currentRole) {
    _syncJobToBackend(currentRole, currentFaction);
  }

  if (!currentRole) showRoleQuiz();
  else {
    if (typeof storyOnRoleReady === 'function') storyOnRoleReady();
    // 魂の気がまだない人（五行を入れる前から遊んでいる人）には、落ち着いたら問いを勧める
    if (typeof gogyoPromptIfMissing === 'function') gogyoPromptIfMissing();
  }
}

function _syncJobToBackend(role, faction) {
  const JOB_MAP = {
    onmyoji: 'onmyoji', kitoshi: 'kitoshi', miko: 'miko',
    yojutsushi: 'yojutsushi', yamabushi: 'yamabushi', jujutsushi: 'jujutsushi',
  };
  const job = JOB_MAP[role];
  if (!job) return;
  apiPut('/player/job', { deviceId: DEVICE_ID, job, faction }).then((r) => {
    // 記録にはもう別の職業がある（選び直しは輪廻の数珠で記録を消してから）。記録の職業に戻す
    if (r?.status === 409 && r.data?.error === 'JOB_LOCKED' && ROLE_INFO[r.data.job]) {
      currentRole = r.data.job;
      currentFaction = ROLE_INFO[r.data.job].faction;
      localStorage.setItem(ROLE_KEY, currentRole);
      localStorage.setItem(FACTION_KEY, currentFaction);
      updateFactionHUD();
      _initSkillUI();
      showToast(`この記録は${ROLE_INFO[currentRole].kanji}の道を歩んでいる。選び直すには輪廻の数珠が要る`, 4000);
    }
  }).catch(() => {});
}

/** 道（ロール）を決める。魂問のあと、道を選ぶ画面から呼ばれる（gogyo.js） */
function confirmRole(role) {
  const faction = ROLE_INFO[role].faction;
  currentRole    = role;
  currentFaction = faction;
  localStorage.setItem(ROLE_KEY,    role);
  localStorage.setItem(FACTION_KEY, faction);
  _syncJobToBackend(role, faction);
  document.getElementById('role-quiz-modal').classList.remove('show');
  updateFactionHUD();
  _initSkillUI();
  if (typeof refreshMarkersForGogyo === 'function') refreshMarkersForGogyo();
  showToast(`${ROLE_INFO[role].kanji}の道を歩む`);
  // 初めてなら、妖怪屋の店主との出会いの場面へ
  if (typeof storyOnRoleReady === 'function') storyOnRoleReady();
}

// --- 全国勢力メーター ------------------------------------------
async function refreshGlobalStats() {
  try {
    const s = await apiGet('/stats/global');
    const total = s.total || 0;
    const meter = document.getElementById('faction-meter');
    if (total === 0) return;

    const exPct  = Math.round((s.exorcist / total) * 100);
    const suPct  = 100 - exPct;

    document.getElementById('fm-seg-ex').style.flex = exPct;
    document.getElementById('fm-seg-su').style.flex = suPct;
    document.getElementById('fm-pct-ex').textContent = exPct + '%';
    document.getElementById('fm-pct-su').textContent = suPct + '%';
    meter.classList.add('loaded');
    // 左下の枠付きゲージ（上の帯のメーターの代わりに出す）
    const gauge = document.getElementById('faction-gauge');
    if (gauge) {
      gauge.style.setProperty('--ex', exPct);
      document.getElementById('fg-pct-ex').textContent = exPct + '%';
      document.getElementById('fg-pct-su').textContent = suPct + '%';
      gauge.classList.add('loaded');
    }
  } catch {
    // 失敗時はメーターを非表示のまま
  }
}

// --- Debug role switcher ----------------------------------------
function handleBadgeClick() {
  if (state.debugMode) {
    toggleDebugRolePanel();
    return;
  }
  // 初回（職業未選択）は警告なしで診断へ
  if (!currentRole) {
    showRoleQuiz();
    return;
  }
  // 職業の選び直しは、輪廻の数珠を使って生まれ変わるときだけ（shop.js・docs/shop.md §2-6）
  openRebirthDialog();
}

function toggleDebugRolePanel() {
  const panel = document.getElementById('debug-role-panel');
  if (panel.classList.contains('show')) {
    panel.classList.remove('show');
    return;
  }
  let html = '<div class="drp-title">ロール切替 [DEV]</div>';
  Object.entries(ROLE_INFO).forEach(([key, info]) => {
    const isActive = currentRole === key;
    html += `<button class="drp-btn${isActive ? ' drp-active' : ''}"
      style="border-color:${info.color}${isActive ? ';background:' + info.color + '22' : ''}"
      onclick="setRoleDebug('${key}')">
      <img class="drp-emblem-img" src="${info.emblemImg}" alt="${info.emblem}">
      <span class="drp-name">${info.kanji}</span>
      <span class="drp-faction" style="color:${info.faction === 'exorcist' ? '#c8302a' : '#9b59f0'}">${info.factionName}</span>
    </button>`;
  });
  panel.innerHTML = html;
  panel.classList.add('show');
}

function setRoleDebug(role) {
  const info = ROLE_INFO[role];
  currentRole    = role;
  currentFaction = info.faction;
  localStorage.setItem(ROLE_KEY,    role);
  localStorage.setItem(FACTION_KEY, info.faction);
  _syncJobToBackend(role, info.faction);
  document.getElementById('debug-role-panel').classList.remove('show');
  updateFactionHUD();
  _initSkillUI();
  Object.keys(capturedIds).length > 0 &&
    Object.values(youkaiMarkers).forEach(({ data }) => {
      if (capturedIds.has(data.id)) refreshMarker(data.id);
    });
  if (typeof refreshMarkersForGogyo === 'function') refreshMarkersForGogyo();
  showToast(`[DEV] ${info.kanji}（${info.factionName}）に切替`);
}

// --- Faction management ----------------------------------------
function updateFactionHUD() {
  const badge = document.getElementById('faction-badge');
  if (!badge) return;
  const info = currentRole && ROLE_INFO[currentRole];
  if (info) {
    badge.textContent = info.kanji;
    badge.className   = 'faction-badge ' + (info.faction === 'supernatural' ? 'supernatural' : 'exorcist');
  } else if (currentFaction === 'supernatural') {
    badge.textContent = '招き手';
    badge.className   = 'faction-badge supernatural';
  } else {
    badge.textContent = '祓い手';
    badge.className   = 'faction-badge exorcist';
  }
}

function showFactionModal() {
  document.getElementById('faction-modal').classList.add('show');
}

function chooseFaction(f) {
  currentFaction = f;
  localStorage.setItem(FACTION_KEY, f);
  document.getElementById('faction-modal').classList.remove('show');
  updateFactionHUD();
  showToast(f === 'supernatural' ? '招き手として縫い目を開く道を歩む' : '祓い手として封印の道を歩む');
}

async function dismissIntro({ instant = false } = {}) {
  document.getElementById('intro').classList.add('hide');
  setTimeout(async () => {
    document.getElementById('intro').style.display = 'none';
    // メンテナンスで止めている間は、ここで止める（notices.js）
    if (typeof noticesInit === 'function' && await noticesInit()) return;
    await _loadDataWithRetry();
    waitForLeaflet(async () => {
      initMap();
      _initSkillUI();
      startGeolocation();
      await restoreRallyFromStorage();
      if (typeof eventsInit === 'function') await eventsInit();
      if (typeof noticesAfterStart === 'function') noticesAfterStart();
    });
    await _reconcileRoleWithRecord();
    refreshGlobalStats();
    setInterval(refreshGlobalStats, 5 * 60 * 1000);
  }, instant ? 0 : 600);
}

// すでに遊んでいる人（職業を選んだ人）は、トップの「妖怪をさがす」を飛ばして地図へ。
// story.js・events.js などを読み終えてから始めるので DOMContentLoaded を待つ
if (currentRole) {
  document.getElementById('intro').style.display = 'none';
  window.addEventListener('DOMContentLoaded', () => dismissIntro({ instant: true }));
}

// --- Stamp Rally ------------------------------------------------

function rallyMarkerHtml(youkai) {
  if (rallyState.capturedIds.has(youkai.id)) {
    if (youkai.thumb_url || youkai.camera_url) {
      return `<div class="rally-captured-marker" data-id="${youkai.id}">` +
        _markerImgHtml(youkai, 'rally-captured-marker-fallback', '') +
        `</div>`;
    }
    return `<div class="rally-captured-marker-fallback" data-id="${youkai.id}">${youkai.name.charAt(0)}</div>`;
  }
  return `<div class="rally-marker" data-id="${youkai.id}">★</div>`;
}

function addRallyMarker(youkai) {
  // 催しの結びの妖怪は座標を持たない。現在地が分かってから events.js がそばに置く
  if (youkai.lat == null) return;
  const isCaptured = rallyState.capturedIds.has(youkai.id);
  const icon = L.divIcon({
    className: 'youkai-icon-wrapper',
    html: rallyMarkerHtml(youkai),
    iconSize: isCaptured ? [44, 44] : [36, 36],
    iconAnchor: isCaptured ? [22, 22] : [18, 18],
  });
  const marker = L.marker([youkai.lat, youkai.lon], { icon }).addTo(map);
  marker.on('click', () => handleRallyMarkerTap(youkai));
  rallyMarkers[youkai.id] = { marker, data: youkai };
}

function refreshRallyMarker(youkaiId) {
  const item = rallyMarkers[youkaiId];
  if (!item) return;
  map.removeLayer(item.marker);
  delete rallyMarkers[youkaiId];
  addRallyMarker(item.data);
}

async function handleRallyMarkerTap(youkai) {
  if (rallyState.capturedIds.has(youkai.id)) {
    await showDetail(youkai.id);
    return;
  }
  if (!state.playerPos) { showToast('まず現在地を取得してください'); return; }
  const d = distanceMeters(state.playerPos.lat, state.playerPos.lon, youkai.lat, youkai.lon);
  if (d <= CAPTURE_RADIUS_M) {
    if (youkai.require_qr && (!state.debugMode || IS_QR_TEST)) {
      openQrScanner(youkai.id);
    } else {
      if (youkai.require_qr) state.pendingQrCode = youkai.id;
      await triggerUnseal(youkai.id);
    }
  } else {
    showToast(`封印まで残り ${Math.round(d)}m`);
  }
}

async function activateRallyMode(key, data) {
  rallyState.active = true;
  rallyState.key = key;
  rallyState.yokai = data.yokai;
  rallyState.finalePending = !!data.event?.finale_pending;
  rallyState.eventTitle = data.event?.title || null;

  try {
    const col = await apiGet(`/rally/collection?deviceId=${encodeURIComponent(DEVICE_ID)}&key=${encodeURIComponent(key)}`);
    rallyState.capturedIds = new Set(col.map((c) => c.youkaiId));
  } catch {
    rallyState.capturedIds = new Set();
  }

  localStorage.setItem('rallyKey', key);
  rallyState.yokai.forEach((y) => addRallyMarker(y));
  updateRallyStats();
}

async function restoreRallyFromStorage() {
  const key = localStorage.getItem('rallyKey');
  if (!key) return;
  try {
    const data = await apiGet(`/rally?key=${encodeURIComponent(key)}&deviceId=${encodeURIComponent(DEVICE_ID)}`);
    await activateRallyMode(key, data);
  } catch {
    localStorage.removeItem('rallyKey');
  }
}

function updateRallyStats() {
  const btn = document.getElementById('btn-rally');
  const label = document.getElementById('rally-btn-label');
  if (rallyState.active) {
    btn.classList.add('active');
    label.textContent = `スタンプ ${rallyState.capturedIds.size}/${rallyState.yokai.length}${rallyState.finalePending ? '+' : ''}`;
  } else {
    btn.classList.remove('active');
    label.textContent = 'スタンプ';
  }
}

function openRallyEntry() {
  if (rallyState.active) { openRallyCollection(); return; }
  document.getElementById('rally-key-input').value = '';
  document.getElementById('rally-entry-error').textContent = '';
  document.getElementById('rally-entry-modal').classList.add('show');
}

function closeRallyEntry() {
  document.getElementById('rally-entry-modal').classList.remove('show');
}

/** 催しの引換コードの形か（サーバーの normalizeCode と同じ：12文字、0/O/1/I/L を使わない） */
function _looksLikeEventCode(raw) {
  const s = raw.normalize('NFKC').toUpperCase().replace(/[\s\-_ー]/g, '');
  return /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{12}$/.test(s);
}

async function submitRallyKey() {
  const key = document.getElementById('rally-key-input').value.trim();
  if (!key) { document.getElementById('rally-entry-error').textContent = 'キーを入力してください'; return; }

  // 催しの引換コード（12文字。チケット・試遊の共用コードなど）なら、そのまま解放する
  if (typeof _evRedeem === 'function' && _looksLikeEventCode(key)) {
    closeRallyEntry();
    await _evRedeem(key, null);
    return;
  }

  // 催しのキーなら、催しの画面へ（解放・立ち寄り所・物語はそちらで扱う）
  const ev = typeof _eventByRally === 'function' ? _eventByRally(key) : null;
  if (ev) {
    closeRallyEntry();
    if (ev.owned) eventsStart(ev.id); else openEventModal(ev.id);
    return;
  }

  const btn = document.getElementById('btn-rally-join');
  btn.disabled = true;
  btn.textContent = '確認中…';
  document.getElementById('rally-entry-error').textContent = '';

  try {
    const data = await apiGet(`/rally?key=${encodeURIComponent(key)}&deviceId=${encodeURIComponent(DEVICE_ID)}`);
    await activateRallyMode(key, data);
    closeRallyEntry();
    showToast(`スタンプラリー開始！${data.yokai.length}体を集めよう`);
  } catch (e) {
    document.getElementById('rally-entry-error').textContent =
      e.message === '404' ? 'キーが無効です'
        : e.message === '402' ? '有料の催しです。案内から解放してください' : '通信エラーが発生しました';
  } finally {
    btn.disabled = false;
    btn.textContent = '参 加 す る';
  }
}

function openRallyCollection() {
  const total = rallyState.yokai.length;
  const done  = rallyState.capturedIds.size;
  const isComplete = total > 0 && done === total && !rallyState.finalePending;

  document.getElementById('rally-progress').textContent = `${done} / ${total}${rallyState.finalePending ? ' ＋ ？' : ''}`;
  document.getElementById('rally-complete-banner').style.display = isComplete ? 'block' : 'none';

  // どの会場へ飛ぶのか分かるよう、催しの場所と名前をボタンに出す
  const ev = typeof _eventByRally === 'function' ? _eventByRally(rallyState.key) : null;
  const venueTitle = ev?.title || rallyState.eventTitle;
  document.getElementById('rally-venue-place').textContent = ev?.place || '';
  document.getElementById('rally-venue-title').textContent = venueTitle ? `「${venueTitle}」の会場へ` : 'ラリーの会場へ移動';

  const content = document.getElementById('rally-collection-content');
  let html = '<div class="collection-grid">';
  rallyState.yokai.forEach((y) => {
    if (rallyState.capturedIds.has(y.id)) {
      html += `<div class="collection-card" onclick="closeRallyCollectionAndDetail('${y.id}')">
        <div class="ck-img"><img src="${y.camera_url}" alt="${y.name}" onerror="this.style.display='none'"></div>
        <div class="ck-name">${y.name}</div>
        <span class="ck-stamp-overlay">★</span>
      </div>`;
    } else {
      // まだ集めていないスタンプは、押すとその場所へ地図が飛ぶ
      html += `<div class="collection-card locked tappable" onclick="flyToRallyYokai('${_attr(y.id)}')">
        <div class="ck-glyph">？</div>
        <div class="ck-name">？？？</div>
        <div class="ck-dist">📍 場所を見る</div>
      </div>`;
    }
  });
  html += '</div>';
  content.innerHTML = html;

  document.getElementById('rally-collection-modal').classList.add('show');
  if (isComplete) _requestWakeLock();
}

/**
 * スタンプラリーの会場へ地図を飛ばす。限定妖怪・立ち寄り所が全部入る範囲に合わせ、
 * 催しなら会場の範囲を一時的に円で示す。area を渡すと、ラリーを始める前でもその会場へ飛ぶ
 */
let _areaCircle = null;
function flyToRallyArea(area = null) {
  if (!map) return;
  closeRallyCollection();
  const ev = !area && rallyState.active && typeof _eventByRally === 'function' ? _eventByRally(rallyState.key) : null;
  area = area || ev?.area || null;
  const pts = [];
  if (rallyState.active && (!area || ev)) {
    rallyState.yokai.forEach((y) => { if (Number.isFinite(y.lat) && Number.isFinite(y.lon)) pts.push([y.lat, y.lon]); });
    (ev?.spots || []).forEach((s) => pts.push([s.lat, s.lon]));
  }
  if (area) pts.push([area.lat, area.lon]);
  if (!pts.length) { showToast('会場の場所が分からなかった'); return; }
  if (pts.length === 1) map.flyTo(pts[0], 16, { duration: 1.2 });
  else map.flyToBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 17, duration: 1.2 });
  if (area) {
    if (_areaCircle) map.removeLayer(_areaCircle);
    _areaCircle = L.circle([area.lat, area.lon], {
      radius: Math.min(area.radiusM ?? 300, 600), color: '#c8302a', weight: 2, dashArray: '6 6', fillOpacity: 0.06,
    }).addTo(map);
    setTimeout(() => { if (_areaCircle) { map.removeLayer(_areaCircle); _areaCircle = null; } }, 8000);
  }
}

/** スタンプ（限定妖怪）1体の場所へ飛ぶ。座標を持たない結びの妖怪は会場へ */
function flyToRallyYokai(id) {
  const y = rallyState.yokai.find((x) => x.id === id);
  if (!y || !Number.isFinite(y.lat) || !Number.isFinite(y.lon)) { flyToRallyArea(); return; }
  closeRallyCollection();
  map.flyTo([y.lat, y.lon], 18, { duration: 1.2 });
  if (state.playerPos) {
    const d = Math.round(distanceMeters(state.playerPos.lat, state.playerPos.lon, y.lat, y.lon));
    showToast(d >= 1000 ? `ここまで約 ${(d / 1000).toFixed(1)}km` : `ここまで約 ${d}m`);
  }
}

function closeRallyCollection() {
  document.getElementById('rally-collection-modal').classList.remove('show');
  _releaseWakeLock();
}

async function closeRallyCollectionAndDetail(id) {
  closeRallyCollection();
  await showDetail(id);
}

function exitRallyMode() {
  Object.values(rallyMarkers).forEach(({ marker }) => map.removeLayer(marker));
  rallyMarkers = {};
  rallyState.active = false;
  rallyState.key = null;
  rallyState.yokai = [];
  rallyState.capturedIds.clear();
  rallyState.finalePending = false;
  localStorage.removeItem('rallyKey');
  if (typeof eventsOnRallyExit === 'function') eventsOnRallyExit();
  updateRallyStats();
  closeRallyCollection();
  showToast('スタンプラリーを終了しました');
}

async function _requestWakeLock() {
  if ('wakeLock' in navigator) {
    try { _wakeLock = await navigator.wakeLock.request('screen'); } catch {}
  }
}
function _releaseWakeLock() {
  _wakeLock?.release();
  _wakeLock = null;
}

// --- QR Scanner ------------------------------------------------
let _qrStream = null;
let _qrTargetId = null;
let _qrAnimFrame = null;

/** 読み取った文字列を渡す先（催しの引換コードなど、妖怪以外の QR を読むとき）。true を返したら閉じる */
let _qrOnData = null;

function openQrScanner(youkaiId, onData = null) {
  _qrTargetId = youkaiId;
  _qrOnData = onData;
  document.getElementById('qr-status').textContent = '';
  document.getElementById('qr-modal').classList.add('show');
  _startQrCamera();
}

// QR の読み取り部品（jsQR）は使うときだけ読み込む（起動時の読み込み・解析を軽くする）
const JSQR_SRC = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
let _jsqrLoading = null;
function _loadJsQR() {
  if (typeof jsQR === 'function') return Promise.resolve();
  if (!_jsqrLoading) {
    _jsqrLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = JSQR_SRC;
      s.onload = resolve;
      s.onerror = () => { _jsqrLoading = null; reject(new Error('jsQR load failed')); };
      document.head.appendChild(s);
    });
  }
  return _jsqrLoading;
}

const QR_SCAN_INTERVAL_MS = 120;  // 毎フレーム解析すると画面全体が重くなるので、1秒に8回ほどに抑える
const QR_SCAN_MAX_W = 640;        // 解析は縮小した画で行う（QR の読み取りには十分）
let _qrLastScan = 0;

async function _startQrCamera() {
  try {
    const jsqrReady = _loadJsQR();
    _qrStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    await jsqrReady;
    if (!_qrTargetId && !_qrOnData) { _qrStream.getTracks().forEach((t) => t.stop()); _qrStream = null; return; }
    const video = document.getElementById('qr-video');
    video.srcObject = _qrStream;
    await video.play();
    _qrAnimFrame = requestAnimationFrame(_scanQrFrame);
  } catch {
    showToast('カメラの起動に失敗しました');
    closeQrScanner();
  }
}

function _scanQrFrame() {
  if (!_qrTargetId && !_qrOnData) return;
  const video = document.getElementById('qr-video');
  const now = performance.now();
  if (now - _qrLastScan < QR_SCAN_INTERVAL_MS) { _qrAnimFrame = requestAnimationFrame(_scanQrFrame); return; }
  _qrLastScan = now;
  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    const canvas = document.getElementById('qr-canvas');
    const scale = Math.min(1, QR_SCAN_MAX_W / (video.videoWidth || QR_SCAN_MAX_W));
    const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'dontInvert' });
    if (code && _qrOnData) {
      const cb = _qrOnData;
      if (cb(code.data)) { closeQrScanner(); return; }
      document.getElementById('qr-status').textContent = 'このQRコードは対象外です';
    } else if (code) {
      if (code.data === _qrTargetId) {
        const targetId = _qrTargetId;
        state.pendingQrCode = code.data;
        closeQrScanner();
        triggerUnseal(targetId);
        return;
      } else {
        document.getElementById('qr-status').textContent = 'このQRコードは対象外です';
      }
    }
  }
  _qrAnimFrame = requestAnimationFrame(_scanQrFrame);
}

function closeQrScanner() {
  cancelAnimationFrame(_qrAnimFrame);
  _qrAnimFrame = null;
  if (_qrStream) {
    _qrStream.getTracks().forEach((t) => t.stop());
    _qrStream = null;
  }
  _qrTargetId = null;
  _qrOnData = null;
  document.getElementById('qr-modal').classList.remove('show');
}

updateFactionHUD();

// モーダル背景クリックで閉じる
document.querySelectorAll('.modal-overlay').forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m) {
      if (m.id === 'qr-modal') { closeQrScanner(); return; }
      m.classList.remove('show');
    }
  });
});

// ============================================================
// スキルシステム
// ============================================================

const DOKAISHU_RANGE_M = 50;

// ---- 術力 HUD ------------------------------------------------
let _jutsu = { current: 100, max: 100 };

async function refreshJutsuHUD() {
  try {
    const p = await apiGet(`/player/profile?deviceId=${encodeURIComponent(DEVICE_ID)}`);
    _jutsu.current = p.jutsuriyoku ?? 100;
    _jutsu.max     = p.jutsuriyoku_max ?? 100;
    _playerRank    = p.rank ?? 'C';
    refreshTitleHUD(p.title ?? '');
  } catch { /* サイレント失敗 */ }
  _renderJutsuHUD();
}

/** デバッグモード（管理者だけ）のとき、術力の霊玉を押すと術力を最大まで回復する */
let _jutsuRefilling = false;
async function onJutsuOrbClick() {
  if (!state.debugMode || _jutsuRefilling) return;
  const token = await _adminIdToken();
  if (!token) { showToast('[DEV] 管理者としてログインしていません'); return; }
  _jutsuRefilling = true;
  try {
    const res = await fetch(`${API_BASE_URL}/debug/jutsu-refill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ deviceId: DEVICE_ID }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(`[DEV] 術力を回復できなかった（${d.error ?? res.status}）`); return; }
    _jutsu.current = d.jutsuriyoku; _jutsu.max = d.jutsuriyoku_max;
    _renderJutsuHUD();
    showToast(`[DEV] 術力を全回復した（${d.jutsuriyoku}）`);
  } catch {
    showToast('[DEV] 術力を回復できなかった（通信エラー）');
  } finally {
    _jutsuRefilling = false;
  }
}

/** 名乗っている称号を地図の上に出す。title を省くと表示はそのまま */
function refreshTitleHUD(title) {
  const el = document.getElementById('title-hud');
  if (!el || title === undefined) return;
  el.textContent = title ? `「${title}」` : '';
  el.style.display = title ? '' : 'none';
}

function _renderJutsuHUD() {
  const hud  = document.getElementById('jutsu-hud');
  if (!currentRole) { hud.style.display = 'none'; const o = document.getElementById('jutsu-orb'); if (o) o.style.display = 'none'; return; }
  hud.style.display = '';
  const pct  = Math.min(100, Math.round(_jutsu.current / _jutsu.max * 100));
  document.getElementById('jutsu-bar-fill').style.width = pct + '%';
  document.getElementById('jutsu-val').textContent = `${_jutsu.current}/${_jutsu.max}`;
  // 左下の霊玉: 液体の高さが術力。減ると光り、少ないと脈打つ
  const orb = document.getElementById('jutsu-orb');
  if (orb) {
    orb.style.display = '';
    const prev = Number(orb.dataset.pct ?? pct);
    document.getElementById('jo-liquid').style.height = `${Math.max(pct, pct > 0 ? 4 : 0)}%`;
    document.getElementById('jo-val').textContent = `${_jutsu.current}`;
    orb.title = `術力 ${_jutsu.current} / ${_jutsu.max}`;
    orb.classList.toggle('low', pct <= 25);
    if (pct !== prev) {
      orb.classList.remove('drain', 'gain'); void orb.offsetWidth;
      orb.classList.add(pct < prev ? 'drain' : 'gain');
    }
    orb.dataset.pct = String(pct);
  }
}

// ---- 歩行距離トラッキング ------------------------------------
let _lastWalkPos   = null;
let _walkBuffer    = 0;  // 未送信の累積距離(m)

function _onWalkPosition(lat, lon) {
  if (_lastWalkPos) {
    const d = distanceMeters(_lastWalkPos.lat, _lastWalkPos.lon, lat, lon);
    if (d > 1 && d < 200) {  // ノイズ除去: 1m未満・200m超は無視
      _walkBuffer += d;
      // 50m貯まるごとに送信
      if (_walkBuffer >= 50) {
        const meters = Math.floor(_walkBuffer);
        _walkBuffer -= meters;
        apiPost('/player/walk', { deviceId: DEVICE_ID, meters }).then((r) => {
          if (r?.data?.daily_done?.length && typeof onDailyDone === 'function') onDailyDone(r.data.daily_done);
          // 術力が回復したかもしれないのでHUDを更新
          _jutsu.current = Math.min(_jutsu.max, _jutsu.current + Math.floor(meters / 50));
          _renderJutsuHUD();
        }).catch(() => {});
      }
    }
  }
  _lastWalkPos = { lat, lon };
}

const SKILL_DEFS = {
  onmyoji: [
    { id: 'shikigami', name: '式神術', desc: '術力を消費して式神を遠方へ飛ばし、妖怪を遠隔封印する。速度 1km=10分。地図上の妖怪マーカーをタップして発射。', locationBased: true },
    { id: 'kekkai',    name: '結界術', desc: '術力を消費して現在地に石を一つ置く。3つの石が三角形（面積1,000m²以上）を成すと結界が7日間張られる。ランクにより石の最大数・面積上限が変わる。', locationBased: true },
    { id: 'reveal',    name: '霊視',   desc: '式の眼で妖怪の真名・伝承・出没地を霊視する。封印・契約済みの妖怪からコレクション画面で発動。', locationBased: false },
  ],
  kitoshi: [
    { id: 'inori',   name: '祈祷',   desc: '術力10を消費して現在地に祈祷を行う（半径40m・48時間）。通過した払い手は試行回数-1、招き手は+1の効果が2時間宿る。', locationBased: true },
    { id: 'takusen', name: '託宣',   desc: '術力20を消費して神意を問う。半径10km内の未封印妖怪1体がランダムに選ばれ、その妖怪の試行回数-2の加護が24時間宿る。', locationBased: false },
    { id: 'reveal',  name: '祈視',   desc: '祈りの力で妖怪の真名・伝承・出没地を見通す。封印・契約済みの妖怪からコレクション画面で発動。', locationBased: false },
  ],
  miko: [
    { id: 'reveal',   name: '神降',   desc: '神の力を借りて妖怪の真名・伝承・出没地を顕現させる。封印・契約済みの妖怪からコレクション画面で発動。', locationBased: false },
    { id: 'chinkon',  name: '鎮魂術', desc: '荒魂化した妖怪の魂を鎮め、和魂へと変容させる。荒魂妖怪の20m圏内で発動。神子のランクが妖怪の妖力と同等以上でなければ使えない。', locationBased: true },
    { id: 'omikuji',  name: 'おみくじ', desc: '神意を問い、運命を引く。1日1回のみ。大吉〜大凶まで5種。', locationBased: false },
  ],
  yojutsushi: [
    { id: 'noroi',       name: '妖術',     desc: '術力15を消費して解除済み妖怪に憑依を施す（7日間）。その妖怪を封印した払い手は術力全消費の憑依を24時間受ける。祈祷・結界エリアで解呪。', locationBased: false },
    { id: 'shoujutsu',   name: '召喚術',   desc: '解除済み妖怪を召喚し、射程（所持数×10m）内の遠方妖怪を封印試行する。距離1km=5分で到達。', locationBased: false },
    { id: 'hyakki_yagyo', name: '百鬼夜行', desc: '【SSランク限定】術力50消費。解除妖怪数×100mの範囲内全妖怪に封印を試行する大技。', locationBased: false },
    { id: 'reveal',      name: '妖眼',     desc: '妖術の眼で妖怪の真の姿・伝承・出没地を看破する。封印・契約済みの妖怪からコレクション画面で発動。', locationBased: false },
  ],
  yamabushi: [
    { id: 'reveal',               name: '験視',       desc: '山岳修行で得た験力で妖怪の真名・伝承・出没地を見抜く。封印・契約済みの妖怪からコレクション画面で発動。', locationBased: false },
    { id: 'yamabushi_traversal',  name: '踏破視覚化', desc: '各地域の妖怪踏破率を確認し、20%毎に試行回数ボーナスを獲得（最大-5）。', locationBased: false },
    { id: 'yamabushi_stone',      name: '石積み',     desc: '術力5を消費して現在地に石を積む。自分の踏破の目印になり全プレイヤーに見える。', locationBased: true },
  ],
  jujutsushi: [
    { id: 'reveal',      name: '言霊術',    desc: '言霊の力で妖怪の真名・伝承・出没地を解き明かす。封印・契約済みの妖怪からコレクション画面で発動。', locationBased: false },
    { id: 'tamafuri',    name: '魂振',      desc: '図鑑の妖怪を1体選び、魂を振り起こして荒魂化させる（72時間）。荒魂化した妖怪には結界を無効化する効果があり、その居場所に張られた陰陽師の結界が効かなくなる。さらに祓い手が封印するのに1回多く必要になる。荒魂化した妖怪は、地図で枠が赤く染まる。', locationBased: false },
    { id: 'utsushidori', name: '写し取り',  desc: '契約した妖怪の力（属性キーワード）を己の内に写し取る。', locationBased: false },
  ],
};

const ROLE_JOB = {
  onmyoji: 'onmyoji', kitoshi: 'kitoshi', miko: 'miko',
  yojutsushi: 'yojutsushi', yamabushi: 'yamabushi', jujutsushi: 'jujutsushi',
};

function _currentJob() {
  if (!currentRole) return null;
  return ROLE_JOB[currentRole] ?? null;
}

function _initSkillUI() {
  document.getElementById('btn-skills').style.display = currentRole ? '' : 'none';
  _loadPublicBarriers();
  _loadAragami();
  _loadYamabushiStones();
  _loadKitoshiPrayers();
  _updateCurseHUD();
  if (currentRole === 'yojutsushi') _startShoujutsuTimer();
  const job = _currentJob();
  if (job === 'onmyoji') {
    _loadKekkaiStones();
    _loadHisho();
    _startHishoTimer();
  }
  refreshJutsuHUD();
}

// ---- スキルのアイコンと発動演出 ------------------------------
// アイコンは assets/skills/<ロール>_<スキルID>.webp（真名を解くスキルはロールごとに絵が違う）
function skillIconUrl(role, skillId) { return `assets/skills/${role}_${skillId}.webp`; }

/**
 * 発動演出の色と動き。motion は style.css の .skill-flash.m-<motion> に対応する
 *  burst=弾ける / ripple=波紋 / descend=天から降る / swirl=渦 / rise=湧き上がる / shake=震える / sweep=駆け抜ける
 */
const SKILL_FLASH = {
  shikigami:           { color: '#5fd4a0', motion: 'sweep' },
  kekkai:              { color: '#e8c060', motion: 'ripple' },
  inori:               { color: '#f0b860', motion: 'rise' },
  takusen:             { color: '#fff4d0', motion: 'descend' },
  chinkon:             { color: '#7fb8ff', motion: 'ripple' },
  omikuji:             { color: '#ff6a4a', motion: 'burst' },
  noroi:               { color: '#b05cff', motion: 'swirl' },
  shoujutsu:           { color: '#5c7cff', motion: 'rise' },
  hyakki_yagyo:        { color: '#ff3b3b', motion: 'sweep' },
  yamabushi_traversal: { color: '#d8b04a', motion: 'sweep' },
  yamabushi_stone:     { color: '#8fcf6a', motion: 'rise' },
  tamafuri:            { color: '#e05ca8', motion: 'shake' },
  utsushidori:         { color: '#4fd8d0', motion: 'swirl' },
};
// 真名を解くスキルは、ロールごとに色と動きを変える
const REVEAL_FLASH = {
  onmyoji:    { color: '#9ec8ff', motion: 'burst' },
  kitoshi:    { color: '#ff9a3c', motion: 'rise' },
  miko:       { color: '#ffffff', motion: 'descend' },
  yojutsushi: { color: '#b05cff', motion: 'burst' },
  yamabushi:  { color: '#7fd08a', motion: 'ripple' },
  jujutsushi: { color: '#f0c860', motion: 'ripple' },
};

// API のパス → スキル ID（成功したら演出を出す）。到着・受け取りなどの後続の通信は除く
const SKILL_PATHS = [
  [/^\/skill\/hisho-shikigami$/, 'shikigami'], [/^\/skill\/shikigami$/, 'shikigami'],
  [/^\/skill\/kekkai\/stone$/, 'kekkai'], [/^\/skill\/reveal$/, 'reveal'],
  [/^\/skill\/kitoshi\/prayer$/, 'inori'], [/^\/skill\/kitoshi\/takusen$/, 'takusen'],
  [/^\/skill\/chinkon$/, 'chinkon'], [/^\/skill\/omikuji$/, 'omikuji'],
  [/^\/skill\/yojutsushi\/noroi$/, 'noroi'], [/^\/skill\/yojutsushi\/shoujutsu$/, 'shoujutsu'],
  [/^\/skill\/yojutsushi\/hyakki-yagyo$/, 'hyakki_yagyo'], [/^\/skill\/yamabushi\/stone$/, 'yamabushi_stone'],
  [/^\/skill\/tamafuri$/, 'tamafuri'], [/^\/skill\/utsushidori$/, 'utsushidori'],
];

function playSkillFlashForPath(path) {
  const p = String(path).split('?')[0];
  const hit = SKILL_PATHS.find(([re]) => re.test(p));
  if (hit) playSkillFlash(hit[1]);
}

/** スキル発動の全画面演出（約1.4秒）。自分のロールのスキルでなければ出さない */
function playSkillFlash(skillId) {
  const def = (SKILL_DEFS[currentRole] ?? []).find((s) => s.id === skillId);
  if (!def) return;
  const v = (skillId === 'reveal' ? REVEAL_FLASH[currentRole] : SKILL_FLASH[skillId]) ?? { color: '#e8c060', motion: 'burst' };
  document.querySelector('.skill-flash')?.remove();
  const el = document.createElement('div');
  el.className = `skill-flash m-${v.motion}`;
  el.style.setProperty('--fx', v.color);
  el.innerHTML = `
    <div class="sf-bg"></div>
    <div class="sf-ring"></div><div class="sf-ring r2"></div>
    <div class="sf-rays"></div>
    <img class="sf-icon" alt="">
    <div class="sf-name"></div>`;
  el.querySelector('.sf-icon').src = skillIconUrl(currentRole, skillId);
  el.querySelector('.sf-name').textContent = def.name;
  document.body.appendChild(el);
  try { navigator.vibrate?.([30, 40, 60]); } catch { /* 振動に対応しない端末 */ }
  setTimeout(() => el.remove(), 1500);
}

// ---- スキルパネル ------------------------------------------
/**
 * スキルごとの術力の消費量（backend/src/types/skill.ts の JUTSU_COST と揃える）。
 * 載っていないスキル（おみくじ・踏破視覚化）は術力を使わない
 */
const SKILL_COST = {
  shikigami: 15, kekkai: 10, reveal: 15, inori: 10, takusen: 20, chinkon: 15,
  noroi: 15, shoujutsu: 20, hyakki_yagyo: 50, yamabushi_stone: 5, tamafuri: 20, utsushidori: 20,
};
/** スキルの解放ランク（backend/src/lib/skillRank.ts と揃える）。ランクが上がるほど使えるスキルが増える */
const SKILL_MIN_RANK = {
  reveal: 'C',
  kekkai: 'B', inori: 'B', omikuji: 'B', noroi: 'B', yamabushi_stone: 'B', tamafuri: 'B',
  shikigami: 'A', takusen: 'A', chinkon: 'A', shoujutsu: 'A', yamabushi_traversal: 'A', utsushidori: 'A',
  hyakki_yagyo: 'SS',
};
const RANK_ORDER_FRONT = { C: 0, B: 1, A: 2, S: 3, SS: 4 };
let _playerRank = 'C';
function skillUnlocked(skillId, rank = _playerRank) {
  return (RANK_ORDER_FRONT[rank] ?? 0) >= (RANK_ORDER_FRONT[SKILL_MIN_RANK[skillId] ?? 'C'] ?? 0);
}
/** ランクが from → to に上がったとき、新しく使えるようになった自分のスキル */
function skillsUnlockedBetween(from, to) {
  return (SKILL_DEFS[currentRole] ?? []).filter((s) => !skillUnlocked(s.id, from) && skillUnlocked(s.id, to));
}

/** 術力が足りなければ、足りない量を返す（足りていれば 0） */
function skillShortage(skillId) {
  const cost = SKILL_COST[skillId] ?? 0;
  return Math.max(0, cost - (_jutsu.current ?? 0));
}

async function openSkillPanel() {
  if (!currentRole) return;
  // 一覧を出す前に、いまの術力を読み直す（歩いて回復した分を反映）
  await refreshJutsuHUD();
  const job = _currentJob();
  const info = ROLE_INFO[currentRole];
  _renderEmblem(document.getElementById('sp-emblem'), info);
  document.getElementById('sp-role-name').textContent = info.kanji;
  document.getElementById('sp-rank').textContent = `EXP積算中`;

  const defs = SKILL_DEFS[currentRole] ?? [];
  const SUPERNATURAL_ROLES = ['yojutsushi', 'yamabushi', 'jujutsushi'];
  let html = '';
  defs.forEach((sk) => {
    const isBtnColor = SUPERNATURAL_ROLES.includes(currentRole) ? 'juju-btn' : '';
    const locationNote = sk.locationBased
      ? '<div style="font-size:10px;color:#888;letter-spacing:0.05em;margin-top:4px;">※ 位置情報が必要</div>'
      : '';
    let actionBtn;
    if (sk.id === 'shikigami') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateHishoMode()">式神を飛ばす</button>`;
    } else if (sk.id === 'kekkai') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateKekkaiStone()">現在地に石を置く</button>`;
    } else if (sk.id === 'tamafuri') {
      const owned = [...capturedIds.values()].filter((v) => v === 'seal' || v === 'bond').length;
      actionBtn = owned === 0
        ? `<button class="skill-action-btn ${isBtnColor}" disabled>図鑑に妖怪がいません</button>`
        : `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();openCollectionForSkill('tamafuri')">図鑑の妖怪を選ぶ（${owned}体）</button>`;
    } else if (sk.id === 'chinkon') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" disabled>荒魂妖怪に近づいて発動</button>`;
    } else if (sk.id === 'omikuji') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateOmikuji()">神意を問う</button>`;
    } else if (sk.id === 'yamabushi_traversal') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateYamabushiTraversal()">踏破率を確認する</button>`;
    } else if (sk.id === 'yamabushi_stone') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateYamabushiStone()">現在地に石を積む</button>`;
    } else if (sk.id === 'noroi' || sk.id === 'shoujutsu') {
      const released = [...capturedIds.values()].filter((v) => v === 'release').length;
      const label = released
        ? (sk.id === 'noroi' ? `解除済み妖怪を選ぶ（${released}体）` : `召喚する妖怪を選ぶ（${released}体）`)
        : '妖怪を解き放って使う';
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();openCollectionForSkill('${sk.id}')">${label}</button>`;
    } else if (sk.id === 'hyakki_yagyo') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateHyakkiYagyo()">百 鬼 夜 行</button>`;
    } else if (sk.id === 'inori') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateKitoshiPrayer()">現在地で祈祷する</button>`;
    } else if (sk.id === 'takusen') {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="closeSkillPanel();activateKitoshiTakusen()">神意を問う</button>`;
    } else if (sk.locationBased) {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" disabled>地図・ボタンから発動</button>`;
    } else {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" onclick="openCollectionForSkill('${sk.id}')">コレクションから発動</button>`;
    }

    // まだ解放されていないスキル・術力が足りないスキルは、押せないことが一覧で分かるようにする
    const cost = SKILL_COST[sk.id] ?? 0;
    const locked = !skillUnlocked(sk.id);
    const short = locked ? 0 : skillShortage(sk.id);
    if (locked) {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" disabled>🔒 ランク${SKILL_MIN_RANK[sk.id]}で解放</button>`
        + `<div class="skill-short-note">${SKILL_MIN_RANK[sk.id] === 'SS' ? 'SSランク（選ばれた者だけ）の秘術' : '妖怪を迎え、依頼を果たして経験を積むと覚えます'}</div>`;
    } else if (short > 0) {
      actionBtn = `<button class="skill-action-btn ${isBtnColor}" disabled>術力が足りない（あと ${short}）</button>`
        + '<div class="skill-short-note">歩くか、時間を置くと術力は回復します</div>';
    }
    html += `
      <div class="skill-card${locked ? ' locked' : short > 0 ? ' short' : ''}">
        <div class="skill-card-header">
          <img class="skill-icon" src="${skillIconUrl(currentRole, sk.id)}" alt="" onerror="this.style.visibility='hidden'">
          <div class="skill-name">${sk.name}</div>
          <div class="skill-cost${short > 0 ? ' short' : ''}${locked ? ' locked' : ''}">${locked ? `ランク${SKILL_MIN_RANK[sk.id]}` : cost ? `術力 ${cost}` : '術力なし'}</div>
        </div>
        <div class="skill-desc">${sk.desc}</div>
        ${locationNote}
        ${actionBtn}
      </div>`;
  });

  document.getElementById('skill-list').innerHTML = html;
  document.getElementById('skill-panel-modal').classList.add('show');
}

function closeSkillPanel() {
  document.getElementById('skill-panel-modal').classList.remove('show');
}

let _activeSkillId = null;

function openCollectionForSkill(skillId) {
  _activeSkillId = skillId;
  closeSkillPanel();
  openCollection(skillId);
}

// ---- スキル結果 -------------------------------------------
function showSkillResult(title, body) {
  document.getElementById('skill-result-title').textContent = title;
  document.getElementById('skill-result-body').textContent = body;
  document.getElementById('skill-result-overlay').style.display = 'flex';
}

function closeSkillResult() {
  document.getElementById('skill-result-overlay').style.display = 'none';
}

// ---- 石メッセージ入力モーダル --------------------------------
function _escapeHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

let _stoneMessageCallback = null;

function openStoneMessageModal(callback) {
  _stoneMessageCallback = callback;
  const input = document.getElementById('stone-message-input');
  input.value = '';
  document.getElementById('stone-message-count').textContent = '0 / 50';
  document.getElementById('stone-message-modal').classList.add('show');
  setTimeout(() => input.focus(), 100);
}

function closeStoneMessageModal() {
  document.getElementById('stone-message-modal').classList.remove('show');
  _stoneMessageCallback = null;
}

function confirmStoneMessage() {
  const msg = document.getElementById('stone-message-input').value.trim();
  const cb = _stoneMessageCallback;
  closeStoneMessageModal();
  if (cb) cb(msg || null);
}

// ---- 読解術 (陰陽師・マーカータップ時) ----------------------
function _showDokaishuOption(youkai, dist) {
  const popup = L.popup({ closeButton: true, className: 'dokaishu-popup-wrap' })
    .setLatLng([youkai.lat, youkai.lon])
    .setContent(`
      <div class="dokaishu-popup">
        <div class="dokaishu-popup-title">陰陽師の視界（残り ${dist}m）</div>
        <button class="dokaishu-popup-btn" onclick="activateDokaishu('${youkai.id}')">読 解 す る</button>
        <div style="font-size:10px;color:#888;margin-top:4px;text-align:center;">
          封印は${CAPTURE_RADIUS_M}m以内で可能
        </div>
      </div>`)
    .openOn(map);
}

async function activateDokaishu(youkaiId) {
  map.closePopup();
  if (!state.playerPos) { showToast('現在地不明'); return; }
  showToast('読解術を発動…');
  const res = await apiPost('/skill/dokaishu', {
    deviceId: DEVICE_ID,
    youkaiId,
    userLat: state.playerPos.lat,
    userLon: state.playerPos.lon,
  });
  if (!res.ok) {
    const msg = res.data?.error ?? 'エラー';
    showToast(`読解術失敗: ${msg}`);
    return;
  }
  const d = res.data;
  const tags = (d.category_tags ?? []).join('・') || 'なし';
  const kws  = (d.keywords ?? []).slice(0, 5).join('、') || 'なし';
  showSkillResult(
    `読 解 術 — ${d.name}`,
    `読み：${d.kana || '不明'}\n\n属性：${tags}\n\nキーワード：${kws}\n\n（EXP +${d.exp_gained}）`,
  );
}

// ---- 式神術 (コレクションから) ------------------------------
async function activateShikigami(youkaiId) {
  const res = await apiPost('/skill/shikigami', { deviceId: DEVICE_ID, youkaiId });
  if (!res.ok) {
    showToast(`式神術失敗: ${res.data?.error ?? 'エラー'}`);
    return;
  }
  const d = res.data;
  showSkillResult(
    '式 神 術 発 動',
    `式神として登録された。\n\n現在の式神数：${d.shikigami_count} / ${d.max_slots}\n\n（EXP +${d.exp_gained}）`,
  );
}

// ---- 結界術 (石設置・地図表示) -----------------------
let _kekkaiStoneLayers   = [];  // 石マーカー（本人のみ表示）
let _kekkaiBarrierLayers = [];  // 結界ポリゴン（全員表示）
let _kekkaiMyStones = [];

// 他の人が置いた石・祈り・結界に壊れた座標が混じっていても、地図の描画全体を止めないための確認
function _okCoord(lat, lon) {
  return typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon);
}

function _renderBarriers(barriers) {
  if (!map) return;
  _kekkaiBarrierLayers.forEach((l) => map.removeLayer(l));
  _kekkaiBarrierLayers = [];
  (barriers ?? []).filter((b) => Array.isArray(b.lats) && Array.isArray(b.lons)
    && b.lats.every((lat, i) => _okCoord(lat, b.lons[i]))).forEach((b) => {
    const pts = b.lats.map((lat, i) => [lat, b.lons[i]]);
    const poly = L.polygon(pts, {
      color:       '#1e5fa8',
      fillColor:   '#1e5fa8',
      fillOpacity: 0.1,
      weight:      2,
    }).addTo(map);
    _kekkaiBarrierLayers.push(poly);
  });
}

async function _loadPublicBarriers() {
  const data = await apiGet('/skill/kekkai/barriers').catch(() => null);
  if (!data) return;
  _renderBarriers(data.barriers ?? []);
}

async function _loadKekkaiStones() {
  if (currentRole !== 'onmyoji') return;
  const data = await apiGet(`/skill/kekkai/stones?deviceId=${encodeURIComponent(DEVICE_ID)}`).catch(() => null);
  if (!data) return;

  _kekkaiStoneLayers.forEach((l) => map.removeLayer(l));
  _kekkaiStoneLayers = [];
  _kekkaiMyStones = data.stones ?? [];

  _kekkaiMyStones.forEach((s) => {
    const icon = L.divIcon({
      className: '',
      html: `<img src="assets/images/markers/kekkai-stone.webp" class="marker-img marker-kekkai" alt="結界石">`,
      iconSize:   [42, 42],
      iconAnchor: [21, 21],
    });
    const m = L.marker([s.lat, s.lon], { icon })
      .bindPopup(`<div style="font-size:12px;text-align:center;">結界石<br><small>${new Date(s.placed_at).toLocaleDateString('ja-JP')}</small></div>`)
      .addTo(map);
    _kekkaiStoneLayers.push(m);
  });

  const stoneCount   = _kekkaiMyStones.length;
  const barrierCount = (data.barriers ?? []).length;
  const hint = document.querySelector('.kekkai-hint');
  if (stoneCount > 0 || barrierCount > 0) {
    const msg = [
      stoneCount   > 0 ? `石 ${stoneCount}個` : '',
      barrierCount > 0 ? `結界 ${barrierCount}陣 展開中` : '',
    ].filter(Boolean).join(' / ');
    if (hint) { hint.textContent = msg; }
    else {
      const el = document.createElement('div');
      el.className = 'kekkai-hint';
      el.textContent = msg;
      document.body.appendChild(el);
    }
  } else if (hint) {
    hint.remove();
  }

  // 結界ポリゴンは公開エンドポイントで全員分を再取得
  await _loadPublicBarriers();
}

async function activateKekkaiStone() {
  if (!state.playerPos) { showToast('現在地が取得できません'); return; }
  showToast('石を設置中…');
  const res = await apiPost('/skill/kekkai/stone', {
    deviceId: DEVICE_ID,
    userLat:  state.playerPos.lat,
    userLon:  state.playerPos.lon,
  });
  if (!res.ok) {
    if (res.status === 402) {
      showToast(`術力不足（必要: ${res.data?.required ?? '?'}）`);
    } else if (res.status === 409) {
      showToast(`石の上限に達しています（${res.data?.current}/${res.data?.max}）`);
    } else {
      showToast(`結界術失敗: ${res.data?.error ?? 'エラー'}`);
    }
    return;
  }
  const d = res.data;
  if (d.barrier_formed) {
    const areaKm2 = (d.barrier.area_m2 / 1_000_000).toFixed(3);
    showSkillResult(
      '結界術 — 結 界 成 立',
      `三角結界が張られました。\n面積: ${(d.barrier.area_m2).toLocaleString()}m²（${areaKm2}km²）\n\n7日後に消滅します。`,
    );
  } else {
    showToast(`石を設置しました（${d.stones_count}/${d.max_stones}個）\n術力残: ${d.jutsu_remaining}`);
  }
  await _loadKekkaiStones();
}

// ---- 真名解明スキル (全ロール) ------------------------------
let _revealBusy = false;
async function activateReveal(youkaiId, btn = null) {
  const revealSkill = currentRole && (SKILL_DEFS[currentRole] ?? []).find((s) => s.id === 'reveal');
  const skillName = revealSkill?.name ?? '真名解明';
  // 二重押し・解明済みの妖怪には使わない
  if (_revealBusy) return;
  if (trueNameLearned.has(youkaiId)) { showToast('この妖怪の真名は、すでに解けている'); return; }
  _revealBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = '解いている…'; }
  const res = await apiPost('/skill/reveal', { deviceId: DEVICE_ID, youkaiId });
  _revealBusy = false;
  if (!res.ok) {
    if (btn) { btn.disabled = false; btn.textContent = '真名を解く'; }
    showToast(`${skillName}失敗: ${res.data?.error ?? 'エラー'}`);
    return;
  }
  const d = res.data;
  trueNameLearned.add(youkaiId);
  if (_activeSkillId) openCollection(_activeSkillId);

  const already = d.already_learned ? '（既習得）\n\n' : '';
  const loreText = d.notes ? `\n\n【伝承】\n${d.notes}` : '';
  const appearText = d.appearance ? `\n\n【出没場所・外見】\n${d.appearance}` : '';
  showSkillResult(
    `${skillName} — 真 名 解 明`,
    `${already}真名：${d.name || '不明'}（${d.kana || ''}）${loreText}${appearText}\n\n（EXP +${d.exp_gained ?? 0}）`,
  );
}

// ---- 魂振 (コレクション: 解除済み妖怪から発動) ---------------
async function activateTamafuri(youkaiId) {
  let res;
  try {
    res = await apiPost('/skill/tamafuri', { deviceId: DEVICE_ID, youkaiId });
  } catch (e) {
    console.error('tamafuri error', e);
    showToast('魂振失敗: サーバーに接続できません');
    return;
  }
  if (!res.ok) {
    const errMap = {
      'Jujutsushi only':        '呪術師のみ発動できる',
      'Yokai not in collection': '図鑑に収録されていない妖怪',
      'Already aragami':        'すでに荒魂化されている',
      'Insufficient jutsuriyoku': '術力が不足している',
    };
    showToast(`魂振失敗: ${errMap[res.data?.error] ?? res.data?.error ?? 'エラー'}`);
    return;
  }
  const d = res.data;
  const expStr = new Date(d.expires_at).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  showSkillResult(
    '魂 振 — 荒 魂 化',
    `${d.youkaiName}の魂を振り起こした。\n\n荒魂には結界を無効化する効果があり、この妖怪の居場所に張られた陰陽師の結界が効かなくなる。さらに祓い手が封印するのに1回多く必要になる。地図では枠が赤く染まっている。\n\n有効期限：${expStr} まで\n\n（術力 -20）`,
  );
  aragamiSet.add(youkaiId);
  // 地図の印（枠が赤くなる）を更新し、その妖怪の居場所へ地図を寄せる
  const marker = youkaiMarkers[youkaiId];
  if (marker) refreshMarker(youkaiId);
  const y = youkaiData.find((x) => x.id === youkaiId);
  if (y && map) { closeCollection(); map.flyTo([y.lat, y.lon], 17, { duration: 1.2 }); }
}

// ---- 荒魂データ読み込み & 地図マーカー更新 ------------------
let aragamiSet = new Set();

// ---- おみくじ (神子: 1日1回) ----------------------------------
const OMIKUJI_LABELS = {
  daikyo:   { kanji: '大凶', color: '#8b0000', desc: '解除した妖怪一体が封印前に戻った……' },
  kyo:      { kanji: '凶',   color: '#c8302a', desc: '術力が20失われた。' },
  kichi:    { kanji: '吉',   color: '#b8860b', desc: '術力が20回復した。' },
  chukichi: { kanji: '中吉', color: '#3a8f5a', desc: '1時間、封印の試行回数が1減る。' },
  daikichi: { kanji: '大吉', color: '#c0a030', desc: '神意により、妖怪一体が解き放たれた……' },
};

async function activateOmikuji() {
  if (currentRole !== 'miko') return;
  showToast('神意を問う…');
  const res = await apiPost('/skill/omikuji', { deviceId: DEVICE_ID });
  if (!res.ok) {
    if (res.status === 429) {
      const next = res.data?.next_available
        ? new Date(res.data.next_available).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
        : '明日';
      showToast(`おみくじは${next}まで引けない`);
    } else {
      showToast(`おみくじ失敗: ${res.data?.error ?? 'エラー'}`);
    }
    return;
  }

  const d = res.data;
  const label = OMIKUJI_LABELS[d.result] ?? { kanji: '？', color: '#888', desc: '' };

  let detail = label.desc;
  if (d.result === 'kyo' || d.result === 'kichi') {
    const sign = d.jutsu_delta > 0 ? '+' : '';
    detail += `\n術力: ${sign}${d.jutsu_delta}（現在: ${d.jutsuriyoku}/${d.jutsuriyoku_max}）`;
    _jutsu.current = d.jutsuriyoku;
    _jutsu.max     = d.jutsuriyoku_max;
    _renderJutsuHUD();
  } else if (d.result === 'chukichi') {
    const until = new Date(d.bonus_until).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    detail += `\n有効期限: ${until} まで`;
  } else if ((d.result === 'daikyo' || d.result === 'daikichi') && d.affected_youkai_id) {
    // 影響を受けた妖怪のマーカーを更新
    const item = youkaiMarkers[d.affected_youkai_id];
    if (item) {
      if (d.result === 'daikyo') {
        capturedIds.set(d.affected_youkai_id, 'seal');
      } else {
        capturedIds.set(d.affected_youkai_id, 'release');
      }
      refreshMarker(d.affected_youkai_id);
    }
    // コレクション上の状態も反映
    if (d.result === 'daikyo') {
      capturedIds.set(d.affected_youkai_id, 'seal');
    } else {
      capturedIds.set(d.affected_youkai_id, 'release');
    }
  }

  // 結果表示（タイトルを引いたくじのスタイルに）
  const titleEl = document.getElementById('skill-result-title');
  titleEl.style.color = label.color;
  titleEl.style.fontSize = '28px';
  titleEl.style.letterSpacing = '0.3em';
  showSkillResult(label.kanji, detail);
  // 次回のcloseでスタイルをリセット
  const orig = closeSkillResult;
  closeSkillResult = function() {
    titleEl.style.color = '';
    titleEl.style.fontSize = '';
    titleEl.style.letterSpacing = '';
    closeSkillResult = orig;
    orig();
  };
}

async function _loadAragami() {
  const data = await apiGet('/skill/aragami').catch(() => null);
  if (!data?.aragami) return;
  aragamiSet = new Set(data.aragami.map((a) => a.youkaiId));
  // 未封印妖怪のマーカーを再描画して荒魂表示を反映
  aragamiSet.forEach((id) => refreshMarker(id));
}


// ---- 写し取り (コレクションから) ---------------------------
async function activateUtsushidori(youkaiId, keyword) {
  const res = await apiPost('/skill/utsushidori', { deviceId: DEVICE_ID, youkaiId, keyword });
  if (!res.ok) {
    showToast(`写し取り失敗: ${res.data?.error ?? 'エラー'}`);
    return;
  }
  const d = res.data;
  showSkillResult(
    '写 し 取 り',
    `${d.effect}\n\n現在の写し取り：\n${(d.copied_powers ?? []).join('、') || 'なし'}\n\n（EXP +${d.exp_gained}）`,
  );
}

// ---- 解き放つ（妖術師）: 契約した妖怪を「解除済み」にする -------------
async function releaseYoukai(youkaiId) {
  const y = youkaiData.find((x) => x.id === youkaiId) || zatsuyoData.find((x) => x.id === youkaiId);
  const name = y?.name ?? 'この妖怪';
  if (!confirm(`「${name}」を解き放ちますか？

解除済みになり、妖術・召喚術に使えるようになります。
図鑑には「解除済」として残ります。
（召喚術の射程は、封印・契約している数で決まるので少し縮みます）`)) return;
  const res = await apiPost('/capture', {
    deviceId: DEVICE_ID, youkaiId, actionType: 'release',
    userLat: state.playerPos?.lat ?? 0, userLon: state.playerPos?.lon ?? 0,
    faction: currentFaction ?? 'supernatural', job: currentRole,
  });
  if (!res.ok) {
    const msg = { RALLY_YOKAI: '催しの妖怪は解き放てない', 'Yojutsushi only': '解き放てるのは妖術師だけ', 'Not captured': 'まだ契約していない' }[res.data?.error];
    showToast(msg || '解き放てなかった');
    return;
  }
  capturedIds.set(youkaiId, 'release');
  capturedAtMap.set(youkaiId, new Date().toISOString());
  refreshMarker(youkaiId);
  showToast(`「${name}」を解き放った。妖術・召喚術に使える`);
  if (_activeSkillId) openCollection(_activeSkillId);
}

// ---- 写し取り対象キーワード選択 ----------------------------
async function openUtsushidoriPicker(youkaiId) {
  const detail = await apiGet(`/youkai/${encodeURIComponent(youkaiId)}`).catch(() => null);
  if (!detail?.keywords?.length) { showToast('この妖怪にはキーワードがありません'); return; }

  const keywords = detail.keywords.slice(0, 6);
  let btnHtml = keywords.map((kw) =>
    `<button class="skill-action-btn juju-btn" style="margin-bottom:6px"
      onclick="activateUtsushidori('${youkaiId}','${kw.replace(/'/g, '')}')">
      ${kw}
    </button>`).join('');

  showSkillResult(
    '写 し 取 る 力 を 選 べ',
    '',
  );
  document.getElementById('skill-result-body').innerHTML = btnHtml;
}

// ---- 飛翔式神 (陰陽師: 遠隔封印) --------------------------------
let _hishoLayers   = [];   // 地図上の描画レイヤ
let _hishoTimerId  = null; // アニメーションタイマー
let _hishoData     = [];   // 現在飛行中の式神リスト

function _hishoProgress(item) {
  const start = new Date(item.launched_at).getTime();
  const end   = new Date(item.arrives_at).getTime();
  return Math.min(1, Math.max(0, (Date.now() - start) / (end - start)));
}

function _hishoCurrentPos(item) {
  const p = _hishoProgress(item);
  return [
    item.launch_lat + (item.target_lat - item.launch_lat) * p,
    item.launch_lon + (item.target_lon - item.launch_lon) * p,
  ];
}

function _renderHisho() {
  _hishoLayers.forEach((l) => map.removeLayer(l));
  _hishoLayers = [];

  _hishoData.forEach((item) => {
    const progress = _hishoProgress(item);
    if (progress >= 1) return;

    const [curLat, curLon] = _hishoCurrentPos(item);

    // 飛行ルート（点線）
    const line = L.polyline(
      [[item.launch_lat, item.launch_lon], [item.target_lat, item.target_lon]],
      { color: '#c8a84b', weight: 1.5, dashArray: '5 6', opacity: 0.7 },
    ).addTo(map);
    _hishoLayers.push(line);

    // 残り時間
    const remainSec = Math.max(0, Math.ceil((new Date(item.arrives_at).getTime() - Date.now()) / 1000));
    const remainStr = remainSec >= 3600
      ? `${Math.floor(remainSec / 3600)}h${Math.floor((remainSec % 3600) / 60)}m`
      : remainSec >= 60
        ? `${Math.floor(remainSec / 60)}m${remainSec % 60}s`
        : `${remainSec}s`;

    // 式神アイコン（近距離点滅）
    const blinking = remainSec < 60 ? 'hisho-blink' : '';
    const icon = L.divIcon({
      html: `<img src="assets/images/markers/shikigami.webp" class="marker-img marker-shikigami ${blinking}" alt="式神"><div class="hisho-eta">${remainStr}</div>`,
      className: '',
      iconSize: [44, 60],
      iconAnchor: [22, 22],
    });
    const marker = L.marker([curLat, curLon], { icon, zIndexOffset: 500 }).addTo(map);
    _hishoLayers.push(marker);
  });
}

async function _loadHisho() {
  if (currentRole !== 'onmyoji') return;
  try {
    const data = await apiGet(`/skill/hisho-shikigami?deviceId=${encodeURIComponent(DEVICE_ID)}`);
    _hishoData = data.shikigami ?? [];
  } catch { _hishoData = []; }
  _renderHisho();
}

function _startHishoTimer() {
  if (_hishoTimerId) return;
  _hishoTimerId = setInterval(async () => {
    if (!_hishoData.length) return;
    _renderHisho();

    // 到達済みチェック
    for (const item of [..._hishoData]) {
      if (_hishoProgress(item) < 1) continue;
      _hishoData = _hishoData.filter((i) => i.shikigami_id !== item.shikigami_id);
      try {
        const res = await apiPost('/skill/hisho-shikigami/arrive', {
          deviceId: DEVICE_ID,
          shikigamiId: item.shikigami_id,
        });
        if (res.ok) {
          const d = res.data;
          let msg;
          const bonus = d.kekkai_bonus ? '【結界ボーナス】 ' : '';
          if (!d.trial_success) {
            msg = `${bonus}式神、跳ね返された…（${d.progress ?? 0}/${d.required} EXP +${d.exp_gained}）`;
          } else if (d.sealed) {
            msg = `${bonus}式神が封印を完了！（EXP +${d.exp_gained}）`;
          } else {
            msg = `${bonus}式神が一撃加えた（${d.progress}/${d.required} EXP +${d.exp_gained}）`;
          }
          showToast(msg);
          if (d.sealed) refreshYoukaiMarker(item.target_youkai_id, 'seal');
          else if (d.trial_success) refreshYoukaiMarker(item.target_youkai_id, 'in_progress');
        }
      } catch { /* 次回リトライ */ }
    }
  }, 5000);
}

// 飛翔式神モード: 地図上で目標をタップ
function activateHishoMode() {
  if (!state.playerPos) { showToast('現在地不明'); return; }
  state.hishoMode = true;
  map.closePopup();
  showToast('目標の妖怪マーカーをタップせよ', 3000);
  document.getElementById('map').style.cursor = 'crosshair';
}

function _cancelHishoMode() {
  state.hishoMode = false;
  document.getElementById('map').style.cursor = '';
}

async function _launchHishoTo(youkaiId) {
  _cancelHishoMode();
  showToast('式神を飛ばしています…');
  const res = await apiPost('/skill/hisho-shikigami', {
    deviceId:       DEVICE_ID,
    targetYoukaiId: youkaiId,
    userLat:        state.playerPos.lat,
    userLon:        state.playerPos.lon,
  });
  if (!res.ok) {
    const err = res.data?.error ?? 'エラー';
    showToast(`飛翔式神失敗: ${err}`);
    return;
  }
  const d = res.data;
  const etaMin = d.flight_minutes;
  const etaStr = etaMin >= 60
    ? `${Math.floor(etaMin / 60)}時間${etaMin % 60}分`
    : `${etaMin}分`;
  const knownMsg = d.shinmei_known ? '（真名既知：成功率90%）' : '（真名未知：成功率40%）';
  showSkillResult(
    '飛 翔 式 神 発 動',
    `距離：${d.distance_km}km\n到達まで：${etaStr}\n\n${knownMsg}\n\nスロット：${d.flying_count} / ${d.max_slots}`,
  );
  _hishoData.push({
    shikigami_id:     d.shikigami_id,
    launch_lat:       d.launch_lat,
    launch_lon:       d.launch_lon,
    target_lat:       d.target_lat,
    target_lon:       d.target_lon,
    target_youkai_id: d.target_youkai_id,
    launched_at:      d.launched_at,
    arrives_at:       d.arrives_at,
    status:           'flying',
  });
  _renderHisho();
  _startHishoTimer();
}

// ---- 祈祷師: 祈り ------------------------------------------
let _kitoshiPrayerLayers = [];
let _kitoshiPrayersData  = [];
const _receivedPrayerIds = new Set();

async function _loadKitoshiPrayers() {
  const data = await apiGet(`/skill/kitoshi/prayers?deviceId=${encodeURIComponent(DEVICE_ID)}`).catch(() => null);
  if (!data || !map) return;

  _kitoshiPrayerLayers.forEach((l) => map.removeLayer(l));
  _kitoshiPrayerLayers = [];
  _kitoshiPrayersData  = (data.prayers ?? []).filter((p) => _okCoord(p.lat, p.lon));

  _kitoshiPrayersData.forEach((p) => {
    const isOwn    = !!p.is_own;
    const color    = isOwn ? '#b08040' : '#9070c0';
    const circle   = L.circle([p.lat, p.lon], {
      radius:      40,
      color,
      fillColor:   color,
      fillOpacity: 0.10,
      opacity:     0.50,
      weight:      1.5,
      interactive: false,
    });
    circle.addTo(map);
    _kitoshiPrayerLayers.push(circle);

    const uid      = isOwn ? 'あなたの祈り' : '旅の祈祷師';
    const expiresH = Math.max(0, Math.round((new Date(p.expires_at) - Date.now()) / 3600000));
    const effect   = isOwn ? '' : '<br><span style="color:#aaa;">払い手-1 / 招き手+1（2時間）</span>';
    const pIcon    = L.divIcon({
      className: '',
      html: `<img src="assets/images/markers/inori.webp" class="marker-img marker-prayer" alt="祈祷">`,
      iconSize: [34, 34], iconAnchor: [14, 14],
    });
    const pMarker  = L.marker([p.lat, p.lon], { icon: pIcon, zIndexOffset: -200 })
      .bindTooltip(`<b>祈祷</b><br><span style="color:#888;">${uid}</span><br>残り約${expiresH}時間${effect}`, {
        direction: 'top', opacity: 0.95,
      })
      .addTo(map);
    _kitoshiPrayerLayers.push(pMarker);
  });
}

async function activateKitoshiPrayer() {
  if (!state.playerPos) { showToast('現在地が取得できません'); return; }
  showToast('祈りを捧げています…');
  const res = await apiPost('/skill/kitoshi/prayer', {
    deviceId: DEVICE_ID,
    userLat:  state.playerPos.lat,
    userLon:  state.playerPos.lon,
  });
  if (!res.ok) {
    if (res.status === 402) showToast(`術力不足（必要: ${res.data?.required ?? 10}）`);
    else if (res.status === 409) showToast(`祈りの上限に達しています（${res.data?.current}/${res.data?.max}）`);
    else if (res.status === 403) showToast('祈祷師のみ使用可能');
    else showToast('祈り失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  showToast(`祈りを捧げました。術力残: ${res.data.jutsuriyoku}`);
  await _loadKitoshiPrayers();
}

async function activateKitoshiTakusen() {
  if (!state.playerPos) { showToast('現在地が取得できません'); return; }
  showToast('神意を問うています…');
  const res = await apiPost('/skill/kitoshi/takusen', {
    deviceId: DEVICE_ID,
    userLat:  state.playerPos.lat,
    userLon:  state.playerPos.lon,
  });
  if (!res.ok) {
    if (res.status === 402) showToast(`術力不足（必要: ${res.data?.required ?? 20}）`);
    else if (res.status === 403) showToast('祈祷師のみ使用可能');
    else if (res.status === 404) showToast('半径10km内に未封印の妖怪がいません');
    else if (res.status === 409) {
      const d = res.data;
      const h = Math.max(0, Math.round((new Date(d?.expires_at) - Date.now()) / 3600000));
      showToast(`託宣発動中（残り約${h}時間）`);
      if (d?.lat != null) {
        _takusenExpiresAt = d.expires_at ?? null;
        if (state.playerPos) _animateTakusenSonar(state.playerPos.lat, state.playerPos.lon, d.lat, d.lon, d.youkai_id);
        _showTakusenGlow(d.lat, d.lon);
      }
    } else showToast('託宣失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  const d = res.data;
  _takusenExpiresAt = d.expires_at ?? null;
  _animateTakusenSonar(
    state.playerPos.lat, state.playerPos.lon,
    d.lat, d.lon,
    d.youkai_id,
  );
  showSkillResult(
    '託 宣',
    `神意が示された。\n\n選ばれし封印地が地図上に浮かび上がる…\n\n封印試行回数 -2（24時間）\n\n術力残: ${d.jutsuriyoku}`,
  );
}

function _animateTakusenSonar(fromLat, fromLon, toLat, toLon, youkaiId) {
  const dist     = distanceMeters(fromLat, fromLon, toLat, toLon);
  const duration = Math.max(1800, Math.min(3200, dist / 2.5));

  // 複数リングで本物のソナーっぽく
  [0, 300, 600].forEach((delay) => {
    setTimeout(() => {
      const ring = L.circle([fromLat, fromLon], {
        radius: 0, color: '#d4b96a', fillOpacity: 0,
        opacity: 0.7, weight: 2, className: 'takusen-ring',
      }).addTo(map);

      const start = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - start) / duration);
        ring.setRadius(t * dist);
        ring.setStyle({ opacity: 0.7 * (1 - t) });
        if (t < 1) {
          requestAnimationFrame(tick);
        } else {
          map.removeLayer(ring);
        }
      };
      requestAnimationFrame(tick);
    }, delay);
  });

  // ソナー到達時にマーカーをフラッシュ
  setTimeout(() => _flashTakusenMarker(toLat, toLon, youkaiId), duration);
}

let _takusenGlow       = null;
let _takusenInfoMarker = null;
let _takusenExpiresAt  = null;

function _showTakusenGlow(lat, lon) {
  _clearTakusenGlow();
  map.panTo([lat, lon]);

  _takusenGlow = L.circle([lat, lon], {
    radius: 25, color: '#d4b96a', fillColor: '#d4b96a',
    fillOpacity: 0.18, opacity: 0.65, weight: 2, dashArray: '6 5',
    interactive: false,
  }).addTo(map);

  const h = _takusenExpiresAt
    ? Math.max(0, Math.round((new Date(_takusenExpiresAt) - Date.now()) / 3600000))
    : null;
  const timeStr = h !== null ? `<br><span style="color:#aaa;">残り約${h}時間</span>` : '';

  const icon = L.divIcon({
    className: '',
    html: '<img src="assets/images/markers/takusen.webp" class="marker-img marker-takusen" alt="託宣">',
    iconSize: [36, 36], iconAnchor: [18, 18],
  });
  _takusenInfoMarker = L.marker([lat, lon], { icon, zIndexOffset: -200 })
    .bindTooltip(`<b>託宣の地</b><br>封印試行回数 -2${timeStr}`, {
      direction: 'top', opacity: 0.95, sticky: false,
    })
    .addTo(map);
}

function _clearTakusenGlow() {
  if (_takusenGlow)       { map.removeLayer(_takusenGlow);       _takusenGlow = null; }
  if (_takusenInfoMarker) { map.removeLayer(_takusenInfoMarker); _takusenInfoMarker = null; }
}

function _flashTakusenMarker(lat, lon, youkaiId) {
  // 既存マーカーがロード済みなら CSS アニメも付与
  const el = youkaiMarkers[youkaiId]?.marker?.getElement?.();
  if (el) {
    el.classList.add('takusen-found');
    setTimeout(() => el.classList.remove('takusen-found'), 4000);
  }

  // パルス円（10回明滅後に持続円へ移行）
  const pulse = L.circle([lat, lon], {
    radius: 30, color: '#d4b96a', fillColor: '#d4b96a',
    fillOpacity: 0.45, opacity: 0.9, weight: 3,
  }).addTo(map);

  let tick = 0;
  const iv = setInterval(() => {
    tick++;
    pulse.setStyle({
      opacity:     tick % 2 === 0 ? 0.9 : 0.15,
      fillOpacity: tick % 2 === 0 ? 0.45 : 0.05,
    });
    if (tick >= 10) {
      clearInterval(iv);
      map.removeLayer(pulse);
      _showTakusenGlow(lat, lon);
    }
  }, 400);
}

function _checkPrayerProximity(lat, lon) {
  if (!currentRole) return;
  const faction = ROLE_INFO[currentRole]?.faction;
  if (!faction) return;

  for (const p of _kitoshiPrayersData) {
    if (p.is_own) continue;
    if (_receivedPrayerIds.has(p.prayer_id)) continue;
    const d = distanceMeters(lat, lon, p.lat, p.lon);
    if (d <= 40) {
      _receivedPrayerIds.add(p.prayer_id);
      _applyPrayerEffect(p.owner_ref, p.prayer_id, faction);
    }
  }
}

// ---- 妖術師: 妖術 ------------------------------------------
let _curseExpiresAt  = localStorage.getItem('curse_expires_at') ?? null;
let _lastCleanseTry  = 0;

function _updateCurseHUD() {
  const active = _curseExpiresAt && new Date(_curseExpiresAt) > new Date();
  const badge  = document.getElementById('curse-badge');
  if (badge) badge.style.display = active ? '' : 'none';
}

async function activateNoroi(youkaiId) {
  const res = await apiPost('/skill/yojutsushi/noroi', { deviceId: DEVICE_ID, youkaiId });
  if (!res.ok) {
    if (res.status === 402) showToast(`術力不足（必要: ${res.data?.required ?? 15}）`);
    else if (res.status === 403) showToast('妖術師のみ使用可能');
    else if (res.status === 409) showToast('解除済みの妖怪にのみ妖術を施せます');
    else showToast('妖術失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  showSkillResult('妖 術', `憑依を施した。\n\nこの妖怪を封印した払い手は\n24時間、術力が全消費される。\n\n術力残: ${res.data.jutsuriyoku}`);
  if (_activeSkillId) openCollection(_activeSkillId);
}

// ---- 妖術師: 召喚術 ------------------------------------------
let _shoujutsuSummonId   = null;
let _shoujutsuMode       = false;
let _shoujutsuTimerInterval = null;

function selectShoujutsuSummon(youkaiId) {
  _shoujutsuSummonId = youkaiId;
  closeCollection();
  _shoujutsuMode = true;
  showToast('召喚術: 地図上の目標妖怪をタップしてください\n（射程 = 所持妖怪数 × 10m）');
  // オーバーレイ表示
  const ov = document.getElementById('shoujutsu-overlay');
  if (ov) ov.style.display = 'flex';
}

function cancelShoujutsuMode() {
  _shoujutsuMode = false;
  _shoujutsuSummonId = null;
  const ov = document.getElementById('shoujutsu-overlay');
  if (ov) ov.style.display = 'none';
}

async function launchShoujutsu(targetYoukaiId) {
  if (!_shoujutsuSummonId || !state.playerPos) return;
  cancelShoujutsuMode();
  showToast('召喚術を発動中…');
  const res = await apiPost('/skill/yojutsushi/shoujutsu', {
    deviceId:         DEVICE_ID,
    summonedYoukaiId: _shoujutsuSummonId,
    targetYoukaiId,
    userLat: state.playerPos.lat,
    userLon: state.playerPos.lon,
  });
  if (!res.ok) {
    if (res.status === 402) showToast(`術力不足（必要: 20）`);
    else if (res.status === 403) {
      const d = res.data;
      if (d?.range_m != null) showToast(`射程外（距離${Math.round(d.distance_m)}m / 射程${d.range_m}m）\n所持妖怪を増やすと射程が伸びます`);
      else showToast('妖術師のみ使用可能');
    }
    else if (res.status === 409) showToast('すでに召喚中の妖怪がいます');
    else showToast('召喚術失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  const d = res.data;
  showToast(`妖怪を召喚しました。\n${d.flight_minutes}分後に到達します`);
  _startShoujutsuTimer();
}

async function _startShoujutsuTimer() {
  if (_shoujutsuTimerInterval) clearInterval(_shoujutsuTimerInterval);
  _shoujutsuTimerInterval = setInterval(async () => {
    const listRes = await apiGet(`/skill/yojutsushi/shoujutsu?deviceId=${encodeURIComponent(DEVICE_ID)}`).catch(() => null);
    if (!listRes) return;
    for (const item of (listRes.summons ?? [])) {
      if (new Date(item.arrives_at) <= new Date()) {
        const arrRes = await apiPost('/skill/yojutsushi/shoujutsu/arrive', {
          deviceId: DEVICE_ID, shoujutsuId: item.shoujutsu_id,
        });
        if (arrRes.ok) {
          clearInterval(_shoujutsuTimerInterval);
          _shoujutsuTimerInterval = null;
          if (arrRes.data.sealed) {
            showSkillResult('召 喚 術', `召喚した妖怪が封印を完了！\n（EXP +${arrRes.data.exp_gained}）`);
            const entry = youkaiMarkers[arrRes.data.target_youkai_id];
            if (entry) refreshMarker(arrRes.data.target_youkai_id);
          } else if (arrRes.data.success) {
            showToast(`召喚術: 封印進行中（${arrRes.data.progress}/${arrRes.data.required}）`);
          } else {
            showToast(`召喚術: ${arrRes.data.reason === 'already_captured' ? 'すでに封印済みでした' : '到達しました'}`);
          }
        }
      }
    }
    if (!(listRes.summons?.length)) {
      clearInterval(_shoujutsuTimerInterval);
      _shoujutsuTimerInterval = null;
    }
  }, 10000);
}

// ---- 妖術師: 百鬼夜行 ----------------------------------------
async function activateHyakkiYagyo() {
  if (!state.playerPos) { showToast('現在地が取得できません'); return; }
  if (!confirm('百鬼夜行を発動しますか？（術力50消費）')) return;
  showToast('百鬼夜行 発動中…');
  const res = await apiPost('/skill/yojutsushi/hyakki-yagyo', {
    deviceId: DEVICE_ID, userLat: state.playerPos.lat, userLon: state.playerPos.lon,
  });
  if (!res.ok) {
    if (res.status === 402) showToast(`術力不足（必要: 50）`);
    else if (res.status === 403) showToast(res.data?.error === 'SS rank required' ? 'SSランク限定スキルです' : '妖術師のみ使用可能');
    else if (res.status === 400) showToast('解除済み妖怪がいないため射程がありません');
    else showToast('百鬼夜行失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  const d = res.data;
  _animateHyakkiYagyo(state.playerPos.lat, state.playerPos.lon, d.range_m, d.results ?? []);
  showSkillResult(
    '百 鬼 夜 行',
    `百鬼夜行が${d.range_m.toLocaleString()}mの範囲を席巻した。\n\n影響: ${d.affected}体 / 封印: ${d.sealed_count}体\nEXP +${d.exp_gained}\n\n術力残: ${d.jutsuriyoku}`,
  );
}

function _animateHyakkiYagyo(lat, lon, rangeM, results) {
  const duration = Math.max(2000, Math.min(5000, rangeM / 50));
  const ring = L.circle([lat, lon], {
    radius: 0, color: '#6a0dad', fillColor: '#9b2eff',
    fillOpacity: 0.08, opacity: 0.8, weight: 3, interactive: false,
  }).addTo(map);

  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    ring.setRadius(t * rangeM);
    ring.setStyle({ opacity: 0.8 * (1 - t * 0.6) });
    if (t < 1) {
      requestAnimationFrame(tick);
    } else {
      setTimeout(() => map.removeLayer(ring), 800);
      // 影響を受けた妖怪にフラッシュ
      results.forEach((r) => {
        const entry = youkaiMarkers[r.youkai_id];
        if (!entry) return;
        const el = entry.marker?.getElement?.();
        if (el) {
          el.classList.add('hyakki-hit');
          setTimeout(() => el.classList.remove('hyakki-hit'), 2000);
        }
      });
    }
  };
  requestAnimationFrame(tick);
}

async function _checkCleanse(lat, lon) {
  if (!_curseExpiresAt || new Date(_curseExpiresAt) <= new Date()) return;
  if (Date.now() - _lastCleanseTry < 15000) return;
  _lastCleanseTry = Date.now();

  const res = await apiPost('/skill/cleanse', { deviceId: DEVICE_ID, userLat: lat, userLon: lon });
  if (res.ok && res.data?.cleansed) {
    _curseExpiresAt = null;
    localStorage.removeItem('curse_expires_at');
    _updateCurseHUD();
    showToast('🕊️ 憑依が解けた');
  }
}

async function _applyPrayerEffect(ownerRef, prayerId, faction) {
  const res = await apiPost('/skill/kitoshi/prayer/receive', {
    deviceId:        DEVICE_ID,
    owner_ref:       ownerRef,
    prayer_id:       prayerId,
    faction,
  });
  if (!res.ok) return;
  const mod = res.data.modifier;
  if (mod === -1) showToast('🙏 祈りの加護を受けた\n封印試行回数 -1（2時間）');
  else            showToast('🙏 祈りの逆風を受けた\n封印試行回数 +1（2時間）');
}

// ---- 山伏: 石積み ------------------------------------------
let _yamabushiStoneLayers = [];

async function _loadYamabushiStones() {
  const data = await apiGet(`/skill/yamabushi/stones?deviceId=${encodeURIComponent(DEVICE_ID)}`).catch(() => null);
  if (!data || !map) return;

  _yamabushiStoneLayers.forEach((l) => map.removeLayer(l));
  _yamabushiStoneLayers = [];

  // 座標ごとに石をグループ化
  const posMap = new Map();
  for (const s of (data.stones ?? []).filter((st) => _okCoord(st.lat, st.lon))) {
    const key = `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`;
    if (!posMap.has(key)) posMap.set(key, { lat: s.lat, lon: s.lon, stones: [] });
    posMap.get(key).stones.push(s);
  }

  posMap.forEach(({ lat, lon, stones }) => {
    const count = stones.length;
    const icon = L.divIcon({
      className: '',
      html: count > 1
        ? `<div class="marker-yamabushi-wrap"><img src="assets/images/markers/yamabushi-stone-stack.webp" class="marker-img marker-yamabushi" alt="石積み"><span class="marker-yamabushi-count">${count}</span></div>`
        : `<img src="assets/images/markers/yamabushi-stone.webp" class="marker-img marker-yamabushi" alt="石積み">`,
      iconSize:   [44, 48],
      iconAnchor: [22, 44],
    });

    // サーバーから来た値を HTML 文字列に埋め込まず、DOM で組み立てる（inline onclick も使わない）。
    // 他人の端末IDは API が返さないので、持ち主は「あなた」か「旅の山伏」とだけ表示する。
    const popupEl = document.createElement('div');
    popupEl.style.cssText = 'min-width:150px;max-width:220px;';
    for (const s of stones) {
      const row = document.createElement('div');
      row.style.cssText = 'margin:5px 0;font-size:11px;padding:5px 6px;border:1px solid #eee;border-radius:4px;';

      const who = document.createElement('span');
      who.style.cssText = 'color:#888;font-size:10px;';
      who.textContent = s.is_own ? 'あなたの石' : '旅の山伏';
      row.appendChild(who);

      if (s.message) {
        const msg = document.createElement('div');
        msg.style.cssText = 'color:#444;margin-top:2px;';
        msg.textContent = s.message;
        row.appendChild(msg);
      }

      const actions = document.createElement('div');
      actions.style.marginTop = '4px';
      const col = s.liked_by_me ? '#e44' : '#aaa';
      const likeBtn = document.createElement('button');
      likeBtn.style.cssText = `font-size:11px;padding:2px 8px;cursor:pointer;color:${col};border:1px solid ${col};background:none;border-radius:3px;`;
      likeBtn.textContent = `${s.liked_by_me ? '♥' : '♡'} ${Number(s.like_count) || 0}`;
      likeBtn.addEventListener('click', () => likeYamabushiStone(s.owner_ref, s.stone_id, s.liked_by_me ? 'unlike' : 'like'));
      actions.appendChild(likeBtn);
      if (s.is_own) {
        const delBtn = document.createElement('button');
        delBtn.style.cssText = 'font-size:10px;padding:2px 6px;cursor:pointer;color:#c44;border:1px solid #c44;background:none;border-radius:3px;margin-left:4px;';
        delBtn.textContent = '削除';
        delBtn.addEventListener('click', () => deleteYamabushiStone(s.stone_id));
        actions.appendChild(delBtn);
      }
      row.appendChild(actions);
      popupEl.appendChild(row);
    }

    const layer = L.marker([lat, lon], { icon, zIndexOffset: -100 }).bindPopup(popupEl);
    layer.addTo(map);
    _yamabushiStoneLayers.push(layer);
  });
}

async function activateYamabushiStone() {
  if (!state.playerPos) { showToast('現在地が取得できません'); return; }
  const pos = { lat: state.playerPos.lat, lon: state.playerPos.lon };
  openStoneMessageModal(async (message) => {
    showToast('石を積んでいます…');
    const body = { deviceId: DEVICE_ID, userLat: pos.lat, userLon: pos.lon };
    if (message) body.message = message;
    const res = await apiPost('/skill/yamabushi/stone', body);
    if (!res.ok) {
      if (res.status === 402) {
        const cur = res.data?.current ?? 0;
        showToast(`術力不足（${cur}/5）— 回復後に試みよ`);
        _jutsu.current = cur;
        _renderJutsuHUD();
      } else {
        showToast('石積み失敗: ' + (res.data?.error ?? 'エラー'));
      }
      return;
    }
    _jutsu.current = res.data.jutsuriyoku;
    _jutsu.max     = res.data.jutsuriyoku_max;
    _renderJutsuHUD();
    showToast(`石を積みました。術力残: ${res.data.jutsuriyoku}`);
    await _loadYamabushiStones();
  });
}

async function likeYamabushiStone(ownerRef, stoneId, action) {
  const res = await apiPost('/skill/yamabushi/stone/like', {
    deviceId:  DEVICE_ID,
    owner_ref: ownerRef,
    stone_id:  stoneId,
    action,
  });
  if (!res.ok) {
    showToast('いいね失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  await _loadYamabushiStones();
}

async function deleteYamabushiStone(stoneId) {
  if (!confirm('この石を削除しますか？')) return;
  const res = await apiPost('/skill/yamabushi/stone/delete', {
    deviceId: DEVICE_ID,
    stone_id: stoneId,
  });
  if (!res.ok) {
    showToast('削除失敗: ' + (res.data?.error ?? 'エラー'));
    return;
  }
  showToast('石を削除しました');
  await _loadYamabushiStones();
}

// ---- 山伏: 踏破視覚化 --------------------------------------
async function _getCurrentPrefecture() {
  const pos = state.playerPos;
  if (!pos) return null;
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${pos.lat}&lon=${pos.lon}&format=json&accept-language=ja`,
      { headers: { 'User-Agent': 'YokaiCollection/1.0' } }
    );
    const d = await r.json();
    return d.address?.state ?? d.address?.province ?? null;
  } catch {
    return null;
  }
}

async function activateYamabushiTraversal() {
  if (currentRole !== 'yamabushi') return;
  showToast('踏破率を計算中…');
  playSkillFlash('yamabushi_traversal');

  const [res, currentPref] = await Promise.all([
    apiGet(`/skill/yamabushi/traversal?deviceId=${encodeURIComponent(DEVICE_ID)}`).catch(() => null),
    _getCurrentPrefecture(),
  ]);
  if (!res) { showToast('踏破視覚化に失敗しました'); return; }

  const { prefectures, overall_pct, bonus } = res;

  // 現在地の都道府県を先頭に固定、残りは踏破率順
  const sorted = currentPref
    ? [...prefectures.filter(p => p.name === currentPref), ...prefectures.filter(p => p.name !== currentPref)]
    : prefectures;

  let rows = '';
  for (const p of sorted) {
    const isCurrent = currentPref && p.name === currentPref;
    const bar = '■'.repeat(Math.round(p.rate_pct / 10)) + '□'.repeat(10 - Math.round(p.rate_pct / 10));
    rows += `<div class="traversal-row${isCurrent ? ' traversal-current' : ''}">
      <span class="traversal-region">${p.name}${isCurrent ? ' ◀' : ''}</span>
      <span class="traversal-bar">${bar}</span>
      <span class="traversal-pct">${p.rate_pct}%</span>
      <span class="traversal-count">${p.sealed}/${p.total}</span>
    </div>`;
  }

  const bonusLine = `全国踏破率 ${overall_pct}% → 封印ボーナス -${bonus}`;

  const overlay = document.getElementById('skill-result-overlay');
  document.getElementById('skill-result-title').textContent = '踏 破 視 覚 化';
  document.getElementById('skill-result-body').innerHTML =
    `<div style="text-align:center;margin-bottom:10px;color:var(--gold);font-size:13px;">${bonusLine}</div>` +
    `<div class="traversal-list">${rows}</div>`;
  overlay.style.display = 'flex';
}

// 全 const/関数が定義された後でスキルUIを初期化
_initSkillUI();
