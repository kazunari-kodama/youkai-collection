# 生成ログ

採用候補・採用カットのツール・プロンプト・設定を記録する（指示書 2章・6章）。

| 日付 | ファイル | ツール | 設定 | 状態 |
|---|---|---|---|---|
| 2026-12-03 | drafts/yokaiya_exterior_a.png | 自作MCP（OpenAI GPT Image / gpt-image-2.6-sunburst） | 1536x1024, quality medium | 試作 |
| 2026-12-03 | drafts/yokaiya_exterior_b.png | 同上 | 同上 | 不採用（Aを選択） |
| 2026-12-03 | drafts/yokaiya_exterior_a_noren1.png | 同上（edit_image、元画像はA） | 1536x1024, quality high | 暖簾ロゴ案 |
| 2026-12-03 | drafts/yokaiya_exterior_a_noren2.png | 同上 | 同上 | 暖簾ロゴ案 |

| 2026-12-03 | drafts/yokaiya_exterior_a_logo.png | noren2 を元に Pillow で合成 | 朱の紋を周囲の布で埋め、公式ロゴ（brand/logo2026_cream.png、youkaiya.jp より）を文字色 #F3B070・布の陰影付きで重ねた | 採用候補 |

| 2026-12-03 | drafts/yokaiya_interior_a.png | 自作MCP（GPT Image） | 1536x1024, medium | 採用候補（外観Aと画風が揃う） |
| 2026-12-03 | drafts/yokaiya_interior_b.png | 同上 | 同上 | 不採用 |
| 2026-12-03 | drafts/yokaiya_night_a.png | edit_image（元：interior_a） | 同上 | 夜案 |
| 2026-12-03 | drafts/yokaiya_night_b.png | 同上 | 同上 | 夜案（人魂が翡翠色・小妖多め） |
| 2026-12-03 | drafts/owner_sheet_a.png | edit_image（元：代表本人の写真を切り抜いたもの） | 1536x1024, high | 店主 設定画案 |
| 2026-12-03 | drafts/owner_sheet_b.png | 同上 | 同上 | 店主 設定画案（左上に名前枠） |

| 2026-12-04 | drafts/owner_sheet_a_named.png | owner_sheet_a に Pillow で名前を合成（HG行書体・游明朝） | 「朱野 番／あけの ばん／妖怪屋 店主」＋朱の払いと角印 | **店主 採用** |

| 2026-12-04 | drafts/hero_onmyoji.png | 自作MCP（GPT Image） | 1536x1024, medium, 男女並び | 主人公 試作1 |
| 2026-12-04 | drafts/hero_kitoshi.png | 同上 | 同上 | 試作1（背景の東京タワー風の塔・鳥居は要修正） |
| 2026-12-04 | drafts/hero_miko.png | 同上 | 同上 | 試作1 |
| 2026-12-04 | drafts/hero_yojutsushi.png | 同上 | 同上 | 試作1 |
| 2026-12-04 | drafts/hero_yamabushi.png | 同上 | 同上 | 試作1 |
| 2026-12-04 | drafts/hero_jujutsushi.png | 同上 | 同上 | 試作1 |

| 2026-12-04 | drafts/ban_stand.png | edit_image（元：owner_sheet_a、S3に15分だけ置いて削除） | 1024x1536, high, 背景透過で出力された | **店主 立ち絵 採用**（frontend/assets/story/ban_stand.webp） |

