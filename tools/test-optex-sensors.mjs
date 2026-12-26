/**
 * オプテックス・エフエーの生産終了品（光電センサ Z・S2・BGS シリーズ、ファイバアンプ JRF・BIF）と、その代替（Z3・Z2・Z4B、D4RF・D4IF）の検査。
 *
 * 公式の代替表と仕様の表をここに書き写し、data と両向きで突き合わせる。data から作らないのは、`successorId` の書き換え・
 * 表に無い形の追加・値のずれを食い違いとして落とすため（`tools/test-takex-hokuyo-sensors.mjs` と同じ考え）。
 *
 *   node tools/test-optex-sensors.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import '../src/categories/sensors.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAKER = 'オプテックス・エフエー';
// 社名の綴りの揺れ（オプテックスFA・OPTEX FA など）で別のメーカーに分かれると、下の照合から漏れる。全カテゴリから集める
const everything = readdirSync(join(ROOT, 'data')).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(ROOT, 'data', f), 'utf8'))).filter(Array.isArray).flat();
const records = everything.filter((d) => d.category === 'photo');
loadDevices(records);

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

/** 代替表の書き写し（2026-12-20 に読んだ。表の順）。「生産終了品→代替」。 */
const PAIRS = {
  // Zシリーズ代替表 https://www.optex-fa.com/jp/release/index62-02.html
  Z: `
    ZT-1200N→Z3T-2500N      ZT-1200P→Z3T-2500P      ZT-1200CN→Z3T-2500CN4    ZT-1200CP→Z3T-2500CP4
    ZR-350N→Z3R-400N        ZR-350P→Z3R-400P        ZR-350CN→Z3R-400CN4      ZR-350CP→Z3R-400CP4
    ZD-70N→Z3D-100N         ZD-70P→Z3D-100P         ZD-70CN→Z3D-100CN4       ZD-70CP→Z3D-100CP4
    ZD-L09N→Z3D-L09N        ZD-L09P→Z3D-L09P        ZD-L09CN→Z3D-L09CN4      ZD-L09CP→Z3D-L09CP4
    ZR-Q200N→Z3R-Q200N      ZR-Q200P→Z3R-Q200P      ZR-Q200CN→Z3R-Q200CN4    ZR-Q200CP→Z3R-Q200CP4
    ZD-W20N→Z3D-W20N        ZD-W20P→Z3D-W20P        ZD-W20CN→Z3D-W20CN4      ZD-W20CP→Z3D-W20CP4`,
  // 光電センサ「S2シリーズ」生産終了のご案内 https://www.optex-fa.com/jp/release/index121.html
  S2: `
    S2T-1200N→Z2T-2000N     S2T-1200P→Z2T-2000P     S2T-1200CN→Z2T-2000CN4   S2T-1200CP→Z2T-2000CP4
    S2T-1200N/D→Z2T-2000N   S2T-1200P/D→Z2T-2000P   S2T-1200NIR→Z2T-2000NIR
    S2R-350N→Z2R-400N       S2R-350P→Z2R-400P       S2R-350CN→Z2R-400CN4     S2R-350CP→Z2R-400CP4
    S2R-350N/D→Z2R-400N     S2R-350P/D→Z2R-400P
    S2D-80N→Z2D-80N         S2D-80P→Z2D-80P         S2D-80CN→Z2D-80CN4       S2D-80CP→Z2D-80CP4
    S2D-80NIR→Z2D-80N-F04   S2D-80CNIR→無し（Z2D-80N-F04）
    S2D-80PIR→Z2D-80P-F05   S2D-80CPIR→無し（Z2D-80P-F05）`,
  // 光電センサ「BGSシリーズ」生産終了のご案内 https://www.optex-fa.com/jp/release/index172220221.html
  // BGS-20N だけ数字が変わるが誤記ではない。BGS-20N の製品ページの「推奨代替製品」も Z4B-30N
  BGS: `
    BGS-10N→Z4B-10N   BGS-10CN→Z4B-10CN4   BGS-10P→Z4B-10P     BGS-10CP→Z4B-10CP4
    BGS-20N→Z4B-30N   BGS-30P→Z4B-30P      BGS-30CN→Z4B-30CN4  BGS-30CP→Z4B-30CP4`,
};
const photoPairs = Object.values(PAIRS).flatMap((t) => t.trim().split(/\s+/).map((p) => p.split('→')));

