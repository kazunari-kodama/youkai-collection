# 催し（場所と期間の決まったオリジナル物語）

特定の場所・期間だけ進む物語のしくみ。最初の催しは **松之山温泉「鏡ヶ池の雪女 ── 雪呼びの姫と眷属たち」**。2027年1月15日に公開し、3月31日まで松之山温泉で期間開催する（雪女まつり当日の2月13日が山場）。解放は500円。

## 1. しくみ

| 要素 | 置き場所 | 内容 |
|---|---|---|
| 催しの定義 | `backend/src/config/events.ts` | 会期・会場の範囲・値段の表示・立ち寄り所・結びの妖怪 |
| 限定妖怪 | `kodama_db`（CMS） | `rally_key` = 催しの `rallyKey`。各店の座標に置く。通常の地図・計算配置には出ない |
| 物語（依頼） | `backend/src/config/quests.ts`（`kind: 'event'`） | 解放した端末の依頼帳にだけ出る。同時受注数に数えない |
| 台本 | `frontend/story.js`（`yuki_*`） | 受注・報告・立ち寄りの場面 |
| 画面 | `frontend/events.js` | 催しの案内・解放・立ち寄り所の印・結びの妖怪の出現 |

### 遊び方の流れ

1. スタンプラリーの入口（または会場の QR `https://www.youkai-collection.jp/?event=yukionna2027`）から催しの画面を開く
2. **解放**：Stripe で決済（ログイン不要）か、引換コード。コードは手入力・アプリ内の「QRコードで読み取る」・スマホのカメラで券面の QR を読む（`?event=…&code=…` が開いて自動で解放）のどれでもよい
3. 解放すると、出だしの場面（`yuki_open`）→ 依頼帳。地図に限定妖怪（★）と立ち寄り所（◎）が出る
4. 立ち寄り所に近づくと自動で記録され、その場所の場面が流れる
5. 各店のそばで眷属を迎える（会場で待たせないよう、限定妖怪は1回で封印・契約が成立する）
6. 眷属をすべて集めると、結びの妖怪「雪呼びの姫」が現在地のそばに現れる（会場の範囲内ならどこでも）
7. 姫を迎えるとスタンプ帳が「完集達成」になり、受付で特典と引き換える

### 物語（5話）

| 依頼 | 題 | 目標 | 場面 |
|---|---|---|---|
| yuki_1 | 雪の便り | 立ち寄り所「湯の街」に立つ | 番が松之山からの便りを受け、手鏡を託す |
| yuki_2 | 先触れ | 雪太郎 | 行列の先触れ |
| yuki_3 | 湯気の献上 | つらら女房 | 湯気だけを分ける「湯の献上」 |
| yuki_4 | 雪解けの使い | 雪虫 | 姫の季節の終わりを知らせる子ら |
| yuki_5 | 雪呼び | 雪呼びの姫 | 手鏡に冬の空を映して姫を呼ぶ。報酬の称号「雪呼びの客」 |

- 目標の「集めた・立ち寄った」は記録から数えるので、受注前に集めた分も数える（歩く順番を問わない）。
- 立ち寄り所「凌雲閣『鏡の湯』」は依頼に関係しない寄り道（場面 `yuki_spot_kagami_no_yu` だけ）。座標を確かめられなかったので、いまは地図に出していない（`events.ts` に足せば出る）。
- 設定は冊子『鏡ヶ池の雪女』に合わせる。姫は京子の生まれ変わりではなく、京子の悲しみを映した鏡が生んだ別の存在。松山鏡の伝説そのものは書き換えない。
- 姫は番の手鏡に気づく。神子の章「鏡の声」と終章（番の正体）への小さな伏線。

### 國學院大學の飲み歩きチケットとの連動

- 飲み歩きチケットに、引換コード（`--label kokugakuin` で発行）を QR と文字で印字する。
- 購入者は QR をスマホのカメラで読むだけで解放される（手入力・アプリ内の QR 読み取りでも可）。
- 代金はチケット側で受け取る。妖怪屋への精算は、発行枚数か `youkai-event-codes` の使用数（`label = kokugakuin` かつ `device_id` あり）で数えられる。

### 解放と不正対策

