/**
 * インバータの互換判定のユニットテスト。
 *
 * インバータは主スペック（定格出力電流）が全件未登録だったため、候補算出まで
 * 一度も到達していなかった。ND定格を入れて初めて gate が実際に走るようになるので、
 * 「動いた」だけでなく **どこで落ちるべきものが落ちているか** を固定する。
 *
 * とくに電源相数の一致条件（PR #6）は、FR-E820S(単相200V入力) と
 * FR-E820(3相200V入力) が voltClass も定格出力電流も同値になる組があるため、
 * 条件が消えても voltClass 比較と電流窓だけは素通りしてしまう。相数条件を外すと
 * 実際に通ってしまうことまで確かめて、テストが空振りしないようにする。
 *
 * 定格値そのものは、形名の4桁電流コード（カタログの別の列）と突き合わせる。
 * 転記した表を同じ表で検算しても意味がないので、L(名)06130-J が
 * 「電流コード ＝ ND定格出力電流 × 10」で全電圧クラス一貫していることを使う。
 * LD定格を誤って入れると、この検算が合わなくなる。
 *
 * 窓（`withinWindow`）の**ペアの対称**（A→B が候補なら B→A も候補）は、
 * インバータだけでなく同じ関数を使う電磁接触器・電磁開閉器でも成り立つ性質なので、
 * 3カテゴリまとめてここで固定する。窓を `Math.max` から基準値（`b`）基準へ
 * 戻すと、基準が小さいほうの向きだけが落ちて非対称になり、この検査が落ちる。
 * サーボユニットも同じ窓を使う。三菱 MR-J3・MR-J4 に定格出力を持たせて組が作れるようになったので
 * （D120 追記7）、サーボの窓の対称は 13 で見る。生産中止一覧の27件は `modelScope:"series"` で判定対象に
 * ならない。銘板で登録した2件の値と生産中止の扱いは 10 で見る。
 *
 * 生産終了の旧機種（FR-E700）は、置換え資料 BCN-C21002-214C にしか載っておらず
 * 定格出力電流・定格容量を持たない。件数と定格の検査は現行品（FR-E800）と分けて
 * 数えるが、**現行品に対する要求は緩めない**。旧機種が gate を通れるのは
 * 後継品バイパス（`a.id === m.successorId`）だけなので、候補が後継1件に閉じることと、
 * 現行品を基準にしたときに旧機種が混ざらないことを両方向から固定する。
 *
 *   node tools/test-compat.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf, store } from '../src/core/store.mjs';
import { getCategory, primarySpec, distinguishingSpec } from '../src/core/registry.mjs';
import { computeCompatibles, withinWindow } from '../src/core/compat.mjs';
import { num } from '../src/core/util.mjs';
import { servoSupplyPhases } from '../src/categories/drive.mjs';
import { comparedQuantity } from '../src/categories/contactor.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const inverters = JSON.parse(readFileSync(join(ROOT, 'data', 'inverter.json'), 'utf8'));
// 対称性の検査（7章）で接触器・電磁開閉器も基準にするため一緒に読む。
// `loadDevices` は保管庫を丸ごと置き換えるので、分けて呼ぶと後の呼び出しが前を消す。
// カテゴリの候補算出は `devicesOf(m.category)` に閉じているため、
// 同居させてもインバータの判定結果は変わらない。
const magnets = ['contactor', 'starter']
  .flatMap((c) => JSON.parse(readFileSync(join(ROOT, 'data', `${c}.json`), 'utf8')));
// サーボ（10）も同じ理由で一緒に読む。候補算出は devicesOf('servo') に閉じている
const servos = JSON.parse(readFileSync(join(ROOT, 'data', 'servo.json'), 'utf8'));
loadDevices([...inverters, ...magnets, ...servos]);

const cat = getCategory('inverter');
const all = devicesOf('inverter');
const byModel = new Map(all.map((d) => [d.model, d]));
const get = (model) => {
  const d = byModel.get(model);
  if (!d) throw new Error(`${model} が data/inverter.json に無い`);
  return d;
};
/** m の候補の形名一覧 */
const candidates = (model) => computeCompatibles(get(model), cat).map((c) => c.model);

console.log(`インバータ ${all.length} 件で互換判定を実行`);
console.log(`窓の対称性は電磁接触器 ${devicesOf('contactor').length} 件・電磁開閉器 ${devicesOf('starter').length} 件でも検査する\n`);

/* ---- 1. ND定格が全件そろっている ---- */

/**
 * 現行品（FR-E800）と旧機種（FR-E700）を分けて見る。
 *
 * 旧機種は置換え資料 BCN-C21002-214C からしか起こせず、同資料に定格出力電流も
 * 定格容量も記載が無いため、キーごと不在にしてある（`0` で埋めない）。
 * 「全件が定格を持つ」を丸ごと外すと、現行品の定格が欠けても気づけなくなるので、
 * 現行品に対する要求はそのまま残し、旧機種には「持たないこと」を要求する。
 */
const current = all.filter((d) => !d.discontinued);
const legacy = all.filter((d) => d.discontinued);
const hasSpec = (d, key) => typeof d.specs?.[key] === 'number';
/**
 * 現行品の内訳（2026-12-14）。三菱 FR-E800 40件、富士 FRENIC-MEGA G2 2件（HHD 定格。D108）、
 * 東洋電機製造 VF5100H 2件（銘板の出力の欄の 12A・7.5kVA。D114）、安川 VS-616G5 の CIMR-G5A4015 1件（銘板の 34A・26kVA。D114）、
 * 安川 CIMR-G7A45P5・CIMR-G7A4015 の2件（銘板だけで登録。定格出力電流を持たない。D105・D114）。
 * 2026-12-17 に三菱 FR-D800 30件（置換え資料 BCN-C21002-229B の置換え先。値は FR-D800カタログ L(名)06152-D の ND 定格。D120 順番表6）を足した。
 * 2026-12-18 に三菱 FR-A800 41件（置換え資料 BCN-C21002-162H の置換え先。値は FR-A800カタログ L(名)06074-R の ND 定格。D120 順番表5）を足した。
 * 2026-12-19 に三菱 FR-F800 41件（置換え資料 BCN-C21002-171M の置換え先。D120 追記12）を足した。カタログに ND 定格が無いので定格を持たない（3e で見る）。
 * 「現行品は全件が定格を持つ」の要求は、定格を資料か銘板から取った FR-E800・FR-D800・FR-A800・G2・VF5100H・VS-616G5 に掛ける。
 * VF5100H は生産終了の印を付けていない（公式の一覧の「VF5100シリーズ」に H を含むと書かれていない。D114）ので現行品に数える。
 * 銘板だけの型式を外すのは名指しで行い、外した型式が定格を持たないことも見る
 * （「持たないこと」を要求しないと、銘板に無い値を後から書き足しても気づけない）。
 */
const e800 = all.filter((d) => d.series === 'FREQROL-E800');
const d800 = all.filter((d) => d.series === 'FREQROL-D800');
const a800 = all.filter((d) => d.series === 'FREQROL-A800');
const f800 = all.filter((d) => d.series === 'FREQROL-F800');
const g2 = all.filter((d) => d.series === 'FRENIC-MEGA G2');
const vf5100h = all.filter((d) => d.series === 'VF5100H');
const vs616g5 = all.filter((d) => d.series === 'VS-616G5');
const NAMEPLATE_ONLY = ['CIMR-G7A45P5', 'CIMR-G7A4015'];
const nameplateOnly = current.filter((d) => NAMEPLATE_ONLY.includes(d.model));
const rated = current.filter((d) => !NAMEPLATE_ONLY.includes(d.model) && !f800.includes(d));

check('現行品の内訳が FR-E800 40件・FR-D800 30件・FR-A800 41件・FR-F800 41件・FRENIC-MEGA G2 2件・VF5100H 2件・VS-616G5 1件・銘板の容量だけの2件で、FR-F800 と銘板の容量だけの型式を除く全件が定格出力電流と定格容量を持つ',
  all.length === 480 && current.length === 159 && f800.length === 41 && e800.length === 40 && d800.length === 30 && a800.length === 41 && g2.length === 2 && vf5100h.length === 2 && vs616g5.length === 1
  && nameplateOnly.length === 2
  && rated.length === 116 && rated.every((d) => hasSpec(d, 'ratedCurrentA') && hasSpec(d, 'ratedCapacityKVA')),
  `全 ${all.length} / 現行 ${current.length} / E800 ${e800.length} / D800 ${d800.length} / A800 ${a800.length} / F800 ${f800.length} / G2 ${g2.length} / VF5100H ${vf5100h.length} / VS-616G5 ${vs616g5.length} / 銘板の容量だけ ${nameplateOnly.length} / 欠け `
  + rated.filter((d) => !hasSpec(d, 'ratedCurrentA') || !hasSpec(d, 'ratedCapacityKVA')).map((d) => d.model).join(' '));

check('銘板だけで登録した CIMR-G7A45P5・CIMR-G7A4015 は定格出力電流・定格容量をキーごと持たず、適用モータ容量だけを持つ（D105・D114）',
  nameplateOnly.every((d) => !('ratedCurrentA' in d.specs) && !('ratedCapacityKVA' in d.specs) && hasSpec(d, 'ratedPowerKW')),
  nameplateOnly.map((d) => `${d.model}:${JSON.stringify(d.specs)}`).join(' '));

/**
 * 富士 G2 は公式の「標準仕様 3相400V系列」の HHD 仕様の表の値（D108）。
 * HND 仕様（FRN7.5G2S-4J なら 23A・17kVA・11kW）が混ざると、1つ上の容量の値が入る。
 */
check('富士 FRENIC-MEGA G2 は HHD 仕様の値（FRN0.75G2S-4J 2.5A・1.9kVA、FRN7.5G2S-4J 18.5A・14kVA）で、HND 仕様の値が混ざっていない',
  get('FRN0.75G2S-4J').specs.ratedCurrentA === 2.5 && get('FRN0.75G2S-4J').specs.ratedCapacityKVA === 1.9
  && get('FRN7.5G2S-4J').specs.ratedCurrentA === 18.5 && get('FRN7.5G2S-4J').specs.ratedCapacityKVA === 14
  && get('FRN7.5G2S-4J').specs.ratedPowerKW === 7.5,
  g2.map((d) => `${d.model}:${JSON.stringify(d.specs)}`).join(' '));

/**
 * 東洋電機製造 VF5140H-7.5・-7.5A（D114）。銘板の出力の欄（7.5kVA・12A）だけを持ち、適用モータ容量は持たない
 * （形名の「7.5」から読むと、kVA の値を kW として入れることになる）。
 * 公式の生産終了一覧の「VF5100シリーズ」は H を含むと書かれていないので、生産終了の印も後継も付けない。
 * 印を付けると「旧機種の候補は後継1件」の側に数えられ、後継の無い旧機種になる。
 */
check('VF5140H-7.5・-7.5A は銘板の 12A・7.5kVA を持ち、適用モータ容量・生産終了の印・後継をキーごと持たない（D114）',
  vf5100h.length === 2 && vf5100h.every((d) => d.maker === '東洋電機製造'
    && d.specs.ratedCurrentA === 12 && d.specs.ratedCapacityKVA === 7.5 && !('ratedPowerKW' in d.specs)
    && !('discontinued' in d) && !('successorId' in d)),
  vf5100h.map((d) => `${d.model}:${JSON.stringify(d.specs)} disc=${d.discontinued} succ=${d.successorId}`).join(' '));

/**
 * 安川 CIMR-G5A4015 → CIMR-G7A4015（D114 12-1 の決め直し）。
 * 後継は撮影資料（EZZ008677 6/8）と依頼者の置き換え実績が根拠で、生産状況は公式で確かめていないので
 * 生産終了の印を付けずに後継だけを持つ。`replacementNote` は生産終了品だけの決まり（verify-data）なので使わず、
 * アタッチメントの手配コードと耐振性の注記は note に置く。note から手配コードが消えると、
 * 後継の型式だけを見て発注され、取り付けられない。
 */
const g5 = byModel.get('CIMR-G5A4015');
const g5Cands = g5 ? computeCompatibles(g5, cat) : [];
check('CIMR-G5A4015 の後継は CIMR-G7A4015 で、候補の先頭に後継として出る。生産終了の印と replacementNote は持たない（D114）',
  g5?.successorId === get('CIMR-G7A4015').id && g5Cands[0]?.model === 'CIMR-G7A4015' && g5Cands[0]?.isSuccessor === true
  && !('discontinued' in g5) && !('replacementNote' in g5),
  g5 ? `G5 → ${g5Cands.map((c) => `${c.model}${c.isSuccessor ? '(後継)' : ''}`).join(' ')}` : 'CIMR-G5A4015 が登録されていない');
check('CIMR-G5A4015 の note にアタッチメントの手配コード EZZ08677D・部品 SPAT34271-1・耐振性の注記がある（D114）',
  ['EZZ08677D', 'SPAT34271-1', '耐振性'].every((w) => g5?.note?.includes(w)), g5?.note);

/**
 * 旧機種は置換え資料からしか起こせない。FR-E700 の30件は資料（BCN-C21002-214C）に容量の欄があり、
 * FR-A044-0.4K（BCN-C21002-225）は欄が無い（D107）。FR-D700 の30件・FR-A700 の41件・FR-F700PJ の36件も置換え資料に容量の欄は無いが、
 * 容量を形名の容量記号から取ると依頼者が決めた（D120 追記5）。FR-A500・FR-E500・FR-S500 の101件、FR-F700・FR-F700P の82件も同じ扱い（同 追記11）。
 * どれも定格出力電流・定格容量は資料に無い。決定に入っていない FR-A044 は容量を持たないままで、
 * 容量入りの compatKey が付くと、持たないはずの容量が別の口から入るので、キーごと無いことも見る。
 */
const e700 = legacy.filter((d) => d.series === 'FREQROL-E700');
const a044 = legacy.filter((d) => d.series === 'FREQROL-A024');
const inv500 = legacy.filter((d) => ['FREQROL-A500', 'FREQROL-A500L', 'FREQROL-E500', 'FREQROL-S500', 'FREQROL-S500E'].includes(d.series));
const kwFromName = [...legacy.filter((d) => ['FREQROL-D700', 'FREQROL-A700', 'FREQROL-F700PJ', 'FREQROL-F700', 'FREQROL-F700P'].includes(d.series)), ...inv500];
check('旧機種321件は定格出力電流・定格容量をキーごと持たない。適用モータ容量は FR-E700 30件・FR-D700 30件・FR-A700 41件・FR-F700PJ 36件・FR-A500(L) 39件・FR-E500 20件・FR-S500(E) 42件・FR-F700 41件・FR-F700P 41件が持ち、FR-A044 の1件は compatKey とも持たない（D107・D120 追記5・11）',
  legacy.length === 321 && e700.length === 30 && a044.length === 1 && inv500.length === 101 && kwFromName.length === 290
  && legacy.every((d) => !('ratedCurrentA' in (d.specs ?? {})) && !('ratedCapacityKVA' in (d.specs ?? {})))
  && [...e700, ...kwFromName].every((d) => hasSpec(d, 'ratedPowerKW')) && a044.every((d) => !('ratedPowerKW' in d.specs) && !('compatKey' in d)),
  `旧機種 ${legacy.length} / E700 ${e700.length} / A044 ${a044.length} / 500系 ${inv500.length} / 形名から ${kwFromName.length} / 違反 `
  + legacy.filter((d) => 'ratedCurrentA' in (d.specs ?? {}) || 'ratedCapacityKVA' in (d.specs ?? {})
    || a044.includes(d) === hasSpec(d, 'ratedPowerKW') || (a044.includes(d) && 'compatKey' in d))
    .map((d) => `${d.model}:${JSON.stringify(d.specs)}`).join(' '));

