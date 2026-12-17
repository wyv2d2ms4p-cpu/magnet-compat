/**
 * カテゴリを1つ足したときに、ビルドからUIの互換判定までが動くことを自動で確かめる。
 *
 * 拡張しやすさは統合の目的そのものなので、口頭の約束ではなくテストとして固定する。
 * ダミーカテゴリ（`data/dummy.json` と `src/categories/dummy.mjs`）を置いてビルドし、
 * UIへ出て互換判定まで動くことを確認したうえで、必ず後始末する。
 *
 * **検査1が保証していないこと。**
 * 検査1「ビルドがコアと build.mjs を書き換えない」は、
 * *開発者がコアを編集していないこと* を見ていない。比較の before はこのテストが
 * 起動した時点のファイル内容で、比較相手は build.mjs を1回走らせた後の内容なので、
 * コアが編集された状態で起動すればその編集は before 側に入り、一致してしまう。
 * 確かめているのは「ビルドがコアを書き換えないこと」だけ。
 * （開発者の編集を見るなら比較の相手は origin であって before ではない。
 *   検査の向きが変わるので、ここでは名前を実態に合わせるにとどめる。）
 *
 * **このテストが通っても、カテゴリ追加に要るファイルが2つとは限らない。**
 * ここは verify-data を走らせないため、追加レコードの規約（検査12）を通っていない。
 * 新カテゴリの `specs` のキーは `tools/schema-map.mjs` の `ADDED_SPEC_KEYS` にも
 * 宣言が要る（未宣言だと検査12で落ちる。PR #27 の破壊テストで確認済み）。
 * 何が要るかは README「カテゴリを追加する」を唯一の記述とする。
 *
 * **候補の段の口（`src/core/tiers.mjs`）もここで見る。** 口（`alternates`・`checkDefs`・
 * `fieldQuestions`）を最初に宣言したのはこのダミー（設計 `docs/design-common-alternates.md` 8-3 の順2）。
 * いまは絶縁変換器（順4）とリミットスイッチ・マイクロスイッチも宣言していて、それぞれの段は
 * `tools/test-insulation-classes.mjs`・`tools/test-limit-switch.mjs` が見る。
 * 利用者0の間に「対象0件で PASS」にしないため、ダミーに口を宣言させ、4つの段と
 * 4つの状態が実際に出ることを件数つきで見る（設計 8-1）。反対側として、口を宣言しない
 * 実在の全カテゴリ・全基準機で、段に分けても候補が1本も増減せず並びも変わらないことを見る。
 *
 *   node tools/test-extensibility.mjs
 */
import { writeFileSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { findChromium } from './find-chromium.mjs';
import { docLinkProblems } from './schema-map.mjs';
import { DOC_LINK_KINDS } from '../src/core/doclinks.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = join(ROOT, 'data', 'dummy.json');
const MOD_FILE = join(ROOT, 'src', 'categories', 'dummy.mjs');
const CORE_FILES = ['src/core/util.mjs', 'src/core/store.mjs', 'src/core/registry.mjs',
  'src/core/compat.mjs', 'src/core/tiers.mjs', 'src/core/evidence.mjs', 'src/core/ui.mjs', 'src/core/app.mjs',
  'src/core/doclinks.mjs',
  'src/index.html', 'build.mjs'];

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${n}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${n}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const before = new Map(CORE_FILES.map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]));

/**
 * メーカー資料のボタン（D119）を見るための仮の資料。実データに docLinks が1件も無い間も、
 * ②③の描画を空振りさせないためにここで持つ（実データは変えない）。DMY-100 が基準機、DMY-110 がその候補。
 * URL は判定と描画にだけ使う文字列で、開かない（このテストは押さない）。
 *
 * - 基準機は仕様・配線・パラメータ（要ログイン）・置換えの4件。②に出るのは仕様・配線・パラメータの3件だけ
 *   （置換え資料は後継・候補のカードに出す。`src/core/doclinks.mjs` の `onConfirm`）。
 * - 候補は仕様・配線・置換えの3件。③のカードには置換えも出る。
 * - 並びはわざと種類の宣言順（仕様 → 配線 → パラメータ → 置換え）と違えて置き、画面が宣言順に並べ直すことを見る。
 *   仕様資料（D119 追記 2026-12-16）は両方とも末尾に置く。データの順のまま出す実装なら仕様が最後に出て落ちる。
 * - 仕様資料は実データにまだ1件も無い。②③に出ることは、ここの仮の資料と smoke の仮の注入（実データの画面に足す）で見る。
 */
const DOC_BASE = [
  { kind: 'replacement', title: 'ダミー 置換え資料', docNo: 'DMY-R1',
    url: 'https://www.mitsubishielectric.co.jp/dummy-replace.pdf', page: 'p.3（PDF 5/20）', checkedAt: '2026-12-15' },
  { kind: 'parameter', title: 'ダミー 取扱説明書（機能編）',
    url: 'https://www.e-mechatronics.com/dummy-param.pdf#page=88', page: '4-12（PDF 88/300）', section: 'パラメータ一覧',
    loginRequired: true, checkedAt: '2026-12-15' },
  { kind: 'wiring', title: 'ダミー 取扱説明書（接続編）', docNo: 'DMY-W1',
    url: 'https://www.mitsubishielectric.co.jp/dummy-wiring.pdf#page=27', page: 'p.25（PDF 27/120）', section: '制御回路端子',
    checkedAt: '2026-12-15' },
  { kind: 'spec', title: 'ダミー カタログ',
    url: 'https://www.mitsubishielectric.co.jp/dummy-catalog.pdf#page=14', page: 'p.12（PDF 14/60）', section: '定格・外形',
    checkedAt: '2026-12-16' },
];
const DOC_CAND = [
  { kind: 'replacement', title: 'ダミー 候補の置換え資料',
    url: 'https://felib.fujielectric.co.jp/dummy-cand-replace.pdf', page: 'p.7（PDF 9/40）', checkedAt: '2026-12-15' },
  { kind: 'wiring', title: 'ダミー 候補の取扱説明書',
    url: 'https://www.fujielectric.co.jp/dummy-cand-wiring.pdf#page=31', page: 'p.29（PDF 31/200）', section: '主回路端子',
    checkedAt: '2026-12-15' },
  { kind: 'spec', title: 'ダミー 候補のカタログ', docNo: 'DMY-S2',
    url: 'https://www.fujielectric.co.jp/dummy-cand-catalog.pdf#page=9', page: 'p.7（PDF 9/48）', section: '定格・取付寸法',
    checkedAt: '2026-12-16' },
];

