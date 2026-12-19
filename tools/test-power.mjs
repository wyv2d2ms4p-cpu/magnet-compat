/**
 * 電源（`power`）の候補と段の振り分けの検査。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` 8章（D111）。守っていること：
 * - 登録した型式は、8-1 の3型式（生産の状態も後継も持たない）と、オムロンの推奨代替品の資料の旧形・代替だけ（多くても少なくても落ちる）
 * - 後継は候補の条件を問わず先頭に出て、入力電圧・出力電流・外形・端子の違いがカードの確認項目に出る（D120 追記14）
 * - 種類（DC 電源・冗長モジュール）が違う組は、どの段にも出ない
 * - DC 電源：出力電圧（公称）が同じ／入力の種類と範囲が基準機を含む／定格出力電流が同じか大きい、の組だけが出る。
 *   定格出力電流が小さい組・入力の範囲を含まない組・値が片方に無い組は出ない
 * - DC 電源の上の段は、調整範囲が基準機を含み、端子の方式と DIN レールが同じ組だけ。それ以外は下の段に出て、確認項目が出る
 * - 冗長モジュール：入力の数が同じ／入力電圧の範囲を含む／入力1つあたりの電流と出力電流が同じか大きい、の組だけが出る
 *
 * 実データに当たる組が無い性質（電流が小さい組など）は、この検査の中だけで作った仮のレコードで確かめる。
 * 対象0件のまま PASS する検査を作らない（`CLAUDE.md`「検査を足すとき」）ので、見た件数を名前と条件に入れる。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeTiers, checkRows } from '../src/core/tiers.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import { powerCandidate, powerInputsCover, powerKindOf, POWER_DC, POWER_REDUNDANCY } from '../src/categories/power.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const DATA = JSON.parse(readFileSync(join(ROOT, 'data', 'power.json'), 'utf8'));
loadDevices(DATA);
const cat = getCategory('power');
const all = devicesOf('power');
const byId = new Map(all.map((d) => [d.id, d]));

console.log('電源の検査\n');

/*
 * 登録の一覧は 8-1 の表の3型式。検査の中に書くのは、8-1 の表が設計文書の決定で、データから読むと
 * 「データにあるものが正しい」になってしまうため。足すときは設計文書と一緒にここを直す。
 */
const EXPECTED = [
  ['PWR_PHOENIX_1159037', 'TRIO3-PS/1AC/24DC/5'],
  ['PWR_PHOENIX_2866310', 'TRIO-PS/1AC/24DC/ 5'],
  ['PWR_PHOENIX_2907380', 'TRIO2-DIODE/12-24DC/2X10/1X20'],
];
/*
 * オムロン GSCC-312B p.1〜4 の表の書き写し（D120 追記14）。データから作ると、旧形と代替の行がずれても通るため、別に持つ。
 * 直取付の旧形は 推奨代替① S8FS-G100□□C、DIN レール取付の旧形（末尾 D 付き）は ② …CD が後継。
 * `S82J-10012BD` は表が DC12V の行に DC24V 品を書いているので登録しない（誤記とみられ、12V の負荷に 24V を案内するおそれ）。
 * `S82J-10015F2` は表に無い。`10005F`・`10012F` には 2 の付く形があるので、そろえて作りたくなるが作らない。
 */
const S82J_TABLE = {
  5: ['A A1 A2 B B1 B2 C C1 C2 D D1 D2 E E1 E2 F F1 F2', 'AD BD CD DD ED FD'],
  12: ['A A1 A2 B B1 B2 C C1 C2 D D1 D2 E E1 E2 F F1 F2', 'AD CD DD ED FD'],
  15: ['A A1 A2 B B1 B2 C C1 C2 D D1 D2 E E1 E2 F F1', 'AD BD CD DD ED FD'],
  24: ['A D', 'AD DD'],
};
const S82J_PAIRS = Object.entries(S82J_TABLE).flatMap(([v, cols]) => cols.flatMap((col, i) => {
  const vv = String(v).padStart(2, '0');
  return col.split(' ').map((x) => [`S82J-100${vv}${x}`, `S8FS-G100${vv}C${i ? 'D' : ''}`]);
}));
/*
 * オムロン 2006198.pdf p.2 の2つの表の書き写し（S8E1 → S8VM。D120 追記14）。1行が表の1行で、左が旧形、右が推奨代替。
 * 資料は画面の写しの画像なので、表を2回別々に読み取って突き合わせたものを書き写した。
 * コネクタ（C・F・H）は一部の行にしか無い。空欄の行にそろえて作らない。
 */