/**
 * 形名の4桁電流コード（L(名)06130-J の「電流コード」列）。
 * 定格表とは別の列なので、転記ミス・LD値の混入・括弧付き低減値の混入を検出できる。
 * 旧機種の形名（FR-E720-3.7K）には電流コードが無いので、現行品だけを突き合わせる。
 */
const CURRENT_CODE = {
  'FR-E820-0.1K-1': '0008', 'FR-E820-0.2K-1': '0015', 'FR-E820-0.4K-1': '0030',
  'FR-E820-0.75K-1': '0050', 'FR-E820-1.5K-1': '0080', 'FR-E820-2.2K-1': '0110',
  'FR-E820-3.7K-1': '0175', 'FR-E820-5.5K-1': '0240', 'FR-E820-7.5K-1': '0330',
  'FR-E820-11K-1': '0470', 'FR-E820-15K-1': '0600', 'FR-E820-18.5K-1': '0760',
  'FR-E820-22K-1': '0900',

  'FR-E840-0.4K-1': '0016', 'FR-E840-0.75K-1': '0026', 'FR-E840-1.5K-1': '0040',
  'FR-E840-2.2K-1': '0060', 'FR-E840-3.7K-1': '0095', 'FR-E840-5.5K-1': '0120',
  'FR-E840-7.5K-1': '0170', 'FR-E840-11K-1': '0230', 'FR-E840-15K-1': '0300',
  'FR-E840-18.5K-1': '0380', 'FR-E840-22K-1': '0440',

  'FR-E860-0.75K-1': '0017', 'FR-E860-1.5K-1': '0027', 'FR-E860-2.2K-1': '0040',
  'FR-E860-3.7K-1': '0061', 'FR-E860-5.5K-1': '0090', 'FR-E860-7.5K-1': '0120',

  'FR-E820S-0.1K-1': '0008', 'FR-E820S-0.2K-1': '0015', 'FR-E820S-0.4K-1': '0030',
  'FR-E820S-0.75K-1': '0050', 'FR-E820S-1.5K-1': '0080', 'FR-E820S-2.2K-1': '0110',

  'FR-E810W-0.1K-1': '0008', 'FR-E810W-0.2K-1': '0015', 'FR-E810W-0.4K-1': '0030',
  'FR-E810W-0.75K-1': '0050',
};

const codeMismatch = e800.filter((d) => {
  const code = CURRENT_CODE[d.model];
  return !code || Math.round(d.specs.ratedCurrentA * 10) !== Number(code);
});
check('現行品の定格出力電流が形名の4桁電流コード（＝ND定格電流×10）と一致する',
  Object.keys(CURRENT_CODE).length === 40 && codeMismatch.length === 0,
  codeMismatch.map((d) => `${d.model}: ${d.specs.ratedCurrentA}A ≠ ${CURRENT_CODE[d.model]}`).join(' / '));

// 括弧付きの低減値（周囲温度40℃超・PWM2kHz以上）を入れていないこと。
// 抜き取りではなく、低減値と通常値が割れる代表的な3件を名指しで見る。
check('括弧付きの低減値を入れていない（FR-E820-3.7K-1 は 17.5A で 16.5A ではない）',
  get('FR-E820-3.7K-1').specs.ratedCurrentA === 17.5);

// LD定格（FR-E820-3.7K-1 なら 19.6A / 7.8kVA）が混ざっていないこと
check('LD定格が主スペックに混ざっていない',
  get('FR-E820-3.7K-1').specs.ratedCurrentA !== 19.6 && get('FR-E820-3.7K-1').specs.ratedCapacityKVA === 7,
  JSON.stringify(get('FR-E820-3.7K-1').specs));

check('LD定格用のキーを持つレコードが無い（今回はND定格のみを登録する）',
  all.every((d) => !Object.keys(d.specs).some((k) => /ld/i.test(k))),
  all.flatMap((d) => Object.keys(d.specs).filter((k) => /ld/i.test(k))).join(' '));

/* ---- 2. 候補算出が動く ---- */

const withCandidates = all.filter((d) => computeCompatibles(d, cat).length > 0);
check('主スペックが揃い、候補を算出できる型式が現れた（従来は全件0件）',
  withCandidates.length > 0, `候補が出た型式 ${withCandidates.length} / ${all.length}`);

check('FR-E820-3.7K-1 の候補に FR-E820-5.5K-1 が入る（±30%窓の内側）',
  candidates('FR-E820-3.7K-1').includes('FR-E820-5.5K-1'), candidates('FR-E820-3.7K-1').join(' '));

// 17.5A と 11.0A は差 6.5A で、大きいほうの30%（5.25A）を超える
check('FR-E820-3.7K-1 の候補に FR-E820-2.2K-1 は入らない（窓の外側）',
  !candidates('FR-E820-3.7K-1').includes('FR-E820-2.2K-1'), candidates('FR-E820-3.7K-1').join(' '));

check('候補は全件が同じ電圧クラス',
  all.every((m) => computeCompatibles(m, cat).every((c) => c.specs.voltClass === m.specs.voltClass)));

/**
 * 窓の検査は、gate の後継品バイパス（`a.id === m.successorId` は無条件に通す）を
 * 通った辺には課さない。旧機種は定格出力電流を持たないので、窓では後継へ辿れない。
 * バイパスした辺そのものは「旧機種の候補は後継1件だけ」で別に固定する。
 *
 * 定格出力電流がどちらかに無い組は、適用モータ容量の窓で見る（D106）。その組は
 * どちらにも後継の指定が無いことも求める（旧機種に容量の近い現行品が混ざらないため）。
 */
const windowBreak = [];
for (const m of all) {
  for (const c of computeCompatibles(m, cat)) {
    if (c.id === m.successorId) continue;
    const both = typeof c.specs.ratedCurrentA === 'number' && typeof m.specs.ratedCurrentA === 'number';
    const ok = both
      ? withinWindow(c.specs.ratedCurrentA, m.specs.ratedCurrentA, 0.3)
      : !c.successorId && !m.successorId && withinWindow(c.specs.ratedPowerKW, m.specs.ratedPowerKW, 0.3);
    if (!ok) windowBreak.push(`${m.model} → ${c.model}`);
  }
}
check('後継品リンク以外の候補は全件が定格出力電流の±30%窓に収まる（定格出力電流がどちらかに無い組は、後継の指定が無い型式どうしで、適用モータ容量の窓。D106）',
  windowBreak.length === 0, windowBreak.slice(0, 3).join(' / '));

/**
 * 容量で比べる経路（D106）が実際に候補を出していること。銘板だけの CIMR-G7A45P5（400V・5.5kW）に
 * 同じ 400V 級で 5.5kW の FR-E840-5.5K-1 が出て、逆向きも出る。
 * 旧機種 FR-E740-5.5K（容量 5.5kW・後継の指定あり）は出ない。
 */
check('銘板だけの CIMR-G7A45P5 の候補に FR-E840-5.5K-1 が出て逆向きも出る。後継の指定がある FR-E740-5.5K は出ない（D106）',
  candidates('CIMR-G7A45P5').includes('FR-E840-5.5K-1') && candidates('FR-E840-5.5K-1').includes('CIMR-G7A45P5')
  && !candidates('CIMR-G7A45P5').includes('FR-E740-5.5K') && !candidates('FR-E740-5.5K').includes('CIMR-G7A45P5'),
  `G7 → ${candidates('CIMR-G7A45P5').join(' ')}`);
// 並び順（D106）。無い定格出力電流を 0 で補って差を作ると「候補の電流が小さい順」になり、
// 容量で比べたという表示と食い違う（PR #97 のレビューで見つけた）。容量の差の小さい順に並ぶこと。
// 今の登録では、容量の近い順と電流の小さい順がたまたま同じ並びになるので、この検査は
// 0 補完に戻しても落ちない（接触器の SC-6N の並び順の検査は落ちる）。並びの決まりを書いておく検査。
const g7Base = byModel.get('CIMR-G7A45P5');
const g7Devs = computeCompatibles(g7Base, cat);
const g7KwDiffs = g7Devs.map((c) => Math.abs(c.specs.ratedPowerKW - g7Base.specs.ratedPowerKW));
check('CIMR-G7A45P5（電流なし・5.5kW）の候補は2件以上あり、適用モータ容量の差が小さい順に並ぶ（D106）',
  g7Devs.length >= 2 && g7KwDiffs.every((d, i) => i === 0 || g7KwDiffs[i - 1] <= d),
  g7Devs.map((c) => `${c.model}(${c.specs.ratedPowerKW}kW)`).join(' '));

/**
 * 別メーカーの候補（D108）。三菱 FR-E840-7.5K-1（ND 17A）と富士 FRN7.5G2S-4J（HHD 18.5A）は
 * 窓の内側なので互いに出る。別メーカーの注意がカードに出ることも見る（定格の名前の違いを言う）。
 */
const crossPanels = cat.detailPanels(get('FR-E840-7.5K-1'), { ...get('FRN7.5G2S-4J'), isSuccessor: false });
check('FR-E840-7.5K-1 と FRN7.5G2S-4J が互いの候補に出て、別メーカーのインバータの注意が付く（D108）',
  candidates('FR-E840-7.5K-1').includes('FRN7.5G2S-4J') && candidates('FRN7.5G2S-4J').includes('FR-E840-7.5K-1')
  && crossPanels.some((p) => p.title === '別メーカーのインバータ'),
  `E840-7.5K → ${candidates('FR-E840-7.5K-1').join(' ')} / 注意 ${crossPanels.map((p) => p.title).join('・') || 'なし'}`);

// 窓は大きいほうを基準にしてあるので、A→B が候補なら B→A も候補になる。
// 後継品リンクだけは片方向の辺（旧機種→後継）なので対象から外す。
const asymmetric = [];
for (const m of all) {
  for (const c of computeCompatibles(m, cat)) {
    if (c.id === m.successorId) continue;
    if (!candidates(c.model).includes(m.model)) asymmetric.push(`${m.model} → ${c.model}`);
  }
}
check('候補の関係が対称（A→B なら B→A。後継品リンクを除く）', asymmetric.length === 0, asymmetric.slice(0, 3).join(' / '));

check('自分自身は候補に入らない', all.every((m) => !candidates(m.model).includes(m.model)));

/* ---- 3. 旧機種（FR-E700・FR-D700・FR-A700・FR-F700PJ・FR-A044・FR-A500・FR-E500・FR-S500・FR-F700(P)）は後継品へ一方向に辿るだけ ---- */

/**
 * 旧機種は主スペック（定格出力電流）を持たないので、窓の判定には一切かからない。
 * 通るのは gate 先頭の後継品バイパスだけで、候補は登録した後継1件に閉じる。
 * 逆に現行品を基準にしたときは、旧機種が候補に混ざらない（後継バイパスは
 * 旧機種側にしか張られておらず、窓は旧機種の定格が無いので false になる）。
 */
const legacyWrong = legacy.filter((d) => {
  const cs = computeCompatibles(d, cat);
  return cs.length !== 1 || cs[0].id !== d.successorId;
});
check('旧機種321件の候補は登録した後継品ちょうど1件',
  legacyWrong.length === 0,
  legacyWrong.slice(0, 3).map((d) => `${d.model}: ${candidates(d.model).join(',') || '(0件)'}`).join(' / '));

check('FR-E720-3.7K の候補は FR-E820-3.7K-1 の1件だけ',
  candidates('FR-E720-3.7K').join(' ') === 'FR-E820-3.7K-1', candidates('FR-E720-3.7K').join(' '));

const legacyLeak = current.filter((m) => computeCompatibles(m, cat).some((c) => c.discontinued));
check('現行品を基準にしたとき候補に旧機種が1件も混ざらない',
  legacyLeak.length === 0,
  legacyLeak.slice(0, 3).map((m) => `${m.model}: ${candidates(m.model).join(',')}`).join(' / '));

/* ---- 3b. 三菱 FR-D700 → FR-D800、FR-A700 → FR-A800（D120 順番表5・6） ---- */

/**
 * 置換え資料の表を1行ずつ書き写したもの。data や TSV から作らないのは、間違った後継でも
 * 自分自身と一致して PASS するのを防ぐため。
 * - FR-D700 … BCN-C21002-229B p.2「1．寸法」の「既設インバータ」「置換えインバータ」
 * - FR-A700 … BCN-C21002-162H p.2「２．寸法」【インバータ単体の場合】の同じ2欄。代替形は表の綴りのまま（-1 なし。D120 追記6）。
 *   後ろの2つの数は FR-A800カタログ L(名)06074-R p.37・38 の ND 定格の定格電流（A）・定格容量（kVA）。
 */
