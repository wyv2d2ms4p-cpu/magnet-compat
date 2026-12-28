/**
 * 絶縁変換器の下の段「分類が一致・違いあり」（`classMatch`）と確認項目の向きのユニットテスト。
 *
 * 設計は `docs/design-common-alternates.md` 3-5・5-1・8-1 と `docs/design-insulation-converter.md` 12-6〜12-8。
 *
 * **`tools/test-insulation-response.mjs` と別ファイルにした理由。** あちらは `gate`（上の段）の
 * 向きを見るファイルで、ここは下の段と確認項目の向きを見る。`test-compat.mjs` の「候補の関係が対称」に
 * 入れないのも同じで、向きのある性質を対称の名の下に置くと検査名が実態を語らなくなる（3-5）。
 *
 * **smoke と分けた理由。** smoke は画面を1件ずつ歩くので代表の組しか見られない。ここは72件の
 * 全組を走査して、段の件数・除外（D5）・向きの入れ替わりを見る。画面に出る側は smoke が見る。
 *
 *   node tools/test-insulation-classes.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf, store } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import { computeTiers, checkRows } from '../src/core/tiers.mjs';
import { signalRowOf, SIGNAL_CLASS_ROWS } from '../src/categories/insulation-signal-classes.mjs';
import { OUTPUT_ISOLATION_UNREADABLE, REWORK_RULES, PHASE_OUTPUT_ASSIGNS, CONTACT_5V_CLASS } from '../src/categories/insulation.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

loadDevices(JSON.parse(readFileSync(join(ROOT, 'data', 'insulation.json'), 'utf8')));
const cat = getCategory('insulation');
const all = devicesOf('insulation');
/**
 * 段を作るときにコアやカードの文が例外で止まっても、どの検査が何を見て落ちたかを出力に残すため、例外は捕まえて NG にする。
 * たとえば下の段から応答時間の条件を外すと、遅い候補のカードで応答時間のやること（`checkDefs`）が例外で止まる。
 * そのときも、下の段の中身を `alternates` から直接読む検査（遅い側へ辿らない）は NG として報告される。
 */
let tiersError = '';
const tiersOfModel = new Map(all.map((m) => {
  try { return [m.model, computeTiers(m, cat, {})]; } catch (e) {
    tiersError ||= `${m.model}: ${e.message}`;
    return [m.model, { successor: [], exact: [], classMatch: [], rework: [] }];
  }
}));
check('絶縁変換器の全件で、段とカードが例外で止まらずに作れる', !tiersError, tiersError);
/**
 * 下の段の候補の id。カードを作らずに `alternates` の戻り値から読み、上の段（判定一致）に入ったものを除く（コアと同じ除き方）。
 * カードの文が例外で止まる壊れ方でも、下の段に何が入ったかを見られるようにするため。
 */
const lowerIdsOf = (m) => {
  const exact = new Set(computeCompatibles(m, cat, {}).map((c) => c.id));
  return new Set(cat.alternates(m).filter((t) => t.tier === 'classMatch').flatMap((t) => t.parts.map((p) => p.id)).filter((id) => !exact.has(id)));
};

const rowOf = (checks, key) => checks.find((r) => r.key === key);

/* ---- 1. 上の2段は変わらない ---- */

/**
 * 口を宣言しても、後継＋判定一致は `computeCompatibles` の戻り値の振り分けのまま（11-2-5）。
 * 宣言しないカテゴリの同じ性質は `tools/test-extensibility.mjs` が見ていて、絶縁変換器はそこから外したので、ここで見る。
 */
let upperEdges = 0;
const upperBad = [];
for (const m of all) {
  const list = computeCompatibles(m, cat, {});
  const t = tiersOfModel.get(m.model);
  upperEdges += list.length;
  const same = JSON.stringify(t.successor) === JSON.stringify(list.filter((c) => c.isSuccessor))
    && JSON.stringify(t.exact) === JSON.stringify(list.filter((c) => !c.isSuccessor));
  if (!same) upperBad.push(m.model);
}
check(`絶縁変換器 ${all.length} 件で、後継＋判定一致が computeCompatibles と中身も並びも同じ（候補の辺 ${upperEdges} 本）`,
  all.length > 0 && upperEdges > 0 && upperBad.length === 0, upperBad.slice(0, 5).join(' '));

/**
 * 「判定条件がすべて一致」は綴りの一致で決まる段なので、別メーカーの組が入るのは、どこかで綴りが
 * 別メーカーの語に寄ったとき（10-1-5・D32）。RPPD-JJ1AA1N-R の出力は MS3749・WGP-FZ と同じ綴り
 * `オープンコレクタ` で、入力の綴りと相数だけが RPPD を MS3749 の③から外している。
 * 綴りが寄ったときに黙って上の段に並ばないよう、上の段の全辺でメーカーが同じことを見る。
 *
 * 後半は空振りの担保。実データの上の段は全辺が同じメーカーなので、メーカーを見ない関数でも前半は通る。
 * WGP-FZ-14FK-1 を複製してメーカーだけを変えたレコードを検査の中だけで作り（`data/` には入れない）、
 * 同じ関数がその辺を別メーカーの組として見つけることを見る。
 */
const crossMakerExact = (pairs) => pairs.flatMap(([m, t]) => t.exact
  .filter((c) => c.maker !== m.maker).map((c) => `${m.model} → ${c.model}`));
const exactEdges = [...tiersOfModel.values()].reduce((s, t) => s + t.exact.length, 0);
const realCross = crossMakerExact(all.map((m) => [m, tiersOfModel.get(m.model)]));
const fkBase = all.find((d) => d.model === 'WGP-FZ-14FK-1');
const otherMaker = fkBase && { ...fkBase, id: 'VIRTUAL_WGP_FZ_14FK_1_OTHER_MAKER', model: 'WGP-FZ-14FK-1（仮想・別メーカー）', maker: '（仮想のメーカー）' };
const virtualCross = fkBase ? (() => {
  loadDevices([...all, otherMaker]);
  const t = computeTiers(fkBase, cat, {});
  loadDevices(all);
  return crossMakerExact([[fkBase, t]]);
})() : [];
check(`絶縁変換器の「判定条件がすべて一致」の辺 ${exactEdges} 本に、メーカーの違う組が無い（WGP-FZ-14FK-1 のメーカーだけを変えた仮想のレコードでは見つかる）`,
  exactEdges > 0 && realCross.length === 0 && virtualCross.includes(`WGP-FZ-14FK-1 → ${otherMaker?.model}`),
  `実データ: ${realCross.join(' / ') || '0本'} / 仮想: ${virtualCross.join(' / ') || '見つからない'}`);

/* ---- 2. 下の段の件数 ---- */

/**
 * パルス側は D1（入力 14 は接点を含まない扱い）・D4（coveredBy・overlap も出す）・D5 の組み合わせで2本（12-8）。
 * アナログ側は M2VS と渡辺電機工業の組（`docs/design-insulation-converter.md` 14-9 の表の36本）と、
 * SV-44-C と渡辺電機工業の組（16-2 の5本。SV が基準の向きだけ）と、2026-12-14 の写真の登録（D115）で足した
 * 東洋計器 DGP-2・DGP-2F、エムジー KVS-4A-C・KVS-A4-C の組（下の `D115_LOWER_TABLE`）。
 * 本数を名前に入れる。データを足して変わったら数え直して、12-8・14-9 と合わせる。
 *
 * アナログ側は本数だけでなく、14-9 の表の組と集合で突き合わせる。M2VS の行の分類を変えると組が入れ替わっても
 * 本数が同じになることがあり（同じ本数の別の組）、数だけでは気づけないため。
 */
const lowerEdges = (tier) => all.flatMap((m) => tiersOfModel.get(m.model)[tier].map((c) => ({ m, c })));
const classEdges = lowerEdges('classMatch');
const isPulseEdge = ({ m }) => typeof m.specs?.output1Signal === 'string';
const pulseClassEdges = classEdges.filter(isPulseEdge);
const analogClassEdges = classEdges.filter((e) => typeof e.m.specs?.outputSignal === 'string');
const edgeName = ({ m, c }) => `${m.model} → ${c.model}`;
const pulseNames = pulseClassEdges.map(edgeName);
/** 14-9 の「分類が一致・違いありに足される36本」の表。基準 × 候補 */
const M2VS_LOWER_TABLE = [
  [['WVP-DS-15A-1', 'WVP-DS-15A-4', 'WGP-DS-15A-1'], ['M2VS-4A-R/K/N', 'M2VS-4A-M/K/N']],
  [['WVP-DS-36P-1', 'WVP-DS-36P-3', 'WVP-DS-36P-4', 'WVP-DS-36P-5', 'WGP-DS-36P-1'], ['M2VS-A4-R/K/N', 'M2VS-A4-M/K/N']],
  [['M2VS-4A-R/K/N', 'M2VS-4A-M/K/N'], ['WVP-DS-15A-1', 'WVP-DS-15A-4', 'WGP-DS-15A-1']],
  [['M2VS-A4-R/K/N', 'M2VS-A4-M/K/N'], ['WVP-DS-36P-1', 'WVP-DS-36P-3', 'WVP-DS-36P-4', 'WVP-DS-36P-5', 'WVP-DE-36P-1', 'WGP-DS-36P-1']],
  [['M2VS-5A-R/N/Q/C03'], ['WVP-DS-13A-1', 'WVP-DE-13A-1']],
];
/**
 * 16-2 の SV-44-C の5本。SV は 0～10V DC 入力・0～10V DC 出力（IN-22・OUT-16）で、同じ分類の渡辺電機工業の
 * DC0～10V 入力・出力の5型式（どれも SV の上限 500ms より速い）が下の段に出る。逆向きは出ない（下の検査）。
 * M2VS の表とは別の配列にしたのは、どの登録で足した辺かを表の形のまま文書の節と対応させるため。
 */
const SV_LOWER_TABLE = [
  [['SV-44-C'], ['DGP-2', 'WGP-DS-15P-1', 'WVP-DE-15P-4', 'WVP-DS-15P-1', 'WVP-DS-15P-4', 'WVP-DZ-15P-1']],
];
/**
 * D115（`docs/design-photo-batch-2026-12-13.md` 13章）で足した型式の組。基準 × 候補。
 * どの組も、分類が同じで（銘板・型式コード表の綴りは寄せていない。D49）、候補の応答時間が基準と同じか速いものだけ。
 *   - DGP-2（0.5秒以下＝上限 500000μs）は、同じ上限の SV-44-C と両向き、速い渡辺電機工業の DC0～10V の5型式へ片向き
 *   - DGP-2F（500μs以下）は、500μs の WVP-DE-25R-1 と両向き、120μs の WGP-DE-25R-1 へ片向き、25ms・500μs の WVP の DC±10V から片向き
 *   - KVS（0.5s以下）は、速い渡辺電機工業の同じ分類の型式へ片向き（逆は KVS が遅いので出ない）。
 *     同じメーカーの M2VS（約25ms）は綴りが同じなので下の段ではなく判定一致に入り、この表には現れない
 *   - SVH-44-C は応答時間を持たない（銘板だけ）ので、アナログ側のどの組にも出ない（`responseWithin`）
 *   - AC-AZ4-C は分類「交流電流入力 0〜1A」の型式が他に無いので、どの組にも出ない（下の専用の検査）
 */
const D115_LOWER_TABLE = [
  [['DGP-2'], ['SV-44-C', 'WGP-DS-15P-1', 'WVP-DE-15P-4', 'WVP-DS-15P-1', 'WVP-DS-15P-4', 'WVP-DZ-15P-1']],
  [['DGP-2F'], ['WVP-DE-25R-1', 'WGP-DE-25R-1']],
  [['WVP-DS-25R-1', 'WVP-DS-25R-4', 'WVP-DS-25R-5', 'WVP-DE-25R-1'], ['DGP-2F']],
  [['KVS-4A-C'], ['WVP-DS-15A-1', 'WVP-DS-15A-4', 'WGP-DS-15A-1']],
  [['KVS-A4-C'], ['WVP-DS-36P-1', 'WVP-DS-36P-3', 'WVP-DS-36P-4', 'WVP-DS-36P-5', 'WVP-DE-36P-1', 'WGP-DS-36P-1']],
];
const wantAnalog = new Set([...M2VS_LOWER_TABLE, ...SV_LOWER_TABLE, ...D115_LOWER_TABLE].flatMap(([bases, cands]) => bases.flatMap((b) => cands.map((c) => `${b} → ${c}`))));
const gotAnalog = new Set(analogClassEdges.map(edgeName));
const analogExtra = [...gotAnalog].filter((x) => !wantAnalog.has(x));
const analogLack = [...wantAnalog].filter((x) => !gotAnalog.has(x));
check(`分類が一致・違いありの辺は ${classEdges.length} 本（パルス側 ${pulseClassEdges.length} 本＝MS3749-A-D44/H ⇔ WGP-FZ-14FK-1、`
  + `アナログ側 ${analogClassEdges.length} 本＝M2VS・SV・DGP・KVS と渡辺電機工業などの組で 14-9・16-2・D115 の表の ${wantAnalog.size} 本と同じ）`,
  pulseNames.length === 2
  && pulseNames.includes('MS3749-A-D44/H → WGP-FZ-14FK-1') && pulseNames.includes('WGP-FZ-14FK-1 → MS3749-A-D44/H')
  && pulseClassEdges.length + analogClassEdges.length === classEdges.length
  && analogClassEdges.length > 0 && analogExtra.length === 0 && analogLack.length === 0,
  `パルス側: ${pulseNames.join(' / ') || '0本'} / 表に無い辺: ${analogExtra.join(' / ') || '0本'} / 表にあって無い辺: ${analogLack.join(' / ') || '0本'}`);
check(`分類が一致・違いありの辺 ${classEdges.length} 本はすべて別メーカー`,
  classEdges.length > 0 && classEdges.every(({ c }) => !c.sameMaker));
/* ---- 2-1. 配線変更または台数増（rework）の段（docs/design-insulation-converter.md 17-3・17-8。D96〜D99） ---- */

/**
 * もとは「配線変更または台数増の辺は0本（D1 の間は作らない。順5）」だった検査を、名前と中身を合わせて直したもの（17-8）。
 * D96 で D1 が解け、WRPP-A1NNR-M2 にだけ 17-3 の表の6枚が出る。カードは「基準・候補・台数・ルール」の組で、
 * 表と集合で突き合わせる（本数だけだと、同じ本数の別の組に入れ替わっても気づけない）。
 * どの基準機でも WRPP 以外に rework が出ないことも同じ検査で見る（RPPD を含む。17-3 の見分けが効いていること）。
 */
const REWORK_TABLE = [
  ['WRPP-A1NNR-M2', 'WGP-FZ-14FK-1', 2, REWORK_RULES.perPhase],
  ['WRPP-A1NNR-M2', 'WGP-FZ-14FK-1', 1, REWORK_RULES.noPhaseB],
  ['WRPP-A1NNR-M2', 'WGP-FZ-14FC-1', 2, REWORK_RULES.perPhaseOneOutput],
  ['WRPP-A1NNR-M2', 'WGP-FZ-14FC-1', 4, REWORK_RULES.perOutput],
  ['WRPP-A1NNR-M2', 'WGP-FZ-14FC-3', 2, REWORK_RULES.perPhaseOneOutput],
  ['WRPP-A1NNR-M2', 'WGP-FZ-14FC-3', 4, REWORK_RULES.perOutput],
];
// ルール名の綴りは 17-3 の表の `rule` の列そのもの。コードの定数を直しても表と食い違えば落ちるよう、文書の綴りでも見る
const REWORK_RULE_SPELLINGS = ['相ごとに1台', 'B相を使わない場合 1台', '相ごとに1台（出力1点）', '出力ごとに1台（相ごとに2台）'];
const reworkEdges = lowerEdges('rework');
const reworkKey = ([m, c, qty, rule]) => `${m} → ${c} × ${qty}（${rule}）`;
const gotRework = reworkEdges.map(({ m, c }) => reworkKey([m.model, c.model, c.qty, c.rule]));
const wantRework = REWORK_TABLE.map(reworkKey);
check(`配線変更または台数増が必要の段は、WRPP-A1NNR-M2 の ${wantRework.length} 枚（17-3 の表の候補・台数・ルール）だけ`
  + `（実際 ${gotRework.length} 枚。ほかの基準機は0枚）`,
  gotRework.length === wantRework.length && new Set(gotRework).size === gotRework.length
  && wantRework.every((x) => gotRework.includes(x))
  && JSON.stringify(Object.values(REWORK_RULES)) === JSON.stringify(REWORK_RULE_SPELLINGS),
  `表に無い: ${gotRework.filter((x) => !wantRework.includes(x)).join(' / ') || '0枚'} / 表にあって無い: ${wantRework.filter((x) => !gotRework.includes(x)).join(' / ') || '0枚'}`);

