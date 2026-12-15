# 妖怪ぐらし（ひろば）との行き来

妖怪ぐらし（`https://gurashi.youkai-collection.jp/`）は、妖怪コレクションの姉妹作のブラウザゲーム。妖怪コレクションが「ひとりで集める」場所なら、妖怪ぐらしは「集めた人どうしが出会う」ひろば。くわしい設計は youkai-life リポジトリの `docs/decisions.md`。

## 行き方（2026-12-15）

- 横のメニューに「ひろば」（提灯の絵、`assets/images/nav/gurashi.webp`）。押すと確かめる窓を出し、「ひろばへ行く」で妖怪ぐらしへ移る。中身は `frontend/gurashi.js`。
- 行き先は `https://gurashi.youkai-collection.jp/?from=collection`。妖怪ぐらしでは妖怪屋の店先（路地）に着き、店主が「妖怪コレクションから来たね」と迎える。
- 共通ログイン画面（Cognito のマネージドログイン、`youkaiya.auth.ap-northeast-1.amazoncognito.com`）でログインしている人には `&login=1` を付ける。妖怪ぐらしでもログインしたまま入れる（account.md §3.6）。今までの窓でログインした人には付けない（妖怪ぐらしでログイン画面が出てしまうため）。

## 戻り方

- 妖怪ぐらしの妖怪屋の暖簾などから `https://www.youkai-collection.jp/?from=gurashi` に戻る。「妖怪ぐらしから、おかえり」と出す。
- `&open=shop` が付いていれば、妖怪屋の「品を買う」を開く（妖怪ぐらしの店の窓から「妖怪コレクションの店へ」を押したとき）。
- はじめての人（まだ職業を選んでいない人）と、物語の場面が出ているときは、店を開かない。
- `from` と `open` は読んだら URL から消す。
