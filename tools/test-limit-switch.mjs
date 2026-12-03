/**
 * リミットスイッチ・マイクロスイッチ（`limitswitch`）の段の振り分けの検査。
 *
 * 設計は `docs/design-limit-switch.md`（D77・D82・D89・D90・D91）。守っていること：
 * - 取付穴（数・ピッチ・穴ごとの径）が違う組、取付穴の値が片方に無い組は、どの段にも出ない
 * - 取付穴が同じ組は全部、「すべて一致」か「違いあり」のどちらかに出る（寸法で探す。D78）
 * - 「すべて一致」は、段を分ける6項目がすべて両方にあって同じ組だけ。違えば「違いあり」に出て、
 *   違いが確認項目に出る（「すべて一致」のカードには確認項目の表が出ないため。D89）
 * - 値が無い組は「違いあり」に出て「未登録・現物で確認」と出る（D91）
 * - 登録した型式は一次資料メモの34型式と同じ（多くても少なくても落ちる）
 *
 * 実データに当たる組が無い性質（端子だけが違う組など）は、この検査の中だけで作った仮のレコードで
 * 確かめる。対象0件のまま PASS する検査を作らない（`CLAUDE.md`「検査を足すとき」）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeTiers, checkRows, cardGuide } from '../src/core/tiers.mjs';
import { sameMountHoles, TIER_KEYS } from '../src/categories/limitswitch.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

loadDevices(JSON.parse(readFileSync(join(ROOT, 'data', 'limitswitch.json'), 'utf8')));
const cat = getCategory('limitswitch');
const all = devicesOf('limitswitch');
const byModel = new Map(all.map((d) => [d.model, d]));

console.log('リミットスイッチ・マイクロスイッチの検査\n');

/**
 * 一次資料メモ（`docs/limit-switch-sources.md` 1-1・2-1・2-3）の34型式。
 * 型式コード表から組み立てた型式が混ざったり、メモの型式が抜けたりしたら落とす（引き継ぎ書 §2 ルール2）。
 */
const MEMO_MODELS = [
  'X-10GD', 'X-10GD-B', 'Z-15GD', 'Z-15GD-B', 'Z-15HD', 'Z-15HD-B', 'Z-15ED', 'Z-15ED-B',
  'Z-01HD', 'Z-01HD-B', 'Z-15GD55', 'Z-15GD55-B', 'Z-01HD55', 'Z-01HD55-B', 'Z-10FDY-B',
  '311SM1-T', '311SM23-T', '311SM701-T', '311SM2-T', '311SM43-T', '311SM702-T',
  '311SM3-T', '311SM17-H58', '311SM703-T', '311SM4-T', '311SM25-T', '311SM704-T',
  '311SM5-T', '311SM705-T', '311SM6-T', '311SM68-T', '311SM706-T', '311SM7-T', '311SM6-T2',
];
{
  const got = all.map((d) => d.model).sort();
  const want = [...MEMO_MODELS].sort();
  const extra = got.filter((m) => !want.includes(m));
  const lacking = want.filter((m) => !got.includes(m));
  check(`登録した型式は一次資料メモの ${MEMO_MODELS.length} 型式と同じ（実際 ${got.length} 件）`,
    want.length === 34 && JSON.stringify(got) === JSON.stringify(want),
    `メモに無い: ${extra.join('・') || 'なし'} ／ 登録に無い: ${lacking.join('・') || 'なし'}`);
}

/** 全型式で段を作る。例外（`todoOrder` の抜けなど）はここで1回だけ拾う */
let tiersError = '';
const tiersOf = new Map(all.map((m) => {
  try { return [m.id, computeTiers(m, cat, {})]; } catch (e) {
    tiersError ||= `${m.model}: ${e.message}`;
    return [m.id, { successor: [], exact: [], classMatch: [], rework: [] }];
  }
}));
check(`全 ${all.length} 型式で、段とカード（確認項目・やること）が例外で止まらずに作れる`, all.length > 0 && !tiersError, tiersError);

const edges = { successor: [], exact: [], classMatch: [], rework: [] };
for (const m of all) {
  for (const tier of Object.keys(edges)) for (const c of tiersOf.get(m.id)[tier]) edges[tier].push([m, c]);
}

{
  const crossing = Object.values(edges).flat().filter(([m, c]) => !sameMountHoles(c, m));
  const pairsWithDifferentHoles = all.flatMap((m) => all.filter((c) => c.id !== m.id && !sameMountHoles(c, m)));
  check(`取付穴が違う組（${pairsWithDifferentHoles.length} 組）は、どの段にも出ない（出た組 ${crossing.length}）`,
    pairsWithDifferentHoles.length > 0 && crossing.length === 0,
    crossing.slice(0, 3).map(([m, c]) => `${m.model}→${c.model}`).join('・'));
}

