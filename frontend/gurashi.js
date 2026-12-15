/* ============================================================
 * 妖怪ぐらし（ひろば）との行き来（docs/gurashi.md）
 *   ・横のメニューの「ひろば」から妖怪ぐらしへ（確かめる窓を出してから移る）
 *   ・妖怪ぐらしから戻ってきたとき（?from=gurashi）は「おかえり」。&open=shop なら妖怪屋の「品を買う」を開く
 * shop.js（_goodsDialog）・story.js（openShop）の後に読み込む。
 * ============================================================ */

// 妖怪ぐらし側は ?from=collection で、妖怪屋の店先（路地）に着き、店主が迎える。
// 共通ログイン画面でログインしている人には &login=1 を付ける。共通ログイン画面にログイン中の印が残っているので、
// 妖怪ぐらしでもログインしたまま入れる。今までの窓でログインした人（学術モードの画面など）には付けない
// （印が無いので、妖怪ぐらしでログイン画面が出てしまうため）。docs/account.md §3.6
const GURASHI_URL = 'https://gurashi.youkai-collection.jp/?from=collection';
const _gurashiUrl = () => GURASHI_URL + (typeof acHostedLogin === 'function' && acHostedLogin() ? '&login=1' : '');

function openGurashi() {
  _goodsDialog({
    title: '妖 怪 ぐ ら し へ',
    lead: '妖怪を集める人どうしが出会う、ひろば。足湯に並んで座ったり、鬼ごっこをしたり、絵馬を書いたりできる。',
    note: '妖怪屋の暖簾をくぐれば、いつでもここに戻れる。',
    okLabel: 'ひ ろ ば へ 行 く',
    cancelLabel: 'ま た こ ん ど',
    onOk: () => { location.href = _gurashiUrl(); },
  });
}

// 妖怪ぐらしから戻ってきた。読んだら URL から消す（読み込み直しで、また出さないように）
(function gurashiArrival() {
  const q = new URLSearchParams(location.search);
  if (q.get('from') !== 'gurashi') return;
  const shop = q.get('open') === 'shop';
  q.delete('from');
  q.delete('open');
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  window.addEventListener('DOMContentLoaded', () => {
    // はじめての人（まだ職業を選んでいない人）は、いつもの始まりのまま
    if (!currentRole) return;
    setTimeout(() => {
      showToast('妖怪ぐらしから、おかえり', 2600);
      // 物語の場面が出ているときは、店を重ねない
      if (shop && !document.querySelector('.story-overlay.show')) openShop('goods');
    }, 900);
  });
})();
