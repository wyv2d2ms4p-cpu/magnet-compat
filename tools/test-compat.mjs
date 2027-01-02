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
import { computeCompatibles, withinWindow, rangeOverlap, isSeriesScope } from '../src/core/compat.mjs';
import { num, normLoose, successorChain } from '../src/core/util.mjs';
import { inverterMatchCount, servoSupplyPhases } from '../src/categories/drive.mjs';
import '../src/categories/sensors.mjs';
import { comparedQuantity } from '../src/categories/contactor.mjs';
import { OVERLAP_THRESHOLD } from '../src/categories/thermal.mjs';
import { FUJI_ADDED, FUJI_G2P, FUJI_P, FUJI_RATINGS } from './fuji-inverter-tables.mjs';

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
 * 2026-12-21 に三菱 FR-E800-NC 10件（セールスとサービス No.856 の後継機種。D120 順番表37）を足した。容量も定格も持たない（3h で見る）。
 * 「現行品は全件が定格を持つ」の要求は、定格を資料か銘板から取った FR-E800・FR-D800・FR-A800・G2・VF5100H・VS-616G5 に掛ける。
 * VF5100H は生産終了の印を付けていない（公式の一覧の「VF5100シリーズ」に H を含むと書かれていない。D114）ので現行品に数える。
 * 銘板だけの型式を外すのは名指しで行い、外した型式が定格を持たないことも見る
 * （「持たないこと」を要求しないと、銘板に無い値を後から書き足しても気づけない）。
 */
const e800 = all.filter((d) => d.series === 'FREQROL-E800');
const d800 = all.filter((d) => d.series === 'FREQROL-D800');
const a800 = all.filter((d) => d.series === 'FREQROL-A800');
const f800 = all.filter((d) => d.series === 'FREQROL-F800');
const e800nc = all.filter((d) => d.series === 'FREQROL-E800-NC');
const g2 = all.filter((d) => d.series === 'FRENIC-MEGA G2');
const vf5100h = all.filter((d) => d.series === 'VF5100H');
const vs616g5 = all.filter((d) => d.series === 'VS-616G5');
const NAMEPLATE_ONLY = ['CIMR-G7A45P5', 'CIMR-G7A4015'];
/**
 * 富士電機の表から登録した型式（D120 追記29）。件数は表の書き写し（`fuji-inverter-tables.mjs`）から取り、data からは数えない。
 * 定格・後継・候補は `test-fuji-inverters.mjs` が見る。ここでは、全体の件数と「旧機種は電流を持たない・候補は後継1件・
 * 発売中の候補に混ざらない」などの全機種に掛かる検査の対象に含める。
 */
const g2p = all.filter((d) => d.series === 'FRENIC-MEGA G2P');
const fujiOld = legacy.filter((d) => d.maker === '富士電機');
const nameplateOnly = current.filter((d) => NAMEPLATE_ONLY.includes(d.model));
const rated = current.filter((d) => !NAMEPLATE_ONLY.includes(d.model) && !f800.includes(d) && !g2p.includes(d) && !e800nc.includes(d));

