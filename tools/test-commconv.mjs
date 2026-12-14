/**
 * 通信変換器（`commconv`）の候補の検査。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` 9章（D112）。守っていること：
 * - 登録した型式は 9章の1型式だけ（多くても少なくても落ちる）。生産の状態も後継も持たず、
 *   値は製品ページの説明文の6つだけ（伝送距離・電源電圧などのキーを置かない）
 * - 実データでは候補が0件で、0件パネルの文は候補にする5条件を言う
 * - プロトコル・光の波長・光コネクタ・ファイバの種類・光のポート数のどれか1つだけが違う型式は出ない（5通り）
 * - 条件の値が片方に無い型式は出ない（値の不在を「同じ」とみなさない）
 * - 最大伝送速度が小さい型式は出ず、同じか大きい型式は出る
 * - 書式違いは例外で止まる（黙って候補から消さない）
 *
 * 実データに当たる組が無い性質は、この検査の中だけで作った仮のレコードで確かめる。
 * 仮のレコードは実データの1件を写して1項目ずつ変える。実データの値が変わっても「1つだけ違う」の意味が保たれるため。
 * 対象0件で PASS する検査を作らない（`CLAUDE.md`「検査を足すとき」）ので、見た件数を名前と条件に入れる。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeTiers } from '../src/core/tiers.mjs';
import { commconvCandidate, COMMCONV_SAME_KEYS } from '../src/categories/protocol-converter.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

const DATA = JSON.parse(readFileSync(join(ROOT, 'data', 'commconv.json'), 'utf8'));
loadDevices(DATA);
const cat = getCategory('commconv');
const all = devicesOf('commconv');

console.log('通信変換器の検査\n');

/*
 * 登録の一覧は 9章の1型式。検査の中に書くのは、9章が設計文書の決定で、データから読むと
 * 「データにあるものが正しい」になってしまうため。足すときは設計文書と一緒にここを直す。
 */
const EXPECTED = [['CMC_PHOENIX_2708274', 'PSI-MOS-PROFIB/FO 850 E']];
/** 9章が入れると決めた値（製品ページの説明文の分）。これ以外のキーを置かない */
const EXPECTED_SPEC_KEYS = ['fiberTypes', 'maxDataRateMbps', 'opticalConnector', 'opticalPortCount', 'opticalWavelengthNM', 'protocol'];
check('カテゴリ commconv が登録されている', !!cat);
{
  const got = all.map((d) => [d.id, d.model]).sort((x, y) => x[0].localeCompare(y[0]));
  check(`登録は 9章の1型式（id と型式の綴り）だけ（登録 ${all.length} 件）`, JSON.stringify(got) === JSON.stringify(EXPECTED), JSON.stringify(got));
  const flagged = all.filter((d) => 'discontinued' in d || 'successorId' in d || 'dims' in d);
  check(`全 ${all.length} 型式が生産の状態・後継・外形をキーごと持たない（D112）`, all.length === 1 && flagged.length === 0,
    flagged.map((d) => d.model).join('・'));
  const keys = all.map((d) => Object.keys(d.specs || {}).sort());
  check('値は説明文の6つ（プロトコル・最大伝送速度・波長・光コネクタ・光のポート数・ファイバの種類）だけで、伝送距離・電源電圧などのキーを持たない',
    all.length === 1 && keys.every((k) => JSON.stringify(k) === JSON.stringify(EXPECTED_SPEC_KEYS)), JSON.stringify(keys));
}

const base = all[0];
const variant = (id, patch) => ({ ...base, id, model: id, specs: { ...base.specs, ...patch } });
const without = (id, key) => { const v = variant(id, {}); delete v.specs[key]; return v; };

// ---- 実データ ----
{
  let err = '';
  let t = { successor: [], exact: [], classMatch: [], rework: [] };
  try { t = computeTiers(base, cat, {}); } catch (e) { err = e.message; }
  const counts = Object.entries(t).map(([k, v]) => `${k} ${v.length}`).join('・');
  check(`実データの ${base.model} の候補は4段とも0件で、段を作るときに例外が出ない（9章「当面、候補は0件」）`,
    !err && Object.values(t).every((v) => v.length === 0), err || counts);
  check('同じ型式どうし（基準機を写した仮の型式）は候補の条件を満たす（以下の「落ちる」検査が、条件で落ちていることの裏）',
    commconvCandidate(variant('TEST-TWIN', {}), base) === true && cat.gate(variant('TEST-TWIN', {}), base, {}) === true);
}
{
  const note = cat.emptyNote(base);
  const words = ['プロトコル', '光の波長', '光コネクタ', 'ファイバの種類', '光のポート数'];
  const missing = words.filter((w) => !note.includes(w));
  check(`0件パネルの文は候補にする5条件（${words.join('・')}）を言う`,
    typeof note === 'string' && note.includes('候補にしています') && missing.length === 0, missing.length ? `無い語: ${missing.join('・')}` : note);
}