/**
 * ファイバアンプ JRF・BIF の、型式ごとの製品ページの「推奨代替製品」の書き写し（2026-12-26 に読んだ）。
 * 公式のページが型式ごとに今の代替（D4RF・D4IF）を名指ししている行だけ。JRF・BIF → D3RF・D3IF → D4RF・D4IF と
 * 2段の表をつないで作った対応は入れない（つなぎ目の型式の選び方を公式が示していないため）。
 * 型式のページが無い JRF-NC・PNP 品（N を P に替えた形名）は、形名の規則から作らないので、ここに無い。
 */
const FIBER_PAIRS = [
  ['JRF-N', 'D4RF-T'],     // .../fiber-optic-sensors/jrf/jrf-n/
  ['BIF-WN', 'D4IF-T'],    // .../fiber-optic-sensors/brf/bif-wn/
  ['BIF-CWN', 'D4IF-TC4'], // .../fiber-optic-sensors/brf/bif-cwn/
];
const pairs = [...photoPairs, ...FIBER_PAIRS];
/** 代替が「無し」か、代替の仕様が公式のページで確かめられない行。後継を付けない。 */
const NO_SUCCESSOR = ['S2T-1200NIR', 'S2D-80NIR', 'S2D-80CNIR', 'S2D-80PIR', 'S2D-80CPIR'];

/**
 * 代替の仕様の表の書き写し：[形名の先頭, 検出方式, 検出距離の上限 mm]。
 * どの系列も電源 DC10〜30V・-25〜+55℃・ライトON／ダークON 切替・3芯・11×31×20mm・取付穴ピッチ 25.4mm。
 * 広角反射型（Z3D-W20）は英語の仕様ページに Wide angle diffuse reflective とあるので拡散反射形。
 */
const NEW_ROWS = [
  ['Z3T-2500', '透過形', 25000], ['Z3R-400', '回帰反射形', 4000], ['Z3D-100', '拡散反射形', 1000],
  ['Z3D-L09', '限定反射形', 90], ['Z3D-W20', '拡散反射形', 200], ['Z3R-Q200', '回帰反射形', 2000],
  ['Z2T-2000', '透過形', 25000], ['Z2R-400', '回帰反射形', 4400], ['Z2D-80', '拡散反射形', 1000],
  ['Z4B-10', '距離設定形', 100], ['Z4B-30', '距離設定形', 300],
];
/** 旧形の「ラインアップ」「仕様」の表の書き写し。BGS の検出距離は白紙の値。 */
const OLD_ROWS = [
  ['ZT-1200', '透過形', 12000], ['ZR-350', '回帰反射形', 3500], ['ZD-70', '拡散反射形', 700],
  ['ZD-L09', '限定反射形', 90], ['ZD-W20', '拡散反射形', 200], ['ZR-Q200', '回帰反射形', 2000],
  ['S2T-1200', '透過形', 12000], ['S2R-350', '回帰反射形', 3500], ['S2D-80', '拡散反射形', 800],
  ['BGS-10', '距離設定形', 100], ['BGS-20', '距離設定形', 180], ['BGS-30', '距離設定形', 300],
];
/** 特殊形（赤外の NIR・PIR、/D）は仕様の載ったページが無い。先頭が同じ標準形の値を流用しない。 */
const NO_SPECS = /(IR|\/D)$/;

const optex = records.filter((d) => d.maker === MAKER);
const find = (model) => optex.find((d) => d.model === model);
const candidates = (m) => computeCompatibles(m, getCategory(m.category));
const polarity = (model) => ({ N: 'NPN', P: 'PNP' })[/\dC?([NP])4?$/.exec(model)?.[1]];
const rowOf = (rows, model) => rows.find(([head]) => model.startsWith(head) && /^C?[NP]4?$/.test(model.slice(head.length)));
const fiberOlds = FIBER_PAIRS.map(([from]) => from);
const fiberNews = FIBER_PAIRS.map(([, to]) => to);
const olds = photoPairs.map(([from]) => from);
const news = [...new Set(photoPairs.filter(([from]) => !NO_SUCCESSOR.includes(from)).map(([, to]) => to))];
const allOlds = [...olds, ...fiberOlds];

console.log('オプテックス・エフエーの生産終了品（光電センサ Z・S2・BGS、ファイバアンプ JRF・BIF）と代替の検査\n');

