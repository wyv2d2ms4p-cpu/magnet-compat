/**
 * ファイバアンプどうしの比べ方（D120 追記39・設計 D123。`docs/design-common-alternates.md` 12章）の検査。
 *
 * 公式の表の値と data の突き合わせは `tools/test-optex-sensors.mjs` が持つ。ここは判定と画面の決まりを見る：
 *   - 仮想の組で、12-4 の条件を1つずつだけ崩すと候補に出ない（どれか1つでも見落とすと、そこが黙って「同じ」になる）
 *   - 後継の組は値が違っても今までどおり出て、カードの枠が「違う」「登録がありません」を言う
 *   - ファイバアンプでない基準の組は、この章を入れる前の gate と全部一致する
 *   - 0件パネルが名乗る条件が、比べる経路の必要条件になっている
 *
 * 実データにまだ無い分岐（メーカー違い・読めない電源電圧・候補の側だけ値が無い など）は仮想の組で固定する
 * （「対象0件で PASS」にしないため。設計 8-1）。
 *
 *   node tools/test-fiber-amp.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeCompatibles, isSeriesScope } from '../src/core/compat.mjs';
import {
  sensorGate, sensorEmptyNote, fiberPanels, fiberItems, isFiberAmp, polarityOK, wireCount, methodOK,
  FIBER_EMPTY_NOTE, FIBER_UNIT_NOTE,
} from '../src/categories/sensor-common.mjs';
import '../src/categories/sensors.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CATEGORIES = ['proximity', 'photo', 'ultrasonic', 'special'];
const records = CATEGORIES.flatMap((id) => JSON.parse(readFileSync(join(ROOT, 'data', `${id}.json`), 'utf8')));
loadDevices(records);

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

console.log('ファイバアンプどうしの比べ方（D123）の検査\n');

/* ---------- 仮想の組 ---------- */

/** 条件をすべて満たす基準と候補。ここから1項目ずつ崩す */
const base = {
  category: 'photo', maker: 'メーカーA', modelStatus: 'catalog-confirmed', evidence: {},
  specs: {
    compatGroup: 'ファイバアンプ', outputSpec: 'NPN', voltage: 'DC12-24V', lightColor: '赤色', lightWavelengthNM: 632,
    controlOutputCount: 1, connectionType: 'コード式', amplifierType: '連結型の親機',
  },
};
const dev = (id, over = {}, specOver = {}, drop = []) => {
  const specs = { ...base.specs, ...specOver };
  for (const k of drop) delete specs[k];
  return { ...base, id, model: id, ...over, specs };
};
const M = dev('M');
const A = dev('A', {}, { outputSpec: 'NPN/PNP NO/NC(4芯)', lightWavelengthNM: 660, voltage: 'DC12-30V' });

check('仮想：12-4 の条件をすべて満たす組は候補に出る（候補の電源電圧の範囲が広い・波長だけが違う・候補が NPN/PNP 切替）', sensorGate(A, M));

const BREAKS = [
  ['メーカーが違う', dev('x', { maker: 'メーカーB' })],
  ['光源の色が違う（赤色→赤外）', dev('x', {}, { lightColor: '赤外' })],
  ['出力の数が違う（1→2。多い側でも出さない）', dev('x', {}, { controlOutputCount: 2 })],
  ['出力極性が交わらない（NPN→PNP）', dev('x', {}, { outputSpec: 'PNP' })],
  ['接続が違う（コード式→コネクタ式）', dev('x', {}, { connectionType: 'コネクタ式' })],
  ['種類が違う（親機→子機）', dev('x', {}, { amplifierType: '連結型の子機' })],
  ['種類が違う（親機→単独型）', dev('x', {}, { amplifierType: '単独型' })],
  ['候補の電源電圧の上限が低い（DC12-24V→DC12-15V）', dev('x', {}, { voltage: 'DC12-15V' })],
  ['候補の電源電圧の下限が高い（DC12-24V→DC18-30V）', dev('x', {}, { voltage: 'DC18-30V' })],
  ['候補の電源電圧が読めない綴り（DC12〜24V）', dev('x', {}, { voltage: 'DC12〜24V' })],
  ['候補の電源電圧が逆順（DC30-12V。範囲として読むと基準の範囲を含まないだけに見える）', dev('x', {}, { voltage: 'DC30-12V' })],
  ['互換キーが同じでも、光源の色が違う', dev('x', { compatKey: 'K' }, { lightColor: '赤外' })],
];
for (const [label, a] of BREAKS) {
  const m = a.compatKey ? dev('M', { compatKey: a.compatKey }) : M;
  check(`仮想：${label}組は、ほかの条件が同じでも候補に出ない`, !sensorGate(a, m));
}