const wrpp = all.find((d) => d.model === 'WRPP-A1NNR-M2');
const wrppTiers = wrpp ? tiersOfModel.get(wrpp.model) : null;
const twoPhaseBases = all.filter((d) => d.specs?.inputPhases === 2);
const otherRework = all.filter((m) => m.id !== wrpp?.id).flatMap((m) => tiersOfModel.get(m.model).rework.map((c) => `${m.model} → ${c.model}`));
check(`WRPP-A1NNR-M2 の後継・判定一致・分類が一致は0件のまま。2相の基準機 ${twoPhaseBases.length} 件のうち WRPP 以外（RPPD）にも、`
  + '1相の基準機にも、配線変更または台数増の候補は出ない',
  !!wrppTiers && wrppTiers.successor.length + wrppTiers.exact.length + wrppTiers.classMatch.length === 0
  && twoPhaseBases.length === 6 && otherRework.length === 0,
  wrpp ? `WRPP の上の3段 ${wrppTiers.successor.length}/${wrppTiers.exact.length}/${wrppTiers.classMatch.length} / ほかの基準機の rework: ${otherRework.join(' / ') || '0枚'}` : 'WRPP-A1NNR-M2 が data に無い');

/**
 * 相と出力の割り付け（`phaseOutputAssign`）が見分けていることを、RPPD-DD4NN1N-R で見る（17-3）。
 * RPPD-DD4NN1N-R は入力の分類（電圧パルス入力）と出力（12V電圧パルス出力）が WGP-FZ と重なるので、割り付けを
 * WRPP と同じ「分配」に書き換えた仮想のレコード（検査の中だけ。`data/` には入れない）では rework が出る。
 * 実データの0枚が、分類の重なりが無いからではなく、割り付けの値で止めていることを示す（空振りでない）。
 */
const dd4 = all.find((d) => d.model === 'RPPD-DD4NN1N-R');
const dd4Split = dd4 && { ...dd4, id: 'VIRTUAL_RPPD_DD4NN1N_R_SPLIT', model: 'RPPD-DD4NN1N-R（仮想・分配）',
  specs: { ...dd4.specs, phaseOutputAssign: PHASE_OUTPUT_ASSIGNS.split } };
// カードは作らず、口（`alternates`）の戻り値で見る。仮想の基準機には実データに無い組（MS3749 の電圧パルス入力の型式）も
// 候補に入り、その組の確認項目（第1出力 最大周波数の違い）は文を持たない。見たいのは割り付けで止めているかだけなので、カードの文に依らない形にする
const dd4SplitRework = dd4 ? (() => {
  loadDevices([...all, dd4Split]);
  try { return cat.alternates(dd4Split).filter((t) => t.tier === 'rework').map((t) => ({ model: store.byId.get(t.parts[0].id).model, qty: t.parts[0].qty })); }
  finally { loadDevices(all); }
})() : [];
check(`RPPD-DD4NN1N-R（入力1を第1出力・入力2を第2出力）は rework が0枚で、割り付けだけを「分配」に変えた仮想のレコードでは`
  + ` ${dd4SplitRework.length} 枚出る（割り付けの値で見分けている）`,
  !!dd4 && dd4.specs.phaseOutputAssign === PHASE_OUTPUT_ASSIGNS.perInput && tiersOfModel.get(dd4.model).rework.length === 0
  && dd4SplitRework.length > 0,
  dd4 ? dd4SplitRework.map((c) => `${c.model} × ${c.qty}`).join(' / ') || '仮想でも0枚' : 'RPPD-DD4NN1N-R が data に無い');

/**
 * 分類の重なり（D96・17-4）。WGP-FZ の入力 14 は「接点入力（検出 5V）」を含み、MS3749 の「接点・オープンコレクタ入力」
 * （接点に約12V を掛ける）を含まない（12-6 の決定2）。WRPP の入力は「接点入力（検出 5V）」だけ。
 */
const fzAll = all.filter((d) => d.series === 'WGP-FZ');
const fzInputs = fzAll.map((d) => signalRowOf('input', d.specs.inputSignal));
check(`WGP-FZ ${fzAll.length} 件の入力の分類は「${CONTACT_5V_CLASS}」と「電圧パルス入力」をスイッチで選ぶ（selectable）形で、`
  + '「接点・オープンコレクタ入力」を含まない。WRPP の入力は「接点入力（検出 5V）」',
  fzAll.length === 3 && fzInputs.every((r) => r.mode === 'selectable' && r.classes.includes(CONTACT_5V_CLASS)
    && r.classes.includes('電圧パルス入力') && !r.classes.includes('接点・オープンコレクタ入力'))
  && !!wrpp && JSON.stringify(signalRowOf('input', wrpp.specs.inputSignal).classes) === JSON.stringify([CONTACT_5V_CLASS]),
  fzInputs.map((r) => `${r.classes.join('・')}（${r.mode}）`).join(' / '));

/**
 * 17-4 の「両側が同じ selectable の行」の組（WGP-FZ どうし・WGP-FZ と FV）は、入力の分類が equal の「同じ」のまま。
 * 実データでその組が下の段に何本あるかも数えて名前に出す（17-4 は PR-B で数えると書いた）。
 */
const fvAll = all.filter((d) => d.series === 'WGP-FV');
const samePairs = [...fzAll, ...fvAll].flatMap((m) => [...fzAll, ...fvAll].filter((c) => c.id !== m.id).map((c) => ({ m, c })));
const notSame = samePairs.filter(({ m, c }) => rowOf(checkRows(cat, m, c), 'inputClass')?.state !== 'same');
const sameLower = samePairs.filter(({ m, c }) => ['classMatch', 'rework'].some((t) => tiersOfModel.get(m.model)[t].some((x) => x.id === c.id)));
check(`WGP-FZ・WGP-FV どうしの組 ${samePairs.length} 通りは、入力信号の分類が「同じ」のまま（下の段にある組は ${sameLower.length} 本）`,
  samePairs.length === 20 && notSame.length === 0,
  notSame.map(({ m, c }) => `${m.model} → ${c.model}`).slice(0, 5).join(' / '));

/**
 * rework のカードの確認項目（17-5-1・17-11・17-8）。6枚のカードを集め、次を見る。
 *   - 全カードに「構成」があり「現場で確認」。「入力の相数」と「入力の H と見る電圧」は出さない
 *   - 「接点に流れる電流」が「現場で確認」で、基準 10mA・候補 1mA が読める
 *   - 出力1点の2台に「出せない出力」、4台に「1つの接点に2台」（検出電流の文）、1台に「B相を使わない」
 *   - 出力1点の2つのルールでは「第2出力の分類」を出さない（17-11 の2）
 *   - 取付スペースのやることに台数（カードの qty）が出る
 */
const reworkCards = reworkEdges.map(({ c }) => c);
const byRule = (rule) => reworkCards.filter((c) => c.rule === rule);
const rowIn2 = (card, key) => card.checks.find((r) => r.key === key);
const reworkBad = [];
for (const c of reworkCards) {
  const where = `${c.model} × ${c.qty}`;
  if (rowIn2(c, 'layout')?.state !== 'field') reworkBad.push(`${where}: 構成が現場で確認でない`);
  if (rowIn2(c, 'inputPhases')) reworkBad.push(`${where}: 入力の相数の行が出る`);
  if (rowIn2(c, 'inputHighV')) reworkBad.push(`${where}: 入力の H と見る電圧の行が出る`);
  const cur = rowIn2(c, 'contactCurrent');
  if (cur?.state !== 'field' || !cur.base.includes('10mA') || !cur.cand.includes('1mA')) reworkBad.push(`${where}: 接点に流れる電流 ${JSON.stringify(cur)}`);
  const oneOut = [REWORK_RULES.perPhaseOneOutput, REWORK_RULES.perOutput].includes(c.rule);
  if (oneOut === !!rowIn2(c, 'output2Class')) reworkBad.push(`${where}: 第2出力の分類の行の有無が違う`);
  if ((c.rule === REWORK_RULES.perPhaseOneOutput) !== (rowIn2(c, 'outputsLost')?.state === 'field')) reworkBad.push(`${where}: 出せない出力`);
  const shared = rowIn2(c, 'sharedContact');
  if ((c.rule === REWORK_RULES.perOutput) !== (shared?.state === 'field' && shared.note.includes('1つの接点に2台分の検出電流が流れます'))) reworkBad.push(`${where}: 1つの接点に2台`);
  if ((c.rule === REWORK_RULES.noPhaseB) !== (rowIn2(c, 'phaseBUnused')?.state === 'field')) reworkBad.push(`${where}: B相を使わない`);
  if (!c.guide.todos.some((t) => t.startsWith(`${c.qty} 台分の取付スペースを確認する`))) reworkBad.push(`${where}: 取付スペースの台数`);
}
check(`配線変更または台数増のカード ${reworkCards.length} 枚の確認項目：構成・接点に流れる電流（基準 10mA・候補 1mA）が「現場で確認」、`
  + '出力1点の2台に「出せない出力」、4台に「1つの接点に2台」（検出電流の文）、1台に「B相を使わない」があり、'
  + '入力の相数・H と見る電圧と、出力1点のルールの第2出力の分類は出ない。取付スペースに台数が出る',
  reworkCards.length === 6 && byRule(REWORK_RULES.perPhaseOneOutput).length === 2 && byRule(REWORK_RULES.perOutput).length === 2
  && byRule(REWORK_RULES.noPhaseB).length === 1 && reworkBad.length === 0,
  reworkBad.slice(0, 5).join(' / ') || `${reworkCards.length} 枚`);

/**
 * やることの並び（17-5-1）。rework の行（構成 → 出せない出力 / 1つの接点に2台 / B相を使わない）が電源電圧より前に来る。
 */
const orderBad = reworkCards.filter((c) => {
  const t = c.guide.todos;
  const power = t.findIndex((x) => x.startsWith('盤の電源電圧'));
  const layoutText = cat.checkDefs.find((d) => d.key === 'layout').todo(rowIn2(c, 'layout'), wrpp, c);
  return !(t[0] === layoutText && power === (c.rule === REWORK_RULES.perPhase ? 1 : 2));
});
check('配線変更または台数増のカードのやることは、構成の行が先頭で、ルールの行（出せない出力・1つの接点に2台・B相を使わない）が電源電圧より前に並ぶ',
  reworkCards.length === 6 && orderBad.length === 0, orderBad.map((c) => `${c.model} × ${c.qty}: ${c.guide.todos.join(' | ')}`).join(' // '));

/* ---- 2-2. WVP-FZH の入力 12 は「電圧パルス入力」と別の分類（D94） ---- */

/**
 * `docs/design-insulation-converter.md` 15-1 の D94。PEAK TO PEAK で 0V 中心の 200mVp-p〜50Vp-p を受ける入力を、
 * H を一定の電圧で判定する「電圧パルス入力」と同じ分類にすると、しきい値で判定する機器に数百mV の信号を
 * 入れる置き換えが候補に出る（同じ分類にすると MS3749-A-D4/H と互いの下の段に入る。15-1）。
 *
 * **WVP-FZH-12F-1 の候補が0件であることは固定しない**（15-3）。同じ入力 12 の兄弟型式を後で登録すれば、
 * それらどうしは候補になってよい。見るのは次の2つだけで、兄弟は「WVP-FZH-12F-1 と入力の分類が重なる型式」として
 * 同じ側に数えるので、兄弟を足してもこの検査は落ちない。
 *   1. WVP-FZH-12F-1 の入力の分類が「電圧パルス入力」と重ならない（分類表の行を見る）
 *   2. その側の型式と「電圧パルス入力」の型式の間に、4段のどれにも候補が出ない（両方向）
 * どちらの側も0件なら NG にする（型式の名前違いや分類名の変更で、比べる組が0のまま PASS しないため）。
 */
const PULSE_INPUT_CLASS = '電圧パルス入力';
const fzhBase = all.find((d) => d.model === 'WVP-FZH-12F-1');
const inputClassesOf = (d) => (typeof d.specs?.inputSignal === 'string' ? signalRowOf('input', d.specs.inputSignal).classes : []);
const fzhClasses = fzhBase ? inputClassesOf(fzhBase) : [];
check(`WVP-FZH-12F-1 の入力の分類（${fzhClasses.join('・') || '無し'}）は「${PULSE_INPUT_CLASS}」と重ならない（D94）`,
  !!fzhBase && fzhClasses.length > 0 && !fzhClasses.includes(PULSE_INPUT_CLASS),
  fzhBase ? '' : 'WVP-FZH-12F-1 が data に無い');
const fzhSide = all.filter((d) => inputClassesOf(d).some((c) => fzhClasses.includes(c)));
const pulseInputSide = all.filter((d) => inputClassesOf(d).includes(PULSE_INPUT_CLASS));
const tierIdsOf = (d) => new Set(['successor', 'exact', 'classMatch', 'rework'].flatMap((tier) => tiersOfModel.get(d.model)[tier].map((c) => c.id)));
const crossD94 = [];
for (const f of fzhSide) {
  for (const p of pulseInputSide) {
    if (tierIdsOf(f).has(p.id)) crossD94.push(`${f.model} → ${p.model}`);
    if (tierIdsOf(p).has(f.id)) crossD94.push(`${p.model} → ${f.model}`);
  }
}
check(`WVP-FZH-12F-1 と入力の分類が重なる型式 ${fzhSide.length} 件と、「${PULSE_INPUT_CLASS}」の型式 ${pulseInputSide.length} 件の間に、`
  + `4段のどれにも候補が出ない（両方向 ${fzhSide.length * pulseInputSide.length * 2} 通り。D94）`,
  fzhSide.some((d) => d.id === fzhBase?.id) && pulseInputSide.length > 0 && crossD94.length === 0,
  crossD94.slice(0, 5).join(' / ') || `重なる側 ${fzhSide.length} 件 / 電圧パルス入力 ${pulseInputSide.length} 件`);

/* ---- 2-3. 電源電圧だけが違う組は「判定条件がすべて一致」に出る（WVP-DS-14R-1・14P-1。D95） ---- */

/**
 * 銘板の写真（D95）で登録した WVP-DS-14R-1・WVP-DS-14P-1 は、先に登録した兄弟（-14R-3 は DC24V・-14P-4 は AC110V）と
 * 電源電圧だけが違う。電源電圧は `gate` に入らない（カードの電源電圧のパネルで見せる）ので、兄弟とは
 * **上の段（判定一致）に両向きで**出て、下の段（分類が一致・違いあり／配線変更）には出ない。
 * WVP-DZ-14P-1（約200ms）は入力・出力が同じで遅いので、WVP-DZ-14P-1 → WVP-DS-14P-1 の向きだけが出る（9-2・D5）。
 *
 * 新しい2件が端に付く辺を絶縁変換器の全件・4段から両向きで集め、登録時に数えた5本と集合で突き合わせる。
 * 本数だけで見ないのは、段の取り違え（判定一致が分類が一致に落ちる）でも本数は変わらないため。
 * 前提（兄弟と違うのが電源電圧だけ）も同じ検査で見る。兄弟の値が変わって前提が崩れたまま、
 * 辺だけが偶然そろって PASS しないため。2件のどちらかが data から消えると、辺が欠けて落ちる。
 * 同じ入力・出力の兄弟を後で足したときは辺が増えて落ちるので、数え直してここを直す。
 */
const PS_ONLY_PAIRS = [['WVP-DS-14R-1', 'WVP-DS-14R-3'], ['WVP-DS-14P-1', 'WVP-DS-14P-4']];
const PS_ONLY_NEW = PS_ONLY_PAIRS.map(([a]) => a);
const PS_ONLY_WANT = [
  'WVP-DS-14R-1 →[exact] WVP-DS-14R-3', 'WVP-DS-14R-3 →[exact] WVP-DS-14R-1',
  'WVP-DS-14P-1 →[exact] WVP-DS-14P-4', 'WVP-DS-14P-4 →[exact] WVP-DS-14P-1',
  'WVP-DZ-14P-1 →[exact] WVP-DS-14P-1',
];
const psOnlyGot = all.flatMap((m) => ['successor', 'exact', 'classMatch', 'rework'].flatMap((tier) => tiersOfModel.get(m.model)[tier]
  .filter((c) => PS_ONLY_NEW.includes(m.model) || PS_ONLY_NEW.includes(c.model))
  .map((c) => `${m.model} →[${tier}] ${c.model}`)));