/**
 * 画面に出る資料の種類の並び（D119 追記 2026-12-16 の推奨：仕様 → 配線 → パラメータ → 置換え）。
 *
 * `DOC_LINK_KINDS` から作らずに書き下す。宣言から作ると、宣言の並びを入れ替えても「画面が宣言どおり」で通り、
 * 並びそのものは検査されない。宣言を変えるときはここも変えることになり、それが並びを変えた記録になる。
 */
const DOC_KIND_ORDER = ['spec', 'wiring', 'parameter', 'replacement'];

/**
 * 画面の防御を見るための壊れた資料（verify-data を通さずに build だけされた場合の備え。`src/core/doclinks.mjs`）。
 * 1件目は https で、資料名・節・url に `<`・`"` を含む。画面が壊れずにボタン1つになり、文と href が
 * データの綴りのまま読めること。残りは javascript:・data:・大文字の JavaScript:・頭に空白の javascript: で、
 * ボタンにならないこと。トルクは他のダミーの窓（±30%）の外に置き、ほかの画面の候補に混ざらないようにする。
 */
const DOC_HOSTILE = [
  { kind: 'wiring', title: '<b>太字</b> "資料" <img src=x onerror=alert(1)>',
    url: 'https://www.mitsubishielectric.co.jp/a.pdf?q="><script>alert(1)</script>', page: 'p.1（PDF 1）',
    section: '<i>節</i>', checkedAt: '2026-12-15' },
  { kind: 'parameter', title: 'JS の資料', url: 'javascript:alert(1)', page: 'p.2（PDF 2）', checkedAt: '2026-12-15' },
  { kind: 'parameter', title: 'data の資料', url: 'data:text/html,<script>alert(1)</script>', page: 'p.3（PDF 3）', checkedAt: '2026-12-15' },
  { kind: 'parameter', title: '大文字の JS の資料', url: 'JavaScript:alert(1)', page: 'p.4（PDF 4）', checkedAt: '2026-12-15' },
  { kind: 'parameter', title: '空白付きの JS の資料', url: ' javascript:alert(1)', page: 'p.5（PDF 5）', checkedAt: '2026-12-15' },
];

const DUMMY_DATA = [
  { id: 'DUMMY-H', category: 'dummy', maker: 'テスト', model: 'DMY-X9', modelStatus: 'catalog-confirmed',
    dims: { w: 10, h: 20, d: 30 }, mounting: 'DINレール', specs: { torqueNm: 9 },
    evidence: { model: { state: 'verified' }, dims: { state: 'verified' }, specs: { state: 'verified' } },
    docLinks: DOC_HOSTILE },
  { id: 'DUMMY-1', category: 'dummy', maker: 'テスト', model: 'DMY-100', modelStatus: 'catalog-confirmed',
    compatKey: 'D-100', dims: { w: 10, h: 20, d: 30 }, mounting: 'DINレール',
    specs: { torqueNm: 100 },
    evidence: { model: { state: 'verified' }, dims: { state: 'verified' }, specs: { state: 'verified' } },
    docLinks: DOC_BASE },
  { id: 'DUMMY-2', category: 'dummy', maker: 'テスト', model: 'DMY-110', modelStatus: 'catalog-confirmed',
    compatKey: 'D-100', dims: { w: 10, h: 20, d: 30 }, mounting: 'DINレール',
    specs: { torqueNm: 110 },
    evidence: { model: { state: 'verified' }, dims: { state: 'verified' }, specs: { state: 'verified' } },
    docLinks: DOC_CAND },
];

/**
 * 段の検査用のレコード。トルクを互いの窓（±30%）の外に離し、基準機どうしが候補に混ざらないようにする
 * （DMY-100 の「互換判定が動く」＝候補1件も、この離し方で保っている）。
 *
 *   DUMMY-10 … 4段がそろう基準機。後継 DUMMY-11、窓で DUMMY-12、口で DUMMY-13（分類）・DUMMY-14（2台）
 *   DUMMY-30 … 判定条件がすべて一致が0件で、下の段だけがある基準機（D8 の1行）
 *   DUMMY-40 … 判定一致と下の段の両方がある基準機（「候補No.1」が判定一致の先頭にだけ付く）
 *   DUMMY-20 … 口が登録に無い id を返す基準機（例外で止まる）。画面では開かない
 *   DUMMY-S  … シリーズ単位。口が返しても下の段に入らない
 *   DUMMY-60 … 後継 DUMMY-61 だけがあり、ほかの段が0件の基準機。後継とは取付穴（`holeMm`。`onSuccessor` を宣言した行）が違う。
 *              段を分けない画面（`viewResult` の `split` が偽）でも、後継のカードに確認項目が出ることを見る（D101。PR #91）
 *
 * 確認項目の値は、4状態がそろうように置く：電源電圧（equal）・出力（set）・絶縁耐圧（equal、候補側に無い）。
 */
const EV = { model: { state: 'verified' }, dims: { state: 'verified' }, specs: { state: 'verified' } };
const tierDevice = (id, model, maker, specs, extra = {}) => ({
  id, category: 'dummy', maker, model, modelStatus: 'catalog-confirmed',
  dims: { w: 10, h: 20, d: 30 }, mounting: 'DINレール', specs, evidence: EV, ...extra });
DUMMY_DATA.push(
  tierDevice('DUMMY-10', 'DMY-1000', 'テスト', { torqueNm: 1000, supplyV: 24, outputs: ['A'], insulationKV: 2 },
    { successorId: 'DUMMY-11' }),
  tierDevice('DUMMY-11', 'DMY-1000N', 'テスト', { torqueNm: 1000, supplyV: 24, outputs: ['A'], insulationKV: 2 }),
  tierDevice('DUMMY-12', 'DMY-1050', 'テスト', { torqueNm: 1050, supplyV: 24, outputs: ['A'], insulationKV: 2 }),
  tierDevice('DUMMY-13', 'OTH-3000', '別テスト', { torqueNm: 3000, supplyV: 24, outputs: ['A', 'B'] }),
  tierDevice('DUMMY-14', 'OTH-5000', '別テスト', { torqueNm: 5000, supplyV: 100, outputs: ['A'], insulationKV: 2 }),
  tierDevice('DUMMY-20', 'DMY-20000', 'テスト', { torqueNm: 20000 }),
  tierDevice('DUMMY-30', 'DMY-70000', 'テスト', { torqueNm: 70000, supplyV: 24, outputs: ['A'], insulationKV: 2 }),
  tierDevice('DUMMY-40', 'DMY-200000', 'テスト', { torqueNm: 200000, supplyV: 24, outputs: ['A'], insulationKV: 2 }),
  tierDevice('DUMMY-41', 'DMY-205000', 'テスト', { torqueNm: 205000, supplyV: 24, outputs: ['A'], insulationKV: 2 }),
  tierDevice('DUMMY-S', 'DMY-□□', 'テスト', { torqueNm: 900000 }, { modelScope: 'series' }),
  tierDevice('DUMMY-60', 'DMY-3000000', 'テスト', { torqueNm: 3000000, holeMm: 4 }, { successorId: 'DUMMY-61' }),
  tierDevice('DUMMY-61', 'DMY-3000000N', 'テスト', { torqueNm: 3000000, holeMm: 5 }),
);