const KEYS = [['lightColor', '光源の色'], ['controlOutputCount', '出力の数'], ['outputSpec', '出力の形式'], ['connectionType', '接続'],
  ['amplifierType', '種類'], ['voltage', '電源電圧']];
const missBad = KEYS.flatMap(([k, label]) => [
  ...(sensorGate(dev('x', {}, {}, [k]), M) ? [`候補に${label}が無い`] : []),
  ...(sensorGate(dev('x'), dev('M2', {}, {}, [k])) ? [`基準に${label}が無い`] : []),
  ...(sensorGate(dev('x', {}, {}, [k]), dev('M2', {}, {}, [k])) ? [`両方に${label}が無い`] : []),
]);
check(`仮想：比べる ${KEYS.length} 項目のどれか1つでも値が片方か両方に無い組は、ほかが同じでも比べる経路では候補に出ない（向きごと・項目ごとの ${KEYS.length * 3} 通り）`,
  missBad.length === 0, missBad.join('・'));

check('仮想：波長だけが片方に無い組は候補に出る（波長は比べる条件ではない）', sensorGate(dev('x', {}, {}, ['lightWavelengthNM']), M));

{
  const photo = { ...base, id: 'P', model: 'P', specs: { outputSpec: 'NPN NO(3線式)', voltage: 'DC12-24V', compatGroup: 'PH小型アンプ', detectMethod: '透過形' } };
  const fiberLikeGroup = dev('F', {}, { compatGroup: 'PH小型アンプ' });
  check('仮想：光電センサとファイバアンプの組は、どちらの向きにも候補に出ない（互換系列が違う）', !sensorGate(photo, M) && !sensorGate(M, photo));
  // 互換キーの経路は値を見ずに通すので、ファイバアンプの分岐がその前にあることを、互換キーをそろえた組で確かめる
  const photoK = { ...photo, compatKey: 'K' };
  const fiberK = dev('FK', { compatKey: 'K' });
  const emptyK = dev('EK', { compatKey: 'K' }, {}, ['lightColor', 'controlOutputCount', 'connectionType', 'amplifierType', 'voltage']);
  check('仮想：互換キーが同じでも、光電センサとファイバアンプの組はどちらの向きにも候補に出ない（ファイバアンプの分岐が互換キーの経路より前）',
    !sensorGate(photoK, fiberK) && !sensorGate(fiberK, photoK));
  check('仮想：互換キーが同じでも、比べる値の無いファイバアンプどうしの組はどちらの向きにも候補に出ない',
    !sensorGate(emptyK, fiberK) && !sensorGate(fiberK, emptyK));
  check('仮想：比べる値を持っていても、互換系列が「ファイバアンプ」でない型式は、この比べ方を通らない（光電センサの決まりで比べる）',
    !isFiberAmp(fiberLikeGroup) && fiberItems(fiberLikeGroup, M) === null && fiberPanels(M, fiberLikeGroup).length === 0);
}