check(`現行品の内訳が FR-E800 40件・FR-D800 30件・FR-A800 41件・FR-F800 41件・FR-E800-NC 10件・写真の FRENIC-MEGA G2 2件・富士電機の表の代替 ${FUJI_ADDED.current}件・VF5100H 2件・VS-616G5 1件・銘板の容量だけの2件で、FR-F800・FR-E800-NC・FRENIC-MEGA G2P と銘板の容量だけの型式を除く全件が定格出力電流と定格容量を持つ`,
  all.length === 797 + FUJI_ADDED.old + FUJI_ADDED.current && current.length === 169 + FUJI_ADDED.current && f800.length === 41 && e800nc.length === 10 && e800.length === 40 && d800.length === 30 && a800.length === 41 && ['FRN0.75G2S-4J', 'FRN7.5G2S-4J'].every((m) => byModel.has(m)) && vf5100h.length === 2 && vs616g5.length === 1
  && nameplateOnly.length === 2
  && rated.length === 116 + FUJI_ADDED.current - FUJI_G2P.length && g2p.length === FUJI_G2P.length && rated.every((d) => hasSpec(d, 'ratedCurrentA') && hasSpec(d, 'ratedCapacityKVA')),
  `全 ${all.length} / 現行 ${current.length} / E800 ${e800.length} / D800 ${d800.length} / A800 ${a800.length} / F800 ${f800.length} / E800-NC ${e800nc.length} / G2 ${g2.length} / VF5100H ${vf5100h.length} / VS-616G5 ${vs616g5.length} / 銘板の容量だけ ${nameplateOnly.length} / 欠け `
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
 * 容量を形名の容量記号から取ると依頼者が決めた（D120 追記5）。FR-A500・FR-E500・FR-S500 の101件、FR-F700・FR-F700P の82件も同じ扱い（同 追記11）。FR-A200E の30件・FR-Z200 の21件も同じ（同 追記30）。FR-A100 の28件・FR-A100E の28件も同じ（同 追記38・48）。
 * どれも定格出力電流・定格容量は資料に無い。決定に入っていない FR-A024/A044・FR-Z024・FR-U100 は容量を持たないままで、
 * 容量入りの compatKey が付くと、持たないはずの容量が別の口から入るので、キーごと無いことも見る。
 * FR-F500(L) も決定に入っていないが、置換え資料 BCN-C21002-173D p.38 の表に「容量」の欄があるので、その値を持つ。
 * FR-F500J も同じで、置換え資料 BCN-C21002-107C p.16 の定格電流値の表の「容量」欄の値だけを持つ。FR-E700-NF・-NC はカタログ L(名)06050-T p.10 の「適用モータ容量」欄の値だけを持つ。
 * 同じ表の定格電流は note にだけ書く（代替の FR-F800 が定格出力電流を持たず、片側だけ持つと比べる量が食い違う）。
 * FR-V200E も同じで、置換え資料 BCN-C21002-117B p.3 の「定格電流値比較表」の「容量」欄の値だけを持つ（代替の FR-A700 が1ランク上の容量で、FR-V500 と同じ形）。
 * FR-V500(L) も同じで、置換え資料 BCN-C21002-165H p.4 の「定格電流値比較表」の「容量」欄の値だけを持つ。こちらは代替の FR-A800 が定格出力電流を持つので、
 * 持たせると窓の判定に入り、後継でない型式が旧機種の候補に混ざり、現行品の候補に生産終了品が割り込む。
 */
const e700 = legacy.filter((d) => d.series === 'FREQROL-E700');
const noKwSource = legacy.filter((d) => ['FREQROL-A024', 'FREQROL-Z024', 'FREQROL-U100'].includes(d.series));
const f500 = legacy.filter((d) => ['FREQROL-F500', 'FREQROL-F500L'].includes(d.series));
const v500 = legacy.filter((d) => ['FREQROL-V500', 'FREQROL-V500L'].includes(d.series));
const v200e = legacy.filter((d) => d.series === 'FREQROL-V200E');
const f500j = legacy.filter((d) => d.series === 'FREQROL-F500J');
const e700net = legacy.filter((d) => ['FREQROL-E700-NF', 'FREQROL-E700-NC'].includes(d.series));
const inv500 = legacy.filter((d) => ['FREQROL-A500', 'FREQROL-A500L', 'FREQROL-E500', 'FREQROL-S500', 'FREQROL-S500E'].includes(d.series));
const kwFromName = [...legacy.filter((d) => ['FREQROL-D700', 'FREQROL-A700', 'FREQROL-F700PJ', 'FREQROL-F700', 'FREQROL-F700P', 'FREQROL-A200E', 'FREQROL-Z200', 'FREQROL-A100', 'FREQROL-A100E'].includes(d.series)), ...inv500];
check(`旧機種 ${628 + FUJI_ADDED.old}件（三菱電機 628・富士電機 ${FUJI_ADDED.old}）は定格出力電流・定格容量をキーごと持たない。適用モータ容量は富士電機の全件と FR-E700 30件・FR-D700 30件・FR-A700 41件・FR-F700PJ 36件・FR-A500(L) 39件・FR-E500 20件・FR-S500(E) 42件・FR-F700 41件・FR-F700P 41件・FR-F500(L) 39件・FR-F500J 18件・FR-E700-NF 18件・FR-E700-NC 10件・FR-V200E 24件・FR-V500(L) 34件・FR-A200E 30件・FR-Z200 21件・FR-A100 28件・FR-A100E 28件が持ち、FR-A024/A044 12件・FR-Z024 7件・FR-U100 39件は compatKey とも持たない（D107・D120 追記5・11・29・30・38・48）`,
  legacy.length === 628 + FUJI_ADDED.old && fujiOld.length === FUJI_ADDED.old && e700.length === 30 && noKwSource.length === 58 && f500.length === 39 && f500j.length === 18 && e700net.length === 28 && v200e.length === 24 && v500.length === 34 && inv500.length === 101 && kwFromName.length === 397
  && legacy.every((d) => !('ratedCurrentA' in (d.specs ?? {})) && !('ratedCapacityKVA' in (d.specs ?? {})))
  && [...e700, ...kwFromName, ...f500, ...f500j, ...e700net, ...v200e, ...v500, ...fujiOld].every((d) => hasSpec(d, 'ratedPowerKW')) && noKwSource.every((d) => !('ratedPowerKW' in d.specs) && !('compatKey' in d)),
  `旧機種 ${legacy.length} / E700 ${e700.length} / A024・Z024・U100 ${noKwSource.length} / F500 ${f500.length} / F500J ${f500j.length} / E700-NF・-NC ${e700net.length} / V200E ${v200e.length} / V500 ${v500.length} / 500系 ${inv500.length} / 形名から ${kwFromName.length} / 違反 `
  + legacy.filter((d) => 'ratedCurrentA' in (d.specs ?? {}) || 'ratedCapacityKVA' in (d.specs ?? {})
    || noKwSource.includes(d) === hasSpec(d, 'ratedPowerKW') || (noKwSource.includes(d) && 'compatKey' in d))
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
/** 件数は名前に直書きせず data から数える（直書きは登録を足すたびに古くなり、名前が実際に見た件数と食い違う）。0件で通らないよう legacy が空なら落とす */
const legacyByMaker = [...new Set(legacy.map((d) => d.maker))].map((mk) => `${mk} ${legacy.filter((d) => d.maker === mk).length}`).join('・');
check(`旧機種 ${legacy.length}件（${legacyByMaker}）の候補は登録した後継品ちょうど1件`,
  legacy.length > 0 && legacyWrong.length === 0,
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
  // 富士電機のファン・ポンプ用の旧形と、HND 仕様しか無い G2P（D120 追記29）。形名は表の書き写しから名指しする
  const FUJI_LIGHT = [...FUJI_P, ...FUJI_G2P].map((r) => r[0]);
  const f8Bad = [
    ...light.filter((d) => (d.series !== 'FREQROL-F800' && !FUJI_LIGHT.includes(d.model)) || d.specs.loadClass !== '軽負荷').map((d) => `${d.model}: 負荷区分 ${d.specs.loadClass}`),
    ...f800.filter((d) => !light.includes(d) || 'ratedCurrentA' in d.specs || 'ratedCapacityKVA' in d.specs
      || d.specs.ratedPowerKW !== Number(/-([\d.]+)K$/.exec(d.model)[1])).map((d) => `${d.model}: ${JSON.stringify(d.specs)}`),
  ];
  check(`FR-F800 41 件と富士電機のファン・ポンプ用 ${FUJI_LIGHT.length} 件だけが負荷区分「軽負荷」を持ち、FR-F800 の適用モータ容量は形名どおりで、定格出力電流・定格容量をキーごと持たない（D120 追記12・29）`,
    f800.length === 41 && light.length === 41 + FUJI_LIGHT.length && f8Bad.length === 0, f8Bad.slice(0, 5).join(' / '));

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
  check('FR-F840-15K と、同じ 400V・15kW の FR-E840-15K-1・FR-A840-15K・CIMR-G7A4015 は互いの候補に出ず、FR-F840-15K の候補は同じ軽負荷の FR-F800 と富士電機 G2P だけで、FR-F800 が1件以上ある',
    ['FR-E840-15K-1', 'FR-A840-15K', 'CIMR-G7A4015'].every((m) => get(m).specs.ratedPowerKW === 15 && !candidates(m).some((c) => /^FR-F8/.test(c)))
    && candidates('FR-F840-15K').some((c) => /^FR-F840-/.test(c)) && candidates('FR-F840-15K').every((c) => /^(FR-F840-|FRN[\d.]+G2P-4J$)/.test(c)),
    `F840-15K → ${candidates('FR-F840-15K').join(' ')} / G7A4015 → ${candidates('CIMR-G7A4015').join(' ')}`);
}

/* ---- 3f. 三菱 FR-F500(L) → FR-F800、FR-A024/A044・FR-Z024 → FR-E800、FR-U100 → FR-D700（D120） ---- */

/**
 * 置換え資料 p.2「１．寸法」（F500 は「２．寸法」）の表を1行ずつ書き写したもの（3つ目は同じ行の取付互換アタッチメント）。
 * 表の (P)・(-P)・(N) の付く形名は、付いた形が1件ずつ載っていないので登録していない。データ→表の向きの照合が、後から足されるのを止める。
 * FR-U100 の代替 FR-D700 は、それ自体も生産終了（後継は FR-D800）。FR-U100 から FR-D800 への形名の対応表が無いので、載っている対応をそのまま持つ。
 */
const OLD_TO_NEW = {
  'BCN-C21002-173D': { series: ['FREQROL-F500', 'FREQROL-F500L'], count: 39, rows: [
    ['FR-F520-0.75K', 'FR-F820-0.75K'], ['FR-F520-1.5K', 'FR-F820-1.5K', 'FR-AAT21'], ['FR-F520-2.2K', 'FR-F820-2.2K'],
    ['FR-F520-3.7K', 'FR-F820-3.7K'], ['FR-F520-5.5K', 'FR-F820-5.5K', 'FR-AAT22'], ['FR-F520-7.5K', 'FR-F820-7.5K'],
    ['FR-F520-11K', 'FR-F820-11K', 'FR-A5AT03'], ['FR-F520-15K', 'FR-F820-15K', 'FR-AAT24'], ['FR-F520-18.5K', 'FR-F820-18.5K'],
    ['FR-F520-22K', 'FR-F820-22K'], ['FR-F520-30K', 'FR-F820-30K', 'FR-A5AT04'], ['FR-F520-37K', 'FR-F820-37K'],
    ['FR-F520-45K', 'FR-F820-45K'], ['FR-F520-55K', 'FR-F820-55K', 'FR-A5AT05'], ['FR-F520L-75K', 'FR-F820-75K', 'FR-F8AT01'],
    ['FR-F520L-90K', 'FR-F820-90K'], ['FR-F520L-110K', 'FR-F820-110K'], ['FR-F540-0.75K', 'FR-F840-0.75K'],
    ['FR-F540-1.5K', 'FR-F840-1.5K'], ['FR-F540-2.2K', 'FR-F840-2.2K'], ['FR-F540-3.7K', 'FR-F840-3.7K'],
    ['FR-F540-5.5K', 'FR-F840-5.5K', 'FR-AAT22'], ['FR-F540-7.5K', 'FR-F840-7.5K'], ['FR-F540-11K', 'FR-F840-11K'],
    ['FR-F540-15K', 'FR-F840-15K', 'FR-AAT24'], ['FR-F540-18.5K', 'FR-F840-18.5K', 'FR-AAT24'], ['FR-F540-22K', 'FR-F840-22K'],
    ['FR-F540-30K', 'FR-F840-30K', 'FR-AAT27'], ['FR-F540-37K', 'FR-F840-37K'], ['FR-F540-45K', 'FR-F840-45K'],
    ['FR-F540-55K', 'FR-F840-55K'], ['FR-F540L-75K', 'FR-F840-75K'], ['FR-F540L-90K', 'FR-F840-90K'],
    ['FR-F540L-110K', 'FR-F840-110K'], ['FR-F540L-132K', 'FR-F840-132K'], ['FR-F540L-160K', 'FR-F840-160K'],
    ['FR-F540L-185K', 'FR-F840-185K'], ['FR-F540L-220K', 'FR-F840-220K'], ['FR-F540L-280K', 'FR-F840-280K'],
  ] },
  'BCN-C21002-225': { series: ['FREQROL-A024'], count: 12, rows: [
    ['FR-A044-0.4K', 'FR-E840-0.4K-1', 'FR-E7AT02'], ['FR-A024-0.1K', 'FR-E820-0.1K-1', 'FR-E7AT01'], ['FR-A024-0.2K', 'FR-E820-0.2K-1', 'FR-E7AT01'],
    ['FR-A024-0.4K', 'FR-E820-0.4K-1', 'FR-E7AT01'], ['FR-A024-0.75K', 'FR-E820-0.75K-1', 'FR-E7AT01'], ['FR-A024-1.5K', 'FR-E820-1.5K-1', 'FR-E7AT02'],
    ['FR-A024-2.2K', 'FR-E820-2.2K-1', 'FR-E7AT03'], ['FR-A024-3.7K', 'FR-E820-3.7K-1', 'FR-E7AT03'], ['FR-A044-0.75K', 'FR-E840-0.75K-1', 'FR-E7AT02'],
    ['FR-A044-1.5K', 'FR-E840-1.5K-1', 'FR-E7AT03'], ['FR-A044-2.2K', 'FR-E840-2.2K-1', 'FR-E7AT03'], ['FR-A044-3.7K', 'FR-E840-3.7K-1', 'FR-E7AT03'],
  ] },
  'BCN-C21002-226': { series: ['FREQROL-Z024'], count: 7, rows: [
    ['FR-Z024-0.1K', 'FR-E820-0.1K-1', 'FR-E7AT01'], ['FR-Z024-0.2K', 'FR-E820-0.2K-1', 'FR-E7AT01'], ['FR-Z024-0.4K', 'FR-E820-0.4K-1', 'FR-E7AT01'],
    ['FR-Z024-0.75K', 'FR-E820-0.75K-1'], ['FR-Z024-1.5K', 'FR-E820-1.5K-1', 'FR-E7AT02'], ['FR-Z024-2.2K', 'FR-E820-2.2K-1', 'FR-E7AT03'],
    ['FR-Z024-3.7K', 'FR-E820-3.7K-1', 'FR-E7AT03'],
  ] },
  'BCN-C21002-209': { series: ['FREQROL-U100'], count: 39, rows: [
    ['FR-U120-0.1K', 'FR-D720-0.1K'], ['FR-U120-0.2K', 'FR-D720-0.2K'], ['FR-U120-0.4K', 'FR-D720-0.4K'],
    ['FR-U120-0.75K', 'FR-D720-0.75K'], ['FR-U120-1.5K', 'FR-D720-1.5K'], ['FR-U120-0.1K-C', 'FR-D720-0.1K'],
    ['FR-U120-0.2K-C', 'FR-D720-0.2K'], ['FR-U120-0.4K-C', 'FR-D720-0.4K'], ['FR-U120-0.75K-C', 'FR-D720-0.75K'],
    ['FR-U120-1.5K-C', 'FR-D720-1.5K'], ['FR-U120S-0.1K', 'FR-D720S-0.1K'], ['FR-U120S-0.2K', 'FR-D720S-0.2K'],
    ['FR-U120S-0.4K', 'FR-D720S-0.4K'], ['FR-U120S-0.75K', 'FR-D720S-0.75K'], ['FR-U110W-0.1K', 'FR-D710W-0.1K'],
    ['FR-U110W-0.2K', 'FR-D710W-0.2K'], ['FR-U110W-0.4K', 'FR-D710W-0.4K'], ['FR-U120-0.1K-F', 'FR-D720-0.1K'],
    ['FR-U120-0.2K-F', 'FR-D720-0.2K'], ['FR-U120-0.4K-F', 'FR-D720-0.4K'], ['FR-U120-0.75K-F', 'FR-D720-0.75K'],
    ['FR-U120-1.5K-F', 'FR-D720-1.5K'], ['FR-U120-0.1K-FC', 'FR-D720-0.1K'], ['FR-U120-0.2K-FC', 'FR-D720-0.2K'],
    ['FR-U120-0.4K-FC', 'FR-D720-0.4K'], ['FR-U120-0.75K-FC', 'FR-D720-0.75K'], ['FR-U120-1.5K-FC', 'FR-D720-1.5K'],
    ['FR-U120S-0.1K-F', 'FR-D720S-0.1K'], ['FR-U120S-0.2K-F', 'FR-D720S-0.2K'], ['FR-U120S-0.4K-F', 'FR-D720S-0.4K'],
    ['FR-U120S-0.75K-F', 'FR-D720S-0.75K'], ['FR-U110W-0.1K-F', 'FR-D710W-0.1K'], ['FR-U110W-0.2K-F', 'FR-D710W-0.2K'],
    ['FR-U110W-0.4K-F', 'FR-D710W-0.4K'], ['FR-U120-N0.1K-F', 'FR-D720-0.1K'], ['FR-U120-N0.2K-F', 'FR-D720-0.2K'],
    ['FR-U120-N0.4K-F', 'FR-D720-0.4K'], ['FR-U120-N0.75K-F', 'FR-D720-0.75K'], ['FR-U120-N1.5K-F', 'FR-D720-1.5K'],
  ] },
};
for (const [doc, { series, count, rows }] of Object.entries(OLD_TO_NEW)) {
  const models = rows.map((r) => r[0]);
  const have = all.filter((d) => series.includes(d.series)).map((d) => d.model);
  const bad = [...replacedBad(rows), ...have.filter((m) => !models.includes(m)),
    ...rows.filter(([from, , at]) => byModel.get(from)?.replacementNote?.partModel !== at).map(([from, , at]) => `${from}: アタッチメント ${byModel.get(from)?.replacementNote?.partModel} 期待 ${at}`)];
  check(`三菱 ${series.join('・')} の置換え表（${doc}）${count} 機種とデータが両向きで一致し、取付互換アタッチメントも表どおりで、旧形の候補は表の代替ちょうど1件`,
    new Set(models).size === count && rows.length === count && bad.length === 0, bad.slice(0, 5).join(' / '));
}

/* ---- 3g. 三菱 FR-V500・FR-A200E・FR-Z200 → FR-A800（D120） ---- */

/**
 * 置換え資料 p.2「２．寸法」の表を1行ずつ書き写したもの（3つ目は同じ行の取付互換アタッチメント、4つ目は置換えの形名が2つ並ぶ行のもう一方）。
 * 綴りは表のまま。FR-V500 の 75K 以上は、表が「FR-V520-75K」、「セールスとサービス No.471」の「３．対象機種」が「FR-V520L-75K」で、
 * 登録は No.471 の綴り（D120 追記31）なので、`listed` に No.471 の綴りを別に書き写し、L の無い形名が入ってこないことも見る。
 * FR-Z200 の置換えが2形名の6行は、旧形と同じ容量の側を後継にする（追記1・30）。小さい側を選ぶと能力の足りない機種を案内する。
 * 表にあっても登録していない行は、`held` に理由と一緒に書く。書き写しから外すと、登録漏れなのか、わざと登録していないのかが分からなくなる。
 * FR-Z240-7.5K・15K・55K は、小数点違いの相手が表に無いため保留していたが、D120 追記34（小数点の位置が入力と違う型式は確定させずに一覧で選ばせる）で登録した。
 */
const TO_A800 = {
  'FREQROL-V500': { doc: 'BCN-C21002-165H', count: 34, listed: {
    'FR-V520-75K': 'FR-V520L-75K', 'FR-V540-75K': 'FR-V540L-75K', 'FR-V540-90K': 'FR-V540L-90K', 'FR-V540-110K': 'FR-V540L-110K',
    'FR-V540-132K': 'FR-V540L-132K', 'FR-V540-160K': 'FR-V540L-160K', 'FR-V540-200K': 'FR-V540L-200K', 'FR-V540-250K': 'FR-V540L-250K',
  }, rows: [
    ['FR-V520-1.5K', 'FR-A820-2.2K'], ['FR-V520-2.2K', 'FR-A820-3.7K'], ['FR-V520-3.7K', 'FR-A820-5.5K'],
    ['FR-V520-5.5K', 'FR-A820-7.5K'], ['FR-V520-7.5K', 'FR-A820-11K'], ['FR-V520-11K', 'FR-A820-15K'],
    ['FR-V520-15K', 'FR-A820-18.5K'], ['FR-V520-18.5K', 'FR-A820-22K', 'FR-A5AT04'], ['FR-V520-22K', 'FR-A820-30K'],
    ['FR-V520-30K', 'FR-A820-37K'], ['FR-V520-37K', 'FR-A820-45K'], ['FR-V520-45K', 'FR-A820-55K'],
    ['FR-V520-55K', 'FR-A820-75K'], ['FR-V520-75K', 'FR-A820-90K'], ['FR-V540-1.5K', 'FR-A840-2.2K'],
    ['FR-V540-2.2K', 'FR-A840-3.7K'], ['FR-V540-3.7K', 'FR-A840-5.5K'], ['FR-V540-5.5K', 'FR-A840-7.5K'],
    ['FR-V540-7.5K', 'FR-A840-11K', 'FR-AAT24'], ['FR-V540-11K', 'FR-A840-15K', 'FR-AAT24'], ['FR-V540-15K', 'FR-A840-18.5K'],
    ['FR-V540-18.5K', 'FR-A840-22K'], ['FR-V540-22K', 'FR-A840-30K'], ['FR-V540-30K', 'FR-A840-37K'],
    ['FR-V540-37K', 'FR-A840-45K'], ['FR-V540-45K', 'FR-A840-55K', 'FR-A5AT05'], ['FR-V540-55K', 'FR-A840-75K'],
    ['FR-V540-75K', 'FR-A840-90K'], ['FR-V540-90K', 'FR-A840-110K'], ['FR-V540-110K', 'FR-A840-132K'],
    ['FR-V540-132K', 'FR-A840-160K'], ['FR-V540-160K', 'FR-A840-185K'], ['FR-V540-200K', 'FR-A840-220K'],
    ['FR-V540-250K', 'FR-A840-280K'],
  ] },
  'FREQROL-A200E': { doc: 'BCN-C21002-164C', count: 30, rows: [
    ['FR-A220E-0.4K', 'FR-A820-0.4K', 'FR-A5AT01'], ['FR-A220E-0.75K', 'FR-A820-0.75K', 'FR-A5AT01'], ['FR-A220E-1.5K', 'FR-A820-1.5K', 'FR-A5AT02'],
    ['FR-A220E-2.2K', 'FR-A820-2.2K', 'FR-A5AT02'], ['FR-A220E-3.7K', 'FR-A820-3.7K', 'FR-A5AT02'], ['FR-A220E-5.5K', 'FR-A820-5.5K', 'FR-A5AT03'],
    ['FR-A220E-7.5K', 'FR-A820-7.5K', 'FR-A5AT03'], ['FR-A220E-11K', 'FR-A820-11K'], ['FR-A220E-15K', 'FR-A820-15K'],
    ['FR-A220E-18.5K', 'FR-A820-18.5K', 'FR-A5AT04'], ['FR-A220E-22K', 'FR-A820-22K', 'FR-A5AT04'], ['FR-A220E-30K', 'FR-A820-30K'],
    ['FR-A220E-37K', 'FR-A820-37K'], ['FR-A220E-45K', 'FR-A820-45K'], ['FR-A220E-55K', 'FR-A820-55K'],
    ['FR-A240E-0.4K', 'FR-A840-0.4K', 'FR-A5AT02'], ['FR-A240E-0.75K', 'FR-A840-0.75K', 'FR-A5AT02'], ['FR-A240E-1.5K', 'FR-A840-1.5K', 'FR-A5AT02'],
    ['FR-A240E-2.2K', 'FR-A840-2.2K', 'FR-A5AT02'], ['FR-A240E-3.7K', 'FR-A840-3.7K', 'FR-A5AT02'], ['FR-A240E-5.5K', 'FR-A840-5.5K', 'FR-A5AT03'],
    ['FR-A240E-7.5K', 'FR-A840-7.5K', 'FR-A5AT03'], ['FR-A240E-11K', 'FR-A840-11K', 'FR-AAT24'], ['FR-A240E-15K', 'FR-A840-15K', 'FR-AAT24'],
    ['FR-A240E-18.5K', 'FR-A840-18.5K', 'FR-A5AT04'], ['FR-A240E-22K', 'FR-A840-22K', 'FR-A5AT04'], ['FR-A240E-30K', 'FR-A840-30K'],
    ['FR-A240E-37K', 'FR-A840-37K'], ['FR-A240E-45K', 'FR-A840-45K'], ['FR-A240E-55K', 'FR-A840-55K', 'FR-A5AT05'],
  ] },
  'FREQROL-Z200': { doc: 'BCN-C21002-193', count: 21, twoNames: 6, rows: [
    ['FR-Z220-0.4K', 'FR-A820-0.4K', 'FR-AAT01'], ['FR-Z220-0.75K', 'FR-A820-0.75K', 'FR-AAT01'], ['FR-Z220-1.5K', 'FR-A820-1.5K', 'FR-AAT01'],
    ['FR-Z220-2.2K', 'FR-A820-2.2K', 'FR-AAT01'], ['FR-Z220-3.7K', 'FR-A820-3.7K', 'FR-AAT01'], ['FR-Z220-5.5K', 'FR-A820-5.5K', 'FR-AAT02'],
    ['FR-Z220-7.5K', 'FR-A820-7.5K', 'FR-AAT02'], ['FR-Z220-11K', 'FR-A820-11K', 'FR-AAT24'], ['FR-Z220-15K', 'FR-A820-15K', 'FR-AAT03'],
    ['FR-Z220-30K', 'FR-A820-30K', 'FR-AAT05'], ['FR-Z220-37K', 'FR-A820-37K', 'FR-AAT06'], ['FR-Z220-45K', 'FR-A820-45K', 'FR-AAT07'],
    ['FR-Z220-55K', 'FR-A820-55K', 'FR-AAT07'], ['FR-Z240-2.2K', 'FR-A840-2.2K', 'FR-AAT02'], ['FR-Z240-3.7K', 'FR-A840-3.7K', 'FR-AAT02'],
    ['FR-Z220-22K', 'FR-A820-22K', 'FR-AAT04', 'FR-A820-18.5K'], ['FR-Z240-7.5K', 'FR-A840-7.5K', 'FR-AAT02', 'FR-A840-5.5K'],
    ['FR-Z240-15K', 'FR-A840-15K', 'FR-AAT04', 'FR-A840-11K'], ['FR-Z240-22K', 'FR-A840-22K', 'FR-AAT04', 'FR-A840-18.5K'],
    ['FR-Z240-37K', 'FR-A840-37K', 'FR-AAT06', 'FR-A840-30K'], ['FR-Z240-55K', 'FR-A840-55K', 'FR-AAT08', 'FR-A840-45K'],
  ] },
};
for (const [series, { doc, count, listed = {}, held = {}, twoNames = 0, rows }] of Object.entries(TO_A800)) {
  const table = rows.map(([from, ...rest]) => [listed[from] ?? from, ...rest]);
  const want = table.filter((r) => !(r[0] in held));
  const holds = Object.keys(held);
  const long = Object.values(listed);
  const bad = [...replacedBad(want), ...seriesDiff(series, want.map((r) => r[0]).filter((m) => !long.includes(m))),
    ...(long.length ? seriesDiff(`${series}L`, long) : []),
    ...holds.filter((m) => byModel.has(m) || !table.some((r) => r[0] === m) || !held[m]).map((m) => `${m}: 保留なのに登録がある、表に無い、または理由が無い`),
    ...Object.entries(listed).filter(([table, m]) => byModel.has(table) || !rows.some((r) => r[0] === table) || !byModel.get(m)?.note.includes(`L の無い「${table}」`))
      .map(([table, m]) => `${table}: L の無い形名の登録がある、表に無い、または ${m} の note に表の綴りが無い`),
    ...want.filter(([from, , at]) => byModel.get(from)?.replacementNote?.partModel !== at).map(([from, , at]) => `${from}: アタッチメント ${byModel.get(from)?.replacementNote?.partModel} 期待 ${at}`),
    // 2形名の行は、もう一方を note で案内する。1形名の行に「2つを並べている」が紛れ込むのも落とす
    ...want.filter(([from, to, , other]) => (other
      ? !(byModel.get(from)?.note.includes(`${other} と ${to} の2つを並べている`) && byModel.get(from).note.includes(`同じ容量の ${to} を後継にした`)
        && byModel.get(to)?.specs.ratedPowerKW === byModel.get(from).specs.ratedPowerKW && byModel.get(other)?.specs.ratedPowerKW < byModel.get(from).specs.ratedPowerKW)
      : byModel.get(from)?.note.includes('2つを並べている'))).map(([from]) => `${from}: 置換えの形名が2つある行の note・容量が表と合わない`)];
  check(`三菱 ${series} の置換え表（${doc}）の ${count} 機種から保留 ${holds.length} 件${holds.length ? `（${holds.join('・')}）` : ''}を除いた全部とデータが両向きで一致し、${long.length ? `75K 以上の ${long.length} 件は「セールスとサービス No.471」の L 付きの綴りで、` : ''}${twoNames ? `置換えが2形名の行から登録した ${want.filter((r) => r[3]).length} 件は同じ容量の側が後継で、` : ''}取付互換アタッチメントも表どおりで、旧形の候補は表の代替ちょうど1件`,
    new Set(table.map((r) => r[0])).size === count && table.length === count && want.length === count - holds.length && rows.filter((r) => r[3]).length === twoNames && bad.length === 0, bad.slice(0, 5).join(' / '));
}

/**
 * 容量を形名から取って登録したのは、小数点を落とすと同じ綴りになる組（1.5K と 15K など）を見分けるため（D120 追記30）。
 * 片方だけが登録されていると、もう一方を打った人が10倍違う機種へ黙って進むので、組がそろっていて、容量で見分けられることを見る。
 */
{
  const pairs = ['FR-A220E', 'FR-A240E', 'FR-Z220'].flatMap((p) => [[1.5, 15], [2.2, 22], [3.7, 37], [5.5, 55]].map(([s, l]) => [p, s, l]))
    .concat([['FR-Z240', 2.2, 22], ['FR-Z240', 3.7, 37]]);
  const bad = pairs.filter(([p, s, l]) => {
    const g = [byModel.get(`${p}-${s}K`), byModel.get(`${p}-${l}K`)];
    return !(g.every(Boolean) && distinguishingSpec(cat, g)?.key === 'ratedPowerKW' && g[0].specs.ratedPowerKW === s && g[1].specs.ratedPowerKW === l
      && g[0].successorId !== g[1].successorId);
  });
  check('三菱 FR-A200E・FR-Z200 で小数点を落とすと同じ綴りになる14組（1.5K と 15K など）は両方が登録され、適用モータ容量で見分けられ、後継も別の機種',
    pairs.length === 14 && bad.length === 0, bad.map((b) => b.join(' ')).join(' / '));

  /**
   * 組の相手が登録されていない型式は、相手を打つと10倍違う容量の画面が確認なしで開く。名指しの一覧では次に足した行を見落とすので、
   * 登録した型式から計算する。相手は、形名の容量を10倍・10分の1にした値が KW_LINE（置換え資料に並ぶ容量）にあるもの。
   * 綴りは検索と同じ normLoose で比べる（0.75K と 7.5K は 075 と 75 で、同じ綴りにならない）。
   * 75K は KW_LINE に無いので、7.5K はここでは見ない。
   * FR-Z240-15K・55K は相手（1.5K・5.5K）が表に無いが、D120 追記34 で登録した（小数点の位置が入力と違う型式は確定させずに一覧で選ばせる）。
   * この2件は名指しで許し、ほかに相手の無い型式が増えたら今までどおり落とす。
   */
  const LONE_BY_34 = 'FR-Z240-15K（FR-Z240-1.5K が無い） FR-Z240-55K（FR-Z240-5.5K が無い）';
  const KW_LINE = [0.4, 0.75, 1.5, 2.2, 3.7, 5.5, 7.5, 11, 15, 18.5, 22, 30, 37, 45, 55];
  const lone = (models) => models.flatMap((m) => {
    const [, head, kw] = /^(.+-)([\d.]+)K$/.exec(m) ?? [];
    if (!kw) return [`${m}: 容量記号を読めない`];
    return KW_LINE.filter((k) => Math.abs(k - kw * 10) < 1e-9 || Math.abs(k - kw / 10) < 1e-9).map((k) => `${head}${k}K`)
      .filter((p) => normLoose(p) === normLoose(m) && !models.includes(p)).map((p) => `${m}（${p} が無い）`);
  });
  const { 'FREQROL-A200E': a200e, 'FREQROL-Z200': z200 } = TO_A800;
  const have = all.filter((d) => ['FREQROL-A200E', 'FREQROL-Z200'].includes(d.series)).map((d) => d.model);
  // 表全体にかけても、名指しの2件がちょうど出ること。計算が何も拾わなくなって通るのを防ぐ
  const inTable = lone([...a200e.rows, ...z200.rows].map((r) => r[0]));
  check('三菱 FR-A200E・FR-Z200（164C・193）から登録した型式に、容量を10倍・10分の1にした相手（0.4〜55K の容量の並び）が未登録で同じ綴りに読めるものは、追記34 で登録した FR-Z240-15K・55K だけ',
    have.length === 51 && lone(have).join(' ') === LONE_BY_34 && inTable.join(' ') === LONE_BY_34
    && ['FR-Z240-15K', 'FR-Z240-55K'].every((m) => byModel.get(m)?.note.includes(`小数点の位置だけが違う FR-Z240-${m === 'FR-Z240-15K' ? '1.5' : '5.5'}K は置換え資料の表に無い`)),
    `登録 ${have.length} / 未登録の相手 ${lone(have).join(' ') || 'なし'} / 表全体 ${inTable.join(' ') || 'なし'}`);
}

/* ---- 3h. 三菱 FR-F500J → FR-D700、FR-E700-NF → FR-A800、FR-E700-NC → FR-E800-NC（D120 順番表36・37） ---- */

/**
 * 資料の表を1行ずつ書き写したもの。
 * - F500J は BCN-C21002-107C p.2 の2列と、p.16「FR-F500J、FR-D700 定格電流値」の2つの電流（旧形, 代替）。
 *   代替の FR-D700 も生産終了（後継は FR-D800）で、FR-U100 と同じ2段になる。D800 への形名の対応表が無いので、note で案内する。
 * - NF は「セールスとサービス No.853」の2列と外形寸法（W, H, D）。代替は資料では末尾 -1 付きの綴り。
 *   data の FR-A800 は末尾 -1 なしで登録している（D120 追記6）ので、-1 を落とした形名を指し、資料の綴りは note に残す。
 * - NC は「セールスとサービス No.856」の2列と外形寸法。「後継機種はありません」の行は代替を null にする。
 * 表にあっても登録していない行は `held` に理由と一緒に書く（登録漏れと区別するため）。
 */
const F500J_TABLE = [
  ['FR-F520J-0.4K', 'FR-D720-0.4K', '2.5A', '2.5A'], ['FR-F520J-0.75K', 'FR-D720-0.75K', '4.1A', '4.2A'], ['FR-F520J-1.5K', 'FR-D720-1.5K', '7.0A', '7.0A'],
  ['FR-F520J-2.2K', 'FR-D720-2.2K', '10.0A', '10.0A'], ['FR-F520J-3.7K', 'FR-D720-3.7K', '16.5A', '16.5A'], ['FR-F520J-5.5K', 'FR-D720-5.5K', '23.8A', '23.8A'],
  ['FR-F520J-7.5K', 'FR-D720-7.5K', '31.8A', '31.8A'], ['FR-F520J-11K', 'FR-D720-11K', '45.0A', '45.0A'], ['FR-F520J-15K', 'FR-D720-15K', '58.0A', '58.0A'],
  ['FR-F540J-0.4K', 'FR-D740-0.4K', '1.1A', '1.2A'], ['FR-F540J-0.75K', 'FR-D740-0.75K', '2.1A', '2.2A'], ['FR-F540J-1.5K', 'FR-D740-1.5K', '3.7A', '3.6A'],
  ['FR-F540J-2.2K', 'FR-D740-2.2K', '4.8A', '5.0A'], ['FR-F540J-3.7K', 'FR-D740-3.7K', '8.1A', '8.0A'], ['FR-F540J-5.5K', 'FR-D740-5.5K', '12.0A', '12.0A'],
  ['FR-F540J-7.5K', 'FR-D740-7.5K', '16.3A', '16.0A'], ['FR-F540J-11K', 'FR-D740-11K', '23.0A', '23.0A'], ['FR-F540J-15K', 'FR-D740-15K', '29.5A', '29.5A'],
];
{
  const bad = [...replacedBad(F500J_TABLE), ...seriesDiff('FREQROL-F500J', F500J_TABLE.map((r) => r[0])),
    ...F500J_TABLE.filter(([from, to, a, b]) => {
      const d = byModel.get(from);
      const next = store.byId.get(byModel.get(to)?.successorId);
      return !(d && !('replacementNote' in d) && `${d.specs.ratedPowerKW}K` === from.split('-')[2] && d.note.includes(`定格電流は F500J ${a}、D700 ${b}で`)
        && d.note.includes('代替の FR-D700 も生産終了の予定') && d.note.includes('FREQROL-D800')
        && byModel.get(to).discontinued === true && next?.series === 'FREQROL-D800' && !next.discontinued);
    }).map(([from]) => `${from}: 容量・定格電流の note・その先の後継の案内のどれかが表と合わない`)];
  check('三菱 FR-F500J の置換え表（BCN-C21002-107C）18 機種とデータが両向きで一致し、容量と note の定格電流は同 p.16 の表どおりで、代替の FR-D700 も生産終了であることとその先の FR-D800 を note が言い、FR-D700 の後継は発売中の FR-D800',
    F500J_TABLE.length === 18 && new Set(F500J_TABLE.map((r) => r[0])).size === 18 && bad.length === 0, bad.slice(0, 5).join(' / '));
}

const NO_SUCCESSOR = '「後継機種はありません」の行。標準仕様の FR-E800 とオプションの組合せを検討するよう書かれていて、形名どうしの対応が無い';
const E700_NET = {
  'FREQROL-E700-NF': { doc: 'セールスとサービス No.853', count: 20, part: 'FR-A8NF', held: {
    'FR-E720-0.1KNF': '0.2KNF と同じ欄で FR-A820-0.4K-1 に当たり、V/F 制御だけ・外部サーマル要などの条件が付く',
    'FR-E720-0.2KNF': '0.1KNF と同じ欄で FR-A820-0.4K-1 に当たり、V/F 制御だけの条件が付く',
  }, rows: [
    ['FR-E720-0.1KNF', 'FR-A820-0.4K-1', '68→110', '128→260', '89.5→110'], ['FR-E720-0.2KNF', 'FR-A820-0.4K-1', '68→110', '128→260', '89.5→110'],
    ['FR-E720-0.4KNF', 'FR-A820-0.4K-1', '68→110', '128→260', '121.5→110'], ['FR-E720-0.75KNF', 'FR-A820-0.75K-1', '68→110', '128→260', '141.5→125'],
    ['FR-E720-1.5KNF', 'FR-A820-1.5K-1', '108→150', '128→260', '144.5→140'], ['FR-E720-2.2KNF', 'FR-A820-2.2K-1', '108→150', '128→260', '144.5→140'],
    ['FR-E720-3.7KNF', 'FR-A820-3.7K-1', '170→150', '128→260', '151.5→140'], ['FR-E720-5.5KNF', 'FR-A820-5.5K-1', '180→220', '260→260', '174→170'],
    ['FR-E720-7.5KNF', 'FR-A820-7.5K-1', '180→220', '260→260', '174→170'], ['FR-E720-11KNF', 'FR-A820-11K-1', '220→220', '260→300', '199→190'],
    ['FR-E720-15KNF', 'FR-A820-15K-1', '220→250', '260→400', '199→190'], ['FR-E740-0.4KNF', 'FR-A840-0.4K-1', '140→150', '150→260', '123→140'],
    ['FR-E740-0.75KNF', 'FR-A840-0.75K-1', '140→150', '150→260', '123→140'], ['FR-E740-1.5KNF', 'FR-A840-1.5K-1', '140→150', '150→260', '144→140'],
    ['FR-E740-2.2KNF', 'FR-A840-2.2K-1', '140→150', '150→260', '144→140'], ['FR-E740-3.7KNF', 'FR-A840-3.7K-1', '140→150', '150→260', '144→140'],
    ['FR-E740-5.5KNF', 'FR-A840-5.5K-1', '220→220', '150→260', '156→170'], ['FR-E740-7.5KNF', 'FR-A840-7.5K-1', '220→220', '150→260', '156→170'],
    ['FR-E740-11KNF', 'FR-A840-11K-1', '220→220', '260→300', '199→190'], ['FR-E740-15KNF', 'FR-A840-15K-1', '220→220', '260→300', '199→190'],
  ] },
  'FREQROL-E700-NC': { doc: 'セールスとサービス No.856', count: 26, held: {
    'FR-E720-1.5KNC': '「FR-E720-15KNC」（後継の無い行で未登録）と打つと 1.5kW の画面が確認なしで開く',
    'FR-E740-1.5KNC': '「FR-E740-15KNC」（後継の無い行で未登録）と打つと 1.5kW の画面が確認なしで開く',
    ...Object.fromEntries([...['5.5', '7.5', '11', '15'].flatMap((k) => [`FR-E720-${k}KNC`, `FR-E740-${k}KNC`]),
      ...['0.1', '0.2', '0.4', '0.75', '1.5', '2.2'].map((k) => `FR-E720S-${k}KNC`)].map((m) => [m, NO_SUCCESSOR])),
  }, rows: [
    ['FR-E720-0.1KNC', 'FR-E820-0.1KNC'], ['FR-E720-0.2KNC', 'FR-E820-0.2KNC'], ['FR-E720-0.4KNC', 'FR-E820-0.4KNC'], ['FR-E720-0.75KNC', 'FR-E820-0.75KNC'],
    ['FR-E720-1.5KNC', 'FR-E820-1.5KNC'], ['FR-E720-2.2KNC', 'FR-E820-2.2KNC'], ['FR-E720-3.7KNC', 'FR-E820-3.7KNC', '170→140'],
    ['FR-E720-5.5KNC', null], ['FR-E720-7.5KNC', null], ['FR-E720-11KNC', null], ['FR-E720-15KNC', null],
    ['FR-E740-0.4KNC', 'FR-E840-0.4KNC', '140→108', '150→128', '141.5→157'], ['FR-E740-0.75KNC', 'FR-E840-0.75KNC', '140→108', '150→128', '141.5→157'],
    ['FR-E740-1.5KNC', 'FR-E840-1.5KNC', '140→108', '150→128'], ['FR-E740-2.2KNC', 'FR-E840-2.2KNC'], ['FR-E740-3.7KNC', 'FR-E840-3.7KNC'],
    ['FR-E740-5.5KNC', null], ['FR-E740-7.5KNC', null], ['FR-E740-11KNC', null], ['FR-E740-15KNC', null],
    ['FR-E720S-0.1KNC', null], ['FR-E720S-0.2KNC', null], ['FR-E720S-0.4KNC', null], ['FR-E720S-0.75KNC', null], ['FR-E720S-1.5KNC', null], ['FR-E720S-2.2KNC', null],
  ] },
};
/** カタログ L(名)06050-T p.10「標準仕様 定格」の「適用モータ容量(kW)」欄（3相200V・3相400V。NF・NC を含む形名の表） */
const E700_CATALOG_KW = { 200: [0.1, 0.2, 0.4, 0.75, 1.5, 2.2, 3.7, 5.5, 7.5, 11, 15], 400: [0.4, 0.75, 1.5, 2.2, 3.7, 5.5, 7.5, 11, 15] };
for (const [series, { doc, count, part, held, rows }] of Object.entries(E700_NET)) {
  const want = rows.filter((r) => !(r[0] in held)).map(([from, to, ...dims]) => [from, to?.replace(/-1$/, ''), dims, to]);
  const bad = [...replacedBad(want), ...seriesDiff(series, want.map((r) => r[0])),
    ...rows.filter(([from, to]) => to === null && !(from in held)).map(([from]) => `${from}: 後継の無い行なのに保留の宣言が無い`),
    ...Object.keys(held).filter((m) => byModel.has(m) || !held[m] || !rows.some((r) => r[0] === m)).map((m) => `${m}: 保留なのに登録がある、表に無い、または理由が無い`),
    ...want.filter(([from, , dims, to]) => {
      const d = byModel.get(from);
      const kw = Number(/-([\d.]+)KN[FC]$/.exec(from)?.[1]);
      return !(d && d.specs.ratedPowerKW === kw && E700_CATALOG_KW[d.specs.voltClass]?.includes(kw)
        && d.replacementNote?.partModel === part && dims.every((x) => d.note.includes(x)) && (dims.length > 0) === d.note.includes('→')
        && (!to.endsWith('-1') || d.note.includes(`「${to}」`)));
    }).map(([from]) => `${from}: 容量・別途要る部品・外形寸法・代替の資料での綴りのどれかが表と合わない`)];
  check(`三菱 ${series} の表（${doc}）${count} 機種から保留 ${Object.keys(held).length} 件を除いた ${want.length} 件とデータが両向きで一致し、容量はカタログの表にある値で、${part ? `別途要る内蔵オプション ${part} と、末尾 -1 付きの資料の綴りを案内し、` : ''}旧形の候補は表の代替ちょうど1件`,
    rows.length === count && new Set(rows.map((r) => r[0])).size === count && want.length > 0 && bad.length === 0, bad.slice(0, 5).join(' / '));
}
{
  /**
   * FR-E800-NC は入力端子の無い通信専用の機種。容量を持たせると、定格出力電流の無い現行品（銘板だけで登録した型式など）と
   * 容量で比べられ、端子で運転している設備の候補に出る。比べてよいかが決まるまで、後継としてだけ出す（MR-J4 の通信専用の型式と同じ扱い）。
   */
  const succ = E700_NET['FREQROL-E700-NC'].rows.filter(([from, to]) => to && !(from in E700_NET['FREQROL-E700-NC'].held));
  const bad = [...seriesDiff('FREQROL-E800-NC', succ.map((r) => r[1])),
    ...e800nc.filter((d) => ['ratedPowerKW', 'ratedCurrentA', 'ratedCapacityKVA'].some((k) => k in d.specs) || 'compatKey' in d || d.discontinued || d.successorId
      || !d.note.includes(`適用モータ容量（ND 定格）は ${/-([\d.]+)KNC$/.exec(d.model)?.[1]}kW`)).map((d) => `${d.model}: ${JSON.stringify(d.specs)}`),
    ...all.flatMap((m) => computeCompatibles(m, cat).filter((c) => e800nc.some((d) => d.id === c.id) && c.id !== m.successorId).map((c) => `${m.model} → ${c.model}`)),
    ...e800nc.filter((d) => computeCompatibles(d, cat).length).map((d) => `${d.model} に候補が出る`)];
  check('三菱 FR-E800-NC 10 件は No.856 の後継機種の欄と両向きで一致し、容量・定格を specs に持たず（容量は note）、FR-E700-NC の後継としてだけ候補に出る',
    succ.length === 10 && e800nc.length === 10 && bad.length === 0, bad.slice(0, 5).join(' / '));
}

/* ---- 3i. 三菱 FR-V200E → FR-A700（D120 順番表36） ---- */

/**
 * 置換え資料 BCN-C21002-117B の書き写し [旧形, 置換え, 取付け寸法の欄, V200 の定格電流, 同じ容量の FR-A700 の定格電流, 置換えの定格電流]。
 * 2列と取付け寸法の欄は p.2「１．寸法」【インバータ単体の場合】、電流は p.3「定格電流値比較表」（行の名前は V220・V240）。
 * 置換えは1ランク上の容量で、FR-V500 と同じ形。同じ容量の FR-A700 では電流が足りないことを、表の値で確かめる。
 * 代替の FR-A700 も生産終了（後継は FR-A800）で、FR-F500J・FR-U100 と同じ2段になる。V200E から FR-A800 への形名の対応表は
 * 生産終了品の表のリニューアル資料の欄が「－」で、載っている対応をそのまま持ち、その先は note で案内する。
 * 取付け寸法の欄が形名のときは replacementNote、「寸法同一」「取付け寸法は同一、外形寸法は異なる。」のときは持たない。
 */
const V200E_TABLE = [
  ['FR-V220E-1.5K', 'FR-A720-2.2K', 'FR-A5AT02', '9', '8', '11'], ['FR-V220E-2.2K', 'FR-A720-3.7K', 'FR-A5AT02', '13', '11', '17.5'],
  ['FR-V220E-3.7K', 'FR-A720-5.5K', 'FR-A5AT03', '20', '17.5', '24'], ['FR-V220E-5.5K', 'FR-A720-7.5K', 'FR-A5AT03', '27.7', '24', '33'],
  ['FR-V220E-7.5K', 'FR-A720-11K', '寸法同一', '36.3', '33', '46'], ['FR-V220E-11K', 'FR-A720-15K', '寸法同一', '52.7', '46', '61'],
  ['FR-V220E-15K', 'FR-A720-18.5K', 'FR-A5AT04', '71.0', '61', '76'], ['FR-V220E-18.5K', 'FR-A720-22K', 'FR-A5AT04', '87.0', '76', '90'],
  ['FR-V220E-22K', 'FR-A720-30K', '取付け寸法は同一、外形寸法は異なる。', '103.5', '90', '115'], ['FR-V220E-30K', 'FR-A720-37K', '取付け寸法は同一、外形寸法は異なる。', '126.5', '115', '145'],
  ['FR-V220E-37K', 'FR-A720-45K', '取付け寸法は同一、外形寸法は異なる。', '166.8', '145', '175'], ['FR-V220E-45K', 'FR-A720-55K', '取付け寸法は同一、外形寸法は異なる。', '192', '175', '215'],
  ['FR-V240E-1.5K', 'FR-A740-2.2K', 'FR-A5AT02', '4.5', '4', '6'], ['FR-V240E-2.2K', 'FR-A740-3.7K', 'FR-A5AT02', '6.5', '6', '9'],
  ['FR-V240E-3.7K', 'FR-A740-5.5K', 'FR-A5AT03', '10', '9', '12'], ['FR-V240E-5.5K', 'FR-A740-7.5K', 'FR-A5AT03', '13.9', '12', '17'],
  ['FR-V240E-7.5K', 'FR-A740-11K', 'FR-AAT24', '18.2', '17', '23'], ['FR-V240E-11K', 'FR-A740-15K', 'FR-AAT24', '26.4', '23', '31'],
  ['FR-V240E-15K', 'FR-A740-18.5K', 'FR-A5AT04', '35.5', '31', '38'], ['FR-V240E-18.5K', 'FR-A740-22K', 'FR-A5AT04', '43.5', '38', '44'],
  ['FR-V240E-22K', 'FR-A740-30K', '取付け寸法は同一、外形寸法は異なる。', '51.8', '44', '57'], ['FR-V240E-30K', 'FR-A740-37K', '取付け寸法は同一、外形寸法は異なる。', '63.3', '57', '71'],
  ['FR-V240E-37K', 'FR-A740-45K', '取付け寸法は同一、外形寸法は異なる。', '83.5', '71', '86'], ['FR-V240E-45K', 'FR-A740-55K', 'FR-A5AT05', '97.5', '86', '110'],
];
{
  const kwOfName = (m) => Number(/-([\d.]+)K$/.exec(m)?.[1]);
  const bad = [...replacedBad(V200E_TABLE), ...seriesDiff('FREQROL-V200E', V200E_TABLE.map((r) => r[0])),
    ...V200E_TABLE.filter(([from, to, fit, a, same, b]) => {
      const d = byModel.get(from);
      const next = store.byId.get(byModel.get(to)?.successorId);
      const part = /^FR-A?A5?AT\d+$/.test(fit) ? fit : undefined;
      return !(d && d.replacementNote?.partModel === part && (part ? d.note.includes('取付互換アタッチメントを使うとしている（アタッチメントの形名は FR-A700 に付けるときのもの）') : d.note.includes(`取付け寸法の欄は「${fit}」`))
        // 表の容量の欄は旧形の形名の容量記号と同じ並び。後継は1ランク上で、同じ容量の FR-A700 では電流が足りない（表の値で確かめる）
        && d.specs.ratedPowerKW === kwOfName(from) && kwOfName(to) > kwOfName(from) && Number(same) < Number(a) && Number(b) >= Number(a)
        && d.note.includes(`定格電流が V200 は ${a}A、同じ容量の FR-A700 は ${same}A で足りないため、資料が ${to}（${b}A）を指定している`)
        && d.evidence.specs.srcNote.includes('BCN-C21002-117B p.3「定格電流値比較表」の「容量」欄')
        && d.note.includes('代替の FR-A700 も生産終了') && d.note.includes('FREQROL-A800+FR-A8AP')
        && byModel.get(to).discontinued === true && next?.series === 'FREQROL-A800' && !next.discontinued);
    }).map(([from]) => `${from}: 取付け・容量・定格電流の note・その先の後継の案内のどれかが表と合わない`)];
  check('三菱 FR-V200E の置換え表（BCN-C21002-117B）24 機種とデータが両向きで一致し、取付互換アタッチメントも表どおりで、容量と note の定格電流は同 p.3 の表どおり（後継は1ランク上で、同じ容量の FR-A700 では電流が足りない）。代替の FR-A700 も生産終了であることとその先の FR-A800 を note が言い、FR-A700 の後継は発売中の FR-A800',
    V200E_TABLE.length === 24 && new Set(V200E_TABLE.map((r) => r[0])).size === 24 && V200E_TABLE.filter((r) => /^FR-A?A5?AT/.test(r[2])).length === 15 && bad.length === 0, bad.slice(0, 5).join(' / '));
}

/* ---- 3j. 三菱 FR-A100(E) → FR-F700（D120 順番表36・追記38・48） ---- */

/**
 * 置換え資料 BCN-C21002-125 p.2「１．寸法」【インバータ単体の場合】の書き写し [既設（表の綴り）, 置換え, 取付け寸法・取付け互換アタッチメントの欄]。
 * 表の「FR-A120(E)-0.75K」は、E の無い FR-A100 と E の付く FR-A100E の2形名として両方登録した（依頼者の決定。追記48）。
 * 書き写しは表の綴りのまま持ち、2形名への展開はここでする。展開した側だけを書き写すと、片方の系列を落としても表と食い違わない。
 * 容量は形名の容量記号から（追記38）。FR-A100 と FR-A100E は生産終了の時期が違う（生産終了品の表の別の行。A100E は「セールスとサービス No.148」）ので、
 * note の時期が系列ごとに分かれていて、取り違えていないことを見る。
 * 代替の FR-F700 も生産終了（後継は FR-F800）で、FR-V200E・FR-F500J と同じ2段になる。
 */
const A100_TABLE = [
  ['FR-A120(E)-0.75K', 'FR-F720-0.75K', 'FR-A5AT01'], ['FR-A120(E)-1.5K', 'FR-F720-1.5K', 'FR-A5AT02'], ['FR-A120(E)-2.2K', 'FR-F720-2.2K', 'FR-A5AT02'],
  ['FR-A120(E)-3.7K', 'FR-F720-3.7K', 'FR-A5AT02'], ['FR-A120(E)-5.5K', 'FR-F720-5.5K', 'FR-A5AT03'], ['FR-A120(E)-7.5K', 'FR-F720-7.5K', 'FR-A5AT03'],
  ['FR-A120(E)-11K', 'FR-F720-11K', 'FR-A5AT03'], ['FR-A120(E)-15K', 'FR-F720-15K', 'FR-AAT24'], ['FR-A120(E)-18.5K', 'FR-F720-18.5K', '同一寸法'],
  ['FR-A120(E)-22K', 'FR-F720-22K', 'FR-A5AT04'], ['FR-A120(E)-30K', 'FR-F720-30K', 'FR-A5AT04'], ['FR-A120(E)-37K', 'FR-F720-37K', '同一寸法'],
  ['FR-A120(E)-45K', 'FR-F720-45K', '同一寸法'], ['FR-A120(E)-55K', 'FR-F720-55K', 'FR-A5AT05'],
  ['FR-A140(E)-0.75K', 'FR-F740-0.75K', 'FR-A5AT02'], ['FR-A140(E)-1.5K', 'FR-F740-1.5K', 'FR-A5AT02'], ['FR-A140(E)-2.2K', 'FR-F740-2.2K', 'FR-A5AT02'],
  ['FR-A140(E)-3.7K', 'FR-F740-3.7K', 'FR-A5AT02'], ['FR-A140(E)-5.5K', 'FR-F740-5.5K', 'FR-A5AT03'], ['FR-A140(E)-7.5K', 'FR-F740-7.5K', 'FR-A5AT03'],
  ['FR-A140(E)-11K', 'FR-F740-11K', 'FR-A5AT03'], ['FR-A140(E)-15K', 'FR-F740-15K', 'FR-AAT24'], ['FR-A140(E)-18.5K', 'FR-F740-18.5K', 'FR-AAT24'],
  ['FR-A140(E)-22K', 'FR-F740-22K', 'FR-A5AT04'], ['FR-A140(E)-30K', 'FR-F740-30K', 'FR-AAT27'], ['FR-A140(E)-37K', 'FR-F740-37K', 'FR-AAT23'],
  ['FR-A140(E)-45K', 'FR-F740-45K', '同一寸法'], ['FR-A140(E)-55K', 'FR-F740-55K', 'FR-A5AT05'],
];
{
  /** 系列ごとの生産終了の時期の書き方。相手の系列の時期が紛れ込んでいないことも見る */
  const WHEN = {
    'FREQROL-A100': { e: '', says: '生産終了は 1996年4月、修理・部品供給の対応は 2003年4月', row: '「FREQROL-A100」の行' },
    'FREQROL-A100E': { e: 'E', says: '生産中止は 2000年9月末日、修理・部品供給は 2007年9月末日受付分まで（三菱電機「セールスとサービス No.148」', row: '「FREQROL-A100E」の行' },
  };
  const kwOfName = (m) => Number(/-([\d.]+)K$/.exec(m)?.[1]);
  const bad = [];
  for (const [series, { e, says, row }] of Object.entries(WHEN)) {
    const other = Object.entries(WHEN).find(([s]) => s !== series)[1];
    const table = A100_TABLE.map(([tbl, to, fit]) => [tbl.replace('(E)', e), to, fit, tbl]);
    bad.push(...replacedBad(table), ...seriesDiff(series, table.map((r) => r[0])),
      ...table.filter(([from, to, fit, tbl]) => {
        const d = byModel.get(from);
        const next = store.byId.get(byModel.get(to)?.successorId);
        const part = /^FR-A?A5?AT\d+$/.test(fit) ? fit : undefined;
        return !(d && d.replacementNote?.partModel === part
          && (part ? d.note.includes('取付互換アタッチメントを使うとしている') : d.note.includes(`取付け寸法の欄は「${fit}」`))
          && d.specs.ratedPowerKW === kwOfName(from) && kwOfName(to) === kwOfName(from)
          && d.evidence.specs.srcNote.includes('容量は形名の容量記号から')
          && d.note.includes(`表の綴りは「${tbl}」`) && d.evidence.model.srcNote.includes(`表の綴りは「${tbl}」`) && d.evidence.model.srcNote.includes(row)
          && d.note.includes(says) && !d.note.includes(other.says)
          && d.note.includes('代替の FR-F700 も生産終了') && d.note.includes(`${series} の代替シリーズは FREQROL-F800`)
          && byModel.get(to).discontinued === true && next?.series === 'FREQROL-F800' && !next.discontinued);
      }).map(([from]) => `${from}: 取付け・容量・表の綴り・生産終了の時期・その先の後継の案内のどれかが表と合わない`));
  }
  check('三菱 FR-A100(E) の置換え表（BCN-C21002-125 p.2）28 行を FR-A100・FR-A100E の2形名ずつ（56機種）に読んだものとデータが両向きで一致し、旧形の候補は表の代替ちょうど1件で、取付互換アタッチメントも表どおり、容量は形名の容量記号どおり。生産終了の時期は系列ごとに別の行の値で、代替の FR-F700 も生産終了であることとその先の FR-F800 を note が言い、FR-F700 の後継は発売中の FR-F800（D120 追記38・48）',
    A100_TABLE.length === 28 && new Set(A100_TABLE.map((r) => r[0])).size === 28 && A100_TABLE.filter((r) => /^FR-A?A5?AT/.test(r[2])).length === 24 && bad.length === 0, bad.slice(0, 5).join(' / '));

  /**
   * 小数点を落とすと同じ綴りになる組（1.5K と 15K など）は、系列・電圧ごとに4組。表には両方の容量があるので、片方だけの登録が無く、
   * 容量で見分けられることを見る（追記34 の一覧で、打った人がどちらかを選べるように）。0.75K と 7.5K は normLoose で 075 と 75 になり、組にならない。
   */
  const pairs = ['FR-A120', 'FR-A120E', 'FR-A140', 'FR-A140E'].flatMap((p) => [[1.5, 15], [2.2, 22], [3.7, 37], [5.5, 55]].map(([s, l]) => [p, s, l]));
  const pairBad = pairs.filter(([p, s, l]) => {
    const g = [byModel.get(`${p}-${s}K`), byModel.get(`${p}-${l}K`)];
    return !(g.every(Boolean) && normLoose(g[0].model) === normLoose(g[1].model) && distinguishingSpec(cat, g)?.key === 'ratedPowerKW'
      && g[0].specs.ratedPowerKW === s && g[1].specs.ratedPowerKW === l && g[0].successorId !== g[1].successorId);
  });
  check('三菱 FR-A100(E) で小数点を落とすと同じ綴りになる16組（1.5K と 15K など）は両方が登録され、適用モータ容量で見分けられ、後継も別の機種',
    pairs.length === 16 && pairBad.length === 0, pairBad.map((b) => b.join(' ')).join(' / '));
}

/**
 * 置換え資料 BCN-C21002-165H p.4「定格電流値比較表」の書き写し [旧形, V500 の定格電流, 同じ容量の FR-A800 の定格電流]。
 * 200K は FR-A840 の欄が「－」で、同じ容量の FR-A800 が無い（null）。そのときは data にも無いことを見る。
 * FR-V500 の後継は1ランク上の容量で、同じ容量の FR-A800 では定格電流が足りない。形名の容量をそろえて「直す」と
 * 能力の足りない機種を案内するので、後継の定格電流が旧形を下回らないことと、note にその理由とベクトル制御の条件があることを見る。
 */
const V500_AMPS = [
  ['FR-V520-1.5K', 9, 8], ['FR-V520-2.2K', 13, 11], ['FR-V520-3.7K', 20, 17.5], ['FR-V520-5.5K', 28.5, 24],
  ['FR-V520-7.5K', 37.5, 33], ['FR-V520-11K', 54, 46], ['FR-V520-15K', 72.8, 61], ['FR-V520-18.5K', 88, 76],
  ['FR-V520-22K', 103.5, 90], ['FR-V520-30K', 126.5, 115], ['FR-V520-37K', 168, 145], ['FR-V520-45K', 198, 175],
  ['FR-V520-55K', 264, 215], ['FR-V540-1.5K', 4.5, 4], ['FR-V540-2.2K', 6.5, 6], ['FR-V540-3.7K', 10, 9],
  ['FR-V540-5.5K', 14.5, 12], ['FR-V540-7.5K', 18.5, 17], ['FR-V540-11K', 27.5, 23], ['FR-V540-15K', 35.5, 31],
  ['FR-V540-18.5K', 44, 38], ['FR-V540-22K', 51.8, 44], ['FR-V540-30K', 67, 57], ['FR-V540-37K', 86, 71],
  ['FR-V540-45K', 99, 86], ['FR-V540-55K', 132, 110], ['FR-V520L-75K', 330, 288], ['FR-V540L-75K', 165, 144],
  ['FR-V540L-90K', 195, 180], ['FR-V540L-110K', 240, 216], ['FR-V540L-132K', 270, 260], ['FR-V540L-160K', 330, 325],
  ['FR-V540L-200K', 415, null], ['FR-V540L-250K', 505, 481],
];
{
  const bad = V500_AMPS.flatMap(([m, amps, same]) => {
    const d = byModel.get(m);
    const next = all.find((x) => x.id === d?.successorId);
    const sameCap = byModel.get(m.replace('FR-V5', 'FR-A8').replace('L-', '-'));
    const ok = d && next && d.specs.ratedPowerKW === Number(/-([\d.]+)K$/.exec(m)[1])
      && (same === null ? !sameCap : sameCap?.specs.ratedCurrentA === same && same < amps) && next.specs.ratedCurrentA >= amps
      && next.specs.ratedPowerKW > d.specs.ratedPowerKW
      && [same === null ? `V500 が ${amps}A で、同じ容量の FR-A800 は資料の表に無く` : `V500 は ${amps}A、同じ容量の FR-A800 は ${same}A`, `${next.model}（${next.specs.ratedCurrentA}A）`, 'FR-A8AP か FR-A8AL', '別電源'].every((w) => d.note.includes(w));
    return ok ? [] : [m];
  });
  check('三菱 FR-V500(L) 34件の後継は容量が1ランク上で、定格電流が旧形（BCN-C21002-165H p.4）以上。note に同じ容量では足りない理由と、ベクトル制御に要るオプション・別電源がある',
    V500_AMPS.length === 34 && v500.every((d) => V500_AMPS.some((r) => r[0] === d.model)) && bad.length === 0, bad.join(' '));
  const hole = ['FR-V520-7.5K', 'FR-V520-55K', 'FR-V540-55K', 'FR-V520L-75K', 'FR-V540L-75K', 'FR-V540L-90K', 'FR-V540L-110K', 'FR-V540L-132K', 'FR-V540L-160K', 'FR-V540L-200K', 'FR-V540L-250K'];
  const marked = v500.filter((d) => d.note.includes('「寸法異なる」')).map((d) => d.model);
  check('三菱 FR-V500(L) で取付け寸法が変わり取付部品の載っていない11機種だけが note にその旨を持つ',
    marked.length === 11 && hole.every((m) => marked.includes(m)), marked.join(' '));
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
// 富士電機の単相100V入力（形名の末尾が -6J）も同じ理由で、表の書き写しにある形名を名指しする（D120 追記29）。
// 空振り（候補0件で every が真）を防ぐため、FR-D810W が実際に候補に出ることも見る。
check('FR-E810W（単相100V入力）の候補は単相100V入力の FR-E810W・FR-D810W・富士電機の -6J だけで、FR-D810W が実際に出る',
  candidates('FR-E810W-0.75K-1').every((m) => /^FR-(E810W|D810W)-/.test(m)
    || (/-6J$/.test(m) && FUJI_RATINGS.some((r) => r[0] === m && r[4] === '単相100〜120V')))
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
 * 差の順を見るのは、発売中どうし・生産終了どうしの中（D120 追記28 で、発売中が先に並ぶ。区切りそのものは 18 が見る）。
 * 片方が1件以下だと順を見ないまま通るので、どちらも2件以上あることまで見る。
 */
const cCandDevs = (model) => computeCompatibles(cByModel.get(model), ccat);
const sc6n = cCandDevs('SC-6N');
const sc6nGroups = [false, true].map((ended) => sc6n.filter((c) => !!c.discontinued === ended)
  .map((c) => Math.abs(c.specs.ratedPowerKW - cByModel.get('SC-6N').specs.ratedPowerKW)));
check('SC-6N（電流なし・30kW）の候補は、発売中・生産終了のどちらも2件以上あり、それぞれの中で適用モータ容量の差が小さい順に並ぶ（D106・D120 追記28）',
  sc6nGroups.every((diffs) => diffs.length >= 2 && diffs.every((d, i) => i === 0 || diffs[i - 1] <= d)),
  sc6n.map((c) => `${c.model}(${c.specs.ratedPowerKW}kW${c.discontinued ? '・生産終了' : ''})`).join(' '));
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

/* ---- 12c. 三菱 MR-J4 の生産終了品（-RJ010・-GF・100V 級）→ MR-J5（D120） ---- */

/**
 * 「ACサーボ MELSERVO 生産終了品（代替機種）」のサーボアンプの表の行を書き写す（理由は 11 と同じ）。
 * -GF-RJ は代替が -RJ と -HS の2つ並ぶ行があり、置換えの手引き L(名)03200-F p.35 が挙げるほう（-RJ）を後継にした（D120 追記1）。
 * 手引きに行の無い -GF1-RJ と、代替の無い -RJ020 は登録していない。
 *
 * 定格出力は旧形も代替も持たない。追記7 で容量の窓に入れると決まったのは MR-J3・MR-J4 の汎用インタフェースの型式で、
 * 指令インタフェースの違うこれらを同じ窓に入れるかは決まっていないため。持たないので、候補は後継だけになる。
 */
const MRJ4_TO_MRJ5 = [
  ['MR-J4-10B-RJ010', 'MR-J5-10G'], ['MR-J4-20B-RJ010', 'MR-J5-20G'], ['MR-J4-40B-RJ010', 'MR-J5-40G'],
  ['MR-J4-60B-RJ010', 'MR-J5-60G'], ['MR-J4-70B-RJ010', 'MR-J5-70G'], ['MR-J4-100B-RJ010', 'MR-J5-100G'],
  ['MR-J4-200B-RJ010', 'MR-J5-200G'], ['MR-J4-350B-RJ010', 'MR-J5-350G'], ['MR-J4-500B-RJ010', 'MR-J5-500G'],
  ['MR-J4-700B-RJ010', 'MR-J5-700G'], ['MR-J4-11KB-RJ010', 'MR-J5-12KG'], ['MR-J4-15KB-RJ010', 'MR-J5-17KG'],
  ['MR-J4-22KB-RJ010', 'MR-J5-25KG'], ['MR-J4-60B4-RJ010', 'MR-J5-60G4'], ['MR-J4-100B4-RJ010', 'MR-J5-100G4'],
  ['MR-J4-200B4-RJ010', 'MR-J5-200G4'], ['MR-J4-350B4-RJ010', 'MR-J5-350G4'], ['MR-J4-500B4-RJ010', 'MR-J5-500G4'],
  ['MR-J4-700B4-RJ010', 'MR-J5-700G4'], ['MR-J4-11KB4-RJ010', 'MR-J5-12KG4'], ['MR-J4-15KB4-RJ010', 'MR-J5-17KG4'],
  ['MR-J4-22KB4-RJ010', 'MR-J5-25KG4'], ['MR-J4-10GF', 'MR-J5-10G'], ['MR-J4-20GF', 'MR-J5-20G'],
  ['MR-J4-40GF', 'MR-J5-40G'], ['MR-J4-60GF', 'MR-J5-60G'], ['MR-J4-70GF', 'MR-J5-70G'],
  ['MR-J4-100GF', 'MR-J5-100G'], ['MR-J4-200GF', 'MR-J5-200G'], ['MR-J4-350GF', 'MR-J5-350G'],
  ['MR-J4-500GF', 'MR-J5-500G'], ['MR-J4-700GF', 'MR-J5-700G'], ['MR-J4-11KGF', 'MR-J5-12KG'],
  ['MR-J4-15KGF', 'MR-J5-17KG'], ['MR-J4-22KGF', 'MR-J5-25KG'], ['MR-J4-10GF1', 'MR-J5-10G'],
  ['MR-J4-20GF1', 'MR-J5-20G'], ['MR-J4-40GF1', 'MR-J5-40G'], ['MR-J4-60GF4', 'MR-J5-60G4'],
  ['MR-J4-100GF4', 'MR-J5-100G4'], ['MR-J4-200GF4', 'MR-J5-200G4'], ['MR-J4-350GF4', 'MR-J5-350G4'],
  ['MR-J4-500GF4', 'MR-J5-500G4'], ['MR-J4-700GF4', 'MR-J5-700G4'], ['MR-J4-11KGF4', 'MR-J5-12KG4'],
  ['MR-J4-15KGF4', 'MR-J5-17KG4'], ['MR-J4-22KGF4', 'MR-J5-25KG4'], ['MR-J4-10GF-RJ', 'MR-J5-10G-RJ'],
  ['MR-J4-20GF-RJ', 'MR-J5-20G-RJ'], ['MR-J4-40GF-RJ', 'MR-J5-40G-RJ'], ['MR-J4-60GF-RJ', 'MR-J5-60G-RJ'],
  ['MR-J4-70GF-RJ', 'MR-J5-70G-RJ'], ['MR-J4-100GF-RJ', 'MR-J5-100G-RJ'], ['MR-J4-200GF-RJ', 'MR-J5-200G-RJ'],
  ['MR-J4-350GF-RJ', 'MR-J5-350G-RJ'], ['MR-J4-500GF-RJ', 'MR-J5-500G-RJ'], ['MR-J4-700GF-RJ', 'MR-J5-700G-RJ'],
  ['MR-J4-11KGF-RJ', 'MR-J5-12KG-HS'], ['MR-J4-15KGF-RJ', 'MR-J5-17KG-HS'], ['MR-J4-22KGF-RJ', 'MR-J5-25KG-HS'],
  ['MR-J4-60GF4-RJ', 'MR-J5-60G4-RJ'], ['MR-J4-100GF4-RJ', 'MR-J5-100G4-RJ'], ['MR-J4-200GF4-RJ', 'MR-J5-200G4-RJ'],
  ['MR-J4-350GF4-RJ', 'MR-J5-350G4-RJ'], ['MR-J4-500GF4-RJ', 'MR-J5-500G4-HS'], ['MR-J4-700GF4-RJ', 'MR-J5-700G4-HS'],
  ['MR-J4-11KGF4-RJ', 'MR-J5-12KG4-HS'], ['MR-J4-15KGF4-RJ', 'MR-J5-17KG4-HS'], ['MR-J4-22KGF4-RJ', 'MR-J5-25KG4-HS'],
  ['MR-J4-10B1', 'MR-J5-10B'], ['MR-J4-20B1', 'MR-J5-20B'], ['MR-J4-40B1', 'MR-J5-40B'],
  ['MR-J4-10B1-RJ', 'MR-J5-10B-RJ'], ['MR-J4-20B1-RJ', 'MR-J5-20B-RJ'], ['MR-J4-40B1-RJ', 'MR-J5-40B-RJ'],
  ['MR-J4-10A1', 'MR-J5-10A'], ['MR-J4-20A1', 'MR-J5-20A'], ['MR-J4-40A1', 'MR-J5-40A'],
  ['MR-J4-10A1-RJ', 'MR-J5-10A-RJ'], ['MR-J4-20A1-RJ', 'MR-J5-20A-RJ'], ['MR-J4-40A1-RJ', 'MR-J5-40A-RJ'],
];
/** 代替の仕様を公式資料で確かめていないので、後継にせず note に形名だけを書いた型式 */
const MRJ4_NOTE_ONLY = [['MR-J4-10B1-LL', 'MR-J5-10B-LL'], ['MR-J4-20B1-LL', 'MR-J5-20B-LL'], ['MR-J4-40B1-LL', 'MR-J5-40B-LL']];
{
  const models = [...MRJ4_TO_MRJ5, ...MRJ4_NOTE_ONLY].map((r) => r[0]);
  const have = devicesOf('servo').filter((d) => d.series === 'MELSERVO-J4シリーズ' && d.discontinued).map((d) => d.model);
  const succ = new Set(MRJ4_TO_MRJ5.map((r) => r[1]));
  const j5 = devicesOf('servo').filter((d) => d.series === 'MELSERVO-J5シリーズ');
  const noPower = (d) => !('ratedPowerW' in (d.specs ?? {}));
  const bad = [...successorProblems(MRJ4_TO_MRJ5), ...have.filter((m) => !models.includes(m)),
    ...MRJ4_TO_MRJ5.filter(([m]) => computeCompatibles(sByModel.get(m), scat).length !== 1 || !noPower(sByModel.get(m))).map((r) => `${r[0]}: 候補が後継だけでない`),
    ...MRJ4_NOTE_ONLY.filter(([m, to]) => { const d = sByModel.get(m); return !d?.discontinued || 'successorId' in d || !d.note.includes(to) || computeCompatibles(d, scat).length; }).map((r) => r[0]),
    ...j5.filter((d) => !succ.has(d.model) || 'discontinued' in d || !noPower(d) || computeCompatibles(d, scat).length).map((d) => d.model)];
  check(`三菱 MR-J4 の生産終了品 ${models.length} 件は表と両向きで一致し、候補は表の代替の MR-J5 ちょうど1件（代替の仕様を確かめていない ${MRJ4_NOTE_ONLY.length} 件は note に形名だけ）。代替の MR-J5 ${j5.length} 件は定格出力を持たず、後継として以外は出ない`,
    new Set(models).size === 84 && succ.size === 56 && j5.length === 56 && bad.length === 0, bad.slice(0, 5).join(' / '));

  /**
   * 電圧クラスは、手引きの仕様の表に載る -GF・-GF-RJ だけが持つ。-RJ010 と 100V 級（末尾 1）は形名ごとの資料が無い。
   * 形名の 1 から 100V と書き足すと、電源が変わることが「登録済みの値」に見えて、単相100V で動かすのに要る部品の案内（note）が埋もれる。
   */
  const gf = MRJ4_TO_MRJ5.filter(([m]) => /GF4?(-RJ)?$/.test(m));
  const voltBad = [...gf.filter(([m, to]) => { const vc = /GF4/.test(m) ? 400 : 200; return [m, to].some((x) => sByModel.get(x).specs.voltClass !== vc); }),
    ...MRJ4_TO_MRJ5.filter((r) => !gf.includes(r) && Object.keys(sByModel.get(r[0]).specs).length)].map((r) => r[0]);
  const cm = have.filter((m) => /[ABF]1(-|$)/.test(m));
  const cmBad = have.filter((m) => cm.includes(m) !== sByModel.get(m).note.includes('MR-CM08K1'));
  check(`三菱 MR-J4-□GF(-RJ) ${gf.length} 件と代替は電圧クラスが同じで、仕様の資料の無い -RJ010・100V 級は仕様を持たない。単相100V で動かすのに要る MR-CM08K1 は 100V 級 ${cm.length} 件だけの note にある`,
    gf.length === 44 && cm.length === 18 && voltBad.length === 0 && cmBad.length === 0, [...voltBad, ...cmBad].slice(0, 5).join(' / '));

  /**
   * 旧形に指令インタフェースの登録が無いと、カードは「登録が無いので比べていません」としか言わず、代替の通信方式に
   * 上位（マスタ）側を合わせる必要があることが伝わらない。形名から旧形の方式を決めつけずに、note で確認を促す。
   */
  const ifaceUnread = MRJ4_TO_MRJ5.filter(([m, to]) => sByModel.get(to).specs.iface && !sByModel.get(m).specs.iface);
  const ifaceNoteBad = ifaceUnread.filter(([m, to]) => {
    const { note } = sByModel.get(m);
    return !['通信方式', sByModel.get(to).specs.iface, '上位（マスタ）側との通信方式が合うかを必ず確かめる'].every((w) => note.includes(w));
  });
  check(`三菱 MR-J4 の生産終了品で、代替だけが指令インタフェースを持つ ${ifaceUnread.length} 組（0組なら NG）の旧形の note に、代替の通信方式と、上位側と合うかの確認がある`,
    ifaceUnread.length > 0 && ifaceNoteBad.length === 0, ifaceNoteBad.slice(0, 5).map((r) => r[0]).join(' / '));
}

/* ---- 12d. 三菱 MR-JN → MR-J5（セールスとサービス No.26-06。D120） ---- */

/**
 * No.26-06（2026年4月）p.3 付1「1.1 MR-JNシリーズ」の表の5行を書き写す（理由は 11 と同じ）。
 * 要素は [形名, 代替機種形名例, 代替の欄に (*2) が付くか]。表の欄名は「代替機種形名例」。
 * (*2) を形名の末尾（A1）から決めないのは、表の注の付き方を形名の規則に置き換えると、
 * 表が変わったとき（注の付く行が増える・減る）に書き写しとずれても気づけないため。
 *
 * 定格出力は旧形も代替も持たない（12c の MR-J4 の生産終了品と同じ扱い）。追記7 で容量の窓に入れると決まったのは
 * MR-J3・MR-J4 の汎用インタフェースの型式で、MR-JN は入っていないため。持たないので、候補は後継だけになる。
 * 派生機種（表の注 *1）は形名が表に無いので登録しない。形名の書き写しは 11 と同じく両向きで見て、
 * 登録の側に表に無い MR-JN が混ざったら NG にする。
 */
const MRJN_TO_MRJ5 = [
  ['MR-JN-10A', 'MR-J5-10A', false], ['MR-JN-10A1', 'MR-J5-10A', true], ['MR-JN-20A', 'MR-J5-20A', false],
  ['MR-JN-20A1', 'MR-J5-20A', true], ['MR-JN-40A', 'MR-J5-40A', false],
];
{
  const models = MRJN_TO_MRJ5.map((r) => r[0]);
  const have = devicesOf('servo').filter((d) => /^MR-JN/.test(d.model)).map((d) => d.model);
  // 欠けた型式は successorProblems が「登録されていない」と言うので、ここでは登録のあるものだけを見る（undefined で例外にしない）
  const present = MRJN_TO_MRJ5.filter(([m]) => sByModel.has(m));
  const bad = [...successorProblems(MRJN_TO_MRJ5), ...have.filter((m) => !models.includes(m)).map((m) => `${m}: 表に無い`),
    ...present.filter(([m]) => computeCompatibles(sByModel.get(m), scat).length !== 1
      || Object.keys(sByModel.get(m).specs ?? {}).length).map((r) => `${r[0]}: 仕様を持つか、候補が後継だけでない`)];
  check(`三菱 MR-JN の生産中止品 ${models.length} 件（No.26-06 付1 の表の全行）は表と両向きで一致し、後継は表の「代替機種形名例」の MR-J5。仕様を持たず、候補はその後継ちょうど1件`,
    models.length === 5 && have.length === 5 && bad.length === 0, bad.slice(0, 5).join(' / '));

  /**
   * note は、表の欄名（代替機種形名例）と、資料の時期（受注生産移行・受注締切・生産終了・修理受付終了）を言う。
   * CE マーキングの文は、生産切換えの予定（2027年7月以降、機種により前後）と流通段階での混在も言う。
   * 片方だけだと、2027年4月以降の受注品が必ず CE 無しと読める。
   * MR-CM08K1 の注（*2）は表で (*2) の付いた行だけに書く。付いていない行に書くと、200V の品を 100V で動かす案内に読める。
   */
  const NOTE_WORDS = ['No.26-06', '代替機種形名例', '受注生産移行 2027年3月末日', '受注締切 2028年3月末日', '生産終了 2029年3月末日', '修理受付終了 2036年3月末日',
    'CE マーキング無し', '生産切換えは2027年7月以降の予定', '流通段階で混在する可能性', '派生機種'];
  const star2 = MRJN_TO_MRJ5.filter((r) => r[2]);
  const noteBad = MRJN_TO_MRJ5.filter(([m, to, hasStar2]) => {
    const note = sByModel.get(m)?.note;
    if (typeof note !== 'string') return true;
    return !NOTE_WORDS.every((w) => note.includes(w)) || !note.includes(to)
      || hasStar2 !== note.includes('シンプルコンバータ MR-CM08K1');
  }).map(([m]) => (sByModel.has(m) ? m : `${m}: 登録されていない`));
  check(`三菱 MR-JN ${MRJN_TO_MRJ5.length} 件の note に、表の欄名「代替機種形名例」と代替の形名、受注生産移行・受注締切・生産終了・修理受付終了の時期、CE マーキングの扱い（生産切換えの予定・流通段階の混在を含む）、派生機種を登録していないことがある。単相AC 100V で動かすのに要る MR-CM08K1 は、表で (*2) の付いた ${star2.length} 件だけの note にある`,
    star2.length === 2 && noteBad.length === 0, noteBad.join(' / '));
}

/* ---- 13. サーボの窓の候補と注意書き（D120 追記7） ---- */

/**
 * 基準機と候補の全部の組を、カードを作るのと同じ値（`computeCompatibles` の戻り値）で見る。
 * 後継かどうかは `isSuccessor` ではなく 11・12・12b・12c・12d の表で決める：`isSuccessor` が壊れて全部の候補が後継扱いになると、
 * 注意書きが全部消えるのに「後継以外には必ず出る」は対象0件で通ってしまうため。
 */
const MAKER_PAIRS = new Map([...MRJ3_TO_MRJ4, ...MRJ3_REST_TO_MRJ4, ...MRJ2S_TO_MRJ4, ...MRJ2_TO_MRJ4, ...MRJ4_TO_MRJ5, ...MRJN_TO_MRJ5].map(([from, to]) => [from, to]));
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
 * 定格出力を持たない MR-J4 の生産終了品・MR-JN と MR-J5 の組は、窓に入らないので逆向きに出ない（12c・12d）。
 */
const REVERSE_PAIRS = MAKER_PAIRS.size - MRJ4_TO_MRJ5.length - MRJN_TO_MRJ5.length;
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
 * 電圧クラスを確かめていない旧形は、12c の表の -GF・-GF-RJ 以外（-RJ010・100V 級）と、12d の MR-JN だけ。その後継の組は比べられないので外す。
 * 「電圧クラスが無ければ外す」にしないのは、ほかの系列で登録が抜けたときに黙って通さないため。窓の候補は必ず比べる。
 */
const VOLT_UNREAD = new Set([...MRJ4_TO_MRJ5.map((r) => r[0]).filter((m) => !/GF4?(-RJ)?$/.test(m)), ...MRJN_TO_MRJ5.map((r) => r[0])]);
const voltUnread = designatedEdges.filter((e) => VOLT_UNREAD.has(e.m.model) && !('voltClass' in e.m.specs));
const crossVolt = servoEdges.filter((e) => !voltUnread.includes(e) && (!e.m.specs.voltClass || e.m.specs.voltClass !== e.c.specs.voltClass));
const servoIdsOf = new Map(devicesOf('servo').map((m) => [m.id, new Set(computeCompatibles(m, scat).map((c) => c.id))]));
const servoAsym = windowEdges.filter((e) => !servoIdsOf.get(e.c.id)?.has(e.m.id));
check(`サーボの候補（${servoEdges.length} 組。うち旧形の電圧クラスが未登録で比べられない後継 ${voltUnread.length} 組を除く）は電圧クラスが同じで、窓の候補の関係が対称（A→B なら B→A。後継品リンクを除く）`,
  servoEdges.length > 0 && VOLT_UNREAD.size > 0 && voltUnread.length === VOLT_UNREAD.size && crossVolt.length === 0 && servoAsym.length === 0,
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
  // 生産終了品（代替機種）の表のうち、派生形名（CX・SA・KP・FN。2026-12-19 に読んだ。D120 追記19）
  derived: [
  'SD-N11CX→SD-T12BC', 'SD-N12CX→SD-T12BC', 'SD-N21CX→SD-T21BC', 'SD-N35CX→SD-T35BC', 'S-2xN10CX→S-2xT10BC',
  'S-2xN11CX→S-2xT12BC', 'S-2xN18CX→S-2xT20BC', 'S-2xN20CX→S-2xT21BC', 'S-2xN21CX→S-2xT21BC', 'S-2xN25CX→S-2xT25BC',
  'S-2xN28CX→S-2xT32BC', 'S-2xN35CX→S-2xT35BC', 'S-2xN50CX→S-2xT50', 'S-2xN65CX→S-2xT65CW', 'S-2xN10SA→S-2xT10SA',
  'S-2xN11SA→S-2xT12SA', 'S-2xN18SA→S-2xT20SA', 'S-2xN20SA→S-2xT21SA', 'S-2xN21SA→S-2xT21SA', 'S-2xN25SA→S-2xT25SA',
  'S-2xN28SA→S-2xT32SA', 'S-2xN35SA→S-2xT35SA', 'S-2xN10CXSA→S-2xT10BCSA', 'S-2xN11CXSA→S-2xT12BCSA',
  'S-2xN18CXSA→S-2xT20BCSA', 'S-2xN20CXSA→S-2xT21BCSA', 'S-2xN21CXSA→S-2xT21BCSA', 'S-2xN25CXSA→S-2xT25BCSA',
  'S-2xN28CXSA→S-2xT32BCSA', 'S-2xN35CXSA→S-2xT35BCSA', 'SD-2xN11CX→SD-2xT12BC', 'SD-2xN21CX→SD-2xT21BC',
  'SD-2xN35CX→SD-2xT35BC', 'SL-N21CX→SL-T21BC', 'SL-N35CX→SL-T35BC', 'SLD-N21CX→SLD-T21BC', 'SLD-N35CX→SLD-T35BC',
  'SL-N21FN→SL-T21FN', 'SL-N50FN→SL-T50FN', 'SL-N80FN→SL-T80FN', 'SL-N95FN→SL-T100FN', 'SLD-N21FN→SLD-T21FN',
  'SLD-N50FN→SLD-T50FN', 'SLD-N80FN→SLD-T80FN', 'SLD-N95FN→SLD-T100FN', 'MSOD-N11KP→MSOD-T12KP',
  'MSOD-N12KP→MSOD-T12KP', 'MSOD-N21KP→MSOD-T21KP', 'MSOD-N35KP→MSOD-T35KP', 'MSOD-N50KP→MSOD-T50KP',
  'MSOD-N65KP→MSOD-T65KP', 'MSOD-N80KP→MSOD-T80KP', 'MSOD-N95KP→MSOD-T100KP', 'MSOD-N11CX→MSOD-T12BC',
  'MSOD-N12CX→MSOD-T12BC', 'MSOD-N21CX→MSOD-T21BC', 'MSOD-N35CX→MSOD-T35BC', 'MSOD-N11CXKP→MSOD-T12BCKP',
  'MSOD-N12CXKP→MSOD-T12BCKP', 'MSOD-N21CXKP→MSOD-T21BCKP', 'MSOD-N35CXKP→MSOD-T35BCKP', 'MSO-2xN10KP→MSO-2xT10KP',
  'MSO-2xN11KP→MSO-2xT12KP', 'MSO-2xN18KP→MSO-2xT20KP', 'MSO-2xN20KP→MSO-2xT20KP', 'MSO-2xN21KP→MSO-2xT21KP',
  'MSO-2xN25KP→MSO-2xT25KP', 'MSO-2xN35KP→MSO-2xT35KP', 'MSO-2xN50KP→MSO-2xT50KP', 'MSO-2xN65KP→MSO-2xT65KP',
  'MSO-2xN80KP→MSO-2xT80KP', 'MSO-2xN95KP→MSO-2xT100KP', 'MSO-2xN10SA→MSO-2xT10SA', 'MSO-2xN11SA→MSO-2xT12SA',
  'MSO-2xN18SA→MSO-2xT20SA', 'MSO-2xN20SA→MSO-2xT20SA', 'MSO-2xN21SA→MSO-2xT21SA', 'MSO-2xN25SA→MSO-2xT25SA',
  'MSO-2xN35SA→MSO-2xT35SA', 'MSO-2xN10KPSA→MSO-2xT10KPSA', 'MSO-2xN11KPSA→MSO-2xT12KPSA',
  'MSO-2xN18KPSA→MSO-2xT20KPSA', 'MSO-2xN20KPSA→MSO-2xT20KPSA', 'MSO-2xN21KPSA→MSO-2xT21KPSA',
  'MSO-2xN25KPSA→MSO-2xT25KPSA', 'MSO-2xN35KPSA→MSO-2xT35KPSA', 'MSO-2xN10CX→MSO-2xT10BC', 'MSO-2xN11CX→MSO-2xT12BC',
  'MSO-2xN18CX→MSO-2xT20BC', 'MSO-2xN20CX→MSO-2xT20BC', 'MSO-2xN21CX→MSO-2xT21BC', 'MSO-2xN25CX→MSO-2xT25BC',
  'MSO-2xN35CX→MSO-2xT35BC', 'MSO-2xN50CX→MSO-2xT50', 'MSO-2xN65CX→MSO-2xT65CW', 'MSO-2xN10CXSA→MSO-2xT10BCSA',
  'MSO-2xN11CXSA→MSO-2xT12BCSA', 'MSO-2xN18CXSA→MSO-2xT20BCSA', 'MSO-2xN20CXSA→MSO-2xT20BCSA',
  'MSO-2xN21CXSA→MSO-2xT21BCSA', 'MSO-2xN25CXSA→MSO-2xT25BCSA', 'MSO-2xN35CXSA→MSO-2xT35BCSA',
  'MSO-2xN10CXKP→MSO-2xT10BCKP', 'MSO-2xN11CXKP→MSO-2xT12BCKP', 'MSO-2xN18CXKP→MSO-2xT20BCKP',
  'MSO-2xN20CXKP→MSO-2xT20BCKP', 'MSO-2xN21CXKP→MSO-2xT21BCKP', 'MSO-2xN25CXKP→MSO-2xT25BCKP',
  'MSO-2xN35CXKP→MSO-2xT35BCKP', 'MSO-2xN50CXKP→MSO-2xT50BCKP', 'MSO-2xN65CXKP→MSO-2xT65CWKP',
  'MSO-2xN10CXKPSA→MSO-2xT10BCKPSA', 'MSO-2xN11CXKPSA→MSO-2xT12BCKPSA', 'MSO-2xN18CXKPSA→MSO-2xT20BCKPSA',
  'MSO-2xN20CXKPSA→MSO-2xT20BCKPSA', 'MSO-2xN21CXKPSA→MSO-2xT21BCKPSA', 'MSO-2xN25CXKPSA→MSO-2xT25BCKPSA',
  'MSO-2xN35CXKPSA→MSO-2xT35BCKPSA', 'MSOD-2xN11KP→MSOD-2xT12KP', 'MSOD-2xN21KP→MSOD-2xT21KP',
  'MSOD-2xN35KP→MSOD-2xT35KP', 'MSOD-2xN50KP→MSOD-2xT50KP', 'MSOD-2xN65KP→MSOD-2xT65KP', 'MSOD-2xN80KP→MSOD-2xT80KP',
  'MSOD-2xN95KP→MSOD-2xT100KP', 'MSOD-2xN11CX→MSOD-2xT12BC', 'MSOD-2xN21CX→MSOD-2xT21BC', 'MSOD-2xN35CX→MSOD-2xT35BC',
  'MSOD-2xN11CXKP→MSOD-2xT12BCKP', 'MSOD-2xN21CXKP→MSOD-2xT21BCKP', 'MSOD-2xN35CXKP→MSOD-2xT35BCKP',
  'MSOL-N21KP→MSOL-T21KP', 'MSOL-N35KP→MSOL-T35KP', 'MSOL-N50KP→MSOL-T50KP', 'MSOL-N65KP→MSOL-T65KP',
  'MSOL-N80KP→MSOL-T80KP', 'MSOL-N95KP→MSOL-T100KP', 'MSOL-N21CX→MSOL-T21BC', 'MSOL-N35CX→MSOL-T35BC',
  'MSOL-N21CXKP→MSOL-T21BCKP', 'MSOL-N35CXKP→MSOL-T35BCKP', 'MSOLD-N21KP→MSOLD-T21KP', 'MSOLD-N35KP→MSOLD-T35KP',
  'MSOLD-N50KP→MSOLD-T50KP', 'MSOLD-N65KP→MSOLD-T65KP', 'MSOLD-N80KP→MSOLD-T80KP', 'MSOLD-N95KP→MSOLD-T100KP',
  'MSOLD-N21CX→MSOLD-T21BC', 'MSOLD-N35CX→MSOLD-T35BC', 'MSOLD-N21CXKP→MSOLD-T21BCKP', 'MSOLD-N35CXKP→MSOLD-T35BCKP',
  ],
  // 旧機種情報の表（製品カテゴリ「機械ラッチ式電磁接触器」。2026-12-19 に読んだ）。表は「SL(D)-A21｜SL(D)-K21｜SL-T21 SLD-T21」の
  // まとめ書きで、SL-A21 → SL-T21、SLD-A21 → SLD-T21 の2型式と読む（D120 追記20）
  oldLatch: [
  'SL-A21→SL-T21', 'SLD-A21→SLD-T21', 'SL-K21→SL-T21', 'SLD-K21→SLD-T21', 'SL-K35→SL-T35', 'SLD-K35→SLD-T35',
  'SL-A50→SL-T50', 'SLD-A50→SLD-T50', 'SL-K50→SL-T50', 'SLD-K50→SLD-T50', 'SL-A60→SL-T65', 'SLD-A60→SLD-T65',
  'SL-K65→SL-T65', 'SLD-K65→SLD-T65', 'SL-A80→SL-T80', 'SLD-A80→SLD-T80', 'SL-K80→SL-T80', 'SLD-K80→SLD-T80',
  'SL-K95→SL-T100', 'SLD-K95→SLD-T100', 'SL-A100→SL-N125', 'SLD-A100→SLD-N125', 'SL-K100→SL-N125', 'SLD-K100→SLD-N125',
  'SL-A120→SL-N125', 'SLD-A120→SLD-N125', 'SL-K125→SL-N125', 'SLD-K125→SLD-N125', 'SL-A150→SL-N150',
  'SLD-A150→SLD-N150', 'SL-K150→SL-N150', 'SLD-K150→SLD-N150', 'SL-A220→SL-N220', 'SLD-A220→SLD-N220',
  'SL-K220→SL-N220', 'SLD-K220→SLD-N220', 'SL-A300→SL-N300', 'SLD-A300→SLD-N300', 'SL-K300→SL-N300',
  'SLD-K300→SLD-N300', 'SL-A400→SL-N400', 'SLD-A400→SLD-N400', 'SL-K400→SL-N400', 'SLD-K400→SLD-N400',
  'SL-A401→SL-N400', 'SLD-A401→SLD-N400', 'SL-A600→SL-N600AB', 'SLD-A600→SLD-N600AB', 'SL-K600→SL-N600AB',
  'SLD-K600→SLD-N600AB', 'SL-K800→SL-N800AB', 'SLD-K800→SLD-N800AB', 'SL-2xA21→SL-2xT21', 'SLD-2xA21→SLD-2xT21',
  'SL-2xK21→SL-2xT21', 'SLD-2xK21→SLD-2xT21', 'SL-2xK35→SL-2xT35', 'SLD-2xK35→SLD-2xT35', 'SL-2xA50→SL-2xT50',
  'SLD-2xA50→SLD-2xT50', 'SL-2xK50→SL-2xT50', 'SLD-2xK50→SLD-2xT50', 'SL-2xA60→SL-2xT65', 'SLD-2xA60→SLD-2xT65',
  'SL-2xK65→SL-2xT65', 'SLD-2xK65→SLD-2xT65', 'SL-2xA80→SL-2xT80', 'SLD-2xA80→SLD-2xT80', 'SL-2xK80→SL-2xT80',
  'SLD-2xK80→SLD-2xT80', 'SL-2xK95→SL-2xT100', 'SLD-2xK95→SLD-2xT100',
  ],
  // セールスとサービス 053A（S/SL(D)-F 形 分電盤用電磁接触器 生産終了のお知らせ。2026-12-28 に読んだ。D120 順番表49）の
  // 4・5・8 の表。表は「生産終了品 SL-F35｜SLD-F35｜代替品 SL-T35｜SLD-T35」と列を並べるので、列の順に対にする（追記20 と同じ読み方）
  ss053a: [
  'SL-F35→SL-T35', 'SLD-F35→SLD-T35', 'SL-F50→SL-T50', 'SLD-F50→SLD-T50', 'SL-F35FN→SL-T50FN', 'SLD-F35FN→SLD-T50FN',
  ],
  // セールスとサービス 990101 p.1「５．」の表（二種耐熱形。2026-12-29 に読んだ。D120 順番表42）。表は「SL-(2×)N21FN｜SL-(2×)K21FN」の
  // まとめ書きで、追記20 と同じく2型式と読む。可逆式（2x）の代替は仕様が公式に無いので下の MIT_VARIANT_NO_SUCCESSOR にある。
  // 代替の SL-N21FN・SLD-N21FN は、上の derived で自身も生産終了の旧形（後継 SL-T21FN・SLD-T21FN）なので、代替の検査では連鎖として扱う
  ss990101: [
  'SL-K21FN→SL-N21FN', 'SLD-K21FN→SLD-N21FN',
  ],
  // セールスとサービス 91A（高感度コンタクタ 生産中止に関するお知らせ。2026-12-31 に読んだ。D120 順番表65）の「4.代替機種」の表。
  // 表の綴りは「SD-2XT20」で、data は登録済みの可逆式（SD-2xT21 など）と仕様から探すの形名に合わせて 2x と綴る
  ss091a: [
  'SD-Q19→SD-T20', 'SD-QR19→SD-2xT20', 'MSOD-Q19→MSOD-T20', 'MSOD-QR19→MSOD-2xT20',
  ],
};
/**
 * 上の宣言と同じ表のうち、代替の仕様が公式の「仕様から探す」に無い行。代替を登録しないので後継も候補も無く、note に代替の形名だけを書く（D120 本文）。
 * 中身は可逆式と機械ラッチ式の両方にわたる（旧機種情報の機械ラッチ式の表の 2x の行と、990101 の可逆式の行）ので、
 * 名前は 14 の総称（VARIANT）にしている。機械ラッチ式だけの名前にすると、機械ラッチ式でない可逆式の S-2xA35FK・S-2xK21FN が
 * 入っていることが名前から読めず、機械ラッチ式の注意（引外しコイル）を当てる検査を書く人を誤らせる。
 * 矢印の先は note に書いてあるべき形名。代替が後から登録されたら、ここに残っていると落ちるので、上の一覧へ移す。
 */
const MIT_VARIANT_NO_SUCCESSOR = [
  'SL-2xA100→SL-2xN125', 'SLD-2xA100→SLD-2xN125', 'SL-2xK100→SL-2xN125', 'SLD-2xK100→SLD-2xN125',
  'SL-2xA120→SL-2xN125', 'SLD-2xA120→SLD-2xN125', 'SL-2xK125→SL-2xN125', 'SLD-2xK125→SLD-2xN125',
  'SL-2xA150→SL-2xN150', 'SLD-2xA150→SLD-2xN150', 'SL-2xK150→SL-2xN150', 'SLD-2xK150→SLD-2xN150',
  'SL-2xA220→SL-2xN220', 'SLD-2xA220→SLD-2xN220', 'SL-2xK220→SL-2xN220', 'SLD-2xK220→SLD-2xN220',
  'SL-2xA300→SL-2xN300', 'SLD-2xA300→SLD-2xN300', 'SL-2xK300→SL-2xN300', 'SLD-2xK300→SLD-2xN300',
  'SL-2xA400→SL-2xN400', 'SLD-2xA400→SLD-2xN400', 'SL-2xK400→SL-2xN400', 'SLD-2xK400→SLD-2xN400',
  'SL-2xA401→SL-2xN400', 'SLD-2xA401→SLD-2xN400', 'SL-2xA600→SL-2xN600AB', 'SLD-2xA600→SLD-2xN600AB',
  'SL-2xK600→SL-2xN600AB', 'SLD-2xK600→SLD-2xN600AB', 'SL-2xK800→SL-2xN800AB', 'SLD-2xK800→SLD-2xN800AB',
  // セールスとサービス 990101 の可逆式（一種耐熱形 4.1 の表と、二種耐熱形「５．」の表のまとめ書き）。代替の仕様ページが
  // 「仕様から探す」に無く（エラーページ）、生産終了品の表・旧機種情報の表にも行が無い（2026-12-29 に確かめた。D120 順番表42）
  'S-2xA35FK→S-2xN35FK', 'S-2xK21FN→S-2xN21FN', 'SL-2xK21FN→SL-2xN21FN', 'SLD-2xK21FN→SLD-2xN21FN',
].map((p) => p.split('→'));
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
const variantNoSucc = new Map(MIT_VARIANT_NO_SUCCESSOR);
const variantUndeclared = variants.filter((d) => !variantOld.has(d.model) && !variantNew.has(d.model) && !variantNoSucc.has(d.model)).map((d) => d.model);
check(`三菱の可逆式・直流操作形・機械ラッチ式の旧形 ${variantPairs.length} 件は生産終了で、後継はメーカーの表の代替。候補は後継ちょうど1件。表に無い型式は登録されていない（D120 順番表7・9）`,
  variantPairs.length > 0 && variantOld.size === variantPairs.length && variantBad.length === 0 && variantUndeclared.length === 0,
  [...variantBad, ...variantUndeclared.map((m) => `${m} は宣言に無い`)].join(' / '));

const noSuccBad = MIT_VARIANT_NO_SUCCESSOR.filter(([from, to]) => {
  const d = magnetByModel.get(from);
  return !d || d.discontinued !== true || 'successorId' in d || magnetByModel.has(to)
    || !d.note.includes(`代替の ${to} は`) || computeCompatibles(d, getCategory(d.category)).length !== 0;
}).map((p) => p.join('→'));
check(`三菱の可逆式・機械ラッチ式の旧形 ${MIT_VARIANT_NO_SUCCESSOR.length} 件は、代替の仕様が公式に見つからないので後継を持たず、note に代替の形名を書く。候補は0件（D120 追記20）`,
  noSuccBad.length === 0 && variantNoSucc.size === MIT_VARIANT_NO_SUCCESSOR.length, noSuccBad.join(' / '));

/**
 * 代替のうち、自身も旧形として上の宣言にある型式（990101 の代替 SL-N21FN → SL-T21FN のような連鎖）。
 * 旧形の側の検査（後継が表の代替・候補は後継1件）を通っているので、「生産終了の印を持たない」は当てない。
 * 連鎖になってよい型式をここに書き写すのは、data から作ると、宣言の写し違いで代替が旧形の一覧に紛れたときに
 * 黙って検査の外へ出るため（宣言の書き換えで連鎖が増えたら落ちる）。
 */
const VARIANT_CHAIN = ['SL-N21FN', 'SLD-N21FN'];
const variantChain = [...variantNew].filter((m) => variantOld.has(m));
const variantNewBad = [...variantNew].filter((m) => !variantOld.has(m)).filter((m) => {
  const d = magnetByModel.get(m);
  return !d || 'discontinued' in d || 'successorId' in d || computeCompatibles(d, getCategory(d.category)).length !== 0;
});
check(`三菱の可逆式・直流操作形・機械ラッチ式の代替 ${variantNew.size - variantChain.length} 件は生産終了の印・後継を持たず、候補0件（特長ページで発売中か、生産終了品の表に行が無い）。`
  + `自身も旧形として宣言にある代替は ${VARIANT_CHAIN.join('・')} だけ（990101 の新形。D120 順番表42）`,
  variantNew.size > variantChain.length && variantNewBad.length === 0
    && variantChain.length === VARIANT_CHAIN.length && VARIANT_CHAIN.every((m) => variantChain.includes(m)),
  [...variantNewBad, ...variantChain.filter((m) => !VARIANT_CHAIN.includes(m)).map((m) => `${m} は連鎖の宣言に無い`)].join(' / '));

/**
 * 形名が isVariantModel に当たらない旧形で、表の代替が可逆式（-2x）の行。054 の S-UR12 形（民生用の可逆式）は形名に 2x を
 * 持たないので上の宣言の外にあり、後継・定格・note の検査は 17e が受け持つ。ここに書くのは、下の「後継として以外は候補に出ない」で
 * この組を後継として数えるため。data の successorId から作らないのは、上の宣言と同じく、書き換えを表との食い違いとして落とすため。
 */
const MIT_VARIANT_AS_SUCCESSOR = new Map([
  'S-UR12→S-2xN11', 'S-UR12RM→S-2xN11', 'S-UR1222→S-2xN11', 'S-UR1222RM→S-2xN11',
].map((p) => p.split('→')));
/**
 * 接触器・電磁開閉器の gate が比べるのは定格使用電流と適用モータ容量だけで、可逆式か・操作電源が直流か・
 * 機械ラッチ式かを見ない。この型式に定格を持たせると、非可逆・交流操作の S-T21 の候補に S-2xT21・SD-T21 が
 * 並び、操作電源や配線の違う機器を勧める。区別する条件を作るまで、定格は note にだけ書く。
 * ほかの全型式の候補に出ないことまで見るのは、別の条件が足されて混ざったときにも落とすため。
 * 054 の S-UR12 系4件（形名に 2x の無い可逆式）はこの件数に入らず、定格・note・候補の検査は 17e が受け持つ。
 */
const variantSpecBad = variants.filter((d) => 'ratedCurrentA' in (d.specs ?? {}) || 'ratedPowerKW' in (d.specs ?? {})).map((d) => d.model);
const variantLeaks = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => isVariantModel(c) && variantOld.get(m.model) !== c.model
    && !(MIT_VARIANT_AS_SUCCESSOR.get(m.model) === c.model && m.successorId === c.id && c.isSuccessor))
  .map((c) => `${m.model} に ${c.model}`));
check(`三菱の可逆式・直流操作形・機械ラッチ式 ${variants.length} 件は定格を仕様欄に持たず、後継として以外はどの型式の候補にも出ない（非可逆・交流操作と混ぜない）`,
  // 連鎖の代替（VARIANT_CHAIN）は旧形と代替の両方に入るので、二重に数えないよう引く
  variants.length === variantOld.size + variantNew.size - variantChain.length + variantNoSucc.size && variantSpecBad.length === 0 && variantLeaks.length === 0,
  `${variants.length} 件 / 定格を持つ: ${variantSpecBad.join(' ')} / 候補に出た: ${variantLeaks.slice(0, 10).join(' / ')}`);

/** 違いは使用時の注意として note に書く（追記4）。1件でも抜けると、後継のカードだけを見て手配できてしまう。 */
/**
 * 可逆式かは形名の -2x で見るが、91A の SD-QR19・MSOD-QR19 のように形名に 2x を持たない可逆式の旧形がある。
 * 形名だけで見るとその note の注意が検査から漏れるので、表の代替が可逆式（-2x）の旧形も可逆式として扱う。
 */
const isReversible = (d) => d.model.includes('-2x') || (variantOld.get(d.model) ?? '').includes('-2x');
const variantNoteBad = variants.filter((d) => {
  const head = d.model.split('-')[0];
  const latch = /^(?:SL|MSOL|SHL)D?$/.test(head);
  return (isReversible(d) && !/可逆式。.*インタロックと、主回路・操作回路の配線を確かめて/.test(d.note ?? ''))
    || (latch && !/投入コイルと引外しコイルの両方の電圧と、引外しの配線を確かめて/.test(d.note ?? ''))
    || (!latch && /D$/.test(head) && !/操作電源が直流であることと、その電圧を確かめて/.test(d.note ?? ''));
}).map((d) => d.model);
check(`三菱の可逆式（形名に 2x の無い可逆式の旧形 ${variants.filter((d) => isReversible(d) && !d.model.includes('-2x')).map((d) => d.model).join('・') || 'なし'} を含む）の note はインタロックと配線、直流操作形は操作電源が直流であること、機械ラッチ式は引外しコイルの確認を言う（D120 追記4）`,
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

/* ---- 16. ケースカバー付・押しボタン付の電磁開閉器（D120 追記16） ---- */

/**
 * 同じ値どうしだけを比べる。片方だけが項目を持つ組を出すと、ケースの付いた開閉器の代わりに、
 * 電流の近いケースの無い開閉器が並ぶ（12A の FW-0C なら 11A・13A の開閉器がすべて窓に入る）。
 * 窓に入る相手が実在することまで見るのは、電流で外れているだけなのに「分けた」と PASS しないため。
 */
const starters = devicesOf('starter');
const starterCat = getCategory('starter');
const enclosureOf = (d) => d.specs?.enclosure ?? null;
const enclosedStarters = starters.filter((d) => enclosureOf(d) !== null);
const enclosurePairs = starters.flatMap((m) => computeCompatibles(m, starterCat).map((c) => [m, c]));
const enclosureMixed = enclosurePairs.filter(([m, c]) => !c.isSuccessor && enclosureOf(m) !== enclosureOf(c)).map(([m, c]) => `${m.model} に ${c.model}`);
const inWindowWithout = starters.filter((d) => enclosureOf(d) === null && Math.abs((d.specs?.ratedCurrentA ?? Infinity) - 12) <= 1);
const enclosureKept = enclosurePairs.filter(([m, c]) => !c.isSuccessor && enclosureOf(m) !== null && enclosureOf(m) === enclosureOf(c));
check(`ケース・押しボタンの有無を持つ電磁開閉器 ${enclosedStarters.length} 件は、後継以外では同じ値の型式とだけ候補になる（電流の近い、項目の無い電磁開閉器 ${inWindowWithout.length} 件は混ざらない。同じ値の組は ${enclosureKept.length} 組出る。D120 追記16）`,
  enclosedStarters.length > 0 && inWindowWithout.length > 0 && enclosureKept.length > 0 && enclosureMixed.length === 0, enclosureMixed.slice(0, 5).join(' / '));

/** 後継は有無が違っても通す。メーカー公表の後継まで落とすと、替える先が1件も出なくなる。登録に無い組なので写しを作って見る。 */
const enclosureBase = enclosedStarters[0];
const enclosureSucc = enclosureBase && store.byId.get(enclosureBase.successorId);
check('電磁開閉器の後継は、ケース・押しボタンの有無が違っても gate を通り、後継でなければ通らない（D120 追記16）',
  !!enclosureSucc
    && starterCat.gate({ ...enclosureSucc, specs: { ratedCurrentA: 13 } }, enclosureBase) === true
    && starterCat.gate({ ...enclosureSucc, id: 'X', specs: { ratedCurrentA: 13 } }, enclosureBase) === false
    && starterCat.gate(enclosureBase, { ...enclosureSucc, specs: { ratedCurrentA: 13 } }) === false);

/* ---- 17. 三菱の派生形名（CX・SA・KP・FN・DL・KG・SR・FS・KF・主b接点。D120 追記19） ---- */

/**
 * 生産終了品（代替機種）の表（2026-12-19 に読んだ）の行を書き写す。可逆式・直流操作形・機械ラッチ式の派生形名は 14 の
 * `derived` にある。data から作らないのは 14 と同じ理由。代替品の欄に2形名並ぶ行（S-N80DL・S-N25SA・S-N25CXSA・S-N80FN）は、
 * 定格使用電流が既設品に近い1つ目だけを書く（追記1）。
 */
const MIT_DERIVED_PAIRS = [
  'S-N12DL→S-T12DL', 'S-N21DL→S-T21DL', 'S-N35DL→S-T35DL', 'S-N50DL→S-T50DL', 'S-N65DL→S-T65DL', 'S-N80DL→S-T80DL',
  'S-N95DL→S-T100DL', 'S-N10SA→S-T10SA', 'S-N11SA→S-T12SA', 'S-N12SA→S-T12SA', 'S-N18SA→S-T20SA', 'S-N20SA→S-T21SA',
  'S-N21SA→S-T21SA', 'S-N25SA→S-T25SA', 'S-N28SA→S-T32SA', 'S-N35SA→S-T35SA', 'S-N38SA→S-N38', 'S-N48SA→S-N48',
  'S-N10CXSA→S-T10BCSA', 'S-N11CXSA→S-T12BCSA', 'S-N12CXSA→S-T12BCSA', 'S-N18CXSA→S-T20BCSA', 'S-N20CXSA→S-T21BCSA',
  'S-N21CXSA→S-T21BCSA', 'S-N25CXSA→S-T25BCSA', 'S-N28CXSA→S-T32BCSA', 'S-N35CXSA→S-T35BCSA', 'S-N38CXSA→S-N38CX',
  'S-N48CXSA→S-N48CX', 'B-N20→B-T21', 'BD-N20→BD-T21', 'S-N11KG→S-T20', 'S-N20KG→S-T25', 'S-N21KG→S-T25',
  'S-N25KG→S-T35', 'S-N35KG→S-T50', 'S-N50KG→S-T65', 'S-N65KG→S-T80', 'S-N80KG→S-T100', 'S-N11CXKG→S-T20BC',
  'S-N20CXKG→S-T25BC', 'S-N21CXKG→S-T25BC', 'S-N25CXKG→S-T35BC', 'S-N35CXKG→S-T50BC', 'S-N11FN→S-T12FN',
  'S-N21FN→S-T21FN', 'S-N35FN→S-T35FN', 'S-N50FN→S-T50FN', 'S-N80FN→S-T80FN', 'S-N95FN→S-T100FN',
  'MSO-N11KP→MSO-T12KP', 'MSO-N12KP→MSO-T12KP', 'MSO-N18KP→MSO-T20KP', 'MSO-N20KP→MSO-T20KP', 'MSO-N21KP→MSO-T21KP',
  'MSO-N25KP→MSO-T25KP', 'MSO-N35KP→MSO-T35KP', 'MSO-N50KP→MSO-T50KP', 'MSO-N65KP→MSO-T65KP', 'MSO-N80KP→MSO-T80KP',
  'MSO-N95KP→MSO-T100KP', 'MSO-N10SA→MSO-T10SA', 'MSO-N11SA→MSO-T12SA', 'MSO-N12SA→MSO-T12SA', 'MSO-N18SA→MSO-T20SA',
  'MSO-N20SA→MSO-T20SA', 'MSO-N21SA→MSO-T21SA', 'MSO-N25SA→MSO-T25SA', 'MSO-N35SA→MSO-T35SA',
  'MSO-N10KPSA→MSO-T10KPSA', 'MSO-N11KPSA→MSO-T12KPSA', 'MSO-N12KPSA→MSO-T12KPSA', 'MSO-N18KPSA→MSO-T20KPSA',
  'MSO-N20KPSA→MSO-T20KPSA', 'MSO-N21KPSA→MSO-T21KPSA', 'MSO-N25KPSA→MSO-T25KPSA', 'MSO-N35KPSA→MSO-T35KPSA',
  'MSO-N10CX→MSO-T10BC', 'MSO-N11CX→MSO-T12BC', 'MSO-N12CX→MSO-T12BC', 'MSO-N18CX→MSO-T20BC', 'MSO-N20CX→MSO-T20BC',
  'MSO-N21CX→MSO-T21BC', 'MSO-N25CX→MSO-T25BC', 'MSO-N35CX→MSO-T35BC', 'MSO-N50CX→MSO-T50', 'MSO-N65CX→MSO-T65CW',
  'MSO-N10CXKP→MSO-T10BCKP', 'MSO-N11CXKP→MSO-T12BCKP', 'MSO-N12CXKP→MSO-T12BCKP', 'MSO-N18CXKP→MSO-T20BCKP',
  'MSO-N20CXKP→MSO-T20BCKP', 'MSO-N21CXKP→MSO-T21BCKP', 'MSO-N25CXKP→MSO-T25BCKP', 'MSO-N35CXKP→MSO-T35BCKP',
  'MSO-N50CXKP→MSO-T50KP', 'MSO-N65CXKP→MSO-T65CWKP', 'MSO-N10CXSA→MSO-T10BCSA', 'MSO-N11CXSA→MSO-T12BCSA',
  'MSO-N12CXSA→MSO-T12BCSA', 'MSO-N18CXSA→MSO-T20BCSA', 'MSO-N20CXSA→MSO-T20BCSA', 'MSO-N21CXSA→MSO-T21BCSA',
  'MSO-N25CXSA→MSO-T25BCSA', 'MSO-N35CXSA→MSO-T35BCSA', 'MSO-N10CXKPSA→MSO-T10BCKPSA', 'MSO-N11CXKPSA→MSO-T12BCKPSA',
  'MSO-N12CXKPSA→MSO-T12BCKPSA', 'MSO-N18CXKPSA→MSO-T20BCKPSA', 'MSO-N20CXKPSA→MSO-T20BCKPSA',
  'MSO-N21CXKPSA→MSO-T21BCKPSA', 'MSO-N25CXKPSA→MSO-T25BCKPSA', 'MSO-N35CXKPSA→MSO-T35BCKPSA', 'MSO-N12DL→MSO-T12DL',
  'MSO-N21DL→MSO-T21DL', 'MSO-N35DL→MSO-T35DL', 'MSO-N50DL→MSO-T50DL', 'MSO-N65DL→MSO-T65DL', 'MSO-N80DL→MSO-T80DL',
  'MSO-N95DL→MSO-T100DL', 'MSO-N12DLKP→MSO-T12DLKP', 'MSO-N21DLKP→MSO-T21DLKP', 'MSO-N35DLKP→MSO-T35DLKP',
  'MSO-N50DLKP→MSO-T50DLKP', 'MSO-N65DLKP→MSO-T65DLKP', 'MSO-N80DLKP→MSO-T80DLKP', 'MSO-N95DLKP→MSO-T100DLKP',
  'MSO-N10KF→MSO-T10FSKP', 'MSO-N11KF→MSO-T12FSKP', 'MSO-N12KF→MSO-T12FSKP', 'MSO-N20KF→MSO-T20FSKP',
  'MSO-N21KF→MSO-T21FSKP', 'MSO-N25KF→MSO-T25FSKP', 'MSO-N35KF→MSO-T35FSKP', 'MSO-N50KF→MSO-T50FSKP',
  'MSO-N65KF→MSO-T65FSKP', 'MSO-N80KF→MSO-T80FSKP', 'MSO-N95KF→MSO-T100FSKP', 'MSO-N20FS→MSO-T21FS',
  'MSO-N21FS→MSO-T21FS', 'MSO-N25FS→MSO-T25FS', 'MSO-N35FS→MSO-T35FS', 'MSO-N50FS→MSO-T50FS', 'MSO-N65FS→MSO-T65FS',
  'MSO-N80FS→MSO-T80FS', 'MSO-N95FS→MSO-T100FS', 'MSO-N10SR→MSO-T10SR', 'MSO-N11SR→MSO-T12SR', 'MSO-N12SR→MSO-T12SR',
  'MSO-N20SR→MSO-T20SR', 'MSO-N21SR→MSO-T21SR', 'MSO-N25SR→MSO-T25SR', 'MSO-N35SR→MSO-T35SR', 'MSO-N50SR→MSO-T50SR',
  'MSO-N65SR→MSO-T65SR', 'MSO-N80SR→MSO-T80SR', 'MSO-N95SR→MSO-T100SR', 'MSO-N20KPSR→MSO-T21KPSR',
  'MSO-N21KPSR→MSO-T21KPSR', 'MSO-N25KPSR→MSO-T25KPSR', 'MSO-N35KPSR→MSO-T35KPSR', 'MSO-N50KPSR→MSO-T50KPSR',
  'MSO-N65KPSR→MSO-T65KPSR', 'MSO-N80KPSR→MSO-T80KPSR', 'MSO-N95KPSR→MSO-T100KPSR', 'MSO-N10CXKF→MSO-T10BCFSKP',
  'MSO-N11CXKF→MSO-T12BCFSKP', 'MSO-N12CXKF→MSO-T12BCFSKP', 'MSO-N20CXKF→MSO-T20BCFSKP', 'MSO-N21CXKF→MSO-T21BCFSKP',
  'MSO-N25CXKF→MSO-T25BCFSKP', 'MSO-N35CXKF→MSO-T35BCFSKP', 'MSO-N20CXFS→MSO-T21BCFS', 'MSO-N21CXFS→MSO-T21BCFS',
  'MSO-N25CXFS→MSO-T25BCFS', 'MSO-N35CXFS→MSO-T35BCFS', 'MSO-N10CXSR→MSO-T10BCSR', 'MSO-N11CXSR→MSO-T12BCSR',
  'MSO-N12CXSR→MSO-T12BCSR', 'MSO-N20CXSR→MSO-T20BCSR', 'MSO-N21CXSR→MSO-T21BCSR', 'MSO-N25CXSR→MSO-T25BCSR',
  'MSO-N35CXSR→MSO-T35BCSR', 'MSO-N20CXKPSR→MSO-T21BCKPSR', 'MSO-N21CXKPSR→MSO-T21BCKPSR',
  'MSO-N25CXKPSR→MSO-T25BCKPSR', 'MSO-N35CXKPSR→MSO-T35BCKPSR',
].map((p) => p.split('→'));
const derivedOld = new Map(MIT_DERIVED_PAIRS);
const derivedNew = new Set(MIT_DERIVED_PAIRS.map(([, to]) => to));
/** 形名の末尾の記号。FSKP・CXKPSR のように重なるので、知っている記号だけでできているかを見る。 */
const DERIVED_TAIL = /^(?:(B|BD|S|MSO)-[NT]\d+)((?:CX|BC|CW|SA|KP|FN|DL|KG|SR|FS|KF)*)$/;
const derivedTail = (model) => DERIVED_TAIL.exec(model)?.[2] ?? null;
const isMainB = (model) => /^BD?-/.test(model);
/**
 * 定格で比べてよい派生形名。CX・BC・CW（端子）と KP（欠相保護。別の条件で分ける）だけで、サージ吸収器・遅延釈放・
 * 高頻度開閉・二種耐熱・速動特性・飽和リアクトル・主b接点は、違いを見る条件が gate に無い。
 */
const comparable = (model) => !isMainB(model) && /^(?:CX|BC|CW|KP)*$/.test(derivedTail(model) ?? '');
const mitNonVariant = variantPool.filter((d) => d.maker === '三菱電機' && !isVariantModel(d));

const derivedBad = MIT_DERIVED_PAIRS.flatMap(([from, to]) => {
  const d = magnetByModel.get(from);
  if (!d) return [`${from} が登録されていない`];
  const cands = computeCompatibles(d, getCategory(d.category));
  const ok = d.discontinued === true && store.byId.get(d.successorId)?.model === to && cands[0]?.model === to
    && cands.filter((c) => c.isSuccessor).length === 1 && (comparable(from) || cands.length === 1);
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
});
/** 宣言に無い派生形名の生産終了品が data に増えたら落とす。CX だけの電磁接触器は、この表の写しより前に登録した（順番表7）ので除く。 */
const derivedUndeclared = mitNonVariant.filter((d) => d.discontinued && derivedTail(d.model) && !derivedOld.has(d.model)
  && !/^S-N\d+CX$/.test(d.model) && d.model !== 'MSO-N10KP').map((d) => d.model);
check(`三菱の派生形名の旧形 ${MIT_DERIVED_PAIRS.length} 件は生産終了で、先頭の候補がメーカーの表の代替。端子（CX）・欠相保護（KP）以外の派生は候補がその1件だけ（D120 追記19）`,
  derivedOld.size === MIT_DERIVED_PAIRS.length && derivedOld.size > 0 && derivedBad.length === 0 && derivedUndeclared.length === 0,
  [...derivedBad, ...derivedUndeclared.map((m) => `${m} は宣言に無い`)].slice(0, 8).join(' / '));

const derivedNewBad = [...derivedNew].filter((m) => {
  const d = magnetByModel.get(m);
  return !d || 'discontinued' in d || 'successorId' in d;
});
check(`三菱の派生形名の代替 ${derivedNew.size} 件は生産終了の印・後継を持たない（生産終了品の表に行が無い）`, derivedNewBad.length === 0, derivedNewBad.join(' / '));

/** 定格を持たせると、遅延釈放形や二種耐熱形が標準の型式の候補に電流だけで並ぶ。区別する条件を作るまで note にだけ書く（14 と同じ）。 */
const special = mitNonVariant.filter((d) => isMainB(d.model) || (derivedTail(d.model) && !comparable(d.model)));
const specialSpecs = special.filter((d) => 'ratedCurrentA' in d.specs || 'ratedPowerKW' in d.specs).map((d) => d.model);
const specialNames = new Set(special.map((d) => d.model));
const specialLeaks = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => c.maker === '三菱電機' && specialNames.has(c.model) && !c.isSuccessor).map((c) => `${m.model} に ${c.model}`));
check(`三菱のサージ吸収器付・遅延釈放形・高頻度開閉用・二種耐熱形・速動特性・飽和リアクトル付・主b接点 ${special.length} 件は定格を仕様欄に持たず、後継として以外は候補に出ない（D120 追記19）`,
  special.length > 0 && specialSpecs.length === 0 && specialLeaks.length === 0, [...specialSpecs, ...specialLeaks].slice(0, 8).join(' / '));

/**
 * 欠相保護付き（KP。KF は代替が FSKP で、仕様は3素子・欠相保護）の電磁開閉器は compatKey の末尾が -KP。付け忘れると
 * 欠相保護の無い型式と候補に並び、保護を落とす置換えを勧める。逆向き（KP でない形名に -KP）も見る。
 */
const kpModel = (model) => /K[PF]/.test(model.replace(/^MSO[LD]*-(?:2x)?[A-Z]\d+/, ''));
const mitStarters = variantPool.filter((d) => d.maker === '三菱電機' && d.category === 'starter');
const kpStarters = mitStarters.filter((d) => kpModel(d.model));
const kpBad = mitStarters.filter((d) => kpModel(d.model) !== /-KP$/.test(d.compatKey ?? '')).map((d) => d.model);
const kpMixed = mitStarters.flatMap((m) => computeCompatibles(m, getCategory('starter'))
  .filter((c) => kpModel(m.model) !== /-KP$/.test(c.compatKey ?? '')).map((c) => `${m.model} に ${c.model}`));
check(`三菱の欠相保護付き（KP・KF）の電磁開閉器 ${kpStarters.length} 件だけが compatKey の -KP を持ち、欠相保護の無い型式とは後継も含めて混ざらない`,
  kpStarters.length > 0 && kpBad.length === 0 && kpMixed.length === 0, [...kpBad, ...kpMixed].slice(0, 8).join(' / '));

const MIT_THERMAL_DERIVED = [
  'TH-N12CX→TH-T18BC', 'TH-N12KP→TH-T18KP', 'TH-N12CXKP→TH-T18BCKP', 'TH-N18CX→TH-T18BC', 'TH-N18KP→TH-T18KP',
  'TH-N18CXKP→TH-T18BCKP', 'TH-N20CX→TH-T25BC', 'TH-N20CXHZ→TH-T25BC', 'TH-N20CXKP→TH-T25BCKP',
  'TH-N20CXHZKP→TH-T25BCKP', 'TH-N20TACX→TH-T50BC', 'TH-N20TACXKP→TH-T50BCKP', 'TH-N60CX→TH-T65CW',
  'TH-N60CXKP→TH-T65CWKP', 'TH-N60TAKP→TH-T100KP', 'TH-N12KF→TH-T18FSKP', 'TH-N12CXKF→TH-T18BCFSKP',
  'TH-N12SR→TH-T18SR', 'TH-N12CXSR→TH-T18BCSR', 'TH-N20FS→TH-T25FS', 'TH-N20CXFS→TH-T25BCFS',
  'TH-N20CXHZFS→TH-T25BCFS', 'TH-N20KF→TH-T25FSKP', 'TH-N20CXKF→TH-T25BCFSKP', 'TH-N20CXHZKF→TH-T25BCFSKP',
  'TH-N20SR→TH-T25SR', 'TH-N20CXSR→TH-T25BCSR', 'TH-N20CXHZSR→TH-T25BCSR', 'TH-N20KPSR→TH-T25KPSR',
  'TH-N20CXKPSR→TH-T25BCKPSR', 'TH-N20CXKPHZSR→TH-T25BCKPSR', 'TH-N20TAFS→TH-T50FS', 'TH-N20TACXFS→TH-T50BCFS',
  'TH-N20TAKF→TH-T50FSKP', 'TH-N20TACXKF→TH-T50BCFSKP', 'TH-N20TASR→TH-T50SR', 'TH-N20TACXSR→TH-T50BCSR',
  'TH-N20TAKPSR→TH-T50KPSR', 'TH-N20TACXKPSR→TH-T50BCKPSR', 'TH-N60FS→TH-T65FS', 'TH-N60KF→TH-T65FSKP',
  'TH-N60SR→TH-T65SR', 'TH-N60KPSR→TH-T65KPSR', 'TH-N60TAFS→TH-T100FS', 'TH-N60TAKF→TH-T100FSKP',
  'TH-N60TASR→TH-T100SR', 'TH-N60TAKPSR→TH-T100KPSR',
].map((p) => p.split('→'));
/**
 * サーマルは保護方式（KP・KF は 2E、ほかは 1E）が後継で変わらないことと、動作特性の違う型式（FS・KF・SR）と
 * 接触器に付けずに使う HZ が整定範囲を持たない（持たせると標準特性の型式の候補に並ぶ）ことを見る。
 */
const thermalByModel = new Map(thermals.map((r) => [r.model, r]));
const thermalDerivedBad = MIT_THERMAL_DERIVED.filter(([from, to]) => {
  const d = thermalByModel.get(from);
  const s = thermalByModel.get(to);
  const want = /K[PF]/.test(from) ? '2E' : '1E';
  const hasRange = (r) => !!r.specs.setRangeA;
  const standard = (m) => !/FS|KF|SR|HZ/.test(m);
  return !(d?.discontinued === true && s && d.successorId === s.id && !('discontinued' in s)
    && d.specs.protect === want && s.specs.protect === want && hasRange(d) === standard(from) && hasRange(s) === standard(to));
}).map((p) => p.join('→'));
check(`三菱の派生形名のサーマル ${MIT_THERMAL_DERIVED.length} 件は生産終了で後継は表の代替。保護方式（KP・KF は 2E、ほかは 1E）は後継でも同じで、速動特性・飽和リアクトル付・HZ は整定範囲を仕様欄に持たない（D120 追記19）`,
  MIT_THERMAL_DERIVED.length > 0 && thermalDerivedBad.length === 0, thermalDerivedBad.join(' / '));

/* ---- 17b. 三菱 S/SL(D)-F 形 分電盤用電磁接触器（セールスとサービス 053A。D120 順番表49） ---- */

/**
 * 053A の 1・2・3・6・7 の表（標準と二種耐熱形）を書き写す。機械ラッチ式（4・5・8 の表）は 14 の `ss053a` にある。
 * data から作らないのは 14 と同じ理由（successorId の書き換えや表に無い対応を、表との食い違いとして落とす）。
 *
 * 定格を仕様欄に持たせてよいのは、3極の標準形（S-F20・F35・F50）だけ。2極（DP・DPAX）は、極数を比べる条件が gate に
 * 無いので、定格を持たせると3極の接触器の候補に電流だけで並び、三相の回路に2極の機器を勧めることになる。
 * 二種耐熱形（FN）は 17 と同じ理由（標準の型式と区別する条件が無い）。どちらも候補は後継ちょうど1件になる。
 */
const MIT_SF_PAIRS = [
  'S-F20DP→S-T21', 'S-F20DPAX→S-T21', 'S-F20→S-T21', 'S-F35DP→S-T35', 'S-F35DPAX→S-T35', 'S-F35→S-T35',
  'S-F50DP→S-T50', 'S-F50DPAX→S-T50', 'S-F50→S-T50', 'S-F20DPFN→S-T21FN', 'S-F20DPAXFN→S-T21FN', 'S-F20FN→S-T21FN',
  'S-F35DPFN→S-T35FN', 'S-F35DPAXFN→S-T35FN', 'S-F35FN→S-T35FN',
].map((p) => p.split('→'));
/** 表の AC-3級 AC220V の欄（3/6・4/6 ページ）。既存の三菱の型式と同じく AC200V 級の値を仕様欄に入れる。 */
const MIT_SF_RATED = { 'S-F20': [20, 4], 'S-F35': [35, 7.5], 'S-F50': [50, 11] };
const SF_URL = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/053/053A.pdf';
const sfBad = MIT_SF_PAIRS.flatMap(([from, to]) => {
  const d = magnetByModel.get(from);
  if (!d) return [`${from} が登録されていない`];
  const cands = computeCompatibles(d, getCategory(d.category));
  const rated = MIT_SF_RATED[from];
  const specsOk = rated
    ? d.specs.ratedCurrentA === rated[0] && d.specs.ratedPowerKW === rated[1] && d.evidence.specs?.srcUrl === SF_URL
    : !('ratedCurrentA' in d.specs) && !('ratedPowerKW' in d.specs) && cands.length === 1;
  const ok = d.category === 'contactor' && d.discontinued === true && store.byId.get(d.successorId)?.model === to
    && cands[0]?.model === to && cands[0].isSuccessor === true && d.evidence.model?.srcUrl === SF_URL
    && d.note.includes('2010年3月末日の受注をもって生産終了') && specsOk;
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
});
/** 宣言に無い S-F 形が data に増えたら落とす（機械ラッチ式は 14 の宣言が見る）。 */
const sfOld = new Map(MIT_SF_PAIRS);
const sfUndeclared = variantPool.filter((d) => d.maker === '三菱電機' && /^S-F\d/.test(d.model) && !sfOld.has(d.model)).map((d) => d.model);
check(`三菱 S-F 形 分電盤用電磁接触器 ${MIT_SF_PAIRS.length} 件は生産終了で、後継は 053A の表の代替。定格を仕様欄に持つのは3極の標準形 ${Object.keys(MIT_SF_RATED).length} 件だけで、2極・二種耐熱形の候補は後継ちょうど1件（D120 順番表49）`,
  sfOld.size === MIT_SF_PAIRS.length && sfBad.length === 0 && sfUndeclared.length === 0,
  [...sfBad, ...sfUndeclared.map((m) => `${m} は宣言に無い`)].slice(0, 8).join(' / '));

const sfNoRating = new Set(MIT_SF_PAIRS.map(([from]) => from).filter((m) => !MIT_SF_RATED[m]));
const sfLeaks = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => sfNoRating.has(c.model) && !c.isSuccessor).map((c) => `${m.model} に ${c.model}`));
check(`三菱 S-F 形の2極・二種耐熱形 ${sfNoRating.size} 件は、どの接触器・電磁開閉器の候補にも出ない（3極の回路に2極の機器を勧めない。D120 順番表49）`,
  sfNoRating.size > 0 && sfLeaks.length === 0, sfLeaks.slice(0, 8).join(' / '));

