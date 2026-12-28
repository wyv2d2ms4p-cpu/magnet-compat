/**
 * オプテックス・エフエーの生産終了品（光電センサ Z・S2・BGS シリーズ、ファイバアンプ JRF・BIF・D3RF・D3IF）と、その代替（Z3・Z2・Z4B、D4RF・D4IF）の検査。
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
/**
 * 「D3RF シリーズ」「D3IF シリーズ」の生産終了のご案内の「代替提案品」の表の書き写し（2026-12-27 に読んだ。表の順）。
 * D3RF は Release_D3RF-discontinued.pdf p.2、D3IF は Release_D3IF-discontinued.pdf p.1。
 * D4 は NPN／PNP を機能内で切り替えるので、NPN 品と PNP 品が同じ代替に寄る。
 * NPN 品の型式のページの「推奨代替製品」もこの表と同じ（PNP 品の型式のページは無い）。
 */
const D3_PAIRS = `
  D3RF-TDN→D4RF-TD   D3RF-TN→D4RF-T   D3RF-TCN4→D4RF-TC4   D3RF-TDMN→D4RF-TDM   D3RF-TMN→D4RF-TM   D3RF-TMCN4→D4RF-TMC4
  D3RF-TDSN→D4RF-TDS D3RF-TSN→D4RF-TS D3RF-TSCN4→D4RF-TSC4
  D3RF-TDP→D4RF-TD   D3RF-TP→D4RF-T   D3RF-TCP4→D4RF-TC4   D3RF-TDMP→D4RF-TDM   D3RF-TMP→D4RF-TM   D3RF-TMCP4→D4RF-TMC4
  D3RF-TDSP→D4RF-TDS D3RF-TSP→D4RF-TS D3RF-TSCP4→D4RF-TSC4
  D3IF-TN→D4IF-T     D3IF-TP→D4IF-T   D3IF-TCN4→D4IF-TC4   D3IF-TCP4→D4IF-TC4`.trim().split(/\s+/).map((p) => p.split('→'));
/**
 * 「JRFシリーズ」「BIFシリーズ」の生産終了のご案内（https://www.optex-fa.com/jp/release/index120.html・index133.html）の
 * 推奨代替機種・後継品の表の行のうち、型式のページが無い型式。D120 の決まりどおり表の代替（D3）を後継にする。
 * D3 も生産終了品なので、後継の連鎖で D4 に届く（D3_PAIRS）。JRF・BIF → D3 → D4 の2つの表をつないで D4 を直接の後継に
 * するのは依頼者の了承待ちなので、ここではつながない。
 * 表の「JRF-CP ⇒ D3RF-TCP4」は、同じご案内の生産終了品の一覧の JRF-PC と綴りが合わないので入れない。
 */
const NOTICE_PAIRS = [
  ['JRF-NC', 'D3RF-TCN4'], ['JRF-P', 'D3RF-TP'],              // index120.html
  ['BIF-WP', 'D3IF-TP'], ['BIF-CWP', 'D3IF-TCP4'],            // index133.html
];
/**
 * PNP 品（D120 追記49）：[形名, 対応する NPN 品]。追記49 は「後継は NPN 品と同じ推奨代替製品」なので、
 * 表の代替（D3）からの連鎖の行き先が、NPN 品の型式のページの推奨代替製品（D4）と一致することを確かめる。
 */
const PNP_PAIRS = [['JRF-P', 'JRF-N'], ['BIF-WP', 'BIF-WN'], ['BIF-CWP', 'BIF-CWN']];
const pairs = [...photoPairs, ...FIBER_PAIRS, ...D3_PAIRS, ...NOTICE_PAIRS];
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
const fiberOlds = [...FIBER_PAIRS, ...D3_PAIRS, ...NOTICE_PAIRS].map(([from]) => from);
const fiberNews = [...new Set([...FIBER_PAIRS, ...D3_PAIRS].map(([, to]) => to))];
const olds = photoPairs.map(([from]) => from);
const news = [...new Set(photoPairs.filter(([from]) => !NO_SUCCESSOR.includes(from)).map(([, to]) => to))];
const allOlds = [...olds, ...fiberOlds];
/** ファイバアンプを仕様の表の写しで比べた組（「基準 → 候補」）。ファイバアンプのブロックが埋め、生産終了品の漏れの検査が例外に使う */
const fiberCmpPairs = [];