const psOnlyPremiseBad = PS_ONLY_PAIRS.flatMap(([a, b]) => {
  const da = all.find((d) => d.model === a);
  const db = all.find((d) => d.model === b);
  if (!da || !db) return [`${!da ? a : b} が data に無い`];
  const keys = [...new Set([...Object.keys(da.specs), ...Object.keys(db.specs)])];
  const differ = keys.filter((k) => JSON.stringify(da.specs[k]) !== JSON.stringify(db.specs[k]));
  return JSON.stringify(differ) === JSON.stringify(['powerSupply']) ? [] : [`${a} と ${b} の違う項目: ${differ.join('・') || '無し'}`];
});
const psOnlyExtra = psOnlyGot.filter((x) => !PS_ONLY_WANT.includes(x));
const psOnlyLack = PS_ONLY_WANT.filter((x) => !psOnlyGot.includes(x));
check(`電源電圧だけが違う組（WVP-DS-14R-1 ⇔ -14R-3、WVP-DS-14P-1 ⇔ -14P-4）は「判定条件がすべて一致」に両向きで出て、`
  + `WVP-DZ-14P-1（約200ms）からは WVP-DS-14P-1 への向きだけ。新しい2件が端に付く辺は4段でこの${PS_ONLY_WANT.length}本だけ`,
  psOnlyPremiseBad.length === 0 && psOnlyExtra.length === 0 && psOnlyLack.length === 0 && psOnlyGot.length === PS_ONLY_WANT.length,
  [...psOnlyPremiseBad, ...psOnlyExtra.map((x) => `余分: ${x}`), ...psOnlyLack.map((x) => `欠け: ${x}`)].join(' / '));

/* ---- 2-4. 銘板だけで登録したサムタク SHC-115 系は、どの段にも出ず、どの段にも出さない（docs/design-insulation-converter.md 18章。D103） ---- */

/**
 * SHC-115 系3件は、仕様書が見つからないので入力・出力の信号を持たない（D103）。候補は信号の種類で選ぶので、
 * **この3件を基準にしても4段とも0件、どの型式を基準にしても3件は候補に出ない**のが登録の形どおりの結果（18-3）。
 * WVP-FZH-12F-1 と違って0件を固定するのは、資料が無いまま候補が出たら、それは推測で信号が足されたか、
 * 信号を持たない組を一致に倒す経路（`signalMatch` の「両方とも無ければ一致」など）ができたかのどちらかだから。
 * 資料が見つかって信号を足すときは、この検査を候補の見込みに合わせて書き直す（D103「資料が見つかったら足す」）。
 *
 * 空振りの担保は2つ。
 *   - 3件のどれかが data に無ければ NG（型式の名前違いで、見る相手が0のまま PASS しないため）
 *   - 同じ数え方の関数を、SHC-115E24C の specs だけを WVP-DS-15P-1 のものに置き換えた仮想のデータ（`data/` には入れない）に
 *     掛けると、両向きの辺を見つけること（数え方が辺を拾えない壊れ方で、0本のまま PASS しないため）
 */
const SHC_MODELS = ['SHC-115F15E', 'SHC-115E24C', 'SHC-115E15E'];
const SHC_TIERS = ['successor', 'exact', 'classMatch', 'rework'];
/** 基準 → 候補の辺のうち、端の片方が SHC-115 系のものを「基準 →[段] 候補」で返す */
const shcEdgesOf = (devices, tiersFor) => {
  const ids = new Set(devices.filter((d) => SHC_MODELS.includes(d.model)).map((d) => d.id));
  return devices.flatMap((m) => SHC_TIERS.flatMap((tier) => tiersFor(m)[tier]
    .filter((c) => ids.has(m.id) || ids.has(c.id))
    .map((c) => `${m.model} →[${tier}] ${c.model}`)));
};
const shcMissing = SHC_MODELS.filter((model) => !all.some((d) => d.model === model));
const shcGot = shcEdgesOf(all, (m) => tiersOfModel.get(m.model));
const shcDonor = all.find((d) => d.model === 'WVP-DS-15P-1');
const shcVirtualGot = (() => {
  const target = all.find((d) => d.model === 'SHC-115E24C');
  if (!target || !shcDonor) return [];
  const virtual = all.map((d) => (d.id === target.id ? { ...d, specs: { ...shcDonor.specs } } : d));
  loadDevices(virtual);
  try { return shcEdgesOf(virtual, (m) => computeTiers(m, cat, {})); } finally { loadDevices(all); }
})();
const shcVirtualOut = shcVirtualGot.filter((x) => x.startsWith('SHC-115E24C '));
const shcVirtualIn = shcVirtualGot.filter((x) => x.endsWith(' SHC-115E24C'));
check(`サムタク SHC-115 系3件（${SHC_MODELS.join('・')}）は、基準にすると4段とも候補0件で、どの型式（${all.length} 件）を基準にしても4段のどれにも出ない`
  + `（SHC-115E24C の仕様を WVP-DS-15P-1 に置き換えた仮想のデータでは、同じ数え方が両向きの辺 ${shcVirtualGot.length} 本を見つける）`,
  shcMissing.length === 0 && shcGot.length === 0 && shcVirtualOut.length > 0 && shcVirtualIn.length > 0,
  shcMissing.length ? `data に無い: ${shcMissing.join('・')}`
    : shcGot.length ? `出た辺: ${shcGot.slice(0, 5).join(' / ')}`
      : `仮想のデータで見つけた辺: SHC-115E24C から ${shcVirtualOut.length} 本 / SHC-115E24C へ ${shcVirtualIn.length} 本`);

/* ---- 3. 応答時間の遅い候補と WGP-FV は下の段に出さない（D5） ---- */

/**
 * 「下の段に遅い組が無い」だけでは、そもそも該当する組が無くても真になる。
 * 入力・出力の分類が同じで判定一致に入らないアナログ側の組を数え、そのうち遅い側か
 * 応答時間を型式で決められない組（WGP-FV）はどれも下の段に無く、残りはすべて下の段にあることを見る。
 * M2VS を足す前（77件）は25本で、全部が遅い側か決まらない組だった（12-8）。M2VS を足して、
 * 分類が同じで速いか同じ応答時間の別メーカーの組が初めて生じた（14-9 の 65本のうち 36本）。
 * 前半は `alternates` から `responseWithin` を外すと、後半は下の段を出さなくすると落ちる。
 */
const classKey = (d, key) => (typeof d.specs?.[key] === 'string'
  ? signalRowOf(key === 'inputSignal' ? 'input' : 'output', d.specs[key]).classes.join('・') : null);
const analog = all.filter((d) => typeof d.specs?.outputSignal === 'string');
const sameClassNotExact = [];
for (const m of analog) {
  const t = tiersOfModel.get(m.model);
  for (const a of analog) {
    if (a.id === m.id || t.exact.some((c) => c.id === a.id)) continue;
    if (classKey(a, 'inputSignal') === classKey(m, 'inputSignal') && classKey(a, 'outputSignal') === classKey(m, 'outputSignal')) {
      sameClassNotExact.push({ m, a, inLower: lowerIdsOf(m).has(a.id) });
    }
  }
}
const slowOrUnknown = ({ m, a }) => typeof a.specs.responseUs !== 'number' || typeof m.specs.responseUs !== 'number'
  || a.specs.responseUs > m.specs.responseUs;
const slowPairs = sameClassNotExact.filter(slowOrUnknown);
const restPairs = sameClassNotExact.filter((e) => !slowOrUnknown(e));
check(`アナログ側で分類が同じで判定一致に入らない組 ${sameClassNotExact.length} 本のうち、候補が遅いか応答時間が型式で決まらない ${slowPairs.length} 本は下の段に無く、`
  + `残る ${restPairs.length} 本はすべて下の段にある`,
  slowPairs.length > 0 && restPairs.length > 0 && slowPairs.every((e) => !e.inLower) && restPairs.every((e) => e.inLower),
  [...slowPairs.filter((e) => e.inLower).map(({ m, a }) => `遅いのに下の段: ${m.model} → ${a.model}`),
    ...restPairs.filter((e) => !e.inLower).map(({ m, a }) => `下の段に無い: ${m.model} → ${a.model}`)].slice(0, 5).join(' / '));

/**
 * 遅い側へは下の段でも辿らない（D5）ことを、M2VS の実データの組1つで両向きに見る（14-5 の表）。
 * M2VS-A4-R/K/N（約25ms）と WVP-DE-36P-1（約500μs）は入力・出力の分類が同じで、綴りが違うので判定一致には入らない。
 * 速い WVP-DE-36P-1 は M2VS-A4-R/K/N の下の段に出て、逆向きは出ない。下の段の応答時間の条件を対称にすると後半が落ちる。
 */
const a4r = all.find((d) => d.model === 'M2VS-A4-R/K/N');
const de36 = all.find((d) => d.model === 'WVP-DE-36P-1');
const a4rLower = a4r && de36 ? lowerIdsOf(a4r).has(de36.id) : false;
const de36Lower = a4r && de36 ? lowerIdsOf(de36).has(a4r.id) : true;
check('下の段でも遅い側へは辿らない：M2VS-A4-R/K/N の下の段に WVP-DE-36P-1（約500μs）が出て、WVP-DE-36P-1 の下の段に M2VS-A4-R/K/N（約25ms）は出ない',
  !!a4r && !!de36 && a4rLower && !de36Lower,
  !a4r || !de36 ? 'M2VS-A4-R/K/N か WVP-DE-36P-1 が data に無い' : `M2VS-A4-R/K/N → WVP-DE-36P-1: ${a4rLower} / 逆: ${de36Lower}`);
/**
 * SV-44-C の候補を両向きで固定する（`docs/design-insulation-converter.md` 16-2）。
 * SV は標準応答形（上限 500ms。D51 の `responseBound: 'max'`）なので、同じ分類の5型式はどれも SV より速く、
 * SV を基準にすると下の段に5件が出て、5型式のどれを基準にしても SV は出ない（9-2 の非対称・D5）。
 * D115 で東洋計器 DGP-2（0.5秒以下＝同じ上限 500000μs、分類も同じ）を足したので、SV と DGP-2 は互いの下の段に出る
 * （同じ値は「同じか速い」に入る）。SV を候補に出す基準は DGP-2 の1件だけで、それ以外の型式を基準にしても SV は出ない。
 * 同じ D115 の SVH-44-C は SV を後継に指すが、応答時間を持たないので gate が通さず、SV を候補に出さない（`responseWithin`）。
 * 上の検査（下の段の辺の集合）は SV が基準の向きしか見ないので、逆向きの0件は全件の全段を走査してここで見る。
 * 判定一致の段も見るのは、綴りを渡辺電機工業の `DC0～10V` に寄せると（D49 に反すると）上の段に入るため。
 * SV の応答時間を 25ms などに書き換えると逆向きの辺が生じて落ち、SV を消すと「data に無い」で落ちる。
 */
const sv = all.find((d) => d.model === 'SV-44-C');
const SV_WANT = SV_LOWER_TABLE[0][1];
/** SV を候補に出してよい基準。SV と同じ上限 500000μs で分類が同じ型式（D115 の DGP-2）だけ */
const SV_REVERSE_WANT = ['DGP-2'];
const svTiers = sv ? tiersOfModel.get(sv.model) : null;
const svLowerGot = svTiers ? svTiers.classMatch.map((c) => c.model).sort() : [];
const svUpperGot = svTiers ? [...svTiers.successor, ...svTiers.exact, ...svTiers.rework].map((c) => c.model) : [];
const svReverse = sv ? all.filter((m) => m.id !== sv.id).flatMap((m) => {
  const t = tiersOfModel.get(m.model);
  return [...t.successor, ...t.exact, ...t.classMatch, ...t.rework].filter((c) => c.id === sv.id).map(() => m.model);
}) : [];
check(`SV-44-C の候補は「分類が一致・違いあり」の${SV_WANT.length}件（${SV_WANT.join('・')}）だけで、ほかの段は0件。`
  + `SV-44-C を候補に出す基準は同じ上限 500ms の ${SV_REVERSE_WANT.join('・')} だけ（ほかの型式には SV の上限 500ms が遅い側。9-2・D5）`,
  !!sv && JSON.stringify(svLowerGot) === JSON.stringify([...SV_WANT].sort()) && svUpperGot.length === 0
  && JSON.stringify(svReverse) === JSON.stringify(SV_REVERSE_WANT),
  !sv ? 'SV-44-C が data に無い'
    : `下の段: ${svLowerGot.join(' / ') || '0件'} / ほかの段: ${svUpperGot.join(' / ') || '0件'} / SV-44-C を候補に出す基準: ${svReverse.join(' / ') || '0件'}`);
/**
 * WGP-FV は実データでは分類の同じ相手がいない（2件は出力が違う）ので、上の走査では対象0件になる。
 * `test-insulation-response.mjs` と同じく電源だけを変えた仮想の組を検査の中だけで作り（`data/` には入れない）、
 * 下の段にも出ないこと、応答時間を同じ値で与えると判定一致に入ること（止めているのが応答時間だけ）を見る。
 */
const fv = all.find((d) => d.model === 'WGP-FV-14A-1');
const fvVirtual = fv && { ...fv, id: 'VIRTUAL_WGP_FV_14A_3', model: 'WGP-FV-14A-1（仮想・電源違い）', specs: { ...fv.specs, powerSupply: 'DC24V' } };
const tiersWith = (m, extra) => {
  loadDevices([...all, ...extra]);
  const t = computeTiers(m, cat, {});
  loadDevices(all);
  return t;
};
const fvTiers = fv ? tiersWith(fv, [fvVirtual]) : null;
const withRes = (d) => ({ ...d, specs: { ...d.specs, responseUs: 200000 } });
const fvResTiers = fv ? tiersWith(withRes(fv), [withRes(fvVirtual)]) : null;
check('応答時間が型式で決まらない WGP-FV どうしは下の段にも出ない（WGP-FV-14A-1 の電源だけ変えた仮想の組で確認）',
  !!fvTiers && fvTiers.exact.length === 0 && fvTiers.classMatch.length === 0
  && fvResTiers.exact.some((c) => c.id === fvVirtual.id),
  fv ? `下の段 ${fvTiers.classMatch.length} 件 / 応答時間を与えたときの判定一致 ${fvResTiers.exact.length} 件` : 'WGP-FV-14A-1 が data に無い');

/* ---- 3b. 第2出力の条件（5-1。仮想の組で固定する。8-1） ---- */

/**
 * 第2出力は「両方無いか、候補が基準の分類をすべて持つ（equal・covers）」だけを通し、coveredBy・overlap は通さない。
 * 第2出力をスイッチで選ぶ登録品が無いので、実データでは coveredBy・overlap になる組が0本で、
 * 条件を緩めても誰も落ちない。WGP-FZ-14FK-1 を複製して第2出力だけを第1出力と同じスイッチで選ぶ綴り
 * （5V・12V電圧パルス・オープンコレクタ）にしたレコードを検査の中だけで作り（`data/` には入れない）、
 *   - それが基準なら MS3749-A-D44/H（第2出力 12V電圧パルスのみ）は coveredBy なので下の段に出ない
 *   - 向きを逆にすると covers なので出る
 *   - 第2出力を元の綴りに戻した同じ仮想レコードが基準なら出る（止めているのが第2出力の条件だけ）
 * を見る。
 */