const S8E1_PAIRS = `
01005 A B G H > 01505
01012 A B C G H > 01512
01015 A B G > 01515
01024 A B G > 01524
01505 A B C G > 01505
01512 A B G > 01512
01515 A B G > 01515
01524 A B G > 01524
02505 A B G > 03005
02512 A B G H > 03012
02515 A B G > 03015
02524 A B G > 03024
05005 A B G > 05005
05012 A B G > 05012
05015 A B G > 05015
05024 A B G > 05024
01005 D E > 01505C
01012 D E F > 01512C
01015 D E > 01515C
01024 D E > 01524C
01505 D E > 01505C
01512 D E > 01512C
01515 D E > 01515C
01524 D E > 01524C
02505 D E F > 03005C
02512 D E F > 03012C
02515 D E > 03015C
02524 D E > 03024C
05005 D E > 05005C
05012 D E > 05012C
05015 D E > 05015C
05024 D E F > 05024C`.trim().split('\n').flatMap((line) => {
  const [left, to] = line.split(' > ');
  const [code, ...types] = left.split(' ');
  return types.map((t) => [`S8E1-${code}${t}`, `S8VM-${to}`]);
});
/** 旧形 → 資料の推奨代替（後継）。登録の件数の期待値もここから数える */
const OMRON_PAIRS = [...S82J_PAIRS, ...S8E1_PAIRS];
{
  // 形式の「-100」「-010」などの後ろの2桁が出力電圧の記号。表の写しか data が1桁ずれると、12V の負荷に 24V の後継を案内する。
  // 電圧を data に持たない S8E1 では、値の比べではこの取り違えを止められないので、形式の記号で見る
  const volt = (model) => /-G?\d{3}(05|12|15|24)[A-Z]*\d?$/.exec(model)?.[1];
  const bad = OMRON_PAIRS.filter(([from, to]) => !volt(from) || volt(from) !== volt(to));
  check(`オムロンの旧形 ${OMRON_PAIRS.length} 型式と後継は、形式の電圧の記号（05・12・15・24）が同じ（12V 品に 24V 品を案内しない）`,
    OMRON_PAIRS.length > 0 && bad.length === 0, bad.slice(0, 5).map((p) => p.join('→')).join('・'));
}
const OMRON_OLD = OMRON_PAIRS.map(([m]) => m);
const OMRON_NEW = [...new Set(OMRON_PAIRS.map(([, c]) => c))];
const TOTAL = EXPECTED.length + OMRON_OLD.length + OMRON_NEW.length;
const phoenix = all.filter((d) => EXPECTED.some(([id]) => id === d.id));
const omron = all.filter((d) => d.maker === 'オムロン');
const byModel = new Map(all.map((d) => [d.model, d]));
{
  const got = phoenix.map((d) => [d.id, d.model]).sort((x, y) => x[0].localeCompare(y[0]));
  const gotOmron = omron.map((d) => d.model).sort();
  const want = [...OMRON_OLD, ...OMRON_NEW].sort();
  check(`登録は 8-1 の3型式（id と型式の綴り）と、オムロンの資料の表の旧形 ${OMRON_OLD.length}・代替 ${OMRON_NEW.length} 型式だけ（登録 ${all.length} 件）`,
    all.length === TOTAL && JSON.stringify(got) === JSON.stringify(EXPECTED) && JSON.stringify(gotOmron) === JSON.stringify(want),
    [...gotOmron.filter((m) => !want.includes(m)).map((m) => `表に無い ${m}`), ...want.filter((m) => !gotOmron.includes(m)).map((m) => `登録に無い ${m}`), JSON.stringify(got)].join('・'));
  const flagged = phoenix.filter((d) => 'discontinued' in d || 'successorId' in d);
  check(`8-1 の ${phoenix.length} 型式は生産の状態（discontinued）と後継（successorId）をキーごと持たない（D111）`,
    phoenix.length === 3 && flagged.length === 0, flagged.map((d) => d.model).join('・'));
  const badPair = OMRON_PAIRS.filter(([m, c]) => byModel.get(m)?.discontinued !== true || byId.get(byModel.get(m)?.successorId)?.model !== c);
  const badNew = OMRON_NEW.filter((m) => !byModel.has(m) || 'discontinued' in byModel.get(m) || 'successorId' in byModel.get(m));
  check(`オムロンの旧形 ${OMRON_OLD.length} 型式は生産終了で、後継が資料の表の推奨代替と一致する。代替 ${OMRON_NEW.length} 型式は生産の状態も後継も持たない`,
    OMRON_OLD.length > 0 && badPair.length === 0 && badNew.length === 0, [...badPair.map((x) => x.join('→')), ...badNew].join('・'));
  check('S82J-10012BD（表の誤記とみられる行）と S82J-10015F2（表に無い形）は登録していない（D120 追記14）',
    byModel.has('S82J-10012B') && byModel.has('S82J-10015F1') && !byModel.has('S82J-10012BD') && !byModel.has('S82J-10015F2'));
  const badVolt = S82J_PAIRS.filter(([m, c]) => {
    const v = Number(/^S82J-100(\d\d)/.exec(m)[1]);
    return byModel.get(m)?.specs.outputVoltageV !== v || byModel.get(c)?.specs.outputVoltageV !== v;
  });
  check(`S82J の ${S82J_PAIRS.length} 組は、旧形と後継の出力電圧が同じ（DC12V の行に 24V 品が混ざる表の誤記を取り込まない）`,
    S82J_PAIRS.length === 74 && badVolt.length === 0, badVolt.map((x) => x.join('→')).join('・'));
  /*
   * 資料に形式ごとの定格出力電流の欄が無い。5V だけ p.5 に「20A → 16A」とある。容量と電圧から計算して足すと、
   * 下の段の候補の条件（電流が同じか大きい）が、資料に無い値で通るようになる。
   */
  const badA = omron.filter((d) => (d.specs.outputVoltageV === 5 ? d.specs.ratedOutputCurrentA !== (d.discontinued ? 20 : 16) : 'ratedOutputCurrentA' in d.specs));
  const noteA = omron.filter((d) => !('ratedOutputCurrentA' in d.specs) && !/定格出力電流は(、形式ごとに書いた欄が)?資料に無いので登録していない|定格出力電流は、形式ごとに書いた欄が資料に無いので登録していない/.test(d.evidence.specs.srcNote));
  check('オムロンの定格出力電流は、資料に値がある DC5V タイプだけが持ち（旧形 20A・S8FS-G 16A）、ほかは持たない理由が出典の文にある',
    omron.length > 0 && badA.length === 0 && noteA.length === 0, [...badA, ...noteA].map((d) => d.model).join('・'));
}
{
  const kinds = all.map((d) => `${d.model}:${powerKindOf(d)}`);
  check('種類は 2866310・1159037 が DC 電源、2907380 が冗長モジュール',
    powerKindOf(byId.get('PWR_PHOENIX_2866310')) === POWER_DC && powerKindOf(byId.get('PWR_PHOENIX_1159037')) === POWER_DC
      && powerKindOf(byId.get('PWR_PHOENIX_2907380')) === POWER_REDUNDANCY, kinds.join('・'));
}

