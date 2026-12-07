/* ============================================================
 * 作者確認モード（イラストレーター専用の確認リンク）
 *  ?preview=<token> で開くと、その作者の妖怪だけを、現地に行かずに確かめられる。
 *  地図の場所・出会いの画面（演出つき）・図鑑の詳細・写真の画面。記録は付かない。
 *  リンクの発行は backend/scripts/create-artist-preview.mjs、API は GET /preview/artist。
 * ============================================================ */

const _pv = { token: null, artist: '', works: [], el: null, open: true };
const PREVIEW_KEY = 'yk_preview_token';

function _pvH(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const _pvIsWork = (id) => _pv.works.some((w) => w.id === id);

async function previewInit() {
  const qs = new URLSearchParams(location.search);
  const fromUrl = qs.get('preview');
  if (fromUrl) {
    sessionStorage.setItem(PREVIEW_KEY, fromUrl);
    qs.delete('preview');
    history.replaceState(null, '', location.pathname + (qs.toString() ? `?${qs}` : ''));
  }
  _pv.token = fromUrl || sessionStorage.getItem(PREVIEW_KEY);
  if (!_pv.token) return;
  try {
    const d = await apiGet(`/preview/artist?token=${encodeURIComponent(_pv.token)}`);
    _pv.artist = d.artist;
    _pv.works = d.works || [];
  } catch {
    sessionStorage.removeItem(PREVIEW_KEY);
    showToast('確認リンクが無効です（期限切れか、打ち間違い）', 4000);
    return;
  }
  _pvRender();
}

function _pvRender() {
  _pv.el?.remove();
  const el = _pvH('div', 'pv-panel' + (_pv.open ? '' : ' closed'));
  const head = _pvH('button', 'pv-head');
  head.type = 'button';
  head.append(_pvH('span', 'pv-badge', '作者確認モード'), _pvH('span', 'pv-artist', `${_pv.artist} さんの妖怪（${_pv.works.length}体）`), _pvH('span', 'pv-toggle', _pv.open ? '▾' : '▴'));
  head.addEventListener('click', () => { _pv.open = !_pv.open; _pvRender(); });
  el.appendChild(head);

  if (_pv.open) {
    el.appendChild(_pvH('div', 'pv-note', '現地に行かなくても、ゲームでの見え方を確かめられます。ここで開いても図鑑には入りません。'));
    const list = _pvH('div', 'pv-list');
    for (const w of _pv.works) {
      const card = _pvH('div', 'pv-card');
      const img = _pvH('img', 'pv-thumb');
      img.src = w.thumb_url || w.camera_url || '';
      img.alt = '';
      img.onerror = () => { if (w.camera_url && img.src !== w.camera_url) img.src = w.camera_url; };
      const info = _pvH('div', 'pv-info');
      info.append(_pvH('div', 'pv-name', w.name), _pvH('div', 'pv-place', w.place || ''));
      const btns = _pvH('div', 'pv-btns');
      const mk = (label, fn) => { const b = _pvH('button', 'pv-btn', label); b.type = 'button'; b.addEventListener('click', fn); btns.appendChild(b); };
      if (w.lat != null && w.lon != null) mk('地図の場所', () => _pvFly(w));
      mk('出会いの画面', () => _pvEncounter(w));
      mk('図鑑の詳細', () => showDetail(w.id));
      if (w.camera_url) mk('写真を撮る', () => _pvCamera(w));
      card.append(img, info, btns);
      list.appendChild(card);
    }
    el.appendChild(list);
  }
  document.body.appendChild(el);
  _pv.el = el;
}

function _pvFly(w) {
  _pv.open = false;
  _pvRender();
  map.flyTo([w.lat, w.lon], 17);
  showToast(`${w.name}の棲み処（${w.place}）`, 3000);
}

/** 出会いの画面。封じる・契るボタンは演出だけ見せて、記録は付けない（confirmCapture の上書きで止める） */
async function _pvEncounter(w) {
  await triggerUnseal(w.id);
  const btn = document.getElementById('btn-confirm-capture');
  if (btn) btn.textContent = currentFaction === 'supernatural' ? '契 り の 演 出 を 見 る' : '封 印 の 演 出 を 見 る';
}

async function _pvCamera(w) {
  await showDetail(w.id);
  closeDetail();
  openCamera();
}

// 確認中の妖怪は、封じる・契るを押しても演出だけ再生する
if (typeof confirmCapture === 'function') {
  const _pvOrigConfirm = confirmCapture;
  confirmCapture = async function () {
    if (_pv.token && state.pendingUnseal && _pvIsWork(state.pendingUnseal.id)) {
      const isSup = currentFaction === 'supernatural';
      const detail = state.pendingUnseal;
      _playSealAnimation(isSup);
      if (typeof playCaptureFlash === 'function') playCaptureFlash(isSup);
      await new Promise((r) => setTimeout(r, 1500));
      closeUnseal();
      if (typeof showCaptureReveal === 'function') await showCaptureReveal(detail, isSup, { label: '【作者確認】' });
      showToast('作者確認モードなので、図鑑には入りません', 3000);
      return;
    }
    return _pvOrigConfirm();
  };
}

previewInit();