| 2026-12-04 | drafts/shino_sheet.png | 自作MCP（GPT Image） | 1536x1024, high | 志乃 設定画 試作（背景に東京タワー風の塔） |
| 2026-12-04 | drafts/shino_sheet_v2.png → shino_sheet_named.png | edit_image で塔を古い家並みに差し替え、Pillow で名前を合成 | 同上 | **志乃 採用** |
| 2026-12-04 | drafts/tamaki_sheet.png → tamaki_sheet_named.png | 自作MCP（GPT Image）＋名前合成 | 同上 | **環 採用** |
| 2026-12-04 | drafts/tomoshimaru_sheet.png → tomoshimaru_sheet_named.png | 同上 | 同上 | **灯丸 採用** |
| 2026-12-04 | drafts/{shino,tamaki,tomoshimaru}_stand.png | edit_image（元：各設定画） | 1024x1536（灯丸は1024x1024）, high, 背景透過 | **立ち絵 採用**（不透明度48未満の薄い光を消し、frontend/assets/story/*_stand.webp に書き出し） |
| 2026-12-04 | drafts/bg_yukionna_snow.png | 自作MCP（GPT Image） | 1536x1024, medium | **催し背景 採用**（雪の湯の街の夜。実在の建物は描かない。frontend/assets/story/bg_yukionna_snow.webp） |
| 2026-12-04 | drafts/yuki_{hime,yukitaro,yukimushi}.png | 自作MCP（GPT Image） | 1024x1536（雪虫は1024x1024）, high, 背景透過 | **限定妖怪 採用**（図鑑の絵＝立ち絵。frontend/assets/story/*_stand.webp） |
| 2026-12-04 | drafts/yuki_tsurara_v1.png → yuki_tsurara.png | 同上＋edit_image で襟元を正しく合わせ直し | 同上 | **つらら女房 採用**（v1 は肩が出ていたため不採用） |
| 2026-12-04 | drafts/bg_kagamigaike.png / bg_yuki_irori.png | 自作MCP（GPT Image） | 1536x1024, medium | **催し背景 採用**（凍った池／囲炉裏の宿。実在の場所は描かない） |

| 2026-12-04 | drafts/zatsuyo_*.png（10体） | 自作MCP（GPT Image） | 1024x1024, medium, 背景透過 | **雑妖 採用**（翡翠の人魂から出る小物。見るからに弱そうな創作の妖。scripts/register-zatsuyo.mjs で長辺800pxにして S3・kodama_db へ） |
| 2026-12-04 | drafts/item_*.png（15点） | 同上 | 同上 | **物語の品 採用**（依頼の報酬。不透明度48未満を消して切り抜き、長辺320pxの webp を frontend/assets/items/ に） |

| 2026-12-05 | drafts/skill_*.png（19点） | 自作MCP（GPT Image） | 1024x1024, medium, 背景透過 | **スキルアイコン 採用**（金の縁の丸いメダル。真名を解くスキルはロールごとに別の絵。長辺256pxの webp を frontend/assets/skills/<ロール>_<スキルID>.webp に。発動演出の中央にも使う） |

| 2026-12-05 | drafts/bg_zukan_page.jpg | 自作MCP（GPT Image） | 1024x1536, medium | **図鑑の背景 採用**（古い和本の頁。朱の二重枠、余白に薄墨の妖の影。frontend/assets/story/bg_zukan_page.webp） |

| 2026-12-05 | drafts/orb_frame.png | 自作MCP（GPT Image） | 1024x1024, high, 背景透過 | **術力の霊玉の枠 採用**（青銅と朱漆・雲と巴。中央の穴は透過＝中心(49.4%,50.7%)半径32%。frontend/assets/images/ui/orb_frame.webp） |

- 雑妖・品の作風は外観・立ち絵と同じ指定（墨の線・和紙の質感・朱と金と翡翠）。文字は入れない。

- 限定妖怪の姿は冊子『鏡ヶ池の雪女』の眷属図鑑の記述に合わせた（雪太郎＝蓑と笠の子・提灯、つらら女房＝氷柱の娘・湯桶と湯気、雪虫＝白い綿の羽虫、姫＝白い単衣・手鏡・紅水仙）。

- 主人公のプロンプトは ai-visual-brief.md 3章の固定記述をもとに、男女並び（young man 左／young woman 右）・顔アップ付きで生成。

- 店主の元写真は代表本人の提供（本人の希望で店主のモデルにする）。写り込んだ他人は切り落としてから使用。生成のために S3 に15分だけ置き、使用後に削除済み。

暖簾の編集プロンプト（Aに対して）:

```
Keep the entire image exactly the same. Only change the dark noren curtain hanging over the shop entrance: add the shop name "妖怪屋" (three Japanese kanji: 妖 怪 屋, exactly these characters, correct strokes) dyed onto the noren as a logo, written vertically or spread one character per panel across the three panels, in bold sumi brush calligraphy style, washi-cream/off-white dyed color on the dark charcoal fabric, with a small vermilion round crest (a simple stylized hitodama / spirit flame mark) above the characters. The text should look naturally dyed into the cloth, following the folds of the fabric. No other text anywhere in the image.
```

## 妖怪屋 外観（夕暮れ）試作1 のプロンプト

GPT Image はネガティブプロンプト欄がないので、除外指定を本文末尾に入れている。

```
A narrow old curio shop in a quiet modern Japanese back alley at dusk (magic hour). Wooden facade, a dark plain cloth noren curtain with no text, paper lanterns glowing warm, a cluttered display window with old masks, mirrors and wooden boxes. Power lines overhead and a vending machine glowing nearby. Faint ghostly yokai silhouettes reflected in the shop window. Style: Japanese folklore dark-pop illustration, sumi ink brush linework with varied stroke weight, cel shading with washi paper texture, ink-bleed shadows, moonlight highlights, limited palette of ink black, washi cream, vermilion, antique gold and pale moonlight yellow. Eerie yet charming, modern-day Japan, high detail, clean silhouettes. Important: absolutely no text, letters, kanji, signs, logos, signatures or watermarks anywhere. Not photorealistic, not 3D render, no gore.
```

| 2026-12-09 | drafts/faction_frame.png | 自作MCP（GPT Image） | 1536x512, high, 背景透過（2案のうち細身の1案目を採用し、余白を切り落として 1518x267） | **全国の勢力ゲージの枠 採用**（霊玉の枠にそろえた青銅と朱漆・雲と巴。中の溝は透過＝横7.5%〜92.56%、縦41.2%〜65.5%。frontend/assets/images/ui/faction_frame.webp） |
| 2026-12-14 | 全国化 第1弾 91体（zenkokuka-candidates/ai-art/out/） | 自作MCP（GPT Image） | 1024x1024, high, 単色背景 #c8d0c8 を finish.py で抜いて 1500px・右下に「AI生成」を焼き込み | **妖怪の絵 採用**（1県3体まで。プロンプトは ai-art/prompts_group0〜3.tsv。kodama_db に art_source='ai' を付け、詳細画面に「AI生成 画：生成AI（妖怪屋）」を出す。384 大手の白けつはユーザー指示で作り直し） |