{
  // 寸法で探す（D78）。取付穴が同じ組は、どれも候補から外さない
  const lost = [];
  let pairs = 0;
  for (const m of all) {
    const shown = new Set(Object.values(tiersOf.get(m.id)).flat().map((c) => c.id));
    for (const c of all) {
      if (c.id === m.id || !sameMountHoles(c, m)) continue;
      pairs++;
      if (!shown.has(c.id)) lost.push(`${m.model}→${c.model}`);
    }
  }
  check(`取付穴が同じ組（${pairs} 組）は全部、どれかの段に出る（出ない組 ${lost.length}）`, pairs > 0 && lost.length === 0, lost.slice(0, 3).join('・'));
}

/**
 * 段の本数（チャット側の見込み。依頼文「候補の辺の見込み」）。
 * 見込みの理由：同じメーカーの型式どうしは取付穴が全部同じ（オムロン 15×14、Honeywell 19×18）。
 * そのうえで、段を分ける6項目がすべて両方にあって同じ組が、一次資料メモの中に無い。
 * データが増えて本数が変わったら、この期待値を理由ごと直す。
 */
check('「すべて一致」0本・「違いあり」552本・後継 0本・配線変更 0本（オムロン 210 ＋ Honeywell 342）',
  edges.exact.length === 0 && edges.classMatch.length === 552 && edges.successor.length === 0 && edges.rework.length === 0,
  `実際: すべて一致 ${edges.exact.length}・違いあり ${edges.classMatch.length}・後継 ${edges.successor.length}・配線変更 ${edges.rework.length}`);

check(`段を分ける項目（${TIER_KEYS.join('・')}）と確認項目（checkDefs）が同じ集合`,
  JSON.stringify([...TIER_KEYS].sort()) === JSON.stringify(cat.checkDefs.map((d) => d.key).sort()),
  `checkDefs: ${cat.checkDefs.map((d) => d.key).join('・')}`);

/** 下の段のカードを1枚取る。無ければ null */
function cardOf(baseModel, candModel) {
  const m = byModel.get(baseModel);
  const c = byModel.get(candModel);
  if (!m || !c) return null;
  return tiersOf.get(m.id).classMatch.find((x) => x.id === c.id) || null;
}
const stateOf = (card, key) => card?.checks.find((r) => r.key === key)?.state;

{
  // 定格だけが違う実データの組。Z-15GD-B（接点間隔 G）と Z-15HD-B（H）は、取付穴・アクチュエータ・
  // 動作位置・端子・保護構造が同じで、直流の定格だけが違う（交流の定格は G・H 共通の行）
  const card = cardOf('Z-15GD-B', 'Z-15HD-B');
  const others = card ? card.checks.filter((r) => r.key !== 'dcRating').map((r) => `${r.key}:${r.state}`) : [];
  check('定格だけが違う組（Z-15GD-B → Z-15HD-B）は「違いあり」に出て、確認項目で直流の定格が「違う」、ほかは「同じ」',
    !!card && stateOf(card, 'dcRating') === 'differs' && card.checks.every((r) => r.key === 'dcRating' || r.state === 'same'),
    card ? others.join('・') : '「違いあり」に出ていない');
  check('その組のやることに、直流の定格の行がある',
    !!card && card.guide.todos.some((t) => t.includes('直流の定格')), card ? card.guide.todos.join(' ／ ') : '');
}

{
  // 値が無い組。311SM6-T2 はアクチュエータ・動作位置・定格を持たない（D91）
  const card = cardOf('311SM6-T', '311SM6-T2');
  const missing = card ? card.checks.filter((r) => r.state === 'missing').map((r) => r.key).sort() : [];
  check('値が無い組（311SM6-T → 311SM6-T2）は「違いあり」に出て、無い4項目が「未登録・現物で確認」',
    !!card && JSON.stringify(missing) === JSON.stringify(['acRating', 'actuator', 'dcRating', 'operatingPositionMM'].sort()),
    card ? `未登録: ${missing.join('・')}` : '「違いあり」に出ていない');
  check('その組のやることの最後に、登録の無い項目の行がある',
    !!card && /^登録の無い項目が 4 件ある/.test(card.guide.todos.at(-1) || ''), card ? card.guide.todos.join(' ／ ') : '');
  const t2 = byModel.get('311SM6-T2');
  check('311SM6-T2 は候補が出る（同じ SM シリーズの18型式が「違いあり」に並ぶ。D84・D85）',
    !!t2 && tiersOf.get(t2.id).classMatch.length === 18 && tiersOf.get(t2.id).exact.length === 0,
    t2 ? `違いあり ${tiersOf.get(t2.id).classMatch.length}・すべて一致 ${tiersOf.get(t2.id).exact.length}` : '登録に無い');
}

