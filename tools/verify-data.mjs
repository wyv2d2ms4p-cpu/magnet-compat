/**
 * フェーズ1a: 移行の非破壊性を検証する。
 *
 * 移行元HTMLから再抽出し、data/** と突合する。1項目でも落ちたら非ゼロ終了。
 * extract.mjs の変換コードは呼ばない（同じバグを共有しないため、schema-map.mjs の
 * 宣言だけを共有して突合ロジックは独立に実装している）。
 *
 *   node tools/verify-data.mjs
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, readMagnet, readSensor, readFa } from './read-sources.mjs';
import { normLoose } from '../src/core/util.mjs';
import { getCategory, allCategories, distinguishingSpec } from '../src/core/registry.mjs';
import { isSeriesScope } from '../src/core/compat.mjs';
import { SIGNAL_CLASS_NAMES, SIGNAL_CLASS_ROWS, SIGNAL_FIELD_OF_KEY } from '../src/categories/insulation-signal-classes.mjs';
import { PHASE_OUTPUT_ASSIGNS, CONTACT_5V_CLASS } from '../src/categories/insulation.mjs';
import { ENCLOSURES } from '../src/categories/contactor.mjs';
import { TRIP_CLASSES } from '../src/categories/thermal.mjs';
import { FIBER_GROUP, FIBER_LIGHT_COLORS, FIBER_CONNECTIONS, FIBER_AMP_TYPES, fiberVoltageRange } from '../src/categories/sensor-common.mjs';
import { servoSupplyPhases } from '../src/categories/drive.mjs';
import {
  TOP_LEVEL, SPEC_MAP, THERMAL_RANGE, SPECIAL_LLK_METHOD, SPECIAL_DISTANCE_KEY,
  EVIDENCE_SOURCE_KEYS, DROPPED, EVIDENCE_STATES, EVIDENCE_ASPECTS,
  MODEL_STATUS, MODEL_SCOPES, EXPECTED_COUNTS, generatedId, ADDED_SPEC_KEYS,
  DISCONTINUED_SERIES, discontinuedSeriesIds, RECORD_KEYS, ADDED_RECORD_RULES,
  REPLACEMENT_NOTE_KEYS, MITSUBISHI_LEGACY_MODELS, MITSUBISHI_LEGACY_SOURCES, MITSUBISHI_LEGACY_SUCCESSORS,
  MIGRATED_VALUE_FIXES, withMigratedFixes, DOC_LINK_DOMAINS, docLinkProblems,
} from './schema-map.mjs';
import { DOC_LINK_KINDS } from '../src/core/doclinks.mjs';

const DATA = join(REPO_ROOT, 'data');
const failures = [];
let checkNo = 0;

function check(name, fn) {
  checkNo++;
  const errs = [];
  try {
    fn((msg) => errs.push(msg));
  } catch (e) {
    errs.push(`例外: ${e.message}`);
  }
  if (errs.length) {
    failures.push({ name, errs });
    console.log(`  ${String(checkNo).padStart(2)}. NG  ${name}`);
    for (const e of errs.slice(0, 8)) console.log(`        - ${e}`);
    if (errs.length > 8) console.log(`        - ... 他 ${errs.length - 8} 件`);
  } else {
    console.log(`  ${String(checkNo).padStart(2)}. OK  ${name}`);
  }
}

const load = (rel) => JSON.parse(readFileSync(join(DATA, rel), 'utf8'));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const setOf = (arr, f) => new Set(arr.map(f));

function diffSets(a, b) {
  const onlyA = [...a].filter((x) => !b.has(x));
  const onlyB = [...b].filter((x) => !a.has(x));
  return { onlyA, onlyB };
}

/**
 * カテゴリ定義を登録する。
 *
 * 検索の衝突検査は「UIが実際に何を見分ける材料として出せるか」を見るので、
 * 表示に使う specDefs の宣言そのものを参照する必要がある。build.mjs と同じく
 * src/categories/*.mjs を全部読む（カテゴリ追加時にここを直さなくて済む）。
 */
const CATEGORY_DIR = join(REPO_ROOT, 'src', 'categories');
for (const f of readdirSync(CATEGORY_DIR).filter((x) => x.endsWith('.mjs')).sort()) {
  await import(pathToFileURL(join(CATEGORY_DIR, f)).href);
}

// ---- 読み込み ------------------------------------------------------------

const magnet = readMagnet();
const sensor = readSensor();
const fa = readFa();

/**
 * 移行元HTMLの device 配列と1対1で突合できるカテゴリ。
 *
 * `index.html`（磁気開閉器系3種）と `index_3.html`（センサー4種）の実データがこれ。
 * `fa-compat.html` 由来の inverter / servo をここに含めないのは、生成物1440件が
 * `_seed/` へ凍結されていて `data/` 側に対応が無く（`EXPECTED_COUNTS.inverter` は 0）、
 * servo の実データは `YASKAWA_DISC` 27行として検査11が別枠で突合しているため。
 *
 * **検査対象そのものではない。** 移行元突合（検査1〜5・9・11）が見る範囲を表すだけで、
 * どのカテゴリを検査するかは下の走査が決める。
 */
const REAL_CATEGORIES = ['contactor', 'starter', 'thermal', 'proximity', 'photo', 'ultrasonic', 'special'];

/**
 * 検査対象カテゴリは `data/` 直下の走査で決める（`build.mjs:42-44` と同じ考え方）。
 *
 * 以前はここが `[...REAL_CATEGORIES, 'inverter', 'servo']` のハードコードだった。
 * `build.mjs` は `readdirSync` で拾うため、新しいカテゴリを足すと**配布物には入るのに
 * 検証は素通りする**。このリポジトリの一番の約束（出典が確認できない型式は候補に
 * 出さない＝検査12）が、新カテゴリにだけ効かない状態になっていた。
 * 一覧を手で保守しないことで、足し忘れという失敗の形そのものを無くす。
 *
 * `_seed/` `reference/` `legacy/` はディレクトリなので `.json` で終わらず落ちる。
 */
function listDataCategories() {
  return readdirSync(DATA).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace(/\.json$/, ''));
}

const DATA_CATEGORIES = listDataCategories();
const migrated = {};
for (const c of DATA_CATEGORIES) migrated[c] = load(`${c}.json`);
const seedInv = load('_seed/inverter-generated.json');
const seedSv = load('_seed/servo-generated.json');
const refMakers = load('reference/makers.json');

/**
 * 移行元レコード。生成データにはカテゴリを補い、IDには schema-map.mjs が宣言する
 * 名前空間接頭辞を適用する（元アプリのID衝突40件の解消）。model は変更しない。
 */
const applyGeneratedId = (d, category) => ({
  ...d,
  category,
  id: generatedId(d.id, d.capacityClass),
  successorId: d.successorId ? generatedId(d.successorId, d.capacityClass) : undefined,
});
const sourceRecords = [
  ...magnet.devices,
  ...sensor.devices,
  ...fa.inverterGenerated.map((d) => applyGeneratedId(d, 'inverter')),
  ...fa.servoGenerated.map((d) => applyGeneratedId(d, 'servo')),
];

/**
 * 移行由来のレコードと、フェーズ2以降に追加されたレコードを切り分ける。
 *
 * この検証の目的は「移行が非破壊であること」なので、件数やID集合の突合は
 * 移行由来のぶんだけを対象にする。あとから出典付きで足されたレコードは
 * 移行元に対応が無くて当たり前なので、別の規約（下の「追加レコード」の検査）で見る。
 */
const discIds = new Set(discontinuedSeriesIds(fa.servoDiscontinued));
const sourceIds = new Set([...sourceRecords.map((d) => d.id), ...discIds]);
const isAdded = (r) => !sourceIds.has(r.id);

const dataRecords = DATA_CATEGORIES.flatMap((c) => migrated[c]);
const addedByCategory = Object.fromEntries(DATA_CATEGORIES.map((c) => [c, migrated[c].filter(isAdded)]));
const added = dataRecords.filter(isAdded);

/** data/ に入る全レコード（移行由来＋追加分）＋凍結中の _seed */
const allRecords = [...dataRecords, ...seedInv, ...seedSv];
const allMigrated = allRecords.filter((r) => !isAdded(r));
const byId = new Map(allRecords.map((r) => [r.id, r]));

console.log('検証中...\n');

// ---- 1. 件数一致 ---------------------------------------------------------

check('件数一致（移行由来のぶん。追加レコードは別勘定）', (fail) => {
  const migratedOnly = (c) => migrated[c].filter((r) => !isAdded(r)).length;
  const actual = {
    ...Object.fromEntries(DATA_CATEGORIES.map((c) => [c, migratedOnly(c)])),
    _seed_inverter: seedInv.length,
    _seed_servo: seedSv.length,
    reference_makers: refMakers.length,
  };
  for (const [k, expected] of Object.entries(EXPECTED_COUNTS)) {
    if (actual[k] !== expected) fail(`${k}: 期待 ${expected} / 実際 ${actual[k]}`);
  }
  // 移行元の総数と移行先の総数が一致すること（27件の生産中止シリーズは 11 で見る）
  const migratedInData = allMigrated.filter((r) => !discIds.has(r.id)).length;
  if (sourceRecords.length !== migratedInData) {
    fail(`総件数: 移行元 ${sourceRecords.length} / 移行先 ${migratedInData}`);
  }
});

// ---- 2. ID集合一致 -------------------------------------------------------

check('ID集合一致・重複なし・衝突なし', (fail) => {
  const srcIds = setOf(sourceRecords, (d) => d.id);
  // 生産中止シリーズ27件は 11 で個別に突合するのでここでは対象外
  const dstIds = setOf(allMigrated.filter((r) => !discIds.has(r.id)), (d) => d.id);
  const { onlyA, onlyB } = diffSets(srcIds, dstIds);
  for (const id of onlyA.slice(0, 5)) fail(`移行先に無いID: ${id}`);
  for (const id of onlyB.slice(0, 5)) fail(`移行元に無いID: ${id}`);

  if (srcIds.size !== sourceRecords.length) fail(`移行元にID重複あり (${sourceRecords.length - srcIds.size} 件)`);
  const allIds = setOf(allRecords, (d) => d.id);
  if (allIds.size !== allRecords.length) fail(`移行先にID重複あり (${allRecords.length - allIds.size} 件)`);

  // 3データセット間のID衝突
  const mag = setOf(magnet.devices, (d) => d.id);
  const sen = setOf(sensor.devices, (d) => d.id);
  const gen = setOf([...fa.inverterGenerated, ...fa.servoGenerated], (d) => d.id);
  for (const [a, b, label] of [[mag, sen, 'magnet↔sensor'], [mag, gen, 'magnet↔generated'], [sen, gen, 'sensor↔generated']]) {
    const hit = [...a].filter((x) => b.has(x));
    if (hit.length) fail(`ID衝突 ${label}: ${hit.slice(0, 3).join(', ')}`);
  }
});

// ---- 3. model 文字列集合一致 ---------------------------------------------

check('model 文字列が1文字も変わっていない', (fail) => {
  for (const src of sourceRecords) {
    const dst = byId.get(src.id);
    if (!dst) continue; // 2 で報告済み
    if (dst.model !== src.model) fail(`${src.id}: "${src.model}" → "${dst.model}"`);
  }
});

// ---- 4. 値の往復一致 -----------------------------------------------------

check('全レコード×全キーの値が一致（ratedA → specs.* を含む。出典つきで直した値の宣言は宣言の値と）', (fail) => {
  for (const raw of sourceRecords) {
    const dst = byId.get(raw.id);
    if (!dst) continue;
    /*
     * 突き合わせる相手は、移行元に MIGRATED_VALUE_FIXES（D104）を当てた値。
     * 宣言の無いレコードは移行元そのもの（今までどおり1文字でも違えば落ちる）。
     * 宣言の from が移行元と食い違うときは、当てずに NG にする（古い宣言で上書きしない）。
     */
    let src;
    try {
      src = withMigratedFixes(raw);
    } catch (e) {
      fail(e.message);
      continue;
    }
    const cat = src.category;
    const specMap = SPEC_MAP[cat];

    for (const [key, value] of Object.entries(src)) {
      if (value === undefined || value === null) continue;
      if (value === '') continue; // 空文字は情報を持たないため移行先では省略される
      if (EVIDENCE_SOURCE_KEYS.includes(key)) continue; // 9 で検証
      if (key in DROPPED) continue;

      // トップレベル
      if (key in TOP_LEVEL) {
        const target = TOP_LEVEL[key];
        if (!eq(dst[target], value)) fail(`${src.id}.${key}: ${JSON.stringify(value)} ≠ ${JSON.stringify(dst[target])}`);
        continue;
      }

      // thermal の rangeMin/rangeMax
      if (cat === 'thermal' && THERMAL_RANGE.from.includes(key)) {
        const range = dst.specs?.[THERMAL_RANGE.to];
        const side = key === 'rangeMin' ? 'min' : 'max';
        if (!range || range[side] !== value) fail(`${src.id}.${key}: ${value} ≠ ${JSON.stringify(range)}`);
        continue;
      }

      // special の ratedA は detectMethod で意味が変わる
      if (cat === 'special' && key === 'ratedA') {
        if (src.detectMethod === SPECIAL_LLK_METHOD && value > 0) {
          if (dst.specs?.[SPECIAL_DISTANCE_KEY] !== value) {
            fail(`${src.id}.ratedA(導光路長): ${value} ≠ ${dst.specs?.[SPECIAL_DISTANCE_KEY]}`);
          }
        } else if (SPECIAL_DISTANCE_KEY in (dst.specs ?? {})) {
          fail(`${src.id}: ratedA=${value} は該当なしのはずが ${SPECIAL_DISTANCE_KEY} を持っている`);
        }
        continue;
      }

      // カテゴリ固有スペック
      if (specMap && key in specMap) {
        const target = specMap[key];
        // 0 はセンチネルなのでキーごと消えているのが正
        if (value === 0 && ['sensingDistanceMM', 'ratedCurrentA', 'ratedPowerW'].includes(target)) {
          if (target in (dst.specs ?? {})) fail(`${src.id}.${key}=0 のセンチネルが残っている`);
          continue;
        }
        if (!eq(dst.specs?.[target], value)) {
          fail(`${src.id}.${key} → specs.${target}: ${JSON.stringify(value)} ≠ ${JSON.stringify(dst.specs?.[target])}`);
        }
        continue;
      }

      fail(`${src.id}: キー "${key}" (${cat}) の移行先が仕様に無い`);
    }
  }
});

// ---- 5. キーの取りこぼしゼロ ---------------------------------------------

check('移行元の全キーが仕様のいずれかに属する（未知キーの検出）', (fail) => {
  const seen = new Map(); // category → Set(key)
  for (const src of sourceRecords) {
    if (!seen.has(src.category)) seen.set(src.category, new Set());
    for (const k of Object.keys(src)) seen.get(src.category).add(k);
  }
  for (const [cat, keys] of seen) {
    for (const k of keys) {
      const known =
        k in TOP_LEVEL ||
        k in DROPPED ||
        EVIDENCE_SOURCE_KEYS.includes(k) ||
        (SPEC_MAP[cat] && k in SPEC_MAP[cat]) ||
        (cat === 'thermal' && THERMAL_RANGE.from.includes(k)) ||
        (cat === 'special' && k === 'ratedA');
      if (!known) fail(`未知のキー: ${cat}.${k} — schema-map.mjs に追加してください`);
    }
  }
});

// ---- 6. ratedA 全廃 ------------------------------------------------------