const D700_TO_D800 = [
  ['FR-D720-0.1K', 'FR-D820-0.1K-008'], ['FR-D720-0.2K', 'FR-D820-0.2K-014'],
  ['FR-D720-0.4K', 'FR-D820-0.4K-025'], ['FR-D720-0.75K', 'FR-D820-0.75K-042'],
  ['FR-D720-1.5K', 'FR-D820-1.5K-070'], ['FR-D720-2.2K', 'FR-D820-2.2K-100'],
  ['FR-D720-3.7K', 'FR-D820-3.7K-165'], ['FR-D720-5.5K', 'FR-D820-5.5K-238'],
  ['FR-D720-7.5K', 'FR-D820-7.5K-318'], ['FR-D720-11K', 'FR-D820-11K-450'],
  ['FR-D720-15K', 'FR-D820-15K-580'], ['FR-D740-0.4K', 'FR-D840-0.4K-012'],
  ['FR-D740-0.75K', 'FR-D840-0.75K-022'], ['FR-D740-1.5K', 'FR-D840-1.5K-037'],
  ['FR-D740-2.2K', 'FR-D840-2.2K-050'], ['FR-D740-3.7K', 'FR-D840-3.7K-081'],
  ['FR-D740-5.5K', 'FR-D840-5.5K-120'], ['FR-D740-7.5K', 'FR-D840-7.5K-163'],
  ['FR-D740-11K', 'FR-D840-11K-230'], ['FR-D740-15K', 'FR-D840-15K-295'],
  ['FR-D720S-0.1K', 'FR-D820S-0.1K-008'], ['FR-D720S-0.2K', 'FR-D820S-0.2K-014'],
  ['FR-D720S-0.4K', 'FR-D820S-0.4K-025'], ['FR-D720S-0.75K', 'FR-D820S-0.75K-042'],
  ['FR-D720S-1.5K', 'FR-D820S-1.5K-070'], ['FR-D720S-2.2K', 'FR-D820S-2.2K-100'],
  ['FR-D710W-0.1K', 'FR-D810W-0.1K-008'], ['FR-D710W-0.2K', 'FR-D810W-0.2K-014'],
  ['FR-D710W-0.4K', 'FR-D810W-0.4K-025'], ['FR-D710W-0.75K', 'FR-D810W-0.75K-042'],
];
const A700_TO_A800 = [
  ['FR-A720-0.4K', 'FR-A820-0.4K', 3, 1.1], ['FR-A720-0.75K', 'FR-A820-0.75K', 5, 1.9],
  ['FR-A720-1.5K', 'FR-A820-1.5K', 8, 3], ['FR-A720-2.2K', 'FR-A820-2.2K', 11, 4.2],
  ['FR-A720-3.7K', 'FR-A820-3.7K', 17.5, 6.7], ['FR-A720-5.5K', 'FR-A820-5.5K', 24, 9.1],
  ['FR-A720-7.5K', 'FR-A820-7.5K', 33, 13], ['FR-A720-11K', 'FR-A820-11K', 46, 18],
  ['FR-A720-15K', 'FR-A820-15K', 61, 23], ['FR-A720-18.5K', 'FR-A820-18.5K', 76, 29],
  ['FR-A720-22K', 'FR-A820-22K', 90, 34], ['FR-A720-30K', 'FR-A820-30K', 115, 44],
  ['FR-A720-37K', 'FR-A820-37K', 145, 55], ['FR-A720-45K', 'FR-A820-45K', 175, 67],
  ['FR-A720-55K', 'FR-A820-55K', 215, 82], ['FR-A720-75K', 'FR-A820-75K', 288, 110],
  ['FR-A720-90K', 'FR-A820-90K', 346, 132], ['FR-A740-0.4K', 'FR-A840-0.4K', 1.5, 1.1],
  ['FR-A740-0.75K', 'FR-A840-0.75K', 2.5, 1.9], ['FR-A740-1.5K', 'FR-A840-1.5K', 4, 3],
  ['FR-A740-2.2K', 'FR-A840-2.2K', 6, 4.6], ['FR-A740-3.7K', 'FR-A840-3.7K', 9, 6.9],
  ['FR-A740-5.5K', 'FR-A840-5.5K', 12, 9.1], ['FR-A740-7.5K', 'FR-A840-7.5K', 17, 13],
  ['FR-A740-11K', 'FR-A840-11K', 23, 18], ['FR-A740-15K', 'FR-A840-15K', 31, 24],
  ['FR-A740-18.5K', 'FR-A840-18.5K', 38, 29], ['FR-A740-22K', 'FR-A840-22K', 44, 34],
  ['FR-A740-30K', 'FR-A840-30K', 57, 43], ['FR-A740-37K', 'FR-A840-37K', 71, 54],
  ['FR-A740-45K', 'FR-A840-45K', 86, 66], ['FR-A740-55K', 'FR-A840-55K', 110, 84],
  ['FR-A740-75K', 'FR-A840-75K', 144, 110], ['FR-A740-90K', 'FR-A840-90K', 180, 137],
  ['FR-A740-110K', 'FR-A840-110K', 216, 165], ['FR-A740-132K', 'FR-A840-132K', 260, 198],
  ['FR-A740-160K', 'FR-A840-160K', 325, 248], ['FR-A740-185K', 'FR-A840-185K', 361, 275],
  ['FR-A740-220K', 'FR-A840-220K', 432, 329], ['FR-A740-250K', 'FR-A840-250K', 481, 367],
  ['FR-A740-280K', 'FR-A840-280K', 547, 417],
];