/** 全型式で段を作る。例外（入力の範囲の書式違い・todoOrder の抜けなど）はここで1回だけ拾う */
let tiersError = '';
const tiersOf = new Map(all.map((m) => {
  try { return [m.id, computeTiers(m, cat, {})]; } catch (e) {
    tiersError ||= `${m.model}: ${e.message}`;
    return [m.id, { successor: [], exact: [], classMatch: [], rework: [] }];
  }
}));
check(`全 ${all.length} 型式で、段とカード（確認項目・やること）が例外で止まらずに作れる`, all.length === TOTAL && !tiersError, tiersError);

const edges = { successor: [], exact: [], classMatch: [], rework: [] };
for (const m of all) for (const tier of Object.keys(edges)) for (const c of tiersOf.get(m.id)[tier]) edges[tier].push([m, c]);
/** 5V の旧形どうしの下の段の組。入力の範囲が基準機を含む形だけ（記号なし＝両方の AC、1＝AC100V 系と DC、2＝AC200V 系） */
const same5V = (m, c) => {
  const kind = (d) => /^S82J-10005[A-F]([12]?)D?$/.exec(d.model)?.[1];
  const [a, b] = [kind(m), kind(c)];
  return a !== undefined && b !== undefined && (a === b || (a === '2' && b === ''));
};
{
  const low = edges.classMatch;
  const phx = low.filter(([m, c]) => m.maker !== 'オムロン' || c.maker !== 'オムロン');
  const other = low.filter(([m, c]) => m.maker === 'オムロン' && c.maker === 'オムロン' && !same5V(m, c)).map(([m, c]) => `${m.model}→${c.model}`);
  const old5 = omron.filter((d) => /^S82J-10005/.test(d.model));
  const want5 = old5.flatMap((m) => old5.filter((c) => c.id !== m.id && same5V(m, c))).length;
  check(`段の本数は 上の段 0本・配線変更 0本・後継 ${OMRON_PAIRS.length}本（旧形1件に1本）で、Phoenix Contact が入る下の段は 2866310 → 1159037 の1本だけ（オムロンとの他社の組は 0）`,
    edges.exact.length === 0 && edges.rework.length === 0 && edges.successor.length === OMRON_PAIRS.length
      && phx.length === 1 && phx[0][0].id === 'PWR_PHOENIX_2866310' && phx[0][1].id === 'PWR_PHOENIX_1159037',
    `上 ${edges.exact.length}・下 ${phx.map(([m, c]) => `${m.model}→${c.model}`).join('・') || 'なし'}・後継 ${edges.successor.length}・配線変更 ${edges.rework.length}`);
  check(`オムロンどうしの下の段は、定格出力電流が分かる DC5V だけ：入力の範囲を含む旧形どうし ${want5}本と、S8FS-G10005C ⇔ S8FS-G10005CD`,
    want5 > 0 && low.length === want5 + 3 && JSON.stringify(other.sort()) === JSON.stringify(['S8FS-G10005C→S8FS-G10005CD', 'S8FS-G10005CD→S8FS-G10005C'].sort()),
    `下 ${low.length}・${other.join('・')}`);
}

