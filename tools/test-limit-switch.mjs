/**
 * リミットスイッチ・マイクロスイッチ（`limitswitch`）の段の振り分けの検査。
 *
 * 設計は `docs/design-limit-switch.md`（D77・D82・D89・D90・D91・D93）。守っていること：
 * - 取付穴の数・ピッチが違う組、その値が片方に無い組は、どの段にも出ない
 * - 数とピッチが同じ組は全部、「すべて一致」か「違いあり」のどちらかに出る（寸法で探す。D78）。
 *   穴の径だけが違う組も出て、「ビスのサイズを変えて取り付ける」と出る（D93）
 * - 「すべて一致」は、段を分ける7項目がすべて両方にあって同じ組だけ。違えば「違いあり」に出て、
 *   違いが確認項目に出る（「すべて一致」のカードには確認項目の表が出ないため。D89）
 * - 値が無い組は「違いあり」に出て「未登録・現物で確認」と出る（D91）
 * - 登録した型式は一次資料メモの34型式と同じ（多くても少なくても落ちる）
 * - 外形寸法を持たないという宣言（D100）が実データと合っている（画面の警告と印は smoke が見る）
 * - メーカー指定の後継品のカードでも、取付穴の径が違えば・無ければ確認項目と要約・やることが出て、
 *   同じなら出ない。比べるのは宣言した径の行だけ（D101）
 *
 * 実データに当たる組が無い性質（端子だけが違う組など）は、この検査の中だけで作った仮のレコードで
 * 確かめる。対象0件のまま PASS する検査を作らない（`CLAUDE.md`「検査を足すとき」）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
// `tiersOf` は下で型式ごとの段の Map の名前に使っているので、関数は別名で受ける（シリーズ単位の基準機の検査で使う）
import { computeTiers, tiersOf as tiersOfList, checkRows, cardGuide } from '../src/core/tiers.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import { sameHolePattern, TIER_KEYS } from '../src/categories/limitswitch.mjs';
import { candidateCard } from '../src/core/ui.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const DATA = JSON.parse(readFileSync(join(ROOT, 'data', 'limitswitch.json'), 'utf8'));
loadDevices(DATA);
const cat = getCategory('limitswitch');
const all = devicesOf('limitswitch');
const byModel = new Map(all.map((d) => [d.model, d]));

console.log('リミットスイッチ・マイクロスイッチの検査\n');

/**
 * 一次資料メモ（`docs/limit-switch-sources.md`）の型式。メモの表を読んで集める（検査の中に書き写さない。
 * 書き写すと、データを写した人が同じ綴りを2回写すだけになり、メモとの食い違いを捕まえられない）。
 * - 1-1 の表（オムロン15型式）と 2-3 の表（311SM の18型式）の1列目
 * - 2-1 の見出しの型式（311SM6-T2）
 * 型式コード表から組み立てた型式が混ざったり、メモの型式が抜けたりしたら落とす（引き継ぎ書 §2 ルール2）。
 */