/* ---- 17c. 三菱 一種耐熱形・二種耐熱形の旧形電磁接触器（セールスとサービス 990101。D120 順番表42） ---- */

/**
 * 990101 p.1 の「4.1 一種耐熱形電磁接触器」と「５．」の二種耐熱形電磁接触器の行を書き写す（2026-12-29 に PDF のページの画像で読んだ）。
 * data から作らないのは 14・17b と同じ理由。可逆式・機械ラッチ式の行は 14 の宣言（`ss990101`・`MIT_VARIANT_NO_SUCCESSOR`）
 * にもあり、ここではこの資料の行がそろっていることと、耐熱形が後継以外の候補に出ないことを見る。
 *
 * 後継（矢印の先）が null の行は、表の代替が「仕様から探す」に無く（エラーページ）、生産終了品の表にも行が無い
 * （B-N20FN は生産終了で代替品の欄が空）ので、代替を登録せず note に形名だけを書く（D120 本文）。第3要素がその形名。
 * 耐熱形を標準の型式と区別する条件が gate に無いので、定格は仕様欄に持たせない（17 の二種耐熱形と同じ）。
 */
const MIT_990101_ROWS = [
  ['S-A35FK', null, 'S-N35FK'], ['S-2xA35FK', null, 'S-2xN35FK'],
  ['S-K11FN', 'S-N11FN'], ['S-K21FN', 'S-N21FN'], ['S-2xK21FN', null, 'S-2xN21FN'],
  ['B-A20FN', null, 'B-N20FN'],
  ['SL-K21FN', 'SL-N21FN'], ['SL-2xK21FN', null, 'SL-2xN21FN'], ['SLD-K21FN', 'SLD-N21FN'], ['SLD-2xK21FN', null, 'SLD-2xN21FN'],
];
/**
 * 表の生産中止機種の欄に「2-(2×)K35FN」と印刷された行（新形 S-(2×)N35FN）。先頭が「2-」で、ほかの行の「S-」と違う。
 * 誤記に見えても、形名を推測で直して登録しない（D120 追記14 の S82J-10012BD と同じ考え方）。直した形名が data に
 * 現れたら落とす。依頼者の答えで登録するときは、ここから外して上の表へ移す。
 */
