# 妖怪屋のアカウント（event.youkaiya.jp と共有）

状態：**フェーズ1 実装済み（2026-12-10）／フェーズ2（メール確認）は SES 待ち**

妖怪コレクションのログインを、催事予約サイト event.youkaiya.jp（リポジトリ yokai-event）と同じ Cognito ユーザープールにした。
同じメールアドレスとパスワードで、催事予約・妖怪コレクション・妖怪ぐらしにログインできる。

関連：[shop.md](shop.md)（店の品はこのアカウントに紐づける）、yokai-event の `infra/lib/auth-stack.ts`・`docs/deploy-prod.md`。

---

## 1. 決めたこと（2026-12-10）

| 論点 | 決定 |
|---|---|
| どちらのプールに寄せるか | **event のプール（`ap-northeast-1_CAug8JqiF`）**。event は本番で数百人・予約やチケットが `sub` に結びついている。妖怪コレクションのプールは3人（試験・招待）だけだった |
| `admin` グループの衝突 | **妖怪コレクション側を `yc_admin` に改名**。event の `admin`（催事の管理者）に妖怪コレクションのデバッグ権限を与えない |
| メール確認 | **SES のドメイン認証を済ませ、メール確認を入れる**（フェーズ2） |
| 時期 | 妖怪コレクションのリリース（2027年1月中旬）に間に合わせるため、すぐ対応 |
| 規約・プライバシーポリシー | 両方のサイトに「妖怪屋のアカウントは各サービスで共通」と書く |

## 2. しくみ

- **プールの持ち主は yokai-event（CDK の `youkai-event-prod-auth`）。** 妖怪コレクションの SAM はプールを作らず、パラメータ `SharedUserPoolId` / `SharedUserPoolArn` / `SharedUserPoolClientId` で参照する。
- **クライアントは分ける。**
  - event の SPA：`youkai-event-prod-spa`（`1gkho5lvj9s5m447bj30l7hjp6`）
  - 妖怪コレクション：`youkai-collection-prod-spa`（`69d8l7kr2s2bv6js49jkjfuir9`）。SRP・ID/アクセス 1時間・リフレッシュ 365日。
  - event の API は `jwtAudience` を event の SPA に絞っているので、妖怪コレクションのトークンでは event の API を呼べない（逆も、妖怪コレクションの ownerGuard が `clientId` を確かめる）。
- **グループ**（同じプールに同居）

  | グループ | 使うサービス | 意味 |
  |---|---|---|
  | `admin` / `staff` / `aratame` / `yougyoushi` | event | 催事の管理・受付など |
  | `premium` | 妖怪コレクション | 買切（学術モード）。Stripe の Webhook が付ける |
  | `yc_admin` | 妖怪コレクション | ゲームのデバッグモード・術力回復 |

- **ログインはサイトごと。** トークンはサイト（ドメイン）ごとの localStorage にあるので、片方でログインしても、もう片方では改めてログインする。一度のログインで全部に入れる形（共通のログイン画面 `auth.youkaiya.jp`＋Hosted UI）は、event の「フェーズ2（Google/LINE ログイン）」と合わせて作る。
- **個人情報は共有しない。** 氏名・電話などは event の `youkai-users-prod` にある。妖怪コレクションが受け取るのは ID トークンのメールアドレスと `sub` だけ。
- 妖怪コレクション側で `sub` に結びつくもの：`youkai-account-links`（連携）、`youkai-premium-invites`（招待の名簿）、これから作る `youkai-shop-owned`（店の持ち物）。

## 3. 移し替え（2026-12-10 実施）

旧プール `ap-northeast-1_jD05QlqAD` の3人：

| 人 | 共有プール | 対応 |
|---|---|---|
| 代表（premium・admin・連携あり） | 登録済み | `premium`・`yc_admin` を付け、`youkai-account-links` の `sub#` 行と `player#` 行を新しい `sub` に付け替えた（旧 `sub` は `migrated_from` に残した） |
| 一般の登録者（グループなし・連携なし） | 登録済み | 対応不要 |
| 試験用（`test-premium@…`） | 未登録 | 移さない。必要になったら共有プールで作り直す |

- 旧プール（SAM の `YokaiUserPool`）は `DeletionPolicy: Retain` を付けて残してある。中身を確かめたら、テンプレートから外してコンソールで消す。
- 旧プールのトークンを持っている端末は、ゲームが読み込むときに捨てる（`app.js` の `_isSharedPoolToken`）。もう一度ログインすれば新しいプールのトークンになる。

## 4. フェーズ2：メール確認（SES）

event の本番は、登録の多い日に Cognito 標準メール（50通/日）の上限を超えないよう、**登録を自動確認**している（PreSignUp トリガー）。このため他人のメールアドレスでも登録でき、アドレスの先取りも防げない。店の品や記録を預かるアカウントにするので、メール確認を入れる。

手順：

1. **SES のドメイン認証（youkaiya.jp）** — DKIM の CNAME 3件を、さくらインターネットの DNS に足す。今のドメイン ID は 72 時間以内に CNAME が見つからず `FAILED` になっているので、DKIM を作り直して新しい値を出してから登録する。【DNS の登録は人の作業】
2. **SES の本番アクセス申請**（今はサンドボックス：認証済みの宛先にしか送れない・200通/日）。審査は 24 時間ほど。【申請は人が確認してから】
3. **ユーザープールの送信を SES に切り替える**（差出人 `noreply@youkaiya.jp`）。パスワード再設定メールの 50通/日 の上限も外れる。
4. **CustomMessage でサインアップの確認コードの文面を作る。** どのサイトから来たかで名義を変える（event＝逢魔ヶ関、妖怪コレクション＝妖怪屋）。妖怪コレクションは `signUp` / `forgotPassword` の `ClientMetadata` に `{ app: 'collection' }` を渡す。
5. **確認コードの画面** — 済み（2026-12-10、デプロイはフェーズ2で自動確認を外すときにまとめて）。event の Web は `/#/signup-confirm`（登録直後・未確認でログインしたとき・送り直し。氏名などは確認後のログインでサーバーに保存）。妖怪コレクションの academic.html は既存の画面に送り直しと、未確認ログイン時の誘導を足した。どちらも `ClientMetadata` を付ける（妖怪コレクションは `{ app: 'collection' }`）。
6. **自動確認を外す**（`-c autoConfirmSignup=false` で `youkai-event-prod-auth` をデプロイ）。
7. 自動確認の間に登録された人（メール未確認）の扱い：ログインはそのまま通す。購入・連携の前にメール確認を求めるかは、5・6 のあとに決める。

## 5. 残っていること

- フェーズ2（上の 1〜7）。
- event の Web の規約・プライバシーポリシーに、共通アカウントの一文を足す。
- 妖怪ぐらし（youkai-life）のログインは、このプール1つに向ける（2つのプールに対応する予定だったのをやめる）。
- 妖怪コレクションに「パスワードを忘れた方」の画面が無い。共有アカウントになったので、event の `/#/password-reset` へ案内するか、同じ画面を作る。