/** 表→データ。名指しで取り出し、無い型式は NG にする（0件で PASS しないように）。 */
const replacedBad = (table) => table.flatMap(([from, to]) => {
  const d = byModel.get(from);
  if (!d || !byModel.get(to)) return [`${from} → ${to}: 登録されていない側がある`];
  const ok = d.discontinued === true && d.successorId === byModel.get(to).id && candidates(from).join(' ') === to;
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model} 候補=${candidates(from).join(' ') || '(0件)'}`];
});
/** データ→表。系列の型式が表と過不足なく一致すること（表に無い型式を足したときに落とす）。 */
const seriesDiff = (series, models) => {
  const have = all.filter((d) => d.series === series).map((d) => d.model);
  return [...have.filter((m) => !models.includes(m)), ...models.filter((m) => !have.includes(m))];
};

for (const [name, table, count, oldSeries, newSeries] of [
  ['FR-D700 → FR-D800（BCN-C21002-229B）', D700_TO_D800, 30, 'FREQROL-D700', 'FREQROL-D800'],
  ['FR-A700 → FR-A800（BCN-C21002-162H）', A700_TO_A800, 41, 'FREQROL-A700', 'FREQROL-A800'],
]) {
  const bad = [...replacedBad(table), ...seriesDiff(oldSeries, table.map((r) => r[0])), ...seriesDiff(newSeries, table.map((r) => r[1]))];
  check(`三菱 ${name} の置換え表 ${count} 行とデータが両向きで一致し、旧形の候補は表の代替ちょうど1件（D120 順番表5・6）`,
    table.length === count && bad.length === 0, bad.slice(0, 5).join(' / '));
}

/**
 * ND 定格だけを登録する約束（README）。FR-A800 は4つの定格（SLD・LD・ND・HD）が同じ表に並び、
 * 1行ずれて読むと隣の容量の値になる。書き写した ND の値と突き合わせ、さらに
 * 定格容量が √3×220V（400V 級は 440V。カタログの注記 *3）×定格電流と合うことで、電流と容量の行のずれも落とす。
 */
const a800Bad = A700_TO_A800.flatMap(([, to, amp, kva]) => {
  const s = byModel.get(to)?.specs ?? {};
  const calc = Math.sqrt(3) * (s.voltClass === 200 ? 220 : 440) * amp / 1000;
  const ok = s.ratedCurrentA === amp && s.ratedCapacityKVA === kva && Math.abs(calc - kva) / calc < 0.06
    && s.ratedPowerKW === Number(/-([\d.]+)K$/.exec(to)[1]);
  return ok ? [] : [`${to}: ${JSON.stringify(s)} 期待 ${amp}A ${kva}kVA`];
});
check(`三菱 FR-A800 ${A700_TO_A800.length} 件の定格はカタログ L(名)06074-R の ND 定格で、SLD・LD・HD の値が混ざっていない`,
  a800Bad.length === 0, a800Bad.slice(0, 5).join(' / '));

/* ---- 3c. 三菱 FR-F700PJ → FR-D800（D120 順番表20） ---- */

/**
 * 置換え資料 BCN-C21002-230B p.2「１．寸法」の表を1行ずつ書き写したもの（3つ目は同ページ *4 の取付互換アタッチメント）。
 * フィルタパック付（-□KF）は「セールスとサービス No.832」の「４．後継機種」で標準仕様品（-□K）と同じ FR-D800 が後継なので、
 * 型式は同じ表から F を付けて引く。KF の18機種が1件ずつ載っていることは同「３．対象機種」で確かめた。
 */
const F700PJ_TO_D800 = [
  ['FR-F720PJ-0.4K', 'FR-D820-0.4K-025'],
  ['FR-F720PJ-0.75K', 'FR-D820-0.75K-042'],
  ['FR-F720PJ-1.5K', 'FR-D820-1.5K-070'],
  ['FR-F720PJ-2.2K', 'FR-D820-2.2K-100'],
  ['FR-F720PJ-3.7K', 'FR-D820-3.7K-165', 'FR-E8AT03'],
  ['FR-F720PJ-5.5K', 'FR-D820-5.5K-238'],
  ['FR-F720PJ-7.5K', 'FR-D820-7.5K-318'],
  ['FR-F720PJ-11K', 'FR-D820-11K-450'],
  ['FR-F720PJ-15K', 'FR-D820-15K-580'],
  ['FR-F740PJ-0.4K', 'FR-D840-0.4K-012', 'FR-D8AT01'],
  ['FR-F740PJ-0.75K', 'FR-D840-0.75K-022', 'FR-D8AT01'],
  ['FR-F740PJ-1.5K', 'FR-D840-1.5K-037', 'FR-D8AT01'],
  ['FR-F740PJ-2.2K', 'FR-D840-2.2K-050'],
  ['FR-F740PJ-3.7K', 'FR-D840-3.7K-081'],
  ['FR-F740PJ-5.5K', 'FR-D840-5.5K-120'],
  ['FR-F740PJ-7.5K', 'FR-D840-7.5K-163'],
  ['FR-F740PJ-11K', 'FR-D840-11K-230', 'FR-D8AT02'],
  ['FR-F740PJ-15K', 'FR-D840-15K-295', 'FR-D8AT02'],
];
{
  const pairs = F700PJ_TO_D800.flatMap(([from, to]) => [[from, to], [`${from}F`, to]]);
  const bad = [...replacedBad(pairs), ...seriesDiff('FREQROL-F700PJ', pairs.map((r) => r[0]))];
  check('三菱 FR-F700PJ → FR-D800（BCN-C21002-230B・セールスとサービス No.832）の36機種とデータが両向きで一致し、旧形の候補は表の代替ちょうど1件（D120 順番表20）',
    F700PJ_TO_D800.length === 18 && bad.length === 0, bad.slice(0, 5).join(' / '));

  /**
   * 後継の型式だけを見て発注されると、取り付けられない・ノイズ対策が抜ける部品を、②の枠に出る場所に必ず持つこと。
   * KF は FR-BFP2 とアタッチメントの2つが要る機種がある。replacementNote は部品を1つしか持てない
   * ので、KF は両方を note に書く。K の側に FR-BFP2 が混ざると、要らない部品を買わせる。
   */
  const partsBad = F700PJ_TO_D800.flatMap(([from, , at]) => {
    const k = byModel.get(from);
    const kf = byModel.get(`${from}F`);
    const errs = [];
    if (k?.replacementNote?.partModel !== at) errs.push(`${from}: アタッチメント ${k?.replacementNote?.partModel} 期待 ${at}`);
    // アタッチメントの要る機種も、受注・修理の期限は note に持つ（D120 追記15）。出典の欄へ戻ると、画面の枠に出なくなる
    if (!k?.note?.includes('修理・サービス対応は')) errs.push(`${from}: note に修理・サービス対応の期限が無い`);
    if (/BFP2/.test(JSON.stringify(k ?? {}))) errs.push(`${from}: フィルタパックの付かない機種に FR-BFP2 の記載がある`);
    if (!kf?.note?.includes('別途フィルタパック FR-BFP2 の購入が必要')) errs.push(`${from}F: note に FR-BFP2 が無い`);
    // 生産年月の区別が落ちると、使える FR-BFP2 まで背面取付けできないと読まれる
    if (!kf?.note?.includes('2024年10月以前の生産品だけ') || !kf.note.includes('2024年11月以降の生産品は使用できる')) errs.push(`${from}F: note に FR-BFP2 の生産年月の区別が無い`);
    const inNote = /アタッチメント (FR-[A-Z\d]+)/.exec(kf?.note ?? '')?.[1];
    if (inNote !== at) errs.push(`${from}F: note のアタッチメント ${inNote} 期待 ${at}`);
    return errs;
  });
  check('三菱 FR-F700PJ のフィルタパック付（KF）18機種は note に FR-BFP2 の別途購入を持ち、取付互換アタッチメントの要る12機種（K・KF 各6）は資料どおりの形名を持つ',
    F700PJ_TO_D800.filter((r) => r[2]).length === 6 && partsBad.length === 0, partsBad.slice(0, 5).join(' / '));
}

/* ---- 3d. 三菱 FR-A500(L) → FR-A800、FR-E500 → FR-E800、FR-S500(S500E) → FR-D800 ---- */

/**
 * 置換え資料の表を1行ずつ書き写したもの（3つ目は同じ行の取付互換アタッチメント）。
 * A500(L) は BCN-C21002-163F p.2「２．寸法」、E500 は BCN-C21002-218B p.2「１．寸法」、S500 は BCN-C21002-232A p.2「１．寸法」。
 * 置換え表に無い FR-E510W（4機種）・FR-A540L-375K／450K・末尾 N／ND／NMR／R の形名は、後継が決まらないので登録していない。
 * データ→表の向きの照合が、それらが後から型式だけ足されるのを止める。
 */
const A500_TO_A800 = [
  ['FR-A520-0.4K', 'FR-A820-0.4K'],
  ['FR-A520-0.75K', 'FR-A820-0.75K'],
  ['FR-A520-1.5K', 'FR-A820-1.5K'],
  ['FR-A520-2.2K', 'FR-A820-2.2K'],
  ['FR-A520-3.7K', 'FR-A820-3.7K'],
  ['FR-A520-5.5K', 'FR-A820-5.5K'],
  ['FR-A520-7.5K', 'FR-A820-7.5K'],
  ['FR-A520-11K', 'FR-A820-11K'],
  ['FR-A520-15K', 'FR-A820-15K'],
  ['FR-A520-18.5K', 'FR-A820-18.5K'],
  ['FR-A520-22K', 'FR-A820-22K'],
  ['FR-A520-30K', 'FR-A820-30K'],
  ['FR-A520-37K', 'FR-A820-37K'],
  ['FR-A520-45K', 'FR-A820-45K'],
  ['FR-A520-55K', 'FR-A820-55K'],
  ['FR-A520L-75K', 'FR-A820-75K'],
  ['FR-A520L-90K', 'FR-A820-90K'],
  ['FR-A540-0.4K', 'FR-A840-0.4K'],
  ['FR-A540-0.75K', 'FR-A840-0.75K'],
  ['FR-A540-1.5K', 'FR-A840-1.5K'],
  ['FR-A540-2.2K', 'FR-A840-2.2K'],
  ['FR-A540-3.7K', 'FR-A840-3.7K'],
  ['FR-A540-5.5K', 'FR-A840-5.5K'],
  ['FR-A540-7.5K', 'FR-A840-7.5K'],
  ['FR-A540-11K', 'FR-A840-11K', 'FR-AAT24'],
  ['FR-A540-15K', 'FR-A840-15K', 'FR-AAT24'],
  ['FR-A540-18.5K', 'FR-A840-18.5K'],
  ['FR-A540-22K', 'FR-A840-22K'],
  ['FR-A540-30K', 'FR-A840-30K'],
  ['FR-A540-37K', 'FR-A840-37K'],
  ['FR-A540-45K', 'FR-A840-45K'],
  ['FR-A540-55K', 'FR-A840-55K'],
  ['FR-A540L-75K', 'FR-A840-75K'],
  ['FR-A540L-90K', 'FR-A840-90K'],
  ['FR-A540L-110K', 'FR-A840-110K'],
  ['FR-A540L-132K', 'FR-A840-132K'],
  ['FR-A540L-160K', 'FR-A840-160K'],
  ['FR-A540L-220K', 'FR-A840-220K'],
  ['FR-A540L-280K', 'FR-A840-280K'],
];
const E500_TO_E800 = [
  ['FR-E520-0.1K', 'FR-E820-0.1K-1'],
  ['FR-E520-0.2K', 'FR-E820-0.2K-1'],
  ['FR-E520-0.4K', 'FR-E820-0.4K-1'],
  ['FR-E520-0.75K', 'FR-E820-0.75K-1'],
  ['FR-E520-1.5K', 'FR-E820-1.5K-1'],
  ['FR-E520-2.2K', 'FR-E820-2.2K-1'],
  ['FR-E520-3.7K', 'FR-E820-3.7K-1', 'FR-E8AT03'],
  ['FR-E520-5.5K', 'FR-E820-5.5K-1'],
  ['FR-E520-7.5K', 'FR-E820-7.5K-1'],
  ['FR-E540-0.4K', 'FR-E840-0.4K-1', 'FR-E7AT02'],
  ['FR-E540-0.75K', 'FR-E840-0.75K-1', 'FR-E7AT02'],
  ['FR-E540-1.5K', 'FR-E840-1.5K-1', 'FR-E7AT02'],
  ['FR-E540-2.2K', 'FR-E840-2.2K-1'],
  ['FR-E540-3.7K', 'FR-E840-3.7K-1'],
  ['FR-E540-5.5K', 'FR-E840-5.5K-1'],
  ['FR-E540-7.5K', 'FR-E840-7.5K-1'],
  ['FR-E520S-0.1K', 'FR-E820S-0.1K-1'],
  ['FR-E520S-0.2K', 'FR-E820S-0.2K-1'],
  ['FR-E520S-0.4K', 'FR-E820S-0.4K-1'],
  ['FR-E520S-0.75K', 'FR-E820S-0.75K-1'],
];
/**
 * S500 の表の形名は「FR-S520(E)-0.1K」の綴りで、FR-S500 と FR-S500E の2機種を1行で書く。E の無い形名だけを書き写し、
 * E の付く形名は下で作る（FR-S500E の形名が1件ずつ載っていることは「セールスとサービス No.288A」で確かめた）。
 */
const S500_TO_D800 = [
  ['FR-S520-0.1K', 'FR-D820-0.1K-008'],
  ['FR-S520-0.2K', 'FR-D820-0.2K-014'],
  ['FR-S520-0.4K', 'FR-D820-0.4K-025'],
  ['FR-S520-0.75K', 'FR-D820-0.75K-042'],
  ['FR-S520-1.5K', 'FR-D820-1.5K-070'],
  ['FR-S520-2.2K', 'FR-D820-2.2K-100'],
  ['FR-S520-3.7K', 'FR-D820-3.7K-165'],
  ['FR-S540-0.4K', 'FR-D840-0.4K-012'],
  ['FR-S540-0.75K', 'FR-D840-0.75K-022'],
  ['FR-S540-1.5K', 'FR-D840-1.5K-037'],
  ['FR-S540-2.2K', 'FR-D840-2.2K-050'],
  ['FR-S540-3.7K', 'FR-D840-3.7K-081'],
  ['FR-S520S-0.1K', 'FR-D820S-0.1K-008'],
  ['FR-S520S-0.2K', 'FR-D820S-0.2K-014'],
  ['FR-S520S-0.4K', 'FR-D820S-0.4K-025'],
  ['FR-S520S-0.75K', 'FR-D820S-0.75K-042'],
  ['FR-S520S-1.5K', 'FR-D820S-1.5K-070'],
  ['FR-S510W-0.1K', 'FR-D810W-0.1K-008'],
  ['FR-S510W-0.2K', 'FR-D810W-0.2K-014'],
  ['FR-S510W-0.4K', 'FR-D810W-0.4K-025'],
  ['FR-S510W-0.75K', 'FR-D810W-0.75K-042'],
];
{
  const s500e = S500_TO_D800.map(([from, to]) => [from.replace(/^(FR-S5\d0[SW]?)-/, '$1E-'), to]);
  for (const [name, table, count, series] of [
    ['FR-A500(L) → FR-A800（BCN-C21002-163F）', A500_TO_A800, 39, ['FREQROL-A500', 'FREQROL-A500L']],
    ['FR-E500 → FR-E800（BCN-C21002-218B）', E500_TO_E800, 20, ['FREQROL-E500']],
    ['FR-S500・FR-S500E → FR-D800（BCN-C21002-232A）', [...S500_TO_D800, ...s500e], 42, ['FREQROL-S500', 'FREQROL-S500E']],
  ]) {
    const models = table.map((r) => r[0]);
    const have = all.filter((d) => series.includes(d.series)).map((d) => d.model);
    const bad = [...replacedBad(table), ...have.filter((m) => !models.includes(m)), ...models.filter((m) => !have.includes(m)),
      ...table.filter(([from, , at]) => byModel.get(from)?.replacementNote?.partModel !== at).map(([from, , at]) => `${from}: アタッチメント ${byModel.get(from)?.replacementNote?.partModel} 期待 ${at}`)];
    check(`三菱 ${name} の置換え表 ${count} 機種とデータが両向きで一致し、取付互換アタッチメントも表どおりで、旧形の候補は表の代替ちょうど1件`,
      new Set(models).size === count && bad.length === 0, bad.slice(0, 5).join(' / '));
  }

  /**
   * 取付け穴が合わないのに専用の取付部品が表に無い機種。replacementNote では伝えられないので、
   * note から抜けると、現場で取り付けてみるまで穴が合わないことが分からない。
   */
  const holeA = ['FR-A540L-75K', 'FR-A540L-90K', 'FR-A540L-110K', 'FR-A540L-132K', 'FR-A540L-280K'];
  const holeS = [['FR-S520', '3.7K', '158→96'], ['FR-S540', '0.4K', '96→56'], ['FR-S540', '0.75K', '96→56'], ['FR-S540', '1.5K', '96→56']]
    .flatMap(([b, c, w]) => [[`${b}-${c}`, w], [`${b}E-${c}`, w]]);
  const marked = inv500.filter((d) => /寸法異なる|取付け穴の間隔が変わる/.test(d.note ?? '')).map((d) => d.model);
  const holeBad = [
    ...holeA.filter((m) => !byModel.get(m)?.note?.includes('「寸法異なる」')),
    ...holeS.filter(([m, w]) => !byModel.get(m)?.note?.includes(`「W1：${w}」`)).map((r) => r[0]),
    ...marked.filter((m) => !holeA.includes(m) && !holeS.some((r) => r[0] === m)),
    ...inv500.filter((d) => !d.replacementNote && !marked.includes(d.model) && !d.note?.includes('「同一寸法」')).map((d) => d.model),
  ];
  check('三菱 500系で取付け寸法が変わり取付部品の載っていない13機種だけが note にその旨を持ち、ほかは「同一寸法」か取付互換アタッチメントを持つ',
    marked.length === 13 && holeBad.length === 0, holeBad.slice(0, 5).join(' / '));
}

/* ---- 3e. 三菱 FR-F700・FR-F700P → FR-F800（D120 追記11・12） ---- */

/**
 * 置換え資料 BCN-C21002-171M p.2「２．寸法」の表を1行ずつ書き写したもの（3つ目は同じ行の取付互換アタッチメント）。
 * 表の綴りは「FR-F720(P)-0.75K」で、FR-F700 と FR-F700P の2機種を1行で書く。P の無い形名だけを書き写し、P の付く形名は下で作る
 * （1件ずつ載っていることは、F700 は「セールスとサービス No.325B」、F700P は同 No.456 の一覧で確かめた）。
 * FR-F740(P)-355K〜560K はお知らせの一覧にはあるが置換え表に行が無く、後継が決まらないので登録していない。
 */
const F700_TO_F800 = [
  ['FR-F720-0.75K', 'FR-F820-0.75K'],
  ['FR-F720-1.5K', 'FR-F820-1.5K'],
  ['FR-F720-2.2K', 'FR-F820-2.2K'],
  ['FR-F720-3.7K', 'FR-F820-3.7K'],
  ['FR-F720-5.5K', 'FR-F820-5.5K'],
  ['FR-F720-7.5K', 'FR-F820-7.5K'],
  ['FR-F720-11K', 'FR-F820-11K'],
  ['FR-F720-15K', 'FR-F820-15K'],
  ['FR-F720-18.5K', 'FR-F820-18.5K'],
  ['FR-F720-22K', 'FR-F820-22K'],
  ['FR-F720-30K', 'FR-F820-30K'],
  ['FR-F720-37K', 'FR-F820-37K'],
  ['FR-F720-45K', 'FR-F820-45K'],
  ['FR-F720-55K', 'FR-F820-55K'],
  ['FR-F720-75K', 'FR-F820-75K', 'FR-F8AT01'],
  ['FR-F720-90K', 'FR-F820-90K'],
  ['FR-F720-110K', 'FR-F820-110K'],
  ['FR-F740-0.75K', 'FR-F840-0.75K'],
  ['FR-F740-1.5K', 'FR-F840-1.5K'],
  ['FR-F740-2.2K', 'FR-F840-2.2K'],
  ['FR-F740-3.7K', 'FR-F840-3.7K'],
  ['FR-F740-5.5K', 'FR-F840-5.5K'],
  ['FR-F740-7.5K', 'FR-F840-7.5K'],
  ['FR-F740-11K', 'FR-F840-11K'],
  ['FR-F740-15K', 'FR-F840-15K'],
  ['FR-F740-18.5K', 'FR-F840-18.5K'],
  ['FR-F740-22K', 'FR-F840-22K'],
  ['FR-F740-30K', 'FR-F840-30K'],
  ['FR-F740-37K', 'FR-F840-37K'],
  ['FR-F740-45K', 'FR-F840-45K'],
  ['FR-F740-55K', 'FR-F840-55K'],
  ['FR-F740-75K', 'FR-F840-75K'],
  ['FR-F740-90K', 'FR-F840-90K'],
  ['FR-F740-110K', 'FR-F840-110K'],
  ['FR-F740-132K', 'FR-F840-132K'],
  ['FR-F740-160K', 'FR-F840-160K'],
  ['FR-F740-185K', 'FR-F840-185K'],
  ['FR-F740-220K', 'FR-F840-220K'],
  ['FR-F740-250K', 'FR-F840-250K'],
  ['FR-F740-280K', 'FR-F840-280K'],
  ['FR-F740-315K', 'FR-F840-315K'],
];
{
  const pairs = F700_TO_F800.flatMap(([from, to, at]) => [[from, to, at], [from.replace('0-', '0P-'), to, at]]);
  const bad = [...replacedBad(pairs),
    ...seriesDiff('FREQROL-F700', F700_TO_F800.map((r) => r[0])),
    ...seriesDiff('FREQROL-F700P', F700_TO_F800.map((r) => r[0].replace('0-', '0P-'))),
    ...seriesDiff('FREQROL-F800', F700_TO_F800.map((r) => r[1])),
    ...pairs.filter(([from, , at]) => byModel.get(from)?.replacementNote?.partModel !== at).map(([from, , at]) => `${from}: アタッチメント ${byModel.get(from)?.replacementNote?.partModel} 期待 ${at}`)];
  check('三菱 FR-F700・FR-F700P → FR-F800（BCN-C21002-171M）の置換え表 41 行（82機種）とデータが両向きで一致し、取付互換アタッチメントも表どおりで、旧形の候補は表の代替ちょうど1件',
    F700_TO_F800.length === 41 && new Set(pairs.map((r) => r[0])).size === 82 && bad.length === 0, bad.slice(0, 5).join(' / '));

  /**
   * FR-F800 のカタログの定格は SLD・LD だけ。LD の電流を定格出力電流に入れると、ND の機種と同じ顔で比べてしまう。
   * 負荷区分の綴りが1件でも違うと、その型式だけ黙って候補から消えるので、値も固定する。
   */
  const light = all.filter((d) => 'loadClass' in d.specs);
  const f8Bad = [
    ...light.filter((d) => d.series !== 'FREQROL-F800' || d.specs.loadClass !== '軽負荷').map((d) => `${d.model}: 負荷区分 ${d.specs.loadClass}`),
    ...f800.filter((d) => !light.includes(d) || 'ratedCurrentA' in d.specs || 'ratedCapacityKVA' in d.specs
      || d.specs.ratedPowerKW !== Number(/-([\d.]+)K$/.exec(d.model)[1])).map((d) => `${d.model}: ${JSON.stringify(d.specs)}`),
  ];
  check('FR-F800 41 件だけが負荷区分「軽負荷」を持ち、適用モータ容量は形名どおりで、定格出力電流・定格容量をキーごと持たない（D120 追記12）',
    f800.length === 41 && light.length === 41 && f8Bad.length === 0, f8Bad.slice(0, 5).join(' / '));

  /**
   * 負荷区分の違う機種が、容量の窓で混ざらないこと（両向き。後継の組は除く）。
   * 区分の条件が無ければ混ざっていた組が両向きとも実際にあることも求める（空振りで PASS しないように）。
   */
  const cls = (d) => d.specs.loadClass ?? '';
  const mixed = all.flatMap((m) => computeCompatibles(m, cat).filter((c) => c.id !== m.successorId && cls(c) !== cls(m)).map((c) => `${m.model} → ${c.model}`));
  const wouldMix = (from, to) => from.filter((m) => !m.successorId).some((m) => to.some((c) => !c.successorId && c.specs.voltClass === m.specs.voltClass
    && /単相/.test(c.specs.voltage) === /単相/.test(m.specs.voltage) && withinWindow(c.specs.ratedPowerKW, m.specs.ratedPowerKW, 0.3)));
  const heavy = all.filter((d) => !light.includes(d) && hasSpec(d, 'ratedPowerKW'));
  check('負荷区分の違う機種は、容量が近くても互いの候補に出ない（後継を除く。両向きとも、区分の条件が無ければ混ざる組がある。D120 追記12）',
    mixed.length === 0 && wouldMix(light, heavy) && wouldMix(heavy, light), mixed.slice(0, 5).join(' / ') || '区分の条件が効く組が無い');
  check('FR-F840-15K と、同じ 400V・15kW の FR-E840-15K-1・FR-A840-15K・CIMR-G7A4015 は互いの候補に出ず、FR-F840-15K の候補は FR-F800 だけで1件以上ある',
    ['FR-E840-15K-1', 'FR-A840-15K', 'CIMR-G7A4015'].every((m) => get(m).specs.ratedPowerKW === 15 && !candidates(m).some((c) => /^FR-F8/.test(c)))
    && candidates('FR-F840-15K').length > 0 && candidates('FR-F840-15K').every((c) => /^FR-F840-/.test(c)),
    `F840-15K → ${candidates('FR-F840-15K').join(' ')} / G7A4015 → ${candidates('CIMR-G7A4015').join(' ')}`);
}

/* ---- 4. 電源相数の一致条件（PR #6）---- */

/**
 * FR-E820S-1.5K-1（単相200V入力）と FR-E820-1.5K-1（3相200V入力）は
 * voltClass=200・定格出力電流=8.0A で完全に同値。gate に残るのは相数の違いだけ。
 */
const single = get('FR-E820S-1.5K-1');
const three = get('FR-E820-1.5K-1');

check('前提: 単相機と3相機で電圧クラスと定格出力電流が同値（相数以外に落とす材料が無い）',
  single.specs.voltClass === three.specs.voltClass
  && single.specs.ratedCurrentA === three.specs.ratedCurrentA
  && withinWindow(single.specs.ratedCurrentA, three.specs.ratedCurrentA, 0.3),
  `${single.model} ${single.specs.ratedCurrentA}A/${single.specs.voltClass} vs ${three.model} ${three.specs.ratedCurrentA}A/${three.specs.voltClass}`);

check('FR-E820S-1.5K-1 の候補に3相入力の FR-E820 が1件も入らない',
  !candidates(single.model).some((m) => /^FR-E820-/.test(m)), candidates(single.model).join(' '));

check('FR-E820-1.5K-1 の候補に単相入力の FR-E820S が1件も入らない（逆方向）',
  !candidates(three.model).some((m) => /^FR-E820S-/.test(m)), candidates(three.model).join(' '));

check('単相200V機どうしは候補になる（相数条件が単相側を全部殺していない）',
  candidates(single.model).some((m) => /^FR-E820S-/.test(m)), candidates(single.model).join(' '));

// 相数条件を外すと実際に混ざることを確認する（テストが空振りしていないことの担保）
const withoutPhaseGate = all.filter((a) =>
  a.id !== single.id
  && a.specs.voltClass === single.specs.voltClass
  && withinWindow(a.specs.ratedCurrentA, single.specs.ratedCurrentA, 0.3));
check('相数条件が無ければ3相機が混ざる（この条件が実際に効いている）',
  withoutPhaseGate.some((d) => /^FR-E820-/.test(d.model)),
  withoutPhaseGate.map((d) => d.model).join(' '));

// 単相100V入力（FR-E810W・FR-D810W）は voltClass=100 なので、そもそも 200V 機と交わらない。
// FR-D810W（D120 順番表6）を足したので、同じ単相100V入力の FR-D810W は候補に出てよい。
// 綴りの並びで名指しするのは、電源の欄（specs.voltage）だけで見ると、その欄を書き違えた 200V 機が混ざっても通るため。
// 空振り（候補0件で every が真）を防ぐため、FR-D810W が実際に候補に出ることも見る。
check('FR-E810W（単相100V入力）の候補は単相100V入力の FR-E810W・FR-D810W だけで、FR-D810W が実際に出る',
  candidates('FR-E810W-0.75K-1').every((m) => /^FR-(E810W|D810W)-/.test(m))
  && candidates('FR-E810W-0.75K-1').some((m) => /^FR-D810W-/.test(m)),
  candidates('FR-E810W-0.75K-1').join(' '));

// 全件通しで、相数の違う組が1つも候補になっていないこと
const phase = (d) => (/単相/.test(d.specs.voltage) ? 1 : 3);
const phaseLeak = [];
for (const m of all) {
  for (const c of computeCompatibles(m, cat)) {
    if (phase(c) !== phase(m)) phaseLeak.push(`${m.model} → ${c.model}`);
  }
}
check(`全${all.length}件を通して電源相数の違う候補が1件も出ない`, phaseLeak.length === 0, phaseLeak.slice(0, 3).join(' / '));

/* ---- 5. 判定に使う値と、人が見分ける値を分けている ---- */

/**
 * 主スペック（judgment）は定格出力電流のまま、曖昧一致リストの識別材料（human）は
 * 適用モータ容量。後者は specDefs の宣言順で決まるので、並べ替えると黙って変わる。
 * FR-E820-1.5K-1 と FR-E820-15K-1 は normLoose で同じ綴りになる実際の組。
 */
check('判定に使う主スペックは定格出力電流', primarySpec(cat).key === 'ratedCurrentA', primarySpec(cat).key);

const confusable = [get('FR-E820-1.5K-1'), get('FR-E820-15K-1')];
check('曖昧一致リストの識別材料は適用モータ容量（銘板から即断できるほう）',
  distinguishingSpec(cat, confusable).key === 'ratedPowerKW', distinguishingSpec(cat, confusable).key);
check('識別材料は 1.5kW と 15kW で 10倍差になる',
  confusable.map((d) => d.specs.ratedPowerKW).join('/') === '1.5/15');

/* ---- 6. 寸法未取得でも判定が壊れない ---- */

check('寸法未確認なので寸法差は算出せず null のまま',
  computeCompatibles(get('FR-E820-3.7K-1'), cat).every((c) => c.dimsTrustworthy === false && c.diff === null));

/* ---- 7. 窓のペアの対称は、同じ関数を使う電磁接触器・電磁開閉器でも成り立つ ---- */

/**
 * `withinWindow` が大きいほうを基準に取るのは「A→B が候補なら B→A も候補」に
 * するためで（`src/core/compat.mjs` の JSDoc）、この性質は窓を使う全カテゴリの
 * ものである。インバータだけを見ていると、接触器側で窓が基準値基準に戻されても
 * 気づけない。移行元 `index.html:328` が実際に基準値基準で、A→B が候補でも
 * B→A が候補にならない状態だった。
 *
 * 後継品リンク（`a.id === m.successorId`）は旧機種→後継の一方向の辺なので、
 * インバータ側の同名の検査と同じく対象から外す。
 * 電磁開閉器の欠相保護（`-KP`）条件は両側に同じく掛かるので、対称性を壊さない。
 */
const magnetSymmetry = [];
let magnetEdges = 0;
for (const id of ['contactor', 'starter']) {
  const category = getCategory(id);
  const list = devicesOf(id);
  const candidateIds = new Map(list.map((m) => [m.id, new Set(computeCompatibles(m, category).map((c) => c.id))]));
  for (const m of list) {
    for (const cid of candidateIds.get(m.id)) {
      if (cid === m.successorId) continue;
      magnetEdges++;
      if (!candidateIds.get(cid)?.has(m.id)) magnetSymmetry.push(`${id}: ${m.id} → ${cid}`);
    }
  }
}

// 対象0件のまま PASS する検査にしないため、見た辺の数そのものを先に固定する。
// 窓が全滅してもこの検査が落ちるので、下の対称性検査が空振りしていないと言える。
check('接触器・電磁開閉器の対称性検査が実際に候補の辺を見ている（辺が1本以上ある）',
  magnetEdges > 0, `見た辺 ${magnetEdges} 本`);

check('接触器・電磁開閉器でも候補の関係が対称（A→B なら B→A。後継品リンクを除く）',
  magnetSymmetry.length === 0, magnetSymmetry.slice(0, 3).join(' / '));

/* ---- 8. 定格使用電流が銘板に無い電磁接触器は、適用モータ容量で比べる（D106） ---- */

/**
 * 銘板だけで登録した型式（D105）のうち、富士 SC-6N（JEM 220V 30kW）と安川 HI-10-2ETTU（JEM 220V 2.2kW）は
 * 銘板に AC3 の定格使用電流が無い。電流が両方にある組は今までどおり電流で比べ、
 * 片方でも無ければ容量で比べる（`comparedQuantity`）。両方とも無い HI-10E5 は候補0件のまま。
 */
const ccat = getCategory('contactor');
const cByModel = new Map(devicesOf('contactor').map((d) => [d.model, d]));
const cCands = (model) => computeCompatibles(cByModel.get(model), ccat).map((c) => c.model);
check('SC-6N（容量 30kW だけ）の候補に SC-N6（125A・30kW）が出て、逆向きも出る（D106）',
  cCands('SC-6N').includes('SC-N6') && cCands('SC-N6').includes('SC-6N'), `SC-6N → ${cCands('SC-6N').join(' ')}`);
check('容量で比べた候補のカードに「適用モータ容量で比べた候補」の注意が付き、電流で比べた候補には付かない（D106）',
  ccat.detailPanels(cByModel.get('SC-6N'), { ...cByModel.get('SC-N6'), isSuccessor: false }).some((p) => p.title === '適用モータ容量で比べた候補')
  && ccat.detailPanels(cByModel.get('SC-N6'), { ...cByModel.get('SC-N5'), isSuccessor: false }).length === 0);
// 上の「付かない」側は detailPanels を直接呼ぶので、SC-N5 が SC-N6 の候補でなくても空配列で通ってしまう。
// 電流で比べた候補の組であることを別に確かめ、空振りで PASS しないようにする。
check('上の検査の「電流で比べた組」SC-N6 → SC-N5 は、実際に候補の組で、比べた量が定格使用電流',
  cCands('SC-N6').includes('SC-N5') && comparedQuantity(cByModel.get('SC-N6'), cByModel.get('SC-N5')) === 'ratedCurrentA',
  `SC-N6 → ${cCands('SC-N6').join(' ')}`);

/**
 * 並び順（D106）。容量で比べた組の差を、無い電流を 0 で補って作ると、SC-6N の候補が
 * 「候補の電流が小さい順」に並び、カードの「適用モータ容量で比べた」と食い違う（PR #97 のレビューで見つけた）。
 * 容量で比べた候補は容量の差の小さい順、電流で比べた候補がある基準機ではその後ろに並ぶ。
 */
const cCandDevs = (model) => computeCompatibles(cByModel.get(model), ccat);
const sc6n = cCandDevs('SC-6N');
const sc6nKwDiffs = sc6n.map((c) => Math.abs(c.specs.ratedPowerKW - cByModel.get('SC-6N').specs.ratedPowerKW));
check('SC-6N（電流なし・30kW）の候補は2件以上あり、適用モータ容量の差が小さい順に並ぶ（D106）',
  sc6n.length >= 2 && sc6nKwDiffs.every((d, i) => i === 0 || sc6nKwDiffs[i - 1] <= d),
  sc6n.map((c) => `${c.model}(${c.specs.ratedPowerKW}kW)`).join(' '));
const scn6 = cCands('SC-N6');
check('SC-N6（電流あり）の候補では、容量で比べた SC-6N が電流で比べた候補すべての後ろに並ぶ（D106）',
  scn6.length >= 2 && scn6.indexOf('SC-6N') === scn6.length - 1, scn6.join(' '));

check('定格が何も無い HI-10E5 は候補0件で、ほかの型式の候補にも出ない（値の不在を一致とみなさない）',
  cCands('HI-10E5').length === 0 && devicesOf('contactor').every((m) => !cCands(m.model).includes('HI-10E5')),
  cCands('HI-10E5').join(' '));

/* ---- 9. 2026-12-14 の写真の電磁接触器（D114） ---- */

/**
 * HI-35E は銘板に Ith=75A とコイルしか無い。Ith を定格使用電流として読むと、75A 前後の接触器が候補に出る。
 * HI-10E5 と同じく、定格をキーごと持たず候補0件のままであること。
 */
check('定格が何も無い HI-35E は候補0件で、ほかの型式の候補にも出ない（Ith=75A を定格として読まない。D114）',
  !!cByModel.get('HI-35E') && cCands('HI-35E').length === 0
  && devicesOf('contactor').every((m) => !cCands(m.model).includes('HI-35E')),
  cByModel.get('HI-35E') ? cCands('HI-35E').join(' ') : 'HI-35E が登録されていない');

/**
 * HI-25ETU は AC3 220V の欄の 5.5kW・26A を持つ。括弧付きの 7.5kW・35A は意味が資料で読めないので持たない。
 * 括弧の値が入ると、1つ上の容量（7.5kW 級）の接触器が候補に寄る。
 */
const hi25 = cByModel.get('HI-25ETU');
check('HI-25ETU は AC3 220V の欄の 5.5kW・26A を持ち、括弧付きの 7.5kW・35A を持たない（D114）',
  hi25?.specs.ratedPowerKW === 5.5 && hi25?.specs.ratedCurrentA === 26, JSON.stringify(hi25?.specs));

/**
 * 三菱 S-K21 は生産終了品のページの表「S-A21 ｜ S-K21 ｜ 推奨代替品 S-T21」の後継。
 * 定格を持たないので、候補はメーカー指定の後継（バイパス）の1件だけになる。
 */
const sk21 = cByModel.get('S-K21');
const sk21Cands = sk21 ? computeCompatibles(sk21, ccat) : [];
check('三菱 S-K21 は生産終了で、後継が S-T21。候補は後継の S-T21 の1件だけ（D114）',
  sk21?.discontinued === true && store.byId.get(sk21?.successorId)?.model === 'S-T21'
  && sk21Cands.length === 1 && sk21Cands[0].model === 'S-T21' && sk21Cands[0].isSuccessor === true,
  `S-K21 → ${sk21Cands.map((c) => c.model).join(' ') || '(0件)'}`);

/* ---- 10. サーボの型式ごとのレコード（D117） ---- */

/**
 * SGDB-10ADG・CACR-HR20BB は銘板の値だけで登録した型式ごとのレコード。
 * 名指しで取り出し、無ければ NG にする（取り出せないまま「値が合わない型式は無い」で
 * PASS しないように、存在そのものを条件に含める）。
 */
const scat = getCategory('servo');
const sByModel = new Map(devicesOf('servo').map((d) => [d.model, d]));
const sgdb = sByModel.get('SGDB-10ADG');
const cacr = sByModel.get('CACR-HR20BB');

/**
 * 定格出力は銘板の 0.85kW を W で持つ（850）。CACR-HR20BB は kW の表記が写真で読めないので
 * キーごと持たない（0 や推測の値を入れると、窓の中の型式が候補に出る）。
 * 電圧クラスは AC-INPUT 200-230V から 200。
 */
check('SGDB-10ADG は定格出力 850W・電圧クラス 200、CACR-HR20BB は電圧クラス 200 で定格出力をキーごと持たない（銘板の値。D117）',
  !!sgdb && !!cacr
  && sgdb.specs?.ratedPowerW === 850 && sgdb.specs?.voltClass === 200 && sgdb.specs?.voltage === '3相200〜230V'
  && cacr.specs?.voltClass === 200 && cacr.specs?.voltage === '3相200〜230V' && !('ratedPowerW' in (cacr.specs ?? {}))
  && !('modelScope' in sgdb) && !('modelScope' in cacr),
  `SGDB-10ADG:${JSON.stringify(sgdb?.specs)} CACR-HR20BB:${JSON.stringify(cacr?.specs)}`);

/**
 * CACR-HR20BB は生産中止一覧の行「CACR-HR□□BAB/BB/…」に当たる。メーカー案内の代替は
 * Σ-Xシリーズというシリーズ名で型式ではないので、successorId を付けない。
 * 付けると後継バイパスで候補に出て、シリーズの代わりに1型式を発注番号として読ませる。
 */
const cacrCands = cacr ? computeCompatibles(cacr, scat) : null;
check('CACR-HR20BB は生産中止で、後継（successorId）を持たず、候補は0件（D117）',
  !!cacr && cacr.discontinued === true && !('successorId' in cacr) && cacrCands.length === 0,
  cacr ? `discontinued=${cacr.discontinued} successorId=${cacr.successorId} 候補=${cacrCands.map((c) => c.model).join(' ') || '(0件)'}` : 'CACR-HR20BB が登録されていない');

/**
 * 一覧の行「SGDB-□□AD/VD/DD/AN/AM」に末尾の G が含まれるかは読み取れないので、
 * 生産中止の印を付けない（付けると「新規発注はできません」と断定する）。
 */
check('SGDB-10ADG は生産中止の印を持たない（一覧の行に末尾の G が含まれるか読み取れない。D117）',
  !!sgdb && !('discontinued' in sgdb) && !('successorId' in sgdb),
  sgdb ? `discontinued=${sgdb.discontinued} successorId=${sgdb.successorId}` : 'SGDB-10ADG が登録されていない');

/* ---- 11. 三菱 MR-J3-□A → MR-J4-□A（D120 順番表4） ---- */

/**
 * 三菱電機「ACサーボ MELSERVO 生産終了品（代替機種）を探す 製品一覧」の表の行どおりの対応。
 * data から作らずにここへ書き写すのは、data の successorId を書き換えたときに落とすため
 * （data から期待値を作ると、間違った後継でも自分自身と一致して PASS する）。
 * MR-J3-200AN だけ代替が末尾の N の無い MR-J4-200A なのも、表のとおり。
 */
const MRJ3_TO_MRJ4 = [
  ['MR-J3-10A', 'MR-J4-10A'], ['MR-J3-20A', 'MR-J4-20A'], ['MR-J3-40A', 'MR-J4-40A'],
  ['MR-J3-60A', 'MR-J4-60A'], ['MR-J3-70A', 'MR-J4-70A'], ['MR-J3-100A', 'MR-J4-100A'],
  ['MR-J3-200AN', 'MR-J4-200A'], ['MR-J3-350A', 'MR-J4-350A'], ['MR-J3-500A', 'MR-J4-500A'],
  ['MR-J3-700A', 'MR-J4-700A'], ['MR-J3-11KA', 'MR-J4-11KA'], ['MR-J3-15KA', 'MR-J4-15KA'],
  ['MR-J3-22KA', 'MR-J4-22KA'],
];

/**
 * 仕様ページの表の 容量 [kW] を W にした値（形名の容量記号 → W。MR-J2S はカタログの形名の表の「750W用」など）。data から作らずにここへ書き写す
 * （理由は上の表と同じ）。形名の数字から計算もしない：70A は 0.75kW で、数字どおりの 700W ではない。
 */
const MRJ_POWER_W = {
  '10A': 100, '20A': 200, '40A': 400, '60A': 600, '70A': 750, '100A': 1000, '200A': 2000, '200AN': 2000,
  '350A': 3500, '500A': 5000, '700A': 7000, '11KA': 11000, '15KA': 15000, '22KA': 22000,
  '60A4': 600, '100A4': 1000, '200A4': 2000, '350A4': 3500, '500A4': 5000, '700A4': 7000,
  '11KA4': 11000, '15KA4': 15000, '22KA4': 22000,
  '11KA-LR': 11000, '15KA-LR': 15000, '11KA4-LR': 11000, '15KA4-LR': 15000,
};
const mrjPower = (model) => MRJ_POWER_W[model.replace(/^MR-J(?:2S?|3|4)-/, '')];

/**
 * 旧形は生産終了で、後継は表の代替機種。後継は候補の先頭で、「後継」を名乗るのはその1件だけ。
 * 別容量・別メーカーの候補は後ろに並んでよい（D120 追記7）。その候補の注意書きは 13 で見る。
 * 名指しで取り出し、無い型式は NG にする（取り出せないまま0件で PASS しないように）。
 */
const successorProblems = (pairs) => pairs.flatMap(([from, to]) => {
  const d = sByModel.get(from);
  if (!d) return [`${from} が登録されていない`];
  const cands = computeCompatibles(d, scat);
  const ok = d.discontinued === true && store.byId.get(d.successorId)?.model === to
    && cands[0]?.model === to && cands.filter((c) => c.isSuccessor).map((c) => c.model).join() === to;
  return ok ? [] : [`${from}: discontinued=${d.discontinued} 後継=${store.byId.get(d.successorId)?.model} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
});
const mrj3Bad = successorProblems(MRJ3_TO_MRJ4);
check(`三菱 MR-J3-□A ${MRJ3_TO_MRJ4.length} 件は生産終了で、後継は生産終了品（代替機種）の表の MR-J4-□A。候補の先頭がその後継で、後継を名乗る候補はほかに無い（D120 順番表4）`,
  mrj3Bad.length === 0, mrj3Bad.join(' / '));