const MIT_990101_HELD = ['S-K35FN', 'S-2xK35FN', '2-K35FN', '2-2xK35FN'];
const URL_990101 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/990101/990101.pdf';
const bad990101 = MIT_990101_ROWS.flatMap(([from, to, alt]) => {
  const d = magnetByModel.get(from);
  if (!d) return [`${from} が登録されていない`];
  const cands = computeCompatibles(d, getCategory(d.category));
  const succOk = to
    ? store.byId.get(d.successorId)?.model === to && cands.length === 1 && cands[0].isSuccessor === true
    : !('successorId' in d) && !magnetByModel.has(alt) && d.note.includes(`代替の ${alt} は後継にしていない`) && cands.length === 0;
  const ok = d.category === 'contactor' && d.discontinued === true && succOk && d.evidence.model?.srcUrl === URL_990101
    && !('ratedCurrentA' in d.specs) && !('ratedPowerKW' in d.specs);
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model ?? '無し'} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
});
/** 出典がこの資料の型式は、上の表の行だけ（表に無い型式を足すと落ちる）。 */
const rows990101 = new Set(MIT_990101_ROWS.map(([from]) => from));
const undeclared990101 = variantPool.filter((d) => d.evidence?.model?.srcUrl === URL_990101 && !rows990101.has(d.model)).map((d) => d.model);
const held990101 = MIT_990101_HELD.filter((m) => magnetByModel.has(m));
check(`三菱 990101 の一種耐熱形・二種耐熱形の旧形電磁接触器 ${MIT_990101_ROWS.length} 件は生産終了で、後継は表の新形（${MIT_990101_ROWS.filter(([, to]) => to).length} 件）か、`
  + '代替が公式で確かめられず後継なし・note に代替の形名・候補0件。定格を仕様欄に持たない。表の「2-(2×)K35FN」の行は登録しない（D120 順番表42）',
  bad990101.length === 0 && undeclared990101.length === 0 && held990101.length === 0,
  [...bad990101, ...undeclared990101.map((m) => `${m} は表に無い`), ...held990101.map((m) => `${m} は保留の行`)].slice(0, 8).join(' / '));