// ---- 後継のカード（D120 追記14） ----
{
  const bad = [];
  const seen = { input: 0, current: 0, terminal: 0, body: 0 };
  for (const [from, to] of OMRON_PAIRS) {
    const m = byModel.get(from);
    const t = tiersOf.get(m.id);
    const c = t.successor[0];
    if (t.successor.length !== 1 || c.model !== to || computeCompatibles(m, cat, {})[0]?.id !== c.id || t.classMatch.some((x) => x.id === c.id)) { bad.push(`${from}: 先頭の後継が ${c?.model}`); continue; }
    const st = (k) => c.checks?.find((x) => x.key === k)?.state;
    const eq = (f) => JSON.stringify(f(m)) === JSON.stringify(f(byModel.get(to)));
    // 資料で違うと分かっている値は「違う」、値が無ければ「登録の無い項目」。「同じ」に倒れていたら違いが隠れる
    if (!eq((d) => d.specs.inputRanges)) { seen.input++; if (st('inputRanges') !== 'differs') bad.push(`${from}: 入力電圧 ${st('inputRanges')}`); }
    if (!eq((d) => d.specs.terminal)) { seen.terminal++; if (st('terminal') !== 'differs') bad.push(`${from}: 端子 ${st('terminal')}`); }
    if (st('body') !== (m.dims ? 'differs' : 'missing')) bad.push(`${from}: 外形 ${st('body')}`); else if (m.dims) seen.body++;
    const wantA = m.specs.outputVoltageV === 5 ? 'field' : 'missing';
    if (st('ratedOutputCurrentA') !== wantA) bad.push(`${from}: 出力電流 ${st('ratedOutputCurrentA')}`); else if (wantA === 'field') seen.current++;
    if (/使え|互換/.test([...c.checks.map((x) => x.note), ...c.guide.todos].join(''))) bad.push(`${from}: 使える・互換と言っている`);
  }
  check(`旧形 ${OMRON_PAIRS.length} 型式の先頭は資料の推奨代替で、カードに違いが出る（入力電圧 ${seen.input}・端子 ${seen.terminal}・外形 ${seen.body}・出力電流が小さくなる ${seen.current} 枚。値の無い項目は「登録の無い項目」）`,
    OMRON_PAIRS.length > 0 && bad.length === 0 && Object.values(seen).every((x) => x > 0), bad.slice(0, 5).join('・'));
  check('後継のカードで比べる行（onSuccessor）は 入力電圧・定格出力電流・外形・端子の方式の4つだけ',
    JSON.stringify(cat.checkDefs.filter((d) => d.onSuccessor === true).map((d) => d.key)) === JSON.stringify(['inputRanges', 'ratedOutputCurrentA', 'body', 'terminal']));
  const lowKeys = edges.classMatch.flatMap(([, c]) => c.checks.map((x) => x.key)).filter((k) => ['inputRanges', 'ratedOutputCurrentA', 'body'].includes(k));
  check(`入力電圧・定格出力電流・外形（上下の空きを見ない）の行は後継のカードだけで、下の段のカード ${edges.classMatch.length} 枚に出ない`,
    edges.classMatch.length > 0 && lowKeys.length === 0, lowKeys.slice(0, 3).join('・'));
}
{
  // S8E1 の note（D120 追記14）。基板・端子上向き・コネクタが後継に無いこと、DC 入力不可、終了は「予定」の資料であること
  const old = omron.filter((d) => /^S8E1-/.test(d.model));
  const need = [];
  for (const m of old) {
    const t = m.model.at(-1);
    const want = {
      端子: 'CFH'.includes(t) ? m.note.startsWith('旧形はコネクタ、後継はねじ端子台だけ') : m.note.startsWith('端子の並びが変わる'),
      上向き: 'BEG'.includes(t) === /端子上向きのタイプは後継に無く/.test(m.note),
      基板: 'GH'.includes(t) === /基板タイプは後継に無く/.test(m.note),
      DC入力: /後継は DC 入力不可/.test(m.note) && m.specs.inputRanges.some((r) => r.kind === '直流'),
      外形: /外形・取付寸法が違う/.test(m.note),
      終了予定: /2007年3月末生産終了予定/.test(m.note),
      販売状況: /S8VM は今の販売状況が未確認/.test(m.note),
    };
    for (const [k, ok] of Object.entries(want)) if (!ok) need.push(`${m.model}: ${k}`);
  }
  const vm = omron.filter((d) => /^S8VM-/.test(d.model));
  const badVm = vm.filter((d) => !d.note.startsWith('今の販売状況は未確認') || d.specs.inputRanges.some((r) => r.kind === '直流'));
  check(`S8E1 の ${old.length} 型式の note は、端子・後継に無いタイプ・DC 入力不可・外形・生産終了「予定」の資料であることを言い、代替の S8VM ${vm.length} 型式の note は「今の販売状況は未確認」で始まる`,
    old.length === S8E1_PAIRS.length && old.length === 89 && vm.length === 24 && need.length === 0 && badVm.length === 0, [...need.slice(0, 5), ...badVm.map((d) => d.model)].join('・'));
  /*
   * 資料に形式ごとの出力電圧の欄が無い（形式の数字とみられるが、書いた場所が無い）。数字から読んで足すと、
   * 下の段の候補の条件に使われるので、持たないことと、その理由が出典に書いてあることを見る。
   */
  const v = [...old, ...vm].filter((d) => 'outputVoltageV' in d.specs || !/出力電圧・定格出力電流は、形式ごとに書いた欄が資料に無いので登録していない/.test(d.evidence.specs.srcNote));
  check(`S8E1・S8VM の ${old.length + vm.length} 型式は出力電圧を持たず、持たない理由が出典の文にある`, old.length + vm.length > 0 && v.length === 0, v.map((d) => d.model).join('・'));
}
{
  // 旧形の note は、誤配線・直流での給電・電流の不足につながる違いを言っていること
  const need = [];
  for (const m of omron.filter((d) => /^S82J-/.test(d.model))) {
    const conn = m.specs.terminal.input === 'コネクタ';
    if (conn ? !m.note.startsWith('旧形はコネクタ、後継はねじ端子台') : !m.note.startsWith('端子の並びが後継では入力と出力で逆になる')) need.push(`${m.model}: 端子`);
    if (m.specs.inputRanges.some((r) => r.kind === '直流') !== /DC で給電しているときは/.test(m.note)) need.push(`${m.model}: DC 入力`);
    if ((m.specs.outputVoltageV === 5) !== /20A から 16A に下がる/.test(m.note)) need.push(`${m.model}: 出力電流`);
    if (!/外付けダイオードが要る/.test(m.note)) need.push(`${m.model}: 直列運転`);
    // 直取付の旧形は DIN レールに付けていることがあるので、もう一方の推奨代替を書く。DIN レール取付の旧形の代替は1つだけ
    const other = `S8FS-G100${String(m.specs.outputVoltageV).padStart(2, '0')}CD`;
    if (/D$/.test(m.model) && m.mounting === 'DINレール' ? m.note.includes(other) : !(m.mounting === '直接取付' && m.note.includes(`もう一方の推奨代替 ${other}`) && m.note.includes('S82Y-FSG-F32'))) need.push(`${m.model}: もう一方の代替・金具`);
  }
  check('S82J の note は端子の並び（コネクタは線の処理）で始まり、DC 入力・5V の電流・直列運転のダイオード・もう一方の代替と金具の注意を、当てはまる型式だけに言う',
    omron.length > 0 && need.length === 0, need.slice(0, 5).join('・'));
}