const fk1 = all.find((d) => d.model === 'WGP-FZ-14FK-1');
const d44 = all.find((d) => d.model === 'MS3749-A-D44/H');
const out2Virtual = fk1 && {
  ...fk1, id: 'VIRTUAL_WGP_FZ_14FF_1', model: 'WGP-FZ-14FK-1（仮想・第2出力を選択式）',
  specs: { ...fk1.specs, output2Signal: fk1.specs.output1Signal },
};
const out2Plain = fk1 && { ...out2Virtual, id: 'VIRTUAL_WGP_FZ_14FK_1', model: 'WGP-FZ-14FK-1（仮想・複製）', specs: { ...fk1.specs } };
const inLower = (t, d) => !!t && t.classMatch.some((c) => c.id === d.id);
const vBase = fk1 && d44 ? tiersWith(out2Virtual, [out2Virtual]) : null;
const vCand = fk1 && d44 ? tiersWith(d44, [out2Virtual]) : null;
const vPlain = fk1 && d44 ? tiersWith(out2Plain, [out2Plain]) : null;
check('第2出力が基準より狭い候補（coveredBy）は下の段に出ない（WGP-FZ-14FK-1 の第2出力だけを選択式にした仮想の組で確認）',
  !!vBase && !inLower(vBase, d44) && vBase.exact.length === 0,
  vBase ? `仮想→D44/H の下の段: ${vBase.classMatch.map((c) => c.model).join(' | ') || '0件'}` : 'WGP-FZ-14FK-1 か MS3749-A-D44/H が data に無い');
check('向きを逆にすると（第2出力が covers）下の段に出て、第2出力を元の綴りに戻した複製が基準でも出る（止めているのは第2出力の条件だけ）',
  inLower(vCand, out2Virtual) && inLower(vPlain, d44),
  `D44/H→仮想 ${inLower(vCand, out2Virtual)} / 複製→D44/H ${inLower(vPlain, d44)}`);
/**
 * 第2出力が「現場で確認」になるのはこの仮想の組だけ（実データに第2出力をスイッチで選ぶ登録品が無い）。
 * やることに第2出力のスイッチの行が、第1出力の行の直後に出ることを見る（設計 2-7-4。並びは `todoOrder`）。
 */
const vCandTodos = vCand?.classMatch.find((c) => c.id === out2Virtual.id)?.guide.todos ?? [];
const out2At = vCandTodos.indexOf('第2出力のディップスイッチを「12V電圧パルス」に設定する');
check('第2出力が covers の候補では、やることに第2出力のスイッチの行が第1出力の行の直後に出る（仮想の組で確認）',
  out2At > 0 && vCandTodos[out2At - 1] === '第1出力のディップスイッチを「12V電圧パルス」に設定する',
  vCandTodos.join(' | ') || '下の段に無い');

/* ---- 4. 確認項目の向き（3-5・12-6 の決定1） ---- */

/**
 * 「入力の H と見る電圧」は、MS3749 が基準・WGP-FZ が候補なら必ず「現場で確認」、逆向きは「同じ」。
 * 向きの違う組が実在すること、その組は「同じ」の側がいつも候補のほうが広いこと、比べ方を対称な
 * `range` に差し替えると向きの違う組が0本になること（この検査が空振りしていないこと）を見る。
 */
const reverseOf = (m, c) => tiersOfModel.get(c.model).classMatch.find((x) => x.id === m.id);
function directional(category, key) {
  const out = [];
  for (const { m, c } of classEdges) {
    const back = reverseOf(m, c);
    if (!back) continue;
    const there = rowOf(checkRows(category, m, c), key);
    const here = rowOf(checkRows(category, c, m), key);
    if (there && here && there.state !== here.state) out.push({ m, c, there: there.state, back: here.state });
  }
  return out.filter(({ m, c }) => m.model < c.model);
}
const highV = directional(cat, 'inputHighV');
check(`入力の H と見る電圧の状態が向きで入れ替わる組が実在する（${highV.length} 組）`,
  highV.length === 1 && highV[0].m.model === 'MS3749-A-D44/H'
  && highV[0].there === 'field' && highV[0].back === 'same',
  highV.map((x) => `${x.m.model}→${x.c.model} ${x.there} / 逆 ${x.back}`).join(' | ') || '0組');
const rangeOf = (d) => signalRowOf('input', d.specs.inputSignal).highV;
const wideSide = highV.every(({ m, c, there }) => {
  const [base, cand] = there === 'same' ? [m, c] : [c, m];
  return rangeOf(cand).min <= rangeOf(base).min && rangeOf(base).max <= rangeOf(cand).max;
});
check('その組はすべて「同じ」になる向きで候補の範囲のほうが広い', highV.length > 0 && wideSide);
const symmetricCat = { ...cat, checkDefs: cat.checkDefs.map((d) => (d.key === 'inputHighV' ? { ...d, compare: 'range' } : d)) };
const symHighV = directional(symmetricCat, 'inputHighV');
check('比べ方を対称な range に差し替えると、向きの違う組が0本になる（この検査が空振りでない）',
  symHighV.length === 0 && highV.length > 0, `差し替え後 ${symHighV.length} 組 / 現在 ${highV.length} 組`);

/**
 * 第1出力の分類は、候補がスイッチで選ぶ側なら covers、逆向きは coveredBy（3-4・3-5）。どちらも「現場で確認」。
 */
// 第1出力の分類はパルス側の組だけの項目（アナログ側は「出力信号の分類」。14-6）なので、パルス側の辺だけを見る
const out1 = pulseClassEdges.map(({ m, c }) => ({ m, c, rel: rowOf(c.checks, 'output1Class')?.relation, state: rowOf(c.checks, 'output1Class')?.state }));
const coversPair = out1.filter((x) => x.rel === 'covers');
check(`第1出力の分類は向きで covers ⇔ coveredBy に入れ替わり、どちらも現場で確認（covers ${coversPair.length} 本）`,
  out1.length > 0 && coversPair.length > 0 && coversPair.every((x) => out1.some((y) => y.m.id === x.c.id && y.c.id === x.m.id && y.rel === 'coveredBy'))
  && out1.every((x) => x.state === 'field'),
  out1.map((x) => `${x.m.model}→${x.c.model} ${x.rel}/${x.state}`).join(' | '));

/* ---- 5. 第1出力と第2出力の間の絶縁（資料の値。向きがある） ---- */

/**
 * 値は資料から系列と出力の組み合わせで決まる（`insulation.mjs` の `OUTPUT_ISOLATION`）。
 * 2出力型のうち、資料から読み取れないと宣言した系列（`OUTPUT_ISOLATION_UNREADABLE`。RPPD。D39）を除く全件が値を持ち
 * （資料の値の付け忘れは「未登録」になって画面では読み取れない場合と見分けがつかない）、同電位と絶縁の両方が実在することを見る。
 *
 * もとは「2出力型の全件に値がある」の1件だった。RPPD を足すとそのままでは落ちるが、消さずに2つに分けた。
 * 宣言から系列を外すと前者が落ち、宣言した系列に推測の値を足すと後者が落ちる。
 */
const isoDef = cat.checkDefs.find((d) => d.key === 'outputIsolation');
const twoOut = all.filter((d) => typeof d.specs?.output2Signal === 'string');
const unreadableOut = twoOut.filter((d) => OUTPUT_ISOLATION_UNREADABLE.includes(d.series));
const isoVals = twoOut.filter((d) => !OUTPUT_ISOLATION_UNREADABLE.includes(d.series)).map((d) => ({ d, v: isoDef.read(d) }));
const samePot = isoVals.filter((x) => x.v?.coupled === 1);
const isolated = isoVals.filter((x) => x.v?.coupled === 0);
check(`2出力型 ${twoOut.length} 件のうち、資料から読み取れないと宣言した系列（${OUTPUT_ISOLATION_UNREADABLE.join('・')} ${unreadableOut.length} 件）を除く全件に出力間の絶縁の資料の値がある（同電位 ${samePot.length} 件・絶縁 ${isolated.length} 件）`,
  isoVals.length > 0 && samePot.length > 0 && isolated.length > 0 && samePot.length + isolated.length === isoVals.length,
  isoVals.filter((x) => !x.v).map((x) => x.d.model).join(' / '));

/**
 * 宣言した系列は data に1件以上あり（宣言が古くならない）、全件が値を持たず、確認項目が「未登録・現物で確認」になる。
 * 確認項目は、同じレコードの複製を候補にした組で見る（RPPD は実データの下の段に出ないため。13-8）。
 */
const unreadableBySeries = OUTPUT_ISOLATION_UNREADABLE.map((series) => {
  const recs = all.filter((d) => d.series === series);
  const bad = recs.filter((d) => {
    const row = rowOf(checkRows(cat, d, { ...d, id: `VIRTUAL_${d.id}` }), 'outputIsolation');
    return isoDef.read(d) !== undefined || row?.state !== 'missing';
  });
  return { series, n: recs.length, bad };
});
check('出力間の絶縁を読み取れないと宣言した系列は data に1件以上あり、全件が値を持たない（「未登録・現物で確認」になる）',
  unreadableBySeries.length > 0 && unreadableBySeries.every((x) => x.n > 0 && x.bad.length === 0),
  unreadableBySeries.map((x) => `${x.series} ${x.n} 件（値を持つか未登録にならない: ${x.bad.map((d) => d.model).join(' / ') || '0件'}）`).join(' | ') || '宣言が空');

/**
 * 基準が同電位・候補が絶縁 → 現場で確認、基準が絶縁・候補が同電位 → 違う。実データの下の段に1組ある。
 * 比べ方を向きの無い equal に差し替えると、向きの違う組が0本になること（空振りでない）も見る。
 */
const iso = directional(cat, 'outputIsolation');
check(`出力間の絶縁の状態が向きで入れ替わる組が実在する（${iso.length} 組。同電位→絶縁は現場で確認、絶縁→同電位は違う）`,
  iso.length === 1 && iso[0].m.model === 'MS3749-A-D44/H' && iso[0].there === 'field' && iso[0].back === 'differs',
  iso.map((x) => `${x.m.model}→${x.c.model} ${x.there} / 逆 ${x.back}`).join(' | ') || '0組');
const symIsoCat = { ...cat, checkDefs: cat.checkDefs.map((d) => (d.key === 'outputIsolation' ? { ...d, compare: 'equal' } : d)) };
check('出力間の絶縁の比べ方を equal に差し替えると、向きの違う組が0本になる（この検査が空振りでない）',
  directional(symIsoCat, 'outputIsolation').length === 0 && iso.length > 0);

/** 1出力型どうしの組には行を出さない。片方が2出力型なら出す（applies） */
const oneA = all.find((d) => d.model === 'MS3749-A-D4/H');
const oneRows = oneA ? checkRows(cat, oneA, { ...oneA, id: 'VIRTUAL_COPY' }) : [];
const mixedRows = oneA && d44 ? checkRows(cat, oneA, d44) : [];
check('1出力型どうしの組には「第1出力と第2出力の間の絶縁」の行を出さず、片方が2出力型なら出す（MS3749-A-D4/H で確認）',
  oneRows.length > 0 && !rowOf(oneRows, 'outputIsolation') && !!rowOf(mixedRows, 'outputIsolation'),
  `1出力どうし: ${rowOf(oneRows, 'outputIsolation') ? '出る' : '出ない'} / D4/H と D44/H: ${rowOf(mixedRows, 'outputIsolation') ? '出る' : '出ない'}`);

/* ---- 6. アナログ側の下の段のカード（docs/design-insulation-converter.md 14-6・14-9 の検査の案1〜4。D52〜D54・D62・D63） ---- */

/**
 * PR-B1 の時点では実データにアナログ側の下の段の組が1本も無かった（M2VS の登録は PR-B2。14-10）ので、`phasesMatch`・WGP-FV と同じく、
 * 仮想の組を検査の中だけで作って固定した（`data/` には入れない）。M2VS を登録した今は実データにアナログ側の下の段が 36 本あり、
 * 案4 の走査はその実データのカードも含む。仮想の組を残すのは、入力抵抗・許容負荷抵抗・電源電圧が違い応答時間が速い組と、
 * 応答時間だけが同じ組を、同じ基準（WVP-DS-15A-1）の下で1組ずつ固定でき、実データの組み合わせが変わっても検査の前提が崩れないため。
 *
 * WVP-DS-15A-1 を複製してメーカーを変えた2件を作る。片方は応答時間を速くし（500μs）、入力抵抗・許容負荷抵抗・
 * 電源電圧も変える（14-6 の例1・例2 の「違う」がそろう形）。もう片方は応答時間を基準と同じにする。
 *
 * **分類表の行を検査の中だけで足す。** 綴りが基準と同じだと `gate` を通って「判定条件がすべて一致」に入り、
 * 下の段に来ない（下の段は綴りが違い分類が同じ組。M2VS の `0～10V DC` 対 `DC0～10V` がその形）。
 * そこで、既存の分類の綴りだけを変えた仮想の行を `SIGNAL_CLASS_ROWS` に足し、走査が終わったら必ず外す。
 * ファイルの分類表は変えないので、`verify-data` が見る文書・コード・データの突き合わせには触れない。
 */
const ANALOG_ITEMS_PULSE_ONLY = ['inputHighV', 'inputPhases', 'output1Class', 'output1MaxFreqHz', 'outputRating'];
const ANALOG_ITEMS_OUTPUT2 = ['output2Class', 'output2MaxFreqHz', 'outputIsolation'];
const ds15 = all.find((d) => d.model === 'WVP-DS-15A-1');
const virtualRows = ds15 ? [
  { ...signalRowOf('input', ds15.specs.inputSignal), src: 'VIRTUAL-IN', spelling: `${ds15.specs.inputSignal}（仮想）` },
  { ...signalRowOf('output', ds15.specs.outputSignal), src: 'VIRTUAL-OUT', spelling: `${ds15.specs.outputSignal}（仮想）` },
] : [];
const analogVirtual = (suffix, specs) => ({
  ...ds15, id: `VIRTUAL_WVP_DS_15A_1_${suffix}`, model: `WVP-DS-15A-1（仮想・別メーカー・${suffix === 'FAST' ? '速い' : '応答時間が同じ'}）`,
  maker: '（仮想のメーカー）',
  specs: { ...ds15.specs, inputSignal: virtualRows[0].spelling, outputSignal: virtualRows[1].spelling, ...specs },
});
const vFast = ds15 && analogVirtual('FAST', { responseUs: 500, inputResistance: '1MΩ以上', outputLoad: '550Ω以下', powerSupply: 'DC24V' });
const vSameRes = ds15 && analogVirtual('SAME', {});
/** 仮想の行と組を足して下の段の全カードを集める。壊したときに例外で止まっても、検査として NG を出すよう捕まえる */
const lowerCardsWithVirtual = (() => {
  if (!ds15) return { cards: [], error: 'WVP-DS-15A-1 が data に無い' };
  SIGNAL_CLASS_ROWS.push(...virtualRows);
  try {
    loadDevices([...all, vFast, vSameRes]);
    // 下の段の両方（分類が一致・配線変更または台数増）。rework のカードの新しい項目（構成など）も、やることの文と並びを見る
    const cards = devicesOf('insulation').flatMap((m) => {
      const t = computeTiers(m, cat, {});
      return [...t.classMatch, ...t.rework].map((c) => ({ m, c }));
    });
    return { cards, error: '' };
  } catch (e) {
    return { cards: [], error: e.message };
  } finally {
    SIGNAL_CLASS_ROWS.splice(SIGNAL_CLASS_ROWS.length - virtualRows.length, virtualRows.length);
    loadDevices(all);
  }
})();
const cardOf = (base, cand) => lowerCardsWithVirtual.cards.find(({ m, c }) => m.model === base && c.id === cand?.id)?.c;
const fastCard = cardOf('WVP-DS-15A-1', vFast);
const sameCard = cardOf('WVP-DS-15A-1', vSameRes);
const virtualCards = [fastCard, sameCard].filter(Boolean);
const keysOf = (card) => card.checks.map((r) => r.key);

/**
 * 案1。パルス側だけの項目と、両方とも持たない第2出力の項目（出力間の絶縁を含む）とオプション（D52）は、
 * アナログ側のカードに行が出ない。`applies` を1つでも外すと「未登録」の行が出て落ちる。
 * 空振りでないことは、同じ項目がパルス側の実データの2枚には出ていることで見る（`applies` が全部の組で行を消していない）。
 */
const leaked = virtualCards.flatMap((card) => keysOf(card)
  .filter((k) => [...ANALOG_ITEMS_PULSE_ONLY, ...ANALOG_ITEMS_OUTPUT2, 'option'].includes(k)).map((k) => `${card.model}: ${k}`));
// パルス側の項目が出ることは、パルス側の実データの2枚で見る（アナログ側の実データのカードには出ないのが正しい）
const pulseCards = pulseClassEdges.map(({ c }) => c);
const pulseHasAll = pulseCards.length > 0 && pulseCards.every((card) => [...ANALOG_ITEMS_PULSE_ONLY, ...ANALOG_ITEMS_OUTPUT2, 'option']
  .every((k) => keysOf(card).includes(k)));