- 解放は端末（deviceId）に結びつく。`youkai-event-passes` に記録。
- 決済のたびに **復元コード** を発行し、催しの画面に出す。機種変更・ブラウザ変更のときは、このコードを入力すると解放が移る。
- コードを別の端末で使うと解放が **移る**（前の端末からは外れる）。移せるのは1コード3回まで。グループでの使い回しを防ぐため。
- 限定妖怪・立ち寄りは、会期中かつ解放済みの端末だけが反応する（サーバーで判定）。位置はサーバーで距離を確かめる。

## 2. API

| メソッド | パス | 用途 |
|---|---|---|
| GET | `/events?deviceId=` | 案内中の催しと、解放・進み具合・立ち寄り所 |
| POST | `/events/checkout` | Stripe Checkout の URL を発行（`{deviceId, event_id}`） |
| POST | `/events/redeem` | 引換コード・復元コードで解放（`{deviceId, code}`） |
| POST | `/events/checkin` | 立ち寄りの記録（`{deviceId, event_id, spot_id, lat, lng}`） |
| GET | `/rally?key=&deviceId=` | 有料の催しは解放した端末にだけ返す。結びの妖怪は条件を満たすまで出さない |
| POST | `/billing/webhook` | `metadata.kind = 'event'` の決済で解放と復元コードの発行 |

## 3. 本番までにやること

| # | やること | 担当 | メモ |
|---|---|---|---|
| 1 | Stripe を合同会社妖怪屋の本番アカウントにつなぐ | 代表 | 金額はコードから渡す（`events.ts` の `priceYen`）ので、商品・価格の登録は不要。SSM の `secret-key`・`webhook-secret` を本番アカウントのものにし、Webhook（`/billing/webhook`、`checkout.session.completed`）を登録する |
| 2 | 参加店舗と座標を決める | 打合せ | 店ごとに眷属を1体。12/4 に仮の座標で登録済み（県道松之山温泉線沿い、ブラックシンボル〜滝見屋）：雪太郎＝白川屋、つらら女房＝鷹の湯、雪虫＝滝見屋。ほかの候補（野本旅館・ちとせ・柳家・日の出家・さか新・ふくずみ 等）は `scripts/data/yukionna2027-yokai.json` の `candidates`。座標は OpenStreetMap の位置。決まったら JSON を直して `--apply --force` |
| 3 | 限定妖怪を登録 | 妖怪屋 | 絵は作成済み（生成AI、`docs/art-direction/drafts/yuki_*.png`）。座標を `backend/scripts/data/yukionna2027-yokai.json` に入れて `node scripts/register-event-yokai.mjs yukionna2027 --apply`。会期前テストは `--placeholder` で会場の中心に仮置きできる。眷属を増やすときは JSON に足す（同じ `rally_key`） |
| 4 | 國學院大學の飲み歩きチケット用のコードを発行・印刷 | 妖怪屋 | `cd backend && node scripts/generate-event-codes.mjs yukionna2027 <枚数> --label kokugakuin`。CSV の `url` 列を QR に、`code` 列を券面に併記。受付販売分は `--label uketsuke`。CSV はお金と同じ扱い（コミットしない） |
| 5 | 会期前のテスト | 妖怪屋 | テスト端末の deviceId を SSM `/youkai-collection/events/testers`（カンマ区切り）に入れると、会期外でも遊べる |
| 6 | 公開日の確定 | 代表 | 1/15 公開・3/31 まで（`events.ts`）。公開日を変えるなら `visibleFrom` / `startsAt` を直す |
| 7 | 特定商取引法の表記 | 済 | `frontend/tokushoho.html`。所在地の番地・電話番号は「請求時に開示」としている。利用規約・催しの画面からリンク |
| 8 | 会場の QR・ポスター | 妖怪屋 | `?event=yukionna2027` を QR に |

## 4. 次の催しを足すとき

1. `events.ts` に定義を足す（`rallyKey`・会期・会場・立ち寄り所・結びの妖怪）
2. 限定妖怪を `kodama_db` に `rally_key` 付きで登録
3. `quests.ts` に `kind: 'event'`・`requires.event` の依頼を足し、目標は `collect`（限定妖怪）か `visit`（立ち寄り所）
4. `story.js` に台本、`events.js` の `EVENT_COPY` に案内文
5. 値段は `events.ts` の `priceYen` に書くだけ（Stripe 側の登録は不要）