{
  const crossPairs = all.flatMap((m) => all.filter((c) => c.id !== m.id && powerKindOf(c) !== powerKindOf(m)).map((c) => [m, c]));
  const shown = crossPairs.filter(([m, c]) => Object.values(tiersOf.get(m.id)).flat().some((x) => x.id === c.id) || cat.gate(c, m, {}) || powerCandidate(c, m));
  check(`種類が違う組（DC 電源と冗長モジュール、${crossPairs.length} 組）は、どの段にも出ない（出た組 ${shown.length}）`,
    crossPairs.length === 2 * (TOTAL - 1) && shown.length === 0, shown.map(([m, c]) => `${m.model}→${c.model}`).join('・'));
}

// ---- 2866310 → 1159037（実データの下の段の組） ----
const trio = byId.get('PWR_PHOENIX_2866310');
const trio3 = byId.get('PWR_PHOENIX_1159037');
const diode = byId.get('PWR_PHOENIX_2907380');
const variant = (base, id, patch, top = {}) => ({ ...base, ...top, id, model: id, specs: { ...base.specs, ...patch } });
{
  /*
   * 上の検査は実データでは空振りしうる：DC 電源は入力の数を持たず、冗長モジュールは出力電圧（公称）を持たないので、
   * 種類を見る行を消しても、ほかの値の不在で候補から落ちる（実装を壊して確かめた）。
   * そこで、相手の種類の値を全部持ち、種類の綴りだけが違う仮のレコードで、種類そのものを見ていることを確かめる。
   */
  const dcLooksLikeDiode = variant(diode, 'TEST-KIND-DC', { powerType: POWER_DC });
  const diodeLooksLikeDc = variant(trio3, 'TEST-KIND-RED', { powerType: POWER_REDUNDANCY });
  check('仮：相手の種類の値を全部持ち、種類だけが違う型式は候補に出ない（冗長モジュールの基準に DC 電源、DC 電源の基準に冗長モジュール）',
    powerCandidate(dcLooksLikeDiode, diode) === false && powerCandidate(diodeLooksLikeDc, trio) === false
      && powerCandidate(variant(diode, 'TEST-SAME-RED', {}), diode) === true && powerCandidate(variant(trio3, 'TEST-SAME-DC', {}), trio) === true);
}
{
  const t = tiersOf.get(trio.id);
  const card = t.classMatch.find((c) => c.id === trio3.id);
  // 入力の範囲を含むかは、1159037 の範囲（資料の許容差から計算した 85〜264V AC）に依る（data/power.json の srcNote）。
  check('2866310 を基準にすると 1159037（TRIO3）は下の段に出て、上の段には出ない（調整範囲・端子が違うので上の段の条件を満たさない）',
    !!card && !t.exact.some((c) => c.id === trio3.id) && cat.gate(trio3, trio, {}) === false && powerCandidate(trio3, trio) === true,
    `下 ${t.classMatch.map((c) => c.model).join('・') || 'なし'}・上 ${t.exact.map((c) => c.model).join('・') || 'なし'}`);
  const st = (k) => card?.checks.find((r) => r.key === k)?.state;
  const states = card ? card.checks.map((r) => `${r.key}:${r.state}`).join('・') : '';
  check('そのカードの確認項目：調整範囲は「現場で確認」（22.5〜29.5V と 24〜28V）、端子の方式・外形・出力を下げる温度は「違う」、並列・直列と DIN レールは「同じ」',
    !!card && card.checks.length === 6 && st('outputVoltageAdjustV') === 'field' && st('terminal') === 'differs'
      && st('outline') === 'differs' && st('deratingFromC') === 'differs' && st('connection') === 'same' && st('dinRail') === 'same'
      && card.checks.find((r) => r.key === 'outputVoltageAdjustV').base === '22.5〜29.5V'
      && card.checks.find((r) => r.key === 'outputVoltageAdjustV').cand === '24〜28V', states);
  const todos = card?.guide.todos || [];
  check('そのカードのやることの先頭は「今の出力電圧の設定値が、候補の調整範囲（24〜28V）に入るか確かめる」で、端子・外形・温度の行もある',
    todos[0] === '今の出力電圧の設定値が、候補の調整範囲（24〜28V）に入るか確かめる'
      && todos.some((s) => s.startsWith('端子の方式が違う')) && todos.some((s) => s.startsWith('外形が違う'))
      && todos.some((s) => s.includes('60℃から出力電力を下げる')), todos.join(' ／ '));
  const said = card ? [...card.checks.map((r) => r.note), ...todos].join('\n') : '';
  check('そのカードの文面は「使える」「互換」と言わない（事実と何を確かめるかまで）', !!card && !/使え|互換/.test(said), said.match(/.{0,20}(使え|互換).{0,20}/)?.[0]);
}
{
  // 逆向き。1159037 は直流でも受ける（100〜240V DC ±10%）が、2866310 の資料に直流入力が無い。
  // 入力の種類が基準機の入力を含まないので、出さない（D111 の条件3）。ほかの条件（電圧・電流）は満たすことも見て、
  // 出ない理由が入力の種類だけであることを確かめる
  const shown = Object.values(tiersOf.get(trio3.id)).flat().map((c) => c.model);
  check('1159037 を基準にすると 2866310 は出ない（1159037 は直流入力も受け、2866310 の資料に直流入力が無いので、入力の種類を含まない）',
    shown.length === 0 && powerInputsCover(trio, trio3) === false && powerInputsCover(trio3, trio) === true
      && trio.specs.outputVoltageV === trio3.specs.outputVoltageV && trio.specs.ratedOutputCurrentA >= trio3.specs.ratedOutputCurrentA,
    `出た候補: ${shown.join('・') || 'なし'}`);
  const dropDC = { ...trio3, id: 'TEST-TRIO3-AC', model: 'TEST-TRIO3-AC', specs: { ...trio3.specs, inputRanges: trio3.specs.inputRanges.filter((r) => r.kind === '交流') } };
  check('仮：1159037 から直流入力だけを除くと、2866310 が候補の条件を満たす（逆向きで出ない理由が直流入力だけであることの裏）',
    powerCandidate(trio, dropDC) === true);
}