{
  const want = [...olds, ...news, ...fiberOlds, ...fiberNews].sort();
  const got = optex.map((d) => d.model).sort();
  check(`登録は、代替表の生産終了品 ${olds.length} 件と代替 ${news.length} 件、ファイバアンプの生産終了品 ${fiberOlds.length} 件と代替 ${fiberNews.length} 件だけで、過不足が無い`,
    olds.length === 53 && news.length === 44 && fiberOlds.length === 3 && new Set(fiberNews).size === 3
      && JSON.stringify(got) === JSON.stringify(want),
    [...got.filter((m) => !want.includes(m)), ...want.filter((m) => !got.includes(m))].join('・'));
  const other = everything.filter((d) => /オプテックス|optex/i.test(d.maker ?? '') && (d.maker !== MAKER || d.category !== 'photo'));
  check(`メーカー名は「${MAKER}」の1通りで書かれている`, optex.length > 0 && other.length === 0, other.map((d) => `${d.maker} ${d.model}`).join('・'));
}

{
  const bad = pairs.filter(([from, to]) => {
    const r = find(from);
    const successor = NO_SUCCESSOR.includes(from) ? undefined : find(to)?.id ?? '（代替が未登録）';
    return !r || r.discontinued !== true || r.successorId !== successor
      || !r.note.includes(to) || !r.evidence.model.srcNote.includes(`「${from} → ${to}」`);
  });
  check(`代替表・製品ページの対応 ${pairs.length} 本（後継の表示 ${pairs.length - NO_SUCCESSOR.length}・代替は note だけ ${NO_SUCCESSOR.length}）が data と一致する`,
    pairs.length > 0 && bad.length === 0, bad.map(([f]) => f).join('・'));
  const marked = optex.filter((d) => d.discontinued || d.successorId).map((d) => d.model).filter((m) => !allOlds.includes(m));
  check('生産終了・後継の印は、代替表・製品ページの生産終了品だけが持つ', marked.length === 0, marked.join('・'));
}

const diff = (model, want) => {
  const got = find(model)?.specs ?? {};
  return [...new Set([...Object.keys(want), ...Object.keys(got)])].filter((k) => got[k] !== want[k]).map((k) => `${model}.${k}: ${got[k]}（表は ${want[k]}）`);
};

{
  const bad = news.flatMap((m) => {
    const row = rowOf(NEW_ROWS, m);
    if (!row) return [`${m}: 仕様の表の写しに無い`];
    const d = find(m)?.dims;
    return [
      ...diff(m, {
        detectMethod: row[1], sensingDistanceMM: row[2], voltage: 'DC10-30V', tempMaxC: 55,
        outputSpec: `${polarity(m)} NO/NC(3線式)`, compatGroup: 'PH小型アンプ',
      }),
      ...(d?.w === 11 && d?.h === 31 && d?.d === 20 ? [] : [`${m}: 寸法`]),
    ];
  });
  const unused = NEW_ROWS.filter((r) => !news.some((m) => rowOf(NEW_ROWS, m) === r)).map(([h]) => h);
  check(`代替 ${news.length} 件の検出方式・検出距離・出力の極性・電源電圧・寸法が、公式の仕様の表と一致する`,
    news.length > 0 && bad.length === 0 && unused.length === 0, [...bad, ...unused].join('・'));
}

{
  const withSpecs = olds.filter((m) => !NO_SPECS.test(m));
  const bad = olds.flatMap((m) => {
    if (NO_SPECS.test(m)) return diff(m, {});
    const row = rowOf(OLD_ROWS, m);
    if (!row) return [`${m}: 表の写しに無い`];
    const base = { detectMethod: row[1], sensingDistanceMM: row[2] };
    // BGS だけは仕様の表が公式に残っている。4芯（白線で出力の動作を選ぶ）で、代替の3線とは配線が違う
    return diff(m, m.startsWith('BGS')
      ? { ...base, outputSpec: `${polarity(m)} NO/NC(4芯)`, voltage: 'DC10-30V', tempMaxC: 55 }
      : { ...base, outputSpec: polarity(m) });
  });
  check(`生産終了品 ${withSpecs.length} 件の検出方式・検出距離・出力の極性が公式の表と一致し、仕様のページが無い特殊形 ${olds.length - withSpecs.length} 件は値を持たない`,
    withSpecs.length === 44 && bad.length === 0, bad.join('・'));
  const dims = olds.filter((m) => {
    const d = find(m)?.dims;
    return m.startsWith('BGS') ? !(d?.w === 15 && d?.h === 42 && d?.d === 32) : d !== undefined;
  });
  check('寸法は、外形図が公式に残る BGS の旧形だけが持つ（15×42×32mm。代替の Z4B より大きい）', dims.length === 0, dims.join('・'));
}