{
  // 後継の組は値が違っても出る（追記39 に後継を外す言葉は無い。設計 12-4）。枠で違い・登録の無さを言う
  const S = dev('S', {}, { lightColor: '赤外', controlOutputCount: 2, connectionType: 'コネクタ式', amplifierType: '単独型', voltage: 'DC12-15V' }, ['lightWavelengthNM']);
  const mOld = dev('OLD', { successorId: 'S' }, {}, []);
  const panels = fiberPanels(mOld, S);
  const byTitle = Object.fromEntries(panels.map((p) => [p.title, p]));
  const differ = ['光源の色', '出力の数', '接続', '種類', '電源電圧'].filter((t) => byTitle[t]?.tone !== 'warn' || !/→/.test(byTitle[t]?.body ?? ''));
  check('仮想：後継の組は、光源の色・出力の数・接続・種類・電源電圧が違っても候補に出て、その5つの枠が橙で「基準→候補」の値を言う',
    sensorGate(S, mOld) && differ.length === 0, differ.join('・'));
  check('仮想：電源電圧の狭い後継の枠は、盤の電源電圧が候補の範囲に入るか確かめさせる（D29 の言い方）',
    /盤の電源電圧が候補の範囲（DC12-15V）に入るか確かめる/.test(byTitle['電源電圧']?.body ?? ''), byTitle['電源電圧']?.body);

  const bif = dev('BIF', { successorId: 'D4' }, {}, ['lightColor', 'lightWavelengthNM', 'controlOutputCount', 'outputSpec', 'connectionType', 'amplifierType', 'voltage']);
  const d4 = dev('D4');
  const p2 = Object.fromEntries(fiberPanels(bif, d4).map((p) => [p.title, p]));
  const p3 = Object.fromEntries(fiberPanels(d4, bif).map((p) => [p.title, p]));
  const missingText = KEYS.map(([, label]) => label).filter((t) => {
    const b2 = p2[t]?.body ?? '';
    const b3 = p3[t]?.body ?? '';
    return p2[t]?.tone !== 'warn' || !/^基準は.*の登録がありません、候補は/.test(b2) || !/同じとはみなしていません/.test(b2)
      || !/、候補は.*の登録がありません。/.test(b3);
  });
  check('仮想：値が片方に無い項目の枠は橙で、無い側（基準の側・候補の側の両方の向き）を名指しし「同じとはみなしていません」と言う（D122 と同じ形）',
    sensorGate(d4, bif) && missingText.length === 0, missingText.join('・'));
  const both = Object.fromEntries(fiberPanels(bif, dev('BIF2', {}, {}, ['lightColor', 'controlOutputCount'])).map((p) => [p.title, p]));
  check('仮想：両方に無い項目にも枠が出る（黙ると「比べて差が無い」と読めるため。設計 12-6）',
    /基準も候補も光源の色の登録がありません/.test(both['光源の色']?.body ?? '') && both['光源の色']?.tone === 'warn', both['光源の色']?.body);
}

{
  const sw = Object.fromEntries(fiberPanels(dev('M', {}, { outputSpec: 'NPN/PNP NO/NC(4芯)' }), dev('x', {}, { outputSpec: 'PNP' })).map((p) => [p.title, p]));
  check('仮想：基準が NPN/PNP 切替で候補が片方の極性だけの組は候補に出て、出力の形式の枠が橙で今の設定を確かめさせる（極性の比べ方は既存の polarityOK）',
    sensorGate(dev('x', {}, { outputSpec: 'PNP' }), dev('M', {}, { outputSpec: 'NPN/PNP NO/NC(4芯)' })) && sw['出力の形式']?.tone === 'warn' && /今の設定/.test(sw['出力の形式']?.body ?? ''),
    sw['出力の形式']?.body);
  const wl = Object.fromEntries(fiberPanels(M, A).map((p) => [p.title, p]));
  check('仮想：光源の色が同じで波長が違う組の光源の枠は橙で、両方の波長を言う（追記39 の言葉は「色」なので候補からは外さない）',
    wl['光源の色']?.tone === 'warn' && /632nm→660nm/.test(wl['光源の色']?.body ?? ''), wl['光源の色']?.body);
}

/* ---------- 実データ ---------- */

const fibers = devicesOf('photo').filter(isFiberAmp);
const allPairs = CATEGORIES.flatMap((c) => devicesOf(c).flatMap((m) => computeCompatibles(m, getCategory(c)).map((a) => ({ m, a }))));
const fiberPairs = allPairs.filter(({ m }) => isFiberAmp(m));
const successorPairs = fiberPairs.filter(({ m, a }) => a.id === m.successorId);
const cmpPairs = fiberPairs.filter(({ m, a }) => a.id !== m.successorId);

check(`実データ：ファイバアンプ ${fibers.length} 件が基準の組は ${fiberPairs.length} 組で、後継 ${successorPairs.length} 組（この章の前と同じ）と比べる経路 ${cmpPairs.length} 組`,
  fibers.length === 40 && successorPairs.length === 29 && cmpPairs.length === 12 && fiberPairs.length === 41,
  `ファイバアンプ ${fibers.length}・組 ${fiberPairs.length}・後継 ${successorPairs.length}・比べる経路 ${cmpPairs.length}`);

{
  const withSucc = fibers.filter((m) => m.successorId);
  const lost = withSucc.filter((m) => !computeCompatibles(m, getCategory('photo')).some((a) => a.id === m.successorId));
  check(`実データ：後継を持つファイバアンプ ${withSucc.length} 件は、すべて後継が候補に出る（値の違い・登録の無さで後継が消えない）`,
    withSucc.length === 29 && lost.length === 0, lost.map((m) => m.model).join('・'));
}