const leaks990101 = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => rows990101.has(c.model) && !c.isSuccessor).map((c) => `${m.model} に ${c.model}`));
check(`三菱 990101 の耐熱形の旧形 ${rows990101.size} 件は、どの接触器・電磁開閉器の候補にも出ない（耐熱形を標準の型式と区別する条件が無い。D120 順番表42）`,
  rows990101.size > 0 && leaks990101.length === 0, leaks990101.slice(0, 8).join(' / '));

/* ---- 17d. 三菱 高感度コンタクタ（91A）と主回路 B 接点形 B(D)-A65・A100（060）の生産終了品（D120 順番表65・68） ---- */

/**
 * 2つの資料の旧形→代替を書き写す（2026-12-31 に PDF を読んだ）。data から作らないのは 14・17b・17c と同じ理由。
 * 91A の4組は直流操作形・可逆式なので 14 の `ss091a` にもあり、後継・候補1件・定格を仕様欄に持たないことはそちらが見る。
 * ここでは、出典の URL と受注終了の時期が note にあること（後継のカードだけを見て手配しないため）と、
 * 060 の主回路 B 接点形が後継以外の候補に出ないことを見る。060 の行は 17 の `isMainB` に当たるので、定格を
 * 持たせると 17 の検査でも落ちるが、17 は宣言の写しを持たないので、表に無い B 接点形が増えたことはここで落とす。
 */