{
  // ファイバアンプは検出距離がファイバユニットで決まり、光電センサの互換系列・検出方式に当てはまらない。
  // 比べ方が決まるまで、互換系列を持たせず、後継の経路だけで出す
  const bad = fiberNews.flatMap((m) => {
    const r = find(m);
    if (!r) return [`${m}: 未登録`];
    return [...diff(m, { outputSpec: 'NPN/PNP NO/NC(4芯)', tempMaxC: 55 }),
      ...(r.compatKey || r.dims || r.discontinued ? [`${m}: 互換系列・寸法・生産終了の印のどれかを持つ`] : [])];
  });
  check(`ファイバアンプの代替 ${fiberNews.length} 件は、仕様の表の出力（NPN／PNP 切替・4芯）と使用周囲温度だけを持ち、互換系列・検出距離・電源電圧（資料どうしで食い違う）・寸法を持たない`,
    fiberNews.length > 0 && bad.length === 0, bad.join('・'));
  const badOld = FIBER_PAIRS.flatMap(([m]) => [
    ...diff(m, m === 'JRF-N' ? { outputSpec: 'NPN' } : {}),
    ...(find(m)?.compatKey || find(m)?.dims ? [`${m}: 互換系列か寸法を持つ`] : []),
  ]);
  check('ファイバアンプの生産終了品は、ラインアップの表に行のある JRF-N の出力の極性だけを持ち、BIF の2件は値を持たない',
    badOld.length === 0, badOld.join('・'));
  const fiberIds = new Set(fiberNews.map((m) => find(m)?.id));
  const shown = devicesOf('photo').flatMap((m) => candidates(m).filter((x) => fiberIds.has(x.id))
    .filter((x) => x.id !== m.successorId).map((x) => `${m.model} → ${x.model}`));
  const own = fiberNews.flatMap((m) => (find(m) ? candidates(find(m)) : []).map((x) => `${m} → ${x.model}`));
  check('ファイバアンプの代替は、メーカー指定の後継としてだけ候補に出て、自分の候補も持たない（光電センサと比べない）',
    shown.length === 0 && own.length === 0, [...shown, ...own].slice(0, 5).join('・'));
}

{
  const wrong = pairs.filter(([from, to]) => {
    const r = find(from);
    return !r || JSON.stringify(candidates(r).map((c) => c.model)) !== JSON.stringify(NO_SUCCESSOR.includes(from) ? [] : [to]);
  });
  check('生産終了品の候補は、代替表の代替だけ（出力の極性・線の数で代替が落ちていない）', wrong.length === 0, wrong.map(([f]) => f).join('・'));
  const ids = new Set(allOlds.map((m) => find(m)?.id));
  const all = devicesOf('photo');
  const leaks = all.flatMap((m) => candidates(m).filter((x) => ids.has(x.id)).map((x) => `${m.model} ← ${x.model}`));
  check(`生産終了品 ${allOlds.length} 件は、どの型式の候補にも出ない`, all.length > allOlds.length && leaks.length === 0, leaks.slice(0, 5).join('・'));
  // NPN と PNP を取り違えると PLC の入力が動かない。候補0件で空のまま通るのも防ぐ
  const crossed = news.flatMap((m) => {
    const r = find(m);
    const got = r ? candidates(r) : [];
    const other = polarity(m) === 'NPN' ? 'PNP' : 'NPN';
    return [...(got.length ? [] : [`${m}: 候補が0件`]),
      ...got.filter((x) => x.specs.outputSpec?.includes(other) && !x.specs.outputSpec.includes(polarity(m))).map((x) => `${m} → ${x.model}`)];
  });
  check(`代替 ${news.length} 件の候補に、出力の極性（NPN／PNP）が逆の形が出ない`, news.length > 0 && crossed.length === 0, crossed.slice(0, 5).join('・'));
}

console.log(failures.length
  ? `\nオプテックス・エフエーの検査に失敗: ${failures.length} / ${n} 項目\n  ${failures.join('\n  ')}`
  : `\nオプテックス・エフエーの検査成功: ${n} / ${n} 項目すべて PASS`);
if (failures.length) process.exit(1);