{
  const badCmp = cmpPairs.filter(({ m, a }) => !a.discontinued || m.discontinued || m.maker !== a.maker
    || fiberItems(a, m).some((x) => x.level !== 'same'));
  check(`実データ：比べる経路の ${cmpPairs.length} 組は、どれも同じメーカーの発売中の型式が基準・生産終了品が候補で、比べる項目がすべて両方にあって合う`,
    cmpPairs.length > 0 && badCmp.length === 0, badCmp.map(({ m, a }) => `${m.model} → ${a.model}`).join('・'));
}

{
  // ファイバアンプが基準でない組は、この章を入れる前の gate と全部一致する（この章の分岐は `isFiberAmp(m)` のときだけ）
  const legacyGate = (a, m) => {
    if (!polarityOK(a, m)) return false;
    const wm = wireCount(m);
    const wa = wireCount(a);
    if (wm && wa && wm !== wa) return false;
    if (a.id === m.successorId) return true;
    if (a.compatKey && a.compatKey === m.compatKey) return true;
    if (a.specs?.compatGroup && a.specs.compatGroup === m.specs?.compatGroup) {
      if (m.category === 'proximity') return a.specs?.threadSize === m.specs?.threadSize;
      return methodOK(a.specs?.detectMethod, m.specs?.detectMethod);
    }
    return false;
  };
  let bases = 0;
  let pairs = 0;
  const diffs = [];
  for (const c of CATEGORIES) {
    const pool = devicesOf(c).filter((d) => !isSeriesScope(d));
    for (const m of pool.filter((d) => !isFiberAmp(d))) {
      bases++;
      for (const a of pool) {
        if (a.id === m.id) continue;
        pairs++;
        if (legacyGate(a, m) !== sensorGate(a, m)) diffs.push(`${m.model} ← ${a.model}`);
      }
    }
  }
  check(`実データ：ファイバアンプでない基準 ${bases} 件の組 ${pairs} 組は、この章の前の gate と判定が全部一致する`, bases > 0 && pairs > 0 && diffs.length === 0, diffs.slice(0, 5).join('・'));
}

{
  const nonFiberWithUnit = allPairs.filter(({ m, a }) => !(isFiberAmp(m) && isFiberAmp(a))
    && getCategory(m.category).detailPanels(m, a).some((p) => p.title === 'ファイバユニット'));
  const fiberWithout = fiberPairs.filter(({ m, a }) => {
    const panels = getCategory('photo').detailPanels(m, a);
    return !panels.some((p) => p.title === 'ファイバユニット' && p.body === FIBER_UNIT_NOTE && p.tone === 'warn')
      || panels.filter((p) => ['光源の色', '出力の数', '出力の形式', '接続', '種類', '電源電圧'].includes(p.title)).length !== 6;
  });
  check(`実データ：ファイバアンプどうしの ${fiberPairs.length} 組のカードには、比べる6項目の枠と、検出距離を比べていないことを言うファイバユニットの枠（橙）が出て、それ以外の ${allPairs.length - fiberPairs.length} 組には出ない`,
    fiberPairs.length > 0 && allPairs.length - fiberPairs.length > 0 && fiberWithout.length === 0 && nonFiberWithUnit.length === 0,
    [...fiberWithout, ...nonFiberWithUnit].slice(0, 5).map(({ m, a }) => `${m.model} → ${a.model}`).join('・'));
  const forbidden = fiberPairs.flatMap(({ m, a }) => getCategory('photo').detailPanels(m, a)).filter((p) => /使用できません|使えません|交換できます/.test(p.body));
  check('実データ：ファイバアンプの枠は「使用できません」「交換できます」のような断定をしない', forbidden.length === 0, forbidden.slice(0, 3).map((p) => p.body).join('・'));
}

/* ---------- 0件パネル ---------- */