const DUMMY_MODULE = `import { registerCategory } from '../core/registry.mjs';
import { withinWindow, preferTrue, ascending } from '../core/compat.mjs';
import { MAKER_TODO } from '../core/tiers.mjs';
registerCategory({
  id: 'dummy', label: 'ダミー', group: 'test',
  specDefs: [{ key: 'torqueNm', label: '定格トルク', unit: 'N·m', primary: true, format: (v) => \`\${v}N·m\` }],
  gate: (a, m) => withinWindow(a.specs?.torqueNm, m.specs?.torqueNm, 0.3),
  rank: (a, b) => preferTrue(a.mountingMatch, b.mountingMatch) || ascending(a.diff, b.diff),
  summary: (d) => [{ label: '定格トルク', value: \`\${d.specs.torqueNm}N·m\` }],
  alternates: (m, ctx) => DUMMY_ALT[ctx.probe || m.id] || [],
  checkDefs: [
    { key: 'supplyV', label: '電源電圧', read: (d) => d.specs?.supplyV, compare: 'equal', format: (v) => \`\${v}V\`,
      whenDiffers: '盤に来ている電源を確認してください。', todo: () => '電源を確かめる' },
    { key: 'outputs', label: '出力', read: (d) => d.specs?.outputs, compare: 'set',
      whenField: '今使っている出力を確認してください。', todo: () => '出力を確かめる' },
    { key: 'insulationKV', label: '絶縁耐圧', short: '耐圧', read: (d) => d.specs?.insulationKV, compare: 'equal' },
    // 段・台数・ルールが applies と read の3つ目の引数で読めるか（checkRows の place）。ルール「テスト用の4台」のカードにだけ出る
    // 基準と候補で相手が違うので値は違う。equalOrField で「現場で確認」にし、やることの文を持たせる
    { key: 'placeSeen', label: '置き場所', compare: 'equalOrField', todo: () => '置き場所を確かめる',
      applies: (m, c, place) => place?.tier === 'rework' && place?.rule === 'テスト用の4台',
      read: (d, other, place) => \`\${place.tier}・\${place.qty}台・\${place.rule}・相手 \${other.id}\` },
    // 後継のカードでも比べる行（onSuccessor。D101）。どちらかが値を持つ組だけに出し、ほかのダミーの組の画面を変えない
    { key: 'holeMm', label: '取付穴', read: (d) => d.specs?.holeMm, compare: 'equal', onSuccessor: true,
      applies: (m, c) => m.specs?.holeMm != null || c.specs?.holeMm != null,
      whenDiffers: '取付穴が違います。', todo: () => '取付穴を確かめる' },
  ],
  // 別メーカーの行を項目の間に置き、宣言の順（電源 → 出力）とも状態の順（違う → 現場で確認）とも違う並びにする
  todoOrder: ['outputs', MAKER_TODO, 'supplyV', 'placeSeen', 'holeMm'],
  fieldQuestions: (m) => (m.id === 'DUMMY-10' ? ['第2出力の配線を使っているか'] : []),
});
const dummyClassMatch = (id) => ({ tier: 'classMatch', parts: [{ id, qty: 1 }] });
const DUMMY_ALT = {
  // 下の2件だけが下の段に残る。残りの5件は基準機自身・シリーズ単位・上の段の型式・重複で、コアが落とす
  'DUMMY-10': [dummyClassMatch('DUMMY-13'), { tier: 'rework', parts: [{ id: 'DUMMY-14', qty: 2 }], rule: 'テスト用の2台' },
    { tier: 'rework', parts: [{ id: 'DUMMY-13', qty: 2 }], rule: 'テスト用の2台' },
    dummyClassMatch('DUMMY-10'), dummyClassMatch('DUMMY-S'), dummyClassMatch('DUMMY-11'), dummyClassMatch('DUMMY-12')],
  'DUMMY-20': [dummyClassMatch('DUMMY-NOT-REGISTERED')],
  'DUMMY-30': [dummyClassMatch('DUMMY-13')],
  'DUMMY-40': [dummyClassMatch('DUMMY-13')],
  modelKey: [{ tier: 'classMatch', parts: [{ id: 'DUMMY-13', qty: 1, model: 'OTH-3000X' }] }],
  // 台数は 1・2・4 だけ（docs/design-insulation-converter.md 17-7 の1）。3 はルールの書き間違いとして止める
  qty3: [{ tier: 'rework', parts: [{ id: 'DUMMY-14', qty: 3 }], rule: 'テスト用の3台' }],
  // 同じ型式を rule 違いで2枚（2台と4台）。3件目は1件目と id も rule も同じなので落ちる（17-7 の2）
  ruleTwice: [{ tier: 'rework', parts: [{ id: 'DUMMY-14', qty: 2 }], rule: 'テスト用の2台' },
    { tier: 'rework', parts: [{ id: 'DUMMY-14', qty: 4 }], rule: 'テスト用の4台' },
    { tier: 'rework', parts: [{ id: 'DUMMY-14', qty: 1 }], rule: 'テスト用の2台' }],
  upperTier: [{ tier: 'exact', parts: [{ id: 'DUMMY-13', qty: 1 }] }],
};
`;

/* ---------- 候補の段（node） ---------- */

/** 実在の全カテゴリとダミーを読み込む。loadDevices は保管庫を丸ごと置き換えるので1回で読む */
async function loadAll() {
  const url = (p) => pathToFileURL(join(ROOT, p)).href;
  const mods = {
    store: await import(url('src/core/store.mjs')),
    registry: await import(url('src/core/registry.mjs')),
    compat: await import(url('src/core/compat.mjs')),
    tiers: await import(url('src/core/tiers.mjs')),
  };
  for (const f of readdirSync(join(ROOT, 'src', 'categories')).sort()) {
    if (f.endsWith('.mjs')) await import(url(`src/categories/${f}`));
  }
  mods.store.loadDevices(readdirSync(join(ROOT, 'data')).filter((f) => f.endsWith('.json')).sort()
    .flatMap((f) => JSON.parse(readFileSync(join(ROOT, 'data', f), 'utf8'))));
  return mods;
}