const URL_091A = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/091/091A.pdf';
const URL_060 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/060/060.pdf';
const MIT_LVSW_DOCS = [
  { url: URL_091A, end: '2016年3月末日受注をもって受注終了', pairs: MIT_VARIANT_PAIRS.ss091a.map((p) => p.split('→')) },
  {
    url: URL_060, end: '2009年12月末日受注をもって生産終了',
    pairs: ['B-A65→B-N65', 'BD-A65→BD-N65', 'B-A100→B-N100', 'BD-A100→BD-N100', 'B-A65FN→B-N65FN', 'B-A100FN→B-N100FN']
      .map((p) => p.split('→')),
  },
];
const lvswBad = MIT_LVSW_DOCS.flatMap(({ url, end, pairs }) => pairs.flatMap(([from, to]) => {
  const d = magnetByModel.get(from);
  const s = magnetByModel.get(to);
  if (!d || !s) return [`${!d ? from : to} が登録されていない`];
  const cands = computeCompatibles(d, getCategory(d.category));
  // 代替は「仕様から探す」の特長ページで発売中と確かめたので、生産終了の印・後継を持たない。旧形と代替は同じカテゴリ
  const ok = d.discontinued === true && d.successorId === s.id && d.evidence.model?.srcUrl === url && d.note.includes(end)
    && d.note.includes(`代替機種は ${to}`) && !('discontinued' in s) && !('successorId' in s) && s.category === d.category
    && !('ratedCurrentA' in d.specs) && !('ratedPowerKW' in d.specs) && !('ratedCurrentA' in s.specs) && !('ratedPowerKW' in s.specs)
    && cands.length === 1 && cands[0].model === to && cands[0].isSuccessor === true;
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model ?? '無し'} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
}));
/** 出典がこの2つの資料の旧形は、上の表の行だけ（表に無い型式を足すと落ちる。代替の出典は仕様から探すなので数えない）。 */
const lvswRows = new Map(MIT_LVSW_DOCS.map(({ url, pairs }) => [url, new Set(pairs.map(([from]) => from))]));
const lvswUndeclared = variantPool.filter((d) => lvswRows.has(d.evidence?.model?.srcUrl)
  && !lvswRows.get(d.evidence.model.srcUrl).has(d.model)).map((d) => d.model);