/**
 * 26件とも仕様ページの容量を定格出力として持つ（D120 追記7）。代替の MR-J4 は生産終了の印を
 * 持たない（仕様ページの発売状況が「発売中」）。後継も持たないので、その候補に後継を名乗るものは無い。
 */
const mrjRecordProblems = (entries) => entries.flatMap(([m, vc]) => {
  const d = sByModel.get(m);
  if (!d) return [`${m} が登録されていない`];
  const isJ4 = m.startsWith('MR-J4-');
  const ok = d.maker === '三菱電機' && d.specs?.voltClass === vc
    && mrjPower(m) > 0 && d.specs?.ratedPowerW === mrjPower(m)
    && d.specs?.iface === '汎用インタフェース' && !('modelScope' in d)
    && (!isJ4 || (!('discontinued' in d) && !('successorId' in d) && !computeCompatibles(d, scat).some((c) => c.isSuccessor)));
  return ok ? [] : [`${m}: 期待 voltClass=${vc} ratedPowerW=${mrjPower(m)} / ${JSON.stringify(d.specs)} discontinued=${d.discontinued}`];
});
const mrjAll = MRJ3_TO_MRJ4.flat().map((m) => [m, 200]);
const mrjBad = mrjRecordProblems(mrjAll);
check(`三菱 MR-J3-□A・MR-J4-□A の ${mrjAll.length} 件は電圧クラス 200・汎用インタフェースで、定格出力が仕様ページの容量どおり。MR-J4 側は生産終了の印・後継を持たない（D120 順番表4・追記7）`,
  mrjBad.length === 0, mrjBad.join(' / '));