console.log('オプテックス・エフエーの生産終了品（光電センサ Z・S2・BGS、ファイバアンプ JRF・BIF・D3RF・D3IF）と代替の検査\n');

{
  const want = [...olds, ...news, ...fiberOlds, ...fiberNews].sort();
  const got = optex.map((d) => d.model).sort();
  check(`登録は、代替表の生産終了品 ${olds.length} 件と代替 ${news.length} 件、ファイバアンプの生産終了品 ${fiberOlds.length} 件と代替 ${fiberNews.length} 件だけで、過不足が無い`,
    olds.length === 53 && news.length === 44 && fiberOlds.length === 29 && new Set(fiberOlds).size === 29 && fiberNews.length === 11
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
  // PNP 品は、表の代替（D3）からの連鎖の行き先が NPN 品の推奨代替製品と同じことまで確かめる。
  // 食い違えば「NPN 品と同じ」（追記49）とご案内の表の片方が崩れているので落とす
  const chainEnd = (r) => { let cur = r; const seen = new Set(); while (cur?.successorId && !seen.has(cur.id)) { seen.add(cur.id); cur = optex.find((d) => d.id === cur.successorId); } return cur?.id; };
  const badPnp = PNP_PAIRS.filter(([from, npn]) => {
    const r = find(from);
    const want = find(npn)?.successorId;
    return !r || !want || chainEnd(r) !== want || !r.note.includes(npn);
  });
  check(`PNP 品 ${PNP_PAIRS.length} 件の後継の連鎖（表の D3 → D4）の行き先が、対応する NPN 品の推奨代替製品と一致する`,
    PNP_PAIRS.length === 3 && badPnp.length === 0, badPnp.map(([f]) => f).join('・'));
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
  // 互換系列「ファイバアンプ」の中で、仕様の表の値（光源の色・出力の数と形式・接続・種類・電源電圧）で比べる（D120 追記39・設計 D123）。
  // 仕様の表の書き写し：[芯数, 電源電圧, 光源の色, 波長(nm), 出力の数, 接続, 種類]。電源電圧は仕様の表の値（D120 追記40）。単独型は DC12〜30V、
  // 連結型（親機 TM・TDM・TMC4、子機 TS・TDS・TSC4）の表は DC12〜24V。生産終了のご案内の比較表の DC12〜24V（単独型も）は採らない。
  // コネクタ式（C4）は M8 4ピンで、登録済みの D4IF-TC4 と同じく 4芯と書く。
  // 出力の数は型式の行の「1出力+1入力/出力切替タイプ」を 1、「2出力+1入力タイプ」を 2 と読む（D3RF ご案内 p.2 の推奨型式の表で D3RF の 1出力・2出力に対応）。
  // 光源は単独型の表の「4元素赤色 LED（波長660nm）」「赤外 LED（波長1450nm）」、連結型の表の「4元素赤色 LED（波長660nm）」（2026-12-28 に読んだ）
  const R = ['赤色', 660];
  const IR = ['赤外', 1450];
  const FIBER_NEW = {
    'D4RF-T': ['4芯', 'DC12-30V', ...R, 1, 'コード式', '単独型'], 'D4RF-TC4': ['4芯', 'DC12-30V', ...R, 1, 'コネクタ式', '単独型'],
    'D4RF-TD': ['5芯', 'DC12-30V', ...R, 2, 'コード式', '単独型'],
    'D4IF-T': ['4芯', 'DC12-30V', ...IR, 1, 'コード式', '単独型'], 'D4IF-TC4': ['4芯', 'DC12-30V', ...IR, 1, 'コネクタ式', '単独型'],
    'D4RF-TM': ['4芯', 'DC12-24V', ...R, 1, 'コード式', '連結型の親機'], 'D4RF-TMC4': ['4芯', 'DC12-24V', ...R, 1, 'コネクタ式', '連結型の親機'],
    'D4RF-TDM': ['5芯', 'DC12-24V', ...R, 2, 'コード式', '連結型の親機'],
    'D4RF-TS': ['2芯', 'DC12-24V', ...R, 1, 'コード式', '連結型の子機'], 'D4RF-TSC4': ['4芯', 'DC12-24V', ...R, 1, 'コネクタ式', '連結型の子機'],
    'D4RF-TDS': ['3芯', 'DC12-24V', ...R, 2, 'コード式', '連結型の子機'],
  };
  /**
   * D3RF ご案内（Release_D3RF-discontinued.pdf）p.1 の生産終了品の表の写し：[種類, 接続, 出力の数, NPN 品, PNP 品]（表の順）。
   * 光源は p.3・p.4 の比較表の「4元素赤色 LED（波長 632nm）」。D3IF ご案内 p.1 の表は [種類, 接続, NPN 品, PNP 品] で、
   * 出力の数の欄が無い（持たせない）。光源は p.2 の比較表の「赤外 LED（波長 1450nm）」（2026-12-28 に読んだ）
   */
  const D3RF_P1 = [
    ['単独型', 'コード式', 2, 'D3RF-TDN', 'D3RF-TDP'], ['単独型', 'コード式', 1, 'D3RF-TN', 'D3RF-TP'], ['単独型', 'コネクタ式', 1, 'D3RF-TCN4', 'D3RF-TCP4'],
    ['連結型の親機', 'コード式', 2, 'D3RF-TDMN', 'D3RF-TDMP'], ['連結型の親機', 'コード式', 1, 'D3RF-TMN', 'D3RF-TMP'], ['連結型の親機', 'コネクタ式', 1, 'D3RF-TMCN4', 'D3RF-TMCP4'],
    ['連結型の子機', 'コード式', 2, 'D3RF-TDSN', 'D3RF-TDSP'], ['連結型の子機', 'コード式', 1, 'D3RF-TSN', 'D3RF-TSP'], ['連結型の子機', 'コネクタ式', 1, 'D3RF-TSCN4', 'D3RF-TSCP4'],
  ];
  const D3IF_P1 = [['単独型', 'コード式', 'D3IF-TN', 'D3IF-TP'], ['単独型', 'コネクタ式', 'D3IF-TCN4', 'D3IF-TCP4']];
  /** JRF のラインアップの表。JRF-P は注記の例「JRF-N→JRF-P」から JRF-N の PNP 品と読んだ（コード式） */
  const JRF_LINEUP = { 'JRF-N': 'コード式', 'JRF-NC': 'コネクタ式', 'JRF-P': 'コード式' };

  /** 写しから作る、型式ごとの値（data から作らない）。キーの無い項目は資料に欄が無いもの */
  const copy = {};
  for (const [m, [, voltage, lightColor, lightWavelengthNM, controlOutputCount, connectionType, amplifierType]] of Object.entries(FIBER_NEW)) {
    copy[m] = { polarity: ['NPN', 'PNP'], voltage, lightColor, lightWavelengthNM, controlOutputCount, connectionType, amplifierType };
  }
  for (const [amplifierType, connectionType, controlOutputCount, n, p] of D3RF_P1) {
    for (const [m, pol] of [[n, 'NPN'], [p, 'PNP']]) {
      copy[m] = { polarity: [pol], voltage: 'DC12-24V', lightColor: '赤色', lightWavelengthNM: 632, controlOutputCount, connectionType, amplifierType };
    }
  }
  for (const [amplifierType, connectionType, n, p] of D3IF_P1) {
    for (const [m, pol] of [[n, 'NPN'], [p, 'PNP']]) copy[m] = { polarity: [pol], voltage: 'DC12-24V', lightColor: '赤外', lightWavelengthNM: 1450, connectionType, amplifierType };
  }
  for (const [m, connectionType] of Object.entries(JRF_LINEUP)) copy[m] = { polarity: [m.includes('P') ? 'PNP' : 'NPN'], connectionType };
  const specKeys = (c) => Object.fromEntries(['lightColor', 'lightWavelengthNM', 'controlOutputCount', 'connectionType', 'amplifierType']
    .filter((k) => c?.[k] !== undefined).map((k) => [k, c[k]]));

  const bad = fiberNews.flatMap((m) => {
    const r = find(m);
    if (!r) return [`${m}: 未登録`];
    if (!FIBER_NEW[m]) return [`${m}: 仕様の表の写しに無い`];
    const [wires, voltage] = FIBER_NEW[m];
    return [...diff(m, { outputSpec: `NPN/PNP NO/NC(${wires})`, voltage, tempMaxC: 55, compatGroup: 'ファイバアンプ', ...specKeys(copy[m]) }),
      ...(r.compatKey || r.dims || r.discontinued ? [`${m}: 互換キー・寸法・生産終了の印のどれかを持つ`] : [])];
  });
  const unusedNew = Object.keys(FIBER_NEW).filter((m) => !fiberNews.includes(m));
  check(`ファイバアンプの代替 ${fiberNews.length} 件は、仕様の表の出力（NPN／PNP 切替・芯数）・電源電圧（単独型 DC12〜30V、連結型 DC12〜24V）・使用周囲温度・光源の色と波長・出力の数・接続・種類と、互換系列「ファイバアンプ」だけを持ち、検出距離・寸法を持たない`,
    fiberNews.length === 11 && bad.length === 0 && unusedNew.length === 0, [...bad, ...unusedNew].join('・'));
  // D3RF・D3IF は、ご案内の表の出力方式・比較表の電源電圧と光源・p.1 の表の種類と接続（D3RF は出力の数も）。
  // JRF はラインアップの表から極性と接続だけ。BIF は互換系列の印のほかに値を持たない
  const oldWant = (m) => {
    const base = { compatGroup: 'ファイバアンプ', ...specKeys(copy[m]) };
    if (/^D3(RF|IF)-/.test(m)) return { ...base, outputSpec: { N: 'NPN', P: 'PNP' }[/([NP])4?$/.exec(m)[1]], voltage: 'DC12-24V' };
    if (m.startsWith('JRF-')) return { ...base, outputSpec: m.includes('P') ? 'PNP' : 'NPN' };
    return base;
  };
  const noCopy = fiberOlds.filter((m) => !m.startsWith('BIF-') && !copy[m]);
  const badOld = fiberOlds.flatMap((m) => [
    ...(find(m) ? diff(m, oldWant(m)) : [`${m}: 未登録`]),
    ...(find(m)?.compatKey || find(m)?.dims ? [`${m}: 互換キーか寸法を持つ`] : []),
  ]);
  check(`ファイバアンプの生産終了品 ${fiberOlds.length} 件は、D3RF・D3IF がご案内の出力方式・電源電圧（DC12〜24V）・光源・種類・接続（D3RF は出力の数も）、JRF が出力の極性と接続だけを持ち、BIF は値を持たない`,
    fiberOlds.length === 29 && badOld.length === 0 && noCopy.length === 0, [...badOld, ...noCopy].join('・'));

  // 比べる経路の組を写しの値から作る（設計 12-4。sensor-common.mjs の fiberMatch を呼ばずに、決まりをここで書き直す）。
  // gate の結果や data の値から作ると、値の写し違いと判定の誤りが打ち消し合っても気づけないため
  const range = (v) => { const x = /^DC(\d+)-(\d+)V$/.exec(v ?? ''); return x ? [Number(x[1]), Number(x[2])] : null; };
  const comparable = (a, m) => {
    const ca = copy[a];
    const cm = copy[m];
    const keys = ['lightColor', 'controlOutputCount', 'connectionType', 'amplifierType'];
    if (!ca || !cm || keys.some((k) => ca[k] === undefined || cm[k] === undefined) || keys.some((k) => ca[k] !== cm[k])) return false;
    if (!ca.polarity.some((p) => cm.polarity.includes(p))) return false;
    const va = range(ca.voltage);
    const vm = range(cm.voltage);
    return !!va && !!vm && va[0] <= vm[0] && va[1] >= vm[1];
  };
  const fiberModels = [...fiberOlds, ...fiberNews];
  const successorOf = new Map([...FIBER_PAIRS, ...D3_PAIRS, ...NOTICE_PAIRS]);
  const wantCmp = fiberModels.flatMap((m) => fiberModels.filter((a) => a !== m && successorOf.get(m) !== a && comparable(a, m)).map((a) => `${m} → ${a}`)).sort();
  const gotCmp = fiberModels.flatMap((m) => (find(m) ? candidates(find(m)) : []).filter((x) => x.id !== find(m).successorId)
    .map((x) => `${m} → ${x.model}`)).sort();
  check(`ファイバアンプの後継でない候補は、仕様の表の写しの値で比べた ${wantCmp.length} 組（連結型の D4RF → 同じ種類・接続・出力の数の D3RF。D123 12-7 の見込みは 12 組）と一致する`,
    wantCmp.length === 12 && JSON.stringify(gotCmp) === JSON.stringify(wantCmp),
    [...gotCmp.filter((k) => !wantCmp.includes(k)).map((k) => `余分 ${k}`), ...wantCmp.filter((k) => !gotCmp.includes(k)).map((k) => `不足 ${k}`)].slice(0, 6).join('・'));
  const fiberIds = new Set(fiberModels.map((m) => find(m)?.id));
  // 互換系列「ファイバアンプ」の印は、写しのファイバアンプの型式だけが持つ（全カテゴリから集める。設計 12-2）
  const marked = everything.filter((d) => d.specs?.compatGroup === 'ファイバアンプ').map((d) => d.model).sort();
  check(`互換系列「ファイバアンプ」を持つ型式（全カテゴリ ${marked.length} 件）は、公式の表の写しのファイバアンプ ${fiberModels.length} 件と一致する`,
    marked.length > 0 && JSON.stringify(marked) === JSON.stringify([...fiberModels].sort()),
    [...marked.filter((m) => !fiberModels.includes(m)), ...fiberModels.filter((m) => !marked.includes(m))].join('・'));
  const crossed = devicesOf('photo').flatMap((m) => candidates(m).filter((x) => fiberIds.has(x.id) !== fiberIds.has(m.id)).map((x) => `${m.model} → ${x.model}`));
  fiberCmpPairs.push(...wantCmp);
  check(`ファイバアンプ ${fiberIds.size} 件と光電センサは、どちらの向きにも候補の組にならない`, fiberIds.size === 40 && crossed.length === 0, crossed.slice(0, 5).join('・'));
}

{
  const wrong = pairs.filter(([from, to]) => {
    const r = find(from);
    return !r || JSON.stringify(candidates(r).map((c) => c.model)) !== JSON.stringify(NO_SUCCESSOR.includes(from) ? [] : [to]);
  });
  check('生産終了品の候補は、代替表の代替だけ（出力の極性・線の数で代替が落ちていない）', wrong.length === 0, wrong.map(([f]) => f).join('・'));
  const ids = new Set(allOlds.map((m) => find(m)?.id));
  const all = devicesOf('photo');
  // 例外は2種類で、どちらも公式の表の写しの側で組を決める。data の successorId や gate の結果を例外の根拠にすると、
  // 誤って生産終了品を後継に付けた組・判定の誤りで出た組まで素通りするため。
  //   1. ご案内の表の書き写し（NOTICE_PAIRS）で後継になっている D3 の組
  //   2. ファイバアンプを仕様の表の写しの値で比べて D3RF が候補になる組（上のブロックの fiberCmpPairs。D123 12-7）
  const allowed = new Set([...NOTICE_PAIRS.map(([from, to]) => `${from}→${to}`), ...fiberCmpPairs.map((k) => k.replace(' → ', '→'))]);
  const leaks = all.flatMap((m) => candidates(m).filter((x) => ids.has(x.id) && !allowed.has(`${m.model}→${x.model}`)).map((x) => `${m.model} ← ${x.model}`));
  const allowedSeen = [...allowed].filter((k) => all.some((m) => candidates(m).some((x) => `${m.model}→${x.model}` === k)));
  check(`ご案内の表で後継になっている D3 の ${NOTICE_PAIRS.length} 組と、ファイバアンプを仕様の表の値で比べて D3RF が候補になる ${fiberCmpPairs.length} 組を除き、生産終了品 ${allOlds.length} 件は、どの型式の候補にも出ない`, all.length > allOlds.length && leaks.length === 0 && allowedSeen.length === allowed.size,
    [...leaks.slice(0, 5), ...[...allowed].filter((k) => !allowedSeen.includes(k)).map((k) => `${k}: 例外の組が候補に無い`)].join('・'));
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
