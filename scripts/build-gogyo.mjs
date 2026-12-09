#!/usr/bin/env node
/**
 * 妖怪の五行（魂の気）割り当て docs/gogyo-yokai.json から、サーバーと画面の表を作る。
 *   - backend/src/config/gogyoYokai.ts
 *   - frontend/gogyo-data.js
 * 割り当てを直したら docs/gogyo-yokai.json（と gogyo-yokai.md）を直して、これを実行する。
 *   node scripts/build-gogyo.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CODE = { 木: 'wood', 火: 'fire', 土: 'earth', 金: 'metal', 水: 'water' };

const rows = JSON.parse(readFileSync(join(root, 'docs/gogyo-yokai.json'), 'utf8'));
const map = {};
for (const r of rows) {
  if (!CODE[r.gogyo]) throw new Error(`unknown gogyo ${r.gogyo} for ${r.name}`);
  map[r.id] = CODE[r.gogyo];
}
// 催しの限定妖怪（雪女まつり）。気の効果は効かせないが、表示に使う
for (const id of ['yukionna2027_yukitaro', 'yukionna2027_tsurara', 'yukionna2027_yukimushi', 'yukionna2027_hime']) map[id] = 'water';

// 禍工（type_id）
const MAGAKU = {
  dongara: 'water', susu_usobuki: 'fire', oridoro: 'water', karimukuro: 'wood', fuyatou: 'fire',
  mubougun: 'earth', enjoumushi: 'fire', sensute: 'metal', shakushin: 'fire', suikinbiru: 'metal',
};

const body = JSON.stringify(map, null, 0).replace(/,"/g, ',\n  "').replace(/^\{/, '{\n  ').replace(/\}$/, ',\n}');
const head = '// 自動生成（scripts/build-gogyo.mjs）。直すときは docs/gogyo-yokai.json を直して再生成する\n';

writeFileSync(join(root, 'backend/src/config/gogyoYokai.ts'),
  `${head}import type { Gogyo } from './gogyo';\n\n` +
  `/** 妖怪 ID → 気 */\nexport const YOKAI_GOGYO: Record<string, Gogyo> = ${body};\n\n` +
  `/** 禍工の type_id → 気 */\nexport const MAGAKU_GOGYO: Record<string, Gogyo> = ${JSON.stringify(MAGAKU)};\n`);

writeFileSync(join(root, 'frontend/gogyo-data.js'),
  `${head}/* exported GOGYO_YOKAI */\nconst GOGYO_YOKAI = ${body};\n`);

console.log(`yokai: ${Object.keys(map).length}, magaku: ${Object.keys(MAGAKU).length}`);