/* ---- 12. 三菱 MR-J3-□A4（400V 級）・-LR → MR-J4（D120 順番表4 の続き） ---- */

/**
 * 11 と同じ表の、400V 級（□A4）と -LR の行。11 と同じく表の行を書き写し、電圧クラスも
 * 仕様の表の値を書き写す（data から作ると、voltClass を取り違えても自分自身と一致して PASS する）。
 * 11 の検査は電圧クラス 200 を前提にしているので、400V 級を混ぜずにここで別に見る。
 *
 * -LR の代替は、表で -LR の無い標準形名（MR-J3-11KA-LR → MR-J4-11KA）。代替の MR-J4 が
 * 旧形2件（□A と □A-LR）の後継を兼ねるので、どちらの旧形からも後継が候補の先頭に1件だけ出ることを見る。
 */
const MRJ3_REST_TO_MRJ4 = [
  ['MR-J3-60A4', 'MR-J4-60A4', 400], ['MR-J3-100A4', 'MR-J4-100A4', 400], ['MR-J3-200A4', 'MR-J4-200A4', 400],
  ['MR-J3-350A4', 'MR-J4-350A4', 400], ['MR-J3-500A4', 'MR-J4-500A4', 400], ['MR-J3-700A4', 'MR-J4-700A4', 400],
  ['MR-J3-11KA4', 'MR-J4-11KA4', 400], ['MR-J3-15KA4', 'MR-J4-15KA4', 400], ['MR-J3-22KA4', 'MR-J4-22KA4', 400],
  ['MR-J3-11KA-LR', 'MR-J4-11KA', 200], ['MR-J3-15KA-LR', 'MR-J4-15KA', 200],
  ['MR-J3-11KA4-LR', 'MR-J4-11KA4', 400], ['MR-J3-15KA4-LR', 'MR-J4-15KA4', 400],
];

const mrj3RestBad = successorProblems(MRJ3_REST_TO_MRJ4);
check(`三菱 MR-J3-□A4・-LR ${MRJ3_REST_TO_MRJ4.length} 件は生産終了で、後継は生産終了品（代替機種）の表の MR-J4。候補の先頭がその後継で、後継を名乗る候補はほかに無い（D120 順番表4）`,
  mrj3RestBad.length === 0, mrj3RestBad.join(' / '));

/**
 * 11 と同じく、定格出力が仕様ページの容量どおりであることを見る。旧形と代替で
 * 電圧クラスが同じであることも見る（400V 級の旧形の代替が 200V 級に化けていないこと）。
 * 代替の MR-J4 は重複を除いて数える（MR-J4-11KA・-15KA は 11 の対象とも重なる）。
 */
const mrjRest = [...new Map(MRJ3_REST_TO_MRJ4.flatMap(([from, to, vc]) => [[from, vc], [to, vc]])).entries()];
const mrjRestBad = mrjRecordProblems(mrjRest);
check(`三菱 MR-J3-□A4・-LR と代替の MR-J4 の ${mrjRest.length} 件は表どおりの電圧クラス（400 / -LR の 200V 級は 200）・汎用インタフェースで、定格出力が仕様ページの容量どおり。MR-J4 側は生産終了の印・後継を持たない（D120 順番表4・追記7）`,
  mrjRestBad.length === 0, mrjRestBad.join(' / '));

/* ---- 12b. 三菱 MR-J2S-□A・□A4 と MR-J2-□A → MR-J4（D120） ---- */

/**
 * 置換え資料のサーボアンプの表の行を書き写す（理由は 11 と同じ）。MR-J2S は「セールスとサービス No.13-20A」p.8、
 * MR-J2 は「MR-J2シリーズを代替機種MR-J4シリーズに置き換える場合の注意事項」p.1。
 * 生産終了品（代替機種）の製品一覧は MR-J2S-A がシリーズの1行だけ（代替も「MR-J4 MR-J3」）なので、対応の根拠にはしていない。
 */
const MRJ2S_TO_MRJ4 = [
  ['MR-J2S-10A', 'MR-J4-10A', 200], ['MR-J2S-20A', 'MR-J4-20A', 200], ['MR-J2S-40A', 'MR-J4-40A', 200],
  ['MR-J2S-60A', 'MR-J4-60A', 200], ['MR-J2S-70A', 'MR-J4-70A', 200], ['MR-J2S-100A', 'MR-J4-100A', 200],
  ['MR-J2S-200A', 'MR-J4-200A', 200], ['MR-J2S-350A', 'MR-J4-350A', 200], ['MR-J2S-500A', 'MR-J4-500A', 200],
  ['MR-J2S-700A', 'MR-J4-700A', 200], ['MR-J2S-11KA', 'MR-J4-11KA', 200], ['MR-J2S-15KA', 'MR-J4-15KA', 200],
  ['MR-J2S-22KA', 'MR-J4-22KA', 200],
  ['MR-J2S-60A4', 'MR-J4-60A4', 400], ['MR-J2S-100A4', 'MR-J4-100A4', 400], ['MR-J2S-200A4', 'MR-J4-200A4', 400],
  ['MR-J2S-350A4', 'MR-J4-350A4', 400], ['MR-J2S-500A4', 'MR-J4-500A4', 400], ['MR-J2S-700A4', 'MR-J4-700A4', 400],
  ['MR-J2S-11KA4', 'MR-J4-11KA4', 400], ['MR-J2S-15KA4', 'MR-J4-15KA4', 400], ['MR-J2S-22KA4', 'MR-J4-22KA4', 400],
];
const MRJ2_TO_MRJ4 = [
  ['MR-J2-10A', 'MR-J4-10A'], ['MR-J2-20A', 'MR-J4-20A'], ['MR-J2-40A', 'MR-J4-40A'], ['MR-J2-60A', 'MR-J4-60A'],
  ['MR-J2-70A', 'MR-J4-70A'], ['MR-J2-100A', 'MR-J4-100A'], ['MR-J2-200A', 'MR-J4-200A'], ['MR-J2-350A', 'MR-J4-350A'],
];
const mrj2Bad = successorProblems([...MRJ2S_TO_MRJ4, ...MRJ2_TO_MRJ4]);
check(`三菱 MR-J2S ${MRJ2S_TO_MRJ4.length} 件・MR-J2 ${MRJ2_TO_MRJ4.length} 件は生産終了で、後継は置換え資料の表の MR-J4。候補の先頭がその後継で、後継を名乗る候補はほかに無い（D120）`,
  mrj2Bad.length === 0, mrj2Bad.join(' / '));

const mrj2sRecBad = mrjRecordProblems(MRJ2S_TO_MRJ4.map(([m, , vc]) => [m, vc]));
check(`三菱 MR-J2S の ${MRJ2S_TO_MRJ4.length} 件は表どおりの電圧クラス・汎用インタフェースで、定格出力がカタログの容量どおり（D120 追記7）`,
  mrj2sRecBad.length === 0, mrj2sRecBad.join(' / '));

/**
 * MR-J2 の定格出力は、置換え資料の「同一容量での比較」の表から代替の MR-J4 と同じ容量とした（D120 追記22）。
 * 電源電圧は根拠が無いので持たない（相数が読めない型式として 13 の注意書きの対象になる）。
 */
const mrj2RecBad = MRJ2_TO_MRJ4.flatMap(([m, to]) => {
  const d = sByModel.get(m);
  const ok = d && mrjPower(m) > 0 && d.specs.ratedPowerW === mrjPower(m) && sByModel.get(to)?.specs.ratedPowerW === mrjPower(m)
    && d.specs.voltClass === 200 && d.specs.iface === '汎用インタフェース' && !('voltage' in d.specs);
  return ok ? [] : [`${m}: ${JSON.stringify(d?.specs)}`];
});
check(`三菱 MR-J2 の ${MRJ2_TO_MRJ4.length} 件は定格出力が後継の MR-J4 の容量と同じで、電源電圧をキーごと持たない（D120 追記22）`,
  mrj2RecBad.length === 0, mrj2RecBad.join(' / '));

/* ---- 13. サーボの窓の候補と注意書き（D120 追記7） ---- */

/**
 * 基準機と候補の全部の組を、カードを作るのと同じ値（`computeCompatibles` の戻り値）で見る。
 * 後継かどうかは `isSuccessor` ではなく 11・12・12b の表で決める：`isSuccessor` が壊れて全部の候補が後継扱いになると、
 * 注意書きが全部消えるのに「後継以外には必ず出る」は対象0件で通ってしまうため。
 */
const MAKER_PAIRS = new Map([...MRJ3_TO_MRJ4, ...MRJ3_REST_TO_MRJ4, ...MRJ2S_TO_MRJ4, ...MRJ2_TO_MRJ4].map(([from, to]) => [from, to]));
const NOT_DESIGNATED = 'メーカー指定の代替ではない候補';
const servoEdges = devicesOf('servo').flatMap((m) => computeCompatibles(m, scat).map((c) => ({
  m, c, designated: MAKER_PAIRS.get(m.model) === c.model,
  notice: scat.detailPanels(m, c).find((p) => p.title === NOT_DESIGNATED),
})));
const edgeName = (e) => `${e.m.model} → ${e.c.model}`;
const windowEdges = servoEdges.filter((e) => !e.designated);
const designatedEdges = servoEdges.filter((e) => e.designated);

const noticeMissing = windowEdges.filter((e) => e.notice?.tone !== 'warn'
  || !['メーカー指定の代替ではありません', 'モータの組み合わせ', 'エンコーダ', 'ケーブル', 'パラメータの置換えを確かめて'].every((t) => e.notice.body.includes(t)));
check(`サーボの窓の候補（${windowEdges.length} 組。0組なら NG）の全カードに「メーカー指定の代替ではない」と、確かめること（モータ・エンコーダ・ケーブル・パラメータ）が出る（D120 追記7）`,
  windowEdges.length > 0 && noticeMissing.length === 0, noticeMissing.slice(0, 3).map(edgeName).join(' / ') || '窓の候補が0組');

const noticeOnSuccessor = designatedEdges.filter((e) => e.notice);
check(`サーボのメーカー指定の後継（${MAKER_PAIRS.size} 組が全部候補に出ている）のカードには、その注意書きが出ない（D120 追記7）`,
  designatedEdges.length === MAKER_PAIRS.size && noticeOnSuccessor.length === 0,
  `候補に出た後継 ${designatedEdges.length} 組 / 注意書きが出た組 ${noticeOnSuccessor.map(edgeName).join(' ') || 'なし'}`);

/**
 * 表の代替を逆に引いた組（基準 MR-J4・候補 MR-J3・MR-J2S・MR-J2）。対応表に載っている2型式なので指定の代替と読まれやすい。
 * 逆向きの組の全部に向きの1文が出て、それ以外の窓の候補には出ない（別容量の候補に出ると、
 * 表に無い組を「指定の向きがある」と言うことになる）ことを見る。
 */
const REVERSE_PAIRS = MAKER_PAIRS.size;
const REVERSE = /メーカーが指定しているのは \S+ の代替を \S+ とする向きだけです/;
const isReverse = (e) => MAKER_PAIRS.get(e.c.model) === e.m.model;
const reverseBad = windowEdges.filter((e) => REVERSE.test(e.notice?.body ?? '') !== isReverse(e)
  || (isReverse(e) && !e.notice.body.includes(`${e.c.model} の代替を ${e.m.model} とする`)));