/** 例外で止まるか。止まったときの文言も返す（「別の理由で落ちた」を通さないため） */
function thrown(fn) {
  try { fn(); return ''; } catch (e) { return String(e.message || e); }
}

async function tierUnitChecks() {
  const { store, registry, compat, tiers: T } = await loadAll();
  const dummy = registry.getCategory('dummy');
  const byId = (id) => store.store.byId.get(id);
  const ids = (cs) => cs.map((c) => c.id).join(',');

  /**
   * 口を宣言しないカテゴリは画面が変わらない（設計 8-1）。
   * 並び・中身まで見るのは、振り分けで順番が崩れると「候補No.1」の付く候補が変わるため。
   * 基準機の数を名前に入れて、対象0件で通る形にしない。
   * 口を宣言したカテゴリ（絶縁変換器。順4）はここから外す。宣言したカテゴリの上の2段が
   * `computeCompatibles` と同じことは `tools/test-insulation-classes.mjs` が見る。
   */
  const declares = (c) => c.alternates || c.checkDefs || c.fieldQuestions;
  const all = registry.allCategories().filter((c) => c.id !== 'dummy');
  const real = all.filter((c) => !declares(c));
  const declared = all.filter(declares);
  let bases = 0;
  const bad = [];
  for (const cat of real) {
    for (const m of store.devicesOf(cat.id)) {
      bases++;
      const list = compat.computeCompatibles(m, cat, {});
      const t = T.computeTiers(m, cat, {});
      // 2つの段で list を割り切るので、各段が list の振り分けと中身・並びまで同じなら増減も無い
      const same = JSON.stringify(t.successor) === JSON.stringify(list.filter((c) => c.isSuccessor))
        && JSON.stringify(t.exact) === JSON.stringify(list.filter((c) => !c.isSuccessor));
      if (!same || t.classMatch.length || t.rework.length) bad.push(m.model);
    }
  }
  check(`口を宣言しない全${real.length}カテゴリ・全基準機（${bases}台）で、computeTiers の後継＋判定一致が`
    + ' computeCompatibles と中身も並びも同じで、下の段が空',
  bases > 0 && bad.length === 0,
  `${bad.slice(0, 5).join(' ')}（口を宣言して対象から外したカテゴリ: ${declared.map((c) => c.id).join(' ') || 'なし'}）`);

  /**
   * 後継のカードに確認項目を付けるのは、`checkDefs` の行に `onSuccessor` を宣言したカテゴリだけ
   * （docs/design-limit-switch.md 2-5 の D101）。上の検査は口を宣言したカテゴリ（絶縁変換器など）を外しているので、
   * ここでは口の有無に関わらず、`onSuccessor` を宣言しない全カテゴリで後継の段が `computeCompatibles` の振り分けと
   * 中身も並びも同じことを見る。後継のカードの枚数を名前に入れ、0枚で通る形にしない。
   */
  const onSucc = (c) => (c.checkDefs || []).some((d) => d.onSuccessor === true);
  const noSuccDecl = all.filter((c) => !onSucc(c));
  let succCards = 0;
  const succBad = [];
  for (const cat of noSuccDecl) {
    for (const m of store.devicesOf(cat.id)) {
      const want = compat.computeCompatibles(m, cat, {}).filter((c) => c.isSuccessor);
      const got = T.computeTiers(m, cat, {}).successor;
      succCards += got.length;
      if (JSON.stringify(got) !== JSON.stringify(want) || got.some((c) => c.checks || c.guide)) succBad.push(`${cat.id}:${m.model}`);
    }
  }
  check(`onSuccessor を宣言しない全${noSuccDecl.length}カテゴリで、後継のカード（${succCards}枚）は computeCompatibles の振り分けと`
    + '中身も並びも同じで、確認項目・やることを持たない',
  noSuccDecl.length > 0 && succCards > 0 && succBad.length === 0,
  `${succBad.slice(0, 5).join(' ')}（宣言したカテゴリ: ${all.filter(onSucc).map((c) => c.id).join(' ') || 'なし'}）`);

  /** 4段がそれぞれ1件以上。基準機自身・シリーズ単位・上の段の型式・重複は下の段に入らない */
  const t10 = T.computeTiers(byId('DUMMY-10'), dummy, {});
  const counts = T.TIERS.map((t) => t10[t.id].length);
  check(`ダミーの口で4段がそれぞれ1件以上出る（後継 ${counts[0]}・判定一致 ${counts[1]}・分類 ${counts[2]}・配線/台数 ${counts[3]}）`,
    counts.every((k) => k >= 1), counts.join('/'));
  check('口が返した7件のうち、基準機自身・シリーズ単位・後継・判定一致の型式と重複は下の段に入らない（上の段が勝つ）',
    ids(t10.successor) === 'DUMMY-11' && ids(t10.exact) === 'DUMMY-12'
    && ids(t10.classMatch) === 'DUMMY-13' && ids(t10.rework) === 'DUMMY-14' && t10.rework[0].qty === 2,
    `分類 ${ids(t10.classMatch)} / 配線・台数 ${ids(t10.rework)}`);

  /** 4状態がそれぞれ1行以上。状態は下の段のカードにだけ付く */
  const rows = [...t10.classMatch, ...t10.rework].flatMap((c) => c.checks);
  const stateCounts = T.CHECK_STATES.map((s) => rows.filter((r) => r.state === s.id).length);
  check(`確認項目の4状態がそれぞれ1行以上出る（${T.CHECK_STATES.map((s, i) => `${s.label} ${stateCounts[i]}`).join('・')}）`,
    stateCounts.every((k) => k >= 1), stateCounts.join('/'));

  /**
   * 下の段のカードの要約とやること（設計 2-7-3・2-7-4）。どちらの候補も別メーカー。
   * DUMMY-13 は出力が現場で確認・耐圧が未登録、DUMMY-14 は電源が違う。やることはカテゴリの `todoOrder`
   * （出力 → 別メーカー → 電源）の順で、未登録の行は件数と短い言い方で必ず最後に出る。
   */
  const g13 = t10.classMatch[0].guide;
  const g14 = t10.rework[0].guide;
  const MAKER_LINE = '別メーカーのため、端子の並びを確認して配線する';
  check('下の段のやることはカテゴリの todoOrder の順で、別メーカーの行はその位置、未登録の行は件数と短い言い方で最後に出る',
    JSON.stringify(g13.todos) === JSON.stringify(['出力を確かめる', MAKER_LINE, '登録の無い項目が 1 件ある（耐圧）。詳細で確認'])
    && JSON.stringify(g14.todos) === JSON.stringify([MAKER_LINE, '電源を確かめる']),
    `${JSON.stringify(g13.todos)} / ${JSON.stringify(g14.todos)}`);
  check('要約の「同じ」「違う」は短い言い方で、未登録はどちらにも入らず、詳細の件数は「同じ」を含む項目の数',
    g13.same.join('・') === '電源電圧' && g13.differs.join('・') === '出力' && g13.count === 3
    && g14.same.join('・') === '出力・耐圧' && g14.differs.join('・') === '電源電圧' && g14.count === 3,
    `${JSON.stringify(g13)} / ${JSON.stringify(g14)}`);
  const noTodo = { ...dummy, checkDefs: dummy.checkDefs.map((d) => (d.key === 'supplyV' ? { ...d, todo: undefined } : d)),
    todoOrder: ['outputs', T.MAKER_TODO] };
  const noTodoErr = thrown(() => T.computeTiers(byId('DUMMY-10'), noTodo, {}));
  check('「違う」の項目にやることの文が無ければ、やることから黙って落とさず例外で止まる',
    noTodoErr.includes('supplyV') && noTodoErr.includes('todo'), noTodoErr || '例外が出ない');

  /**
   * rework の台数と重複（`docs/design-insulation-converter.md` 17-7 の1・2）。
   * 台数 3 は例外で止まる。同じ型式を rule 違いで返すと2枚とも残り、id と rule が同じ2件目は落ちる。
   * 4台のカードでは、段・台数・ルールが applies と read の3つ目の引数で読める（17-7 の3）。
   */
  const qty3 = thrown(() => T.computeTiers(byId('DUMMY-10'), dummy, { probe: 'qty3' }));
  check('rework の台数は 1・2・4 だけで、3台を返す口は例外で止まる', qty3.includes('qty は 1・2・4'), qty3 || '例外が出ない');
  const twice = T.computeTiers(byId('DUMMY-10'), dummy, { probe: 'ruleTwice' }).rework;
  check('rework では同じ型式を rule 違いで返すと2枚とも残り、id と rule が同じ2件目は1枚にまとまる',
    twice.map((c) => `${c.id}×${c.qty}:${c.rule}`).join(' ') === 'DUMMY-14×2:テスト用の2台 DUMMY-14×4:テスト用の4台',
    twice.map((c) => `${c.id}×${c.qty}:${c.rule}`).join(' ') || '0枚');
  const seen = twice.map((c) => c.checks.find((r) => r.key === 'placeSeen'));
  check('確認項目の applies と read は3つ目の引数で段・台数・ルールを読め、read の2つ目の引数は相手の機器',
    !seen[0] && seen[1]?.base === 'rework・4台・テスト用の4台・相手 DUMMY-14' && seen[1]?.cand === 'rework・4台・テスト用の4台・相手 DUMMY-10',
    JSON.stringify(seen));

  /** 同じなら「同じ」、違えば「現場で確認」、欠けは「未登録」（17-11 の3） */
  const eof = (b, c) => T.checkStateOf(T.compareValues('equalOrField', b, c));
  check('比べ方 equalOrField は、同じなら「同じ」、違えば「違う」ではなく「現場で確認」、片方が無ければ「未登録」',
    eof('a', 'a') === 'same' && eof('a', 'b') === 'field' && eof('a', undefined) === 'missing',
    `${eof('a', 'a')} / ${eof('a', 'b')} / ${eof('a', undefined)}`);

  /** 共通の比べ方は、片方でも値が無ければ unknown（match に倒さない。設計 6章） */
  const samples = { equal: 'x', set: ['x'], range: { min: 1, max: 2 }, fits: { min: 1, max: 2 }, window: 10, atMost: 10, equalOrField: 'x' };
  const names = Object.keys(T.COMPARES);
  // 例外も「unknown を返さなかった」に数える（欠けを書式違いとして止めるのは、未登録を隠すのと同じ結果になる）
  const verdictOf = (name, b, c) => { try { return T.compareValues(name, b, c, { ratio: 0.3 }).verdict; } catch { return 'throw'; } };
  const notUnknown = names.filter((name) => [[undefined, samples[name]], [samples[name], undefined],
    [null, samples[name]], [samples[name], '']].some(([b, c]) => verdictOf(name, b, c) !== 'unknown'));
  check(`共通の比べ方 ${names.length} 種（${names.join('・')}）は、片方でも値が無ければ unknown を返す`,
    names.length === Object.keys(samples).length && notUnknown.length === 0, notUnknown.join(' '));

  /** 口は登録済みの id しか指せず、型式の文字列を作れない（設計 1-2 の3） */
  const unregistered = thrown(() => T.computeTiers(byId('DUMMY-20'), dummy, {}));
  check('口が登録に無い id を返したら例外で止まる', unregistered.includes('登録に無い id'), unregistered || '例外が出ない');
  const modelKey = thrown(() => T.computeTiers(byId('DUMMY-10'), dummy, { probe: 'modelKey' }));
  check('口が部品に型式の文字列（model）を付けたら例外で止まる', modelKey.includes('知らないキー model'), modelKey || '例外が出ない');
  const upper = thrown(() => T.computeTiers(byId('DUMMY-10'), dummy, { probe: 'upperTier' }));
  check('口は上の2段（後継・判定一致）に候補を足せない', upper.includes('口から足せません'), upper || '例外が出ない');
}

