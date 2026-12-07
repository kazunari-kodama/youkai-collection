# 禍工（まがく）── 第三勢力

人が捨て、壊し、気にも留めなかったものが、語られなくなった土地に溜まって形をとった「人の悪意の写し」。妖怪ではない。

- 祓い手＝人の良心、招き手＝自然の抗い。どちらにとっても同じ相手で、**封印も契約もせず退治する**。
- 陣営どうしの善悪は描かない（世界観バイブル 7-4）。禍工は、陣営の外にある純粋な悪意として描く。「倒す」「殺す」は使わず「退治」「祓う」「鎮める」。

## 1. しくみ

| 項目 | 値 | 置き場所 |
|---|---|---|
| 出現 | 47都道府県に1体ずつ。県の栄えた場所（`MAGAKU_PREFS.points`）から 1.2km 以内のどこか | `backend/src/config/magaku.ts` |
| 穢れの範囲 | 半径 35km。範囲が重なれば一番近い禍工の効果だけ | 同上 `MAGAKU.RADIUS_M` |
| 穢れ値 | 100。全員で共有して削る | `MAX_HP` |
| 退治の一撃 | 術力20（穢れ「cost」の中では30）。範囲内どこからでも1、禍工の1km以内なら3 | `ATTACK_COST` `NEAR_M` `NEAR_DAMAGE` |
| 回数 | 1人1日5回（日本時間）。どの禍工に使っても合計で5回 | `DAILY_HITS` |
| 報酬 | 一撃ごとに 削った量×2 の経験値。退治されると関わった全員に +20、とどめ「禍断ち」、一番多く削った人「穢れ払いの要」の称号 | `EXP_PER_DAMAGE` `DEFEAT_EXP` `TITLE_*` |
| 復活 | 退治から7日後、同じ県の別の場所に、前と違う禍工として | `RESPAWN_DAYS` |

### 穢れの効果（禍工ごとに1つ）

| 効果 | 中身 | 効く場所 |
|---|---|---|
| regen | 術力の回復が半分 | `lib/jutsuriyoku.ts` の `calcCurrentJutsu` |
| cost | 術に使う術力が1.5倍（退治の一撃も） | 同 `deductJutsu` |
| trials | 封印・契約に要る回数 +1（催しの限定妖怪には効かない） | `handlers/captureYoukai.ts` |

術力の計算は位置を知らないので、位置を受け取ったとき（`GET /spawns`・`GET /magaku`・封印・契約・退治）に `recordMagakuZone` がプロフィールへ `magaku_debuff` / `magaku_until`（30分）を書き、術力の計算はそれを見る。範囲を出ると次に位置を送ったときに消える。

## 2. 10体

| id | 名 | 読み | 映すもの | 効果 |
|---|---|---|---|---|
| dongara | 呑殻 | どんがら | 海を埋める使い捨ての殻 | regen |
| susu_usobuki | 煤嘯 | すすうそぶき | 空を濁す煤と排気 | regen |
| oridoro | 澱泥 | おりどろ | 川底に沈む濁り | regen |
| karimukuro | 刈骸 | かりむくろ | 削られた山と森の骸 | trials |
| fuyatou | 不夜灯 | ふやとう | 夜を奪う消えない灯 | trials |
| mubougun | 無貌群 | むぼうぐん | 顔のない無関心の群れ | trials |
| enjoumushi | 炎上蟲 | えんじょうむし | 画面から湧く悪意 | cost |
| sensute | 千捨 | せんすて | 使い捨てられた物の山 | cost |
| shakushin | 灼蜃 | しゃくしん | 焼けた舗道の陽炎 | cost |
| suikinbiru | 吸金蛭 | すいきんびる | 奪い続ける強欲 | cost |

由来の文は `config/magaku.ts` の `lore`。絵は生成AI（GPT Image）で作り、画像配信のバケット `youkai-collection-images/magaku/<id>.webp`（768px）・`<id>_thumb.webp`（200px）・`sigil.webp`（地図の印、歪んだ歯車に一つ目）に置いている（リポジトリには入れていない）。

## 3. データ

- `youkai-magaku`（`pref`）: 県ごとのいまの禍工。`gen` は出現の回数。`hp`・`defeated_at`・`respawn_at`・`last_hit_by`
- `youkai-magaku-hits`（`boss` = `pref#gen`, `deviceId`）: 1体ごとの削った量（`damage`・`hits`・`faction`）
- 出現・復活は定期実行を使わず、`loadMagaku()` が読むときに済ませる（`gen` の条件付き書き込みで1回だけ進む）

## 4. API

| メソッド | パス | 用途 |
|---|---|---|
| GET | `/magaku?deviceId=[&lat=&lng=]` | 全県の禍工・ルール・今日の回数。位置があれば穢れを記録し `zone` を返す |
| POST | `/magaku/attack` | `{deviceId, pref, lat, lng, faction, job}`。断る理由は `OUT_OF_RANGE`(403)・`DAILY_LIMIT`(429)・`NOT_ENOUGH_JUTSU`(402)・`DEFEATED`(409) |

## 5. 画面（`frontend/magaku.js`）

- 地図の専用の層に、穢れの範囲を黒紫の瘴気（中心ほど濃い放射状の濃淡）で塗る。広域（ズーム10以下）では縁を煙のように崩す SVG フィルタをかけ、日本全体を見ると穢れた県がわかる
- 印は人魂ではなく歪んだ歯車に一つ目。下に穢れ値の帯。退治されると灰色になり、瘴気が消える
- 穢れの中にいると、画面上部に「穢れ：○○ ― 効果」を出す（押すと退治の画面）
- 退治の画面：絵・由来・穢れ値・距離・「祓う」（祓い手）／「鎮める」（招き手）
