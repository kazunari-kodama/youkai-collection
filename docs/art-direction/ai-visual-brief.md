# 生成AIビジュアル指示書（キャラクター・妖怪屋）

妖怪コレクションの物語用ビジュアル（主人公6ロール、案内役、妖怪屋）を生成AIで作るための指示書。
どの生成ツールでも使えるよう、画風の決まり・固定の記述・プロンプトをまとめる。

> 前提：外部イラストレーターの納品イラストは、生成AIの入力・下敷き・参照画像に**使わない**
> （許諾はアプリ内表示とリサイズ等の技術的加工まで。依頼時に「手描きで」とお願いしている）。

---

## 1. 画風の柱（全カット共通）

| 項目 | 決まり |
|---|---|
| 方向性 | 和風ダークホラーポップ。怖さ6：親しみ4。かわいすぎず、グロテスクにしない |
| 線 | 墨の筆線。入り抜きのある太細。輪郭はやや太め |
| 塗り | セル塗り＋和紙の質感。影は墨のにじみ、ハイライトは月光色 |
| 色 | 墨 `#1a1410`／和紙 `#f0e6d2`／朱 `#c8302a`／金 `#b8860b`／月光 `#f5e6a8` を基調。祓い手は白・紺・紫、招き手は朱・土色・多色を差し色に |
| 光 | 月光・提灯・夕暮れ（逢魔時）。真昼の明るさは使わない |
| 時代感 | 令和の現代に、古い装束や道具が自然に混ざる |
| 構図 | 立ち絵は全身、縦長、背景透過前提（単色背景で生成し後で抜く）。背景は16:9 |

### 共通のスタイル文（各プロンプトの末尾に付ける）

```
Japanese folklore dark-pop illustration, sumi ink brush linework with varied stroke weight,
cel shading with washi paper texture, ink-bleed shadows, moonlight highlights,
limited palette of ink black, washi cream, vermilion, antique gold and pale moonlight yellow,
eerie yet charming, modern-day Japan, high detail, clean silhouette
```

### 共通の除外指定（ネガティブプロンプト）

```
text, letters, kanji, signature, watermark, logo, real shrine name, real temple,
specific artist style, gore, blood, weapons pointed at viewer, western fantasy armor,
chibi, overly cute, photorealistic, 3d render, extra fingers, deformed hands
```

- 文字（暖簾の「妖怪屋」など）は生成で入れてもよい（GPT Image は漢字を崩さず描けた）。ただし字形が正しいか毎回目で確かめる。
- 公式ロゴ（`brand/logo2026_cream.png`、龍が「よ」を囲む紋）は生成AIに描かせず、画像処理で合成する。
- 特定の作家名・作品名を画風の指定に使わない。
- 実在の寺社と分かる造形（固有の鳥居・社殿・紋）を描かせない。

---

## 2. 一貫性の作り方

1. **設定画を先に作る**：キャラごとに「正面・横・後ろ」の三面図を1枚作り、気に入った1枚を基準にする。
2. **固定の記述を毎回入れる**：下の各キャラの「固定記述」を、ポーズや場面が変わっても一字一句変えずに入れる。
3. **基準画像を参照に使う**：ツールが参照画像（image reference / image-to-image）に対応していれば、基準の設定画を毎回渡す。
4. **シードを記録する**：採用したカットのシード値・プロンプト・ツール名を `docs/art-direction/log.md` に残す。

---

## 3. 主人公（6ロール）

- 主人公は「在野の視える者」。**見習い装束**を基本とし、物語の極みに達すると**極み装束**に着替える（成長の報酬）。
- 性別：**男性版と女性版**を作る（プレイヤーが最初に選ぶ）。年齢は10代後半〜20代。
  - 下の固定記述の `{GENDER}` を、男性版は `young man`、女性版は `young woman` に置き換える。
  - 装束・道具・色は男女で共通にし、同じロールだと一目で分かるようにする（体格と髪型だけ変える）。
  - 髪型は各ロールの記述を基本に、男性版は短め、女性版は長めに寄せる。
  - 設定画は男女を横に並べた1枚で作ると、装束の揃いを確認しやすい（`male and female versions side by side, matching outfits`）。