/* ---------- 候補の段（画面） ---------- */

/** ③の候補を、ゾーン見出しと DOM順の所属で拾う（smoke の resultZones と同じ読み方） */
async function zonesOf(page) {
  return page.evaluate(() => {
    const zones = [];
    for (const el of document.getElementById('app').children) {
      if (el.classList.contains('zone-head')) zones.push({ title: el.querySelector('.t').textContent.trim(), cards: [] });
      else if (el.classList.contains('card')) {
        if (!zones.length) zones.push({ title: '', cards: [] });
        zones[zones.length - 1].cards.push({
          model: el.querySelector('.model').textContent.trim(),
          badges: [...el.querySelectorAll('.badge')].map((b) => b.textContent.trim()),
          checks: !!el.querySelector('.checks'),
          qty: el.querySelector('.qty')?.textContent.trim() || '',
        });
      }
    }
    return zones;
  });
}

async function openResult(page, model) {
  const back = (await page.$('[data-act="reset"]')) || (await page.$('[data-act="step"][data-v="1"]'));
  if (back) await back.click();
  await page.fill('#q', model);
  await page.click('[data-act="search"]');
  await page.waitForSelector('.model.big');
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(200);
}

/**
 * 断定語（設計 8-1）。smoke の `③に「容量不足」「使用不可」など…` と同じ形で、新しい段を持つ画面を見る。
 * 下の段は判定条件を満たしていない候補なので、使える・使えないを画面が言うと、そのまま嘘になる。
 */