// ---- 5条件のどれか1つだけが違う ----
{
  const diffs = {
    protocol: variant('TEST-PROTO', { protocol: 'RS-485（仮）' }),
    opticalWavelengthNM: variant('TEST-660', { opticalWavelengthNM: 660 }),
    opticalConnector: variant('TEST-SC', { opticalConnector: 'SC（仮）' }),
    fiberTypes: variant('TEST-FIBER', { fiberTypes: ['PCF'] }),
    opticalPortCount: variant('TEST-2PORT', { opticalPortCount: 2 }),
  };
  check(`違いを作った条件の数は、条件の宣言（COMMCONV_SAME_KEYS）の数と同じ5つ`,
    COMMCONV_SAME_KEYS.length === 5 && JSON.stringify(Object.keys(diffs).sort()) === JSON.stringify([...COMMCONV_SAME_KEYS].sort()),
    COMMCONV_SAME_KEYS.join('・'));
  for (const [key, v] of Object.entries(diffs)) {
    check(`仮：${key} だけが違う型式は、gate が落とす（両向き）`,
      cat.gate(v, base, {}) === false && cat.gate(base, v, {}) === false);
  }
}

// ---- 条件の値が片方に無い ----
{
  const keys = [...COMMCONV_SAME_KEYS, 'maxDataRateMbps'];
  const passed = keys.filter((k) => cat.gate(without(`TEST-NO-${k}`, k), base, {}) !== false || cat.gate(base, without(`TEST-NO-${k}`, k), {}) !== false);
  check(`仮：条件の値（${keys.length} 項目）のどれか1つが候補か基準機の片方に無い組は、gate が落とす（${keys.length * 2} 通り）`,
    keys.length === 6 && passed.length === 0, `通った: ${passed.join('・')}`);
  const bothNone = [without('TEST-NONE-A', 'opticalConnector'), without('TEST-NONE-B', 'opticalConnector')];
  check('仮：両方に無い組も、gate が落とす（「どちらも無いので同じ」とみなさない）',
    cat.gate(bothNone[0], bothNone[1], {}) === false);
}

// ---- 最大伝送速度 ----
{
  const slow = variant('TEST-1.5M', { maxDataRateMbps: 1.5 });
  const same = variant('TEST-12M', { maxDataRateMbps: 12 });
  const fast = variant('TEST-100M', { maxDataRateMbps: 100 });
  check('仮：最大伝送速度が基準機より小さい型式（12 Mbps の基準に 1.5 Mbps）は gate が落とす',
    cat.gate(slow, base, {}) === false);
  check('仮：最大伝送速度が同じ型式（12 Mbps）と大きい型式（100 Mbps）は gate が通す',
    cat.gate(same, base, {}) === true && cat.gate(fast, base, {}) === true);
  // 登録に足して段の組み立てまで通す。小さい型式はどの段にも出ず、通す型式は上の段に出る
  loadDevices([...DATA, slow, fast, variant('TEST-2PORT', { opticalPortCount: 2 })]);
  const t = computeTiers(base, cat, {});
  loadDevices(DATA);
  const exact = t.exact.map((c) => c.id);
  const lower = [...t.classMatch, ...t.rework, ...t.successor].map((c) => c.id);
  check('仮：1.5 Mbps・100 Mbps・光2点を登録に足すと、基準機の候補は上の段の 100 Mbps の1件だけで、下の段は0件',
    JSON.stringify(exact) === JSON.stringify(['TEST-100M']) && lower.length === 0, `上 ${exact.join('・') || 'なし'}・ほか ${lower.join('・') || 'なし'}`);
}

// ---- 書き方 ----
{
  const reordered = variant('TEST-ORDER', { fiberTypes: [...base.specs.fiberTypes].reverse() });
  check('仮：ファイバの種類は並べ方が違うだけなら同じとみなす（集合として比べる）',
    base.specs.fiberTypes.length >= 2 && cat.gate(reordered, base, {}) === true);
  const bad = [
    variant('TEST-BAD-RATE', { maxDataRateMbps: '12' }),
    variant('TEST-BAD-PORT', { opticalPortCount: 1.5 }),
    variant('TEST-BAD-FIBER', { fiberTypes: 'PCF' }),
    variant('TEST-BAD-DUP', { fiberTypes: ['PCF', 'PCF'] }),
    variant('TEST-BAD-PROTO', { protocol: '' }),
    variant('TEST-BAD-NM', { opticalWavelengthNM: null }),
  ];
  const silent = bad.filter((v) => !throws(() => commconvCandidate(v, base)));
  check(`仮：書式の違う値（${bad.length} 通り）は、候補の判定で例外になる（「解析できないから出さない」に倒さない）`,
    silent.length === 0, `例外にならなかった: ${silent.map((v) => v.id).join('・')}`);
}

console.log('');
if (failures.length) {
  console.error(`通信変換器の検査失敗: ${failures.length} / ${n} 項目 NG`);
  process.exit(1);
}
console.log(`通信変換器の検査成功: ${n} / ${n} 項目すべて PASS`);