{
  const note = FIBER_EMPTY_NOTE.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const zero = fibers.filter((m) => computeCompatibles(m, getCategory('photo')).length === 0);
  const photoZero = devicesOf('photo').filter((m) => !isFiberAmp(m) && computeCompatibles(m, getCategory('photo')).length === 0);
  check(`0件パネル：候補0件のファイバアンプ ${zero.length} 件はファイバアンプの文、ファイバアンプでないフォトスイッチ ${photoZero.length} 件は今までの文を出す`,
    zero.length > 0 && photoZero.length > 0 && zero.every((m) => sensorEmptyNote(m) === FIBER_EMPTY_NOTE)
      && photoZero.every((m) => sensorEmptyNote(m) === sensorEmptyNote()),
    zero.map((m) => m.model).join('・'));
  // 文が名乗る条件 → 比べる経路の必要条件。崩した仮想の組（上の BREAKS）が出ないことと、ここの対応で、名乗る条件が gate にあることを確かめる
  const TERMS = ['メーカー指定の後継品', '同じメーカー', '光源の色', '出力の数', '接続', '種類', '出力極性', '電源電圧の範囲が今の機器の範囲を含む',
    '値が登録されていない型式は、比べて候補にはしません', '光電センサとは比べません', '検出距離は組み合わせるファイバユニットで決まるので比べていません'];
  const missing = TERMS.filter((t) => !note.includes(t));
  check('0件パネル：ファイバアンプの文は、後継の経路と比べる経路の条件（メーカー・光源の色・出力の数・接続・種類・出力極性・電源電圧・値の無い型式・光電センサ・検出距離）を名乗る',
    missing.length === 0, missing.join('・'));
  // 判定（fiberItems・fiberMatch）を通さず、文の語を specs から直接読む述語にする。判定の関数で確かめると、判定が誤っていても一致してしまう
  const volt = (d) => { const x = /^DC(\d+)-(\d+)V$/.exec(d.specs?.voltage ?? ''); return x ? [Number(x[1]), Number(x[2])] : null; };
  const pol = (d) => ['NPN', 'PNP'].filter((p) => (d.specs?.outputSpec ?? '').includes(p));
  const sameKey = (a, m, k) => a.specs?.[k] != null && a.specs[k] === m.specs?.[k];
  const named = (a, m) => a.maker === m.maker && isFiberAmp(a) && isFiberAmp(m)
    && ['lightColor', 'controlOutputCount', 'connectionType', 'amplifierType'].every((k) => sameKey(a, m, k))
    && pol(a).some((p) => pol(m).includes(p))
    && !!volt(a) && !!volt(m) && volt(a)[0] <= volt(m)[0] && volt(a)[1] >= volt(m)[1];
  const passed = fiberPairs.filter(({ m, a }) => a.id !== m.successorId).filter(({ m, a }) => !named(a, m));
  check('0件パネル：文が名乗る条件は、比べる経路で通った組が全件満たす（必要条件の宣言が真）', cmpPairs.length > 0 && passed.length === 0,
    passed.map(({ m, a }) => `${m.model} → ${a.model}`).join('・'));
  check('0件パネル：ファイバアンプの文は、その画面でどの条件で外れたかを言わない（基準機しか受け取らないので知らない）',
    /どの条件で外れたかはこの画面では判別できません/.test(note) && !/(のため|なので)候補がありません/.test(note));
}

/* ---------- 並び順（仮想の登録。実データでは比べる経路の候補が全部生産終了品で、並びの検査が空振りするため） ---------- */

{
  // 登録順はわざと逆（生産終了の比較候補 → 発売中の比較候補 → 後継）。後継 → 発売中 → 生産終了（追記35）に並べ直されること
  const vm = dev('VM', { successorId: 'VS' });
  const vOld = dev('VOLD', { discontinued: true });
  const vNew = dev('VNEW');
  const vSucc = dev('VS', { discontinued: true });
  loadDevices([vOld, vNew, vSucc, vm]);
  const got = computeCompatibles(vm, getCategory('photo')).map((a) => a.id);
  const cmpNew = got.filter((id) => id === 'VNEW').length;
  const cmpOld = got.filter((id) => id === 'VOLD').length;
  check('仮想：ファイバアンプの候補は、後継 → 発売中の比較候補 → 生産終了の比較候補の順に並ぶ（後継が生産終了品でも先頭。追記35）',
    cmpNew > 0 && cmpOld > 0 && JSON.stringify(got) === JSON.stringify(['VS', 'VNEW', 'VOLD']), got.join(' → '));
  loadDevices(records);
}

console.log(failures.length
  ? `\nファイバアンプの検査に失敗: ${failures.length} / ${n} 項目\n  ${failures.join('\n  ')}`
  : `\nファイバアンプの検査成功: ${n} / ${n} 項目すべて PASS`);
if (failures.length) process.exit(1);