check('アナログ側の下の段のカードに、パルス側だけの項目（入力の H と見る電圧・入力の相数・第1出力 最大周波数・出力の定格）と、'
  + '両方とも持たない第2出力の行とオプションの行が出ない（WVP-DS-15A-1 のメーカーと応答時間を変えた仮想の組で確認。パルス側の2枚には出る）',
  virtualCards.length === 2 && leaked.length === 0 && pulseHasAll,
  lowerCardsWithVirtual.error || `${leaked.join(' / ') || '漏れ無し'} / パルス側の2枚に全項目: ${pulseHasAll}`);

/**
 * 案2。新設の2項目（許容負荷抵抗・応答時間）がアナログ側のカードに出て、応答時間は向きのある `atMost` で、
 * 速い候補は「現場で確認」・同じ値は「同じ」になる。比べ方を `equal` にすると速い候補が「違う」になって落ちる。
 */
const rowIn = (card, key) => card?.checks.find((r) => r.key === key);
check('同じ仮想の組のカードに許容負荷抵抗と応答時間の行が出て、速い候補の応答時間は「現場で確認」、同じ値は「同じ」になる',
  !!fastCard && !!sameCard && !!rowIn(fastCard, 'outputLoad') && !!rowIn(sameCard, 'outputLoad')
  && rowIn(fastCard, 'responseUs')?.state === 'field' && rowIn(sameCard, 'responseUs')?.state === 'same',
  lowerCardsWithVirtual.error || virtualCards.map((card) => `${card.model}: 許容負荷抵抗 ${rowIn(card, 'outputLoad')?.state ?? '行が無い'}・`
    + `応答時間 ${rowIn(card, 'responseUs')?.state ?? '行が無い'}`).join(' / '));

/**
 * 案3。アナログ側は出力が1系統なので「第1出力」と呼ばない（`summary` の「WVP は出力が1系統なので『第1』と呼ばない」を
 * カードにも当てる）。要約の2行と表の見出しの両方で見る。出力の分類の項目を分けずに戻すと「第1出力の方式」が出て落ちる。
 */
const gistWords = (card) => [...card.guide.same, ...card.guide.differs];
const calledFirst = virtualCards.flatMap((card) => [...gistWords(card), ...card.checks.map((r) => r.label)]
  .filter((w) => w.includes('第1出力')).map((w) => `${card.model}: ${w}`));
check('アナログ側の下の段のカードの要約で、出力を「出力の方式」と呼び「第1出力」と呼ばない',
  virtualCards.length === 2 && virtualCards.every((card) => gistWords(card).includes('出力の方式')) && calledFirst.length === 0,
  lowerCardsWithVirtual.error || `${calledFirst.join(' / ') || '第1出力と呼ぶ語は無い'} / 要約 ${virtualCards.map((card) => gistWords(card).join('・')).join(' | ')}`);

/**
 * 案4。下の段の全カード（実データのパルス側2枚＋仮想の組）で、「違う」「現場で確認」の項目すべてに、やることの文と並びがある。
 * コアは欠けを例外で止める（`cardGuide`）ので、例外は捕まえて NG にする。やることの行の数が「違う」「現場で確認」の項目の数
 * ＋別メーカーの行＋登録の無い項目の行と合うことも見る（黙って行が落ちていない）。
 * 対象が0件や、アナログ側の新しい項目が1つも「違う」「現場で確認」にならない形では通さない
 * （入力抵抗・許容負荷抵抗・応答時間の todo を消したら落ちることを、検査の中で担保する）。
 */
const todoOrder = cat.todoOrder || [];
const defsByKey = new Map(cat.checkDefs.map((d) => [d.key, d]));
const openRows = lowerCardsWithVirtual.cards.flatMap(({ m, c }) => c.checks
  .filter((r) => r.state === 'differs' || r.state === 'field').map((r) => ({ m, c, r })));
const noTodo = openRows.filter(({ r }) => typeof defsByKey.get(r.key)?.todo !== 'function' || !todoOrder.includes(r.key));
const lineCountBad = lowerCardsWithVirtual.cards.filter(({ c }) => {
  const open = c.checks.filter((r) => r.state === 'differs' || r.state === 'field').length;
  const missing = c.checks.some((r) => r.state === 'missing') ? 1 : 0;
  return c.guide.todos.length !== open + (c.sameMaker ? 0 : 1) + missing;
});
const openKeys = new Set(openRows.map(({ r }) => r.key));
const analogOpen = ['inputResistance', 'outputLoad', 'responseUs'].filter((k) => openKeys.has(k));
check(`絶縁変換器の下の段の全カード（${lowerCardsWithVirtual.cards.length} 枚。実データ ${classEdges.length + reworkEdges.length} 枚`
  + `〔分類が一致 ${classEdges.length}（パルス側 ${pulseClassEdges.length}・アナログ側 ${analogClassEdges.length}）・配線変更または台数増 ${reworkEdges.length}〕＋仮想の組）で、`
  + `「違う」「現場で確認」の項目すべて（${openRows.length} 行）にやることの文と並びがある`,
  !lowerCardsWithVirtual.error && lowerCardsWithVirtual.cards.length > classEdges.length + reworkEdges.length && classEdges.length > 0
  && reworkEdges.length > 0 && lowerCardsWithVirtual.cards.filter(({ c }) => c.tier === 'rework').length === reworkEdges.length
  && openRows.length > 0 && noTodo.length === 0 && lineCountBad.length === 0 && analogOpen.length === 3,
  lowerCardsWithVirtual.error || [
    noTodo.map(({ m, c, r }) => `${m.model} → ${c.model}: ${r.key}`).join(' / '),
    lineCountBad.map(({ m, c }) => `${m.model} → ${c.model} の行数`).join(' / '),
    `アナログ側の項目で開いたもの: ${analogOpen.join('・') || '無し'}`,
  ].filter(Boolean).join(' | '));

/**
 * やることの並び（D54）。アナログ側で入力抵抗 → 許容負荷抵抗 → 応答時間が、電源電圧の後・別メーカーの端子の前に並ぶ。
 * パルス側の並びは smoke が2枚のやることの全行で固定している（ここで二重に持たない）。
 */
const fastTodos = fastCard?.guide.todos ?? [];
const wantFastTodos = [
  '盤の電源電圧が候補の範囲（DC24V）に入るか確認する',
  '送り側の機器が候補の入力抵抗（1MΩ以上）で働くか確認する',
  '受け側（負荷）の抵抗が候補の許容負荷抵抗（550Ω以下）に入るか確認する',
  '応答が速くなる（約25ms → 約500μs）。受け側の制御で困らないか確認する',
  '別メーカーのため、端子の並びを確認して配線する',
];
check('アナログ側の仮想の組のやることが、電源電圧 → 入力抵抗 → 許容負荷抵抗 → 応答時間 → 別メーカーの端子の順に並ぶ（D54）',
  JSON.stringify(fastTodos) === JSON.stringify(wantFastTodos),
  lowerCardsWithVirtual.error || fastTodos.map((t, i) => `${i + 1}. ${t}`).join(' | ') || '下の段に無い');

/* ---- 7. 最大周波数のやることと、やることの文の括弧（PR #89 のレビューの指摘） ---- */

/**
 * 第1出力・第2出力の最大周波数の行は `equal` で比べ、値の違う組では「違う」になる。`todo` が無かった間は、
 * その組が下の段に入ると `cardGuide` が例外を投げ、③が開かなかった。今の登録では「違う」になるカードが無い
 * （下の段の最大周波数の行は、片方が値を持たない「未登録」だけ）ことを先に数え、そのうえで値だけを変えた
 * 仮想の組で、例外にならずにやることの文が出ることを見る。
 *
 * 仮想の組は、実データの下の段にある MS3749-A-D44/H（基準。第1・第2出力とも 200kHz）⇔ WGP-FZ-14FK-1（候補。持たない）の
 * 候補を複製し、最大周波数だけを 100kHz にしたもの（検査の中だけ。`data/` には入れない。実在の根拠が無い）。
 * 文の並びが依頼の指定（出力の方式の後ろ、外形寸法の前）にあることも見る。
 */
const FREQ_KEYS = ['output1MaxFreqHz', 'output2MaxFreqHz'];
const realLowerCards = [...classEdges, ...reworkEdges];
const realFreqRows = realLowerCards.flatMap(({ m, c }) => c.checks.filter((r) => FREQ_KEYS.includes(r.key)).map((r) => ({ m, c, r })));
const realFreqDiffers = realFreqRows.filter(({ r }) => r.state === 'differs');
check(`今の登録の下の段のカード ${realLowerCards.length} 枚で、最大周波数の行（${realFreqRows.length} 行）が「違う」になるカードは無い`,
  realLowerCards.length > 0 && realFreqRows.length > 0 && realFreqDiffers.length === 0,
  realFreqDiffers.map(({ m, c, r }) => `${m.model} → ${c.model}: ${r.key}`).join(' / ') || `${realFreqRows.length} 行`);

const fzFreq = fkBase && { ...fkBase, id: 'VIRTUAL_WGP_FZ_14FK_1_FREQ', model: 'WGP-FZ-14FK-1（仮想・最大周波数 100kHz）',
  specs: { ...fkBase.specs, output1MaxFreqHz: 100000, output2MaxFreqHz: 100000 } };
const freqCase = (() => {
  if (!d44 || !fzFreq) return { error: 'MS3749-A-D44/H か WGP-FZ-14FK-1 が data に無い' };
  loadDevices([...all, fzFreq]);
  try {
    return { card: computeTiers(store.byId.get(d44.id), cat, {}).classMatch.find((c) => c.id === fzFreq.id) || null };
  } catch (e) {
    return { error: e.message };
  } finally {
    loadDevices(all);
  }
})();
const freqTodos = freqCase.card?.guide.todos ?? [];
const freqLines = ['使っているパルスの周波数が候補の第1出力の最大周波数（100kHz）以下かを確認する',
  '使っているパルスの周波数が候補の第2出力の最大周波数（100kHz）以下かを確認する'];
const at = (t) => freqTodos.indexOf(t);
const outputClassLine = freqTodos.findIndex((t) => t.includes('第1出力のディップスイッチ') || t.includes('第2出力のディップスイッチ'));
const dimsLine = freqTodos.findIndex((t) => t.startsWith('取付スペースを確認する'));
check('最大周波数だけが違う仮想の組（MS3749-A-D44/H → WGP-FZ-14FK-1 の最大周波数を 100kHz にした複製）で、例外にならず、'
  + '第1・第2出力の最大周波数が「違う」になり、やることに2つの文が出力の方式の後ろ・外形寸法の前に並ぶ',
  !freqCase.error && !!freqCase.card
  && FREQ_KEYS.every((k) => rowOf(freqCase.card.checks, k)?.state === 'differs')
  && freqLines.every((t) => at(t) >= 0) && at(freqLines[0]) < at(freqLines[1])
  && outputClassLine >= 0 && outputClassLine < at(freqLines[0]) && dimsLine > at(freqLines[1]),
  freqCase.error || (freqCase.card ? freqTodos.map((t, i) => `${i + 1}. ${t}`).join(' | ') : '仮想の候補が下の段に無い'));

/**
 * 接点に流れる電流のやることの文に括弧の入れ子を作らない（IN-15。`contactCurrent` の値と注記を分けた理由）。
 * 「接点が候補の電流（…）でも確実に働くかを確認する」に、注記つきの値を入れると「（OFF時5V、ON時1mA（残留電圧…））」になった。
 * 下の段の全カード（実データ）で、接点の電流の行が「違う」「現場で確認」のカードのやることの、その項目の文を集め、
 * 全角・半角の括弧の深さが 1 を超えないことを見る。WRPP の rework の6枚すべてにこの文があり、
 * 注記が別の文として出ることも見る（対象0件で通さない）。
 * 見るのはこの項目の文だけ。入力の方式のやること（`inputTodo`）は分類名「接点入力（検出 5V）」を括弧の中に出すので
 * 入れ子になるが、方式の名前は分類名のまま出すと 17-11 で決めていて、この PR の範囲ではない。
 */
const parenDepth = (t) => {
  let d = 0; let max = 0;
  for (const ch of t) {
    if (ch === '（' || ch === '(') max = Math.max(max, ++d);
    else if (ch === '）' || ch === ')') d--;
  }
  return max;
};
const contactDef = cat.checkDefs.find((d) => d.key === 'contactCurrent');
const allTodoLines = realLowerCards.flatMap(({ m, c }) => c.checks
  .filter((r) => r.key === 'contactCurrent' && (r.state === 'differs' || r.state === 'field'))
  .map((r) => ({ m, c, t: contactDef.todo(r, m, c) })))
  .filter(({ c, t }) => c.guide.todos.includes(t));
const nested = allTodoLines.filter(({ t }) => parenDepth(t) > 1);
const contactLine = '接点が候補の電流（OFF時5V、ON時1mA）でも確実に働くかを確認する。候補の資料の注記：残留電圧が1.5V以下の回路で使用';
const reworkWithContact = reworkEdges.filter(({ c }) => c.guide.todos.includes(contactLine));
check(`下の段の全カード（${realLowerCards.length} 枚）の、接点に流れる電流のやることの文（${allTodoLines.length} 行）に括弧の入れ子が無く、`
  + `配線変更または台数増の ${reworkEdges.length} 枚すべてで接点の電流の注記が別の文で出る`,
  allTodoLines.length === reworkEdges.length && nested.length === 0 && reworkEdges.length === 6 && reworkWithContact.length === reworkEdges.length,
  nested.slice(0, 3).map(({ m, c, t }) => `${m.model} → ${c.model}: ${t}`).join(' / ')
    || `注記が別の文で出るカード ${reworkWithContact.length} 枚`);


/* ---- 7. 2026-12-14 の写真の絶縁変換器（docs/design-photo-batch-2026-12-13.md 13章。D115） ---- */

/**
 * SVH-44-C の後継は SV-44-C（エムジーの代替機種一覧の行「SVH ｜ SV」。D115）。
 * 型式名ではなく id で指すので、id を打ち間違えると `verify-data` の「successorId が解決する」で落ちるが、
 * **別の実在の型式を指す打ち間違い**（SV-44-C 以外の id）はそこでは落ちない。後継の先の型式名まで見て固定する。
 * 生産終了の印が無いと、②の生産終了の注意（後継の文を含む）が出ない（`discontinuedNote`）ので、印も見る。
 * 後継の SV-44-C 自身が生産終了だと「後継も生産終了」の文に変わるので、SV-44-C が生産終了でないことも見る。
 *
 * ③の後継の段にこの組が出ないことも固定する。SVH-44-C は銘板だけの登録で応答時間を持たず、アナログ側の
 * `responseWithin` は片方が値を持たない組を通さない。絶縁変換器の `gate` は後継品を条件を問わず通す経路を
 * 持たない（`insulation.mjs` の gate の JSDoc「後継品バイパス … 実例が出てから決める」）。D115 はこの経路を決めて
 * いないので作らない。経路を作ると決めたら、この検査の後半を書き直す。
 */
const svh = all.find((d) => d.model === 'SVH-44-C');
const svhSucc = svh?.successorId ? all.find((d) => d.id === svh.successorId) : null;
const svhTiers = svh ? tiersOfModel.get(svh.model) : null;
const svhShown = svhTiers ? ['successor', 'exact', 'classMatch', 'rework'].flatMap((t) => svhTiers[t].map((c) => `${t}:${c.model}`)) : [];
check('SVH-44-C は生産終了で、後継（successorId）が SV-44-C を指し、SV-44-C は生産終了でない。'
  + 'SVH-44-C は応答時間を持たないので、③は4段とも0件（後継の段にも SV-44-C は出ない）',
  !!svh && svh.discontinued === true && svhSucc?.model === 'SV-44-C' && svhSucc.discontinued !== true
  && !('responseUs' in (svh.specs ?? {})) && svhShown.length === 0,
  !svh ? 'SVH-44-C が data に無い'
    : `生産終了 ${svh.discontinued} / 後継 ${svhSucc?.model ?? 'なし'}（生産終了 ${svhSucc?.discontinued ?? '―'}） / ③ ${svhShown.join(' / ') || '0件'}`);