- 現代の服に、ロールの装束や道具が一部混ざる。

### 陰陽師（見習い：陰陽生）
- 固定記述：`{GENDER} onmyoji apprentice, black and deep purple layered robe over a modern dark hoodie, folded paper talismans tucked in a belt pouch, small round divination board (shikiban) hanging at the hip, calm analytical eyes, short neat black hair`
- プロンプト：`[固定記述], full body standing pose, holding a paper shikigami between two fingers, faint star-chart glyphs floating around, plain grey background, [共通スタイル文]`
- 極み装束（陰陽頭）：`ornate black and violet court robe with silver star embroidery, tall eboshi-like hat, twelve paper shikigami orbiting`

### 祈祷師（見習い：祈祷見習い）
- 固定記述：`{GENDER} kitoshi apprentice, plain indigo work clothes (samue) with rolled sleeves, a cloth satchel full of hand-written charms, wooden prayer beads around the wrist, gentle determined expression, tied-back hair`
- プロンプト：`[固定記述], full body, kneeling to press a paper charm onto an old wooden doorframe, soft candlelight, plain grey background, [共通スタイル文]`
- 極み装束（大祈祷師）：`layered white and indigo ritual robe, long rosary of dark beads, hundreds of small charms fluttering like leaves`

### 神子（見習い：巫）
- 固定記述：`{GENDER} miko apprentice, white kosode with pale blue (asagi) hakama, a modern cardigan draped over the shoulders, small bell staff (kagura suzu), sensitive far-seeing eyes, long hair tied low with a red ribbon`
- プロンプト：`[固定記述], full body, mid-step of a slow ritual dance, faint ripples of light spreading from the bells, plain grey background, [共通スタイル文]`
- 極み装束（大斎）：`flowing white chihaya with gold pattern, flower crown, translucent divine figures behind`

### 妖術師（見習い：契り見習い）
- 固定記述：`{GENDER} yojutsushi apprentice, eccentric layered coat in vermilion and gold over street clothes, a battered contract ledger tied with red string, sly confident smile, messy hair with a single gold hairpin`
- プロンプト：`[固定記述], full body, offering a small paper contract to an unseen creature, a tiny lantern spirit peeking from the coat pocket, plain grey background, [共通スタイル文]`
- 極み装束（百鬼の主）：`grand vermilion haori covered in signatures of a hundred yokai, procession of shadows behind`

### 山伏（見習い：新客）
- 固定記述：`{GENDER} yamabushi novice, simplified checkered suzukake vest over hiking wear, small black tokin cap, wooden staff, conch shell (horagai) on a cord, sun-tanned skin, energetic stance`
- プロンプト：`[固定記述], full body, standing on a mossy stone path stacking small stones, mountain mist, plain grey background, [共通スタイル文]`
- 極み装束（大先達）：`full traditional suzukake, large horagai, ring-topped shakujo staff, mountain spirits gathering`

### 呪術師（見習い：写し手）
- 固定記述：`{GENDER} jujutsushi apprentice, dark loose clothing covered in faint hand-drawn crest patterns, ink-stained fingers holding a brush, one eye slightly glowing, introspective expression, hair partly covering the face`
- プロンプト：`[固定記述], full body, writing a glowing crest in the air with an ink brush, the crest pattern subtly spreading onto the skin, plain grey background, [共通スタイル文]`
- 極み装束（書き換えの大家）：`robe entirely made of living crest patterns, true names written in light swirling around`

---

## 4. 案内役（NPC）

### 妖怪屋の店主（共通の案内役・どちらの陣営にも属さない）
- 名前：**朱野 番（あけの ばん）**。正体は会津・諏方神社の妖怪「朱の盤（しゅのばん）」。名前の「番」は本来の読み「しゅのばん」と店番の掛け言葉。
  - 伝承の「それはこんな顔か」と二度驚かせる話を踏まえ、物語の要所で正体を見せる。