const lvswCount = MIT_LVSW_DOCS.reduce((s, { pairs }) => s + pairs.length, 0);
check(`三菱 91A（高感度コンタクタ）と 060（主回路 B 接点形）の旧形 ${lvswCount} 件は生産終了で、後継は表の代替（発売中）。note に受注終了の時期と代替の形名、`
  + '旧形・代替とも定格を仕様欄に持たず、候補は後継ちょうど1件。表に無い型式はこの出典で登録されていない（D120 順番表65・68）',
  lvswCount > 0 && lvswBad.length === 0 && lvswUndeclared.length === 0,
  [...lvswBad, ...lvswUndeclared.map((m) => `${m} は表に無い`)].slice(0, 8).join(' / '));

/** 主回路 B 接点形は、コイルを切ると主回路が閉じる。a 接点の接触器の候補に出ると、逆の動作をする機器を勧める。 */
const mainBNames = new Set(MIT_LVSW_DOCS[1].pairs.flat());
const mainBLeaks = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => mainBNames.has(c.model) && !(m.successorId === c.id && c.isSuccessor)).map((c) => `${m.model} に ${c.model}`));
/**
 * 060 の行の使用時の注意（追記4・追記19）。BD- は 14 の isVariantModel に当たらず、14 の「操作電源が直流」の検査の外にあるので、
 * ここで見る。主回路 B 接点の注意が抜けると、a 接点の接触器と同じ感覚で配線され、コイルを切ったときに主回路が閉じる。
 * 旧形 BD-A65・BD-A100 は 060 に操作方式が無いが、代替が直流操作形なので、交換の前に操作電源を確かめる注意は同じく要る。
 */
const mainBNoteBad = [...mainBNames].filter((m) => {
  const note = magnetByModel.get(m)?.note ?? '';
  return !/コイルを切ったときに主回路が閉じるので、主接点の構成（a・b の数）を確かめて/.test(note)
    || (/^BD-/.test(m) && !/操作電源が直流であることと、その電圧を確かめて/.test(note));
});
const mainBDc = [...mainBNames].filter((m) => /^BD-/.test(m));
check(`三菱 060 の主回路 B 接点形 ${mainBNames.size} 件の note は主接点の構成（a・b）の確認を言い、BD- の ${mainBDc.length} 件（${mainBDc.join('・')}）は操作電源が直流であることの確認も言う（D120 順番表68・追記4）`,
  mainBNames.size > 0 && mainBDc.length > 0 && mainBNoteBad.length === 0, mainBNoteBad.join(' '));

check(`三菱 060 の主回路 B 接点形 ${mainBNames.size} 件（旧形と代替）は、後継として以外はどの接触器・電磁開閉器の候補にも出ない（D120 順番表68）`,
  mainBNames.size > 0 && mainBLeaks.length === 0, mainBLeaks.slice(0, 8).join(' / '));

/* ---- 17e. 三菱 S-U12・UR12 形 民生用電磁接触器（054）と S-G12・G12FT 形（035）の生産終了品（D120 順番表62・66） ---- */

/**
 * 2つの資料の新旧比較表の列を書き写す（2027-01-01 に PDF のテキストとページの画像で読んだ）。data から作らないのは
 * 14・17b〜17d と同じ理由（successorId の書き換えや表に無い対応を、表との食い違いとして落とす）。
 *
 * - `to` は後継の形名（null は代替品が無い行）。`rated` は仕様欄に持たせる AC220V の [定格使用電流, 適用モータ容量]。
 *   MSO-U12AB は表に定格使用電流の行が無いので容量だけ（電流を推測で埋めない）。
 * - `plain: false` の行（可逆式・差込接続端子方式・プリント基板直付け用）は、違いを見る条件が gate に無いので定格を
 *   仕様欄に持たせない。持たせると、非可逆・ねじ端子の接触器の候補に電流だけで並び、配線のしかたが違う機器を勧める。
 * - 035 の S-G12 → S-U1211、S-G12FT・FTPA → S-U12FT は、後継が 054 で自身も生産終了の連鎖になる。
 */
const URL_054 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/054/054.pdf';
const URL_035 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/035/035.pdf';
const MIT_SU12_DOCS = [
  {
    url: URL_054, end: '2010年3月末日受注をもって生産終了',
    rows: [
      { from: 'S-U12', to: 'S-N11', rated: [12, 2.5] }, { from: 'S-U12RM', to: 'S-N11', rated: [12, 2.5] },
      { from: 'S-U1211', to: 'S-N12', rated: [12, 2.5] }, { from: 'S-U1211RM', to: 'S-N12', rated: [12, 2.5] },
      { from: 'S-UR12', to: 'S-2xN11', reversible: true }, { from: 'S-UR12RM', to: 'S-2xN11', reversible: true },
      { from: 'S-UR1222', to: 'S-2xN11', reversible: true }, { from: 'S-UR1222RM', to: 'S-2xN11', reversible: true },
      { from: 'MSO-U12AB', to: 'MSO-N11', rated: [undefined, 2.5] },
      { from: 'S-U12FT', to: null },
    ],
  },
  {
    url: URL_035, end: '2004年9月受注終了',
    rows: [
      { from: 'S-G12', to: 'S-U1211', rated: [12, 2.5] },
      { from: 'S-G12FT', to: 'S-U12FT' }, { from: 'S-G12FTPA', to: 'S-U12FT' },
      { from: 'S-G12FTPC', to: null },
    ],
  },
];
/**
 * 054 の表で代替が「MSO-N11 ＋ UN-AX2」と「MSO-N12」の2つ並ぶ行。取付互換性は組み合わせの側が「あり」、MSO-N12 が「なし」で、
 * 補助接点構成は MSO-N12 が旧形と同じ。値によって近い方が入れ替わり、取付の近い方は形名1つではない（後継の欄に入れられない）ので、
 * 追記1（近さを公式の値で確かめられない行は登録しない）により登録しない。依頼者の答えで登録するときは、ここから外して上の表へ移す。
 */
const MIT_SU12_HELD = ['MSO-U1211AB'];
const su12Bad = MIT_SU12_DOCS.flatMap(({ url, end, rows }) => rows.flatMap(({ from, to, rated, reversible }) => {
  const d = magnetByModel.get(from);
  if (!d) return [`${from} が登録されていない`];
  const cands = computeCompatibles(d, getCategory(d.category));
  const s = to && magnetByModel.get(to);
  if (to && !s) return [`${from} の代替 ${to} が登録されていない`];
  const specsOk = rated
    ? d.specs.ratedCurrentA === rated[0] && d.specs.ratedPowerKW === rated[1] && d.evidence.specs?.srcUrl === url
    : !('ratedCurrentA' in d.specs) && !('ratedPowerKW' in d.specs);
  // 定格を持つ行は電流（容量）の窓でほかの型式も並ぶので先頭だけ、持たない行は後継ちょうど1件（代替なしは0件）
  const candsOk = to
    ? cands[0]?.model === to && cands[0].isSuccessor === true && (rated || cands.length === 1)
    : !('successorId' in d) && cands.length === 0 && /代替品は無い/.test(d.note);
  const noteOk = d.note.includes(end) && (!reversible || /可逆式。.*インタロックと、主回路・操作回路の配線を確かめて/.test(d.note));
  const ok = d.discontinued === true && (to ? d.successorId === s.id && s.category === d.category : true)
    && d.evidence.model?.srcUrl === url && noteOk && specsOk && candsOk;
  return ok ? [] : [`${from}: 後継=${store.byId.get(d.successorId)?.model ?? '無し'} 候補=${cands.map((c) => c.model).join(' ') || '(0件)'}`];
}));
const su12Rows = new Map(MIT_SU12_DOCS.map(({ url, rows }) => [url, new Set(rows.map((r) => r.from))]));
const su12Undeclared = variantPool.filter((d) => su12Rows.has(d.evidence?.model?.srcUrl)
  && !su12Rows.get(d.evidence.model.srcUrl).has(d.model)).map((d) => d.model);
const su12Held = MIT_SU12_HELD.filter((m) => magnetByModel.has(m));
// 14 の MIT_VARIANT_AS_SUCCESSOR（候補の漏れの検査で後継として数える組）が、ここの可逆式の行と1対1で合うこと。片方だけ直すと、
// 14 で後継として見逃す組が表に無いまま残るので、食い違いを表に無い行として落とす
const su12RevRows = MIT_SU12_DOCS.flatMap((x) => x.rows).filter((r) => r.reversible);
const su12RevMismatch = su12RevRows.length !== MIT_VARIANT_AS_SUCCESSOR.size
  || su12RevRows.some((r) => MIT_VARIANT_AS_SUCCESSOR.get(r.from) !== r.to);
if (su12RevMismatch) su12Bad.push(`14 の MIT_VARIANT_AS_SUCCESSOR（${[...MIT_VARIANT_AS_SUCCESSOR].map((p) => p.join('→')).join(' ')}）が可逆式の行と合わない`);
const su12Count = MIT_SU12_DOCS.reduce((n, { rows }) => n + rows.length, 0);
check(`三菱 054（S-U12・UR12 形）と 035（S-G12・G12FT 形）の旧形 ${su12Count} 件は生産終了で、後継は比較表の代替（代替なしの2件は後継なし・候補0件）。`
  + `note に受注終了の時期、定格を仕様欄に持つのは非可逆・ねじ端子の ${MIT_SU12_DOCS.flatMap((x) => x.rows).filter((r) => r.rated).length} 件だけ。`
  + `表に無い型式はこの出典で登録されておらず、代替2つの近さが値で割れる ${MIT_SU12_HELD.join('・')} は登録しない（D120 順番表62・66、追記1）`,
  su12Count > 0 && su12Bad.length === 0 && su12Undeclared.length === 0 && su12Held.length === 0,
  [...su12Bad, ...su12Undeclared.map((m) => `${m} は表に無い`), ...su12Held.map((m) => `${m} は保留の行`)].slice(0, 8).join(' / '));

/** 定格を持たない行（可逆式・差込接続端子・基板直付け）は、後継として以外は候補に出ない。出ると配線のしかたが違う機器を勧める。 */
const su12Special = new Set(MIT_SU12_DOCS.flatMap((x) => x.rows).filter((r) => !r.rated).map((r) => r.from));
const su12Leaks = variantPool.flatMap((m) => computeCompatibles(m, getCategory(m.category))
  .filter((c) => su12Special.has(c.model) && !(m.successorId === c.id && c.isSuccessor)).map((c) => `${m.model} に ${c.model}`));
check(`三菱 054・035 の可逆式・差込接続端子方式・プリント基板直付け用の旧形 ${su12Special.size} 件は、後継として以外はどの接触器・電磁開閉器の候補にも出ない（D120 順番表62・66）`,
  su12Special.size > 0 && su12Leaks.length === 0, su12Leaks.slice(0, 8).join(' / '));

/**
 * 代替が2つ並ぶ S-U1211(RM) は、後継にしなかった方（部品の組み合わせ S-N11 ＋ UN-AX2）と、近さを比べた値を note に書く（追記1）。
 * 抜けると、後継のカードだけを見て、補助接点ユニットを使う手配のしかたがあることに気づけない。
 */
const su1211NoteBad = ['S-U1211', 'S-U1211RM'].filter((m) => {
  const note = magnetByModel.get(m)?.note ?? '';
  // 寸法は2つの代替で近さが割れる（幅・横ピッチは組み合わせ、奥行きは S-N12）ので、「補助接点だけが違う」と書くと事実と違う
  return !note.includes('S-N11 ＋ UN-AX2') || !/補助接点構成は旧形 1a1b、S-N12 は 1a1b で同じ/.test(note)
    || !/幅と取付穴の横ピッチは S-N11 ＋ UN-AX2 のほうが旧形に近く、奥行きは S-N12 のほうが近い/.test(note)
    || !note.includes('補助接点構成を優先した') || note.includes('値が違うのは補助接点構成だけ') || !note.includes('後継の欄には入れられない');
});
check('三菱 S-U1211・S-U1211RM の note は、もう一方の代替（S-N11 ＋ UN-AX2）、寸法の近さが2つの代替で割れること、補助接点構成を優先して S-N12 を後継にした根拠を書く（D120 追記1・順番表62）',
  su1211NoteBad.length === 0, su1211NoteBad.join(' '));

/* ---- 18. 電磁接触器・電磁開閉器・サーマルの候補の並びの区切り（D120 追記28） ---- */

/**
 * 並びの区切り（後継 → 発売中 → 生産終了）を、3カテゴリの全部の基準機で見る（13 のサーボの検査と同じ）。
 * この区切りが消えると、新規に買えない型式が、電流や整定範囲が近いというだけで買える型式より前に並ぶ。
 * カテゴリごとに分けて見るのは、サーマルだけ rank が別の関数なので、まとめて数えると片方の区切りが
 * 消えたことも、片方の対象が0台になったことも、もう片方の件数に隠れるため。
 * サーマルは上の検査の件数を変えないよう保管庫に載せていないので（15）、最後のここで載せる。
 */
loadDevices([...magnets, ...thermals]);
for (const id of ['contactor', 'starter', 'thermal']) {
  const cat = getCategory(id);
  const groupOf = (m, c) => (m.successorId === c.id ? 0 : c.discontinued ? 2 : 1);
  const lists = devicesOf(id).map((m) => ({ m, list: computeCompatibles(m, cat) }));
  const mixed = lists.filter(({ m, list }) => [1, 2].every((g) => list.some((c) => groupOf(m, c) === g)));
  const bad = lists.filter(({ m, list }) => list.some((c, i) => i > 0 && groupOf(m, list[i - 1]) > groupOf(m, c)));
  check(`${cat.label}の候補は、どの基準機でも 後継 → 発売中 → 生産終了 の順（両方が並ぶ基準機 ${mixed.length} 台。0台なら NG。D120 追記28）`,
    mixed.length > 0 && bad.length === 0, `${bad.length} 台: ${bad.slice(0, 3).map(({ m }) => m.model).join(' ')}`);
}

/* ---- 19. 光電・近接センサの候補の並びの区切り（D120 追記35） ---- */

/**
 * 18 と同じ区切りを、フォトスイッチと近接スイッチで分けて見る（まとめると片方の対象が0台になっても気づけない）。
 * `sensorRank` は超音波・特殊とも共有している。その2カテゴリは依頼に入っていないので、今は発売中と生産終了が
 * 並ぶ基準機が1台も無く、並びが変わらないことも固定する。該当の基準機が出来たら NG になるので、そのとき
 * 同じ決まりを当ててよいかを依頼者に確かめる。
 */
loadDevices(['photo', 'proximity', 'ultrasonic', 'special'].flatMap((id) => JSON.parse(readFileSync(join(ROOT, 'data', `${id}.json`), 'utf8'))));
const sensorGroup = (m, c) => (m.successorId === c.id ? 0 : c.discontinued ? 2 : 1);
const sensorLists = (id) => devicesOf(id).map((m) => ({ m, list: computeCompatibles(m, getCategory(id)) }));
const bothGroups = ({ m, list }) => [1, 2].every((g) => list.some((c) => sensorGroup(m, c) === g));
for (const id of ['photo', 'proximity']) {
  const lists = sensorLists(id);
  const mixed = lists.filter(bothGroups);
  const bad = lists.filter(({ m, list }) => list.some((c, i) => i > 0 && sensorGroup(m, list[i - 1]) > sensorGroup(m, c)));
  check(`${getCategory(id).label}の候補は、どの基準機でも 後継 → 発売中 → 生産終了 の順（両方が並ぶ基準機 ${mixed.length} 台。0台なら NG。D120 追記35）`,
    mixed.length > 0 && bad.length === 0, `${bad.length} 台: ${bad.slice(0, 3).map(({ m }) => m.model).join(' ')}`);
}
const otherSensors = ['ultrasonic', 'special'].flatMap(sensorLists);
const otherMixed = otherSensors.filter(bothGroups);
check(`超音波センサ・特殊には、発売中と生産終了の候補が両方並ぶ基準機が無い（候補の出る基準機 ${otherSensors.filter(({ list }) => list.length).length} 台。追記35 の対象外なので、並びが変わる型式が出たら依頼者に確かめる）`,
  otherSensors.some(({ list }) => list.length > 0) && otherMixed.length === 0, otherMixed.map(({ m }) => m.model).join(' '));

/* ---- 20. インバータの候補の並び：一致する項目の多い順（D120 追記36） ---- */

/**
 * 項目の数は、並びに使う関数を呼ばずにここで数え直す。同じ関数で数えると、数え方を間違えても並びと一致してしまう。
 */
loadDevices(inverters);
const invKw = (d) => d.specs.ratedPowerKW ?? null;
const invAmp = (d) => d.specs.ratedCurrentA ?? null;
const bothHave = (x, y) => x !== null && y !== null;
const invPoints = (m, c) => (bothHave(invKw(c), invKw(m)) && invKw(c) === invKw(m) ? 1 : 0)
  + (bothHave(invAmp(c), invAmp(m)) && invAmp(c) >= invAmp(m) ? 1 : 0) + (c.maker === m.maker ? 1 : 0);
const ampGap = (m, c) => (bothHave(invAmp(c), invAmp(m)) ? Math.abs(invAmp(c) - invAmp(m)) : Infinity);
const invLists = devicesOf('inverter').map((m) => ({ m, list: computeCompatibles(m, cat).filter((c) => c.id !== m.successorId) }))
  .filter(({ list }) => list.length > 1);
const orderBroken = invLists.filter(({ m, list }) => list.some((c, i) => {
  if (i === 0) return false;
  const p = list[i - 1];
  const d = invPoints(m, p) - invPoints(m, c);
  return d < 0 || (d === 0 && ampGap(m, p) > ampGap(m, c));
}));
const splitLists = invLists.filter(({ m, list }) => new Set(list.map((c) => invPoints(m, c))).size > 1);
check(`インバータの後継以外の候補は、一致する項目（容量が同じ・電流が小さくない・同じメーカー）の多い順で、同数なら電流の差が小さい順（項目の数が割れる基準機 ${splitLists.length} 台。0台なら NG。D120 追記36）`,
  splitLists.length > 0 && orderBroken.length === 0, `${orderBroken.length} 台: ${orderBroken.slice(0, 3).map(({ m }) => m.model).join(' ')}`);

/**
 * メーカーだけを先に見ていないこと。「そろう他社品」は、容量が同じで、電流が今の機種以上と分かっている他社の型式。
 * それより前に容量か電流の小さい型式が来てよいのは、容量が同じ・同じメーカーで、項目の数が同じ組だけ
 * （今の機種より電流が少し小さい同じ容量の品。電流の差の小さい順で決まり、カードには「基準より小さい」が付く）。
 * `temptations` は、メーカーを先に見る並びに変えると落ちる基準機の数。0台なら、この検査は何も守っていない。
 */