/**
 * AC-AZ4-C（交流電流入力 0〜1A。D115）は、分類が同じ型式が他に無いので、基準にしても4段とも0件で、
 * どの型式を基準にしても候補に出ない（10-1-7 の「候補が0件になる現行品」）。
 * 分類「交流電流入力 0〜1A」は AC-AZ4-C の行（IN-29）だけが使い、直流のどの分類とも重ならない。
 * 交流の入力を直流の分類に入れる（綴りを `DC` の行に寄せる、分類を直流電圧・電流の名前にする）と、ここで落ちる。
 *
 * 空振りの担保：同じ数え方を、AC-AZ4-C を id と型式名だけ変えて複製した仮想のデータ（`data/` には入れない）に掛けると、
 * 両向きの辺を見つけること。数え方が辺を拾えない壊れ方や、AC-AZ4-C が gate の別の条件で落ちているだけの形で、
 * 0本のまま PASS しないため。
 */
const AC_MODEL = 'AC-AZ4-C';
const AC_CLASS = '交流電流入力 0〜1A';
const ac = all.find((d) => d.model === AC_MODEL);
const acEdgesOf = (devices, tiersFor, ids) => devices.flatMap((m) => ['successor', 'exact', 'classMatch', 'rework']
  .flatMap((tier) => tiersFor(m)[tier].filter((c) => ids.has(m.id) || ids.has(c.id)).map((c) => `${m.model} →[${tier}] ${c.model}`)));
const acGot = ac ? acEdgesOf(all, (m) => tiersOfModel.get(m.model), new Set([ac.id])) : [];
const acClassUsers = all.filter((d) => typeof d.specs?.inputSignal === 'string'
  && signalRowOf('input', d.specs.inputSignal).classes.includes(AC_CLASS)).map((d) => d.model);
const acVirtualGot = (() => {
  if (!ac) return [];
  const twin = { ...ac, id: 'VIRTUAL_AC_AZ4_C_TWIN', model: 'AC-AZ4-C（仮想・複製）' };
  const devices = [...all, twin];
  loadDevices(devices);
  try { return acEdgesOf(devices, (m) => computeTiers(m, cat, {}), new Set([ac.id])); } finally { loadDevices(all); }
})();
check(`${AC_MODEL} は「${AC_CLASS}」を使う唯一の型式で、基準にしても4段とも0件、どの型式（${all.length} 件）を基準にしても候補に出ない`
  + '（同じ型式の仮想の複製を足すと両向きに出る）',
  !!ac && JSON.stringify(acClassUsers) === JSON.stringify([AC_MODEL]) && acGot.length === 0
  && acVirtualGot.includes(`${AC_MODEL} →[exact] AC-AZ4-C（仮想・複製）`) && acVirtualGot.includes(`AC-AZ4-C（仮想・複製） →[exact] ${AC_MODEL}`),
  !ac ? `${AC_MODEL} が data に無い`
    : `分類の使い手: ${acClassUsers.join('・') || '無し'} / 辺: ${acGot.join(' / ') || '0本'} / 仮想の複製での辺: ${acVirtualGot.join(' / ') || '0本'}`);

/**
 * 機種の記号だけの生産終了の行（`modelScope: "series"`。D120 追記13）。候補には基準としても候補としても出ず、
 * 代替の記号は②の仕様欄と0件の文に、データの綴りのまま出る。
 *
 * 件数をメーカー別に固定するのは、公式の一覧の行数と1対1で対応するため（行が落ちても増えても気づく）。
 * 行そのものは信号を持たないので、コアの除外が無くても gate で落ちる。除外が効いていることは、候補を持つ型式を
 * 写してシリーズ単位にした仮のレコードで見る（写しのままなら候補に出て、シリーズ単位にすると消える）。
 */
const SERIES_COUNTS = { 富士電機: 217, 'エムジー（旧エム・システム技研）': 32, エムティティ: 111, 横河電機: 119, 東洋計器: 14 };
const seriesRows = all.filter((d) => d.modelScope === 'series');
const seriesByMaker = {};
for (const d of seriesRows) seriesByMaker[d.maker] = (seriesByMaker[d.maker] ?? 0) + 1;
check(`機種の記号だけの行は ${Object.entries(SERIES_COUNTS).map(([k, v]) => `${k} ${v}件`).join('・')}`,
  JSON.stringify(seriesByMaker) === JSON.stringify(SERIES_COUNTS), JSON.stringify(seriesByMaker));
const seriesIds = new Set(seriesRows.map((d) => d.id));
const seriesEdges = acEdgesOf(all, (m) => computeTiers(m, cat, {}), seriesIds);
const twinEdges = (patch) => {
  const base = all.find((d) => d.model === 'WVP-DS-13A-1');
  const twin = { ...base, id: 'VIRTUAL_SERIES_TWIN', model: 'WVP-DS（仮想）', ...patch };
  const devices = [...all, twin];
  loadDevices(devices);
  try { return acEdgesOf(devices, (m) => computeTiers(m, cat, {}), new Set([twin.id])).length; } finally { loadDevices(all); }
};
const twinAsModel = twinEdges({});
const twinAsSeries = twinEdges({ modelScope: 'series' });
check(`機種の記号だけの行 ${seriesRows.length} 件は、4段のどこにも、基準としても候補としても出ない（型式の写しは辺 ${twinAsModel} 本、シリーズ単位にすると 0 本）`,
  seriesRows.length > 0 && seriesEdges.length === 0 && twinAsModel > 0 && twinAsSeries === 0,
  `辺: ${seriesEdges.join(' / ') || '0本'} / 写し ${twinAsModel}・シリーズ単位 ${twinAsSeries}`);
const altShown = (d) => cat.summary(d).find((r) => r.label === 'メーカー案内の代替')?.value;
const badAlt = seriesRows.filter((d) => {
  const alt = d.specs.altSeries;
  const note = cat.emptyNote(d);
  return altShown(d) !== (alt ?? 'なし') || (alt ? !note.includes(`>${alt}</b>`) : !note.includes('代替の機種の案内がありません'))
    || !note.includes('型式ごとの互換判定は行いません');
});
const withAlt = seriesRows.filter((d) => d.specs.altSeries).length;
check(`機種の記号だけの行は、代替の記号（${withAlt} 件）を仕様欄と0件の文に綴りのまま出し、案内の無い ${seriesRows.length - withAlt} 件は「なし」と出す`,
  withAlt > 0 && withAlt < seriesRows.length && badAlt.length === 0, badAlt.map((d) => d.model).join('・'));
const typed = all.find((d) => d.modelScope !== 'series');
check('型式ごとのレコードの仕様欄と0件の文には、代替の記号の案内もシリーズ単位の文も出ない',
  altShown(typed) === undefined && !cat.emptyNote(typed).includes('型式ごとの互換判定は行いません') && cat.emptyNote(typed).includes('応答時間'));

/**
 * エムティティと横河電機の、機種の記号だけの行（D120 追記13）と、メーカーの資料の表の両向きの照合。
 *
 * 下の写しは、PDF の文字の位置と横河のページの本文から抜き出したもので、data から作っていない。表の全行を写し、
 * 登録しなかった記号は理由つきで並べる。どちらにも無い記号が表にあれば落ちるので、行の見落としと
 * 「登録しない」の付け忘れを区別できる。逆向き（data にあって表に無い記号）も落とす。
 */
const MTT_PDF = 'https://mtt.co.jp/wp/wp-content/uploads/';
/**
 * `old`・`same` は列の番号。`same[i]` は `old[i]` の列の機種と取付（ソケット・ラック）が同じ代替の列。
 * 最後の列は必ず推奨品（MS3700 シリーズ）で、`altSeries` では先に書く。「空欄」と「－」は表の見たまま。
 */
const MTT_TABLES = [
  { file: 'info_20150824.pdf', date: ['2015年12月25日', '2016年3月31日'], old: [0, 2], same: [1, 3], rows: `
MS3301 | MS5301 | MS3501 | MS5501 | MS3701 MS3701F
MS3302 | MS5302 | MS3502 | MS5502 | MS3702 MS3702B
MS3302-01 | 空欄 | MS3502-01 | 空欄 | MS3702-01
MS3303 | MS5303 | MS3503 | MS5503 | MS3703
MS3304 | MS5304 | MS3504 | MS5504 | MS3704 MS3704SW
空欄 | 空欄 | MS3504-04 | 空欄 | MS3769
MS3305 | 空欄 | MS3505 | 空欄 | 空欄
空欄 | 空欄 | MS3505D | MS5505D | MS3705 MS3705HA
空欄 | 空欄 | MS3506 | MS5506 | MS3706 MS3706B
MS3307 | MS5307 | MS3507 | MS5507 | MS3707
MS3308 | MS5308 | MS3508 | MS5508 | MS3708
MS3309 | 空欄 | 空欄 | 空欄 | MS3709
MS3310 | MS5310 | MS3510-02 | MS5510 | MS3710 MS3710-01 MS3710-02
MS3311 | 空欄 | 空欄 | 空欄 | MS3711
MS3313 | 空欄 | MS3513 | MS5513 | MS3713
MS3316 | 空欄 | 空欄 | 空欄 | MS3716
MS3317 | 空欄 | 空欄 | 空欄 | MS3717
MS3320 | MS5320 | MS3520 | MS5520 | MS3720
MS3320-01 | 空欄 | 空欄 | 空欄 | MS3720-01
MS3321 | MS5321 | MS3521 | MS5521 | MS3721
MS3324 | 空欄 | 空欄 | 空欄 | MS3724
MS3327 | 空欄 | 空欄 | 空欄 | MS3727
MS3330 | 空欄 | 空欄 | 空欄 | 空欄
空欄 | 空欄 | MS3532 | 空欄 | MS3768
MS3331 | 空欄 | 空欄 | 空欄 | MS3729
MS3343 | 空欄 | 空欄 | 空欄 | MS3743
MS3344 | 空欄 | 空欄 | MS5544 | MS3744` },
  { file: 'MTT-220913.pdf', date: ['2023年3月31日', '2023年9月29日'], old: [0, 1], same: [2, 2], rows: `
MS2300-TB | MS4000-TB | MS4100-TB | －
MS2301 | MS4001 | MS4101 | MS3701
MS2302 | MS4002 | MS4102 | MS3702
MS2303 | MS4003 | MS4103 | MS3703
MS2304 | MS4004 | MS4104 | MS3704
MS2305 | MS4005 | MS4105 | MS3705
MS2306 | MS4006 | － | MS3706
MS2307 | MS4007 | MS4107 | MS3707
MS2308 | MS4008 | MS4108 | MS3708
MS2309 | MS4009 | MS4109 | MS3709
MS2310 | MS4010 | MS4110 | MS3710
MS2311 | MS4011 | － | MS3711
MS2311A | － | － | －
MS2312 | － | － | －
MS2313 | MS4013 | － | MS3713
MS2314 | MS4014 | － | MS3714
MS2316 | MS4016 | － | MS3716
－ | MS4017 | － | MS3717
－ | MS4018 | － | MS3718
MS2319 | － | － | MS3719B
－ | MS4020 | MS4120 | MS3720
－ | MS4021 | MS4121 | MS3721
MS2324 | － | － | MS3724
－ | MS4026 | － | －
－ | MS4027 | － | －
MS2403 | － | － | MS3743
MS2404 | － | － | MS3744
PI2300 | PI4000 | － | －
PS2300 | PS4000 | PS4100-A | －
－ | CB4000 | － | －
MP2300 | MP4000 | － | －` },
  { file: 'MS3800series_eol2.pdf', date: ['2024年3月29日', '2024年9月30日'], old: [0], same: [1], rows: `
MS3801 | MS3901 | MS3701
MS3802 | MS3902 | MS3702
MS3803 | MS3903 | MS3703
MS3804 | MS3904 | MS3704
MS3804-01 | － | －
MS3806 | MS3906 | MS3706
MS3807 | MS3907 | MS3707
MS3808 | MS3908 | MS3708
MS3809 | MS3909 | MS3709
MS3810 | MS3910 | MS3710
MS3813 | － | MS3713
MS3816 | MS3916 | MS3716
MS3817 | － | MS3717
MS3820 | MS3920 | MS3720
MS3821 | MS3921 | MS3721
MS3826 | － | －
MS3827 | － | －
MS3843 | － | MS3743
MS3844 | MS3944 | MS3744
RC3800 | RC3900A | －
BP3800 | MP3900 | －
CB3800 | － | －` },
  { file: '9eb1814b518768a48df8e4f55f4f2e3a.pdf', date: ['2024年12月27日', '2025年3月31日'], old: [0], same: [null], rows: `
MS3201 | MS3701
MS3202 | MS3702
MS3203 | MS3703
MS3204 | MS3704
MS3204W | MS3704
MS3205 | MS3705
MS3207 | MS3707
MS3207W | MS3707
MS3208 | MS3708
MS3209 | MS3709
MS3210 | MS3710
MS3213 | MS3713
MS3220 | MS3720
MS3221 | MS3721
MS3222 | MS3763
MS3224 | MS3724HV
MS3404 | MS3744
PI100 | －
PI100-2W | －
RC3200 | －` },
  // 後継機種の欄がどれも「無し」の案内。品名が変換器・アイソレータの行だけ（「M3000 シリーズ」は機種の記号でないので登録しない）
  { file: 'info_20251015.pdf', date: ['2026年3月31日', '2026年9月30日'], old: [0], same: [null], rows: `
M4701 B | －
M4702 B | －
MS740 | －
MS741 | －
MS770 | －` },
];
/** 表にあるが登録しない記号。変換器と分からないものと、資料の誤記・食い違いがあるもの */
const MTT_SKIPPED = {
  警報設定器: ['MS3305', 'MS3505', 'MS3505D', 'MS2305', 'MS4005', 'MS3205'],
  '電源・ラック・ケーブルなどの付属品': ['MS2300-TB', 'MS4000-TB', 'PS2300', 'PS4000', 'CB4000', 'MP2300', 'MP4000', 'RC3800', 'BP3800', 'CB3800', 'RC3200'],
  '品名から変換器と分からない（信号セレクタ・フィルタ・熱電対起電力発生器・カレントシンカ）': ['MS3327', 'MS2319', 'MS4026', 'MS4027', 'MS3826', 'MS3827'],
  '同じ案内の中で記号が違う（p.2 は MS3510、付表は MS3510-02）': ['MS3510-02'],
};
/**
 * 列は 旧形 | 代替（ページの順） | 販売終了日 | ページの場所。
 * WB2A の行だけはページの題が「WB2A, WB2」で V が抜けている。同じページからリンクしている一般仕様書（GS 77J09B02-01）と
 * リプレースガイド p.20 がどちらも「WB2V」なので、そちらで写した。食い違いは data の出典に書いてあることを下で見る。
 */