check(`新しい MR-J4 から旧い MR-J3・MR-J2S・MR-J2 を引いた組（${windowEdges.filter(isReverse).length} 組。表の ${REVERSE_PAIRS} 組の逆がすべて候補に出る）にだけ、メーカーの指定が旧→新の向きだけであることを言う（D120 追記7）`,
  windowEdges.filter(isReverse).length === REVERSE_PAIRS && reverseBad.length === 0, reverseBad.slice(0, 3).map(edgeName).join(' / '));

/**
 * 別容量・他社の型式が実際に候補に出ること。件数だけでは、同じ容量の旧形しか出ない壊れ方
 * （窓が狭くなる・メーカーで絞る）に気づけないので、代表の基準機の候補を全部書き下す。
 * 並びも見る：後継 → 発売中 → 生産終了（D120 追記25）。その中は、指令インタフェースが同じもの（容量の近い順）→
 * 比べていない SGDB-10ADG。SGDB-10ADG は生産中止か読み取れず印を持たない（D117）ので、発売中の側に並ぶ。
 */
const SERVO_CANDIDATES = {
  'MR-J3-70A': 'MR-J4-70A MR-J4-60A MR-J4-100A SGDB-10ADG MR-J2S-70A MR-J2-70A MR-J3-60A MR-J2S-60A MR-J2-60A MR-J3-100A MR-J2S-100A MR-J2-100A',
  'MR-J4-10A': 'MR-J3-10A MR-J2S-10A MR-J2-10A',
  'MR-J2S-10A': 'MR-J4-10A MR-J3-10A MR-J2-10A',
  'MR-J2-200A': 'MR-J4-200A MR-J3-200AN MR-J2S-200A',
  'MR-J3-500A4': 'MR-J4-500A4 MR-J4-700A4 MR-J4-350A4 MR-J2S-500A4 MR-J3-700A4 MR-J2S-700A4 MR-J3-350A4 MR-J2S-350A4',
  'MR-J3-11KA-LR': 'MR-J4-11KA MR-J4-15KA MR-J3-11KA MR-J2S-11KA MR-J3-15KA MR-J3-15KA-LR MR-J2S-15KA',
  'SGDB-10ADG': 'MR-J4-70A MR-J4-100A MR-J4-60A MR-J3-70A MR-J2S-70A MR-J2-70A MR-J3-100A MR-J2S-100A MR-J2-100A MR-J3-60A MR-J2S-60A MR-J2-60A',
};
const servoCandBad = Object.entries(SERVO_CANDIDATES).flatMap(([model, want]) => {
  const d = sByModel.get(model);
  const got = d ? computeCompatibles(d, scat).map((c) => c.model).join(' ') : '(未登録)';
  return got === want ? [] : [`${model}: 期待 ${want} / 実際 ${got}`];
});
check(`サーボで別容量・他社の型式も候補に出て、後継 → 発売中 → 生産終了（その中は容量の近い順）に並ぶ（${Object.keys(SERVO_CANDIDATES).join('・')} の候補を全部見る。D120 追記7・25）`,
  servoCandBad.length === 0, servoCandBad.join(' / '));

/**
 * 電圧クラスが違う組は出ない。`voltClass` の比較が消えると MR-J3-60A（200V 級）に MR-J4-60A4（400V 級）が並ぶ。
 * 窓の対称は 7 と同じ理由で見る（後継品リンクは一方向の辺なので外す）。
 */
const crossVolt = servoEdges.filter((e) => e.m.specs.voltClass !== e.c.specs.voltClass);
const servoIdsOf = new Map(devicesOf('servo').map((m) => [m.id, new Set(computeCompatibles(m, scat).map((c) => c.id))]));
const servoAsym = windowEdges.filter((e) => !servoIdsOf.get(e.c.id)?.has(e.m.id));
check(`サーボの候補（${servoEdges.length} 組）は電圧クラスが同じで、窓の候補の関係が対称（A→B なら B→A。後継品リンクを除く）`,
  servoEdges.length > 0 && crossVolt.length === 0 && servoAsym.length === 0,
  [...crossVolt, ...servoAsym].slice(0, 3).map(edgeName).join(' / '));

/**
 * 並びの区切り（後継 → 発売中 → 生産終了）を、書き下した代表だけでなく全部の基準機で見る（D120 追記25）。
 * 発売中と生産終了の両方が候補に並ぶ基準機が0台なら NG（区切りを1度も見ないまま通さない）。
 */
const servoLists = devicesOf('servo').map((m) => ({ m, list: computeCompatibles(m, scat) }));
const orderGroup = (m, c) => (MAKER_PAIRS.get(m.model) === c.model ? 0 : c.discontinued ? 2 : 1);
const mixedLists = servoLists.filter(({ m, list }) => [1, 2].every((g) => list.some((c) => orderGroup(m, c) === g)));
const orderBad = servoLists.filter(({ m, list }) => list.some((c, i) => i > 0 && orderGroup(m, list[i - 1]) > orderGroup(m, c)));
check(`サーボの候補は、どの基準機でも 後継 → 発売中 → 生産終了 の順（両方が並ぶ基準機 ${mixedLists.length} 台。0台なら NG。D120 追記25）`,
  mixedLists.length > 0 && orderBad.length === 0, orderBad.slice(0, 3).map(({ m }) => m.model).join(' '));

/**
 * 「容量不足に注意」は、定格出力が今の機種より小さい候補の全部に出て、同じ・大きい候補には出ない（D120 追記24）。
 * 両方の値を本文に書くので、向き（今の機種 → 候補）が逆になっていないことも見る。
 */
const capPanel = (e) => scat.detailPanels(e.m, e.c).find((p) => p.title === '容量不足に注意');
const smaller = servoEdges.filter((e) => e.c.specs.ratedPowerW < e.m.specs.ratedPowerW);
const larger = servoEdges.filter((e) => e.c.specs.ratedPowerW > e.m.specs.ratedPowerW);
const capBad = servoEdges.filter((e) => (smaller.includes(e)
  ? !capPanel(e)?.body.includes(`（${num(e.m.specs.ratedPowerW)}W → ${num(e.c.specs.ratedPowerW)}W）`) : !!capPanel(e)));
check(`サーボの候補で、定格出力が今の機種より小さい ${smaller.length} 組の全部に「容量不足に注意」が出て、大きい ${larger.length} 組と同じ容量の組には出ない（D120 追記24）`,
  smaller.length > 0 && larger.length > 0 && capBad.length === 0, capBad.slice(0, 3).map(edgeName).join(' / '));

/**
 * 電源の相数（D120 追記23）。期待する相数は綴りごとに書き下す：`servoSupplyPhases` の戻り値から期待を作ると、
 * 読み違えても自分自身と一致して PASS する。表に無い綴りは undefined になり、下の検査で NG になる。
 */
const PHASES_OF = {
  '3相200〜230V': [3], '3相200〜240V': [3], '3相380〜480V': [3],
  '3相または単相200〜230V': [1, 3], '3相または単相200〜240V': [1, 3], '3相200〜230Vまたは単相230V': [1, 3],
};
const servoTyped = devicesOf('servo').filter((d) => d.modelScope !== 'series');
const phaseReadBad = servoTyped.filter((d) => JSON.stringify(servoSupplyPhases(d.specs.voltage))
  !== JSON.stringify(d.specs.voltage == null ? [] : PHASES_OF[d.specs.voltage]));
const phasePanel = (m, c) => scat.detailPanels(m, c).find((p) => p.title === '電源の相数')?.body ?? '';
const phaseWant = (m, c) => {
  const [x, y] = [m, c].map((d) => PHASES_OF[d.specs.voltage] ?? []);
  if (!x.length || !y.length) return '登録の値から読めないので、比べていません';
  if (!x.some((p) => y.includes(p))) return '異なります';
  return x.length > 1 || y.length > 1 ? '今の配線が3相か単相か' : '';
};
const phaseEdges = servoEdges.map((e) => ({ ...e, want: phaseWant(e.m, e.c), body: phasePanel(e.m, e.c) }));
const phaseNoteBad = phaseEdges.filter((e) => (e.want ? !e.body.includes(e.want) : e.body !== ''));
const countWant = (t) => phaseEdges.filter((e) => e.want.includes(t) && (t || !e.want)).length;
check(`サーボの ${servoTyped.length} 件の電源の相数を綴りどおりに読み、候補のカードで、両対応を含む ${countWant('今の配線')} 組と読めない ${countWant('読めない')} 組に相数の確認を促し、相数が1つに決まって同じ ${countWant('')} 組には出さない（D120 追記23）`,
  phaseReadBad.length === 0 && phaseNoteBad.length === 0 && countWant('今の配線') > 0 && countWant('読めない') > 0 && countWant('') > 0,
  `読み違い ${phaseReadBad.map((d) => `${d.model}「${d.specs.voltage}」`).join(' ') || 'なし'} / 注意書き ${phaseNoteBad.slice(0, 3).map(edgeName).join(' / ') || 'なし'}`);

/**
 * 相数の合わない組が出ないこと（D120 追記23）。いまの登録には単相だけの型式が無く、実データだけでは外れる組が
 * 0組のまま通るので、仮の値を当てて gate を両向きに確かめる。読めない・両対応を外さないことと、後継は
 * 相数が合わなくても通して注意書きを出すことも、同じ仮の値で見る。
 */
const servoAs = (voltage, over = {}) => {
  const base = sByModel.get('MR-J4-70A');
  const specs = { ...base.specs, voltage };
  if (voltage === undefined) delete specs.voltage;
  return { ...base, id: `TMP_${voltage}`, specs, ...over };
};
const PHASE_GATE = [
  ['3相200〜230V', '単相200〜230V', false], ['3相200〜230V', '3相200〜240V', true], ['単相200〜230V', '単相200〜240V', true],
  ['3相または単相200〜230V', '単相200〜230V', true], ['3相200〜230Vまたは単相230V', '3相200〜230V', true],
  [undefined, '単相200〜230V', true], ['200〜230V', '3相200〜230V', true],
];
const phaseGateBad = PHASE_GATE.filter(([x, y, want]) => scat.gate(servoAs(x), servoAs(y)) !== want || scat.gate(servoAs(y), servoAs(x)) !== want);
const phaseClash = servoEdges.filter((e) => !e.designated && phaseWant(e.m, e.c) === '異なります');
const clashSucc = servoAs('単相200〜230V');
const clashBase = servoAs('3相200〜230V', { successorId: clashSucc.id });
check(`サーボの窓の候補（${windowEdges.length} 組）に電源の相数が合わない組が無く、仮の値 ${PHASE_GATE.length} 通りで「共通の相数が無い組だけを両向きとも外す」「後継は相数が合わなくても通し、異なると言う」（D120 追記23）`,
  windowEdges.length > 0 && phaseClash.length === 0 && phaseGateBad.length === 0
  && scat.gate(clashSucc, clashBase) === true && phasePanel(clashBase, clashSucc).includes('異なります'),
  `${phaseClash.slice(0, 3).map(edgeName).join(' / ')} 仮の値 ${phaseGateBad.map((x) => x.join('｜')).join(' / ') || 'なし'}`);

/**
 * 登録の無い値どうしを「一致」と言わない。SGDB-10ADG は指令インタフェースを持たず、サーボのどのレコードも
 * 取付方式を持たない。以前は両方とも無い値どうしを `===` で比べ、カードに「✓ 指令I/F」「✓ 取付方式」が出ていた。
 * 指令インタフェースは、true（両方にあって同じ）・false（両方にあって違う）・null（比べていない）の3つを分けて見る。
 * 違う組は実データに無いので、仮の値を当てて確かめる。
 */
const ifaceUnknown = servoEdges.filter((e) => !(e.m.specs.iface && e.c.specs.iface));
const ifaceWrong = servoEdges.filter((e) => {
  const want = e.m.specs.iface && e.c.specs.iface ? e.m.specs.iface === e.c.specs.iface : null;
  const panel = scat.detailPanels(e.m, e.c).find((p) => p.title === '指令インタフェース');
  return e.c.ifaceMatch !== want || (want === true ? !!panel : !panel)
    || (want === null && !/登録が無いので比べていません/.test(panel.body));
});
const sscnet = { ...sByModel.get('MR-J4-70A'), specs: { ...sByModel.get('MR-J4-70A').specs, iface: 'SSCNET III/H' } };
const ifaceDiff = scat.enrich(sscnet, sByModel.get('MR-J3-70A')).ifaceMatch;
const ifaceSorted = [{ ifaceMatch: false }, { ifaceMatch: null }, { ifaceMatch: true }]
  .map((x) => ({ ...x, powerGap: 0, sameMaker: true })).sort(scat.rank).map((x) => String(x.ifaceMatch)).join(' ');
check(`サーボで指令インタフェースがどちらかに無い組（${ifaceUnknown.length} 組。0組なら NG）は「一致」とせず比べていないと言い、並びは 同じ → 比べていない → 違う の順`,
  ifaceUnknown.length > 0 && ifaceWrong.length === 0 && ifaceDiff === false && ifaceSorted === 'true null false',
  `${ifaceWrong.slice(0, 3).map(edgeName).join(' / ')} 違う組の判定=${ifaceDiff} 並び=${ifaceSorted}`);
const mountClaimed = servoEdges.filter((e) => !(e.m.mounting && e.c.mounting) && e.c.mountingMatch !== null);
check(`サーボの候補（${servoEdges.length} 組）で、取付方式が登録されていない組に「取付方式が同じ」と言わない（mountingMatch が null）`,
  servoEdges.length > 0 && mountClaimed.length === 0, mountClaimed.slice(0, 3).map(edgeName).join(' / '));

/* ---- 14. 三菱の可逆式・直流操作形・機械ラッチ式（D120 順番表7・9、追記1・4） ---- */

/**
 * 旧形→代替を、出典の表ごとに書き写す。data から作らないのは、data の successorId を書き換えたとき・表に無い
 * 対応を足したときに、表との食い違いとして落とすため（11 と同じ）。
 *
 * 代替品の欄に2形名並ぶ行（S-2xN25・S-2xN80・SD-N80・SD-2xN80・SL-N80・SLD-N80）は、定格使用電流が既設品に
 * 近い1つ目だけを書く（追記1。もう一方は note）。S-AR11・S-KR11・MSO-AR11・MSO-KR11 も2形名だが、旧形の定格が
 * 公式の資料で確かめられず近さを言えないので、登録していない。
 */