const ASSERTIVE = /交換可|互換品です|使用可|使用できません/;

async function tierScreenChecks(page) {
  const LOWER = ['分類が一致・違いあり', '配線変更または台数増が必要'];
  const texts = [];

  await openResult(page, 'DMY-1000');
  const z10 = await zonesOf(page);
  texts.push(await page.textContent('#app'));
  check(`4段がそろう画面に、中身のある段の見出しが段の順に出る（${z10.length}段）`,
    z10.map((z) => z.title).join('|') === 'メーカー指定の後継品|判定条件がすべて一致|' + LOWER.join('|')
    && z10.every((z) => z.cards.length >= 1),
    z10.map((z) => `${z.title || '(見出し無し)'}:${z.cards.length}件`).join(' → '));
  const count10 = await page.$eval('.panel > .sub', (e) => e.textContent.replace(/\s+/g, ' ').trim());
  check('段を持つ画面の件数は段ごとで、合計を「互換品候補」と呼ばない',
    count10 === z10.map((z) => `${z.title} ${z.cards.length}件`).join(' / ') && !count10.includes('互換品候補'), count10);
  const lowerCards = z10.filter((z) => LOWER.includes(z.title)).flatMap((z) => z.cards);
  const upperCards = z10.filter((z) => !LOWER.includes(z.title)).flatMap((z) => z.cards);
  check(`下の段のカード（${lowerCards.length}枚）は「別メーカー」を名乗り、「他社互換」を名乗らない`,
    lowerCards.length > 0 && lowerCards.every((c) => c.badges.includes('別メーカー') && !c.badges.includes('他社互換')),
    lowerCards.map((c) => `${c.model}:${c.badges.join(',')}`).join(' '));
  check('確認項目の表は下の段のカードにだけ出る',
    lowerCards.every((c) => c.checks) && upperCards.every((c) => !c.checks));
  const marks = await page.$$eval('.ck-row', (els) => els.map((e) => [e.className, e.querySelector('.ck-mark').textContent.trim()]));
  const want = [['ck-differs', '△ 違う'], ['ck-missing', '？ 未登録・現物で確認'], ['ck-field', '◇ 現場で確認'], ['ck-same', '✓ 同じ']];
  check(`4状態がそれぞれ1行以上、コアの印と文言で出る（${want.map(([k]) => `${k.slice(3)} ${marks.filter(([c]) => c.includes(k)).length}`).join('・')}）`,
    want.every(([k, t]) => marks.some(([c, m]) => c.includes(k) && m === t)), JSON.stringify(marks));
  const rework = z10.find((z) => z.title === LOWER[1])?.cards[0];
  check('2台の候補は型式の横に「× 2台」が出て、型式は登録された綴りのまま',
    rework?.model === 'OTH-5000' && rework?.qty === '× 2台', JSON.stringify(rework));
  // classMatch は1台で置き換える段なので台数を出さない（rework だけ「× 1台」も出す。17-11 の4。実データの × 1台は smoke の WRPP が見る）
  const classCards = z10.find((z) => z.title === LOWER[0])?.cards ?? [];
  check('分類が一致・違いありのカードには台数（× N台）を出さない',
    classCards.length > 0 && classCards.every((c) => c.qty === ''), JSON.stringify(classCards));
  const fq = await page.evaluate(() => {
    const kids = [...document.getElementById('app').children];
    const i = kids.findIndex((e) => e.classList.contains('field-q'));
    const first = kids.findIndex((e) => e.classList.contains('zone-head') || e.classList.contains('card'));
    return { n: document.querySelectorAll('.field-q').length, before: i >= 0 && i < first,
      title: document.querySelector('.field-q b')?.textContent.trim() };
  });
  check('「交換前に現場で確かめること」が候補より前に1回だけ出る',
    fq.n === 1 && fq.before && fq.title === '交換前に現場で確かめること', JSON.stringify(fq));

  /** 判定一致が0件で下の段だけ：D8 の1行、0件パネルを出さない、先頭の候補でも「候補No.1」を付けない */
  await openResult(page, 'DMY-70000');
  const z30 = await zonesOf(page);
  texts.push(await page.textContent('#app'));
  const d8 = await page.evaluate(() => {
    const kids = [...document.getElementById('app').children];
    const i = kids.findIndex((e) => e.classList.contains('tier-none'));
    const head = kids.findIndex((e) => e.classList.contains('zone-head'));
    return { text: kids[i]?.textContent.trim(), before: i >= 0 && i < head, empty: !!document.querySelector('.empty-note') };
  });
  check('判定条件がすべて一致が0件で下の段だけあるとき、見出しと「判定条件がすべて一致する候補はありません。」を下の段の前に出す',
    z30.length === 1 && z30[0].title === LOWER[0] && d8.text === '判定条件がすべて一致する候補はありません。'
    && d8.before && !d8.empty, JSON.stringify({ z30, d8 }));
  const numbered30 = z30.flatMap((z) => z.cards).filter((c) => c.badges.includes('候補No.1'));
  check('下の段の候補が画面の先頭でも「候補No.1」は付かない',
    z30[0]?.cards.length > 0 && numbered30.length === 0, numbered30.map((c) => c.model).join(' '));

  /** 判定一致と下の段の両方：「候補No.1」は判定一致の先頭の1枚にだけ付く（付く側が消えても通る検査にしない） */
  await openResult(page, 'DMY-200000');
  const z40 = await zonesOf(page);
  texts.push(await page.textContent('#app'));
  const numbered40 = z40.flatMap((z) => z.cards.filter((c) => c.badges.includes('候補No.1')).map((c) => `${z.title}:${c.model}`));
  check('「候補No.1」は判定条件がすべて一致の先頭にだけ付き、下の段には付かない',
    numbered40.join(' ') === '判定条件がすべて一致:DMY-205000', numbered40.join(' ') || '(なし)');

  const hit = texts.map((t) => (t.match(ASSERTIVE) || [])[0]).filter(Boolean);
  check(`新しい段を持つ画面（${texts.length}画面）に断定語（交換可・互換品です・使用可・使用できません）が出ない`,
    texts.length === 3 && hit.length === 0, hit.join(' '));

  /**
   * 後継の段だけがあり、ほかの段が0件の基準機（DUMMY-60）。段が1つなので見出しを出さず（`split` が偽）、
   * `viewResult` は段に分けない並びを描く。その並びでも、`onSuccessor` の行（取付穴）が違う後継のカードに、
   * 下の段と同じ要約・やること・確認項目の詳細が出ることを見る（D101。PR #91 で直した穴）。
   * 段の組み立て（`tiersOf`）は確認項目を付けているので、画面に出なければ描く側が古い配列を描いている。
   */
  await openResult(page, 'DMY-3000000');
  const z60 = await zonesOf(page);
  const card60 = await page.$eval('#app .card', (e) => e.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
  check('後継だけがある基準機（段を分けない画面）でも、取付穴の違う後継のカードに要約・やること・確認項目の詳細が出る',
    z60.length === 1 && z60[0].title === '' && z60[0].cards.length === 1 && z60[0].cards[0].model === 'DMY-3000000N'
    && z60[0].cards[0].badges.includes('メーカー後継品') && !z60[0].cards[0].badges.includes('候補No.1')
    && card60.includes('違う：取付穴') && card60.includes('この候補を使うときにやること') && card60.includes('取付穴を確かめる')
    && card60.includes('確認項目の詳細（1件）'),
    `${JSON.stringify(z60)} / ${card60.slice(0, 300)}`);
}

/* ---------- メーカー資料のボタン（D119） ---------- */

/** 画面の資料ボタンを読む。`scope` は②なら `#app`、③なら候補カード */
async function docButtons(page, scope) {
  return page.$$eval(`${scope} .doc-links a`, (els) => els.map((a) => ({
    kind: a.dataset.kind, href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') || '',
    text: a.textContent.replace(/\s+/g, ' ').trim(),
  })));
}

/** データの1件と画面のボタン1つが合っているか。合わない点を文で返す */
function docMismatch(want, got) {
  if (!got) return `${want.kind}: ボタンが無い`;
  const bad = [];
  if (got.kind !== want.kind) bad.push(`種類 ${got.kind}`);
  if (got.href !== want.url) bad.push(`href ${got.href}`);
  if (got.target !== '_blank') bad.push(`target ${got.target}`);
  if (!got.rel.split(/\s+/).includes('noopener')) bad.push(`rel ${got.rel}`);
  if (!got.text.includes(want.page)) bad.push('文にページが無い');
  if (!got.text.includes(want.title)) bad.push('文に資料名が無い');
  if (want.section && !got.text.includes(want.section)) bad.push('文に節が無い');
  if (!!want.loginRequired !== got.text.includes('要ログイン')) bad.push('要ログインの表示が合わない');
  return bad.length ? `${want.kind}: ${bad.join('・')}` : '';
}

async function docLinkScreenChecks(page, requests) {
  const order = DOC_LINK_KINDS.map((k) => k.id);
  const byOrder = (links) => [...links].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  // ②：DMY-100。置換えを除いた2件が、種類の宣言順に出る
  await page.click('[data-act="step"][data-v="2"]');
  await page.waitForSelector('.model.big');
  const confirmWant = byOrder(DOC_BASE.filter((l) => l.kind !== 'replacement'));
  const confirmGot = await docButtons(page, '#app');
  const confirmBad = confirmWant.map((w, i) => docMismatch(w, confirmGot[i])).filter(Boolean);
  check(`②に既設品の資料ボタンが ${confirmWant.length} 個（仕様・配線・パラメータ。置換えは出さない）、宣言順で出て、`
    + 'href がデータの url・target="_blank"・rel="noopener"・文に資料名とページ・要ログインの資料にだけ「要ログイン」',
  confirmGot.length === confirmWant.length && confirmBad.length === 0,
  `${confirmBad.join(' / ')} / 画面 ${JSON.stringify(confirmGot)}`);

  // ③：DMY-110 のカードに、置換えを含む2件が宣言順で出る
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForSelector('.card');
  const cardWant = byOrder(DOC_CAND);
  const cardGot = await docButtons(page, '#app .card');
  const cardBad = cardWant.map((w, i) => docMismatch(w, cardGot[i])).filter(Boolean);
  check(`③の候補カード（DMY-110）に候補の資料ボタンが ${cardWant.length} 個（仕様・配線・置換え）、宣言順で出て、href・target・rel・文のページがデータどおり`,
    cardGot.length === cardWant.length && cardBad.length === 0,
    `${cardBad.join(' / ')} / 画面 ${JSON.stringify(cardGot)}`);

  /*
   * 仕様資料（D119 追記）。上の2つは並びを宣言から作るので、ここで書き下した並びと文の形を見る。
   * - ②③とも、出た種類の並びが DOC_KIND_ORDER の部分列で、先頭が仕様資料。
   * - 文は「仕様資料 資料名 ページ 節」の形（追記の「仕様資料 ○○カタログ p.12 定格・外形」）。
   *   上の docMismatch は資料名・ページ・節を「含む」かしか見ないので、種類の表示名と並びはここで見る。
   */
  const specLine = (l) => `仕様資料 ${[l.title, l.page, l.section].filter(Boolean).join(' ')}`;
  const specBad = [];
  for (const [where, links, got] of [['②', DOC_BASE, confirmGot], ['③', DOC_CAND, cardGot]]) {
    const kinds = got.map((g) => g.kind);
    const want = DOC_KIND_ORDER.filter((k) => kinds.includes(k));
    if (kinds.join(',') !== want.join(',')) specBad.push(`${where} の並び ${kinds.join('→')}（${want.join('→')} のはず）`);
    if (kinds[0] !== 'spec') specBad.push(`${where} の先頭が ${kinds[0] || 'なし'}（仕様資料のはず）`);
    const spec = links.find((l) => l.kind === 'spec');
    const btn = got.find((g) => g.kind === 'spec');
    if (!btn) { specBad.push(`${where} に仕様資料のボタンが無い`); continue; }
    if (!btn.text.startsWith(specLine(spec))) specBad.push(`${where} の文「${btn.text}」が「${specLine(spec)}」で始まらない`);
    if (btn.href !== spec.url) specBad.push(`${where} の href ${btn.href}`);
  }
  check(`仕様資料のボタンが②（既設品）にも③（候補カード）にも出て先頭に並び（${DOC_KIND_ORDER.join(' → ')}）、`
    + '文が「仕様資料 資料名 ページ 節」の形', specBad.length === 0, specBad.join(' / '));
  const baseOnCard = cardGot.filter((g) => DOC_BASE.some((b) => b.url === g.href));
  check('③の候補カードに基準機の資料が混ざらない', baseOnCard.length === 0, JSON.stringify(baseOnCard));

  // 文が置換えの保証を言わない（D119「この資料のとおりに配線すれば使える」とは言わない）
  const docText = await page.$$eval('.doc-links', (els) => els.map((e) => e.textContent).join(' '));
  const assertive = (docText.match(/使える|使用可|交換可|互換品です|このとおり|とおりに/) || [])[0];
  check('資料ボタンの枠が「使える」「このとおり」などの断定を書かない', docText.length > 0 && !assertive, assertive);

  // 資料の無い型式：DMY-1000 と、その③の候補（どれも docLinks を持たない）には枠ごと出ない
  await openResult(page, 'DMY-1000');
  const noneResult = await page.$$eval('.doc-links', (els) => els.length);
  const noneCards = await page.$$eval('#app .card', (els) => els.length);
  await page.click('[data-act="step"][data-v="2"]');
  await page.waitForSelector('.model.big');
  const noneConfirm = await page.$$eval('.doc-links', (els) => els.length);
  check(`資料の無い型式（DMY-1000）の②と、資料の無い候補カード（${noneCards}枚）には資料ボタンの枠が出ない`,
    noneCards > 0 && noneResult === 0 && noneConfirm === 0, `② ${noneConfirm} / ③ ${noneResult}`);

  // 壊れた資料：画面が壊れず、https の1件だけがボタンになり、文と href がデータの綴りのまま
  await openResult(page, 'DMY-X9');
  await page.click('[data-act="step"][data-v="2"]');
  await page.waitForSelector('.model.big');
  const hostile = await docButtons(page, '#app');
  const injected = await page.evaluate(() => ({
    // 見出しの <b> だけがあるはず。データの <b>・<i>・<img>・<script> が要素として入っていたら壊れている
    tags: [...document.querySelectorAll('#app .doc-links *')].map((e) => e.tagName.toLowerCase())
      .filter((t) => !['b', 'a', 'span'].includes(t)),
    bold: document.querySelectorAll('#app .doc-links b').length,
    scripts: document.querySelectorAll('#app script, #app img').length,
    jsHrefs: [...document.querySelectorAll('#app a[href]')].map((a) => a.getAttribute('href'))
      .filter((h) => !/^https:\/\//i.test(h)),
  }));
  const h0 = DOC_HOSTILE[0];
  check('壊れた資料（< と " を含む https の1件と、javascript:・data:・JavaScript:・頭に空白の javascript: の4件）は、'
    + 'https の1件だけがボタンになり、文と href がデータの綴りのまま出て、要素が差し込まれない',
  hostile.length === 1 && hostile[0].href === h0.url && hostile[0].text.includes(h0.title) && hostile[0].text.includes(h0.section)
    && injected.tags.length === 0 && injected.bold === 1 && injected.scripts === 0 && injected.jsHrefs.length === 0,
  `${JSON.stringify(hostile)} / ${JSON.stringify(injected)}`);
  const hostileVerdicts = DOC_HOSTILE.slice(1).map((l) => docLinkProblems([l], DOC_LINK_KINDS.map((k) => k.id)).length > 0);
  check(`ボタンにならなかった ${hostileVerdicts.length} 件は verify-data の判定（docLinkProblems）でも落ちる（画面の防御は verify の代わりではない）`,
    hostileVerdicts.every(Boolean), JSON.stringify(hostileVerdicts));

  check('資料ボタンを描いてもネットワークへの要求が発生しない（押すまで開かない）', requests.length === 0, requests[0]);
}

let browser;
try {
  writeFileSync(DATA_FILE, JSON.stringify(DUMMY_DATA, null, 2) + '\n');
  writeFileSync(MOD_FILE, DUMMY_MODULE);

  execFileSync('node', [join(ROOT, 'build.mjs')], { cwd: ROOT, stdio: 'pipe' });
  check('ビルドがコアと build.mjs を書き換えない',
    CORE_FILES.every((f) => readFileSync(join(ROOT, f), 'utf8') === before.get(f)));

  await tierUnitChecks();

  const chromiumFound = findChromium();
  console.log(`ブラウザ: ${chromiumFound.executablePath}（順${chromiumFound.step}：${chromiumFound.label}）`);
  browser = await chromium.launch({ executablePath: chromiumFound.executablePath });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  const requests = [];
  page.on('request', (r) => { if (!r.url().startsWith('file://') && !r.url().startsWith('data:')) requests.push(r.url()); });
  await page.goto(pathToFileURL(join(ROOT, 'dist', 'index.html')).href);
  await page.waitForSelector('.chiprow');

  check('新カテゴリのチップがUIに出る', (await page.$('[data-act="cat"][data-v="dummy"]')) !== null);

  await page.click('[data-act="cat"][data-v="dummy"]');
  await page.fill('#q', 'DMY-100');
  await page.click('[data-act="search"]');
  await page.waitForSelector('.model.big');
  check('宣言した単位(N·m)で表示される', (await page.textContent('#app')).includes('100N·m'));

  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(200);
  check('互換判定が動く', (await page.$$('.card')).length === 1);

  check('仮の資料（基準機・候補）が verify-data と同じ判定（docLinkProblems）を通る',
    [DOC_BASE, DOC_CAND].every((l) => docLinkProblems(l, DOC_LINK_KINDS.map((k) => k.id)).length === 0),
    [DOC_BASE, DOC_CAND].flatMap((l) => docLinkProblems(l, DOC_LINK_KINDS.map((k) => k.id))).join(' / '));
  await docLinkScreenChecks(page, requests);

  await tierScreenChecks(page);
  check('JSエラーが出ない', errs.length === 0, errs[0]);
} finally {
  if (browser) await browser.close();
  rmSync(DATA_FILE, { force: true });
  rmSync(MOD_FILE, { force: true });
  execFileSync('node', [join(ROOT, 'build.mjs')], { cwd: ROOT, stdio: 'pipe' });
}

check('後始末が済んでいる（ダミーが残っていない）',
  !existsSync(DATA_FILE) && !existsSync(MOD_FILE) && !readFileSync(join(ROOT, 'dist/index.html'), 'utf8').includes('DUMMY-1'));

console.log('');
if (failures.length) {
  console.error(`拡張性テスト失敗: ${failures.length} / ${n} 項目が NG`);
  process.exit(1);
}
console.log(`拡張性テスト成功: ${n} / ${n} 項目すべて PASS`
  + '（ビルドはコアを書き換えない。カテゴリ追加に要るものは README「カテゴリを追加する」）');