// ---- 仮のレコード（DC 電源） ----
{
  const small = variant(trio3, 'TEST-2.5A', { ratedOutputCurrentA: 2.5 });
  const big = variant(trio3, 'TEST-10A', { ratedOutputCurrentA: 10 });
  const none = variant(trio3, 'TEST-NOA', {});
  delete none.specs.ratedOutputCurrentA;
  check('仮：定格出力電流が基準機より小さい型式（5A の基準に 2.5A）は、どの段にも出ない（D111「出さない」）',
    powerCandidate(small, trio) === false && cat.gate(small, trio, {}) === false);
  check('仮：大きい型式（10A）は出て、電流が片方に無い型式は出ない（値の不在を「同じか大きい」とみなさない）',
    powerCandidate(big, trio) === true && powerCandidate(none, trio) === false && powerCandidate(trio, none) === false);
  // 登録に足して段の組み立てまで通す。小さい型式が下の段にも出ないこと
  loadDevices([...DATA, small, big]);
  const t = computeTiers(trio, cat, {});
  loadDevices(DATA);
  const ids = Object.values(t).flat().map((c) => c.id);
  check('仮：2.5A と 10A を登録に足すと、2866310 の候補は 1159037 と 10A の2件で、2.5A は出ない',
    ids.length === 2 && ids.includes(trio3.id) && ids.includes('TEST-10A') && !ids.includes('TEST-2.5A'), ids.join('・'));
}
{
  const narrow = variant(trio3, 'TEST-100-240', { inputRanges: [{ kind: '交流', phases: 1, minV: 100, maxV: 240, text: '仮' }] });
  const threePh = variant(trio3, 'TEST-3PH', { inputRanges: [{ kind: '交流', phases: 3, minV: 85, maxV: 264, text: '仮' }] });
  const dcOnly = variant(trio3, 'TEST-DC', { inputRanges: [{ kind: '直流', minV: 85, maxV: 264, text: '仮' }] });
  const noIn = variant(trio3, 'TEST-NOIN', {});
  delete noIn.specs.inputRanges;
  check('仮：入力電圧の範囲が基準機の範囲を含まない型式（85〜264V の基準に 100〜240V）は出ない',
    powerCandidate(narrow, trio) === false && cat.gate(narrow, trio, {}) === false);
  check('仮：相数が違う（1相の基準に3相）・交流を受けない（直流だけ）・入力が登録に無い型式は出ない',
    powerCandidate(threePh, trio) === false && powerCandidate(dcOnly, trio) === false && powerCandidate(noIn, trio) === false && powerCandidate(trio, noIn) === false);
  const v12 = variant(trio3, 'TEST-12V', { outputVoltageV: 12 });
  check('仮：出力電圧（公称）が違う型式（24V の基準に 12V）は出ない', powerCandidate(v12, trio) === false);
}
{
  // 上の段の条件（8-2）。2866310 を写して1項目ずつ変える
  const twin = variant(trio, 'TEST-TWIN', {});
  const wider = variant(trio, 'TEST-WIDE', { outputVoltageAdjustV: { min: 22, max: 30 } });
  const push = variant(trio, 'TEST-PUSH', { terminal: { input: 'プッシュイン', output: 'プッシュイン' } });
  const rail = variant(trio, 'TEST-RAIL', { dinRail: 'NS 15（仮）' });
  const noAdj = variant(trio, 'TEST-NOADJ', {});
  delete noAdj.specs.outputVoltageAdjustV;
  check('仮：すべて同じ組と、調整範囲が基準機を含んで広い組は上の段（gate が通す）',
    cat.gate(twin, trio, {}) === true && cat.gate(wider, trio, {}) === true);
  check('仮：端子の方式だけ・DIN レールだけが違う組、調整範囲が片方に無い組は上の段に入らず、下の段の候補になる',
    [push, rail, noAdj].every((x) => cat.gate(x, trio, {}) === false && powerCandidate(x, trio) === true));
  // 上の段の条件と表の行がそろっていること。DIN レールだけが違う組が下の段に出たとき、表に「違う」が出ないと
  // 違いが見えない（PR のレビューで dinRail の行を足した）。
  const railRow = checkRows(cat, trio, rail).find((r) => r.key === 'dinRail');
  check('仮：DIN レールだけが違う組のカードには、DIN レールの行が「違う」で出る（上の段の条件が表に見える）',
    railRow?.state === 'differs', railRow ? `${railRow.state}（${railRow.base} → ${railRow.cand}）` : '行なし');
  loadDevices([...DATA, twin, push]);
  const t = computeTiers(trio, cat, {});
  loadDevices(DATA);
  const pushCard = t.classMatch.find((c) => c.id === 'TEST-PUSH');
  check('仮：登録に足すと、すべて同じ組は上の段だけに、端子だけが違う組は下の段に出て、端子の方式だけが「違う」',
    t.exact.some((c) => c.id === 'TEST-TWIN') && !t.classMatch.some((c) => c.id === 'TEST-TWIN')
      && !!pushCard && pushCard.checks.every((r) => (r.key === 'terminal' ? r.state === 'differs' : r.state === 'same')),
    pushCard ? pushCard.checks.map((r) => `${r.key}:${r.state}`).join('・') : `上 ${t.exact.map((c) => c.id)}・下 ${t.classMatch.map((c) => c.id)}`);
  const cc = computeCompatibles(trio, cat, {}).map((c) => c.id);
  check('実データで 2866310 の上の段は0件（computeCompatibles と tiers の上の段がどちらも0件）', cc.length === 0 && tiersOf.get(trio.id).exact.length === 0, cc.join('・'));
}