check('data/** のどこにも ratedA が存在しない', (fail) => {
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${path}[${i}]`));
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'ratedA') fail(`${path}.${k} が残っている`);
        walk(v, `${path}.${k}`);
      }
    }
  };
  walk(allRecords, 'data');
  walk(refMakers, 'reference/makers');
});

// ---- 7. センチネル消滅 ---------------------------------------------------

check('ratedA:0 由来のレコードが距離系キーを持たない', (fail) => {
  const zeros = sourceRecords.filter((d) => d.ratedA === 0);
  if (zeros.length !== 11) fail(`ratedA:0 の移行元が 11 件のはずが ${zeros.length} 件`);
  for (const src of zeros) {
    const specs = byId.get(src.id)?.specs ?? {};
    for (const k of ['sensingDistanceMM', SPECIAL_DISTANCE_KEY]) {
      if (k in specs) fail(`${src.id}: センチネル由来なのに specs.${k}=${specs[k]}`);
    }
  }
  // 量的スペックに 0 が残っていないこと
  const quantitative = ['sensingDistanceMM', SPECIAL_DISTANCE_KEY, 'ratedCurrentA', 'ratedCapacityKVA', 'ratedPowerKW', 'ratedPowerW'];
  for (const r of allRecords) {
    for (const k of quantitative) {
      if (r.specs?.[k] === 0) fail(`${r.id}.specs.${k} が 0`);
    }
  }
});

// ---- 8. 参照整合性 -------------------------------------------------------

check('successorId と mountsOn が解決する', (fail) => {
  for (const r of allRecords) {
    if (r.successorId && !byId.has(r.successorId)) fail(`${r.id}.successorId → ${r.successorId} が存在しない`);
  }
  const modelsByCategory = new Set(migrated.contactor.concat(migrated.starter).map((d) => d.model));
  for (const t of migrated.thermal) {
    for (const m of t.specs?.mountsOn ?? []) {
      if (!modelsByCategory.has(m)) fail(`${t.id}.mountsOn → "${m}" に該当する接触器/開閉器が無い`);
    }
  }
});

// ---- 9. evidence 網羅 ----------------------------------------------------

check('evidence が3側面そろい、状態が3値のいずれか', (fail) => {
  for (const r of allRecords) {
    for (const aspect of EVIDENCE_ASPECTS) {
      const state = r.evidence?.[aspect]?.state;
      if (!state) { fail(`${r.id}: evidence.${aspect} が無い`); continue; }
      if (!EVIDENCE_STATES.includes(state)) fail(`${r.id}: evidence.${aspect}.state="${state}" は不正`);
    }
  }
  // 移行元フラグとの対応（抜き取りではなく全件）
  for (const src of magnet.devices) {
    const ev = byId.get(src.id)?.evidence;
    const expectDims = src.dimVerified === true ? 'verified' : src.dimVerified === false ? 'estimated' : 'unverified';
    const expectSpecs = src.rangeVerified === false ? 'estimated' : src.specVerified === true ? 'verified' : 'unverified';
    if (ev?.dims.state !== expectDims) fail(`${src.id}: evidence.dims 期待 ${expectDims} / 実際 ${ev?.dims.state}`);
    if (ev?.specs.state !== expectSpecs) fail(`${src.id}: evidence.specs 期待 ${expectSpecs} / 実際 ${ev?.specs.state}`);
  }
  for (const src of sensor.devices) {
    const expected = src.verified === false ? 'estimated' : 'verified';
    const ev = byId.get(src.id)?.evidence;
    for (const aspect of EVIDENCE_ASPECTS) {
      if (ev?.[aspect].state !== expected) fail(`${src.id}: evidence.${aspect} 期待 ${expected} / 実際 ${ev?.[aspect].state}`);
    }
  }
  for (const src of [...fa.inverterGenerated, ...fa.servoGenerated]) {
    const ev = byId.get(generatedId(src.id, src.capacityClass))?.evidence;
    for (const aspect of EVIDENCE_ASPECTS) {
      if (ev?.[aspect].state !== 'unverified') fail(`${src.id}: 生成データの evidence.${aspect} が unverified でない`);
    }
  }
});

// ---- 10. modelStatus 規則 ------------------------------------------------

check('modelStatus の付与規則', (fail) => {
  for (const c of DATA_CATEGORIES) {
    for (const r of migrated[c]) {
      if (r.modelStatus !== MODEL_STATUS.CONFIRMED) fail(`data/${c}.json ${r.id}: ${r.modelStatus}`);
    }
  }
  for (const r of [...seedInv, ...seedSv]) {
    if (r.modelStatus !== MODEL_STATUS.PROVISIONAL) fail(`_seed ${r.id}: ${r.modelStatus}`);
  }
  // anchor（シリーズ単位の継承バッジ）が残っていないこと
  const anchored = [...seedInv, ...seedSv].filter((r) => 'anchor' in r || 'anchor' in (r.specs ?? {}));
  if (anchored.length) fail(`anchor が ${anchored.length} 件残っている`);
});

// ---- 11. 安川の生産中止シリーズ27件 --------------------------------------

/**
 * 1a で data/reference/servo-discontinued.json に置いたまま、どこからも描画されて
 * いなかった27件。サーボのレコードとして data/servo.json に入っていることを、
 * extract.mjs の変換コードを使わずに移行元と突合する。
 */
check('安川の生産中止シリーズ27件がサーボのレコードになっている', (fail) => {
  const D = DISCONTINUED_SERIES;
  const rows = fa.servoDiscontinued;
  const ids = discontinuedSeriesIds(rows);
  /**
   * 突合の相手は移行由来の行だけ。D117 で型式ごとのレコード（SGDB-10ADG・CACR-HR20BB）を
   * data/servo.json に足したので、ファイル全体を数えると移行元27行と食い違う。
   * 追加分を除いたうえで件数の一致は今までどおり要求する（緩めない）。
   * 追加分の件数は次の検査が別に固定するので、ここで除いた行が黙って増えることはない。
   */
  const dst = migrated.servo.filter((r) => !isAdded(r));

  if (new Set(ids).size !== ids.length) fail('導出したIDに重複がある');
  if (dst.length !== rows.length) {
    fail(`件数: 移行元 ${rows.length} / data/servo.json ${dst.length}`);
    return;
  }

  const absent = (v) => v === undefined || v === null || D.ABSENT.includes(String(v).trim());

  rows.forEach((src, i) => {
    const r = dst.find((x) => x.id === ids[i]);
    if (!r) { fail(`${ids[i]} が data/servo.json に無い`); return; }

    if (r.category !== D.category) fail(`${r.id}.category=${r.category}`);
    if (r.maker !== D.maker) fail(`${r.id}.maker=${r.maker}`);
    if (r.modelScope !== D.modelScope) fail(`${r.id}.modelScope=${r.modelScope}`);
    if (r.discontinued !== true) fail(`${r.id}.discontinued が true でない`);
    if (r.dims || r.holes) fail(`${r.id}: 移行元に無い寸法を持っている`);

    // 移行元の全キーが宣言のいずれかに属し、値が1文字も変わっていないこと
    for (const [key, value] of Object.entries(src)) {
      if (key in D.DROPPED) continue;
      const top = D.TOP_LEVEL[key];
      const spec = D.SPEC_MAP[key];
      if (!top && !spec) { fail(`未知のキー: YASKAWA_DISC.${key}`); continue; }
      if (absent(value)) {
        // "-" / "なし" は番兵。キーごと落ちているのが正
        if (top ? top in r : spec in (r.specs ?? {})) fail(`${r.id}: 番兵 "${value}" が ${top || spec} に残っている`);
        continue;
      }
      const actual = top ? r[top] : r.specs?.[spec];
      if (actual !== value) fail(`${r.id}.${key}: "${value}" ≠ "${actual}"`);
    }

    // 移行先に移行元由来でないスペックが増えていないこと
    for (const k of Object.keys(r.specs ?? {})) {
      if (!Object.values(D.SPEC_MAP).includes(k)) fail(`${r.id}.specs.${k} は移行元に対応が無い`);
    }

    for (const aspect of EVIDENCE_ASPECTS) {
      if (r.evidence?.[aspect]?.state !== D.EVIDENCE[aspect]) {
        fail(`${r.id}: evidence.${aspect} 期待 ${D.EVIDENCE[aspect]} / 実際 ${r.evidence?.[aspect]?.state}`);
      }
    }
  });
});

/**
 * 検査11が除いた追加分を、件数と ID で固定する（D117）。
 * ここが無いと、data/servo.json に行を足しても検査11は移行由来の27行しか見ないので、
 * 増えたことに気づけない。型式ごとのレコードなので modelScope を持たないことも見る
 * （series が付くとコアが互換判定から外し、0件パネルの文もシリーズの行のものになる）。
 *
 * D120 順番表4 で、三菱電機の生産終了品（代替機種）の表に1件ずつ載る MR-J3-□A（200V 級）13件と、
 * その代替機種 MR-J4-□A 13件を足した。ID を名前に全部並べると出力の1行が読めなくなるので、
 * 名前には内訳の件数を出し、ID の一致は中で全件見る（件数だけにすると、同じ件数で別の行に
 * 入れ替わっても気づけない）。
 *
 * 続けて、同じ表の MR-J3-□A4（400V 級）9件と代替の MR-J4-□A4 9件、MR-J3-□A-LR・□A4-LR 4件を足した。
 * -LR の代替は表で -LR の無い MR-J4（-11KA・-15KA は #123 で登録済み、-11KA4・-15KA4 は今回の9件の中）
 * なので、-LR の側には MR-J4 の ID が増えない。ID を旧形と代替の組で作らず別に並べるのはそのため
 * （組で作ると MR-J4-11KA などを2回数え、期待の件数が実際より多くなる）。
 *
 * さらに、三菱電機の置換え資料に1件ずつ載る MR-J2S-□A 13件・□A4 9件と MR-J2-□A 8件を足した。
 * 代替はすべて登録済みの MR-J4 なので、MR-J4 の ID は増えない。
 */
const SERVO_D117_IDS = ['SV_SGDB_10ADG', 'SV_CACR_HR20BB'];
const SERVO_MRJ3_SUFFIXES = ['10A', '20A', '40A', '60A', '70A', '100A', '200AN', '350A', '500A', '700A', '11KA', '15KA', '22KA'];
const SERVO_MRJ3_A4_SUFFIXES = ['60A4', '100A4', '200A4', '350A4', '500A4', '700A4', '11KA4', '15KA4', '22KA4'];
const SERVO_MRJ3_LR_SUFFIXES = ['11KA_LR', '15KA_LR', '11KA4_LR', '15KA4_LR'];
const SERVO_D120_J3_IDS = [...SERVO_MRJ3_SUFFIXES, ...SERVO_MRJ3_A4_SUFFIXES, ...SERVO_MRJ3_LR_SUFFIXES].map((s) => `SV_MR_J3_${s}`);
const SERVO_D120_J4_IDS = [...SERVO_MRJ3_SUFFIXES, ...SERVO_MRJ3_A4_SUFFIXES].map((s) => `SV_MR_J4_${s.replace(/N$/, '')}`);
const SERVO_MRJ2S_SUFFIXES = ['10A', '20A', '40A', '60A', '70A', '100A', '200A', '350A', '500A', '700A', '11KA', '15KA', '22KA'];
const SERVO_MRJ2_SUFFIXES = ['10A', '20A', '40A', '60A', '70A', '100A', '200A', '350A'];
const SERVO_D120_J2S_IDS = [...SERVO_MRJ2S_SUFFIXES, ...SERVO_MRJ3_A4_SUFFIXES].map((s) => `SV_MR_J2S_${s}`);
const SERVO_D120_J2_IDS = SERVO_MRJ2_SUFFIXES.map((s) => `SV_MR_J2_${s}`);
// MR-J4 の生産終了品（-RJ010・-GF・100V 級）と、代替の MR-J5。対応（どれがどれの代替か）は test-compat の 12c が表の書き写しと照合する
const SERVO_D120_J4_OLD_IDS = ['10B_RJ010', '20B_RJ010', '40B_RJ010', '60B_RJ010', '70B_RJ010', '100B_RJ010', '200B_RJ010', '350B_RJ010', '500B_RJ010', '700B_RJ010', '11KB_RJ010', '15KB_RJ010', '22KB_RJ010', '60B4_RJ010', '100B4_RJ010', '200B4_RJ010', '350B4_RJ010', '500B4_RJ010', '700B4_RJ010', '11KB4_RJ010', '15KB4_RJ010', '22KB4_RJ010', '10GF', '20GF', '40GF', '60GF', '70GF', '100GF', '200GF', '350GF', '500GF', '700GF', '11KGF', '15KGF', '22KGF', '10GF1', '20GF1', '40GF1', '60GF4', '100GF4', '200GF4', '350GF4', '500GF4', '700GF4', '11KGF4', '15KGF4', '22KGF4', '10GF_RJ', '20GF_RJ', '40GF_RJ', '60GF_RJ', '70GF_RJ', '100GF_RJ', '200GF_RJ', '350GF_RJ', '500GF_RJ', '700GF_RJ', '11KGF_RJ', '15KGF_RJ', '22KGF_RJ', '60GF4_RJ', '100GF4_RJ', '200GF4_RJ', '350GF4_RJ', '500GF4_RJ', '700GF4_RJ', '11KGF4_RJ', '15KGF4_RJ', '22KGF4_RJ', '10B1', '20B1', '40B1', '10B1_RJ', '20B1_RJ', '40B1_RJ', '10B1_LL', '20B1_LL', '40B1_LL', '10A1', '20A1', '40A1', '10A1_RJ', '20A1_RJ', '40A1_RJ'].map((s) => `SV_MR_J4_${s}`);
const SERVO_D120_J5_IDS = ['10G', '20G', '40G', '60G', '70G', '100G', '200G', '350G', '500G', '700G', '12KG', '17KG', '25KG', '60G4', '100G4', '200G4', '350G4', '500G4', '700G4', '12KG4', '17KG4', '25KG4', '10G_RJ', '20G_RJ', '40G_RJ', '60G_RJ', '70G_RJ', '100G_RJ', '200G_RJ', '350G_RJ', '500G_RJ', '700G_RJ', '12KG_HS', '17KG_HS', '25KG_HS', '60G4_RJ', '100G4_RJ', '200G4_RJ', '350G4_RJ', '500G4_HS', '700G4_HS', '12KG4_HS', '17KG4_HS', '25KG4_HS', '10B', '20B', '40B', '10B_RJ', '20B_RJ', '40B_RJ', '10A', '20A', '40A', '10A_RJ', '20A_RJ', '40A_RJ'].map((s) => `SV_MR_J5_${s}`);
// MR-JN の生産中止品（セールスとサービス No.26-06 付1）。代替はすべて登録済みの MR-J5-□A なので MR-J5 の ID は増えない。対応は test-compat の 12d が照合する
const SERVO_D120_JN_IDS = ['10A', '10A1', '20A', '20A1', '40A'].map((s) => `SV_MR_JN_${s}`);
const SERVO_ADDED_IDS = [...SERVO_D117_IDS, ...SERVO_D120_J3_IDS, ...SERVO_D120_J4_IDS, ...SERVO_D120_J2S_IDS, ...SERVO_D120_J2_IDS, ...SERVO_D120_J4_OLD_IDS, ...SERVO_D120_J5_IDS, ...SERVO_D120_JN_IDS];
check(`サーボの追加レコードは型式ごとの ${SERVO_ADDED_IDS.length} 件（D117 の ${SERVO_D117_IDS.join('・')} と、D120 順番表4 の三菱 MR-J3 ${SERVO_D120_J3_IDS.length} 件〔□A ${SERVO_MRJ3_SUFFIXES.length}・□A4 ${SERVO_MRJ3_A4_SUFFIXES.length}・-LR ${SERVO_MRJ3_LR_SUFFIXES.length}〕・代替の MR-J4 ${SERVO_D120_J4_IDS.length} 件、MR-J2S ${SERVO_D120_J2S_IDS.length} 件〔□A ${SERVO_MRJ2S_SUFFIXES.length}・□A4 ${SERVO_MRJ3_A4_SUFFIXES.length}〕・MR-J2 ${SERVO_D120_J2_IDS.length} 件、MR-J4 の生産終了品 ${SERVO_D120_J4_OLD_IDS.length} 件・代替の MR-J5 ${SERVO_D120_J5_IDS.length} 件、MR-JN の生産中止品 ${SERVO_D120_JN_IDS.length} 件）で、modelScope を持たない`, (fail) => {
  const got = addedByCategory.servo.map((r) => r.id);
  if (got.length !== SERVO_ADDED_IDS.length || SERVO_ADDED_IDS.some((id) => !got.includes(id))) {
    fail(`期待 ${SERVO_ADDED_IDS.join(' ')} / 実際 ${got.join(' ') || '(0件)'}`);
  }
  for (const r of addedByCategory.servo) {
    if ('modelScope' in r) fail(`${r.id}: modelScope=${JSON.stringify(r.modelScope)}`);
  }
});

/**
 * 三菱 MR-J3・MR-J4 の定格出力と、その根拠の文が食い違わないこと（D120 追記7）。
 *
 * 定格出力は仕様ページの 容量 [kW] を W にした値で、kW の値は `evidence.specs.srcNote`（表の引用）と
 * `note` の両方に書いてある。1000倍の付け忘れ（0.75kW → 0.75・75）や、値だけ・文だけの直し忘れを落とす。
 * 文から kW を読めないレコードは読み飛ばさず NG にする。値が無いという以前の文が残っていないことも見る
 * （値を持つのに「持たせていない」と画面の note に出る）。
 */
check(`三菱 MR-J3・MR-J4 の ${SERVO_D120_J3_IDS.length + SERVO_D120_J4_IDS.length} 件は、定格出力（W）が note と出典の文の容量（kW）と一致し、「持たせていない」の文が残っていない（D120 追記7）`, (fail) => {
  for (const id of [...SERVO_D120_J3_IDS, ...SERVO_D120_J4_IDS]) {
    const d = byId.get(id);
    if (!d) { fail(`${id} が無い`); continue; }
    const w = d.specs?.ratedPowerW;
    const src = d.evidence?.specs?.srcNote ?? '';
    const quoted = src.match(/容量 \[kW\]「([\d.]+)」・/)?.[1];
    const written = src.match(/定格出力はこの表の 容量 \[kW\]「([\d.]+)」を W にして (\d+)W/);
    const noted = (d.note ?? '').match(/容量は仕様の表で ([\d.]+)kW/)?.[1];
    if (!quoted || !written || !noted) { fail(`${id}: 容量が文から読めない（引用 ${quoted}・換算 ${written?.[0]}・note ${noted}）`); continue; }
    if (![quoted, written[1], noted].every((k) => Math.round(Number(k) * 1000) === w) || Number(written[2]) !== w) {
      fail(`${id}: ratedPowerW=${w} / 引用 ${quoted}kW・換算 ${written[1]}kW ${written[2]}W・note ${noted}kW`);
    }
    if (/持たせていない/.test(d.note)) fail(`${id}: note に「持たせていない」が残っている`);
  }
});

/**
 * 三菱 MR-J2S・MR-J2 の定格出力（D120 追記7）。
 *
 * MR-J2S の容量は仕様ページではなくカタログの形名の表の「750W用」「3.5kW用」から取ったので、上の検査とは
 * 文の形が違う。単位が W と kW で混ざるため、取り違え（750W を 750kW と読む等）をここで落とす。
 * MR-J2S-10A の欄だけ「50W、100W用」と2つ並ぶので、大きいほうを取る。
 *
 * MR-J2 は型式ごとの容量が載った資料が無く、置換え資料の「同一容量での比較」の表から代替の MR-J4 と同じ容量とした
 * （D120 追記22）。後継のレコードの値と一致することと、根拠の文が表の見出し・後継の形名・値を言っていることを見る
 * （形名の数字から埋めると 70A が 700W になる）。電源電圧は根拠が無いままなので、値が無いことと note が
 * それを言っていることを固定する。
 */
check(`三菱 MR-J2S の ${SERVO_D120_J2S_IDS.length} 件は定格出力が note と出典の文の容量と一致し、MR-J2 の ${SERVO_D120_J2_IDS.length} 件は定格出力が後継の MR-J4 と同じで根拠の表を言い、電源電圧を持たず note がそう言う（D120 追記7・22）`, (fail) => {
  const watts = (text) => Math.max(...[...(text ?? '').matchAll(/([\d.]+)(k?)W/g)].map((x) => Math.round(Number(x[1]) * (x[2] ? 1000 : 1))));
  for (const id of SERVO_D120_J2S_IDS) {
    const d = byId.get(id);
    if (!d) { fail(`${id} が無い`); continue; }
    const src = d.evidence?.specs?.srcNote ?? '';
    const quoted = src.match(/の備考「([^」]+用)」/)?.[1];
    const written = src.match(/を W で (\d+)W と書いた/)?.[1];
    const noted = (d.note ?? '').match(/容量はカタログの表で「([^」]+用)」/)?.[1];
    if (!quoted || !written || !noted) { fail(`${id}: 容量が文から読めない（引用 ${quoted}・換算 ${written}・note ${noted}）`); continue; }
    if (![watts(quoted), watts(noted), Number(written)].every((w) => w === d.specs?.ratedPowerW)) {
      fail(`${id}: ratedPowerW=${d.specs?.ratedPowerW} / 引用 ${quoted}・換算 ${written}W・note ${noted}`);
    }
  }
  for (const id of SERVO_D120_J2_IDS) {
    const d = byId.get(id);
    if (!d) { fail(`${id} が無い`); continue; }
    const succ = byId.get(d.successorId);
    const w = d.specs.ratedPowerW;
    if (!(w > 0) || w !== succ?.specs?.ratedPowerW) fail(`${id}: ratedPowerW=${w} / 後継 ${succ?.model} は ${succ?.specs?.ratedPowerW}`);
    const src = d.evidence?.specs?.srcNote ?? '';
    const m = src.match(/「外形寸法比較（同一容量での比較）」の行「([^｜」]+)｜([^」]+)」から、代替の (\S+) の容量 ([\d.]+)kW と同じとして (\d+)W と書いた/);
    const noted = d.note.match(/「同一容量での比較」として (\S+) と並べているので、(\S+) と同じ ([\d.]+)kW とした/);
    if (!m || !noted) fail(`${id}: 定格出力の根拠の文が読めない（出典 ${m?.[0]}・note ${noted?.[0]}）`);
    else {
      const row = (model) => model.replace(/A$/, '(A/B)');
      if (m[1].replace(/ \(1\)$/, '') !== row(d.model) || m[2].replace(/ \(1\)$/, '') !== row(succ.model)
        || [m[3], noted[1], noted[2]].some((x) => x !== succ.model)
        || [m[4], noted[3]].some((kw) => Math.round(Number(kw) * 1000) !== w) || Number(m[5]) !== w) {
        fail(`${id}: 根拠の文と値が合わない（${w}W / ${m[0]} / ${noted[0]}）`);
      }
    }
    if ('voltage' in d.specs) fail(`${id}: 根拠の無い電源電圧 ${d.specs.voltage}`);
    if (!/。電源電圧は、[^。]*登録していない。/.test(d.note)) fail(`${id}: note が、電源電圧を登録していないことを言っていない`);
  }
});

/**
 * サーボの電源電圧の綴りから相数が読めること（D120 追記23）。
 *
 * 相数の合わない組を外す判定は `specs.voltage` の綴りを読むので、`三相200V` や `3φ200V` のような書き方が
 * 混ざると、その型式だけ判定が黙って効かなくなる。読み取り関数が知らない綴りは、ここで必ず NG にする。
 * 「読めない」を許すのは、電源電圧を持たない型式と、`200〜230V` のように相数の書かれていない綴りだけ。
 * 電源電圧を持つ型式が0件なら NG（キー名が変わって全件が「持たない」になったまま通さない）。
 */
const servoPerModel = migrated.servo.filter((d) => !isSeriesScope(d));
const servoWithVolt = servoPerModel.filter((d) => 'voltage' in (d.specs ?? {}));
const servoUnread = servoPerModel.filter((d) => servoSupplyPhases(d.specs?.voltage)?.length === 0);
check(`サーボの電源電圧（${servoWithVolt.length} 件・${new Set(servoWithVolt.map((d) => d.specs.voltage)).size} 通りの綴り）に、相数を読み取れない知らない綴りが無い（相数が「読めない」と明示するのは ${servoUnread.length} 件。D120 追記23）`, (fail) => {
  if (servoWithVolt.length === 0) fail('電源電圧を持つサーボが0件');
  for (const d of migrated.servo) {
    if (servoSupplyPhases(d.specs?.voltage) === null) fail(`${d.id}: 電源電圧「${d.specs.voltage}」の綴りを知らない（drive.mjs の servoSupplyPhases）`);
  }
  // 読み取り関数の側が緩んで、知らない綴りを「読めない」に落とすようになっても気づけるように、仮の綴りで確かめる
  for (const v of ['三相200V', '3φ200〜230V', '2相200V', '3相200V／単相100V', '3相200', '']) {
    if (servoSupplyPhases(v) !== null) fail(`知らない綴り「${v}」を ${JSON.stringify(servoSupplyPhases(v))} と読んだ`);
  }
  for (const v of ['200〜230V', undefined]) {
    if (!eq(servoSupplyPhases(v), [])) fail(`相数の無い「${v}」を ${JSON.stringify(servoSupplyPhases(v))} と読んだ`);
  }
});

// ---- 12. 追加レコードの規約 ----------------------------------------------

/**
 * フェーズ2以降に追加されたレコード（移行元に対応が無いもの）の受け入れ検査。
 *
 * このリポジトリの一番の約束は「実在確認が取れた型式だけを候補に出す」こと。
 * 出典の無いレコードは人手のレビューを待たずにここで落とす。
 * 追加が0件でも検査は走る（規約が生きていることを示すため）。
 */
check(`追加レコードの規約（現在 ${added.length} 件）`, (fail) => {
  const R = ADDED_RECORD_RULES;

  for (const c of DATA_CATEGORIES) {
    const specKeys = new Set([
      ...Object.values(SPEC_MAP[c] ?? {}),
      ...(ADDED_SPEC_KEYS[c] ?? []),
      ...(c === 'thermal' ? [THERMAL_RANGE.to] : []),
      ...(c === 'special' ? [SPECIAL_DISTANCE_KEY] : []),
      // サーボは生産中止シリーズと同じ枠（生産中止日・修理期限など）も持てる
      ...(c === 'servo' ? Object.values(DISCONTINUED_SERIES.SPEC_MAP) : []),
    ]);

    for (const r of addedByCategory[c]) {
      const at = `data/${c}.json ${r.id ?? '(id無し)'}`;
      if (!r.id) fail(`${at}: id が無い`);
      if (r.category !== c) fail(`${at}: category="${r.category}" がファイルと一致しない`);
      if (!r.maker || !r.model) fail(`${at}: maker / model は必須`);
      if (r.modelStatus !== R.modelStatus) fail(`${at}: modelStatus="${r.modelStatus}" は不可（${R.modelStatus} のみ）`);

      for (const k of Object.keys(r)) {
        if (!RECORD_KEYS.includes(k)) fail(`${at}: 未知のトップレベルキー "${k}"`);
      }
      for (const k of Object.keys(r.specs ?? {})) {
        if (!specKeys.has(k)) fail(`${at}: specs.${k} は ${c} の宣言に無い（schema-map.mjs を確認）`);
      }

      // 出典。実在確認の根拠が無いレコードは入れない
      const model = r.evidence?.model;
      if (model?.state !== R.modelEvidenceState) {
        fail(`${at}: evidence.model.state="${model?.state}"（追加レコードは ${R.modelEvidenceState} であること）`);
      }
      if (!R.sourceKeys.some((k) => String(model?.[k] ?? '').trim())) {
        fail(`${at}: 出典が無い（evidence.model に ${R.sourceKeys.join(' か ')} が必要）`);
      }
      if (model?.srcUrl && !/^https?:\/\//.test(model.srcUrl)) {
        fail(`${at}: evidence.model.srcUrl="${model.srcUrl}" がURLでない`);
      }
    }
  }
});

// ---- 13. 検索の正規化衝突 ------------------------------------------------

/**
 * norm の緩いほう（normLoose）で同じ綴りになる型式の組を洗い出す。
 *
 * 検索は normLoose で候補を集めるので、同一カテゴリ内で衝突する組は
 * 必ず曖昧一致リストに並ぶ。並んだときに見分けられなければ意味がないので、
 * 「識別スペックが取れる」か「メーカーが違う」かのどちらかを満たすことを要求する。
 * 個別の型式を名指しで潰しても、データが増えれば再発するのでここで機械的に止める。
 */
function collisionGroups(records) {
  const g = new Map();
  for (const r of records) {
    const k = `${r.category}|${normLoose(r.model)}`;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(r);
  }
  return [...g].filter(([, v]) => v.length > 1);
}

const publishable = dataRecords.filter((r) => r.modelStatus === MODEL_STATUS.CONFIRMED);
const publishedCollisions = collisionGroups(publishable);

check(`検索で同じ綴りになる型式に見分ける材料がある（衝突 ${publishedCollisions.length} 組）`, (fail) => {
  for (const [key, group] of publishedCollisions) {
    const cat = getCategory(group[0].category);
    if (!cat) { fail(`${key}: カテゴリ定義 ${group[0].category} が見つからない`); continue; }
    const sd = distinguishingSpec(cat, group);
    const makers = new Set(group.map((r) => r.maker));
    if (sd || makers.size > 1) continue;
    fail(`${key}: ${group.map((r) => r.model).join(' / ')}`
      + ' … 割れているスペックもメーカー差も無く、曖昧一致リストで見分けられない');
  }
});

/**
 * _seed は配布物に入らないので検査は落とさないが、昇格した瞬間に衝突するものは
 * 昇格前に見えていないと困る（1.5K/15K 系は全メーカーの型式表に潜んでいる）。
 */
const seedCollisions = collisionGroups([...publishable, ...seedInv, ...seedSv])
  .filter(([, v]) => v.some((r) => r.modelStatus !== MODEL_STATUS.CONFIRMED));

// ---- 追加: replacementNote の規約 ----------------------------------------

/**
 * replacementNote（後継品への置換えに別途必要な部品）の規約。
 *
 * note と分けた意味は「置換えの条件だけを後継型式の隣に出せること」なので、
 * 同じ情報が note にも残っていると片方だけ更新される。二重管理を機械的に止める。
 * 止めるのは部品の形名の重なりだけで、note を持つこと自体は禁じない（D120 追記15）。禁じていた間は、
 * 部品の要る機種だけ受注終了日・修理対応期限を画面の枠に出せず、出典の欄に埋もれていた。
 */
const withReplacement = dataRecords.filter((r) => r.replacementNote !== undefined);

check(`replacementNote を持つのは生産終了品だけ（現在 ${withReplacement.length} 件）`, (fail) => {
  for (const r of withReplacement) {
    if (r.discontinued !== true) {
      fail(`${r.id} (${r.model}): discontinued=${JSON.stringify(r.discontinued)}`
        + ' … 現行品に置換えの条件は付かない');
    }
  }
});

check('replacementNote の partType / partModel が両方とも非空文字列', (fail) => {
  for (const r of withReplacement) {
    const rn = r.replacementNote;
    if (typeof rn !== 'object' || rn === null || Array.isArray(rn)) {
      fail(`${r.id} (${r.model}): replacementNote がオブジェクトでない`);
      continue;
    }
    for (const k of REPLACEMENT_NOTE_KEYS) {
      const v = rn[k];
      if (typeof v !== 'string' || v.trim() === '') {
        fail(`${r.id} (${r.model}): replacementNote.${k}=${JSON.stringify(v)} が非空文字列でない`);
      }
    }
    for (const k of Object.keys(rn)) {
      if (!REPLACEMENT_NOTE_KEYS.includes(k)) {
        fail(`${r.id} (${r.model}): replacementNote.${k} は宣言に無いキー`);
      }
    }
  }
});

/**
 * 形名は normLoose でそろえて探す。文字どおりに探すと、全角やハイフン抜きで書いた同じ形名を見逃す。
 * 両方を持つレコードが0件なら、何も確かめていないのに PASS と出るので NG にする。
 */
check('replacementNote を持つレコードは note に同じ部品の形名を書かない（二重管理の禁止）', (fail) => {
  const both = withReplacement.filter((r) => r.note !== undefined);
  if (both.length === 0) fail('replacementNote と note の両方を持つレコードが0件で、確かめる対象が無い');
  for (const r of both) {
    const part = normLoose(String(r.replacementNote?.partModel ?? '').normalize('NFKC'));
    if (part && normLoose(String(r.note).normalize('NFKC')).includes(part)) {
      fail(`${r.id} (${r.model}): note に部品の形名 ${r.replacementNote.partModel} がある`
        + ' … 別途要る部品の形名は replacementNote だけに置く');
    }
  }
});

// ---- 追加: option の規約 -------------------------------------------------

/**
 * `specs.option`（型式コード末尾の `／□`）の規約。
 *
 * このキーは判定（gate）に使わず表示だけに出るので、壊れていてもビルドも判定も
 * 通ってしまう。`code` しか無い要素が混ざれば②③に「H」とだけ出て現場に伝わらず、
 * 空配列で持たせれば「オプションなし」と「オプションを持たない」が画面で
 * 見分けられなくなる（`formatSpecValue` の `v == null` に掛からないため
 * 「―」にならず、`summary` 側も `length` で判断している）。どちらも人の目でしか
 * 気づけない壊れ方なので、ここで機械的に落とす。
 *
 * 対象0件のまま「PASS」と出さないよう、保有0件は検査失敗にする
 * （`verify-legacy` 検査1 が塞いだ穴と同じ形）。
 *
 * `code` の許可値はここに書かない。仕様書のオプション表は9種あるが、
 * 登録があるのは `H` と `D` の2種だけで、残り7種を宣言に書くと
 * データに無いものの文言をここで二重管理することになる（`tools/smoke.mjs` が
 * 色をテーマから読むのと同じ考え方）。必要になった時点で足す。
 */
const withOption = dataRecords.filter((r) => 'option' in (r.specs ?? {}));

check(`option は配列で、各要素が code と text を持つ（保有 ${withOption.length} 件）`, (fail) => {
  if (!withOption.length) {
    fail('specs.option を持つレコードが1件も無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of withOption) {
    const opt = r.specs.option;
    if (!Array.isArray(opt)) {
      fail(`${r.id} (${r.model}): specs.option が配列でない（${JSON.stringify(opt)}）`
        + ' … オプションは複数指定できるので配列で持つ');
      continue;
    }
    for (const [i, o] of opt.entries()) {
      if (typeof o !== 'object' || o === null || Array.isArray(o)) {
        fail(`${r.id} (${r.model}): specs.option[${i}]=${JSON.stringify(o)} がオブジェクトでない`);
        continue;
      }
      for (const k of ['code', 'text']) {
        if (typeof o[k] !== 'string' || o[k].trim() === '') {
          fail(`${r.id} (${r.model}): specs.option[${i}].${k}=${JSON.stringify(o[k])} が非空文字列でない`
            + (k === 'text' ? ' … code だけでは画面に「H」とだけ出て現場に伝わらない' : ''));
        }
      }
      for (const k of Object.keys(o)) {
        if (!['code', 'text'].includes(k)) {
          fail(`${r.id} (${r.model}): specs.option[${i}].${k} は宣言に無いキー`);
        }
      }
    }
  }
});

check(`option を空配列で持たない（キーごと不在か、1件以上・保有 ${withOption.length} 件）`, (fail) => {
  if (!withOption.length) {
    fail('specs.option を持つレコードが1件も無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of withOption) {
    if (Array.isArray(r.specs.option) && r.specs.option.length === 0) {
      fail(`${r.id} (${r.model}): specs.option が空配列`
        + ' … オプションを持たない型式はキーごと不在にする（「該当なし」はキーの不在で表す）');
    }
  }
});

// ---- 追加: 応答時間の規約 ------------------------------------------------

/**
 * `specs.responseUs`（応答時間・μs）の規約。
 *
 * このキーは**判定（gate）が大小で見る唯一の量**で、絶縁変換器の gate は
 * 「候補の応答時間が基準以下」を必要条件にしている（`src/categories/insulation.mjs`
 * の `responseWithin`）。文字列・0・負値が混ざると、比較が静かに別の意味になる
 * （`'25000' <= 500` は文字列比較で true になり、遅い機器が候補に並ぶ）。
 * 表示のほうは `formatResponse` が μs / ms を切り替えるので、単位の取り違えは
 * 画面にも出ない。人の目で気づける壊れ方ではないので、ここで機械的に落とす。
 *
 * 対象0件のまま「PASS」と出さないよう、保有0件は検査失敗にする
 * （`verify-legacy` 検査1 が塞いだ穴と同じ形）。
 */
const withResponse = dataRecords.filter((r) => 'responseUs' in (r.specs ?? {}));

check(`responseUs は正の数（保有 ${withResponse.length} 件）`, (fail) => {
  if (!withResponse.length) {
    fail('specs.responseUs を持つレコードが1件も無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of withResponse) {
    const v = r.specs.responseUs;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      fail(`${r.id} (${r.model}): specs.responseUs=${JSON.stringify(v)} が正の数でない`
        + ' … gate が「基準以下」で比較するので、数でない値・0・負値は候補の可否を静かに変える');
    }
  }
});

// ---- 追加: 入力の相数の規約 ----------------------------------------------

/**
 * 絶縁変換器のパルス側（`specs.output1Signal` を持つレコード）が、全件
 * `specs.inputPhases`（入力の相数・入力回路数）を正の整数で持つことの検査。
 *
 * `gate` はパルス側で相数の一致を要求し、**値が無い側を一致に倒さない**
 * （`src/categories/insulation.mjs` の `phasesMatch`）。1件でも付け忘れると、
 * そのレコードは候補を全部失い、誰の候補にもならない。画面には0件パネルが出るだけで、
 * 付け忘れだとは読めない。文字列の `'1'` も `Number.isInteger` で落ちて同じことになる。
 * 人の目で気づける壊れ方ではないので、ここで機械的に落とす。
 *
 * アナログ側（`outputSignal`）は相数で語らない系統で、キーを持たない
 * （`tools/schema-map.mjs`）。**アナログ側が持っていたら**それも落とす。
 * `gate` はアナログ側で相数を見ないので、持たせても判定に効かず、②に行が増えるだけになる。
 *
 * 対象0件のまま「PASS」と出さないよう、パルス側が0件なら失敗にする。
 */
const pulseSide = dataRecords.filter((r) => r.category === 'insulation' && typeof r.specs?.output1Signal === 'string');
const analogWithPhases = dataRecords.filter((r) => r.category === 'insulation'
  && typeof r.specs?.output1Signal !== 'string' && 'inputPhases' in (r.specs ?? {}));

check(`絶縁変換器のパルス側（第1出力を持つ ${pulseSide.length} 件）は全件が入力の相数を正の整数で持ち、アナログ側は持たない`, (fail) => {
  if (!pulseSide.length) {
    fail('specs.output1Signal を持つレコードが1件も無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of pulseSide) {
    const v = r.specs.inputPhases;
    if (!Number.isInteger(v) || v <= 0) {
      fail(`${r.id} (${r.model}): specs.inputPhases=${JSON.stringify(v)} が正の整数でない`
        + ' … gate がパルス側で相数の一致を要求するので、欠けるとこの型式は候補を全部失う');
    }
  }
  for (const r of analogWithPhases) {
    fail(`${r.id} (${r.model}): アナログ側（出力信号が outputSignal）なのに specs.inputPhases を持つ`
      + ' … gate はアナログ側で相数を見ない。持たせても判定に効かない');
  }
});

// ---- 追加: 入力の相と出力の割り付け ----------------------------------------

/**
 * `specs.phaseOutputAssign`（入力の相と出力の割り付け。`docs/design-insulation-converter.md` 17-3・17-5-2）の検査。
 *
 * 絶縁変換器の `alternates` は、この値が「各相を第1・第2出力に分配」の2相の基準機にだけ、相ごとに1台などの
 * 組み合わせ（`rework`）を返す。2相の型式で付け忘れると、その型式の組み合わせが黙って消える（分配の型式なら）。
 * 「無いから分配でない」とはみなさず、ここで落とす（CLAUDE.md「解析できないから一致とみなす」経路を作らない）。
 * 値の綴り違いも同じく黙って「分配でない」側に倒れるので、宣言した2つ（`PHASE_OUTPUT_ASSIGNS`）以外を落とす。
 * 1相の型式が持っていたら、それも落とす（割り付けは2相の量で、1相に持たせても判定に効かない）。
 *
 * 対象0件のまま「PASS」と出さないよう、2相の型式が0件なら失敗にする。宣言した値が data で1度も使われない
 * ときも落とす（宣言が古いまま残らないように。分類表の「使われない行 0」と同じ考え方）。
 */
const assignValues = Object.values(PHASE_OUTPUT_ASSIGNS);
const twoPhase = dataRecords.filter((r) => r.category === 'insulation' && r.specs?.inputPhases === 2);
const assignHolders = dataRecords.filter((r) => 'phaseOutputAssign' in (r.specs ?? {}));
check(`絶縁変換器の入力2相の型式 ${twoPhase.length} 件は全件が相と出力の割り付け（phaseOutputAssign）を`
  + `宣言した${assignValues.length}つの値（${assignValues.join('／')}）のどれかで持ち、2相でない型式は持たない`, (fail) => {
  if (!twoPhase.length) {
    fail('入力2相の絶縁変換器が1件も無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of twoPhase) {
    const v = r.specs.phaseOutputAssign;
    if (!assignValues.includes(v)) {
      fail(`${r.id} (${r.model}): specs.phaseOutputAssign=${JSON.stringify(v)} … 2相の型式は宣言した値のどれかを持つ。`
        + '無い・綴り違いを「分配でない」とみなすと、組み合わせの候補が黙って消える');
    }
  }
  for (const r of assignHolders.filter((x) => !twoPhase.includes(x))) {
    fail(`${r.id} (${r.model}): 入力2相でないのに specs.phaseOutputAssign を持つ … 割り付けは2相の型式の量`);
  }
  const used = new Set(twoPhase.map((r) => r.specs.phaseOutputAssign));
  for (const v of assignValues) if (!used.has(v)) fail(`宣言した値「${v}」が data で使われていない … 宣言を見直す`);
});

/**
 * 「各相を第1・第2出力に分配」（`PHASE_OUTPUT_ASSIGNS.split`）の型式は、第1出力と第2出力が同じ分類を持つ
 * （`docs/design-insulation-converter.md` 17-3。PR #89 のレビューの指摘）。
 *
 * `reworkAlternates`（`src/categories/insulation.mjs`）は、分配の基準機の2つの出力の分類が違うと例外で止める。
 * 17-3 の組み合わせは「基準機の出力と同じ分類」を1つとして数えていて、違う形は、どちらの出力をどの台が
 * 受け持つかを決めないと台数が決まらないため。止めるのは正しいが、止まるのは③を開いたときなので、
 * そういう型式を登録した時点でここで落とす。分類は画面と同じく分類表（`signalRowOf`）で引き、比べ方も
 * `reworkAlternates` と同じ（分類の並びまで同じ）。出力の片方が無い・表に無い綴りも、同じ分類とみなさずに落とす。
 *
 * 対象0件のまま PASS しないよう、分配の型式が0件なら失敗にする。
 */
const splitRecords = twoPhase.filter((r) => r.specs.phaseOutputAssign === PHASE_OUTPUT_ASSIGNS.split);
check(`「${PHASE_OUTPUT_ASSIGNS.split}」の型式 ${splitRecords.length} 件は、第1出力と第2出力が同じ分類を持つ`
  + '（違うと配線変更または台数増の組み合わせが決まらず、③が例外で開かない）', (fail) => {
  if (!splitRecords.length) {
    fail(`「${PHASE_OUTPUT_ASSIGNS.split}」の型式が1件も無い … 対象0件のまま PASS しないよう落とす`);
    return;
  }
  const classesOrNull = (spelling) => {
    if (typeof spelling !== 'string') return null;
    const hits = SIGNAL_CLASS_ROWS.filter((row) => row.field === 'output' && row.spelling === spelling);
    return hits.length === 1 ? hits[0].classes : null;
  };
  for (const r of splitRecords) {
    const c1 = classesOrNull(r.specs.output1Signal);
    const c2 = classesOrNull(r.specs.output2Signal);
    if (!c1 || !c2) {
      fail(`${r.id} (${r.model}): 第1出力 ${JSON.stringify(r.specs.output1Signal)}・第2出力 ${JSON.stringify(r.specs.output2Signal)} … `
        + '分配の型式は2つの出力を分類表にある綴りで持つ');
    } else if (!eq(c1, c2)) {
      fail(`${r.id} (${r.model}): 第1出力の分類 ${c1.join('・')} と第2出力の分類 ${c2.join('・')} が違う … `
        + '分配の基準機の組み合わせは、2つの出力が同じ分類の形しか設計されていない（17-3）');
    }
  }
});

// ---- 追加: 特注コードを値として持たない ----------------------------------

/**
 * 入力信号・出力信号に「上記以外」（＝お問い合わせください）の特注コードが
 * 値として入っていないことの検査。
 *
 * 渡辺電機工業 WVP の型式コードには入力 `99`「上記以外（電流入力 ±20mA
 * スパン10μA～40mA／電圧入力 ±300V スパン10mV～600V）」と出力 `S`「上記以外」があり、
 * **実際のレンジが型式から決まらない**（同じ `WVP-DZ-99A-3` で社内リストの記載が
 * 0～40mV と 0～250V の2通りあった）。この値をそのまま登録すると `signalMatch` が
 * `99` どうしをすべて「一致」と判定し、0～40mV の機器と 0～250V の機器が
 * 互換だと画面に出る。依頼者の判断で該当8件は登録していない。
 *
 * 検査にするのは、**将来リストから機械的に流し込んだときに気づけるようにする**ため。
 * 人が1件ずつ見て弾く約束は、件数が増えれば必ず漏れる。
 *
 * エムジー M2VS の「指定電圧レンジ」「指定電流レンジ」（入力 `0`・`Z`、出力 `0`）も同じ形で、レンジは注文時に
 * 指定するもので型式から決まらない。予備品リストの M2VS 9型式のうち、このコードを含む3型式は登録していない
 * （`docs/design-insulation-converter.md` 14章 D47・D60）。会社が違えば語も違うので、印を1語ではなく一覧で持つ。
 *
 * 対象0件のまま「PASS」と出さないよう、キーごとに保有0件を失敗にする。
 */
const CUSTOM_SIGNAL_MARKS = ['上記以外', '指定電圧レンジ', '指定電流レンジ'];
const CUSTOM_CHECKED_KEYS = ['inputSignal', 'outputSignal'];
const holdersOf = (key) => dataRecords.filter((r) => key in (r.specs ?? {}));

check(`入力信号・出力信号に${CUSTOM_SIGNAL_MARKS.map((m) => `「${m}」`).join('')}の特注コードが無い`
  + `（保有 ${CUSTOM_CHECKED_KEYS.map((k) => `${k} ${holdersOf(k).length}`).join(' / ')} 件）`, (fail) => {
  for (const key of CUSTOM_CHECKED_KEYS) {
    const holders = holdersOf(key);
    if (!holders.length) {
      fail(`specs.${key} を持つレコードが1件も無い … 対象0件のまま PASS しないよう落とす`);
      continue;
    }
    for (const r of holders) {
      const v = r.specs[key];
      if (typeof v === 'string' && CUSTOM_SIGNAL_MARKS.some((mark) => v.includes(mark))) {
        fail(`${r.id} (${r.model}): specs.${key}="${v}"`
          + ' … 実際のレンジが型式から決まらない特注コードは登録しない。'
          + '値として持つと特注どうしがすべて一致し、レンジの違う機器が互換だと表示される');
      }
    }
  }
});

// ---- 追加: 応答時間の「以下」の印 ----------------------------------------

/**
 * `responseBound` は `responseUs` が上限であることの印（`docs/design-insulation-converter.md` 14-5・D51）。
 * 値は `'max'` だけで、`responseUs` を数値で持つレコードだけが持つ。
 *
 * 値を閉じておくのは、表示（`formatResponse`）が `'max'` のときだけ「以下」を付け、それ以外の値を黙って
 * 「約」の表示に倒すため。綴り違い（`'Max'` など）は画面で「約500ms」に戻り、上限をおおよその値と読ませる。
 * `responseUs` の無いレコードが印だけを持つと、何の上限かが無い印になる。
 * 対象0件のまま PASS しないよう、印を持つレコードが0件なら失敗にする（M2VS-5A-R/N/Q/C03 が持つ）。
 */
const RESPONSE_BOUNDS = ['max'];
const boundHolders = dataRecords.filter((r) => 'responseBound' in (r.specs ?? {}));
check(`応答時間の「以下」の印（responseBound）は ${RESPONSE_BOUNDS.map((b) => `'${b}'`).join('・')} だけで、`
  + `応答時間（responseUs）を数値で持つレコードだけが持つ（保有 ${boundHolders.length} 件）`, (fail) => {
  if (!boundHolders.length) {
    fail('specs.responseBound を持つレコードが1件も無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of boundHolders) {
    if (!RESPONSE_BOUNDS.includes(r.specs.responseBound)) {
      fail(`${r.id} (${r.model}): specs.responseBound=${JSON.stringify(r.specs.responseBound)} … ${RESPONSE_BOUNDS.join('・')} 以外は表示が「約」に倒れる`);
    }
    if (typeof r.specs.responseUs !== 'number') {
      fail(`${r.id} (${r.model}): responseBound を持つのに responseUs を数値で持たない … 何の上限かが無い印になる`);
    }
  }
});

// ---- 追加: 絶縁変換器の信号の分類表 --------------------------------------

/**
 * 分類表（`src/categories/insulation-signal-classes.mjs`）の検査。`docs/design-common-alternates.md` 3-3 の4つ。
 *
 * 分類表は別メーカー品を下の段に出すかを決める。表に無い綴りを黙って読み飛ばすと、その型式は
 * 下の段から静かに消えるか、`signalRowOf` の例外で③が描けなくなる。どちらも画面を開くまで気づけないので、
 * ビルド前に落とす。対象0件のまま PASS しないよう、どの検査も走査が0件なら失敗にする。
 */
const isoRecords = dataRecords.filter((r) => r.category === 'insulation');
const isoSpellings = [];
for (const r of isoRecords) {
  for (const [key, field] of Object.entries(SIGNAL_FIELD_OF_KEY)) {
    const v = r.specs?.[key];
    if (typeof v === 'string' && !isoSpellings.some((s) => s.field === field && s.spelling === v)) isoSpellings.push({ field, spelling: v, record: r });
  }
}
const rowKey = (field, spelling) => `${field}\t${spelling}`;

check(`絶縁変換器の信号名 ${isoSpellings.length} 種すべてが分類表に行を持つ（表に無い綴り 0）`, (fail) => {
  if (!isoSpellings.length) fail('絶縁変換器の信号名が1つも無い … 対象0件のまま PASS しないよう落とす');
  const rows = new Set(SIGNAL_CLASS_ROWS.map((row) => rowKey(row.field, row.spelling)));
  for (const s of isoSpellings) {
    if (!rows.has(rowKey(s.field, s.spelling))) {
      fail(`${s.record.id} (${s.record.model}): ${s.field} の綴り「${s.spelling}」が分類表に無い`
        + ' … 分類の無い綴りを一致にも不一致にも倒さない。設計文書12章に出典つきの行を起こしてから表に足す');
    }
  }
});

/**
 * 表の各行は、設計文書12章（12-4・12-5）の同じ ID の行と、綴り・分類・mode まで一致すること。
 * 出典は設計文書の行が持つ（コードの `src` はその行を指す。3-2）。文書だけに残った行・表だけに足した行も落とす。
 */
const ISO_DESIGN_DOC = 'docs/design-insulation-converter.md';
const docClassRows = new Map(readFileSync(join(REPO_ROOT, ISO_DESIGN_DOC), 'utf8').split('\n')
  .filter((l) => /^\| (IN|OUT)-\d+ \|/.test(l))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
  .map(([id, spelling, classes, mode, , source]) => [id, {
    spelling: spelling.replace(/^`|`$/g, ''), classes, mode: mode.replace(/\*/g, ''), source,
  }]));

check(`分類表の ${SIGNAL_CLASS_ROWS.length} 行すべてに出典の記載があり、設計文書の表に同じ綴りの行がある（文書の行 ${docClassRows.size}）`, (fail) => {
  if (!SIGNAL_CLASS_ROWS.length || !docClassRows.size) fail('分類表か設計文書の表が空 … 対象0件のまま PASS しないよう落とす');
  for (const row of SIGNAL_CLASS_ROWS) {
    const doc = docClassRows.get(row.src);
    if (!doc) { fail(`${row.src}「${row.spelling}」: ${ISO_DESIGN_DOC} に同じ ID の行が無い`); continue; }
    if (!doc.source) fail(`${row.src}: 設計文書の行に出典が書かれていない`);
    if (doc.spelling !== row.spelling) fail(`${row.src}: 綴りが違う（表「${row.spelling}」/ 文書「${doc.spelling}」）`);
    if (doc.classes !== row.classes.join('・')) fail(`${row.src}: 分類が違う（表「${row.classes.join('・')}」/ 文書「${doc.classes}」）`);
    if (doc.mode !== row.mode) fail(`${row.src}: mode が違う（表 ${row.mode} / 文書 ${doc.mode}）`);
  }
  const inTable = new Set(SIGNAL_CLASS_ROWS.map((row) => row.src));
  for (const id of docClassRows.keys()) if (!inTable.has(id)) fail(`${id}: 設計文書にあるが分類表に無い`);
});

/**
 * データに無い綴りの行は、型式コード表からの先回り（引き継ぎ書 §2 ルール2 と同じ構造）になるので置かない（3-3 の3）。
 */
check('分類表の行はすべて data の綴りに使われている（使われない行 0）', (fail) => {
  if (!SIGNAL_CLASS_ROWS.length) fail('分類表が空 … 対象0件のまま PASS しないよう落とす');
  const used = new Set(isoSpellings.map((s) => rowKey(s.field, s.spelling)));
  for (const row of SIGNAL_CLASS_ROWS) {
    if (!used.has(rowKey(row.field, row.spelling))) fail(`${row.src}「${row.spelling}」: data の ${row.field} に使われていない`);
  }
});

/**
 * 分類名の綴り間違いは「どれとも重ならない新しい分類」として黙って通り、候補が消えるだけになる（3-3 の4）。
 * 一覧の名前がどの行にも使われないのも落とす。一覧が閉じていることを、使われ方からも確かめる。
 */
const classNameCount = SIGNAL_CLASS_NAMES.input.length + SIGNAL_CLASS_NAMES.output.length;
check(`分類表の分類名はすべて宣言した一覧（${classNameCount} 個）にあり、一覧の名前はすべて表で使われる`, (fail) => {
  if (!classNameCount) fail('分類名の一覧が空 … 対象0件のまま PASS しないよう落とす');
  for (const field of ['input', 'output']) {
    const names = SIGNAL_CLASS_NAMES[field];
    if (new Set(names).size !== names.length) fail(`${field} の一覧に重複がある`);
    const used = new Set();
    for (const row of SIGNAL_CLASS_ROWS.filter((r) => r.field === field)) {
      if (!['single', 'selectable'].includes(row.mode)) fail(`${row.src}: mode ${row.mode} は single か selectable`);
      if (row.mode === 'single' ? row.classes.length !== 1 : row.classes.length < 2) fail(`${row.src}: mode ${row.mode} と分類の数 ${row.classes.length} が合わない`);
      for (const c of row.classes) {
        used.add(c);
        if (!names.includes(c)) fail(`${row.src}: 分類名「${c}」が ${field} の一覧に無い`);
      }
    }
    for (const n of names) if (!used.has(n)) fail(`${field} の一覧の「${n}」がどの行にも使われていない`);
  }
});

/**
 * 分類表の「接点に流れる電流」の欄（`contactCurrent`。`docs/design-insulation-converter.md` 17-5-2・D96）。
 *
 * 確認項目「接点に流れる電流」はこの欄を読む。「接点入力（検出 5V）」の行が欄を持たないと、その行の型式の組で
 * 確認項目が「未登録」になり、資料にある電流の違いが画面から消える。逆に別の分類の行が持つと、接点でない入力に
 * 接点の電流が付く。だから「接点入力（検出 5V）」を持つ行と、欄を持つ行が同じであることを見る。
 * 形は `{ text, src }` か、注記つきの `{ text, note, src }` だけで、どれも空でない文字列（出典の無い値を置かない。3-2）。
 * `text` は電流の値だけで、括弧を含めない。注記を `text` の括弧に戻すと、やることの文
 * 「接点が候補の電流（…）でも確実に働くかを確認する」の括弧が入れ子になる（PR #89 のレビューの指摘。IN-15）。
 * 注記は `note` に置く（`insulation.mjs` の `contactCurrentOf`）。
 * 対象0件のまま PASS しないよう、欄を持つ行が0なら失敗にする。
 */
const contactRows = SIGNAL_CLASS_ROWS.filter((r) => r.classes.includes(CONTACT_5V_CLASS));
const currentRows = SIGNAL_CLASS_ROWS.filter((r) => 'contactCurrent' in r);
check(`分類表で「${CONTACT_5V_CLASS}」を持つ行（${contactRows.map((r) => r.src).join('・') || '無し'}）だけが「接点に流れる電流」の欄を持ち、`
  + '欄は資料の値（text。括弧を含めない）・注記（note。任意）・出典（src）の文字列', (fail) => {
  if (!contactRows.length || !currentRows.length) {
    fail('「接点入力（検出 5V）」の行か、接点に流れる電流の欄を持つ行が0 … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const r of contactRows) if (!currentRows.includes(r)) fail(`${r.src}: 「${CONTACT_5V_CLASS}」を持つのに contactCurrent が無い`);
  for (const r of currentRows) {
    if (!contactRows.includes(r)) fail(`${r.src}: 「${CONTACT_5V_CLASS}」を持たないのに contactCurrent がある`);
    const v = r.contactCurrent;
    const keys = v && typeof v === 'object' ? Object.keys(v).sort().join(',') : '';
    if (keys !== 'src,text' && keys !== 'note,src,text') {
      fail(`${r.src}: contactCurrent のキーは text・src か、text・note・src（${keys || JSON.stringify(v)}）`);
    } else if ([v.text, v.src, ...('note' in v ? [v.note] : [])].some((x) => typeof x !== 'string' || !x.trim())) {
      fail(`${r.src}: contactCurrent の text・note・src は空でない文字列 … 出典の無い値を置かない`);
    } else if (/[（）()]/.test(v.text)) {
      fail(`${r.src}: contactCurrent.text「${v.text}」に括弧がある … 注記は note に分ける（やることの文で括弧が入れ子になる）`);
    }
  }
});

/**
 * 同じ欄で、空白の有無だけが違う綴りを宣言した組に限る（`docs/design-insulation-converter.md` 13-3・D32・D38）。
 *
 * 信号名は資料の表記のまま持つので、空白だけが違う綴りは2社・2系列の資料の書き方の違いとして生じ得る。
 * 実際 RPPD の出力 `12V 電圧パルス`（空白あり）と WRPP の `12V電圧パルス`（空白なし）は、同じメーカーの
 * 同じ語が別の行として並んでいる（WRPP の綴りは直さないと決めた。D38）。
 * 宣言の外でこの形が増えるのは、多くは書き写しの揺れで、別の行になったまま `gate` の一致から黙って外れる。
 * 資料の表記どおりの違いなら、資料を確かめたうえでここに宣言を足す。
 * 宣言した組が data から消えても落とす（宣言が古いまま残らないように）。
 * 入力と出力は欄が違うので比べない（入力 `RS-422 ラインドライバ・パルス`／出力 `RS-422ラインドライバ・パルス`）。
 */
const SPACE_ONLY_PAIRS = [{ field: 'output', spellings: ['12V電圧パルス', '12V 電圧パルス'] }];
const spaceKey = (field, spellings) => `${field}\t${[...spellings].sort().join('\t')}`;
const spaceGroups = new Map();
for (const s of isoSpellings) {
  const k = `${s.field}\t${s.spelling.replace(/\s/g, '')}`;
  if (!spaceGroups.has(k)) spaceGroups.set(k, { field: s.field, spellings: [] });
  spaceGroups.get(k).spellings.push(s.spelling);
}
const spaceFound = [...spaceGroups.values()].filter((g) => g.spellings.length > 1);
check(`絶縁変換器の同じ欄の信号名で、空白の有無だけが違う綴りは宣言した${SPACE_ONLY_PAIRS.length}組だけ`
  + `（${SPACE_ONLY_PAIRS.map((p) => `${p.field === 'output' ? '出力' : '入力'}：${p.spellings.join('／')}`).join('、')}）`, (fail) => {
  if (!isoSpellings.length) fail('絶縁変換器の信号名が1つも無い … 対象0件のまま PASS しないよう落とす');
  const declared = new Set(SPACE_ONLY_PAIRS.map((p) => spaceKey(p.field, p.spellings)));
  const found = new Set(spaceFound.map((g) => spaceKey(g.field, g.spellings)));
  for (const g of spaceFound) {
    if (!declared.has(spaceKey(g.field, g.spellings))) {
      fail(`${g.field}: ${g.spellings.map((v) => `「${v}」`).join(' / ')} が空白の有無だけ違う`
        + ' … 書き写しの揺れなら綴りを資料の表記に直す。資料どおりなら資料を確かめて宣言に足す');
    }
  }
  for (const p of SPACE_ONLY_PAIRS) {
    if (!found.has(spaceKey(p.field, p.spellings))) fail(`宣言した組 ${p.spellings.join(' / ')} が data の ${p.field} に揃っていない … 宣言を見直す`);
  }
});

// ---- 追加: カテゴリの対応 ------------------------------------------------

/**
 * `data/*.json` と登録済みカテゴリが1対1で対応することの検査。
 *
 * この検査が見るのは `data/<id>.json` と `src/categories/<id>.mjs` の対応で、
 * どちらも人手で置く（カテゴリ追加にはこの2つのほかに `ADDED_SPEC_KEYS` への
 * `specs` キーの宣言も要る。README「カテゴリを追加する」）。
 * 片方だけ入った状態は静かに壊れる——データだけならチップに
 * 出ないまま `store` に載り、モジュールだけなら件数0のチップが並ぶ。どちらも
 * ビルドは通るので、マージされるまで気づけない。
 *
 * 突合は**ファイル名ではなく登録された id** で行う。`sensors.mjs` が4カテゴリ、
 * `contactor.mjs` と `drive.mjs` が2カテゴリずつ登録するので、
 * `src/categories/` のファイル名とカテゴリidは一致しない。
 * 登録は冒頭（`CATEGORY_DIR` のループ）で済んでいる。
 *
 * 走査が0件のときに NG にするのは、対象0件のまま「全項目PASS」と出る検査を作らない
 * ため（`verify-legacy` 検査1 と同じ穴）。
 */
check(`data/*.json と登録カテゴリが1対1で対応する（データ ${DATA_CATEGORIES.length} / 登録 ${allCategories().length}）`, (fail) => {
  if (!DATA_CATEGORIES.length) {
    fail('data/ 直下に *.json が1つも無い … 検査対象が空のまま PASS しないよう落とす');
    return;
  }
  const registered = new Set(allCategories().map((c) => c.id));
  for (const id of DATA_CATEGORIES) {
    if (!registered.has(id)) {
      fail(`data/${id}.json があるのにカテゴリ ${id} が登録されていない`
        + ` … src/categories/ のどれかで registerCategory({ id: '${id}', ... }) が要る`);
    }
  }
  for (const id of registered) {
    if (!DATA_CATEGORIES.includes(id)) {
      fail(`カテゴリ ${id} が登録されているのに data/${id}.json が無い`);
    }
  }
  // 移行元を持つカテゴリのファイルが消えていないこと（消えると移行元突合が黙って空振りする）
  for (const id of REAL_CATEGORIES) {
    if (!DATA_CATEGORIES.includes(id)) fail(`移行元を持つ data/${id}.json が走査で見つからない`);
  }
});

// ---- 追加: modelScope の値 -----------------------------------------------

/**
 * `modelScope` が宣言された値だけであることの検査。
 *
 * この値はコア側の4箇所が `=== 'series'` / `!== 'series'` の文字列一致で見ている。
 * 綴り違いや別の語を入れると、互換判定からの除外・「シリーズ単位」バッジ・
 * 「個別の発注可能型式ではない」警告・0件画面の説明が**同時に、エラーを出さずに**
 * 無効化される。`modelStatus` にはビルド時の検出（`build.mjs`）があるが、
 * `modelScope` には対応する検査が無かった。
 *
 * 宣言（`schema-map.mjs` の `MODEL_SCOPES`）とコア側の綴りが二重管理にならないよう、
 * **宣言した値をコアの `isSeriesScope` が実際に認識すること**も同じ検査で確かめる。
 * コア側だけを直したらここが落ちる（`tools/smoke.mjs` が色をテーマから読むのと同じ考え方）。
 * この一致検査は対象が常に1件以上あるので、`modelScope` を持つレコードが
 * 0件になっても空振りしない。
 */
const withScope = allRecords.filter((r) => 'modelScope' in r);

check(`modelScope は宣言された値だけ（宣言 ${MODEL_SCOPES.length} 値 / 保有 ${withScope.length} 件）`, (fail) => {
  for (const v of MODEL_SCOPES) {
    if (!isSeriesScope({ modelScope: v })) {
      fail(`宣言 "${v}" をコアの isSeriesScope が認識しない … src/core/compat.mjs と宣言がずれている`);
    }
  }
  for (const r of withScope) {
    if (!MODEL_SCOPES.includes(r.modelScope)) {
      fail(`${r.id} (${r.model}): modelScope=${JSON.stringify(r.modelScope)} は宣言に無い`
        + ` … 許可値は ${MODEL_SCOPES.map((v) => `"${v}"`).join(' / ')}。`
        + '綴りが違うとシリーズ単位の除外・バッジ・警告・0件説明が黙って効かなくなる');
    }
  }
});

// ---- 追加: 絶縁変換器の機種の記号だけの生産終了の行 ------------------------

/**
 * 代替の無い行の出典が引くべき、メーカーの資料の言葉（資料ごとに欄の名前と記号が違う）。
 * メーカーごとに分けるのは、別のメーカーの言葉で通ってしまう行を作らないため。ここに無いメーカーは落とす。
 * エムティティの MS3330 だけは欄が空欄で、同社の製品ページの「後継機種: なし」まで確かめて代替なしとした。
 */
const ISO_NO_ALT_PHRASES = {
  富士電機: ['代替機種の欄は「-」'],
  エムティティ: ['代替機種の欄は「－」', '後継機種の欄は「無し」', '代替機種の欄は空欄で、製品ページ（https://mtt.co.jp/?s=MS3330）に「後継機種: なし」'],
  // 東洋計器の生産中止のご案内（XR シリーズ）には代替の欄が無く、代替の無いことは一覧（仕様変更品・生産中止品）の行にだけ書かれている
  東洋計器: ['後継機種の欄は「なし」で、内容の欄は「使用部品の廃止、需要の低下により、生産中止致します。後継機種はございません。」'],
};

/**
 * 絶縁変換器のシリーズ単位の行（D120 追記13）が、代替の記号の案内だけを持つことの検査。
 *
 * - 信号・電源のキーを持たせない。機種の記号からは決まらない値で、入れると②で確かめた仕様に見える
 * - `successorId` を持たせない。後継品の欄は「その型式を発注すればよい」と読まれる
 * - 代替の無い行はキーごと省く（0番兵と同じ考え方）。省いた行は、一覧の欄が「-」だったことを出典に書く（言葉は上の表）。
 *   書かないと、付け忘れと見分けられない
 * - 逆に、型式ごとのレコードが `altSeries` を持つのも落とす（画面のどこにも出ず、黙って埋もれる）
 */
const isoSeries = dataRecords.filter((r) => r.category === 'insulation' && r.modelScope === 'series');
check(`絶縁変換器の機種の記号だけの行 ${isoSeries.length} 件は、生産終了で、代替の記号（無い行は、資料の欄が「-」「無し」などだった旨の出典）と時期だけを持ち、後継も信号も持たない`, (fail) => {
  if (!isoSeries.length) fail('シリーズ単位の行が1件も無い … 対象0件のまま PASS しないよう落とす');
  for (const r of isoSeries) {
    const at = `${r.id} (${r.model})`;
    if (r.discontinued !== true) fail(`${at}: discontinued=${JSON.stringify(r.discontinued)}`);
    if ('successorId' in r) fail(`${at}: successorId を持つ … 代替は記号の案内だけ（specs.altSeries）`);
    const extra = Object.keys(r.specs ?? {}).filter((k) => !['altSeries', 'discontinuedAt'].includes(k));
    if (extra.length) fail(`${at}: specs に ${extra.join('・')} を持つ … 機種の記号からは決まらない`);
    const alt = r.specs?.altSeries;
    if (alt === undefined) {
      const words = ISO_NO_ALT_PHRASES[r.maker] ?? [];
      if (!words.some((w) => r.evidence?.specs?.srcNote?.includes(w))) fail(`${at}: 代替の記号も、代替の欄が「-」「無し」などだった旨の出典も無い`);
    } else if (typeof alt !== 'string' || DISCONTINUED_SERIES.ABSENT.includes(alt.trim())) {
      fail(`${at}: altSeries=${JSON.stringify(alt)} … 代替が無い行はキーごと省く`);
    }
  }
  for (const r of dataRecords.filter((x) => x.category === 'insulation' && x.modelScope !== 'series')) {
    for (const k of ['altSeries', 'discontinuedAt']) if (k in (r.specs ?? {})) fail(`${r.id} (${r.model}): 型式ごとのレコードが specs.${k} を持つ … 画面に出ない`);
  }
});

// ---- 追加: 三菱の旧形（MS-K・MS-N）----------------------------------------

/**
 * 三菱の旧形の検査（`docs/design-mitsubishi-legacy-magnets.md` 10章の検査1・2・12）。
 *
 * 型式は電磁接触器・電磁開閉器・サーマルの三菱電機のレコードから model で引く。
 * 同じ model が2件以上あると、どちらの後継を見たのかが決まらないので、それも落とす。
 */
const MAGNET_CATEGORIES = ['contactor', 'starter', 'thermal'];
const mitsubishiMagnets = dataRecords.filter((r) => MAGNET_CATEGORIES.includes(r.category) && r.maker === '三菱電機');
const mitsubishiByModel = (model) => mitsubishiMagnets.filter((r) => r.model === model);
const legacyRecords = MITSUBISHI_LEGACY_MODELS.flatMap(mitsubishiByModel);

/**
 * 検査1。旧形の追加レコードの後継と、宣言した既存の後継が、宣言（`tools/schema-map.mjs` の
 * `MITSUBISHI_LEGACY_SUCCESSORS`）と一致することを見る。
 *
 * 見る向きは3つ。
 * - 宣言 → data … 宣言した型式が data にあり、その `successorId` が宣言の後継を指す
 *   （後継を書き換える・宣言した型式を消すと落ちる）。
 * - data → 宣言 … 旧形の追加レコードが持つ後継は、すべて宣言にある
 *   （資料で確かめていない後継、たとえば TH-N20KP → TH-T18KP を足すと落ちる）。
 * - 宣言の出典 … 出典はメモ 0章の代替表（S3・S4・S5）か、生産終了品（代替機種）の表（S11。D121）か、旧機種情報の表（S12。D120 追記3）のどれか。
 * 旧形の一覧の型式が data に1件ずつあることもここで見る（一覧が古いまま残ると、検査12と
 * smoke の外形図の検査が見る範囲から型式が黙って抜ける）。
 * 対象0件のまま PASS しないよう、宣言か一覧が空なら落とす。
 */
const legacySuccessorsFromData = legacyRecords.filter((r) => r.successorId);
const existingDeclared = MITSUBISHI_LEGACY_SUCCESSORS.filter((s) => mitsubishiByModel(s.from).some((r) => !isAdded(r)));
// 名前の N は、この検査が見た後継の本数（旧形の追加レコードの後継と、宣言した後継の和集合）
const legacySuccessorsChecked = new Set([
  ...legacySuccessorsFromData.map((r) => r.model),
  ...MITSUBISHI_LEGACY_SUCCESSORS.map((s) => s.from),
]);
check(`三菱の旧形の後継 ${legacySuccessorsChecked.size} 本は、宣言したメーカー資料の代替表`
  + `（${Object.keys(MITSUBISHI_LEGACY_SOURCES).join('・')}）と一致し、宣言はすべて data に使われている`
  + `（宣言 ${MITSUBISHI_LEGACY_SUCCESSORS.length} 本。うち既存 ${existingDeclared.length} 本）`, (fail) => {
  if (!MITSUBISHI_LEGACY_SUCCESSORS.length || !MITSUBISHI_LEGACY_MODELS.length) {
    fail('宣言か旧形の一覧が空 … 対象0件のまま PASS しないよう落とす');
    return;
  }
  for (const model of MITSUBISHI_LEGACY_MODELS) {
    const hits = mitsubishiByModel(model);
    if (hits.length !== 1) fail(`旧形の一覧の ${model} が data に ${hits.length} 件（1件であること）`);
    else if (!isAdded(hits[0])) fail(`旧形の一覧の ${model} が移行由来のレコード … 一覧は追加レコードだけを持つ`);
  }
  const declaredKey = new Set(MITSUBISHI_LEGACY_SUCCESSORS.map((s) => `${s.from}→${s.to}`));
  for (const s of MITSUBISHI_LEGACY_SUCCESSORS) {
    if (!(s.src in MITSUBISHI_LEGACY_SOURCES)) fail(`${s.from} → ${s.to}: 出典 ${s.src} は代替表（${Object.keys(MITSUBISHI_LEGACY_SOURCES).join('・')}）に無い`);
    const from = mitsubishiByModel(s.from);
    if (from.length !== 1) { fail(`宣言の ${s.from} が data に ${from.length} 件 … 宣言した型式は data に1件あること`); continue; }
    const succ = from[0].successorId ? byId.get(from[0].successorId) : null;
    if (succ?.model !== s.to) {
      fail(`${s.from} の後継が ${succ?.model ?? '無し'} … 宣言は ${s.to}（${s.src}）`);
    }
  }
  for (const r of legacySuccessorsFromData) {
    const to = byId.get(r.successorId)?.model;
    if (!declaredKey.has(`${r.model}→${to}`)) {
      fail(`${r.model} → ${to ?? r.successorId}: 旧形の後継が宣言に無い … メーカー資料の代替表で確かめた対応だけを successorId にする`);
    }
  }
});

/**
 * 検査2。KP は3素子（2E式。過負荷＋欠相）で、形名から保護方式が決まる（メモ 2章。S6・S2）。
 * KP の型式を 1E で登録すると、③の並び（`thermal.mjs` の `rank`）で 2E→1E の降格が見えなくなり、
 * 欠相保護を失う置き換えが上位に出る。既存の TH-T18KP なども対象なので、旧形を足す前から N>0。
 */
const mitsubishiKpThermals = mitsubishiMagnets.filter((r) => r.category === 'thermal' && /KP$/.test(r.model));
check(`形名が KP で終わる三菱のサーマル ${mitsubishiKpThermals.length} 件は、すべて保護方式 2E を持つ`, (fail) => {
  if (!mitsubishiKpThermals.length) fail('形名が KP で終わる三菱のサーマルが1件も無い … 対象0件のまま PASS しないよう落とす');
  for (const r of mitsubishiKpThermals) {
    if (r.specs?.protect !== '2E') fail(`${r.id} (${r.model}): specs.protect=${JSON.stringify(r.specs?.protect)} … KP は 2E 式`);
  }
});

/**
 * 検査12。旧形の `note` は②に中立の枠で出る現場向けの文で、置き換え先が資料から決まらないことを
 * 書いている。そこに断定語が入ると、資料に無い置き換えを画面が請け合うことになる。
 * 語の一覧は `tools/smoke.mjs` のカードの検査（`guideAssertive`）と同じ6語。
 * 旧形はどれも `note` を持つ（設計 3-3）ので、`note` が無いことも落とす（無いと検査が空振りする）。
 */
const LEGACY_ASSERTIVE = ['交換可', '互換品です', '使用可', '使用できません', '互換あり', '概ね互換'];
check(`三菱の旧形の追加レコード ${legacyRecords.length} 件の note に、断定語（${LEGACY_ASSERTIVE.join('・')}）が無い`, (fail) => {
  if (!legacyRecords.length) fail('旧形の追加レコードが1件も無い … 対象0件のまま PASS しないよう落とす');
  for (const r of legacyRecords) {
    if (typeof r.note !== 'string' || !r.note.trim()) { fail(`${r.id} (${r.model}): note が無い … 旧形は note を持つ（設計 3-3）`); continue; }
    const hit = LEGACY_ASSERTIVE.filter((w) => r.note.includes(w));
    if (hit.length) fail(`${r.id} (${r.model}): note に「${hit.join('」「')}」がある`);
  }
});

// ---- 追加: 富士 FW 電磁開閉器 --------------------------------------------

/**
 * 富士電機機器制御 Rep No.C25031 の新旧比較表（添付資料1〜7。D120 順番表17・追記16。2026-12-19 に読んだ）。
 * 表の形式と定格使用電流（200-240V, AC-3）を書き写す。data から作らないのは、後継や電流を書き換えたときに
 * 表との食い違いとして落とすため（`MITSUBISHI_LEGACY_SUCCESSORS` と同じ考え）。
 *
 * `toA` は旧形と代替で電流が違う行だけに書く。`enclosure` はお知らせ p.1 の形式の欄の分け方（ケースカバー付・押しボタン付）。
 * 付け忘れると、ケースの無い開閉器が電流だけで候補に並ぶので、持たない型式に無いことまで見る。
 *
 * 電磁開閉器の富士電機が、この表か下の `FUJI_SC_ALTERNATIVES` の型式だけであることも見る。FW-1C・1SC・2SC・1P は比較表が無く代替の形式が分からない。
 * FW-3C・4C は資料に「代替機種はございません」とある。どちらも資料に定格が無く、登録しても比べる値が無い。
 */
const FUJI_FW_SUCCESSORS = [
  { from: 'FW-1', to: 'SW18XA', a: 18 }, { from: 'FW-1S', to: 'SW26XA', a: 26 }, { from: 'FW-2S', to: 'SW38XA', a: 35 },
  { from: 'FW-3', to: 'SW50XA', a: 50 }, { from: 'FW-4', to: 'SW65XA', a: 65 },
  { from: 'FW-0C', to: 'SW12XAC', a: 12, toA: 13, enclosure: 'ケースカバー付' }, { from: 'FW-0SC', to: 'SW12XAC', a: 12, toA: 13, enclosure: 'ケースカバー付' },
  { from: 'FW-0P', to: 'SW12XAP', a: 12, toA: 13, enclosure: '押しボタン付' }, { from: 'FW-0SP', to: 'SW12XAP', a: 12, toA: 13, enclosure: '押しボタン付' },
];
// ---- 追加: 富士 新SC・NEO SC・New SC の生産終了品 -------------------------

/**
 * 富士電機機器制御 Rep No.C25030a（2026年4月10日）添付資料1・2・4 の代替機種の表と、富士電機「New SCシリーズ
 * （5.5～200kW）生産中止のお知らせ」（2002年10月）p.1 の表の写し（2026-12-20 に読んだ）。
 * `旧形@定格電流A/適用モータ容量kW→代替`。data から作らないのは、`FUJI_FW_SUCCESSORS` と同じ理由（書き換えを食い違いとして落とす）。
 *
 * `@` の無い型式（直流操作形・可逆形・機械ラッチ形など）は、標準の型式と見分ける条件がこのアプリに無いので、
 * 定格を仕様欄に持っていないことまで見る。持たせると、交流の非可逆形の候補に直流操作形や可逆形が電流だけで並ぶ。
 * `→なし` は、資料の代替の欄が「-」か、代替が組み合わせる接触器・範囲で分かれて1つに決まらない型式。
 *
 * 写していない行：SC-N3・SW-N3 の行（継続供給で生産終了ではない）と、二種耐熱形 (H2) の4行
 * （資料は SC-N1/VS(H2) の代替を SC38DAE とするが、REP No.A24011 の一覧表は SC38DVE で、資料どうしが食い違う）。
 * サーマルの `!` は、3素子品で値を持たないもの（2素子・2E と区別する値が無い）。
 *
 * 定格・整定範囲を持つ旧形は、ほかの型式の候補にも出る。発売中の型式より前に並ばないことは `tools/test-compat.mjs` の
 * 18 が全部の基準機で見る（D120 追記28）。
 */
const FUJI_SC_ALTERNATIVES = {
  'C25030a p.2 ■電磁接触器': `
    SC-03@11/2.2→SC09XA SC-03/G→SC09XG SC-0@13/2.7→SC12XA SC-0/G→SC12XG SC-05@13/2.7→SC12XA SC-05/G→SC12XG
    SC-4-0@18/3.7→SC18XA SC-4-0/G→SC18XG SC-4-1@19/4→SC20XA SC-4-1/G→SC20XG SC-5-1@19/4→SC20DA SC-5-1/G→SC20DG
    SC-N1@26/5.5→SC26DA SC-N1/G→SC26DG SC-N1/SE→SC40XS SC-N2@35/7.5→SC38DA SC-N2/G→SC38DG SC-N2/SE→SC40XS SC-N2S@50/11→SC50XA
    SC-N2S/G→SC50XG SC-N2S/SE→SC50XS`,
  'C25030a p.3 ■可逆形電磁接触器': `
    SC-03RM→SC09XAR SC-03RM/G→SC09XGR SC-0RM→SC12XAR SC-0RM/G→SC12XGR SC-05RM→SC12XAR SC-05RM/G→SC12XGR SC-4-0RM→SC18XAR
    SC-4-0RM/G→SC18XGR SC-4-1RM→SC20XAR SC-4-1RM/G→SC20XGR SC-5-1RM→SC20DAR SC-5-1RM/G→SC20DGR SC-N1RM→SC26DAR
    SC-N1RM/G→SC26DGR SC-N2RM→SC38DAR SC-N2RM/G→SC38DGR SC-N2SRM→SC50XAR SC-N2SRM/G→SC50XGR`,
  'C25030a p.4 ■機械ラッチ形電磁接触器': `
    SC-03/V→SC09XV SC-03/VG→SC09XV SC-0/V→SC12XV SC-0/VG→SC12XV SC-05/V→SC12XV SC-05/VG→SC12XV SC-4-0/V→SC18XV
    SC-4-0/VG→SC18XV SC-4-1/V→SC20DV SC-4-1/VG→SC20DV SC-5-1/V→SC20DV SC-5-1/VG→SC20DV SC-N1/VS→SC26DV SC-N2/VS→SC38DV
    SC-N2S/VS→SC50XV`,
  'C25030a p.4 ■低電圧補償形': `
    SC-03/U→SC09XU SC-0/U→SC12XU SC-05/U→SC12XU SC-4-0/U→SC18XU SC-4-1/U→SC20XU SC-5-1/U→SC20DU SC-N1/U→SC26DU SC-N2/U→SC38DU
    SC-N2S/U→SC50XU`,
  'C25030a p.4 ■高容量補助接点付': `
    SC-03H→SC09XAH SC-0H→SC12XAH SC-05H→SC12XAH SC-4-0H→SC18XAH SC-4-1H→SC20XAH SC-5-1H→SC20DAH SC-N1H→SC26DAH SC-N2H→SC38DAH
    SC-N2SH→SC50XAH`,
  'C25030a p.5 ■ケースカバー付': `
    SC-03C→SC12XAC SC-0C→SC12XAC SC-05C→SC12XAC SC-4-0C→SC20DAC SC-4-1C→SC20DAC SC-5-1C→SC20DAC SC-N1C→SC38DAC SC-N2C→SC38DAC
    SC-N2SC→なし`,
  'C25030a p.6 ■電磁開閉器': `
    SW-03@11/2.2→SW09XA SW-03/G→SW09XG SW-0@13/2.7→SW12XA SW-0/G→SW12XG SW-05@13/2.7→SW12XA SW-05/G→SW12XG
    SW-4-0@18/3.7→SW18XA SW-4-0/G→SW18XG SW-4-1@18/4→SW20XA SW-4-1/G→SW20XG SW-5-1@19/4→SW20DA SW-5-1/G→SW20DG
    SW-N1@26/5.5→SW26DA SW-N1/G→SW26DG SW-N2@35/7.5→SW38DA SW-N2/G→SW38DG SW-N2S@50/11→SW50XA SW-N2S/G→SW50XG`,
  'C25030a p.7 ■可逆形電磁開閉器': `
    SW-03RM→SW09XAR SW-03RM/G→SW09XGR SW-0RM→SW12XAR SW-0RM/G→SW12XGR SW-05RM→SW12XAR SW-05RM/G→SW12XGR SW-4-0RM→SW18XAR
    SW-4-0RM/G→SW18XGR SW-4-1RM→SW20XAR SW-4-1RM/G→SW20XGR SW-5-1RM→SW20DAR SW-5-1RM/G→SW20DGR SW-N1RM→SW26DAR
    SW-N1RM/G→SW26DGR SW-N2RM→SW38DAR SW-N2RM/G→SW38DGR SW-N2SRM→SW50XAR SW-N2SRM/G→SW50XGR`,
  'C25030a p.7 ■電磁開閉器（ケースカバー付）': `
    SW-03C@11/2.2→SW12XAC SW-0C@13/2.7→SW12XAC SW-05C@13/2.7→SW12XAC SW-4-0C@18/3.7→SW20DAC SW-4-1C@18/4→SW20DAC
    SW-5-1C@19/4→SW20DAC SW-N1C@26/5.5→SW38DAC SW-N2C@35/7.5→SW38DAC SW-N2SC@50/11→なし`,
  // Rep No. C24014（2024年7月10日）p.1 の形式の欄は「電磁開閉器（ケースカバー付）： SW-N6C ～ N16C」の範囲書きで、代替は「当社製品での代替製品はございません。」。
  // 範囲から形式を作らず、電磁開閉器総合カタログ（62C2-J-0020e_03）3-11 の「標準形電磁開閉器（ケ−スカバ−付）」の表に1件ずつ載る6形式だけを写す
  // （表は SW-N12C まで。N14・N16 のケースカバー付は載らないので登録しない）。値はカタログの AC-3, 200-240V の欄（2027-01-02 に読んだ。順番表74）。
  // 同じお知らせの電磁接触器（SC-N6C ～ N16C）・可逆形（SC-N1RMC ～ N10RMC・SW-N1RMC ～ N10RMC）は写していない：電磁接触器のケースカバー付は
  // カタログに形式が1件ずつ載らず（注の「製作いたします」だけ）、可逆形は登録済みの SW-N1RM などと同じく定格を持たせない形で、代替も無いと比べる値が何も残らない。
  'C24014 p.1・カタログ 3-11 ■電磁開閉器（ケースカバー付）': `
    SW-N6C@125/30→なし SW-N7C@152/37→なし SW-N8C@180/45→なし SW-N10C@220/55→なし SW-N11C@300/75→なし SW-N12C@400/110→なし`,
  'C25030a p.8 ■電磁開閉器（押しボタン付）': `
    SW-03P@11/2.2→SW12XAP SW-0P@13/2.7→SW12XAP SW-05P@13/2.7→SW12XAP SW-4-0P@18/3.7→SW18XAP SW-4-1P@18/4→SW18XAP
    SW-5-1P@19/4→SW18XAP`,
  'C25030a p.8 ■TKサーマル付き電磁開閉器': `
    SW-N03→SW09XA SW-N03/G→SW09XG SW-N0→SW12XA SW-N0/G→SW12XG SW-N05→SW12XA SW-N05/G→SW12XG SW-N4-0→SW18XA SW-N4-0/G→SW18XG
    SW-N4-1→SW20XA SW-N4-1/G→SW20XG SW-N5-1→SW20DA SW-N5-1/G→SW20DG`,
  '2002年10月 p.1': `
    SC-1N@26/5.5→SC-N1 SC-2N@35/7.5→SC-N2 SC-2SN@50/11→SC-N2S SC-3N@65/15→SC-N3 SC-4N@80/19→SC-N4 SC-5N@93/22→SC-N5
    SC-6N@125/30→SC-N6 SC-7N@152/37→SC-N7 SC-8N@180/45→SC-N8 SC-10N@220/55→SC-N10 SC-11N@300/75→SC-N11 SC-12N@400/110→SC-N12
    SC-14N@600/150→SC-N14 SC-16N@800/200→SC-N16 SW-1N@26/5.5→SW-N1 SW-2N@35/7.5→SW-N2 SW-2SN@50/11→SW-N2S SW-3N@65/15→SW-N3
    SW-4N@80/19→SW-N4 SW-5N@93/22→SW-N5 SW-6N@125/30→SW-N6 SW-7N@152/37→SW-N7 SW-8N@180/45→SW-N8 SW-10N@220/55→SW-N10
    SW-11N@300/75→SW-N11 SW-12N@400/110→SW-N12 SW-14N@600/150→SW-N14`,
  'C25030a p.10 サーマルリレー': `
    TR-0N@0.1-13→TR18X2 TR-0NH@0.1-13→TR18X2H TR-0N/3!→TR18X3 TR-0NH/3!→TR18X3H TK-0N@0.1-13→TR18XK TK-0NH@0.1-13→TR18XKH
    TR-5-1N@0.1-22→なし TR-5-1NH@0.1-22→なし TR-5-1N/3!→なし TR-5-1NH/3!→なし TK-5-1N@0.1-22→なし TK-5-1NH@0.1-22→なし TR-N2@4-42→TR38X2
    TR-N2H@4-42→TR38X2H TR-N2/3!→TR38X3 TR-N2H/3!→TR38X3H TK-N2@4-42→TR38XK TK-N2H@4-42→TR38XKH`,
  '2002年10月 p.1 サーマルリレー': `
    TR-2N@4-36→TR-N2 TR-3N@7-67→TR-N3 TR-4N@18-80→TR-N5 TR-6N@45-160→なし TR-8N@65-185→TR-N8 TR-10N@85-240→TR-N10
    TR-11N@110-300→TR-N12 TR-12N@160-450→TR-N12 TR-14N@240-600→TR-N14 TR-1SN@0.1-26→TR-N2H TR-10NH@85-240→TR-N10H
    TR-12NH@160-450→TR-N12H TR-14NH@240-600→TR-N14H`,
};
/**
 * 表の値と違う値を持っている登録済みの型式と、その値（定格電流・適用モータ容量）。
 * 値を見ずに飛ばすと、黙って別の値に変わっても気づけないので、今の値と一致することまで見る。
 * SC-2SN・SC-6N は銘板の値（D105。2SN は IEC の 52A、6N は電流の表記なし）。
 */
const FUJI_SC_OTHER_VALUES = { 'SC-2SN': [52, 11], 'SC-6N': [undefined, 30] };
const fujiScRows = Object.values(FUJI_SC_ALTERNATIVES).flatMap((s) => s.trim().split(/\s+/)).map((s) => {
  const m = s.match(/^([^@!→]+)(?:@([\d.]+)[/-]([\d.]+)|(!))?→(.+)$/);
  if (!m) throw new Error(`FUJI_SC_ALTERNATIVES: 読めない書き方「${s}」`);
  return { from: m[1], values: m[2] ? [Number(m[2]), Number(m[3])] : null, to: m[5] === 'なし' ? null : m[5] };
});
const fujiMagnets = dataRecords.filter((r) => ['contactor', 'starter', 'thermal'].includes(r.category) && r.maker === '富士電機');
check(`富士 新SC・NEO SC・New SC の生産終了品 ${fujiScRows.length} 件の後継と定格・整定範囲は、Rep No.C25030a・C24014（とその形式を1件ずつ載せる総合カタログ）と 2002年10月の生産中止のお知らせの表と一致し、直流操作形・可逆形などは定格を仕様欄に持たない（表に無い富士の生産終了品 0 件。どの型式の後継でもないシリーズ単位の代替 0 件）`, (fail) => {
  const byModel = new Map(fujiMagnets.map((r) => [r.model, r]));
  const declared = new Set([...fujiScRows, ...FUJI_FW_SUCCESSORS].map((s) => s.from));
  if (new Set(fujiScRows.map((s) => s.from)).size !== fujiScRows.length) fail('表の写しに同じ旧形が2回ある');
  for (const r of fujiMagnets) if (r.discontinued && !declared.has(r.model)) fail(`${r.id} (${r.model}): 表の写しに無い富士の生産終了品`);
  for (const { from, values, to } of fujiScRows) {
    const old = byModel.get(from);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: 生産終了の印が無い`);
    const succ = to ? byModel.get(to) : null;
    if (to && !succ) { fail(`${from}: 代替 ${to} の登録が無い`); continue; }
    if (old.successorId !== succ?.id) fail(`${from}: 後継が ${to ?? 'なし'} であること（今は ${old.successorId}）`);
    // 代替が決まらない・無い型式は、その理由を note で言う。黙って空にすると、確かめていないだけに見える
    if (!to && !/代替機種が無い|1つに決まらない/.test(old.note ?? '')) fail(`${from}: 後継を持たない理由が note に無い`);
    const { ratedCurrentA: amp, ratedPowerKW: kw, setRangeA: range, enclosure } = old.specs ?? {};
    const want = /C$/.test(from) && old.category === 'starter' ? 'ケースカバー付' : /P$/.test(from) ? '押しボタン付' : undefined;
    if (enclosure !== want) fail(`${from}: ケース・押しボタンの有無 ${enclosure} … 資料は ${want ?? '（どちらの欄でもない）'}`);
    const got = old.category === 'thermal' ? [range?.min, range?.max] : [amp, kw];
    const other = FUJI_SC_OTHER_VALUES[from];
    // 表と同じ値に直したときは、名指しも消す。残すと「表と違う」という説明が嘘になる
    if (other && values && other.every((v, i) => v === values[i])) fail(`${from}: 表と同じ値なので FUJI_SC_OTHER_VALUES から外す`);
    const expected = other ?? values ?? [undefined, undefined];
    if (expected.some((v, i) => got[i] !== v)) fail(`${from}: 仕様欄の値 ${got.join('・')} … ${other ? '名指しした値' : '表の写し'}は ${values || other ? expected.join('・') : '（持たせない）'}`);
  }
  // 逆向き：代替が、どこからも後継にされずに残っていないか。シリーズ単位の代替は候補に出ないので、後継の案内が
  // 切れると、登録してあるのに画面からどこからも開けない型式になる
  const referenced = new Set(dataRecords.map((r) => r.successorId));
  for (const { to } of fujiScRows) {
    const r = to && byModel.get(to);
    if (r && r.modelScope === 'series' && !referenced.has(r.id)) fail(`${r.id} (${to}): シリーズ単位の代替なのに、後継にしている型式が無い`);
  }
});

/**
 * 代替の側（SC-NEXT）も、標準の型式でないものは定格を仕様欄に持たない。旧形だけを見ていると、代替に電流や範囲を
 * 足したときに、シリーズ単位から型式単位へ直した瞬間に、直流操作形・可逆形・3素子品などが標準の型式の候補に並ぶ。
 * 標準の型式は、接触器・開閉器が交流操作形（フレームの後が `A` だけ）、サーマルが2素子（2）と 2E（K）。
 *
 * 定格電流を持ってよいのは、`enclosure` が同じどうしだけを比べるケースカバー付・押しボタン付の電磁開閉器だけ（D120 追記16）。
 * 値は Rep No.C25031 の新旧比較表（SW12XAC・SW12XAP）と REP No.A24011 の一覧表の範囲の上の端（ほかの3つ）。
 */
const FUJI_NEXT_ENCLOSED_AMPS = { SW12XAC: 13, SW20DAC: 20, SW38DAC: 35, SW12XAP: 13, SW18XAP: 18 };
const fujiNextVariants = fujiMagnets.filter((r) => /^S[CW]\d\d[XD](?!A$)[A-Z]+$/.test(r.model) || /^TR\d\dX(?![2K]H?$)/.test(r.model));
check(`富士 SC-NEXT の標準形でない代替 ${fujiNextVariants.length} 件（直流操作形・可逆形・機械ラッチ形・3素子など）は、定格・整定範囲・保護方式を仕様欄に持たない（持つのは名指しした電磁開閉器 ${Object.keys(FUJI_NEXT_ENCLOSED_AMPS).length} 件の電流だけ）`, (fail) => {
  for (const m of Object.keys(FUJI_NEXT_ENCLOSED_AMPS)) if (!fujiNextVariants.some((r) => r.model === m)) fail(`${m}: 名指しした型式の登録が無い`);
  // 綴りの判定が空振りすると何も見ずに PASS するので、表の写しに出る標準形でない代替が全部入っていることを見る
  const seen = new Set(fujiNextVariants.map((r) => r.model));
  for (const { from, to } of fujiScRows) if (to && /\/|RM|H$|C$|P$/.test(from) && /^S[CW]\d\d/.test(to) && !seen.has(to)) fail(`${to}: ${from} の代替なのに、標準形でない代替に数えていない`);
  for (const r of fujiNextVariants) {
    const { ratedCurrentA: amp, ratedPowerKW: kw, setRangeA: range, protect } = r.specs ?? {};
    const want = FUJI_NEXT_ENCLOSED_AMPS[r.model];
    if (amp !== want) fail(`${r.model}: 定格使用電流 ${amp} … ${want ?? '持たせない'}`);
    if (want !== undefined && !r.specs.enclosure) fail(`${r.model}: 電流を持つのにケース・押しボタンの項目が無い`);
    if (kw !== undefined || range !== undefined || protect !== undefined) fail(`${r.model}: 適用モータ容量・整定範囲・保護方式は持たせない`);
  }
});

const fujiStarters = dataRecords.filter((r) => r.category === 'starter' && r.maker === '富士電機');
check(`富士 FW 電磁開閉器 ${FUJI_FW_SUCCESSORS.length} 件の後継・電流・ケースや押しボタンの有無は Rep No.C25031 の新旧比較表と一致し、後継はシリーズ単位で、旧形・後継とも note に「取付寸法は互換性なし」がある（表に無い富士の電磁開閉器 0 件）`, (fail) => {
  // FW（FCシリーズ）だけを見る。SW-（新SC・NEO SC・New SC）と、その代替の SC-NEXT は、上の FUJI_SC_ALTERNATIVES の検査が見る
  // （2026-12-20 に SW- の旧形を登録するまで、富士の電磁開閉器は FW とその代替だけだった）
  const declared = new Set([...FUJI_FW_SUCCESSORS, ...fujiScRows].flatMap((s) => [s.from, s.to]));
  for (const r of fujiStarters) if (!declared.has(r.model)) fail(`${r.id} (${r.model}): 表の写しに無い富士の電磁開閉器`);
  for (const { from, to, a, toA = a, enclosure } of FUJI_FW_SUCCESSORS) {
    const old = fujiStarters.filter((r) => r.model === from);
    const succ = fujiStarters.filter((r) => r.model === to);
    if (old.length !== 1 || succ.length !== 1) { fail(`${from} が ${old.length} 件・${to} が ${succ.length} 件（どちらも1件であること）`); continue; }
    if (old[0].discontinued !== true || old[0].successorId !== succ[0].id) fail(`${from}: 生産終了で後継が ${to} であること（今は ${old[0].successorId}）`);
    // 発注する形式はコイル電圧・補助接点・サーマルで決まるので、型式単位にすると SW18XA だけで発注できるように見える
    if (succ[0].modelScope !== 'series' || 'discontinued' in succ[0]) fail(`${to}: シリーズ単位の現行品であること`);
    for (const [r, amp] of [[old[0], a], [succ[0], toA]]) {
      if (r.specs?.ratedCurrentA !== amp) fail(`${r.model}: 定格使用電流 ${r.specs?.ratedCurrentA} … 表は ${amp}A`);
      if (r.specs?.enclosure !== enclosure) fail(`${r.model}: ケース・押しボタンの有無 ${r.specs?.enclosure} … 資料は ${enclosure ?? '（どちらの欄でもない）'}`);
      // 表はどの組も「互換性なし」。書かないと、同じ穴にそのまま付くと読まれる
      if (!/取付寸法は互換性なし/.test(r.note ?? '')) fail(`${r.model}: note に「取付寸法は互換性なし」が無い`);
    }
  }
});

/** 値の綴りが割れると、同じケース付どうしが候補から黙って消える（比べ方は文字列の一致）。0件で通らないよう件数も見る。 */
const enclosed = dataRecords.filter((r) => r.specs && 'enclosure' in r.specs);
check(`ケース・押しボタンの有無（specs.enclosure）を持つ ${enclosed.length} 件は電磁開閉器で、値は ${ENCLOSURES.join('・')} のどちらか（D120 追記16）`, (fail) => {
  if (!enclosed.length) fail('持つ型式が0件');
  for (const r of enclosed) if (r.category !== 'starter' || !ENCLOSURES.includes(r.specs.enclosure)) fail(`${r.id}: ${r.category} / ${r.specs.enclosure}`);
});

/**
 * トリップクラス（設計 D122 11-2・11-5 の1）。比べ方は綴りの一致なので、`"クラス20"` や数値の `20` が混ざると、
 * 同じクラスどうしが「違う」になって候補から黙って消える。閉じた一覧の外は NG にする。
 * 出典の URL まで見るのは、クラスを「標準形ならクラス10」のような一般論で埋めると、資料に無い値で候補が消えるため。
 * 0件で通らないよう、持つ型式が無ければ NG。
 */
const tripClassed = dataRecords.filter((r) => r.specs && 'tripClass' in r.specs);
check(`トリップクラス（specs.tripClass）を持つ ${tripClassed.length} 件はサーマルで、値は ${TRIP_CLASSES.join('・')} の文字列のどれかで、evidence.specs に出典の URL がある（D122）`, (fail) => {
  if (!tripClassed.length) fail('持つ型式が0件');
  for (const r of tripClassed) {
    if (r.category !== 'thermal') fail(`${r.id}: ${r.category} が tripClass を持つ`);
    if (!TRIP_CLASSES.includes(r.specs.tripClass)) fail(`${r.id}: tripClass ${JSON.stringify(r.specs.tripClass)} は一覧に無い`);
    if (!/^https:\/\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl が無い`);
  }
});

/**
 * ファイバアンプの比べる値（設計 D123 12-3・12-9 の1）。比べ方は綴りの一致と電源電圧の範囲の包含なので、
 * `"赤色LED"` や `"コード"`、`DC12〜24V` が混ざると、同じ値どうしが「違う」「読めない」になって候補から黙って消える。
 * 閉じた一覧の外・読めない電源電圧は NG にする。出典の URL まで見るのは、同じ系列のほかの型式から値を流用すると、
 * 資料に無い値で候補が増えるため。検出距離を持たないことも見る（追記39「検出距離はファイバユニットで決まるので比べない」）。
 * ファイバアンプでない型式がこれらのキーを持つと、比べる経路は通らないのに確認画面に値だけが出るので、それも落とす。
 * 0件で通らないよう、ファイバアンプが無ければ NG。
 */
const FIBER_KEYS = ['lightColor', 'lightWavelengthNM', 'controlOutputCount', 'connectionType', 'amplifierType'];
const fiberAmps = dataRecords.filter((r) => r.specs?.compatGroup === FIBER_GROUP);
check(`ファイバアンプ（specs.compatGroup「${FIBER_GROUP}」）の ${fiberAmps.length} 件はフォトスイッチで、互換キー・検出距離を持たず、光源の色は ${FIBER_LIGHT_COLORS.join('・')}、接続は ${FIBER_CONNECTIONS.join('・')}、種類は ${FIBER_AMP_TYPES.join('・')} のどれか、出力の数は 1 か 2、波長は正の整数(nm)、電源電圧は DC〈下限〉-〈上限〉V の形（下限 ≦ 上限）で、比べる値を持つ型式は evidence.specs に出典の URL がある。ファイバアンプ以外はこれらのキーを持たない（D123）`, (fail) => {
  if (!fiberAmps.length) fail('ファイバアンプが0件');
  for (const r of fiberAmps) {
    const s = r.specs;
    if (r.category !== 'photo') fail(`${r.id}: ${r.category} がファイバアンプ`);
    if ('sensingDistanceMM' in s) fail(`${r.id}: 検出距離を持つ`);
    // 互換キーは値を見ずに組を作る経路なので、ファイバアンプが持つと D123 の比べ方を経ない組の印になる
    if (r.compatKey != null) fail(`${r.id}: 互換キー（compatKey）を持つ`);
    if ('lightColor' in s && !FIBER_LIGHT_COLORS.includes(s.lightColor)) fail(`${r.id}: lightColor ${JSON.stringify(s.lightColor)} は一覧に無い`);
    if ('connectionType' in s && !FIBER_CONNECTIONS.includes(s.connectionType)) fail(`${r.id}: connectionType ${JSON.stringify(s.connectionType)} は一覧に無い`);
    if ('amplifierType' in s && !FIBER_AMP_TYPES.includes(s.amplifierType)) fail(`${r.id}: amplifierType ${JSON.stringify(s.amplifierType)} は一覧に無い`);
    if ('controlOutputCount' in s && ![1, 2].includes(s.controlOutputCount)) fail(`${r.id}: controlOutputCount ${JSON.stringify(s.controlOutputCount)} は 1 か 2 でない`);
    if ('lightWavelengthNM' in s && !(Number.isInteger(s.lightWavelengthNM) && s.lightWavelengthNM > 0)) fail(`${r.id}: lightWavelengthNM ${JSON.stringify(s.lightWavelengthNM)}`);
    if ('lightWavelengthNM' in s && !('lightColor' in s)) fail(`${r.id}: 波長だけがあって光源の色が無い`);
    if ('voltage' in s && !fiberVoltageRange(s.voltage)) fail(`${r.id}: 電源電圧「${s.voltage}」を DC〈下限〉-〈上限〉V と読めない`);
    if (FIBER_KEYS.some((k) => k in s) && !/^https:\/\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: 比べる値を持つのに evidence.specs.srcUrl が無い`);
  }
  for (const r of dataRecords) {
    if (r.specs?.compatGroup === FIBER_GROUP) continue;
    const keys = FIBER_KEYS.filter((k) => k in (r.specs ?? {}));
    if (keys.length) fail(`${r.id}: ファイバアンプでないのに ${keys.join('・')} を持つ`);
  }
});

/**
 * 富士電機機器制御 Rep No C17004（2017年10月10日）添付資料① 1/2（PDF p.2）「１．廃形形式と代替え形式」の写し
 * （https://www.fujielectric.co.jp/fcs/pdf/discontinue/2017_OCT_C17004.pdf。2026-12-27 に読んだ。順番表43）。
 * 書き方は `生産中止品@定格(A)→代替品@定格(A)`。保護方式は表の製品名称（欠相保護付 → 2E、欠相保護なし → 1E）、
 * クラスは表紙の製品名「遅動形（クラス20）」と 2/2 の動作特性カーブの「Class 20」（現行品・代替品とも）。
 * maker は「シュナイダー」（D120 追記44。富士の資料が出典であることは evidence と note に書く）。
 *
 * 写していない行：
 * - 定格 17-25 の4行（LRD1522・LR3D1522A1・LRD15226・LR3D15226A1）。表のセルが代替品の LRD22L 系（17-24）と LRD32L 系（23-32）の
 *   両方の行にまたがっていて、どちらが代替か読めない。そのため、この4行だけの代替になりうる LRD22L・LR3D22L・LRD22L6・LR3D22L6 も
 *   登録していない（依頼者に確かめる）。
 *   このうち LRD1522 → LRD22L だけは、後の資料 C26001（下の SCHNEIDER_C26001）が1対1で書いているので、そちらを出典に登録した。
 *   C17004 のセルの読めなさは変わらないので、C17004 の写しには足さない。ほかの3行と代替3形名は、1対1で書いた資料が無いので今も登録しない。
 * - 単独取付けユニット LAD7B105・LAD7B1056 → LAD7B205（サーマルリレーではない）。
 */
const SCHNEIDER_C17004 = {
  '2E': `
    LRD1508@2.5-4→LRD08L@2.5-4 LRD1510@4-6→LRD10L@4-6 LRD1512@5.5-8→LRD12L@5.5-8 LRD1514@7-10→LRD14L@7-10
    LRD1516@9-13→LRD16L@9-13 LRD1521@12-18→LRD21L@12-18 LRD1530@23-28→LRD32L@23-32 LRD1532@25-32→LRD32L@23-32
    LRD15086@2.5-4→LRD08L6@2.5-4 LRD15106@4-6→LRD10L6@4-6 LRD15126@5.5-8→LRD12L6@5.5-8 LRD15146@7-10→LRD14L6@7-10
    LRD15166@9-13→LRD16L6@9-13 LRD15216@12-18→LRD21L6@12-18 LRD15306@23-28→LRD32L6@23-32 LRD15326@25-32→LRD32L6@23-32`,
  '1E': `
    LR3D1508A1@2.5-4→LR3D08L@2.5-4 LR3D1510A1@4-6→LR3D10L@4-6 LR3D1512A1@5.5-8→LR3D12L@5.5-8 LR3D1514A1@7-10→LR3D14L@7-10
    LR3D1516A1@9-13→LR3D16L@9-13 LR3D1521A1@12-18→LR3D21L@12-18 LR3D1530A1@23-28→LR3D32L@23-32 LR3D1532A1@25-32→LR3D32L@23-32
    LR3D15086A1@2.5-4→LR3D08L6@2.5-4 LR3D15106A1@4-6→LR3D10L6@4-6 LR3D15126A1@5.5-8→LR3D12L6@5.5-8 LR3D15146A1@7-10→LR3D14L6@7-10
    LR3D15166A1@9-13→LR3D16L6@9-13 LR3D15216A1@12-18→LR3D21L6@12-18 LR3D15306A1@23-28→LR3D32L6@23-32 LR3D15326A1@25-32→LR3D32L6@23-32`,
};
/** 上の「写していない行」のうちサーマルリレーの型式。登録されていたら、読めなかった対応を誰かが決めたことになるので落とす */
const SCHNEIDER_C17004_HELD = 'LR3D1522A1 LRD15226 LR3D15226A1 LR3D22L LRD22L6 LR3D22L6'.split(' ');
const c17004Rows = Object.entries(SCHNEIDER_C17004).flatMap(([protect, t]) => t.trim().split(/\s+/).map((x) => {
  const m = x.match(/^([A-Z0-9]+)@([\d.]+)-([\d.]+)→([A-Z0-9]+)@([\d.]+)-([\d.]+)$/);
  if (!m) throw new Error(`SCHNEIDER_C17004: 読めない書き方「${x}」`);
  return { protect, from: m[1], range: [Number(m[2]), Number(m[3])], to: m[4], toRange: [Number(m[5]), Number(m[6])] };
}));
/**
 * 富士電機機器制御 Rep No. C26001（2026年4月10日）添付資料１「新旧形式比較表」（PDF p.2）のサーマルリレー本体の9行の写し
 * （https://www.fujielectric.co.jp/fcs/pdf/discontinue/2026_APR_C26001.pdf。2027-01-02 に読んだ。順番表55）。書き方は `生産終了形式→代替機種形式`。
 * 表に定格の欄は無い。単独取り付けユニット LAD7B105・LAD7B1056 → LAD7B205 の2行はサーマルリレーではないので写していない。
 *
 * 9行のうち8行は C17004 の写しと同じ旧形・代替で、登録済み（出典は C17004）。表を丸ごと写すのは、2つの資料の対応が
 * 食い違っていないことを見るため（食い違えば、どちらの後継を採るかは依頼者の判断になる）。
 * 新しく登録したのは LRD1522 → LRD22L の1行だけ（C17004 ではセルがまたがって代替が読めなかった行）。この2件の値は
 * C26001 に無いので、シュナイダーのデータシート（se.com）の値を `SCHNEIDER_C26001_NEW` に写す（書き換えを食い違いとして落とすため）。
 * 生産終了の時期は C17004「即日」と C26001「2026年8月末」で違うので、LRD1522 の note に両方を書く（順番表65 と同じ扱い）。
 */
const SCHNEIDER_C26001 = 'LRD1508→LRD08L LRD1510→LRD10L LRD1512→LRD12L LRD1514→LRD14L LRD1516→LRD16L LRD1521→LRD21L LRD1522→LRD22L LRD1530→LRD32L LRD1532→LRD32L';
const c26001Rows = SCHNEIDER_C26001.split(' ').map((x) => {
  const m = x.match(/^(LRD15\d\d)→(LRD\d\dL)$/);
  if (!m) throw new Error(`SCHNEIDER_C26001: 読めない書き方「${x}」`);
  return { from: m[1], to: m[2] };
});
/** C26001 で新しく登録した型式の、データシートの整定範囲（A）。保護方式 2E・クラス 20 は2件とも同じ */
const SCHNEIDER_C26001_NEW = { LRD1522: [17, 25], LRD22L: [17, 24] };
/**
 * 富士電機機器制御 Rep No. C23027（2023年12月13日）添付資料①（PDF p.2）と Rep No. C21001（2021年4月）添付資料の2枚目（PDF p.3）の
 * 「■生産終了機種一覧」のうち、機種分類「TeSys Dシリーズサーマルリレー」の行の写し
 * （https://www.fujielectric.co.jp/fcs/pdf/discontinue/2023_DEC_C23027.pdf ・ 2021_APR_C21001.pdf。2026-12-29 に読んだ。順番表44）。
 * 書き方は `生産終了機種→代替品@整定範囲(A)`。富士の表には整定範囲・クラスの欄が無いので、整定範囲・クラス 10A・保護方式 2E は
 * 新旧ともシュナイダーの製品データシート（se.com）の値。表の写しに定格を入れるのは、データシートの値を誰かが書き換えたら落とすため。
 *
 * 写していない行（サーマルリレーの型式ではない、または代替が無い）：
 * - 電子式モータ保護リレー LT4730F7S（C23027）・LT4706EA・LT4706ES・LT4730ES・LT4760EA（C21001）、EOCRPFZ-WRDBW（C21001）。代替は「なし」。
 *   サーマルリレーとして比べてよいかは設計に無いので登録しない（依頼者に確かめる）。
 * - F500用ｻｰﾏﾙﾘﾚｰ接続ｷｯﾄ LA7F405（C21001。付属品で代替なし）。
 */
const SCHNEIDER_TESYS_10A = {
  C23027: 'LRD016→LRD01@0.1-0.16 LRD026→LRD02@0.16-0.25 LRD056→LRD05@0.63-1',
  C21001: 'LRD3136→LRD313@9-13 LRD3186→LRD318@12-18',
};
const tesys10aRows = Object.entries(SCHNEIDER_TESYS_10A).flatMap(([doc, t]) => t.trim().split(/\s+/).map((x) => {
  const m = x.match(/^([A-Z0-9]+)→([A-Z0-9]+)@([\d.]+)-([\d.]+)$/);
  if (!m) throw new Error(`SCHNEIDER_TESYS_10A: 読めない書き方「${x}」`);
  return { doc, from: m[1], to: m[2], range: [Number(m[3]), Number(m[4])] };
}));
const tesys10aModels = new Set(tesys10aRows.flatMap((x) => [x.from, x.to]));
/**
 * 富士電機機器制御 Rep No. C21003（2021年5月14日）「シュナイダーブランド開閉機器TeSysシリーズ 一部機種 生産終了のお知らせ」
 * （https://www.fujielectric.co.jp/fcs/pdf/discontinue/2021_MAY_C21003.pdf。2027-01-01 に読んだ）の、1対1で代替の決まる行の写し。
 *
 * 接触器の書き方は `生産終了機種→代替#出典@AC-3定格電流(A)/AC-1定格電流(A)`。出典の `#数字` は、富士の「生産終了品と代替品」の
 * 検索（https://www.fujielectric.co.jp/fcs/search/php/discontinue.php の JSON）の行の number。直流操作 BD → BNE の7行は
 * PDF の本文に無く、C21003 を関連資料に挙げる検索の行にだけあるので、どの行かを number で固定する（page は行が足されるとずれる）。
 * `#p2` は PDF p.2「■生産終了機種一覧」の行。電流は新旧ともシュナイダーの製品データシート（se.com）の [Ie] で、4極の LC1DT60A は
 * AC-1 だけなので AC-3 を `-` と書く。どの型式も直流操作か コイル AC/DC24〜60V なので、電流は仕様欄に持たせず note にだけ書く
 * （順番表56 の BD・BNE と同じ。D120 追記56）。写しに電流を置くのは、note の値を誰かが書き換えたら落とすため。
 *
 * サーマルの書き方は `生産終了機種→代替@整定範囲(A)@保護方式(旧>新)@クラス`。PDF p.2 の行。LR7K・LR2K の整定範囲・クラス・保護方式は
 * シュナイダーのデータシートの値（富士の表の製品概要の「10-14A」「欠相保護なし1E」とも一致）。LR3D14L6・LR3D14L は C17004 で登録済みの値。
 *
 * 写していない行（下の C21003_HELD。登録されていたら、1対1でない行を誰かが1対1にしたことになるので落とす）：
 * - 可逆形 LC2D40ABD・LC2D50ABD・LC2D65ABD（検索の行。可逆形は順番表56 と同じく外す）。
 * - 代替が2形名の行：LC1D40AFD・LC1D40A6FD・LC1D50AFD・LC1D50A6FD・LC1D65AFD（検索の行。代替 …EHE、…KUE）と LC1D326FE7（PDF p.2。代替 LC1D326F7、LC1D32FE7）。
 * - LC1DT60AFD（検索の行。代替 LC1DT60AEHE）。依頼者側で代替も生産終了と判断された行（この作業では代替の表示を確かめていない）。
 * - LP1K12105BD3（PDF p.2）。代替が「LP1K12105BD+LA4KC1B」の組み合わせ（接触器とコイルサージの2形名）で、1対1の後継にできない。
 * - オプション品 LAD9AP3D1・LA9D6570（代替「-」。接触器の本体ではない）。
 */
const SCHNEIDER_C21003_CONTACTOR = `
  LC1D40A6BD→LC1D40A6BNE#3605@40/60 LC1D40ABD→LC1D40ABNE#3607@40/60
  LC1D50A6BD→LC1D50A6BNE#3609@50/80 LC1D50ABD→LC1D50ABNE#3611@50/80
  LC1D65A6BD→LC1D65A6BNE#3613@65/80 LC1D65ABD→LC1D65ABNE#3614@65/80
  LC1DT60ABD→LC1DT60ABNE#3616@-/60 LC1D326MD→LC1D32MD#p2@32/50`;
const SCHNEIDER_C21003_THERMAL = 'LR3D14L6→LR3D14L@7-10@1E>1E@20 LR7K0321→LR2K0321@10-14@1E>2E@10A LR7K0322→LR2K0322@12-16@1E>2E@10A';
const C21003_HELD = 'LC2D40ABD LC2D50ABD LC2D65ABD LC1D40AFD LC1D40A6FD LC1D50AFD LC1D50A6FD LC1D65AFD LC1D326FE7 LC1DT60AFD LP1K12105BD3 LAD9AP3D1 LA9D6570'.split(' ');
/** 形名の末尾のコイルの記号 → 仕様欄の綴り（データシートの [Uc]。BD 24 V DC、MD 220 V DC、BNE 24...60 V AC/DC） */
const C21003_COIL = { BD: 'DC24V', MD: 'DC220V', BNE: 'AC/DC24〜60V' };
const c21003Contactors = SCHNEIDER_C21003_CONTACTOR.trim().split(/\s+/).map((x) => {
  const m = x.match(/^(LC1DT?\d+A?6?(BD|MD))→(LC1DT?\d+A?6?(BNE|MD))#(\d+|p2)@(\d+|-)\/(\d+)$/);
  if (!m) throw new Error(`SCHNEIDER_C21003_CONTACTOR: 読めない書き方「${x}」`);
  return { from: m[1], fromCoil: m[2], to: m[3], toCoil: m[4], src: m[5], ac3: m[6] === '-' ? null : Number(m[6]), ac1: Number(m[7]) };
});
const c21003Thermals = SCHNEIDER_C21003_THERMAL.trim().split(/\s+/).map((x) => {
  const m = x.match(/^([A-Z0-9]+)→([A-Z0-9]+)@([\d.]+)-([\d.]+)@(1E|2E)>(1E|2E)@(10A|20)$/);
  if (!m) throw new Error(`SCHNEIDER_C21003_THERMAL: 読めない書き方「${x}」`);
  return { from: m[1], to: m[2], range: [Number(m[3]), Number(m[4])], fromProtect: m[5], toProtect: m[6], tripClass: m[7] };
});
const c21003ThermalModels = new Set(c21003Thermals.flatMap((x) => [x.from, x.to]));
const schneiderThermals = dataRecords.filter((r) => r.category === 'thermal' && r.maker === 'シュナイダー');
const c17004Models = new Set(c17004Rows.flatMap((x) => [x.from, x.to]));
check(`シュナイダー TeSys D 遅動形サーマル ${c17004Rows.length} 件の生産中止品と代替 ${new Set(c17004Rows.map((x) => x.to)).size} 件は、富士 Rep No C17004 添付資料①の表と後継・整定範囲・保護方式が一致し、クラス 20 を持つ（C17004・C23027・C21001・C21003・C26001 のどの表の写しにも無いシュナイダーのサーマル 0 件。代替の読めない ${SCHNEIDER_C17004_HELD.length} 形名は登録しない。代替が後の資料で生産終了になっているのは、C21003 の写しで生産終了機種に載る形名だけ。D120 追記44・47）`, (fail) => {
  const byModel = new Map(schneiderThermals.map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  const same = (r, range, protect) => r.specs?.setRangeA?.min === range[0] && r.specs?.setRangeA?.max === range[1]
    && r.specs?.protect === protect && r.specs?.tripClass === '20';
  for (const r of schneiderThermals) if (!c17004Models.has(r.model) && !tesys10aModels.has(r.model) && !c21003ThermalModels.has(r.model) && !(r.model in SCHNEIDER_C26001_NEW)) fail(`${r.id} (${r.model}): 表の写しに無いシュナイダーのサーマル`);
  for (const m of SCHNEIDER_C17004_HELD) if (byModel.has(m)) fail(`${m}: 代替の読めない行の形名が登録されている`);
  for (const { protect, from, range, to, toRange } of c17004Rows) {
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … 表は ${to}`);
    // C17004 の代替のうち LR3D14L6 は、後の資料 C21003 で生産終了になった（後継 LR3D14L）。生産終了を許すのは、
    // C21003 の写しで生産終了機種に載る形名だけ。後継が写しどおりかは C21003 の検査が見る
    if (alt.discontinued && !c21003Thermals.some((x) => x.from === to)) fail(`${to}: 代替が生産終了になっている（C21003 の写しの生産終了機種でもない）`);
    if (!same(old, range, protect)) fail(`${from}: 仕様欄 ${JSON.stringify(old.specs)} … 表は ${range.join('-')}A・${protect}・クラス20`);
    if (!same(alt, toRange, protect)) fail(`${to}: 仕様欄 ${JSON.stringify(alt.specs)} … 表は ${toRange.join('-')}A・${protect}・クラス20`);
    for (const r of [old, alt]) {
      if (!/C17004/.test(r.evidence?.model?.srcNote ?? '') || !/C17004/.test(r.note ?? '')) fail(`${r.id}: 出典の富士の資料（C17004）が evidence と note に無い`);
    }
  }
});

check(`シュナイダー TeSys D 遅動形サーマル LRD15 の富士 Rep No. C26001 添付資料１ の ${c26001Rows.length} 行は、登録の後継と一致し（C17004 と食い違う行 0）、新しく登録した LRD1522 → LRD22L は整定範囲・保護方式 2E・クラス 20 がデータシートの写しと一致し、値の出典が se.com のデータシートで、LRD1522 の note に C17004「即日」と C26001「2026年8月末」の両方の時期がある（順番表55）`, (fail) => {
  if (!c26001Rows.length) fail('表の写しが0行');
  const byModel = new Map(schneiderThermals.map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  for (const { from, to } of c26001Rows) {
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … C26001 の表は ${to}`);
    // C17004 の写しにある行は、2つの資料の対応が同じであること。違えば黙ってどちらかを採らない
    const c17 = c17004Rows.find((x) => x.from === from);
    if (c17 && c17.to !== to) fail(`${from}: C17004 は ${c17.to}、C26001 は ${to}（資料が食い違う）`);
    if (!c17 && !(from in SCHNEIDER_C26001_NEW)) fail(`${from}: C17004 の写しにも、C26001 で新しく登録した型式にも無い`);
  }
  for (const [model, range] of Object.entries(SCHNEIDER_C26001_NEW)) {
    const r = byModel.get(model);
    if (!r) { fail(`${model}: 登録が無い`); continue; }
    if (r.specs?.setRangeA?.min !== range[0] || r.specs?.setRangeA?.max !== range[1] || r.specs?.protect !== '2E' || r.specs?.tripClass !== '20') {
      fail(`${model}: 仕様欄 ${JSON.stringify(r.specs)} … 写しは ${range.join('-')}A・2E・クラス20`);
    }
    // C26001 には整定範囲もクラスも無く、C17004 のこの行は代替が読めなかったので、値の出典はデータシートでなければならない
    if (!/^https:\/\/www\.se\.com\/.+\/download-pdf\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl がシュナイダーのデータシートでない`);
    if (!r.evidence?.model?.srcNote?.includes('C26001') || !r.note?.includes('C26001')) fail(`${r.id}: 出典の富士の資料（C26001）が evidence と note に無い`);
    if (!!r.discontinued !== (model === 'LRD1522')) fail(`${r.id}: 生産終了の印が表と違う`);
  }
  const lrd1522 = byModel.get('LRD1522');
  // 2つの資料の時期が違う。片方だけを書くと、もう一方の資料を見た人が食い違いに気づけない
  if (lrd1522 && !(lrd1522.note?.includes('即日') && lrd1522.note?.includes('2026年8月末') && lrd1522.note?.includes('C17004'))) fail('LRD1522: note に C17004「即日」と C26001「2026年8月末」の両方が無い');
});

check(`シュナイダー TeSys D サーマルの生産終了品 ${tesys10aRows.length} 件と代替 ${new Set(tesys10aRows.map((x) => x.to)).size} 件は、富士 Rep No. C23027・C21001 の生産終了機種一覧の行と後継が一致し、整定範囲・保護方式 2E・クラス 10A がシュナイダーのデータシートの写しと一致し、整定範囲の出典が se.com のデータシートである（D120 追記44・47、順番表44）`, (fail) => {
  if (!tesys10aRows.length) fail('表の写しが0行');
  const byModel = new Map(schneiderThermals.map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  const same = (r, range) => r.specs?.setRangeA?.min === range[0] && r.specs?.setRangeA?.max === range[1]
    && r.specs?.protect === '2E' && r.specs?.tripClass === '10A';
  for (const { doc, from, to, range } of tesys10aRows) {
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … 表は ${to}`);
    if (alt.discontinued) fail(`${to}: 代替が生産終了になっている`);
    for (const r of [old, alt]) {
      if (!same(r, range)) fail(`${r.model}: 仕様欄 ${JSON.stringify(r.specs)} … 写しは ${range.join('-')}A・2E・クラス10A`);
      // 富士の表には整定範囲もクラスも無いので、値の出典が富士の PDF になっていたら、どこから取ったか分からない値になる
      if (!/^https:\/\/www\.se\.com\/.+\/download-pdf\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl がシュナイダーのデータシートでない`);
      if (!r.evidence?.model?.srcNote?.includes(doc) || !r.note?.includes(doc)) fail(`${r.id}: 出典の富士の資料（${doc}）が evidence と note に無い`);
    }
  }
});

/**
 * 富士電機機器制御 Rep No. C26003（2026年4月10日）添付資料1「生産終了機種ならびに代替機種一覧」（PDF p.2）
 * 「1)非可逆形電磁接触器」20行の写し（https://www.fujielectric.co.jp/fcs/pdf/discontinue/2026_APR_C26003.pdf。2026-12-30 に読んだ。順番表56）。
 * 書き方は `生産終了機種→代替機種@AC-3定格電流(A)`。電流は同資料 添付資料2（PDF p.3）の「AC-3定格電流 (A)」で、
 * 新旧ともシュナイダーの製品データシート（se.com）の [Ie] AC-3 と同じ値。表の写しに電流を入れるのは、データシートの値を誰かが書き換えたら落とすため。
 * コイルは形名の末尾（表の制御コイル電圧の欄）から決まる。
 *
 * 写していない行：
 * - 「2)可逆形電磁接触器」16行。代替が「非可逆形2台＋渡り線＋メカニカルインタロック」の組み合わせで、1対1の後継にできない。
 * - 「3)主接点4極電磁接触器」6行（下の C26003_HELD）。旧形の形名が、社内情報の検査の「ロット番号の書式」（数字6桁以上＋英大文字）に
 *   当たる（LC1D115004F7 の 115004F）。検査を緩めずには登録できないので、扱いを依頼者に確かめるまで登録しない。
 *   この6行だけの代替 LC1DT200A□ の4形名も登録しない。
 */
const SCHNEIDER_C26003 = `
  LC1D115K7→LC1D115AKUE@115 LC1D115F7→LC1D115AKUE@115 LC1D115L7→LC1D115AKUE@115 LC1D115M7→LC1D115AKUE@115 LC1D115BD→LC1D115ABNE@115
  LC1D1156K7→LC1D115A6KUE@115 LC1D1156F7→LC1D115A6KUE@115 LC1D1156L7→LC1D115A6KUE@115 LC1D1156M7→LC1D115A6KUE@115 LC1D1156BD→LC1D115A6BNE@115
  LC1D150K7→LC1D150AKUE@150 LC1D150F7→LC1D150AKUE@150 LC1D150L7→LC1D150AKUE@150 LC1D150M7→LC1D150AKUE@150 LC1D150BD→LC1D150ABNE@150
  LC1D1506K7→LC1D150A6KUE@150 LC1D1506F7→LC1D150A6KUE@150 LC1D1506L7→LC1D150A6KUE@150 LC1D1506M7→LC1D150A6KUE@150 LC1D1506BD→LC1D150A6BNE@150`;
const C26003_HELD = 'LC1D115004F7 LC1D115004M7 LC1D115004BD LC1D1150046F7 LC1D1150046M7 LC1D1150046BD LC1DT200AKUE LC1DT200ABNE LC1DT200A6KUE LC1DT200A6BNE'.split(' ');
/**
 * AC-3 定格電流 → 適用モータ容量(kW)。シュナイダーの製品データシートの「Motor power kW」の AC-3 の値で、引用の電圧は
 * 旧形が 220/230 V（日本版は 220...230 V）、代替が 230 V。データシートの 230V の値（依頼者の回答の 220/230V に当たる）を、
 * ほかのメーカーの登録の 200V 級の容量として持たせる（D120 追記56、2026-12-31）。
 * 写しに置くのは、データシートの値を誰かが書き換えたら落とすため。電流を持たない型式（BD・BNE）には持たせない：
 * 電流がどちらかに無い組は容量で比べる（D106 の comparedQuantity）ので、容量だけを持つと交流操作の接触器の候補に並ぶ。
 */
const C26003_KW = { 115: 30, 150: 40 };
/** 形名の末尾のコイルの記号 → 仕様欄の綴り（富士の表の制御コイル電圧の欄、代替は p.1 と添付資料2 のコイル電圧仕様の欄） */
const C26003_COIL = { K7: 'AC100V', F7: 'AC110V', L7: 'AC200V', M7: 'AC220V', BD: 'DC24V', KUE: 'AC/DC100〜250V', BNE: 'AC/DC24〜60V' };
const c26003Rows = SCHNEIDER_C26003.trim().split(/\s+/).map((x) => {
  const m = x.match(/^(LC1D\d+(K7|F7|L7|M7|BD))→(LC1D\d+A6?(KUE|BNE))@(\d+)$/);
  if (!m) throw new Error(`SCHNEIDER_C26003: 読めない書き方「${x}」`);
  return { from: m[1], fromCoil: m[2], to: m[3], toCoil: m[4], amps: Number(m[5]) };
});
/**
 * 富士電機機器制御 Rep No. C23027（2023年12月13日）添付資料①（PDF p.2）と Rep No. C21001（2021年4月12日）添付資料（PDF p.2・p.3）の
 * 「■生産終了機種一覧」のうち、3極の非可逆形の電磁接触器で、旧形と代替が1件ずつ1対1で載り、両側の値をシュナイダーの製品データシート
 * （se.com の uk/en）で確かめられた行の写し（2027-01-02 に読んだ。順番表44）。
 * 書き方は `生産終了機種→代替品#資料p頁@AC-3定格電流(A)/AC-1定格電流(A)=230VのAC-3容量(kW)`。AC-1 がデータシートに無いものは `-`。
 * 電流・容量は新旧ともデータシートの値（富士の表には定格の欄が無い）。写しに置くのは、データシートの値を誰かが書き換えたら落とすため。
 * 照合するのは、交流操作の型式では仕様欄の AC-3 の電流と容量、直流操作の型式では note の AC-3・AC-1 の電流と容量。
 * 交流操作の型式の AC-1 は仕様欄にも note の決まった書き方にも持たせていないので照合しない（写しの AC-1 は直流操作の行のためと、データシートの値の控え）。
 * コイルは形名の末尾の記号で決まり、データシートの [Uc] と同じ（下の TESYS_COIL）。
 * 直流操作（BD・ED）の型式は定格・容量を仕様欄に持たず note にだけ書く（順番表56・C21003 の BD と同じ。D120 追記56）。
 *
 * 写していない行（下の TESYS_C23027_C21001_HELD は、1対1の3極の行のうち外したもの。登録されていたら、外した理由を誰かが解いたことになるので落とす）：
 * - LC1K09016K7 → LC1K0901K7（C23027）。代替の LC1K0901K7 のデータシート（se.com の fr/fr）の表示が「Arrêt de commercialisation」で、代替も生産終了と読める。
 * - LC1K0910FE7 → LC1K0910F7（C21001）。旧形のデータシートが se.com の uk/en・jp/ja・ww/en・fr/fr で取れず（404）、旧形の値を確かめられない。
 * - LC1D50A6L7 → LC1D50AL7、LC1D65A6L7 → LC1D65AL7（C23027）。代替のデータシートが uk/en では「Discontinued on: 9 Feb 2023」、jp/ja では生産終了の表示が無く、
 *   代替が発売中か資料どうしで割れる（依頼者に確かめる）。
 * - LC1F780L7 → LC1F780M7（C21001。TeSys F）。代替のデータシートが uk/en で「Discontinued on: 9 Feb 2023」、jp/ja は 404 で、代替が発売中か確かめられない。
 * - LP1K12015BD3（C23027）。代替が「なし」。
 * ほかに、可逆形（LC2K・LC2D・LP2K・LP4K）、4極（LC1DT・LC1D098・LC1D128・LC1D258・LC1D40008・LC1D80004 など）、チャンジオーバ、代替が「×2+…」の組み合わせの行、
 * 補助継電器（CA・CAD）、MMS（GV）、付属品、TeSys F の4極は、1対1の3極の接触器ではないので写していない。
 */
const SCHNEIDER_TESYS_CONTACTOR = `
  LC1D25K7→LC1D25F7#C23027p2@25/40=5.5 LC1D38K7→LC1D38F7#C23027p2@38/50=9 LC1D326Q7→LC1D32Q7#C23027p2@32/50=7.5
  LC1D50A6K7→LC1D50AK7#C23027p2@50/80=15 LP1K06106BD→LP1K0610BD#C23027p2@6/-=1.5
  LC1D186ED→LC1D18ED#C21001p2@18/32=4 LC1D186FE7→LC1D18FE7#C21001p2@18/32=4
  LC1D40A3K7→LC1D40AK7#C21001p3@40/60=11 LC1D50A3F7→LC1D50AF7#C21001p3@50/80=15
  LC1D65A3K7→LC1D65AK7#C21001p3@65/80=18.5 LC1D65A3M7→LC1D65AM7#C21001p3@65/80=18.5`;
const TESYS_C23027_C21001_HELD = 'LC1K09016K7 LC1K0901K7 LC1K0910FE7 LC1K0910F7 LC1D50A6L7 LC1D50AL7 LC1D65A6L7 LC1D65AL7 LC1F780L7 LC1F780M7 LP1K12015BD3'.split(' ');
/** 形名の末尾のコイルの記号 → 仕様欄の綴り（データシートの [Uc]。LP1K06106BD は [Uc] の欄が無く表題の「24V DC coil」） */
const TESYS_COIL = { K7: 'AC100V', F7: 'AC110V', FE7: 'AC115V', M7: 'AC220V', Q7: 'AC380V', BD: 'DC24V', ED: 'DC48V' };
const tesysContactors = SCHNEIDER_TESYS_CONTACTOR.trim().split(/\s+/).map((x) => {
  const m = x.match(/^((?:LC1D|LP1K)[0-9A]+?(FE7|K7|F7|M7|Q7|BD|ED))→((?:LC1D|LP1K)[0-9A]+?(FE7|K7|F7|M7|Q7|BD|ED))#(C23027|C21001)p(\d)@(\d+)\/(\d+|-)=([\d.]+)$/);
  if (!m) throw new Error(`SCHNEIDER_TESYS_CONTACTOR: 読めない書き方「${x}」`);
  return { from: m[1], fromCoil: m[2], to: m[3], toCoil: m[4], doc: m[5], page: Number(m[6]), ac3: Number(m[7]), ac1: m[8] === '-' ? null : Number(m[8]), kw: Number(m[9]) };
});

check(`シュナイダー TeSys D・K 電磁接触器の生産終了品 ${tesysContactors.length} 件と代替 ${new Set(tesysContactors.map((x) => x.to)).size} 件は、富士 Rep No. C23027・C21001 の生産終了機種一覧の1対1の行と後継が一致し、コイルは形名どおりで、交流操作の型式は AC-3 の定格使用電流と 230V の適用モータ容量（D120 追記56）がデータシートの写しと一致し、直流操作（BD・ED）の型式は定格・容量を仕様欄に持たず note に書き、旧形の evidence.model が富士の PDF のページを指し、値の出典が se.com のデータシートである。外した1対1の行の ${TESYS_C23027_C21001_HELD.length} 形名は登録しない（順番表44）`, (fail) => {
  if (!tesysContactors.length) fail('写しが0行');
  const byModel = new Map(dataRecords.filter((r) => r.category === 'contactor' && r.maker === 'シュナイダー').map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  for (const m of TESYS_C23027_C21001_HELD) if (dataRecords.some((r) => r.model === m)) fail(`${m}: 登録しないと決めた行の形名が登録されている`);
  const checkOne = (r, coilCode, { ac3, ac1, kw, doc }) => {
    if (r.specs?.coil !== TESYS_COIL[coilCode]) fail(`${r.model}: コイル ${r.specs?.coil} … 形名の ${coilCode} は ${TESYS_COIL[coilCode]}`);
    const wantAux = r.model.startsWith('LP1K') ? [1, 0] : [1, 1];
    if (r.specs?.aux?.a !== wantAux[0] || r.specs?.aux?.b !== wantAux[1]) fail(`${r.model}: 補助接点 ${JSON.stringify(r.specs?.aux)} … データシートは ${wantAux[1] ? '1 NO + 1 NC' : '1 NO'}`);
    if (TESYS_COIL[coilCode].startsWith('DC')) {
      // 接触器の gate は操作電源が直流かを見ないので、定格を持たせると交流操作の接触器の候補に並ぶ（順番表56 の BD と同じ）
      for (const k of ['ratedCurrentA', 'ratedPowerKW']) if (k in (r.specs ?? {})) fail(`${r.model}: ${k} を持つ … 直流操作の型式は持たない`);
      // 仕様欄に持たない電流は note が唯一の置き場なので、写しと照らす
      if (!r.note?.includes(`AC-3 で ${ac3}A`)) fail(`${r.model}: note に「AC-3 で ${ac3}A」が無い`);
      if (ac1 !== null && !r.note?.includes(`AC-1 で ${ac1}A`)) fail(`${r.model}: note に「AC-1 で ${ac1}A」が無い`);
      if (!r.note?.includes(`${kw}kW`)) fail(`${r.model}: note に容量 ${kw}kW が無い`);
    } else {
      if (r.specs?.ratedCurrentA !== ac3) fail(`${r.model}: 定格使用電流 ${r.specs?.ratedCurrentA} … 写しは ${ac3}A`);
      if (r.specs?.ratedPowerKW !== kw) fail(`${r.model}: 適用モータ容量 ${r.specs?.ratedPowerKW} … 写しは ${kw}kW`);
      if (!r.evidence?.specs?.srcNote?.includes('D120 追記56') || !r.note?.includes('D120 追記56')) fail(`${r.id}: 容量の根拠（D120 追記56、2026-12-31）が evidence と note に無い`);
    }
    if (!/^https:\/\/www\.se\.com\/.+\/download-pdf\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl がシュナイダーのデータシートでない`);
    if (!r.evidence?.model?.srcNote?.includes(doc) || !r.note?.includes(doc)) fail(`${r.id}: 出典の富士の資料（${doc}）が evidence と note に無い`);
  };
  for (const row of tesysContactors) {
    const { from, fromCoil, to, toCoil, doc, page } = row;
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … 写しは ${to}`);
    if (alt.discontinued || 'successorId' in alt) fail(`${to}: 代替が生産終了・後継付きになっている`);
    // 直流操作の旧形の後継が交流操作だと、操作回路に使えないコイルを勧める。写しの書き間違いをここで止める
    if (TESYS_COIL[fromCoil].slice(0, 2) !== TESYS_COIL[toCoil].slice(0, 2)) fail(`${from}: 操作電源の交流・直流が後継 ${to} と違う`);
    const url = doc === 'C23027' ? 'https://www.fujielectric.co.jp/fcs/pdf/discontinue/2023_DEC_C23027.pdf' : 'https://www.fujielectric.co.jp/fcs/pdf/discontinue/2021_APR_C21001.pdf';
    if (old.evidence?.model?.srcUrl !== url) fail(`${from}: evidence.model.srcUrl が ${doc} の PDF でない`);
    if (!old.evidence?.model?.srcNote?.includes(`PDF p.${page}`)) fail(`${from}: 出典の PDF のページ（p.${page}）が evidence に無い`);
    checkOne(old, fromCoil, row);
    checkOne(alt, toCoil, row);
  }
});

check(`シュナイダー TeSys D 電磁接触器の生産終了品 ${c26003Rows.length} 件と代替 ${new Set(c26003Rows.map((x) => x.to)).size} 件は、富士 Rep No. C26003 添付資料1 の非可逆形の行と後継が一致し、コイルは形名どおり、AC-3 の定格使用電流は写しと一致し（直流操作形 DC24V の旧形と、その代替のコイル AC/DC24〜60V の BNE は定格を仕様欄に持たない。BD の後継は BNE）、適用モータ容量は定格使用電流を持つ型式だけがデータシートの 230V の値（依頼者の回答の 220/230V に当たる。115A は 30kW・150A は 40kW。D120 追記56、2026-12-31）を 200V 級として持ち、出典が富士の資料と se.com のデータシートである。C26003・C21003・C23027/C21001 の写しのどれにも無いシュナイダーの接触器 0 件、4極の行の旧形と代替 ${C26003_HELD.length} 形名と可逆形 LC2D の行は登録しない（順番表56）`, (fail) => {
  if (!c26003Rows.length) fail('表の写しが0行');
  const contactors = dataRecords.filter((r) => r.category === 'contactor' && r.maker === 'シュナイダー');
  const byModel = new Map(contactors.map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  const listed = new Set([...c26003Rows, ...c21003Contactors, ...tesysContactors].flatMap((x) => [x.from, x.to]));
  for (const r of contactors) if (!listed.has(r.model)) fail(`${r.id} (${r.model}): 表の写しに無いシュナイダーの接触器`);
  for (const m of C26003_HELD) if (byModel.has(m)) fail(`${m}: 登録しないと決めた行の形名が登録されている`);
  for (const r of dataRecords) if (r.maker === 'シュナイダー' && /^LC2D/.test(r.model)) fail(`${r.id}: 可逆形（組み合わせの代替）の行が登録されている`);
  const checkOne = (r, coilCode, amps, holdsCurrent) => {
    if (r.specs?.coil !== C26003_COIL[coilCode]) fail(`${r.model}: コイル ${r.specs?.coil} … 形名の ${coilCode} は ${C26003_COIL[coilCode]}`);
    if (holdsCurrent ? r.specs?.ratedCurrentA !== amps : 'ratedCurrentA' in (r.specs ?? {})) {
      fail(`${r.model}: 定格使用電流 ${r.specs?.ratedCurrentA} … ${holdsCurrent ? `写しは ${amps}A` : '直流操作形 BD・コイル AC/DC24〜60V の BNE は持たない'}`);
    }
    // 容量は電流を持つ型式だけ（上の C26003_KW の説明）。根拠（D120 追記56）が evidence に無い値は、どこから来たか分からない値になる
    if (holdsCurrent) {
      if (r.specs?.ratedPowerKW !== C26003_KW[amps]) fail(`${r.model}: 適用モータ容量 ${r.specs?.ratedPowerKW} … 写しは ${C26003_KW[amps]}kW`);
      if (!r.evidence?.specs?.srcNote?.includes('D120 追記56') || !r.note?.includes('D120 追記56')) fail(`${r.id}: 容量の根拠（D120 追記56、2026-12-31）が evidence と note に無い`);
    } else if ('ratedPowerKW' in (r.specs ?? {})) fail(`${r.model}: 定格使用電流を持たないのに適用モータ容量を持つ（容量で候補に並ぶ）`);
    if (r.specs?.aux?.a !== 1 || r.specs?.aux?.b !== 1) fail(`${r.model}: 補助接点 ${JSON.stringify(r.specs?.aux)} … データシートは 1 NO + 1 NC`);
    if (!/^https:\/\/www\.se\.com\/.+\/download-pdf\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl がシュナイダーのデータシートでない`);
    if (!r.evidence?.model?.srcNote?.includes('C26003') || !r.note?.includes('C26003')) fail(`${r.id}: 出典の富士の資料（C26003）が evidence と note に無い`);
  };
  for (const { from, fromCoil, to, toCoil, amps } of c26003Rows) {
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … 表は ${to}`);
    if (alt.discontinued || 'successorId' in alt) fail(`${to}: 代替が生産終了・後継付きになっている`);
    // 接触器の gate は操作電源が直流かを見ないので、直流操作形に定格を持たせると交流操作の候補に並ぶ（三菱・富士の直流操作形と同じ）
    checkOne(old, fromCoil, amps, fromCoil !== 'BD');
    // BNE（AC/DC24〜60V）も定格を持たせない。gate はコイル電圧を見ないので、定格があると AC200V 機などの候補に並び、
    // 操作回路に使えないコイルを勧める（確認役の指摘。BD の旧形と同じ理由）。照合を外すのではなく「持たないこと」を確かめる
    if (fromCoil === 'BD' && toCoil !== 'BNE') fail(`${from}: 直流操作形の後継が BNE でない（${to}）`);
    checkOne(alt, toCoil, amps, toCoil !== 'BNE');
  }
});

check(`シュナイダー TeSys D 電磁接触器の生産終了品 ${c21003Contactors.length} 件と代替 ${new Set(c21003Contactors.map((x) => x.to)).size} 件は、富士 Rep No. C21003 の行（直流操作 BD → BNE の ${c21003Contactors.filter((x) => /^\d+$/.test(x.src)).length} 行は「生産終了品と代替品」の検索の number、LC1D326MD は PDF p.2）と後継が一致し、コイルは形名どおりで、定格使用電流・適用モータ容量を仕様欄に持たず（直流操作・コイル AC/DC24〜60V。D120 追記56）、note の AC-3・AC-1 の電流が写しと一致し、4極の LC1DT60A は AC-1 だけと note に書き、出典が富士の資料と se.com のデータシートである。1対1でない行・代替も生産終了の行の ${C21003_HELD.length} 形名は登録しない`, (fail) => {
  if (!c21003Contactors.length) fail('写しが0行');
  const byModel = new Map(dataRecords.filter((r) => r.category === 'contactor' && r.maker === 'シュナイダー').map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  for (const m of C21003_HELD) if (dataRecords.some((r) => r.model === m)) fail(`${m}: 登録しないと決めた行の形名が登録されている`);
  const checkOne = (r, coilCode, { ac3, ac1 }) => {
    if (r.specs?.coil !== C21003_COIL[coilCode]) fail(`${r.model}: コイル ${r.specs?.coil} … 形名の ${coilCode} は ${C21003_COIL[coilCode]}`);
    // 接触器の gate は操作電源が直流か・コイル電圧・極数を見ないので、定格を持たせると交流操作の3極機の候補に並ぶ（順番表56 の BD・BNE と同じ）
    for (const k of ['ratedCurrentA', 'ratedPowerKW']) if (k in (r.specs ?? {})) fail(`${r.model}: ${k} を持つ … 直流操作・コイル AC/DC24〜60V の型式は持たない`);
    if (r.specs?.aux?.a !== 1 || r.specs?.aux?.b !== 1) fail(`${r.model}: 補助接点 ${JSON.stringify(r.specs?.aux)} … データシートは 1 NO + 1 NC`);
    // 仕様欄に持たない電流は note が唯一の置き場なので、写しと照らす。AC-3 の無い4極は「無い」と書いてあることを見る
    if (ac3 !== null && !r.note?.includes(`AC-3 で ${ac3}A`)) fail(`${r.model}: note に「AC-3 で ${ac3}A」が無い`);
    if (!r.note?.includes(`AC-1 で ${ac1}A`)) fail(`${r.model}: note に「AC-1 で ${ac1}A」が無い`);
    if (ac3 === null && !(r.note?.includes('4極') && r.note?.includes('AC-1 だけ'))) fail(`${r.model}: 4極・AC-1 だけであることが note に無い`);
    if (!/^https:\/\/www\.se\.com\/.+\/download-pdf\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl がシュナイダーのデータシートでない`);
    if (!r.evidence?.model?.srcNote?.includes('C21003') || !r.note?.includes('C21003')) fail(`${r.id}: 出典の富士の資料（C21003）が evidence と note に無い`);
  };
  for (const row of c21003Contactors) {
    const { from, fromCoil, to, toCoil, src } = row;
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … 写しは ${to}`);
    if (alt.discontinued || 'successorId' in alt) fail(`${to}: 代替が生産終了・後継付きになっている`);
    checkOne(old, fromCoil, row);
    checkOne(alt, toCoil, row);
    // PDF の本文に無い行を PDF だけを出典に書くと、後から PDF を開いた人が行を見つけられない。どの行かを number で残す
    if (src === 'p2') {
      if (old.evidence?.model?.srcUrl !== 'https://www.fujielectric.co.jp/fcs/pdf/discontinue/2021_MAY_C21003.pdf') fail(`${from}: evidence.model.srcUrl が C21003 の PDF でない`);
      if (!old.evidence?.model?.srcNote?.includes('PDF p.2')) fail(`${from}: 出典の PDF のページ（p.2）が evidence に無い`);
    } else {
      if (!/^https:\/\/www\.fujielectric\.co\.jp\/fcs\/search\/php\/discontinue\.php\?/.test(old.evidence?.model?.srcUrl ?? '')) fail(`${from}: evidence.model.srcUrl が富士の「生産終了品と代替品」の検索でない`);
      for (const r of [old, alt]) if (!r.evidence?.model?.srcNote?.includes(`number ${src}`) || !r.note?.includes(`number ${src}`)) fail(`${r.id}: 検索の行（number ${src}）が evidence と note に無い`);
    }
  }
});

check(`シュナイダーのサーマルの生産終了品 ${c21003Thermals.length} 件（TeSys D LR3D14L6、TeSys K LR7K0321・LR7K0322）は、富士 Rep No. C21003 の PDF p.2 の行と後継が一致し、整定範囲・保護方式（LR7K 1E → LR2K 2E）・クラスが写しと一致し、出典が evidence と note にあり、旧形の evidence.model が C21003 の PDF（p.2）を指す（LR7K・LR2K の値は se.com のデータシート。D120 追記44・47）`, (fail) => {
  if (!c21003Thermals.length) fail('写しが0行');
  const byModel = new Map(schneiderThermals.map((r) => [r.model, r]));
  const byId = new Map(dataRecords.map((r) => [r.id, r]));
  const same = (r, range, protect, tripClass) => r.specs?.setRangeA?.min === range[0] && r.specs?.setRangeA?.max === range[1]
    && r.specs?.protect === protect && r.specs?.tripClass === tripClass;
  for (const { from, to, range, fromProtect, toProtect, tripClass } of c21003Thermals) {
    const old = byModel.get(from);
    const alt = byModel.get(to);
    if (!old) { fail(`${from}: 登録が無い`); continue; }
    if (!alt) { fail(`${to}: 代替の登録が無い`); continue; }
    if (old.discontinued !== true) fail(`${from}: discontinued が無い`);
    if (byId.get(old.successorId) !== alt) fail(`${from}: 後継 ${old.successorId} … 写しは ${to}`);
    if (alt.discontinued || 'successorId' in alt) fail(`${to}: 代替が生産終了・後継付きになっている`);
    if (!same(old, range, fromProtect, tripClass)) fail(`${from}: 仕様欄 ${JSON.stringify(old.specs)} … 写しは ${range.join('-')}A・${fromProtect}・クラス${tripClass}`);
    if (!same(alt, range, toProtect, tripClass)) fail(`${to}: 仕様欄 ${JSON.stringify(alt.specs)} … 写しは ${range.join('-')}A・${toProtect}・クラス${tripClass}`);
    // 欠相保護の有無が変わる行は、資料の文言（代替品の仕様の欄）を note に残す。gate は 1E→2E を通すので、カードの注意だけでは出典が分からない
    if (fromProtect !== toProtect && !old.note?.includes('欠相保護付きになります')) fail(`${from}: 欠相保護の違い（資料の代替品の仕様の欄）が note に無い`);
    // 検査名が「PDF p.2 の行」と言うので、生産終了と後継の根拠が PDF p.2 として evidence から辿れることを見る（C17004 の出典と混ざらないよう srcUrl で）
    if (old.evidence?.model?.srcUrl !== 'https://www.fujielectric.co.jp/fcs/pdf/discontinue/2021_MAY_C21003.pdf') fail(`${from}: evidence.model.srcUrl が C21003 の PDF でない`);
    if (!old.evidence?.model?.srcNote?.includes('PDF p.2')) fail(`${from}: 出典の PDF のページ（p.2）が evidence に無い`);
    for (const r of [old, alt]) {
      if (!r.evidence?.model?.srcNote?.includes('C21003') || !r.note?.includes('C21003')) fail(`${r.id}: 出典の富士の資料（C21003）が evidence と note に無い`);
      if (tripClass === '10A' && !/^https:\/\/www\.se\.com\/.+\/download-pdf\//.test(r.evidence?.specs?.srcUrl ?? '')) fail(`${r.id}: evidence.specs.srcUrl がシュナイダーのデータシートでない`);
    }
  }
});

// ---- 追加: 社内情報の混入 ------------------------------------------------

/**
 * 依頼者の勤務先の品目コード・ロット番号の書式がリポジトリの文書・データに無いことの検査。
 *
 * このリポジトリは公開されていて、依頼者の会社の規程は社内の品目コード・置場などの
 * 情報を公開の場所に置くことを禁じている。絶縁変換器の実在の根拠は社内の予備品リスト
 * なので、一次資料メモを書くたびに画面の値を書き写す機会がある。実際に
 * `docs/watanabe-wgp-*-verified.md` に品目コードが3つ入っていた。人が見て弾く約束は
 * 書く回数が増えれば漏れるので、書式で機械的に落とす（CLAUDE.md「社内情報」）。
 *
 * 書式は予備品リストの画面で見えていた形から決めた。
 *   - 品目コード … 数字だけの8桁
 *   - ロット番号 … 数字6桁以上の直後に英大文字（画面で見えていたのは数字9桁＋英字1字）
 * どちらも前後に数字が続くものは別の数字の一部なので見ない（9桁の数字の下8桁を
 * 品目コードと読まない）。品目コードは直前が英字・`-`・`.`・`/`・`_`・`=` のものも見ない。
 * `SEJ-98090300`（近接センサの id）のような型式・id の数字部分、URL のパラメータ、
 * 小数を拾わないため。この除外で書式どおりの品目コードが漏れる経路は、型式の一部に
 * 見える書き方（`X-12345678`）だけで、文章中に品目コードを書く形では起きない。
 *
 * **全角の数字・英字は NFKC で半角に寄せてから照合する。** 日本語の文章に書き写すと
 * 全角になることがあり、半角だけを見ると `９００…` の形で素通りする。
 *
 * 対象はファイルの走査で決める（一覧を手で保守すると、新しいメモが検査の外に置かれる）。
 * `dist/` は `src/` と `data/` から作る生成物で、この検査はビルドより前に走るため見ない
 * （ここで見ると古い配布物を検査することになる）。`tools/` はこの検査自身の見本値を
 * 含むので見ない。
 *
 * 走査0件で PASS しないよう、ファイルが1つも無ければ落とす。さらに、書式の判定そのものが
 * 空振りしていないことを、実在しない見本値（`12345678` など）を実際に判定して確かめる。
 * 正規表現を壊すと、走査が何も拾わないまま PASS する形で静かに効かなくなるため。
 */
const INTERNAL_ITEM_CODE = /(?<![0-9A-Za-z._\-/=])[0-9]{8}(?![0-9])/g;
const INTERNAL_LOT_NO = /(?<![0-9])[0-9]{6,}[A-Z]/g;
const INTERNAL_SCAN_ROOTS = ['data', 'docs', 'src', 'README.md', 'CLAUDE.md'];

function listScanFiles() {
  const out = [];
  for (const rel of INTERNAL_SCAN_ROOTS) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) continue;
    if (rel.includes('.')) { out.push(rel); continue; }
    for (const f of readdirSync(abs, { recursive: true, withFileTypes: true })) {
      if (f.isFile()) out.push(join(rel, f.parentPath.slice(abs.length), f.name));
    }
  }
  return out.sort();
}

/** 1ファイル分の文字列から、品目コード・ロット番号の書式に当たる箇所を返す */
function findInternalCodes(text) {
  const s = text.normalize('NFKC');
  const hits = [];
  for (const [label, re] of [['品目コード', INTERNAL_ITEM_CODE], ['ロット番号', INTERNAL_LOT_NO]]) {
    for (const m of s.matchAll(re)) {
      const line = s.slice(0, m.index).split('\n').length;
      hits.push({ label, value: m[0], line });
    }
  }
  return hits;
}

const internalScanFiles = listScanFiles();

check(`社内の品目コード・ロット番号の書式が data/・docs/・src/・README.md・CLAUDE.md に無い（走査 ${internalScanFiles.length} ファイル）`, (fail) => {
  if (!internalScanFiles.length) {
    fail('走査対象のファイルが1つも無い … 対象0件のまま PASS しないよう落とす');
    return;
  }
  // 判定が空振りしていないことの確認。値は実在しない見本
  const mustHit = ['品目 12345678 の行', '品目 １２３４５６７８ の行', 'ロット 123456789X の行'];
  const mustNotHit = ['SEJ-98090300', 'attachment_id=13245', 'FR-E820-1.5K-1', '2105A-06', '0.12345678', '123456789'];
  for (const s of mustHit) {
    if (!findInternalCodes(s).length) fail(`見本 "${s}" を書式で拾えない … 判定が壊れている`);
  }
  for (const s of mustNotHit) {
    const h = findInternalCodes(s);
    if (h.length) fail(`見本 "${s}" を ${h[0].label} と誤って拾う … 型式・id・URL の数字を拾わない約束が崩れている`);
  }
  for (const rel of internalScanFiles) {
    for (const h of findInternalCodes(readFileSync(join(REPO_ROOT, rel), 'utf8'))) {
      fail(`${rel}:${h.line}: ${h.label}の書式 "${h.value}" … 社内情報は公開リポジトリに書かない。`
        + '事実として要るなら「予備品リスト上、別の品目として管理されている」のように値を書かずに記す');
    }
  }
});

// ---- メーカー資料へのリンク（D119） --------------------------------------

/**
 * `docLinks` の各要素が kind・title・url（https・許可ドメイン）・page・checkedAt をそろえていること
 * （`docs/design-doc-links.md` の「検査」）。判定は `tools/schema-map.mjs` の `docLinkProblems`。
 *
 * **実データに docLinks が1件も無い間も空振りさせない。** 先に仮のレコード（見本）を判定し、
 * 正しい見本で問題が出ない・壊した見本でそれぞれ狙った問題の文が出ることを確かめてから実データを見る。
 * 見本は `docLinkProblems` の問題の文（分岐）21個のそれぞれに1つ以上を当ててある（対応は `DOC_SAMPLES_NG` の3つ目の値）。
 * 分岐を1つずつ消して、実データが0件のままここが落ちることを確かめた（2026-12-15）。18個は狙った見本の文が
 * 出なくなって落ち、3個（配列でない・要素がオブジェクトでない・PDF の通しページ）は消すと判定の続きが例外を出して落ちる
 * （例外も `check` は NG に数える）。分岐を消すのではなく条件を書き換えた場合までは確かめていない。
 * 正しい見本は、サブドメイン（`www.`・`felib.`）・大文字のホスト・`#page=N`・要ログイン・4つの種類が通ることを見る。
 *
 * **仕様資料（`spec`。D119 追記 2026-12-16）は、正しい見本を1件足して通ることを見る。** 実データに spec が入るより先に
 * 種類の宣言を足すので、実データでは spec が通るかを確かめられない。この見本が無いと、宣言から spec を消しても
 * （spec のデータが入るまで）ここは通り続ける。壊した見本には spec に似た綴り（`Spec`・`specs`）を足す。
 * 種類の判定は宣言との完全一致で、大文字・小文字を寄せない（寄せると画面の `docLinksOf` が拾わず、検査は通るのに
 * ボタンが出ない）。宣言に無い種類が NG のままであることを、元からある `manual` と合わせて3つで見る。
 * 見本の URL は判定にだけ使う文字列で、開かない。
 *
 * 綴り違いのキー（`docLink`・`doclinks` など）も落とす。移行由来のレコードには
 * 「追加レコードの規約」の未知キーの検査が掛からないので、綴りを違えると資料が黙って出ない。
 */
const DOC_LINK_KIND_IDS = DOC_LINK_KINDS.map((k) => k.id);
const DOC_SAMPLE_OK = {
  kind: 'wiring', title: '見本 取扱説明書（接続編）', docNo: 'SAMPLE-1',
  url: 'https://www.mitsubishielectric.co.jp/sample.pdf#page=27', page: 'p.25（PDF 27/120）',
  section: '制御回路端子', checkedAt: '2026-12-15',
};
/** [見本の名前, docLinks の値, 問題の文に含まれるべき語] */
const DOC_SAMPLES_NG = [
  // 配列とその要素
  ['空配列', [], '1件以上'],
  ['配列でない', DOC_SAMPLE_OK, '1件以上'],
  ['要素がオブジェクトでない', ['https://www.mitsubishielectric.co.jp/sample.pdf'], 'オブジェクトでない'],
  ['宣言に無いキー', [{ ...DOC_SAMPLE_OK, pages: 'p.25' }], '宣言に無いキー'],
  ['title 抜け', [{ ...DOC_SAMPLE_OK, title: ' ' }], 'title が無い'],
  ['page 抜け', [(({ page, ...rest }) => rest)(DOC_SAMPLE_OK)], 'page が無い'],
  ['docNo が空', [{ ...DOC_SAMPLE_OK, docNo: '' }], 'docNo は空でない'],
  ['loginRequired が false', [{ ...DOC_SAMPLE_OK, loginRequired: false }], 'loginRequired'],
  ['kind が宣言に無い', [{ ...DOC_SAMPLE_OK, kind: 'manual' }], 'kind "manual"'],
  ['kind が spec の大文字違い', [{ ...DOC_SAMPLE_OK, kind: 'Spec' }], 'kind "Spec"'],
  ['kind が spec の複数形', [{ ...DOC_SAMPLE_OK, kind: 'specs' }], 'kind "specs"'],
  ['checkedAt の書式', [{ ...DOC_SAMPLE_OK, checkedAt: '2026/12/15' }], 'checkedAt'],
  ['同じ資料が2度', [DOC_SAMPLE_OK, { ...DOC_SAMPLE_OK }], '2度'],
  // ページ
  ['page に PDF の通しページが無い', [{ ...DOC_SAMPLE_OK, page: 'p.25', url: 'https://www.mitsubishielectric.co.jp/sample.pdf' }], 'PDF の通しページ'],
  ['page に印刷のページ番号が無い', [{ ...DOC_SAMPLE_OK, page: 'PDF 27/120' }], '印刷のページ番号'],
  // url の綴り
  ['url の途中に空白', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishielectric.co.jp/sam ple.pdf' }], '空白・制御文字'],
  ['url の頭に空白', [{ ...DOC_SAMPLE_OK, url: ' https://www.mitsubishielectric.co.jp/sample.pdf' }], '空白・制御文字'],
  ['url に改行', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishi\nelectric.co.jp/sample.pdf' }], '空白・制御文字'],
  ['url にタブ', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishielectric.co.jp/\tsample.pdf' }], '空白・制御文字'],
  ['URL として解析できない', [{ ...DOC_SAMPLE_OK, url: 'www.mitsubishielectric.co.jp/sample.pdf' }], 'URL として読めない'],
  // スキーム・ユーザ情報・ポート
  ['http', [{ ...DOC_SAMPLE_OK, url: 'http://www.mitsubishielectric.co.jp/sample.pdf' }], 'https でない'],
  ['javascript:', [{ ...DOC_SAMPLE_OK, url: 'javascript:alert(1)' }], 'https でない'],
  ['data:', [{ ...DOC_SAMPLE_OK, url: 'data:text/html,<b>x</b>' }], 'https でない'],
  ['@ の前に許可ドメイン', [{ ...DOC_SAMPLE_OK, url: 'https://mitsubishielectric.co.jp@example.com/sample.pdf' }], 'ユーザ情報'],
  ['ポート付き', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishielectric.co.jp:8080/sample.pdf#page=27' }], 'ポート番号'],
  // ホスト
  ['許可ドメインの外', [{ ...DOC_SAMPLE_OK, url: 'https://www.example.com/sample.pdf' }], '許可ドメイン'],
  ['末尾の綴りだけが同じ別ドメイン', [{ ...DOC_SAMPLE_OK, url: 'https://evilmitsubishielectric.co.jp/sample.pdf' }], '許可ドメイン'],
  ['許可ドメインを頭に付けた別ドメイン', [{ ...DOC_SAMPLE_OK, url: 'https://mitsubishielectric.co.jp.example.com/sample.pdf' }], '許可ドメイン'],
  ['末尾に点のあるホスト', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishielectric.co.jp./sample.pdf' }], '許可ドメイン'],
  // е はキリル文字。解析で punycode（xn--）に直され、許可ドメインと合わない
  ['見た目の似た文字を含む国際化ドメイン', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishi\u0435lectric.co.jp/sample.pdf' }], 'xn--'],
  // # 以降
  ['#page=N 以外の hash', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishielectric.co.jp/sample.pdf#section3' }], '#page=N の形だけ'],
  ['#page と page の食い違い', [{ ...DOC_SAMPLE_OK, url: 'https://www.mitsubishielectric.co.jp/sample.pdf#page=28' }], '#page=28'],
];
const DOC_SAMPLE_OK_COUNT = 6;
const docLinkHolders = dataRecords.filter((r) => 'docLinks' in r);
// 名前に種類の一覧を出す。種類を足した・消したことが check の出力の差分で分かるように
check(`メーカー資料のリンク（docLinks）は kind（${DOC_LINK_KIND_IDS.join('・')}）・title・url（https・許可ドメイン ${DOC_LINK_DOMAINS.length} 個）・page・checkedAt をそろえる`
  + `（保有 ${docLinkHolders.length} 件。判定は正しい見本 ${DOC_SAMPLE_OK_COUNT} 件・壊した見本 ${DOC_SAMPLES_NG.length} 件で確かめる）`, (fail) => {
  const okSamples = [
    [DOC_SAMPLE_OK],
    [{ ...DOC_SAMPLE_OK, kind: 'parameter', url: 'https://www.e-mechatronics.com/sample.pdf', loginRequired: true }],
    [{ ...DOC_SAMPLE_OK, kind: 'replacement', url: 'https://felib.fujielectric.co.jp/sample.pdf', page: '4-12（PDF 88）' }],
    [{ ...DOC_SAMPLE_OK, url: 'https://yaskawa.co.jp/sample.pdf', page: 'p.3（PDF 5）' }],
    // 仕様資料（カタログの定格・外形のページ）。ボタンの文は「仕様資料 ○○カタログ p.12 定格・外形」の形になる
    [{ ...DOC_SAMPLE_OK, kind: 'spec', title: '見本 カタログ', url: 'https://www.fujielectric.co.jp/sample-catalog.pdf#page=14',
      page: 'p.12（PDF 14/60）', section: '定格・外形' }],
    // 大文字のホストは解析で小文字にされ、同じホストとして通る（schema-map.mjs の DOC_LINK_DOMAINS の JSDoc）
    [{ ...DOC_SAMPLE_OK, url: 'https://WWW.MITSUBISHIELECTRIC.CO.JP/sample.pdf#page=27' }],
  ];
  for (const s of okSamples) {
    const p = docLinkProblems(s, DOC_LINK_KIND_IDS);
    if (p.length) fail(`正しい見本 ${s[0].url} で問題が出る … 判定が壊れている: ${p[0]}`);
  }
  // 名前の「判定は見本 N 件」が正しい見本の数も含むので、数をここで合わせる（見本を足して名前の数がずれないように）
  if (okSamples.length !== DOC_SAMPLE_OK_COUNT) fail(`正しい見本の数 ${okSamples.length} が名前の数 ${DOC_SAMPLE_OK_COUNT} と違う`);
  for (const [name, links, want] of DOC_SAMPLES_NG) {
    const p = docLinkProblems(links, DOC_LINK_KIND_IDS);
    if (!p.some((m) => m.includes(want))) fail(`見本「${name}」を「${want}」で落とせない … 判定が壊れている（出た問題: ${p.join(' / ') || 'なし'}）`);
  }
  for (const r of docLinkHolders) {
    for (const p of docLinkProblems(r.docLinks, DOC_LINK_KIND_IDS)) fail(`data/${r.category}.json ${r.id}: ${p}`);
  }
  for (const r of allRecords) {
    for (const k of Object.keys(r)) {
      if (k !== 'docLinks' && /^doc_?links?$/i.test(k)) fail(`${r.id}: キー "${k}" は綴り違い（docLinks）… 資料が画面に出ない`);
    }
  }
});

// ---- 追加: アプリ本体が無変更であること ----------------------------------

check('移行元HTMLが3つとも存在し読み取れる（1a では変更しない）', (fail) => {
  for (const f of ['index.html', 'index_3.html', 'fa-compat.html']) {
    if (!existsSync(join(REPO_ROOT, f))) fail(`${f} が見つからない`);
  }
});

// ---- 移行元から直した値の宣言（D104） ----------------------------------

/**
 * `MIGRATED_VALUE_FIXES` の宣言そのものを確かめる。検査4は宣言を「正」として使うので、
 * 宣言が誤っていれば検査4ごと誤る。ここで宣言の側を移行元・data・出典と突き合わせる。
 *
 * - 宣言が0件なら落とす。宣言を全部消すと検査4が元の厳格さに戻るだけで黙って PASS するので、
 *   「直した値がある」という前提が崩れたことを出力に出す（対象0件で PASS する検査を作らない）。
 * - 同じレコードの同じキーを2度宣言したら落とす（どちらが効くかを並び順に任せない）。
 * - id が移行由来のレコードでない、key が移行元のそのレコードに無いなら落とす
 *   （追加レコードは出典つきで書いたものなので、宣言で直す対象ではない）。
 * - from が移行元の値と違う、to が from と同じなら落とす。
 * - to と remove は、ちょうど片方だけ。remove（キーを消す宣言）は、data にそのキーが無いことまで見る。
 *   検査4 は宣言を当てた移行元のキーを回すので、消したキーが data に残っていても気づけないため。
 * - srcUrl が https でない、レコードの evidence の srcUrl（外形・取付穴は dims、ほかは specs）と違うなら落とす
 *   （data から出典をたどれることと、宣言と data で出典が食い違わないことを守る）。
 * - サーマルリレーの整定範囲は、直したあとも min < max の区間であること（片側だけ直して逆転するのを防ぐ）。
 */
const sourceById = new Map(sourceRecords.map((r) => [r.id, r]));
check(`移行元から直した値の宣言 ${MIGRATED_VALUE_FIXES.length} 件が、移行元・data・出典と食い違っていない（D104）`, (fail) => {
  if (MIGRATED_VALUE_FIXES.length === 0) fail('宣言が0件 … 直した値が無いなら、この検査と宣言の仕組みごと見直す');
  const seenKeys = new Set();
  for (const f of MIGRATED_VALUE_FIXES) {
    const where = `${f.id}.${f.key}`;
    if (seenKeys.has(where)) fail(`${where}: 同じキーを2度宣言している`);
    seenKeys.add(where);
    const src = sourceById.get(f.id);
    if (!src) { fail(`${where}: 移行由来のレコードではない（追加レコードは宣言で直さない）`); continue; }
    if (!(f.key in src)) { fail(`${where}: 移行元のレコードにこのキーが無い`); continue; }
    if (!eq(src[f.key], f.from)) fail(`${where}: from=${JSON.stringify(f.from)} が移行元の値 ${JSON.stringify(src[f.key])} と違う`);
    if ((f.to != null) === (f.remove === true)) fail(`${where}: to（直した値）と remove: true（キーを消す）は、ちょうど片方だけ書く`);
    if (eq(f.to, f.from)) fail(`${where}: to が from と同じ（直していない宣言）`);
    if (!/^https:\/\//.test(f.srcUrl ?? '')) fail(`${where}: srcUrl が https の URL でない`);
    if (!f.decision) fail(`${where}: decision（D番号）が無い`);
    const dst = byId.get(f.id);
    const aspect = ['dims', 'holes'].includes(f.key) ? 'dims' : 'specs';
    const ev = dst?.evidence?.[aspect];
    if (ev?.srcUrl !== f.srcUrl) fail(`${where}: レコードの evidence.${aspect}.srcUrl（${ev?.srcUrl}）が宣言の srcUrl と違う`);
    if (!ev?.srcNote) fail(`${where}: レコードの evidence.${aspect}.srcNote が無い（確かめた範囲を文で残す）`);
    if (f.remove) {
      const specKey = SPEC_MAP[src.category]?.[f.key];
      const topKey = TOP_LEVEL[f.key];
      if (!specKey && !topKey) fail(`${where}: 消すキーの移行先が仕様に無い（data に残っていないことを確かめられない）`);
      if ((specKey && specKey in (dst?.specs ?? {})) || (topKey && topKey in (dst ?? {}))) {
        fail(`${where}: 消す宣言なのに data にキーが残っている`);
      }
    }
    if (src.category === 'thermal') {
      const r = dst?.specs?.[THERMAL_RANGE.to];
      if (!(r && r.min < r.max)) fail(`${where}: 直したあとの ${THERMAL_RANGE.to} が min < max の区間でない（${JSON.stringify(r)}）`);
    }
  }
});

// ---- 結果 ----------------------------------------------------------------

console.log('');
if (failures.length) {
  console.error(`検証失敗: ${failures.length} / ${checkNo} 項目が NG`);
  process.exit(1);
}
console.log(`検証成功: ${checkNo} / ${checkNo} 項目すべて PASS`);
// 対象を走査で決めているので、何を検査したのかを出力に残す（一覧は手で保守しない）
console.log(`  検査対象 ${DATA_CATEGORIES.length} カテゴリ（data/*.json の走査）… ${DATA_CATEGORIES.join(', ')}`);
console.log(`  実データ ${dataRecords.length} 件 (catalog-confirmed) … 移行由来 ${dataRecords.length - added.length} 件 + 追加 ${added.length} 件`);
console.log(`  凍結データ ${seedInv.length + seedSv.length} 件 (provisional・既定非表示)`);
if (seedCollisions.length) {
  console.log(`  ⚠ _seed に検索衝突 ${seedCollisions.length} 組 … 昇格時に曖昧一致リストへ並ぶ`);
  for (const [key, group] of seedCollisions.slice(0, 5)) {
    console.log(`      ${key}: ${group.map((r) => r.model).join(' / ')}`);
  }
  if (seedCollisions.length > 5) console.log(`      ... 他 ${seedCollisions.length - 5} 組`);
}
console.log(`  参照データ ${refMakers.length} 件`);