- モデルは妖怪屋の代表本人（本人の写真から設定画を作成）。基準画像：`drafts/owner_sheet_a.png`（名前入り：`owner_sheet_a_named.png`）。
- 固定記述：`kind mysterious owner of an old yokai curio shop, round friendly face, black hair with heavy bangs, light stubble and small chin beard, warm slightly mischievous smile, thin black round wire-frame glasses with an antique-gold eyeglass chain, battered soft grey-brown felt hat with a rounded crown and floppy brim, dark indigo kimono under a long charcoal Inverness cape coat (tonbi coat), wooden geta, small brass bell on the obi, hand mirror wrapped in cloth`
- プロンプト：`[固定記述], half body behind a wooden counter, wiping an old mirror, warm lantern light, plain grey background, [共通スタイル文]`

### 結び守の志乃（しの）（祓い手側の案内役・古くから縫い目を守る家の老女）
- 基準画像：`drafts/shino_sheet_named.png`、立ち絵 `drafts/shino_stand.png`
- 採用時の記述：`elderly woman, neat white hair in a tight bun with a plain wooden hairpin, deep navy samue with a white under-collar, short wooden wand with white zigzag shide streamers, coil of straw rope over one shoulder, tabi and straw sandals, stern but kind eyes`
- 固定記述：`elderly woman guardian, neat white hair in a bun, deep navy samue, paper streamers (shide) tied to a short wand, upright posture, stern but kind eyes`
- プロンプト：`[固定記述], full body, tying a rope boundary between two old trees at dusk, [共通スタイル文]`

### 里開きの環（たまき）（招き手側の案内役・廃村に妖の居場所を作る若い女性）
- 基準画像：`drafts/tamaki_sheet_named.png`、立ち絵 `drafts/tamaki_stand.png`
- 採用時の記述：`cheerful young woman, short messy dark brown hair with leaves caught in it, olive-brown hoodie with rolled sleeves, loose brown work trousers, vine-like green crest tattoos on both forearms, conch shell pendant, towel around the neck, brass bells at the belt, muddy rubber boots, small moss yokai on her shoulder, warm mischievous grin`
- 固定記述：`young man or woman in earthy work clothes with a hoodie, vine-like crest tattoos on the forearms, a small conch shell pendant, muddy boots, warm mischievous grin`
- プロンプト：`[固定記述], full body, opening the door of an abandoned farmhouse where small yokai lights peek out, [共通スタイル文]`

### 灯丸（ともしまる）：妖術師の最初の契約相手（オリジナルの小妖）
- 基準画像：`drafts/tomoshimaru_sheet_named.png`、立ち絵 `drafts/tomoshimaru_stand.png`（vermilion の青海波模様、上下に黒鉄の輪、木の小さな足）
- 固定記述：`tiny paper lantern tsukumogami, one big curious eye on the paper, small torn mouth, two stubby arms, soft orange glow inside`
- プロンプト：`[固定記述], several expressions sheet (curious, sulky, proud, scared), plain grey background, [共通スタイル文]`

---

## 5. 妖怪屋（拠点）

### 外観（夕暮れ）
`a narrow old curio shop in a quiet modern Japanese back alley at dusk, wooden facade, dark cloth noren curtain without any text, paper lanterns, cluttered display window with masks, mirrors and boxes, power lines and a vending machine glowing nearby, faint yokai silhouettes reflected in the window, 16:9, [共通スタイル文]`

### 内観（店の中）
`interior of an old curio shop, wooden shelves crowded with masks, scrolls, talismans, bells, old toys and sealed boxes, a wooden counter with a brass bell, dim lantern light, dust in the air, a hanging scroll showing a faint map of seams across Japan, 16:9, [共通スタイル文]`

### 夜（縫い目が見える）
`the same curio shop interior at night, thin glowing seams of light running across the walls and floor, small yokai peeking out from boxes, 16:9, [共通スタイル文]`

- 暖簾の「妖怪屋」、看板の文字は後から合成する。

---

## 6. 生成前のチェック

- [ ] 生成ツールの利用規約で、商用利用と生成物の権利帰属を確認した
- [ ] 納品イラストを入力・参照に使っていない
- [ ] 特定作家名・実在の寺社を指定していない
- [ ] 文字は後から合成する
- [ ] 採用カットのツール・プロンプト・シードを log.md に記録した
- [ ] 公開時に「物語ビジュアルの一部は生成AIで制作」と表記する