// ---- 仮のレコード（冗長モジュール） ----
{
  const twin = variant(diode, 'TEST-DIODE', {});
  const drop = variant(diode, 'TEST-DROP', { voltageDropV: 0.6 });
  const oneIn = variant(diode, 'TEST-1IN', { inputCount: 1 });
  const weak = variant(diode, 'TEST-5A', { ratedInputCurrentPerInputA: 5 });
  const lowOut = variant(diode, 'TEST-OUT10', { ratedOutputCurrentA: 10 });
  const narrow = variant(diode, 'TEST-12-24', { inputRanges: [{ kind: '直流', minV: 12, maxV: 24, text: '仮' }] });
  check('仮：冗長モジュールは、入力の数が違う・入力1つあたりの電流が小さい・出力電流が小さい・入力電圧の範囲を含まない組を出さない',
    [oneIn, weak, lowOut, narrow].every((x) => powerCandidate(x, diode) === false) && powerCandidate(twin, diode) === true && powerCandidate(drop, diode) === true);
  loadDevices([...DATA, twin, drop]);
  const t = computeTiers(diode, cat, {});
  loadDevices(DATA);
  const dropCard = t.classMatch.find((c) => c.id === 'TEST-DROP');
  const twinCard = t.classMatch.find((c) => c.id === 'TEST-DIODE');
  const keys = (card) => (card ? card.checks.map((r) => r.key).sort().join('・') : '');
  check('仮：冗長モジュールの候補は下の段に出て（8-3 に上の段の条件が無い）、確認項目は端子・外形・電圧の下がりの3つだけ',
    t.exact.length === 0 && !!twinCard && !!dropCard && keys(twinCard) === ['outline', 'terminal', 'voltageDropV'].sort().join('・'),
    `上 ${t.exact.length}・下 ${t.classMatch.map((c) => c.id).join('・')} ／ 項目 ${keys(twinCard)}`);
  check('仮：電圧の下がりだけが違う組（0.5V と 0.6V）は、電圧の下がりだけが「違う」で、やることに負荷側の電圧の行がある',
    !!dropCard && dropCard.checks.every((r) => (r.key === 'voltageDropV' ? r.state === 'differs' : r.state === 'same'))
      && dropCard.guide.todos.some((s) => s.includes('負荷側に届く電圧')), dropCard ? dropCard.checks.map((r) => `${r.key}:${r.state}`).join('・') : '');
}
{
  // DC 電源の確認項目は 8-2 の5つと、上の段の条件の DIN レールの6つ。冗長モジュール側の行（電圧の下がり）を DC 電源の組に出さない
  const keys = checkRows(cat, trio, trio3).map((r) => r.key).sort();
  check('DC 電源の組の確認項目は、調整範囲・端子の方式・外形・並列直列・出力を下げる温度（8-2）と、上の段の条件の DIN レールの6つ',
    JSON.stringify(keys) === JSON.stringify(['connection', 'deratingFromC', 'dinRail', 'outline', 'outputVoltageAdjustV', 'terminal']), keys.join('・'));
}

// ---- 書式違いを黙って読み飛ばさない ----
{
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  const badKind = variant(trio3, 'TEST-BADKIND', { powerType: 'DC 電源' });
  const noPhase = variant(trio3, 'TEST-NOPHASE', { inputRanges: [{ kind: '交流', minV: 85, maxV: 264, text: '仮' }] });
  check('仮：種類の綴り違い・相数の無い交流入力は、候補の判定で例外になる（「解析できないから出さない」に倒さない）',
    throws(() => powerCandidate(badKind, trio)) && throws(() => powerCandidate(noPhase, trio)));
}

{
  const notes = all.map((m) => cat.emptyNote(m));
  check(`候補0件の説明は、基準機の種類の条件だけを言う（全 ${all.length} 型式）`,
    notes.length === TOTAL && notes.every((s) => typeof s === 'string' && s.includes('候補にしています'))
      && cat.emptyNote(diode).includes('冗長モジュール') && cat.emptyNote(trio3).includes('DC 電源'), notes.join(' ／ '));
}

console.log('');
if (failures.length) {
  console.error(`電源の検査失敗: ${failures.length} / ${n} 項目 NG`);
  process.exit(1);
}
console.log(`電源の検査成功: ${n} / ${n} 項目すべて PASS`);