const YOKOGAWA_TABLE = `
FA4A FA4V | VJA4 MA4 | 2020年3月31日 | fa4a-fa4v
FB1A FB1V | VJB1 MB1 MCT7 | 2020年3月31日 | fb1a-fb1v
FB3A FB3V | VJB3 | 2020年3月31日 | fb3a-fb3v
FC1A FC1V | VJC1 MC1B | 2020年3月31日 | fc1a-fc1v
FD1A FD1V | VJD1 MD1 | 2020年3月31日 | fd1a-fd1v
FF1A FF1V | VJF1 | 2020年3月31日 | ff1a-ff1v
FG1A FG1V | VJG1 MG1 MPT7 | 2020年3月31日 | fg1a-fg1v
FG3A FG3V | VJB3 | 2020年3月31日 | fg3a-fg3v
FH3A FH3V | VJHF | 2020年3月31日 | fh3a-fh3v
FH4A FH4V | VJH1 MH1 MH1D MH7 MH7D | 2020年3月31日 | fh4a-fh4v
FHRA FHRV | VJHR | 2020年3月31日 | fhra-fhrv
FP4P | VJP4 VJP8 MP4 | 2020年3月31日 | fp4p
FQ0P | VJQ0 MQ0 | 2020年3月31日 | fq0p
FQ1A FQ1V | VJQ8 MQ2 | 2020年3月31日 | fq1a-fq1v
FQ2A FQ2V | VJQ8 MQ2 | 2020年3月31日 | fq2a-fq2v
FQ2P | VJQ7 | 2020年3月31日 | fq2p
FX1A FX1V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | fx1a-fx1v
FX2A FX2V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | fx2a-fx2v
FX3A FX3V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | fx3a-fx3v
FX4A FX4V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | fx4a-fx4v
JA11 | MA5 | 2006年1月1日 | ja11-distributor
JA12 | MA5D | 2006年9月30日 | ja12-distributor-2-outputs-type
JH11 | MH5 | 2006年9月30日 | jh11-isolator
JH12 | MH5D | 2006年1月1日 | jh12-isolator-2-outputs-type
JK12 | MVHK | 2006年7月28日 | jk12-alarm-setter
JM11 | MU5 | 2006年1月1日 | jm11-isolator-mv-input-type
JM12 | MU5D | 2006年1月1日 | jm12-isolator-2-output-mv-input-type
JR11 | MU5 | 2006年1月1日 | jr11-rtd-converter
JR12 | MU5D | 2006年1月1日 | jr12-rtd-converter-2-output-type
JS11 | MS5 | 2006年9月30日 | js11-potentiometer-converter
JS12 | MS5D | 2006年9月30日 | js12-potentiometer-converter-2-output-type
JT11 | MU5 | 2006年1月1日 | jt11-thermocouple-converter
JT12 | MU5D | 2006年1月1日 | jt12-thermocouple-converter-2-output-type
MR6 | MU5 | 2006年1月1日 | mr6-rtd-transmitter
MS2 | MS5 | 2006年1月1日 | ms2-potentiometer-transmitter
MT6 | MU5 | 2006年1月1日 | mt6-thermocouple-transmitter
WA4A WA4V | VJA4 MA4 | 2020年3月31日 | wa4a-wa4v
WB1A WB1V | VJB1 MB1 MCT7 | 2020年3月31日 | wb1a-wb1v
WB2A WB2V | VJB1 MB1 MCT7 | 2020年3月31日 | wb2a-wb2v
WB3A WB3V | VJB3 | 2020年3月31日 | wb3a-wb3v
WD1A WD1V | VJD1 MD1 | 2020年3月31日 | wd1a-wd1v
WG1A WG1V | VJG1 MG1 MPT7 | 2020年3月31日 | wg1a-wg1v
WG3A WG3V | VJB3 | 2020年3月31日 | wg3a-wg3v
WH1K | VJHK VJUK MVHK | 2020年3月31日 | wh1k
WH3A WH3V | VJHF | 2020年3月31日 | wh3a-wh3v
WH4A WH4V | VJH1 MH1 MH1D MH7 MH7D | 2020年3月31日 | wh4a-wh4v
WH9A WH9V | VJX7 VJXS MH5 MH5D | 2020年3月31日 | wh9a-wh9v
WHRA WHRV | VJHR | 2020年3月31日 | whra-whrv
WP4P | VJP4 VJP8 MP4 | 2020年3月31日 | wp4p
WQ0P | VJQ0 MQ0 | 2020年3月31日 | wq0p
WQ1A WQ1V | VJQ8 MQ2 | 2020年3月31日 | wq1a-wq1v
WQ2A WQ2V | VJQ8 MQ2 | 2020年3月31日 | wq2a-wq2v
WQ2P | VJQ7 | 2020年3月31日 | wq2p
WR9A WR9V | VJR6 VJU7 | 2020年3月31日 | wr9a-wr9v
WRUA WRUV | VJR6 VJU7 | 2020年3月31日 | wrua-wruv
WX1A WX1V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | wx1a-wx1v
WX2A WX2V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | wx2a-wx2v
WX3A WX3V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | wx3a-wx3v
WX4A WX4V | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 2020年3月31日 | wx4a-wx4v`;
const YOKOGAWA_SKIPPED = {
  '代替が特注形名のマスク（XJJM.5□□）を含む演算器': ['FX1A', 'FX1V', 'FX2A', 'FX2V', 'FX3A', 'FX3V', 'FX4A', 'FX4V', 'WX1A', 'WX1V', 'WX2A', 'WX2V', 'WX3A', 'WX3V', 'WX4A', 'WX4V'],
  警報設定器: ['JK12', 'WH1K'],
  'ページから変換器と分からない（リニアライザ）': ['WH9A', 'WH9V'],
};
/**
 * リプレースガイド（TI 04L01L09-01JA 2版）p.18〜21 の表の全行。列は 旧形 | 販売終了年月 | 推奨代替製品（「、」を空白に） | ページ。
 * 2022/03 の行は販売終了製品のページが無く、この表が登録の出典になる。2020/03 の行は製品ページの側で登録済みなので、
 * 記号に抜けが無いことと、代替がページと違う行が宣言した4件だけであることを見る。
 * 演算器の代替は「および XJJM.5□□」まで1つのセルなので、ここでは記号だけを写した。
 */
const YOKOGAWA_GUIDE = 'https://web-material3.yokogawa.com/TI04L01L09-01JA.pdf';
const YOKOGAWA_GUIDE_TABLE = `
FA0A | 2022/03 | VJH1 | 18
FA1A FA1V | 2022/03 | VJA1 MA1 MA7 MA7D | 18
FA4A FA4V | 2020/03 | VJA4 MA4 | 18
FA5A FA5V | 2022/03 | VJA5 MA5 MA5D | 18
FB1A FB1V | 2020/03 | VJB1 MB1 MCT7 | 18
FB3A FB3V | 2020/03 | VJB3 | 18
FC0A | 2022/03 | VJH1（付加仕様：/C） | 18
FC1A FC1V | 2020/03 | VJC1 MC1B | 18
FD1A FD1V | 2020/03 | VJD1 MD1 | 18
FF1A FF1V | 2020/03 | VJF1 | 18
FG1A FG1V | 2020/03 | VJG1 MG1 MPT7 | 18
FG3A FG3V | 2020/03 | VJB3 | 18
FH0V | 2022/03 | VJH1 | 18
FH1A FH1V | 2022/03 | VJH1 MH1 MH1D MH7 MH7D | 18
FH2A FH2V | 2022/03 | VJH7 VJXS MH5 MH5D | 18
FH3A FH3V | 2020/03 | VJHF | 18
FH4A FH4V | 2020/03 | VJH1 MH1 MH1D MH7 MH7D | 18
FH5A FH5V | 2022/03 | VJX7 VJXS MH5 MH5D | 18
FHRA FHRV | 2020/03 | VJHR | 19
FM1A FM1V | 2022/03 | VJU7 MU5 MU5D | 19
FP1P | 2022/03 | VJP1 VJP8 MP1 | 19
FP4P | 2020/03 | VJP8 MP4 | 19
FQ1A FQ1V | 2020/03 | VJQ8 MQ2 | 19
FQ2A FQ2V | 2020/03 | VJQ8 MQ2 | 19
FQ0P | 2020/03 | MQ0 | 19
FR5A FR5V | 2022/03 | VJU7 MU5 MU5D | 19
FS1A FS1V | 2022/03 | VJS7 MS5 MS5D | 19
FT5A FT5V | 2022/03 | VJU7 MU5 MU5D | 19
FX1A FX1V FX2A FX2V FX3A FX3V FX4A FX4V | 2020/03 | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 19
WA0A | 2022/03 | VJH1 | 20
WA1A WA1V | 2022/03 | VJA1 MA1 MA7 MA7D | 20
WA4A WA4V | 2020/03 | VJA4 MA4 | 20
WA5A WA5V | 2022/03 | VJA5 MA5 MA5D | 20
WB1A WB1V | 2020/03 | VJB1 MB1 MCT7 | 20
WB2A WB2V | 2020/03 | VJB1 MB1 MCT7 | 20
WB3A WB3V | 2020/03 | VJB3 | 20
WC0A | 2022/03 | VJH1（付加仕様：/C） | 20
WD1A WD1V | 2020/03 | VJD1 MD1 | 20
WG1A WG1V | 2020/03 | VJG1 MG1 MPT7 | 20
WG3A WG3V | 2020/03 | VJB3 | 20
WH0V | 2022/03 | VJH1 | 20
WH1A WH1V | 2022/03 | VJH1 MH1 MH1D MH7 MH7D | 20
WH2A WH2V | 2022/03 | VJH7 VJXS MH5 MH5D | 20
WH3A WH3V | 2020/03 | VJHF | 20
WH4A WH4V | 2020/03 | VJH1 MH1 MH1D MH7 MH7D | 20
WH5A WH5V | 2022/03 | VJX7 VJXS MH5 MH5D | 20
WH9A WH9V | 2020/03 | VJX7 VJXS MH5 MH5D | 20
WHRA WHRV | 2020/03 | VJHR | 21
WH1K | 2020/03 | VJHK VJUK MVHK | 21
WM1A WM1V | 2022/03 | VJU7 MU5 MU5D | 21
WP1P | 2022/03 | VJP1 VJP8 MP1 | 21
WP4P | 2020/03 | VJP8 MP4 | 21
WQ1A WQ1V | 2020/03 | VJQ8 MQ2 | 21
WQ2A WQ2V | 2020/03 | VJQ8 MQ2 | 21
WQ0P | 2020/03 | MQ0 | 21
WQ2P | 2020/03 | VJQ7 | 21
WR5A WR5V | 2022/03 | VJU7 MU5 MU5D | 21
WR9A WR9V | 2020/03 | VJR6 VJU7 | 21
WRUA WRUV | 2020/03 | VJR6 VJU7 | 21
WS1A WS1V | 2022/03 | VJS7 MS5 MS5D | 21
WT5A WT5V | 2022/03 | VJU7 MU5 MU5D | 21
WX1A WX1V WX2A WX2V WX3A WX3V WX4A WX4V | 2020/03 | VJX7 VJXS MXS MXD MXT XJJM.5□□ | 21`;
/** 製品ページの代替にあって、ガイドの代替に無い記号（VJP4・VJQ0）。登録は製品ページの側の綴りで持つ */
const YOKOGAWA_GUIDE_DIFFS = ['FP4P', 'FQ0P', 'WP4P', 'WQ0P'];
const tableRows = (text) => text.trim().split('\n').map((line) => line.split(' | ').map((c) => c.trim()));
const noCell = (c) => c === '空欄' || c === '－';
const wantedConverters = [];
for (const t of MTT_TABLES) {
  for (const row of tableRows(t.rows)) {
    const rec = row.at(-1);
    t.old.forEach((col, i) => {
      if (noCell(row[col])) return;
      const same = t.same[i] === null ? '－' : row[t.same[i]];
      wantedConverters.push({ maker: 'エムティティ', model: row[col], url: MTT_PDF + t.file, dates: t.date,
        alts: [...(noCell(rec) ? [] : rec.split(' ')), ...(noCell(same) ? [] : [same])] });
    });
  }
}
for (const [olds, alts, date, slug] of tableRows(YOKOGAWA_TABLE)) {
  for (const model of olds.split(' ')) {
    wantedConverters.push({ maker: '横河電機', model, alts: alts.split(' '), dates: [date], url: `https://www.yokogawa.co.jp/solutions/discontinued/${slug}/` });
  }
}
const guideRows = tableRows(YOKOGAWA_GUIDE_TABLE).flatMap(([olds, ym, alts, page]) => olds.split(' ').map((model) => ({ model, ym, alts: alts.split(' '), page })));
const pageRows = wantedConverters.filter((w) => w.maker === '横河電機');
const guideOld = guideRows.filter((g) => g.ym === '2020/03');
const guideDiff = guideOld.filter((g) => JSON.stringify(pageRows.find((w) => w.model === g.model)?.alts) !== JSON.stringify(g.alts)).map((g) => g.model);
const guideDateOdd = guideOld.filter((g) => !pageRows.find((w) => w.model === g.model)?.dates[0].startsWith('2020年3月'));
check(`横河電機リプレースガイドの 2020/03 の ${guideOld.length} 記号はすべて製品ページの表にあり、販売終了の月が同じで、代替が違うのは ${YOKOGAWA_GUIDE_DIFFS.join('・')} だけ`,
  guideOld.length > 0 && guideDateOdd.length === 0 && JSON.stringify([...guideDiff].sort()) === JSON.stringify(YOKOGAWA_GUIDE_DIFFS),
  `代替が違う: ${guideDiff.join('・')} / 月が違う・ページに無い: ${guideDateOdd.map((g) => g.model).join('・')}`);
for (const g of guideRows.filter((x) => x.ym === '2022/03')) {
  wantedConverters.push({ maker: '横河電機', model: g.model, alts: g.alts, dates: ['2022年3月'], url: YOKOGAWA_GUIDE, page: g.page });
}
for (const [maker, skippedBy] of [['エムティティ', MTT_SKIPPED], ['横河電機', YOKOGAWA_SKIPPED]]) {
  const skipped = Object.values(skippedBy).flat();
  const printed = wantedConverters.filter((w) => w.maker === maker);
  const wanted = printed.filter((w) => !skipped.includes(w.model));
  const rows = seriesRows.filter((d) => d.maker === maker);
  const problems = [];
  for (const m of skipped) if (!printed.some((w) => w.model === m)) problems.push(`${m}: 登録しない記号なのに表に無い`);
  for (const m of skipped) if (rows.some((d) => d.model === m)) problems.push(`${m}: 登録しない記号が data にある`);
  for (const d of rows) if (!wanted.some((w) => w.model === d.model)) problems.push(`${d.model}: data にあって表に無い`);
  for (const w of wanted) {
    const hit = rows.filter((d) => d.model === w.model);
    if (hit.length !== 1) { problems.push(`${w.model}: data に ${hit.length} 件`); continue; }
    const alt = hit[0].specs.altSeries ?? '';
    // 横河は「JUXTA VJシリーズ：VJB1、JUXTA Mシリーズ：MB1, MCT7」の文のまま持つので、シリーズ名を除いた形名を読む
    const got = maker === '横河電機' ? alt.replace(/JUXTA (?:VJ|M)(?:シリーズ：| Series: )/g, '').replace('（絶縁）', '').split(/、|, /) : alt.split(' / ').filter(Boolean);
    if (JSON.stringify(got) !== JSON.stringify(w.alts)) problems.push(`${w.model}: 代替 ${got.join('・') || 'なし'} … 表は ${w.alts.join('・') || 'なし'}`);
    for (const x of w.dates) if (!hit[0].note.includes(x)) problems.push(`${w.model}: 注意書きに ${x} が無い`);
    for (const k of ['model', 'specs']) {
      if (hit[0].evidence[k].srcUrl !== w.url) problems.push(`${w.model}: evidence.${k} の出典が ${w.url} でない`);
      if (w.page && !hit[0].evidence[k].srcNote.includes(`p.${w.page}`)) problems.push(`${w.model}: evidence.${k} に p.${w.page} が無い`);
    }
  }
  check(`${maker}の機種の記号だけの行は、資料の表の ${printed.length} 記号から登録しない ${skipped.length} 記号を除いた ${wanted.length} 件と、代替・期日・出典まで両向きで一致する`,
    wanted.length > 0 && rows.length === wanted.length && problems.length === 0, problems.slice(0, 10).join(' / '));
}
/**
 * 案内の品名に誤記とみられる字がある2機種（D120 追記37）。品名は製品ページの綴りを採り、案内の綴りは出典にだけ残す。
 * 注意書きに案内の綴りが戻ると、「開閉演算」「スルーパルス」という別の機能の機種に読める。
 */
const MTT_PAGE_NAMES = [
  ['MS2311A', 'スローパルス分周器', 'スルーパルス分周器'],
  ['MS3817', '開平演算機能付2線式伝送器入力モジュール', '開閉演算機能付き2線式伝送器入力モジュール'],
];
const badPageNames = MTT_PAGE_NAMES.filter(([model, page, notice]) => {
  const d = seriesRows.find((x) => x.maker === 'エムティティ' && x.model === model);
  return !(d?.note.startsWith(`品名：${page}（エムティティの製品ページの表記）`) && !d.note.includes(notice)
    && [`「${page}」`, `「${notice}」`, `https://mtt.co.jp/?s=${model}`].every((x) => d.evidence.model.srcNote.includes(x)));
}).map(([model]) => model);
check(`エムティティ ${MTT_PAGE_NAMES.map(([m]) => m).join('・')} の品名は製品ページの綴りで、案内の綴りとの食い違いを出典に書く`,
  badPageNames.length === 0, badPageNames.join('・'));
const wb2 = seriesRows.filter((d) => d.maker === '横河電機' && d.model.startsWith('WB2'));
check('横河電機 WB2A・WB2V は、製品ページの題が「WB2A, WB2」であることと、記号を確かめた一般仕様書・リプレースガイドを出典に書く',
  wb2.length === 2 && wb2.every((d) => ['「WB2A, WB2 CT', 'GS77J09B02-01.pdf', YOKOGAWA_GUIDE].every((x) => d.evidence.model.srcNote.includes(x))),
  wb2.map((d) => d.model).join('・'));