const isFull = (m, c) => c.maker !== m.maker && bothHave(invKw(c), invKw(m)) && invKw(c) === invKw(m) && bothHave(invAmp(c), invAmp(m)) && invAmp(c) >= invAmp(m);
const lowKw = (m, c) => bothHave(invKw(c), invKw(m)) && invKw(c) < invKw(m);
const lowAmp = (m, c) => bothHave(invAmp(c), invAmp(m)) && invAmp(c) < invAmp(m);
const aheadOfFull = invLists.flatMap(({ m, list }) => {
  const last = list.reduce((at, c, i) => (isFull(m, c) ? i : at), -1);
  return list.slice(0, Math.max(last, 0)).filter((c) => lowKw(m, c) || lowAmp(m, c)).map((c) => ({ m, c }));
});
const aheadBad = aheadOfFull.filter(({ m, c }) => lowKw(m, c) || c.maker !== m.maker || invKw(c) !== invKw(m));
const temptations = invLists.filter(({ m, list }) => list.some((c) => isFull(m, c)) && list.some((c) => c.maker === m.maker && lowKw(m, c)));
check(`容量の小さい品と、電流の小さい他社品は、容量が同じで電流の足りる他社品より前に来ない（両方が候補にある基準機 ${temptations.length} 台。0台なら NG。前に来るのは同じメーカー・同じ容量で電流だけ小さい品 ${aheadOfFull.length} 組。D120 追記36）`,
  temptations.length > 0 && aheadBad.length === 0, aheadBad.slice(0, 3).map(({ m, c }) => `${m.model} に ${c.model}`).join(' / '));

/** 電流が近いだけの他社品が先頭だった例。値の無い項目を「一致」と数えないことは、値を抜いた写しで見る。 */
const topOf = (model) => invLists.find(({ m }) => m.model === model)?.list[0]?.model;
const INV_TOPS = [['FR-D840-2.2K-050', 'FR-E840-2.2K-1'], ['FR-E820-15K-1', 'FR-A820-15K'], ['FRN15G2S-2J', 'FRN15C2S-2J']];
const invBase = get('FR-E820-15K-1');
const noValues = { ...get('FRN15C2S-2J'), specs: { voltClass: 200 } };
check(`先頭の候補が同じメーカーの品になる（${INV_TOPS.map((p) => p.join(' → ')).join('・')}）。値の無い項目は一致に数えない（D120 追記36）`,
  INV_TOPS.every(([from, to]) => topOf(from) === to)
    && inverterMatchCount(noValues, invBase) === 0 && inverterMatchCount(invBase, noValues) === 0 && inverterMatchCount(get('FRN15C2S-2J'), invBase) === 2,
  INV_TOPS.map(([from]) => `${from} → ${topOf(from)}`).join(' / '));

/* ---- 21. 別メーカーのカードが言う「比べた量と定格」（D120 追記37） ---- */

/**
 * 後継を除く全部の別メーカーの組で、カードの文を、両方が持つ値と `note` の定格の記載から確かめる。
 * 前は、軽負荷の定格の容量だけで比べた FR-F800 と FRENIC-MEGA G2P のカードも「定格出力電流は各社の重負荷側の定格で
 * 比べています」と言っていた。組の種類ごとに件数を出すのは、種類が丸ごと消えたときに0件で通らないようにするため。
 */
const ratingText = (m, c) => cat.detailPanels(m, { ...c, isSuccessor: false }).find((p) => p.title === '別メーカーのインバータ')?.body ?? '';
/** 文が言う定格の名前 → その型式の note にあるはずの記載。文は固定の表から作るので、資料の記載を写した note と突き合わせる */
const RATING_IN_NOTE = { ND: /ND ?定格/, HHD: /HHD 仕様/, LD: /軽負荷（LD）定格/, HND: /HND 仕様（過負荷電流定格 120%-1min）だけ/ };
const RATING_PAIR = { 重負荷: { 三菱電機: 'ND', 富士電機: 'HHD' }, 軽負荷: { 三菱電機: 'LD', 富士電機: 'HND' } };
const crossPairs = devicesOf('inverter').flatMap((m) => computeCompatibles(m, cat).filter((c) => !c.isSuccessor && c.maker !== m.maker).map((c) => [m, c]));
const ratingKinds = {};
const ratingBad = crossPairs.filter(([m, c]) => {
  const text = ratingText(m, c);
  const amp = bothHave(invAmp(m), invAmp(c));
  const light = m.specs.loadClass ?? null;
  const single = [m, c].some((d) => /定格は1種類だけ/.test(d.note));
  const plate = [m, c].some((d) => !['三菱電機', '富士電機'].includes(d.maker));
  const kind = `${light ?? ''}${amp ? '電流' : '容量'}${plate ? '・銘板だけの型式' : ''}${single ? '・定格が1種類だけの型式' : ''}`;
  ratingKinds[kind] = (ratingKinds[kind] ?? 0) + 1;
  const what = amp ? '定格出力電流' : '適用モータ容量';
  const other = amp ? '適用モータ容量' : '定格出力電流';
  const saysWhat = (text.includes(`${what}は各社の`) || text.includes(`比べているのは${what}です。`))
    && !text.includes(`${other}は各社の`) && !text.includes(`比べているのは${other}です。`);
  const saysSide = light ? !text.includes('重負荷側') : !text.includes('軽負荷');
  const perDevice = [m, c].every((d) => {
    if (/定格は1種類だけ（過負荷電流定格 150%-1min/.test(d.note)) return text.includes(`${d.series} は定格が1種類だけ（過負荷 150% 1分）`) && !text.includes('HHD');
    const name = RATING_PAIR[light ?? '重負荷'][d.maker];
    if (!name) return text.includes(`${d.maker}の値は、どの負荷の定格かを確かめていません。`);
    return RATING_IN_NOTE[name].test(d.note) && (text.includes(`${d.maker}は ${name}`) || (text.includes(`${d.maker}の値は`) && text.includes(`（${name}）`)));
  });
  return !(saysWhat && saysSide && perDevice);
});
const RATING_KINDS = ['電流', '軽負荷容量', '電流・銘板だけの型式', '容量・銘板だけの型式', '電流・定格が1種類だけの型式'];
check(`別メーカーのカードは、実際に比べた量（電流か容量）と両方の型式の定格を、登録の記載どおりに言う（${RATING_KINDS.map((k) => `${k} ${ratingKinds[k] ?? 0}`).join('・')} 組。どれか0組なら NG。D120 追記37）`,
  RATING_KINDS.every((k) => ratingKinds[k] > 0) && ratingBad.length === 0,
  `${ratingBad.length} 組: ${ratingBad.slice(0, 3).map(([m, c]) => `${m.model} × ${c.model}「${ratingText(m, c)}」`).join(' / ')}`);
check('FR-F820-5.5K と FRN5.5G2P-2J のカードは、どちらから引いても同じ文で「適用モータ容量は各社の軽負荷の定格（三菱電機は LD、富士電機は HND）で比べています。」と言う（D120 追記37）',
  [['FR-F820-5.5K', 'FRN5.5G2P-2J'], ['FRN5.5G2P-2J', 'FR-F820-5.5K']].every(([a, b]) => candidates(a).includes(b)
    && ratingText(get(a), get(b)).includes('適用モータ容量は各社の軽負荷の定格（三菱電機は LD、富士電機は HND）で比べています。')),
  ratingText(get('FR-F820-5.5K'), get('FRN5.5G2P-2J')));

/* ---- 22. サーマルのトリップクラス（D120 追記47・設計 D122） ---- */

/**
 * クラスが両方にあって違う組を外す分岐は、順番表43 の実データ（旧形・代替ともクラス20）では通らないので、
 * 仮想の組で固定する（設計 8-1「実データで0件になる分岐は仮想の組で固定する」）。整定範囲を同じにし、
 * 後継にもしておくのは、外れた理由がクラスだけであることを確かめるため（範囲や後継で外れても PASS しないように）。
 */
const tcBase = { category: 'thermal', maker: '仮想', modelStatus: 'catalog-confirmed', evidence: {} };
const tcDev = (id, tripClass, successorId) => ({ ...tcBase, id, model: id, ...(successorId ? { successorId } : {}),
  specs: { protect: '2E', setRangeA: { min: 4, max: 6 }, ...(tripClass ? { tripClass } : {}) } });
const tcDevs = [tcDev('TC-20', '20', 'TC-10'), tcDev('TC-10', '10'), tcDev('TC-20B', '20'), tcDev('TC-NONE'), tcDev('TC-NONE2')];
loadDevices(tcDevs);
const tcCat = getCategory('thermal');
const tcDevOf = (id) => tcDevs.find((d) => d.id === id);
const tcCand = (from, to) => computeCompatibles(tcDevOf(from), tcCat).find((c) => c.id === to);
const tcPanel = (from, to) => {
  const c = tcCand(from, to);
  return c ? tcCat.detailPanels(tcDevOf(from), c).find((p) => p.title === 'トリップクラス') ?? null : undefined;
};
check('トリップクラスが両方にあって違うサーマルの組は、整定範囲が同じで後継に指定されていても、どちらの向きでも候補に出ない（仮想の組 クラス20 ⇔ クラス10。D120 追記47）',
  tcCand('TC-20', 'TC-10') === undefined && tcCand('TC-10', 'TC-20') === undefined
    && tcCat.gate(tcDevOf('TC-10'), tcDevOf('TC-20B')) === false && tcCat.gate(tcDevOf('TC-20B'), tcDevOf('TC-20')) === true);
check('トリップクラスが両方にあって同じサーマルの組は候補に出て、「トリップクラス」の枠が「クラス20 同一」と言う（D122）',
  tcPanel('TC-20', 'TC-20B')?.body === 'クラス20 同一' && tcPanel('TC-20', 'TC-20B')?.tone === 'ok', JSON.stringify(tcPanel('TC-20', 'TC-20B')));
const tcOneSide = [['TC-20', 'TC-NONE', '基準はクラス20、候補はトリップクラスの登録がありません。'], ['TC-NONE', 'TC-20', '基準はトリップクラスの登録がありません、候補はクラス20。']];
check('トリップクラスを片方だけが持つサーマルの組は、どちらの向きでも候補に出て、橙の枠が持つ側のクラスを言い「クラスを確かめる」と言う（同じクラスとみなさない。D120 追記47）',
  tcOneSide.every(([a, b, head]) => { const p = tcPanel(a, b); return p?.tone === 'warn' && p.body.startsWith(head) && p.body.includes('クラスを確かめる'); }),
  tcOneSide.map(([a, b]) => JSON.stringify(tcPanel(a, b))).join(' / '));
check('トリップクラスを両方とも持たないサーマルの組は候補に出て、「トリップクラス」の枠を出さない（クラスを登録する前の画面のまま。D122 11-3）',
  tcPanel('TC-NONE', 'TC-NONE2') === null, JSON.stringify(tcPanel('TC-NONE', 'TC-NONE2')));

/**
 * 実データ：クラスを持たない既存のサーマルどうしの組が、クラスを入れる前と変わらないこと。
 * クラスを見ない gate（今の gate からクラスの判定だけを除いたもの）を、ここで書き直して比べる。
 * 同じ関数を呼ぶと、クラスの判定が持たない組まで外しても一致してしまう。
 */
loadDevices(thermals);
const tcReal = devicesOf('thermal');
// 重なり率の計算そのもの（rangeOverlap）は借りる。確かめたいのは gate の中のクラスの判定で、重なり率ではないため
const rangeOnlyGate = (a, m) => !isSeriesScope(a) && a.id !== m.id
  && (a.id === m.successorId || rangeOverlap(a.specs?.setRangeA, m.specs?.setRangeA) >= OVERLAP_THRESHOLD);
const hasClass = (d) => d.specs?.tripClass != null;
const noClass = tcReal.filter((d) => !hasClass(d) && !isSeriesScope(d));
let tcPairsKept = 0;
const tcPairsBad = [];
for (const m of noClass) {
  const got = new Set(computeCompatibles(m, tcCat).filter((c) => !hasClass(c)).map((c) => c.id));
  const want = noClass.filter((a) => rangeOnlyGate(a, m)).map((a) => a.id);
  tcPairsKept += want.length;
  if (got.size !== want.length || want.some((id) => !got.has(id))) tcPairsBad.push(m.model);
}
check(`トリップクラスを持たないサーマル ${noClass.length} 件どうしの候補の組 ${tcPairsKept} 組は、クラスを見ない比べ方（整定範囲の重なり率 ${OVERLAP_THRESHOLD} 以上か後継）で選ぶ組と全部一致する（D122 11-5）`,
  noClass.length > 0 && tcPairsKept > 0 && tcPairsBad.length === 0, tcPairsBad.slice(0, 5).join(' '));
const tcExcluded = tcReal.flatMap((m) => tcReal.filter((a) => rangeOnlyGate(a, m) && !tcCat.gate(a, m)).map((a) => [m, a]));
/**
 * 実データで外れる組は件数を決め打ちで見る。「外れた組はすべて正しい」とだけ書くと0組で黙って通り、
 * 外れる組が増えても気づかないので、件数そのものを固定する。外す分岐は上の仮想の組が見る。
 *
 * 順番表43（C17004）はクラス20 だけで、外れる組は0組だった。順番表44（富士 C23027・C21001）で
 * クラス10A の TeSys D 10件（LRD01・LRD313 系など。シュナイダーのデータシートの値）を足し、
 * 整定範囲の重なる クラス10A ⇔ クラス20 の組が外れるようになった：LRD313・LRD3136（9-13A）・LRD318・LRD3186（12-18A）と、
 * 重なる C17004 の型式との両方向で 96組（2026-12-29 に、登録の前後でクラスを見ない gate と比べて数えた）。
 * LRD01・LRD02・LRD05 系（0.1〜1A）は C17004 の型式（2.5A 以上）と範囲が重ならないので、もともと候補に出ない。
 * 富士 C21003（2021年5月）でクラス10A の TeSys K 4件（LR7K0321・LR2K0321 が 10-14A、LR7K0322・LR2K0322 が 12-16A。
 * シュナイダーのデータシートの値）を足し、外れる組が 96組増えた：10-14A の2件は C17004 の 9-13A の8件・12-18A の8件と、
 * 12-16A の2件は 12-18A の8件と、どれも両方向で（2×16×2 + 2×8×2）。増えた組はすべて LR7K・LR2K を片側に持ち、
 * 既存どうしの外れる組 96組は変わっていない（2027-01-01 に、登録の前後で外れる組を全部書き出して比べた）。
 * 富士 C26001（2026年4月）でクラス20 の LRD1522（17-25A）・LRD22L（17-24A）を足し、クラス20 は 60 → 62 件になった。外れる組は
 * 192組のまま：範囲の重なる クラス10A の LRD318・LRD3186（12-18A）とは重なり率がしきい値に届かず、もともと候補の組にならない
 * （2027-01-02 に、登録の前後でこの検査の外れた組の数を比べた）。
 * クラスの違う型式をまた登録して外れる組が変わったら、この検査が落ちるので、消えた組を数えて報告し、期待を直す。
 */
const TC_EXCLUDED_PAIRS = 192;
const tcClassCount = (v) => tcReal.filter((d) => d.specs?.tripClass === v).length;
check(`サーマルの実データでクラスを理由に候補から外れる組は ${TC_EXCLUDED_PAIRS} 組で、すべて両方がクラスを持ち、クラス10A ⇔ クラス20 の組（クラスを持つ ${tcReal.filter(hasClass).length} 件はクラス20 が ${tcClassCount('20')} 件・クラス10A が ${tcClassCount('10A')} 件。外れたのは ${tcExcluded.length} 組。D120 追記47）`,
  tcClassCount('20') === 62 && tcClassCount('10A') === 14 && tcClassCount('20') + tcClassCount('10A') === tcReal.filter(hasClass).length
    && tcExcluded.length === TC_EXCLUDED_PAIRS
    && tcExcluded.every(([m, a]) => hasClass(m) && hasClass(a) && new Set([m.specs.tripClass, a.specs.tripClass]).size === 2
      && [m.specs.tripClass, a.specs.tripClass].sort().join() === '10A,20'),
  tcExcluded.slice(0, 5).map(([m, a]) => `${m.model}→${a.model}`).join(' '));
const tcMixed = tcReal.flatMap((m) => computeCompatibles(m, tcCat).filter((c) => hasClass(m) !== hasClass(c)).map((c) => [m, c]));
check(`サーマルの実データで、クラスを片方だけが持つ候補の組 ${tcMixed.length} 組のカードは、すべて「クラスを確かめる」の枠を出す（0組なら NG。D120 追記47）`,
  tcMixed.length > 0 && tcMixed.every(([m, c]) => tcCat.detailPanels(m, c).some((p) => p.title === 'トリップクラス' && p.body.includes('クラスを確かめる'))),
  `${tcMixed.length} 組`);

/**
 * 取付先の接触器（`mountsOn`）がどちらかに無い組は、「取付先が違う」と言わずに「確かめる」と言う（レビューの指摘。2026-12-27）。
 * 直す前は、登録が無いだけの組が「同一メーカーだが取付可能な接触器が異なる」「接触器も交換が必要」と出ていた
 * （シュナイダーの LRD1508 → LRD08L は、資料で新旧とも「D09-D32用」）。既存どうしの組で表示が変わったのは 3,655組
 * （同一メーカーの文から 1,205組・接触器も交換の文から 2,450組。直す前後の全組を数えた）で、件数を固定する。
 * 並びは直す前のまま（同じメーカーは warn、別メーカーは ng の位置）なので、既存の並びを見る検査（18）は変わらない。
 */
const fitPairs = tcReal.flatMap((m) => computeCompatibles(m, tcCat).map((c) => [m, c]));
const noMount = (d) => !(d.specs?.mountsOn || []).length;
const fitBad = fitPairs.filter(([m, c]) => (c.fitLevel.level === 'unknown') !== (noMount(m) || noMount(c)));
const fitUnknownOld = fitPairs.filter(([m, c]) => c.fitLevel.level === 'unknown' && !hasClass(m) && !hasClass(c)).length;
const lrdFit = fitPairs.find(([m, c]) => m.model === 'LRD1508' && c.model === 'LRD08L')?.[1];
const lrdPanel = lrdFit && tcCat.detailPanels(fitPairs.find(([m, c]) => c === lrdFit)[0], lrdFit).find((p) => p.title === '取付適合');
check(`サーマルの取付適合は、どちらかが取付先の接触器を持たない組だけ「取付先の接触器の登録がないので、取付できる接触器を確かめる」と言う（全 ${fitPairs.length} 組。クラスを持たない既存どうしで該当するのは 3655 組。LRD1508 → LRD08L も同じ文）`,
  fitBad.length === 0 && fitUnknownOld === 3655 && lrdPanel?.body === '取付先の接触器の登録がないので、取付できる接触器を確かめる' && lrdPanel.tone === 'warn',
  `食い違い ${fitBad.length} 組 / 既存どうし ${fitUnknownOld} 組 / ${JSON.stringify(lrdPanel)}`);

const tcSummaryRow = (model) => tcCat.summary(tcReal.find((d) => d.model === model)).find((r) => r.label === 'トリップクラス');
check('確認画面のスペック欄の「トリップクラス」は、クラスを持つ型式だけに出る（LRD1508 は「クラス20」、クラスを持たない TH-T18 には行が無い。D122 11-2）',
  tcSummaryRow('LRD1508')?.value === 'クラス20' && tcSummaryRow('TH-T18') === undefined, JSON.stringify([tcSummaryRow('LRD1508'), tcSummaryRow('TH-T18')]));

/* ---- シュナイダー 富士 Rep No. C21003 の1対1の11行（2027-01-01） ---- */

/**
 * C21003 の旧形11件（接触器8・サーマル3）は、候補の先頭に表の代替（後継）が出ること。接触器の8組は、旧形も代替も直流操作か
 * コイル AC/DC24〜60V で定格を仕様欄に持たない（順番表56 の BD・BNE と同じ）ので、後継のほかに候補が無く、
 * ほかの型式の候補にも出ないこと。定格を誰かが仕様欄に入れると、AC200V の3極機の候補に DC24V や4極 AC-1 の機種が並ぶ。
 * サーマルの LR3D14L6 は C17004 の代替で、C21003 で生産終了になったので、LR3D15146A1 の後継の連鎖の終わりが LR3D14L になる。
 */
loadDevices([...magnets, ...thermals]);
const C21003_PAIRS = [
  ['contactor', 'LC1D40A6BD', 'LC1D40A6BNE'], ['contactor', 'LC1D40ABD', 'LC1D40ABNE'],
  ['contactor', 'LC1D50A6BD', 'LC1D50A6BNE'], ['contactor', 'LC1D50ABD', 'LC1D50ABNE'],
  ['contactor', 'LC1D65A6BD', 'LC1D65A6BNE'], ['contactor', 'LC1D65ABD', 'LC1D65ABNE'],
  ['contactor', 'LC1DT60ABD', 'LC1DT60ABNE'], ['contactor', 'LC1D326MD', 'LC1D32MD'],
  ['thermal', 'LR3D14L6', 'LR3D14L'], ['thermal', 'LR7K0321', 'LR2K0321'], ['thermal', 'LR7K0322', 'LR2K0322'],
];
const c21Model = (cat, model) => devicesOf(cat).find((d) => d.model === model);
const c21Bad = C21003_PAIRS.filter(([catId, from, to]) => {
  const m = c21Model(catId, from);
  const cs = m ? computeCompatibles(m, getCategory(catId)) : [];
  return !(m?.discontinued && cs[0]?.model === to && cs[0].isSuccessor && !c21Model(catId, to)?.discontinued);
}).map(([, from, to]) => `${from}→${to}`);
check(`富士 C21003 の旧形 ${C21003_PAIRS.length} 件は生産終了で、候補の先頭に表の代替が後継として出て、代替は発売中（接触器 8・サーマル 3。C17004 の代替だった LR3D14L6 を含む）`,
  c21Bad.length === 0, c21Bad.join(' '));
const c21Contactors = new Set(C21003_PAIRS.filter(([c]) => c === 'contactor').flatMap(([, f, t]) => [f, t]));
const c21Own = C21003_PAIRS.filter(([c]) => c === 'contactor').map(([, from]) => computeCompatibles(c21Model('contactor', from), getCategory('contactor')).map((c) => c.model));
const c21Leak = ['contactor', 'starter'].flatMap((catId) => devicesOf(catId).flatMap((m) => computeCompatibles(m, getCategory(catId))
  .filter((c) => c21Contactors.has(c.model) && c.id !== m.successorId).map((c) => `${m.model} → ${c.model}`)));
const c21AltCands = C21003_PAIRS.filter(([c]) => c === 'contactor').flatMap(([, , to]) => computeCompatibles(c21Model('contactor', to), getCategory('contactor')).map((c) => `${to} → ${c.model}`));
check(`C21003 の接触器 ${c21Contactors.size} 件（直流操作 BD・MD、コイル AC/DC24〜60V の BNE、4極 AC-1 の LC1DT60A）は、旧形の候補が後継の1件だけで、代替に候補が無く、後継として以外はほかの接触器・電磁開閉器の候補に出ない（定格を仕様欄に持たない。順番表56・D120 追記56）`,
  c21Own.length === 8 && c21Own.every((cs) => cs.length === 1) && c21Leak.length === 0 && c21AltCands.length === 0,
  [...c21Leak, ...c21AltCands].slice(0, 5).join(' '));
const l6Chain = successorChain(c21Model('thermal', 'LR3D15146A1'), store.byId).map((d) => d.model);
check('C17004 の LR3D15146A1 の後継の連鎖は LR3D14L6 → LR3D14L（LR3D14L6 が C21003 で生産終了になったため。終わりは発売中の LR3D14L）',
  l6Chain.join(' ') === 'LR3D14L6 LR3D14L', l6Chain.join(' → '));
const lr7k = computeCompatibles(c21Model('thermal', 'LR7K0321'), getCategory('thermal'))[0];
check('LR7K0321（1E）の後継 LR2K0321（2E）のカードの保護方式は「上がる」側で、欠相保護を失う注意を出さない（資料の「欠相保護付きになります」）',
  lr7k?.model === 'LR2K0321' && lr7k.protectDiff?.level === 'up', JSON.stringify(lr7k?.protectDiff));

console.log('');
if (failures.length) {
  console.error(`互換判定テスト失敗: ${failures.length} / ${n} 項目が NG`);
  process.exit(1);
}
console.log(`互換判定テスト成功: ${n} / ${n} 項目すべて PASS`);
console.log(`  候補が算出できた型式 ${withCandidates.length} / ${all.length} 件`);