/**
 * 仮のレコードで確かめる性質。実データの Z-15GD-B を写し、1項目だけを変える。
 * `gate` と `checkRows` はレコードだけを見るので、登録（store）に入れずに確かめられる。
 */
const base = byModel.get('Z-15GD-B');
const variant = (patch, id) => ({ ...base, id, model: id, specs: { ...base.specs, ...patch } });
{
  const twin = variant({}, 'TEST-SAME');
  check('仮：6項目と取付穴がすべて同じ組は「すべて一致」（gate が通す）', !!base && cat.gate(twin, base, {}) === true);
}
{
  const solder = variant({ terminal: 'はんだづけ端子' }, 'TEST-TERMINAL');
  const rows = base ? checkRows(cat, base, solder) : [];
  check('仮：端子だけが違う組は「すべて一致」に入らず（gate が通さない）、確認項目で端子だけが「違う」',
    !!base && cat.gate(solder, base, {}) === false
      && rows.find((r) => r.key === 'terminal')?.state === 'differs'
      && rows.every((r) => r.key === 'terminal' || r.state === 'same'),
    rows.map((r) => `${r.key}:${r.state}`).join('・'));
  const guide = base ? cardGuide(cat, base, { ...solder, sameMaker: true }, rows) : null;
  check('仮：その組のやることに、端子の行がある', !!guide && guide.todos.some((t) => t.includes('端子の種類が違う')), guide?.todos.join(' ／ '));
}
{
  const wet = variant({ protection: 'IP62相当（端子部を含まない）' }, 'TEST-PROTECTION');
  const rows = base ? checkRows(cat, base, wet) : [];
  check('仮：保護構造だけが違う組は「すべて一致」に入らず、確認項目で保護構造だけが「違う」',
    !!base && cat.gate(wet, base, {}) === false && rows.find((r) => r.key === 'protection')?.state === 'differs'
      && rows.every((r) => r.key === 'protection' || r.state === 'same'),
    rows.map((r) => `${r.key}:${r.state}`).join('・'));
}
{
  // 実データで値が欠けている組（X-10GD → X-10GD-B、311SM6-T → 311SM6-T2）は、どれも端子も違うので、
  // 「値の不在を同じとみなす」誤りがあっても段が変わらず、実データだけでは捕まらない（壊して確かめた）。
  // 値が欠けているだけの組を作って、その経路を直接見る
  const noOp = variant({}, 'TEST-NO-OP');
  delete noOp.specs.operatingPositionMM;
  const rows = base ? checkRows(cat, base, noOp) : [];
  check('仮：動作位置が片方に無いだけの組は「すべて一致」に入らず（gate が通さない）、動作位置が「未登録・現物で確認」',
    !!base && cat.gate(noOp, base, {}) === false && cat.gate(base, noOp, {}) === false
      && rows.find((r) => r.key === 'operatingPositionMM')?.state === 'missing'
      && rows.every((r) => r.key === 'operatingPositionMM' || r.state === 'same'),
    rows.map((r) => `${r.key}:${r.state}`).join('・'));
}
{
  const noPitch = variant({ mountHolePitchMM: undefined }, 'TEST-NO-PITCH');
  delete noPitch.specs.mountHolePitchMM;
  const otherPitch = variant({ mountHolePitchMM: 22.2 }, 'TEST-PITCH');
  const otherDia = variant({ mountHoleDiameters: ['φ4.2＋0.075／−0.025', 'φ4.2＋0.075／−0.025'] }, 'TEST-DIA');
  check('仮：取付穴のピッチが片方に無い組は、取付穴が同じとみなさない（どの段にも出さない）',
    !!base && !sameMountHoles(noPitch, base) && !sameMountHoles(base, noPitch) && cat.gate(noPitch, base, {}) === false);
  check('仮：ピッチだけ、または穴ごとの径だけが違う組も、取付穴が同じとみなさない',
    !!base && !sameMountHoles(otherPitch, base) && !sameMountHoles(otherDia, base));
}

console.log('');
if (failures.length) {
  console.error(`リミットスイッチの検査失敗: ${failures.length} / ${n} 項目 NG`);
  process.exit(1);
}
console.log(`リミットスイッチの検査成功: ${n} / ${n} 項目すべて PASS`);