function memoModels() {
  const memo = readFileSync(join(ROOT, 'docs', 'limit-switch-sources.md'), 'utf8');
  const section = (head) => {
    const from = memo.indexOf(head);
    if (from < 0) throw new Error(`一次資料メモに見出し「${head}」が無い`);
    const next = memo.indexOf('\n### ', from + head.length);
    return memo.slice(from, next < 0 ? undefined : next);
  };
  const firstCells = (text) => text.split('\n').filter((l) => l.startsWith('| ')).map((l) => l.split('|')[1].trim())
    .filter((c) => c && c !== '型式' && !/^-+$/.test(c));
  const t2 = section('### 2-1.').match(/^### 2-1\. (\S+)（/);
  return [...firstCells(section('### 1-1.')), ...firstCells(section('### 2-3.')), ...(t2 ? [t2[1]] : [])];
}
{
  const want = memoModels().sort();
  const got = all.map((d) => d.model).sort();
  const extra = got.filter((m) => !want.includes(m));
  const lacking = want.filter((m) => !got.includes(m));
  check(`登録した型式は、一次資料メモの表から読んだ ${want.length} 型式と同じ（登録 ${got.length} 件）`,
    want.length > 0 && JSON.stringify(got) === JSON.stringify(want),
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
  const crossing = Object.values(edges).flat().filter(([m, c]) => !sameHolePattern(c, m));
  const pairsWithDifferentHoles = all.flatMap((m) => all.filter((c) => c.id !== m.id && !sameHolePattern(c, m)));
  check(`取付穴の数かピッチが違う組（${pairsWithDifferentHoles.length} 組）は、どの段にも出ない（出た組 ${crossing.length}）`,
    pairsWithDifferentHoles.length > 0 && crossing.length === 0,
    crossing.slice(0, 3).map(([m, c]) => `${m.model}→${c.model}`).join('・'));
}

{
  // 寸法で探す（D78）。取付穴の数とピッチが同じ組は、どれも候補から外さない（径の違いでも外さない。D93）
  const lost = [];
  let pairs = 0;
  for (const m of all) {
    const shown = new Set(Object.values(tiersOf.get(m.id)).flat().map((c) => c.id));
    for (const c of all) {
      if (c.id === m.id || !sameHolePattern(c, m)) continue;
      pairs++;
      if (!shown.has(c.id)) lost.push(`${m.model}→${c.model}`);
    }
  }
  check(`取付穴の数とピッチが同じ組（${pairs} 組）は全部、どれかの段に出る（出ない組 ${lost.length}）`, pairs > 0 && lost.length === 0, lost.slice(0, 3).join('・'));
}

/**
 * 段の本数（チャット側の見込み。依頼文「候補の辺の見込み」）。
 * 見込みの理由：同じメーカーの型式どうしは取付穴が全部同じ（オムロン 15×14、Honeywell 19×18）。
 * そのうえで、段を分ける7項目がすべて両方にあって同じ組が、一次資料メモの中に無い。
 * D93（径だけが違う組も出す）でも変わらない：同じメーカーの型式どうしは径も全部同じで、径だけが違う組が無い。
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
  // 311SM6-T2 はアクチュエータ・動作位置・定格（D91）と保護構造（311SM6-T2 としての資料が無い）を持たない
  check('値が無い組（311SM6-T → 311SM6-T2）は「違いあり」に出て、無い5項目が「未登録・現物で確認」',
    !!card && JSON.stringify(missing) === JSON.stringify(['acRating', 'actuator', 'dcRating', 'operatingPositionMM', 'protection'].sort()),
    card ? `未登録: ${missing.join('・')}` : '「違いあり」に出ていない');
  check('その組のやることの最後に、登録の無い項目の行がある',
    !!card && /^登録の無い項目が 5 件ある/.test(card.guide.todos.at(-1) || ''), card ? card.guide.todos.join(' ／ ') : '');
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
  check('仮：段を分ける7項目と取付穴の数・ピッチがすべて同じ組は「すべて一致」（gate が通す）', !!base && cat.gate(twin, base, {}) === true);
  // 実データに「すべて一致」の組が1本も無いので、仮のレコードを登録に足して段の組み立て（computeTiers）を通す。
  // 「すべて一致」に出て、下の段には重ねて出ないこと、上の段のカードは確認項目を持たないことを見る
  loadDevices([...DATA, twin]);
  const t = base ? computeTiers(byModel.get('Z-15GD-B'), cat, {}) : null;
  loadDevices(DATA);
  check('仮：その組を登録に足すと、段の組み立てでも「すべて一致」に出て、「違いあり」には出ない',
    !!t && t.exact.some((c) => c.id === 'TEST-SAME') && !t.classMatch.some((c) => c.id === 'TEST-SAME')
      && t.exact.every((c) => c.checks === undefined),
    t ? `すべて一致 ${t.exact.map((c) => c.id).join('・') || 'なし'}` : '');
}
{
  // 上の2段（後継・すべて一致）は computeCompatibles の振り分けそのもの。口を宣言したカテゴリは
  // test-extensibility の同一性検査から外れるので、ここで全型式について見る
  const bad = all.filter((m) => {
    const t = tiersOf.get(m.id);
    const cc = computeCompatibles(m, cat, {}).map((c) => c.id);
    return JSON.stringify([...t.successor, ...t.exact].map((c) => c.id).sort()) !== JSON.stringify([...cc].sort());
  });
  check(`全 ${all.length} 型式で、上の2段は computeCompatibles の結果と同じ型式`, all.length > 0 && bad.length === 0, bad.map((m) => m.model).join('・'));
}
{
  // 取付方式は資料に無いので、カードのバッジを「✓ 取付方式」にしない（値の不在を一致とみなさない）
  const cards = Object.values(edges).flat().map(([, c]) => c);
  const claimed = cards.filter((c) => c.mountingMatch !== null);
  check(`全 ${cards.length} 枚のカードで、取付方式を「一致」と言わない（mountingMatch が null）`, cards.length > 0 && claimed.length === 0,
    claimed.slice(0, 3).map((c) => c.model).join('・'));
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
  check('仮：取付穴のピッチが片方に無い組は、数とピッチが同じとみなさない（どの段にも出さない）',
    !!base && !sameHolePattern(noPitch, base) && !sameHolePattern(base, noPitch) && cat.gate(noPitch, base, {}) === false);
  check('仮：ピッチだけが違う組は、数とピッチが同じとみなさない（どの段にも出さない）',
    !!base && !sameHolePattern(otherPitch, base) && cat.gate(otherPitch, base, {}) === false);
}
{
  // D93：数とピッチが同じで、穴の径だけが違う組。実データに無いので、仮のレコードを登録に足して段を組む
  const otherDia = variant({ mountHoleDiameters: ['φ4.2＋0.075／−0.025', 'φ4.2＋0.075／−0.025'] }, 'TEST-DIA');
  loadDevices([...DATA, otherDia]);
  const t = base ? computeTiers(byModel.get('Z-15GD-B'), cat, {}) : null;
  loadDevices(DATA);
  const card = t?.classMatch.find((c) => c.id === 'TEST-DIA');
  check('仮：穴の径だけが違う組は「すべて一致」に入らず、「違いあり」に出る（D93）',
    !!t && !!card && !t.exact.some((c) => c.id === 'TEST-DIA'), t ? `違いあり ${t.classMatch.length}・すべて一致 ${t.exact.length}` : '');
  check('仮：その組の確認項目で取付穴の径だけが「違う」、やることに「ビス（ねじ）」の行があり、取付穴のバッジは「△」',
    !!card && card.checks.find((r) => r.key === 'mountHoleDiameters')?.state === 'differs'
      && card.checks.every((r) => r.key === 'mountHoleDiameters' || r.state === 'same')
      && card.guide.todos.some((s) => s.includes('ビス（ねじ）')) && card.holeMatch === false,
    card ? `${card.checks.map((r) => `${r.key}:${r.state}`).join('・')} ／ ${card.guide.todos.join(' ／ ')}` : '');
  const noDia = variant({}, 'TEST-NO-DIA');
  delete noDia.specs.mountHoleDiameters;
  const rows = base ? checkRows(cat, base, noDia) : [];
  check('仮：穴の径が片方に無いだけの組は、「すべて一致」に入らず、径が「未登録・現物で確認」',
    !!base && cat.gate(noDia, base, {}) === false && rows.find((r) => r.key === 'mountHoleDiameters')?.state === 'missing'
      && rows.every((r) => r.key === 'mountHoleDiameters' || r.state === 'same'),
    rows.map((r) => `${r.key}:${r.state}`).join('・'));
  // バッジも確認項目と食い違わないこと。径が無いのに「△（違う）」と言わず「?（要検証）」と出す
  const e = base ? cat.enrich(noDia, base, {}) : null;
  const twinBadge = base ? cat.enrich(variant({}, 'TEST-SAME2'), base, {}) : null;
  check('仮：取付穴のバッジは、径が片方に無ければ「?」（null）、径まで同じなら「✓」（true）',
    !!e && e.holeMatch === null && twinBadge?.holeMatch === true, `径なし ${e?.holeMatch}・同じ ${twinBadge?.holeMatch}`);
}

/**
 * D100：外形寸法を持たないことの宣言（`mountHolesInSpecs`）。画面（①②③の警告と印）は smoke が見る。
 * ここでは、宣言が実データと合っていることを見る。宣言したまま `dims` を持つ型式が入ると、②の
 * 「外形寸法は登録していません」が嘘になり、寸法の警告も黙って消える。
 */
{
  const withDims = all.filter((d) => 'dims' in d || 'holes' in d);
  check(`カテゴリが外形寸法を持たないと宣言し（mountHolesInSpecs）、全 ${all.length} 型式が dims・holes をキーごと持たない`,
    cat.mountHolesInSpecs === true && all.length > 0 && withDims.length === 0,
    `宣言 ${cat.mountHolesInSpecs} ／ 持つ型式: ${withDims.map((d) => d.model).join('・') || 'なし'}`);
}

/**
 * D101：メーカー指定の後継品のカードでも、取付穴の径が違えば注意を出す。後継品は実データに無い（後継 0本。上の検査）ので、
 * 仮のレコードで確かめる。基準は Z-15GD-B を写して後継を指させ、後継は径（と端子）を変えた写しにする。
 * 端子も変えるのは、後継のカードで比べるのが宣言した行（取付穴の径）だけであることを見るため。
 * 端子は段を分ける項目なので、宣言に関わらず比べてしまう壊れ方だと端子の行が出る。
 */
const OTHER_DIA = ['φ4.2＋0.075／−0.025', 'φ4.2＋0.075／−0.025'];
function successorCase(succPatch, dropDia = false) {
  const succ = variant({ terminal: 'はんだづけ端子', ...succPatch }, 'TEST-SUCC');
  if (dropDia) delete succ.specs.mountHoleDiameters;
  const old = { ...variant({}, 'TEST-OLD'), successorId: 'TEST-SUCC' };
  loadDevices([...DATA, old, succ]);
  try {
    const t = computeTiers(old, cat, {});
    return { t, card: t.successor.find((c) => c.id === 'TEST-SUCC') || null, old };
  } finally {
    loadDevices(DATA);
  }
}
check('後継のカードで比べる行（onSuccessor）は取付穴の径だけ（依頼者の指定は径だけ。D101）',
  JSON.stringify(cat.checkDefs.filter((d) => d.onSuccessor === true).map((d) => d.key)) === JSON.stringify(['mountHoleDiameters']),
  cat.checkDefs.filter((d) => d.onSuccessor).map((d) => d.key).join('・') || 'なし');
{
  const { t, card, old } = base ? successorCase({ mountHoleDiameters: OTHER_DIA }) : {};
  check('仮：後継の取付穴の径が違えば、後継の段に出たまま、確認項目は取付穴の径の1行だけで「違う」',
    !!card && !t.classMatch.some((c) => c.id === 'TEST-SUCC') && card.checks?.length === 1
      && card.checks[0].key === 'mountHoleDiameters' && card.checks[0].state === 'differs',
    card ? (card.checks ?? []).map((r) => `${r.key}:${r.state}`).join('・') || '確認項目なし' : '後継の段に出ていない');
  check('仮：そのカードの要約は「違う：取付穴の径」、やることに「ビス（ねじ）」の行がある（「違いあり」のカードと同じ文）',
    !!card?.guide && JSON.stringify(card.guide.differs) === JSON.stringify(['取付穴の径']) && card.guide.same.length === 0
      && card.guide.todos.some((s) => s.startsWith('取付穴の径が違う（候補：') && s.includes('ビス（ねじ）')),
    card ? JSON.stringify(card.guide) : '');
  // 画面の部品まで通す。後継のバッジのまま、下の段と同じ要約・やること・折りたたんだ詳細が出る
  const html = card ? candidateCard(cat, old, card, 0) : '';
  check('仮：そのカードを描くと「メーカー後継品」のバッジのまま、要約・「この候補を使うときにやること」・確認項目の詳細（1件）が出る',
    html.includes('メーカー後継品') && html.includes('違う：取付穴の径') && html.includes('この候補を使うときにやること')
      && html.includes('確認項目の詳細（1件）') && html.includes('ビス（ねじ）'),
    html ? html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300) : '');
}
{
  const { card, old } = base ? successorCase({}) : {};
  const html = card ? candidateCard(cat, old, card, 0) : '';
  check('仮：後継の取付穴の径が同じなら、端子が違っても後継のカードに確認項目・要約・やることを出さない',
    !!card && card.checks === undefined && card.guide === undefined
      && !html.includes('この候補を使うときにやること') && !html.includes('確認項目'),
    card ? `checks ${JSON.stringify(card.checks)}` : '後継の段に出ていない');
}
{
  const { card } = base ? successorCase({}, true) : {};
  check('仮：後継に取付穴の径が無ければ「未登録・現物で確認」で、やることの最後に登録の無い項目の行が出る',
    !!card && card.checks?.length === 1 && card.checks[0].state === 'missing'
      && card.guide?.todos.at(-1) === '登録の無い項目が 1 件ある（取付穴の径）。詳細で確認',
    card ? JSON.stringify(card.guide ?? null) : '後継の段に出ていない');
}

/**
 * 基準機がシリーズ単位（`modelScope: 'series'`）のときは、後継のカードに確認項目を付けない（PR #90 のレビューの指摘）。
 * シリーズ単位の基準機は1台の値として取付穴の径を比べられず、下の段の口もシリーズ単位には呼ばない。
 * `computeCompatibles` はシリーズ単位の基準機に空の配列を返すので、`computeTiers` を通すとこの経路に来ない。
 * そこで、径の違う後継を指す仮の基準機で作った後継の候補（`computeCompatibles` の戻り値）を、`tiersOf` に
 * 基準機だけをシリーズ単位にして渡す。同じ候補を型式単位の基準機で渡すと確認項目が付くことも見て、
 * 素通しにしているのがシリーズ単位の条件だけだと言えるようにする。
 */
{
  let res = null;
  if (base) {
    const succ = variant({ mountHoleDiameters: OTHER_DIA }, 'TEST-SUCC');
    const old = { ...variant({}, 'TEST-OLD'), successorId: 'TEST-SUCC' };
    loadDevices([...DATA, old, succ]);
    try {
      const list = computeCompatibles(old, cat, {}).filter((c) => c.isSuccessor);
      res = {
        list,
        series: tiersOfList(list, { ...old, modelScope: 'series' }, cat, {}).successor,
        single: tiersOfList(list, old, cat, {}).successor,
      };
    } finally {
      loadDevices(DATA);
    }
  }
  check('仮：基準機がシリーズ単位なら、取付穴の径の違う後継のカードもそのまま返し（確認項目を付けない）、'
    + '同じ候補を型式単位の基準機で渡すと確認項目が付く',
    !!res && res.list.length === 1 && res.series.length === 1 && res.series[0] === res.list[0]
      && res.series[0].checks === undefined && res.series[0].guide === undefined
      && res.single[0]?.checks?.[0]?.state === 'differs',
    res ? `後継 ${res.list.length} 件 / シリーズ単位: checks ${JSON.stringify(res.series[0]?.checks)} / 型式単位: ${res.single[0]?.checks?.[0]?.state}` : '基準が無い');
}

console.log('');
if (failures.length) {
  console.error(`リミットスイッチの検査失敗: ${failures.length} / ${n} 項目 NG`);
  process.exit(1);
}
console.log(`リミットスイッチの検査成功: ${n} / ${n} 項目すべて PASS`);