/**
 * 東洋計器 XR シリーズの機種の記号だけの行（D120 順番表48、追記13 の形）と、生産中止のご案内の表の両向きの照合。
 *
 * 下の写しは、ご案内（2026年9月7日付、1ページ）の「１．対象製品一覧」の全17行を PDF の文字から写したもので、data から作っていない。
 * 品名が変換器・トランスデューサ・アイソレータ・演算器（加算器・減算器。エムティティの開平演算器と同じ扱い）でない3行は登録しない。
 * 生産中止の時期は、一覧の時期の欄（2025.11）とご案内の「即日」（2026年9月7日付）が合わない。どちらかを選ぶと推測になるので、
 * 両方が注意書きにあることと、時期の項目（discontinuedAt）を持たないことを見る。
 */
const TOYO_PDF = 'https://toyokeiki.co.jp/wp-content/uploads/2025/07/20260907%E3%83%A9%E3%83%83%E3%82%AF%E5%BC%8F%E5%A4%89%E6%8F%9B%E5%99%A8-XR%E3%82%B7%E3%83%AA%E3%83%BC%E3%82%BA-%E7%94%9F%E7%94%A3%E4%B8%AD%E6%AD%A2%E3%81%AE%E3%81%94%E6%A1%88%E5%86%85.pdf';
const TOYO_LIST = 'https://toyokeiki.co.jp/product/improve/';
const TOYO_TABLE = `
AXR | 交流電流トランスデューサ
CXR | 測温抵抗体温度変換器
DXR | アイソレータ
DXRO-O | 高速アイソレータ
EXR | 直流-パルス変換器
JXR | 熱電対温度変換器
KXR | ポテンショメータ変換器
PXR | ディストリビュータ
TXR | 回転数変換器
UXR | 減算器
VXR | 交流電圧トランスデューサ
WXR | 加算器
REXR | 単相電力トランスデューサ
RPXR | 直流電力トランスデューサ
SXR | スルーカード
BXR | ダミープレート
ZXR-A1 | JXR 付属品`;
const TOYO_SKIPPED = { 'ラックの付属品（スルーカード・ダミープレート・JXR 付属品）': ['SXR', 'BXR', 'ZXR-A1'] };
{
  const printed = tableRows(TOYO_TABLE).map(([model, name]) => ({ model, name }));
  const skipped = Object.values(TOYO_SKIPPED).flat();
  const wanted = printed.filter((w) => !skipped.includes(w.model));
  const rows = seriesRows.filter((d) => d.maker === '東洋計器');
  const problems = [];
  for (const m of skipped) if (!printed.some((w) => w.model === m)) problems.push(`${m}: 登録しない記号なのに表に無い`);
  for (const m of skipped) if (all.some((d) => d.maker === '東洋計器' && d.model === m)) problems.push(`${m}: 登録しない記号が data にある`);
  for (const d of rows) if (!wanted.some((w) => w.model === d.model)) problems.push(`${d.model}: data にあって表に無い`);
  for (const w of wanted) {
    const hit = rows.filter((d) => d.model === w.model);
    if (hit.length !== 1) { problems.push(`${w.model}: data に ${hit.length} 件`); continue; }
    const [d] = hit;
    if (!d.note.startsWith(`品名：${w.name}（`)) problems.push(`${w.model}: 注意書きの品名が表の「${w.name}」でない`);
    for (const x of ['2025.11', '2026年9月7日', '即日']) if (!d.note.includes(x)) problems.push(`${w.model}: 注意書きに ${x} が無い`);
    if (Object.keys(d.specs).length) problems.push(`${w.model}: specs ${JSON.stringify(d.specs)} … 代替も、どちらとも決まらない時期も持たない`);
    if (d.evidence.model.srcUrl !== TOYO_PDF || !d.evidence.model.srcNote.includes(`p.1「１．対象製品一覧」の行「${w.model} ｜ ${w.name}」`)) problems.push(`${w.model}: evidence.model がご案内の表の行でない`);
    if (d.evidence.specs.srcUrl !== TOYO_LIST || !['2025.11', '即日'].every((x) => d.evidence.specs.srcNote.includes(x))) problems.push(`${w.model}: evidence.specs が一覧の行と両方の時期を書いていない`);
  }
  check(`東洋計器の機種の記号だけの行は、生産中止のご案内の表の ${printed.length} 記号から付属品の ${skipped.length} 記号を除いた ${wanted.length} 件と、品名・両方の時期・出典まで両向きで一致し、代替も時期の項目も持たない`,
    wanted.length > 0 && rows.length === wanted.length && problems.length === 0, problems.slice(0, 10).join(' / '));
}

/**
 * 横河電機の形名どうしの対応（D120 追記32）。ガイド p.2〜17 の「形名・仕様コード」の表の全行の写しで、data から作っていない。
 * 列は ページ | 旧形 | 推奨代替 | 入力（無い欄は －） | 出力（2出力形は第1出力） | 開平演算かバーンアウト。
 *
 * - 代替は注意書きにだけ書き、`successorId` も代替のレコードも作らない（代替の仕様をまだ公式で確かめていない）
 * - 入力・出力の値を持つのは、行から両方が読めて、分類表に綴りがあり、開平演算も第2出力も無い行だけ。
 *   それ以外の行に値を入れると、開平演算や第2出力のある機種が、無い機種と同じに見える
 * - 登録しない行（「*」を含む形名と警報設定器）も写し、理由を付けて並べる
 */
const YOKOGAWA_CODE_TABLE = `
2 | JA11-14-1AA | MA5-016-AA00 | － | 4～20mADC | 開平なし
2 | JA11-14-1A6 | MA5-016-A100 | － | 1～5VDC | 開平なし
2 | JA11-14-2AA | MA5-016-AA00 | － | 4～20mADC | 開平あり
2 | JA11-14-2A6 | MA5-016-A100 | － | 1～5VDC | 開平あり
3 | JA12-14-1AAA | MA5D-026-AAA0 | － | 4～20mADC | 開平なし
3 | JA12-14-1AA6 | MA5D-026-AA60 | － | 4～20mADC | 開平なし
3 | JA12-14-2AAA | MA5D-026-AAA0 | － | 4～20mADC | 開平あり
3 | JA12-14-2AA6 | MA5D-026-AA60 | － | 4～20mADC | 開平あり
4 | JH11-14-1AA | MH5-016-AA00 | 4～20mADC | 4～20mADC | 開平なし
4 | JH11-14-16A | MH5-016-1A00 | 1～5VDC | 4～20mADC | 開平なし
4 | JH11-14-2AA | MH5-016-AA00 | 4～20mADC | 4～20mADC | 開平あり
4 | JH11-14-26A | MH5-016-1A00 | 1～5VDC | 4～20mADC | 開平あり
5 | JH12-14-1AAA | MH5D-026-AAA0 | 4～20mADC | 4～20mADC | 開平なし
5 | JH12-14-16AA | MH5D-026-1AA0 | 1～5VDC | 4～20mADC | 開平なし
5 | JH12-14-1AA6 | MH5D-026-AA60 | 4～20mADC | 4～20mADC | 開平なし
5 | JH12-14-2AAA | MH5D-026-AAA0 | 4～20mADC | 4～20mADC | 開平あり
5 | JH12-14-26AA | MH5D-026-1AA0 | 1～5VDC | 4～20mADC | 開平あり
5 | JH12-14-2AA6 | MH5D-026-AA60 | 4～20mADC | 4～20mADC | 開平あり
6 | JM11-14-1AU | MU5-016-UA00 | mV | 4～20mADC | UP
6 | JM11-14-16U | MU5-016-U100 | mV | 1～5VDC | UP
7 | JM12-14-1A6U | MU5D-026-UA60 | mV | 4～20mADC | UP
7 | JM12-14-1AAU | MU5D-026-UAA0 | mV | 4～20mADC | UP
8 | JT11-14-1AU | MU5-016-UA00 | Type K | 4～20mADC | UP
8 | JT11-14-16U | MU5-016-U100 | Type K | 1～5VDC | UP
8 | JT11-14-5AU | MU5-016-UA00 | Type R | 4～20mADC | UP
8 | JT11-14-56U | MU5-016-U100 | Type R | 1～5VDC | UP
9 | JT12-14-1AAU | MU5D-026-UAA0 | Type K | 4～20mADC | UP
9 | JT12-14-1A6U | MU5D-026-UA60 | Type K | 4～20mADC | UP
9 | JT12-14-5AAU | MU5D-026-UAA0 | Type R | 4～20mADC | UP
9 | JT12-14-5A6U | MU5D-026-UA60 | Type R | 4～20mADC | UP
10 | JR11-14-1AU | MU5-016-UA00 | Pt100（IPTS-68） | 4～20mADC | UP
10 | JR11-14-2AU | MU5-016-UA00 | JPt100（JIS'89） | 4～20mADC | UP
10 | JR11-14-4AU | MU5-016-UA00 | Pt100（ITS-90） | 4～20mADC | UP
11 | JR12-14-1AAU | MU5D-026-UAA0 | Pt100（IPTS-68） | 4～20mADC | UP
11 | JR12-14-2AAU | MU5D-026-UAA0 | JPt100（JIS'89） | 4～20mADC | UP
11 | JR12-14-4AAU | MU5D-026-UAA0 | Pt100（ITS-90） | 4～20mADC | UP
12 | JS11-14-1AU | MS5-016-1A00 | － | 4～20mADC | UP
12 | JS11-14-16U | MS5-016-1100 | － | 1～5VDC | UP
13 | JS12-14-1A6U | MS5D-026-1A60 | － | 4～20mADC | UP
13 | JS12-14-1AAU | MS5D-026-1AA0 | － | 4～20mADC | UP
14 | JK12-14-A1 | MVHK-106-A1N0 | － | － | －
14 | JK12-14-61 | MVHK-106-61N0 | － | － | －
15 | MT6-1A-2*A/BU | MU5-016-UA00 | Type K | 4～20mADC | UP
15 | MT6-16-2*A/BU | MU5-016-U100 | Type K | 1～5VDC | UP
15 | MT6-5A-2*A/BU | MU5-016-UA00 | Type R | 4～20mADC | UP
15 | MT6-56-2*A/BU | MU5-016-U100 | Type R | 1～5VDC | UP
16 | MR6-1A-2*A/BU | MU5-016-UA00 | Pt100（IPTS-68） | 4～20mADC | UP
16 | MR6-16-2*A/BU | MU5-016-U100 | Pt100（IPTS-68） | 1～5VDC | UP
16 | MR6-2A-2*A/BU | MU5-016-UA00 | JPt100（JIS'89） | 4～20mADC | UP
16 | MR6-26-2*A/BU | MU5-016-U100 | JPt100（JIS'89） | 1～5VDC | UP
17 | MS2-1A-2*A/BU | MS5-016-1A00 | － | 4～20mADC | UP
17 | MS2-16-2*A/BU | MS5-016-1100 | － | 1～5VDC | UP`;
/** 値を持ってよい行の、ガイドの綴り → 分類表の綴り。空白の有無だけの違いに限る（「1～5VDC」は分類表に無い） */
const YOKOGAWA_SPELLING = { '4～20mADC': '4～20mA DC' };
const codeRows = tableRows(YOKOGAWA_CODE_TABLE).map(([page, model, alt, input, output, last]) => ({ page, model, alt, input, output, last }));
const codeSkipped = codeRows.filter((r) => r.model.includes('*') || r.model.startsWith('JK12'));
const codeWanted = codeRows.filter((r) => !codeSkipped.includes(r));
const codeData = all.filter((d) => d.maker === '横河電機' && d.modelScope !== 'series');
const codeProblems = [];
for (const d of codeData) if (!codeWanted.some((r) => r.model === d.model)) codeProblems.push(`${d.model}: data にあって、登録する行に無い`);
for (const r of codeWanted) {
  const hit = codeData.filter((d) => d.model === r.model);
  if (hit.length !== 1) { codeProblems.push(`${r.model}: data に ${hit.length} 件`); continue; }
  const [d] = hit;
  const two = /^J.12-/.test(r.model);
  const spaced = (v) => v.replace(/(mA|V)DC$/, '$1 DC');
  const words = [`メーカーの推奨代替は ${r.alt}（`, `${two ? '第1出力' : '出力'} ${spaced(r.output)}`, '販売終了 2006年9月',
    r.last === 'UP' ? 'バーンアウト UP' : `開平演算${r.last.slice(2)}`, ...(noCell(r.input) ? [] : [spaced(r.input)]), ...(two ? ['第2出力 '] : [])];
  for (const w of words) if (!d.note.includes(w)) codeProblems.push(`${r.model}: 注意書きに「${w}」が無い`);
  if (d.discontinued !== true || 'successorId' in d) codeProblems.push(`${r.model}: 生産終了でないか、後継を持つ`);
  if (d.evidence.model.srcUrl !== YOKOGAWA_GUIDE || !d.evidence.model.srcNote.includes(`p.${r.page}「`)) codeProblems.push(`${r.model}: 出典がガイドの p.${r.page} でない`);
  const input = YOKOGAWA_SPELLING[r.input];
  const output = YOKOGAWA_SPELLING[r.output];
  const want = !two && r.last === '開平なし' && input && output ? { inputSignal: input, outputSignal: output } : {};
  if (JSON.stringify(d.specs) !== JSON.stringify(want)) codeProblems.push(`${r.model}: specs ${JSON.stringify(d.specs)} … 行から持てる値は ${JSON.stringify(want)}`);
}
for (const r of codeRows) if (all.some((d) => d.model === r.alt)) codeProblems.push(`${r.alt}: 代替の側は登録しない`);
const codeWithSpecs = codeData.filter((d) => Object.keys(d.specs).length);
check(`横河電機の形名どうしの対応は、ガイドの ${codeRows.length} 行から「*」を含む行と警報設定器の ${codeSkipped.length} 行を除いた ${codeWanted.length} 件と、代替・仕様の言葉・ページまで両向きで一致し、値を持つのは ${codeWithSpecs.length} 件だけ`,
  codeSkipped.length > 0 && codeWanted.length > 0 && codeWithSpecs.length > 0 && codeProblems.length === 0, codeProblems.slice(0, 10).join(' / '));
/** 生産終了の旧形が、ほかの型式の候補に割り込まないこと（応答時間が読めず、開平演算・2出力の行は値も持たない） */
const codeEdges = acEdgesOf(all, (m) => computeTiers(m, cat, {}), new Set(codeData.map((d) => d.id)));
check(`横河電機の形名の行 ${codeData.length} 件は、4段のどこにも、基準としても候補としても出ない`, codeData.length > 0 && codeEdges.length === 0, codeEdges.slice(0, 10).join(' / '));
/**
 * ソケットの違いは、代替を選ぶときに現場が最初に困る点なので、11PFA・8PFA の機種の注意書きに必ず出す。
 * 代替が両方ある行は、同じソケットで使える MS5300・MS5500 と、専用ソケットになる MS3700 の区別まで見る。
 */
const socketRows = tableRows(MTT_TABLES[0].rows).flatMap((r) => [[r[0], r[1], '11PFA'], [r[2], r[3], '8PFA']])
  .map(([old, same, socket]) => ({ d: seriesRows.find((x) => x.maker === 'エムティティ' && x.model === old), same, socket }))
  .filter((x) => x.d?.specs.altSeries);
const badSocket = socketRows.filter(({ d, same, socket }) => !d.note.includes('専用ソケットに替える')
  || !d.note.includes(noCell(same) ? `既設の ${socket} ソケットを続けて使う代替は表に無い` : `既設の ${socket} ソケットを続けて使うなら ${same}。`));
check(`エムティティ MS3300・MS3500 の代替のある ${socketRows.length} 件は、推奨品が専用ソケットになることと、既設のソケットを続けて使う代替の有無を注意書きに出す`,
  socketRows.length > 0 && badSocket.length === 0, badSocket.map((x) => x.d.model).join('・'));

console.log('');
if (failures.length) {
  console.error(`絶縁変換器 分類テスト失敗: ${failures.length} / ${n} 項目が NG`);
  process.exit(1);
}
console.log(`絶縁変換器 分類テスト成功: ${n} / ${n} 項目すべて PASS`);