const MIT_VARIANT_PAIRS = {
  // 生産終了品（代替機種）の表（2026-12-18 に読んだ。欄が空白の行は上の行と結合した表示）
  discon: [
  'SD-N11→SD-T12', 'SD-N12→SD-T12', 'SD-N21→SD-T21', 'SD-N35→SD-T35', 'SD-N50→SD-T50', 'SD-N65→SD-T65', 'SD-N80→SD-T80',
  'SD-N95→SD-T100', 'S-2xN10→S-2xT10', 'S-2xN11→S-2xT12', 'S-2xN18→S-2xT20', 'S-2xN20→S-2xT21', 'S-2xN21→S-2xT21',
  'S-2xN25→S-2xT25', 'S-2xN28→S-2xT32', 'S-2xN35→S-2xT35', 'S-2xN50→S-2xT50', 'S-2xN65→S-2xT65', 'S-2xN80→S-2xT80',
  'S-2xN95→S-2xT100', 'SD-2xN11→SD-2xT12', 'SD-2xN21→SD-2xT21', 'SD-2xN35→SD-2xT35', 'SD-2xN50→SD-2xT50',
  'SD-2xN65→SD-2xT65', 'SD-2xN80→SD-2xT80', 'SD-2xN95→SD-2xT100', 'SL-N21→SL-T21', 'SL-N35→SL-T35', 'SL-N50→SL-T50',
  'SL-N65→SL-T65', 'SL-N80→SL-T80', 'SL-N95→SL-T100', 'SLD-N21→SLD-T21', 'SLD-N35→SLD-T35', 'SLD-N50→SLD-T50',
  'SLD-N65→SLD-T65', 'SLD-N80→SLD-T80', 'SLD-N95→SLD-T100', 'SHD-V160→SD-N220', 'SHD-V320→SD-N400', 'SHD-V400→SD-N400',
  'SHL-V160→SL-N220', 'SHL-V320→SL-N400', 'SHL-V400→SL-N400', 'SHLD-V160→SLD-N220', 'SHLD-V320→SLD-N400',
  'SHLD-V400→SLD-N400', 'MSOD-N11→MSOD-T12', 'MSOD-N12→MSOD-T12', 'MSOD-N21→MSOD-T21', 'MSOD-N35→MSOD-T35',
  'MSOD-N50→MSOD-T50', 'MSOD-N65→MSOD-T65', 'MSOD-N80→MSOD-T80', 'MSOD-N95→MSOD-T100', 'MSO-2xN10→MSO-2xT10',
  'MSO-2xN11→MSO-2xT12', 'MSO-2xN18→MSO-2xT20', 'MSO-2xN20→MSO-2xT20', 'MSO-2xN21→MSO-2xT21', 'MSO-2xN25→MSO-2xT25',
  'MSO-2xN35→MSO-2xT35', 'MSO-2xN50→MSO-2xT50', 'MSO-2xN65→MSO-2xT65', 'MSO-2xN80→MSO-2xT80', 'MSO-2xN95→MSO-2xT100',
  'MSOD-2xN11→MSOD-2xT12', 'MSOD-2xN21→MSOD-2xT21', 'MSOD-2xN35→MSOD-2xT35', 'MSOD-2xN50→MSOD-2xT50',
  'MSOD-2xN65→MSOD-2xT65', 'MSOD-2xN80→MSOD-2xT80', 'MSOD-2xN95→MSOD-2xT100', 'MSOL-N21→MSOL-T21', 'MSOL-N35→MSOL-T35',
  'MSOL-N50→MSOL-T50', 'MSOL-N65→MSOL-T65', 'MSOL-N80→MSOL-T80', 'MSOL-N95→MSOL-T100', 'MSOLD-N21→MSOLD-T21',
  'MSOLD-N35→MSOLD-T35', 'MSOLD-N50→MSOLD-T50', 'MSOLD-N65→MSOLD-T65', 'MSOLD-N80→MSOLD-T80', 'MSOLD-N95→MSOLD-T100',
  ],
  // セールスとサービス 165A「1．対象機種」の表（生産終了品の表では代替品の欄が空欄の行）
  ss165a: [
  'SD-N600→SD-N600AB', 'SD-N800→SD-N800AB', 'S-2xN600→S-2xN600AB', 'S-2xN800→S-2xN800AB', 'SD-2xN600→SD-2xN600AB',
  'SD-2xN800→SD-2xN800AB', 'SL-N600→SL-N600AB', 'SL-N800→SL-N800AB', 'SLD-N600→SLD-N600AB', 'SLD-N800→SLD-N800AB',
  ],
  // 旧機種情報の表（製品カテゴリ「可逆式」「直流操作形」。2026-12-18 に読んだ）
  oldModels: [
  'MSO-2xK18→MSO-2xT20', 'MSO-2xK19→MSO-2xT20', 'MSO-2xA20→MSO-2xT20', 'MSO-2xK20→MSO-2xT20', 'MSO-2xA21→MSO-2xT21',
  'MSO-2xK21→MSO-2xT21', 'MSO-2xA25→MSO-2xT25', 'MSO-2xK25→MSO-2xT25', 'MSO-2xA35→MSO-2xT35', 'MSO-2xK35→MSO-2xT35',
  'MSO-2xA50→MSO-2xT50', 'MSO-2xK50→MSO-2xT50', 'MSO-2xA60→MSO-2xT65', 'MSO-2xA65→MSO-2xT65', 'MSO-2xK65→MSO-2xT65',
  'MSO-2xA80→MSO-2xT80', 'MSO-2xK80→MSO-2xT80', 'MSO-2xK95→MSO-2xT100', 'MSO-2xA100→MSO-2xN125',
  'MSO-2xK100→MSO-2xN125', 'MSO-2xA120→MSO-2xN125', 'MSO-2xA125→MSO-2xN125', 'MSO-2xK125→MSO-2xN125',
  'MSO-2xA150→MSO-2xN150', 'MSO-2xK150→MSO-2xN150', 'MSO-2xK180→MSO-2xN180', 'MSO-2xA220→MSO-2xN220',
  'MSO-2xK220→MSO-2xN220', 'MSO-2xA300→MSO-2xN300', 'MSO-2xK300→MSO-2xN300', 'MSO-2xA400→MSO-2xN400',
  'MSO-2xK400→MSO-2xN400', 'MSO-2xA401→MSO-2xN400', 'S-2xK18→S-2xT20', 'S-2xK19→S-2xT20', 'S-2xA20→S-2xT20',
  'S-2xK20→S-2xT20', 'S-2xA21→S-2xT21', 'S-2xK21→S-2xT21', 'S-2xA25→S-2xT25', 'S-2xK25→S-2xT25', 'S-2xK28→S-2xT32',
  'S-2xA35→S-2xT35', 'S-2xK35→S-2xT35', 'S-2xK38→S-2xT35', 'S-2xK48→S-2xT50', 'S-2xA50→S-2xT50', 'S-2xK50→S-2xT50',
  'S-2xA60→S-2xT65', 'S-2xA65→S-2xT65', 'S-2xK65→S-2xT65', 'S-2xA80→S-2xT80', 'S-2xK80→S-2xT80', 'S-2xK95→S-2xT100',
  'S-2xA100→S-2xN125', 'S-2xK100→S-2xN125', 'S-2xA120→S-2xN125', 'S-2xA125→S-2xN125', 'S-2xK125→S-2xN125',
  'S-2xA150→S-2xN150', 'S-2xK150→S-2xN150', 'S-2xK180→S-2xN180', 'S-2xA220→S-2xN220', 'S-2xK220→S-2xN220',
  'S-2xA300→S-2xN300', 'S-2xK300→S-2xN300', 'S-2xA400→S-2xN400', 'S-2xK400→S-2xN400', 'S-2xA401→S-2xN400',
  'S-2xA600→S-2xN600AB', 'S-2xK600→S-2xN600AB', 'S-2xA800→S-2xN800AB', 'S-2xK800→S-2xN800AB', 'SD-A11→SD-T12',
  'SD-K11→SD-T12', 'SD-A12→SD-T12', 'SD-K12→SD-T12', 'SD-A21→SD-T21', 'SD-K21→SD-T21', 'SD-A35→SD-T35', 'SD-K35→SD-T35',
  'SD-A50→SD-T50', 'SD-K50→SD-T50', 'SD-A60→SD-T65', 'SD-A65→SD-T65', 'SD-K65→SD-T65', 'SD-A80→SD-T80', 'SD-K80→SD-T80',
  'SD-K95→SD-T100', 'SD-A100→SD-N125', 'SD-K100→SD-N125', 'SD-K125→SD-N125', 'SD-A150→SD-N150', 'SD-K150→SD-N150',
  'SD-A220→SD-N220', 'SD-K220→SD-N220', 'SD-A300→SD-N300', 'SD-K300→SD-N300', 'SD-A400→SD-N400', 'SD-K400→SD-N400',
  'SD-A401→SD-N400', 'SD-A600→SD-N600AB', 'SD-K600→SD-N600AB', 'SD-K800→SD-N800AB', 'SD-2xA21→SD-2xT21',
  'SD-2xK21→SD-2xT21', 'SD-2xA35→SD-2xT35', 'SD-2xK35→SD-2xT35', 'SD-2xA50→SD-2xT50', 'SD-2xK50→SD-2xT50',
  'SD-2xA60→SD-2xT65', 'SD-2xA65→SD-2xT65', 'SD-2xK65→SD-2xT65', 'SD-2xA80→SD-2xT80', 'SD-2xK80→SD-2xT80',
  'SD-2xK95→SD-2xT100', 'SD-2xA100→SD-2xN125', 'SD-2xK100→SD-2xN125', 'SD-2xK125→SD-2xN125', 'SD-2xA150→SD-2xN150',
  'SD-2xK150→SD-2xN150', 'SD-2xA220→SD-2xN220', 'SD-2xK220→SD-2xN220', 'SD-2xA300→SD-2xN300', 'SD-2xK300→SD-2xN300',
  'SD-2xA400→SD-2xN400', 'SD-2xK400→SD-2xN400', 'SD-2xA401→SD-2xN400', 'SD-2xA600→SD-2xN600AB', 'SD-2xK600→SD-2xN600AB',
  'SD-2xK800→SD-2xN800AB',
  ],
};
const variantPairs = Object.values(MIT_VARIANT_PAIRS).flat().map((p) => p.split('→'));
const variantOld = new Map(variantPairs);
const variantNew = new Set(variantPairs.map(([, to]) => to));
/** 形名で見る、可逆式（-2x）・直流操作形（SD-・MSOD-・SHD-）・機械ラッチ式（SL-・SLD- など）。 */
const isVariantModel = (d) => d.maker === '三菱電機' && /^(?:(?:S|MSO)-2x|(?:SD|SL|SLD|MSOD|MSOL|MSOLD|SHD|SHL|SHLD)-)/.test(d.model);
const variantPool = [...devicesOf('contactor'), ...devicesOf('starter')];
const magnetByModel = new Map(variantPool.filter((d) => d.maker === '三菱電機').map((d) => [d.model, d]));
const variants = variantPool.filter(isVariantModel);

/** 向きは2つ見る：宣言 → data（後継が表の代替）と、data → 宣言（宣言に無い型式・後継を足すと落ちる）。 */
const variantBad = variantPairs.flatMap(([from, to]) => {
  const d = magnetByModel.get(from);
  if (!d) return [`${from} が登録されていない`];
  const cands = computeCompatibles(d, getCategory(d.category));
  const ok = d.discontinued === true && store.byId.get(d.successorId)?.model === to
    && cands.length === 1 && cands[0].model === to && cands[0].isSuccessor === true;
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
});
const variantUndeclared = variants.filter((d) => !variantOld.has(d.model) && !variantNew.has(d.model)).map((d) => d.model);
check(`三菱の可逆式・直流操作形・機械ラッチ式の旧形 ${variantPairs.length} 件は生産終了で、後継はメーカーの表の代替。候補は後継ちょうど1件。表に無い型式は登録されていない（D120 順番表7・9）`,
  variantPairs.length > 0 && variantOld.size === variantPairs.length && variantBad.length === 0 && variantUndeclared.length === 0,
  [...variantBad, ...variantUndeclared.map((m) => `${m} は宣言に無い`)].join(' / '));

const variantNewBad = [...variantNew].filter((m) => {
  const d = magnetByModel.get(m);
  return !d || 'discontinued' in d || 'successorId' in d || computeCompatibles(d, getCategory(d.category)).length !== 0;
});
check(`三菱の可逆式・直流操作形・機械ラッチ式の代替 ${variantNew.size} 件は生産終了の印・後継を持たず、候補0件（特長ページで発売中）`,
  variantNew.size > 0 && variantNewBad.length === 0, variantNewBad.join(' / '));

/**
 * 接触器・電磁開閉器の gate が比べるのは定格使用電流と適用モータ容量だけで、可逆式か・操作電源が直流か・
 * 機械ラッチ式かを見ない。この型式に定格を持たせると、非可逆・交流操作の S-T21 の候補に S-2xT21・SD-T21 が
 * 並び、操作電源や配線の違う機器を勧める。区別する条件を作るまで、定格は note にだけ書く。
 * ほかの全型式の候補に出ないことまで見るのは、別の条件が足されて混ざったときにも落とすため。
 */
const variantSpecBad = variants.filter((d) => 'ratedCurrentA' in (d.specs ?? {}) || 'ratedPowerKW' in (d.specs ?? {})).map((d) => d.model);
const variantLeaks = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => isVariantModel(c) && variantOld.get(m.model) !== c.model).map((c) => `${m.model} に ${c.model}`));
check(`三菱の可逆式・直流操作形・機械ラッチ式 ${variants.length} 件は定格を仕様欄に持たず、後継として以外はどの型式の候補にも出ない（非可逆・交流操作と混ぜない）`,
  variants.length === variantOld.size + variantNew.size && variantSpecBad.length === 0 && variantLeaks.length === 0,
  `${variants.length} 件 / 定格を持つ: ${variantSpecBad.join(' ')} / 候補に出た: ${variantLeaks.slice(0, 10).join(' / ')}`);

/** 違いは使用時の注意として note に書く（追記4）。1件でも抜けると、後継のカードだけを見て手配できてしまう。 */
const variantNoteBad = variants.filter((d) => {
  const head = d.model.split('-')[0];
  const latch = /^(?:SL|MSOL|SHL)D?$/.test(head);
  return (d.model.includes('-2x') && !/可逆式。.*インタロックと、主回路・操作回路の配線を確かめて/.test(d.note ?? ''))
    || (latch && !/投入コイルと引外しコイルの両方の電圧と、引外しの配線を確かめて/.test(d.note ?? ''))
    || (!latch && /D$/.test(head) && !/操作電源が直流であることと、その電圧を確かめて/.test(d.note ?? ''));
}).map((d) => d.model);
check('三菱の可逆式の note はインタロックと配線、直流操作形は操作電源が直流であること、機械ラッチ式は引外しコイルの確認を言う（D120 追記4）',
  variants.length > 0 && variantNoteBad.length === 0, variantNoteBad.join(' '));

/* ---- 15. 2素子・過負荷保護のサーマルを 1E とする（D120 追記9） ---- */

/**
 * 保護方式が空だと、②の「保護方式」が「―」になり、欠相保護を失うかどうかが読めない。
 * この検査だけ data を直接読むのは、上の検査が保管庫にサーマルを載せずに件数を数えているため（載せると数が変わる）。
 */
const TWO_ELEMENT = [['TR-0N', 'TR18X2'], ['TR-0NH', 'TR18X2H'], ['TR-N2', 'TR38X2'], ['TH-N60TA', 'TH-T100']];
const thermals = JSON.parse(readFileSync(join(ROOT, 'data', 'thermal.json'), 'utf8'));
const twoElementBad = TWO_ELEMENT.filter(([from, to]) => {
  const d = thermals.find((r) => r.model === from);
  const succ = thermals.find((r) => r.id === d?.successorId);
  return !(d?.discontinued === true && succ?.model === to && d.specs?.protect === '1E' && succ.specs?.protect === '1E');
}).map((p) => p.join('→'));
check(`2素子のサーマル（${TWO_ELEMENT.map((p) => p.join(' → ')).join('・')}）は、旧形も後継の代替も保護方式 1E を持つ（D120 追記9）`,
  twoElementBad.length === 0, twoElementBad.join(' '));

console.log('');
if (failures.length) {
  console.error(`互換判定テスト失敗: ${failures.length} / ${n} 項目が NG`);
  process.exit(1);
}
console.log(`互換判定テスト成功: ${n} / ${n} 項目すべて PASS`);
console.log(`  候補が算出できた型式 ${withCandidates.length} / ${all.length} 件`);
