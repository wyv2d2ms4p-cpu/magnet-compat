/**
 * dist/index.html を file:// で実際に開いて動作を確認する。
 *
 * オフライン利用が前提のアプリなので、HTTPサーバ経由ではなく file:// で開く。
 * ネットワークアクセスが1件でも発生したら失敗させる（外部依存の混入検出）。
 *
 *   node tools/smoke.mjs
 */
import { chromium } from 'playwright';
import { findChromium } from './find-chromium.mjs';
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = pathToFileURL(join(ROOT, 'dist', 'index.html')).href;

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const chromiumFound = findChromium();
console.log(`ブラウザ: ${chromiumFound.executablePath}（順${chromiumFound.step}：${chromiumFound.label}）`);
const browser = await chromium.launch({ executablePath: chromiumFound.executablePath });
const page = await browser.newPage();

const consoleErrors = [];
const external = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
page.on('request', (r) => { if (!r.url().startsWith('file://') && !r.url().startsWith('data:')) external.push(r.url()); });

/** カテゴリチップは検索画面（step1）にのみ出るので、必要なら戻ってから切り替える */
async function gotoCategory(id) {
  if (!(await page.$(`[data-act="cat"][data-v="${id}"]`))) {
    // 確認画面には「型式を選び直す」、結果画面には「最初からやり直す」がある
    const back = (await page.$('[data-act="step"][data-v="1"]')) || (await page.$('[data-act="reset"]'));
    if (!back) throw new Error('検索画面へ戻る導線が見つかりません');
    await back.click();
    await page.waitForSelector('[data-act="cat"]');
  }
  await page.click(`[data-act="cat"][data-v="${id}"]`);
  await page.waitForSelector('#q');
}

/** 型式を検索して確認画面まで進む */
async function search(model) {
  await page.fill('#q', model);
  await page.click('[data-act="search"]');
}

/**
 * 一覧（曖昧一致）から、型式名が model の行を選ぶ。
 *
 * 一部一致の1件や小数点を省いた入力は、当たるのが1件でも②へ直行せず一覧になる（D120 追記34）。
 * そういう入力で②を開く検査は、一覧から選ぶ操作を通す。行が無ければ例外にして、どの型式が無かったかを残す。
 */
async function pickRow(model) {
  await page.waitForSelector('.gsearch .rows [data-act="pick"]', { timeout: 3000 });
  const id = await page.$$eval('.gsearch .rows [data-act="pick"]', (els, m) =>
    els.find((e) => e.querySelector('.row-main .mono')?.textContent.trim() === m)?.dataset.v, model);
  if (!id) throw new Error(`一覧に ${model} の行がありません`);
  await page.click(`.gsearch .rows [data-act="pick"][data-v="${id}"]`);
}

/**
 * ②確認画面の枠を DOM の出現順のまま拾う。
 *
 * 並び順は app.mjs の記述順にしか存在せず、入れ替えても「文言が画面のどこかにある」
 * 検査は全部通ってしまう。ここで見るのは文字列の有無ではなく枠どうしの前後関係なので、
 * `querySelectorAll`（＝文書順）で並びを取り、その添字を比較する。
 *
 * scopeNote / discontinuedNote / warningBox はどれも同じ `.warn` で描かれるため、
 * 枠の種別は中の文言で見分ける（警告の本文そのものではなく、どの枠かを言い当てるための
 * 目印として使う。`.warn` に種別クラスを足す実装になっても、この見分けは変わらない）。
 */
async function confirmBoxOrder() {
  return page.$$eval('.warn, .cmp-info', (els) => els.map((e) => {
    const t = e.textContent.replace(/\s+/g, ' ').trim();
    if (e.classList.contains('cmp-info')) return '後継品枠';
    if (t.includes('シリーズ単位の記載')) return 'scopeNote';
    if (t.includes('生産終了')) return 'discontinuedNote';
    return 'その他の警告';
  }));
}

/**
 * ②確認画面の中身を、`.panel` をまたいで DOM の出現順のまま拾う。
 *
 * `confirmBoxOrder` が警告枠どうしの前後関係を見るのに対し、こちらは仕様欄・外形図・
 * 取付方式チップ・操作ボタン・出典行という、画面を上から下へ読むときの並びそのものを見る。
 * 「出典が画面にある」だけを見る検査だと、出典行をどこへ動かしても通ってしまうため、
 * `querySelectorAll`（＝文書順）で並びを取り、その添字を比較する。
 *
 * 種別は要素そのもの（クラス・`data-act`・タグ）で見分ける。文言で見分けると、
 * 出典の本文を持たないレコード（状態表示だけの18字）と持つレコード（813字）で
 * 拾い方が変わってしまう。ここで見たいのは本文の有無に依らない位置関係のほう。
 */
async function confirmFlow() {
  return page.$$eval('#app > .panel > *', (els) => els.map((e) => {
    if (e.classList.contains('evidence')) return '出典行';
    if (e.dataset?.act === 'step' && e.dataset.v === '3') return '互換品を表示ボタン';
    if (e.dataset?.act === 'step' && e.dataset.v === '1') return '型式を選び直すボタン';
    if (e.tagName.toLowerCase() === 'svg') return '外形図';
    if (e.classList.contains('dim-none')) return '外形図なしの断り';
    if (e.classList.contains('chiprow')) return '取付方式チップ';
    if (e.classList.contains('grid')) return '仕様欄';
    if (e.classList.contains('card-head')) return '型式ヘッダ';
    return `その他(${e.classList[0] || e.tagName.toLowerCase()})`;
  }));
}

/** ②の出典行が実際に出典の本文（srcNote / checkedAt / srcUrl）を持っているか */
async function confirmEvidenceBody() {
  return page.$eval('#app .evidence', (e) => ({
    notes: e.querySelectorAll('.ev-note').length,
    links: e.querySelectorAll('a').length,
    len: e.textContent.replace(/\s+/g, ' ').trim().length,
  }));
}

console.log(`file:// で起動: ${url}\n`);
await page.goto(url);
await page.waitForSelector('#app .chiprow');

check('JSエラーなしで起動する', consoleErrors.length === 0, consoleErrors[0]);
check('外部ネットワークアクセスが発生しない', external.length === 0, external[0]);

// カテゴリチップが13個出る（リミットスイッチ・マイクロスイッチで11番目。docs/design-limit-switch.md。
// 電源で12、リレーで13、通信変換器で14。docs/design-photo-batch-2026-12-13.md 6章の D109）
const chips = await page.$$eval('.chiprow [data-act="cat"]', (els) => els.map((e) => e.textContent.trim()));
check('カテゴリチップが14個並ぶ', chips.length === 14, `実際: ${chips.length} / ${chips.join(',')}`);
check('カテゴリチップに件数バッジが付く', (await page.$$('.chiprow.cats .cnt')).length === 14);

// 折り返して全件が見えること（横スクロールだと画面外のカテゴリに気づけない）
const chipRow = await page.$eval('.chiprow.cats', (e) => ({
  scrollW: e.scrollWidth, clientW: e.clientWidth,
  overflowX: getComputedStyle(e).overflowX,
}));
check('カテゴリ行が横スクロールしない', chipRow.scrollW <= chipRow.clientW + 1 && chipRow.overflowX !== 'auto' && chipRow.overflowX !== 'scroll',
  `scrollWidth ${chipRow.scrollW} / clientWidth ${chipRow.clientW} / overflow-x ${chipRow.overflowX}`);

const hidden = await page.$$eval('.chiprow.cats .chip', (els) => {
  const row = els[0].parentElement.getBoundingClientRect();
  return els.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.right > row.right + 1 || r.left < row.left - 1;
  }).length;
});
check('13カテゴリすべてが行内に収まる（画面外に隠れない）', hidden === 0, `はみ出し ${hidden}件`);

// ステータスバーとの重なり対策（black-translucent + viewport-fit=cover）
const safeTop = await page.evaluate(() => {
  const styles = [...document.styleSheets[0].cssRules].map((r) => r.cssText).join('\n');
  return {
    declared: /#app\s*\{[^}]*padding:\s*env\(safe-area-inset-top\)/.test(styles),
    computed: getComputedStyle(document.getElementById('app')).paddingTop,
  };
});
check('上端に safe-area の余白を取る（iOSのステータスバーとタイトルの重なり）',
  safeTop.declared && safeTop.computed === '0px', `宣言=${safeTop.declared} ブラウザでの実値=${safeTop.computed}`);

/* ---- 全カテゴリの型式検索（D118。docs/design-global-search.md） ---- */

/**
 * カテゴリのチップの表示名を画面から読む。
 *
 * 一覧の行頭のカテゴリ名と比べるのに使う。表示名を検査に直書きすると、カテゴリの
 * 定義（`src/categories/*.mjs` の label）と二重管理になり、名前を変えたときに
 * 検査だけが古い名前を期待する。チップは同じ label から描くので、そちらを正とする。
 */
async function categoryLabels() {
  return page.$$eval('.chiprow.cats [data-act="cat"]', (els) => els.map((e) => ({
    id: e.dataset.v,
    label: [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
  })));
}
const catLabels = await categoryLabels();

/**
 * 一覧（曖昧一致・サジェスト）の行を「カテゴリ名｜型式」に分けて読む。
 * 行頭に `｜` で区切られたカテゴリ名が無い行は cat を null にする（読み飛ばさず NG にするため）。
 */
async function labeledRows(sel) {
  const rows = await page.$$eval(sel, (els) => els.map((e) => e.querySelector('.row-main').textContent.replace(/\s+/g, ' ').trim()));
  return rows.map((t) => {
    const m = /^([^｜]+)｜(.+)$/.exec(t);
    return { text: t, cat: m ? catLabels.findIndex((c) => c.label === m[1]) : -1, rest: m ? m[2] : t };
  });
}

/** 上部の欄の枠の文。②へ進んでしまった（欄が無い）ときは空にする（待ち切りの例外で止めない） */
async function gsearchText() {
  const el = await page.$('.gsearch');
  return el ? el.textContent() : '';
}

/**
 * ②へ進んだかを短い待ちで見て、進んでいれば型式と、①へ戻ったときに選ばれているカテゴリを返す。
 *
 * 進まない壊れ方（別カテゴリの型式が0件になる・一覧に落ちる）で既定の30秒待ちに任せると、
 * 例外で止まり、どの検査が何を見て落ちたのかが出力に残らない。進まなければ NG として報告する。
 */
async function confirmAndCategory() {
  const reached = await page.waitForSelector('.model.big', { timeout: 3000 }).then(() => true, () => false);
  if (!reached) return { model: '（②へ進んでいない）', cat: '' };
  const model = (await page.textContent('.model.big')).trim();
  await page.click('[data-act="step"][data-v="1"]');
  await page.waitForSelector('[data-act="cat"]');
  return { model, cat: await page.$eval('[data-act="cat"][aria-selected="true"]', (e) => e.dataset.v) };
}

/**
 * 欄の数と位置。「上部に1つ」は、型式の入力欄が画面全体で1つで、カテゴリのチップより
 * 文書順で前にあること。カテゴリの中に欄が残っていれば、チップより後ろの欄として数に出る。
 */
async function searchFields() {
  return page.evaluate(() => {
    const inputs = [...document.querySelectorAll('#app input[type="search"], #app input#q')];
    const chips = document.querySelector('.chiprow.cats');
    return {
      count: new Set(inputs).size,
      afterChips: inputs.filter((i) => chips && (chips.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING)).length,
    };
  });
}

// どのカテゴリを選んでも欄は上部の1つだけ（カテゴリごとに描く画面なので全チップで見る）
const fieldShots = [];
for (const c of catLabels) {
  await page.click(`[data-act="cat"][data-v="${c.id}"]`);
  await page.waitForSelector('#q');
  fieldShots.push({ id: c.id, ...(await searchFields()) });
}
check(`型式の入力欄は、どのカテゴリを選んでも画面に1つだけで、カテゴリのチップより上にある（${fieldShots.length} カテゴリ）`,
  fieldShots.length === catLabels.length && catLabels.length > 0 && fieldShots.every((f) => f.count === 1 && f.afterChips === 0),
  fieldShots.filter((f) => f.count !== 1 || f.afterChips !== 0).map((f) => `${f.id}: 欄 ${f.count}個・チップより後ろ ${f.afterChips}個`).join(' / ') || `カテゴリ ${catLabels.length}`);
check('カテゴリの中に型式の検索欄が無い（チップより後ろの入力欄が0個。全カテゴリで確認）',
  fieldShots.length > 0 && fieldShots.every((f) => f.afterChips === 0),
  fieldShots.map((f) => `${f.id}:${f.afterChips}`).join(' '));

// インバータを選んだまま電磁接触器の型式を入れると、電磁接触器に切り替わって②に進む
const contactorLabel = catLabels.find((c) => c.id === 'contactor')?.label;
await gotoCategory('inverter');
await search('SC-05');
const { model: crossJump, cat: crossCat } = await confirmAndCategory();
check('インバータを選んだまま SC-05 を検索すると、電磁接触器の SC-05 の②に進み、カテゴリも電磁接触器に切り替わる',
  crossJump === 'SC-05' && crossCat === 'contactor', `②=${crossJump} / 戻ったときのカテゴリ=${crossCat}`);

// 複数カテゴリの一致：カテゴリ名付きの一覧で選ばせ、自動で決めない。並びはカテゴリの並び順
await gotoCategory('inverter');
await search('T100');
await page.waitForTimeout(120);
const t100Confirm = await page.$('.model.big');
const t100Rows = await labeledRows('.gsearch .rows [data-act="pick"]');
const t100Warn = (await gsearchText()).replace(/\s+/g, ' ');
const t100Cats = new Set(t100Rows.map((r) => r.cat));
check(`複数カテゴリに一致する「T100」で、②へ進まず、行頭にカテゴリ名の付いた一覧（${t100Rows.length} 行・${t100Cats.size} カテゴリ）で選ばせる`,
  t100Confirm === null && t100Warn.includes('取り違え') && t100Rows.length >= 2 && t100Cats.size >= 2
    && t100Rows.every((r) => r.cat >= 0 && r.rest.includes('T100')),
  t100Rows.map((r) => r.text).join(' | ') || '一覧が無い');
check('その一覧はカテゴリのチップの並び順に並ぶ（同じカテゴリの行がまとまる）',
  t100Rows.length >= 2 && t100Rows.every((r, i) => i === 0 || t100Rows[i - 1].cat <= r.cat),
  t100Rows.map((r) => catLabels[r.cat]?.label || '?').join(' → '));
// 選んだ行のカテゴリへ切り替わる（選ぶ経路でもカテゴリを合わせる）
// 最後の行を選ぶ（先頭より後ろのカテゴリになるので、選ぶ前のインバータとも先頭の行とも違うカテゴリになりやすい）
const pickLast = t100Rows[t100Rows.length - 1];
let picked = { model: '（一覧が無く選べない）', cat: '' };
if (pickLast && t100Confirm === null) {
  await page.click(`.gsearch .rows [data-act="pick"] >> nth=${t100Rows.length - 1}`);
  picked = await confirmAndCategory();
}
const { model: pickedModel, cat: pickedCat } = picked;
check('一覧で別カテゴリの行を選ぶと、そのカテゴリに切り替わって②を開く',
  !!pickLast && pickLast.cat >= 0 && catLabels[pickLast.cat].id !== 'inverter'
    && pickLast.rest.startsWith(pickedModel) && pickedCat === catLabels[pickLast.cat].id,
  `選んだ行=${pickLast?.text} / ②=${pickedModel} / カテゴリ=${pickedCat}`);

// 0件：全カテゴリで見つからない旨を言い、カテゴリの一覧は開かない
await gotoCategory('inverter');
await search('ZZZZ999');
await page.waitForTimeout(120);
const zeroText = (await gsearchText()).replace(/\s+/g, ' ');
const zeroBrowse = await page.$('.rows.scroll');
check('どのカテゴリにも無い型式で「全カテゴリで見つかりませんでした」と出し、①に留まり、カテゴリの一覧を開かない',
  zeroText.includes('全カテゴリで見つかりませんでした') && zeroBrowse === null && (await page.$('.model.big')) === null,
  `文=${zeroText.slice(0, 80)} / 一覧=${zeroBrowse ? '開いた' : '閉じたまま'}`);

// 曖昧一致・0件の結果が出ている間はサジェストを出さない（Enter の結果と入力中の候補を同じ欄に並べない）。
// 「T100」は上で曖昧一致の一覧になる入力。0件の入力はサジェストも0件になる（サジェストは一部一致の部分集合）ので、
// この検査は曖昧一致の側でだけ見る
await gotoCategory('inverter');
await search('T100');
await page.waitForTimeout(120);
const sugWhileAmb = await page.$$('#sug [data-act="pick"]');
const ambWhileAmb = await page.$$('.gsearch .rows [data-act="pick"]');
check('曖昧一致の一覧が出ている間はサジェストを出さない（「T100」）',
  ambWhileAmb.length >= 2 && sugWhileAmb.length === 0, `一覧 ${ambWhileAmb.length}行 / サジェスト ${sugWhileAmb.length}行`);

// 入力が変わったら、前の Enter の結果（曖昧一致の一覧・見つかりませんでした）を消す。サジェストは戻る
await page.fill('#q', 'S-T100');
await page.dispatchEvent('#q', 'input');
await page.waitForTimeout(60);
const afterTypeAmb = {
  rows: (await page.$$('.gsearch .rows [data-act="pick"]')).length,
  warn: (await gsearchText()).includes('取り違え'),
  sug: (await page.$$('#sug [data-act="pick"]')).length,
};
await search('ZZZZ999');
await page.waitForTimeout(120);
const zeroShown = (await gsearchText()).includes('全カテゴリで見つかりませんでした');
await page.fill('#q', 'ZZZZ99');
await page.dispatchEvent('#q', 'input');
await page.waitForTimeout(60);
const zeroAfterType = (await gsearchText()).includes('見つかりませんでした');
check('入力が変わると、前の曖昧一致の一覧と「見つかりませんでした」が画面から消え、サジェストが戻る',
  ambWhileAmb.length >= 2 && afterTypeAmb.rows === 0 && !afterTypeAmb.warn && afterTypeAmb.sug >= 1
    && zeroShown && !zeroAfterType,
  `入力後の一覧 ${afterTypeAmb.rows}行・警告 ${afterTypeAmb.warn}・サジェスト ${afterTypeAmb.sug}行 / 0件の文 表示 ${zeroShown}→入力後 ${zeroAfterType}`);

/**
 * 曖昧一致の一覧は上限で切る。切ったときは黙らず、切り捨て前の総数と「もう少し入力」を言う。
 *
 * 期待する総数はアプリと同じ集め方（normLoose。完全一致があればそれだけ）で data から数える。
 * 件数を直書きすると、data が増えたときに検査だけが古い数を期待する。入力が上限以下しか
 * 当たらなくなったら、切る経路を見ていないので NG にする（0件・少件数で通る検査にしない）。
 */
const { normLoose: smokeNormLoose, normSpelling: smokeNormSpelling, EXTRA_LETTER_MIN_LEN: SMOKE_EXTRA_MIN } = await import(pathToFileURL(join(ROOT, 'src', 'core', 'util.mjs')).href);
const { readFileSync: readAllData, readdirSync: listDataDir } = await import('node:fs');
const allConfirmed = listDataDir(join(ROOT, 'data')).filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readAllData(join(ROOT, 'data', f), 'utf8')))
  .filter((d) => d.modelStatus === 'catalog-confirmed');
function expectedHits(q) {
  const k = smokeNormLoose(q);
  const exact = allConfirmed.filter((d) => smokeNormLoose(d.model) === k);
  const hits = exact.length ? exact : allConfirmed.filter((d) => smokeNormLoose(d.model).includes(k));
  // 小数点まで綴りの合う型式が無いときは、英字が1文字だけ多い型式も一覧に足す（D120 追記34）。
  // アプリの oneExtraLetter とは別に、「1文字の英字を除くと入力と同じ綴り」を素直に書いて数える
  // 短い入力では足さない（D120 追記43）。下限の値はアプリと同じ定数を使う（検査に直書きすると二重管理になる）
  const s = smokeNormSpelling(q);
  if (hits.some((d) => smokeNormSpelling(d.model) === s) || k.length < SMOKE_EXTRA_MIN) return hits.length;
  const extra = allConfirmed.filter((d) => {
    const m = smokeNormSpelling(d.model);
    return !hits.includes(d) && m.length === s.length + 1
      && [...m].some((c, i) => /[a-z]/.test(c) && m.slice(0, i) + m.slice(i + 1) === s);
  });
  return hits.length + extra.length;
}
const CUT_Q = 'WVP';
const cutTotal = expectedHits(CUT_Q);
await gotoCategory('contactor');
await search(CUT_Q);
await page.waitForTimeout(120);
const cutRows = (await page.$$('.gsearch .rows [data-act="pick"]')).length;
const cutText = (await gsearchText()).replace(/\s+/g, ' ');
check(`21件以上一致する短い入力「${CUT_Q}」（data で数えて ${cutTotal} 件）で、一覧は20行に切り、「${cutTotal} 件中 20 件を表示。型式をもう少し入力してください」と総数を言う`,
  cutTotal > 20 && cutRows === 20 && cutText.includes(`${cutTotal} 件中 20 件を表示。型式をもう少し入力してください`)
    // 「WVP」は一部一致だけの一覧なので、見出しは「入力を型式名に含む型式」（D120 追記34。「同じ綴りに読める」と言わない）
    && cutText.includes(`入力を型式名に含む型式が ${cutTotal} 件あります`) && !cutText.includes('同じ綴りに読める'),
  `一覧 ${cutRows}行 / 文: ${cutText.slice(0, 120)}`);
/**
 * 上限以下の側は「N300」で見る。「T100」は三菱の派生形名（D120 追記19）を登録して 37 件に、次に使った「N220」は
 * 富士電機のインバータ FRN220…（同 追記29）を登録して12件を超え、切る側の入力になった。data で数えた件数が 2〜20 でなければ NG にする（切る側の入力で PASS しない）。
 */
const UNDER_Q = 'N300';
const underTotal = expectedHits(UNDER_Q);
await gotoCategory('inverter');
await search(UNDER_Q);
await page.waitForTimeout(120);
const underRows = (await page.$$('.gsearch .rows [data-act="pick"]')).length;
const underText = (await gsearchText()).replace(/\s+/g, ' ');
check(`上限以下の曖昧一致（「${UNDER_Q}」。data で数えて ${underTotal} 件）では全件を並べ、切った旨の文を出さない`,
  underTotal >= 2 && underTotal <= 20 && underRows === underTotal && !underText.includes('件を表示'),
  `一覧 ${underRows}行 / ${underText.slice(0, 120)}`);

/* ---- シリーズ名でも探す（D118 追記。docs/design-global-search.md「追記：シリーズ名でも探す」） ---- */

/**
 * 期待する件数は data から、アプリと同じ規則で数える（件数を直書きしない）。
 * 型式名で当たる入力はシリーズ名を見ない、という規則もここに書いて、期待値の側でも守る。
 * 数えた件数が0や、型式名で当たる入力を選んでしまったときは、検査の前提が崩れているので NG にする。
 */
function expectedSeriesHits(q) {
  const k = smokeNormLoose(q);
  if (expectedHits(q) > 0) return [];
  return allConfirmed.filter((d) => d.series && smokeNormLoose(d.series).includes(k));
}
/** 一覧（曖昧一致・サジェスト）の行から、型式とシリーズ名の添え書きを読む */
async function seriesRows(sel) {
  return page.$$eval(sel, (els) => els.map((e) => ({
    model: e.querySelector('.row-main .mono')?.textContent.trim() || '',
    series: e.querySelector('.row-series')?.textContent.replace(/\s+/g, ' ').trim() || '',
  })));
}
const sameModels = (rows, devs) => rows.length === devs.length
  && devs.every((d) => rows.some((r) => r.model === d.model && r.series === `シリーズ名で一致（${d.series}）`));

// 「FRENIC」：型式名には無く、シリーズ名 FRENIC-MEGA G2 に当たる。②へ進まず一覧で選ばせる
const frenicExpect = expectedSeriesHits('FRENIC');
await gotoCategory('contactor');
await search('FRENIC');
await page.waitForTimeout(120);
const frenicRows = await seriesRows('.gsearch .rows [data-act="pick"]');
// 富士電機の旧形と代替（D120 追記29）で一覧の上限 20 行を超えたので、data の並びの先頭 20 件と、総数を言う文を見る
const frenicText = (await gsearchText()).replace(/\s+/g, ' ');
check(`「FRENIC」で②へ進まず、FRN0.75G2S-4J と FRN7.5G2S-4J が「シリーズ名で一致（シリーズ名）」を添えた一覧に出る（data で数えて ${frenicExpect.length} 件。20 行に切って総数を言う）`,
  (await page.$('.model.big')) === null && frenicExpect.length > 20 && frenicText.includes(`${frenicExpect.length} 件中 20 件を表示`)
    && ['FRN0.75G2S-4J', 'FRN7.5G2S-4J'].every((m) => frenicExpect.some((d) => d.model === m))
    && sameModels(frenicRows, frenicExpect.slice(0, 20)),
  frenicRows.map((r) => `${r.model}［${r.series}］`).join(' | ') || '一覧が無い');
// シリーズ名だけの一致で「同じ綴りの型式」と言わない（型式名は違うので事実と合わない）
const frenicWarn = await page.$eval('.gsearch .warn', (e) => e.textContent).catch(() => '');
check('シリーズ名だけの一致の警告文は「シリーズ名に入力を含む型式」と言い、「同じ綴りに読める」と言わない',
  frenicWarn.includes(`シリーズ名に入力を含む型式が ${frenicExpect.length} 件`) && !frenicWarn.includes('同じ綴りに読める'),
  frenicWarn.replace(/\s+/g, ' ').slice(0, 80));

// シリーズ名だけで1件に当たる入力も、②へ自動で進まない（同じシリーズは後から増えうる）。
// 「FREQROL-A024」を使っていたが、残りの形名を登録して 12 件になり、1件に当たる入力でなくなったので「VS-616G5」に替えた
const SINGLE_SERIES_Q = 'VS-616G5';
const singleExpect = expectedSeriesHits(SINGLE_SERIES_Q);
await gotoCategory('contactor');
await search(SINGLE_SERIES_Q);
await page.waitForTimeout(120);
const singleRows = await seriesRows('.gsearch .rows [data-act="pick"]');
check(`シリーズ名だけで1件に当たる「${SINGLE_SERIES_Q}」（data で数えて ${singleExpect.length} 件）でも、②へ自動で進まず一覧で選ばせる`,
  singleExpect.length === 1 && (await page.$('.model.big')) === null && sameModels(singleRows, singleExpect),
  singleRows.map((r) => `${r.model}［${r.series}］`).join(' | ') || '一覧が無い');

// 型式名で当たる入力は今までどおり。1件なら②へ直行し、複数でもシリーズ名の一致を混ぜない
const directJumps = [];
for (const q of ['FRN0.75G2S-4J', 'SC-05']) {
  await gotoCategory('inverter');
  await search(q);
  const r = await confirmAndCategory();
  directJumps.push({ q, model: r.model, n: expectedHits(q) });
}
check('型式名で1件に当たる FRN0.75G2S-4J・SC-05 は、今までどおり②へ直行する（data で数えて型式名の一致が各1件）',
  directJumps.every((r) => r.n === 1 && r.model === r.q),
  directJumps.map((r) => `${r.q}→${r.model}（型式名の一致 ${r.n}件）`).join(' / '));
// 小数点を落とすと同じ綴りになる FRN7.5G2S-4J と FRN75G2S-4J は、正確に打っても②へ進まず、容量を添えた一覧で選ばせる
await gotoCategory('inverter');
await search('FRN7.5G2S-4J');
await page.waitForTimeout(120);
const g2Text = (await gsearchText()).replace(/\s+/g, ' ');
check('FRN7.5G2S-4J と打つと②へ直行せず、10倍の容量の FRN75G2S-4J と並べて 7.5kW・75kW を添える（D120 追記29）',
  (await page.$('.model.big')) === null && ['FRN7.5G2S-4J', 'FRN75G2S-4J', '7.5kW', '75kW'].every((w) => g2Text.includes(w)), g2Text.slice(0, 160));
// 「SC」は型式名で複数、シリーズ名でも別の型式に当たる。一覧は型式名の一致だけで、添え書きが無い
const MIX_Q = 'SC';
const mixModel = expectedHits(MIX_Q);
const mixSeriesOnly = allConfirmed.filter((d) => d.series && smokeNormLoose(d.series).includes(smokeNormLoose(MIX_Q))
  && !smokeNormLoose(d.model).includes(smokeNormLoose(MIX_Q)));
await gotoCategory('inverter');
await search(MIX_Q);
await page.waitForTimeout(120);
const mixRows = await seriesRows('.gsearch .rows [data-act="pick"]');
const mixText = (await gsearchText()).replace(/\s+/g, ' ');
check(`型式名で当たる「${MIX_Q}」（型式名 ${mixModel} 件・シリーズ名だけの一致 ${mixSeriesOnly.length} 件）では、シリーズ名の一致を混ぜない（件数の文が型式名の件数で、添え書きの行が0）`,
  mixModel > 1 && mixSeriesOnly.length > 0 && mixRows.length > 0
    && mixText.includes(`型式が ${mixModel} 件あります`) && mixRows.every((r) => r.series === '')
    && !mixRows.some((r) => mixSeriesOnly.some((d) => d.model === r.model)),
  `一覧 ${mixRows.length}行・添え書き ${mixRows.filter((r) => r.series).length}行 / ${mixText.slice(0, 80)}`);

// 型式名にもシリーズ名にも当たらない入力は、今までどおり「全カテゴリで見つかりませんでした」
const NONE_Q = 'ZZZZ999';
await gotoCategory('inverter');
await search(NONE_Q);
await page.waitForTimeout(120);
check(`型式名にもシリーズ名にも当たらない「${NONE_Q}」（data で数えて型式名 ${expectedHits(NONE_Q)} 件・シリーズ名 ${expectedSeriesHits(NONE_Q).length} 件）は、「全カテゴリで見つかりませんでした」`,
  expectedHits(NONE_Q) === 0 && expectedSeriesHits(NONE_Q).length === 0
    && (await gsearchText()).includes('全カテゴリで見つかりませんでした') && (await page.$('.model.big')) === null,
  (await gsearchText()).replace(/\s+/g, ' ').slice(0, 80));

// サジェストも、型式名で0件のときはシリーズ名で当たった型式を同じ添え書きで出す
await gotoCategory('contactor');
await page.fill('#q', 'FRENIC');
await page.dispatchEvent('#q', 'input');
await page.waitForTimeout(60);
const frenicSug = await seriesRows('#sug [data-act="pick"]');
check(`入力中の「FRENIC」のサジェストに、シリーズ名で当たった型式が「シリーズ名で一致（シリーズ名）」を添えて出る（data で数えて ${frenicExpect.length} 件）`,
  frenicExpect.length >= 1 && sameModels(frenicSug, frenicExpect.slice(0, 12)),
  frenicSug.map((r) => `${r.model}［${r.series}］`).join(' | ') || 'サジェストが無い');

// サジェストも全カテゴリから、カテゴリ名付きで出る。サジェストは12行で切るので、12件以下しか当たらない入力で見る
// （「T100」は電磁接触器だけで12行を埋めるようになった。D120 追記19）
await gotoCategory('inverter');
await page.fill('#q', UNDER_Q);
await page.dispatchEvent('#q', 'input');
await page.waitForTimeout(60);
const anySug = await labeledRows('#sug [data-act="pick"]');
check(`入力中のサジェストが全カテゴリから出て、行頭にカテゴリ名が付く（「${UNDER_Q}」で ${anySug.length} 行・${new Set(anySug.map((r) => r.cat)).size} カテゴリ）`,
  anySug.length >= 2 && underTotal <= 12 && new Set(anySug.map((r) => r.cat)).size >= 2 && anySug.every((r) => r.cat >= 0),
  anySug.map((r) => r.text).join(' | ') || 'サジェストが無い');

// iPhone の幅で、欄が最初の画面の上部に見え、横にはみ出さない（smoke が使う 375px・390px の両方）
const gsViewport = page.viewportSize();
const gsShots = [];
for (const vp of [{ width: 375, height: 812 }, { width: 390, height: 844 }]) {
  await page.setViewportSize(vp);
  await gotoCategory('inverter');
  await page.evaluate(() => window.scrollTo(0, 0));
  gsShots.push({ w: vp.width, ...(await page.evaluate(() => {
    const q = document.getElementById('q').getBoundingClientRect();
    const btn = document.querySelector('.gsearch [data-act="search"]').getBoundingClientRect();
    const chips = document.querySelector('.chiprow.cats').getBoundingClientRect();
    const cw = document.documentElement.clientWidth;
    return {
      qTop: Math.round(q.top), qBottom: Math.round(q.bottom), chipsTop: Math.round(chips.top),
      vh: window.innerHeight, qLeft: q.left, btnRight: btn.right, cw,
      scrollW: document.documentElement.scrollWidth,
    };
  })) });
}
await page.setViewportSize(gsViewport);
check(`iPhone の幅（${gsShots.map((s) => `${s.w}px`).join('・')}）で、型式の欄がスクロールせずに見える位置にあり、カテゴリのチップより上で、欄も検索ボタンも横にはみ出さない`,
  gsShots.length === 2 && gsShots.every((s) => s.qTop >= 0 && s.qBottom <= s.vh && s.qBottom <= s.chipsTop
    && s.qLeft >= 0 && s.btnRight <= s.cw && s.scrollW <= s.cw),
  gsShots.map((s) => `${s.w}px: 欄 ${s.qTop}〜${s.qBottom}px（画面高 ${s.vh}）・チップ ${s.chipsTop}px・ボタン右端 ${Math.round(s.btnRight)}/${s.cw}・scrollWidth ${s.scrollW}`).join(' / '));

await gotoCategory('contactor');

/* ---- 接触器: 検索 → 確認 → 結果 ---- */
await page.fill('#q', 'S-T10');
await page.click('[data-act="search"]');
await page.waitForSelector('.model.big');
check('S-T10 で確認画面に進む', (await page.textContent('.model.big')).includes('S-T10'));
check('定格使用電流がAで表示される', (await page.textContent('#app')).includes('11A'));

await page.click('[data-act="step"][data-v="3"]');
await page.waitForSelector('.card');
const cards = await page.$$('.card');
check('互換候補が表示される', cards.length > 0, `${cards.length}件`);

/* ---- 近接: 同じ画面で mm 表示になる ---- */
await gotoCategory('proximity');
await search('E2E-X4D1');
await page.waitForSelector('.model.big');
const proxText = await page.textContent('#app');
check('近接センサで検出距離が mm 表示になる', proxText.includes('4mm'), '同じ specDefs 機構で単位が切り替わる');
check('近接センサで A 表記が出ない', !/\b4A\b/.test(proxText));

/* ---- 特殊: 導光路長と「該当なし」の出し分け ---- */
await gotoCategory('special');
await page.click('[data-act="browse"]');
await page.waitForSelector('.rows .row');
const specialRows = await page.$$eval('.rows .row', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
const llk = specialRows.find((t) => t.includes('PR-LLK 2m'));
const osa = specialRows.find((t) => t.includes('OSA 674'));
check('導光路品は長さが出る (PR-LLK 2m → 2m)', !!llk && llk.includes('2m'), llk);
check('熱間金属検出は「―」になる (0mm と表示しない)', !!osa && osa.includes('―') && !osa.includes('0mm'), osa);

/* ---- 絶縁変換器: 信号種別で判定する（第2出力が違えば候補にしない） ---- */

/**
 * MS3749-A-O22 と MS3749-A-O25 は、入力信号・第1出力・外形寸法・電源が同一で、
 * 違うのは第2出力（オープンコレクタ / ラインドライバ・パルス）だけ。
 * `insulation` の gate が第2出力を見ていなければ、この2件は必ず互いの
 * 候補No.1になる。**両方向を見る**のは、片方向だけの検査では gate が
 * 非対称に壊れたときに素通りするため（`test-compat` の対称性検査と同じ考え方）。
 *
 * 現場写真の盤には両方が実在し、OUT2 を使っているかどうかは現場でしか
 * 分からない。だからアプリは「そのまま挿せる」候補だけを出す。
 */
check('絶縁変換器のカテゴリチップが出る',
  (await page.$('[data-act="cat"][data-v="insulation"]')) !== null, chips.join(','));

const isoCount = await page.$eval('[data-act="cat"][data-v="insulation"] .cnt', (e) => Number(e.textContent));
check('絶縁変換器が629件で表示される（MTT MS3749 14件 + 渡辺電機工業 WVP-DS/DE/DZ 41件・WVP-FZH 1件・WGP-DS/DE 9件・WGP-FZ 3件・WGP-MS 4件・WGP-FV 2件 + エムジー WRPP 1件・RPPD 5件・M2VS 6件・SV 1件・SVH 1件・KVS 2件・AC 1件 + サムタク SHC 3件 + 東洋計器 DGP 1件・DGP-F 1件 + 機種の記号だけの生産終了の行 富士電機 217件・エムジー 32件・エムティティ 111件・横河電機 119件・東洋計器 14件 + 横河電機 JUXTA Jシリーズの形名 40件）',
  isoCount === 629, `実際 ${isoCount}件`);

/**
 * ②の仕様欄を「ラベル → 値」の組で DOM 順のまま拾う。
 *
 * 欄の有無も値も、`#app` 全体の文字列検索では見ない。**同じ語が note や出典行に
 * 出ているだけで通ってしまう**ため。実際、オプションの `text` を落として `code`
 * だけにする壊し方をしたとき、`textContent('#app')` を見る書き方だと
 * 「センサ供給電源 12V DC（±10%）3線式」が `evidence.specs.srcNote`
 * （型式コードの読み下し）に出ているせいで検査が通ってしまった。
 * 見たいのは仕様欄がその値を出しているかなので、欄そのものから読む。
 */
async function confirmSpecRows() {
  return page.$$eval('#app .grid .spec', (els) => els.map((e) => [
    e.querySelector('.l').textContent.trim(), e.querySelector('.v').textContent.trim(),
  ]));
}

async function insulationResult(model) {
  await gotoCategory('insulation');
  await search(model);
  /*
   * 引けなくなる壊れ方（0件のまま①に留まる）は、待っても②が来ない。待ち切りを
   * 短くして **NG として報告する**（`jumpsToConfirm` と同じ扱い）。既定の30秒待ちに
   * 任せると例外で落ち、どの検査が何を見て落ちたのかが出力に残らない。
   * 型式が違う画面に着いた場合も同じで、そのまま③へ進むと**別の型式の候補**を
   * 見ることになるので、ここで打ち切って `reached` を false にする。
   */
  const reached = await page.waitForSelector('.model.big', { timeout: 3000 })
    .then(async () => (await page.textContent('.model.big')).includes(model), () => false);
  if (!reached) {
    const absent = () => null;
    return {
      reached: false, spec: '', labels: [], specOf: absent,
      cards: [], panels: [], panelTitlesOf: absent, panelOf: absent, note: '', deviceNote: '', flow: [],
      dimLabels: [], dimsEvidence: null,
      lowerCards: [], zoneTitles: [], count: '', questions: [], noExact: false, result: '',
    };
  }
  const spec = (await page.textContent('#app')).replace(/\s+/g, ' ');
  // ②の note（型式名の直下）。#app 全体だと srcNote の語でも通るので、欄から読む
  const deviceNoteEl = await page.$('.note');
  const deviceNote = deviceNoteEl ? (await deviceNoteEl.textContent()).trim() : '';
  const rows = await confirmSpecRows();
  const labels = rows.map(([l]) => l);
  const specOf = (label) => rows.find(([l]) => l === label)?.[1] ?? null;
  // ②の枠の並び（外形図が描かれたか、外形図なしの断りが出たかを要素で見る）
  const flow = await confirmFlow();
  // ②の外形図に添えた辺ごとのラベル（`W 72mm` など）。図が無ければ空。数値だけを別々に見ると
  // 辺の取り違え（W と H の入れ替え）が通るので、ラベルの綴りのまま拾う
  const dimLabels = await page.$$eval('#app > .panel > svg text', (els) => els.map((e) => e.textContent.trim()));
  // ②の出典行の寸法のバッジ。状態の語（確認済／未確認）と出典のリンク先を読む
  const dimsEvidence = await page.$$eval('#app .evidence .badge', (els) => {
    const b = els.find((e) => e.textContent.trim().startsWith('寸法'));
    return b ? { text: b.textContent.replace(/\s+/g, ' ').trim(), href: b.querySelector('a')?.getAttribute('href') ?? null } : null;
  });
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(200);
  /*
   * `cards` は下の段（分類が一致・違いあり／配線変更または台数増）を除いた候補だけにする。
   * 絶縁変換器が下の段を持ったので、`.card .model` を画面全体から拾うと、別メーカー品が
   * 「判定条件がすべて一致」の候補として数えられる（設計 8-2）。所属は `resultZones` と同じく
   * `#app` の直下の子を文書順に見て決め、下の段のカードは `lowerCards` に確認項目ごと拾う。
   */
  const zoned = await page.evaluate(() => {
    const LOWER = ['分類が一致・違いあり', '配線変更または台数増が必要'];
    const out = { cards: [], lowerCards: [], zoneTitles: [] };
    let zone = '';
    for (const el of document.getElementById('app').children) {
      if (el.classList.contains('zone-head')) {
        zone = el.querySelector('.t').textContent.trim();
        out.zoneTitles.push(zone);
      } else if (el.classList.contains('card')) {
        const model = el.querySelector('.model').textContent.trim();
        if (!LOWER.includes(zone)) { out.cards.push(model); continue; }
        out.lowerCards.push({
          zone, model,
          // 型式の横の台数（「× 2台」など）。rework は台数1でも出し、classMatch は出さない（17-11 の4）
          qty: el.querySelector('.qty')?.textContent.trim() ?? '',
          maker: el.querySelector('.maker').textContent.replace(/\s+/g, ' ').trim(),
          panels: el.querySelectorAll('.cmp').length,
          checks: [...el.querySelectorAll('.ck-row')].map((r) => ({
            state: [...r.classList].find((k) => k.startsWith('ck-') && k !== 'ck-row') ?? '',
            label: r.querySelector('.ck-l')?.textContent.trim() ?? '',
            text: r.textContent.replace(/\s+/g, ' ').trim(),
          })),
          // 要約・やること・折りたたんだ詳細（設計 2-7。D18〜D21）。詳細の開閉は `open` で読む
          gist: [...el.querySelectorAll('.gist > div')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
          todos: [...el.querySelectorAll('.todo li')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
          detail: el.querySelector('details.ck-detail')
            ? { open: el.querySelector('details.ck-detail').open,
              summary: el.querySelector('details.ck-detail > summary').textContent.trim(),
              hasTable: !!el.querySelector('details.ck-detail .checks') }
            : null,
          // カードの中の並び（D18）。note → 要約 → やること → 詳細 の順かを見る
          order: [...el.children].map((e) => ['note', 'gist', 'todo', 'ck-detail'].find((k) => e.classList.contains(k)))
            .filter(Boolean),
          body: el.textContent.replace(/\s+/g, ' ').trim(),
        });
      }
    }
    return out;
  });
  const { cards, lowerCards, zoneTitles } = zoned;
  const count = await countLine();
  const questions = await page.$$eval('.field-q li', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  const noExact = (await page.$('.tier-none')) !== null;
  const result = (await page.textContent('#app')).replace(/\s+/g, ' ');
  // 候補カードのカテゴリ固有パネル（detailPanels）。③でオプションが読めるかを見る
  const panels = await page.$$eval('.card .cmp', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  /*
   * パネルを**カードごとに**、見出し（`.cmp b`）と本文（`.cmp span`）に分けて拾う。
   *
   * `panels` のように全カード分を1本の配列にすると、「どのカードに出たか」を
   * 言えない。オプションのパネルは③の別のカードにも出るので、
   * 「MS3749-A-O25/H のカードに電源電圧のパネルが出ない」を平坦な配列で書くと、
   * 別のカードのパネルを拾って通ったり落ちたりする。
   * 枠の色（tone）はクラス名（`cmp-warn`）で読む。色コードそのものは
   * テーマ側にあり、検査に書くと二重管理になる（CLAUDE.md）。
   */
  const cardPanels = await page.$$eval('.card', (els) => els.map((card) => ({
    model: card.querySelector('.model').textContent.trim(),
    panels: [...card.querySelectorAll('.cmp')].map((p) => ({
      title: p.querySelector('b').textContent.trim(),
      body: p.querySelector('span').textContent.replace(/\s+/g, ' ').trim(),
      tone: [...p.classList].find((k) => k.startsWith('cmp-')) ?? '',
    })),
  })));
  /** 候補カード1枚のパネル見出しの一覧。そのカードが無ければ null（欄の不在と区別する） */
  const panelTitlesOf = (model) =>
    cardPanels.find((x) => x.model === model)?.panels.map((p) => p.title) ?? null;
  /** 候補カード1枚の、見出しで指したパネル1枚。カードごと無い場合も null */
  const panelOf = (model, title) =>
    cardPanels.find((x) => x.model === model)?.panels.find((p) => p.title === title) ?? null;
  const emptyEl = await page.$('.empty-note');
  const note = emptyEl ? (await emptyEl.textContent()).replace(/\s+/g, ' ').trim() : '';
  return {
    reached, spec, labels, specOf, cards, panels, panelTitlesOf, panelOf, note, deviceNote, flow,
    dimLabels, dimsEvidence, lowerCards, zoneTitles, count, questions, noExact, result,
  };
}

const isoO25 = await insulationResult('MS3749-A-O25');
check('MS3749-A-O25 を検索して②確認画面に到達する', isoO25.reached);

/**
 * ②の信号名は銘板の印字で出す（`insulation.mjs` の `formatSignal`）。
 *
 * もとは「②に第2出力（ラインドライバ・パルス）が出る」を `#app` 全体の文字列で
 * 見ていた。その書き方は表示を銘板表記に変えても落ちない——`note`（「第2出力が
 * ラインドライバ・パルスのため…」）と `evidence.specs.srcNote`（型式コードの
 * 読み下し）に同じ語があるので、仕様欄が何を出していようと通ってしまう。
 * オプションの `text` で同じ穴を踏んでいるので、ここも欄そのものから読む。
 *
 * 入力信号・第1出力も併せて見るのは、3つのうち1つだけ略記にすると
 * 同じ画面で表記が割れるため（`formatSignal` を specDefs と `summary` の
 * 両方に掛けているのはこのため。片方を外すとこの検査が落ちる）。
 */
check('MS3749-A-O25 の②で第2出力が Line Driver Pulse になる（銘板の印字）',
  isoO25.specOf('第2出力') === 'Line Driver Pulse',
  `第2出力欄: ${isoO25.specOf('第2出力') ?? '欄が無い'}`);
check('MS3749-A-O25 の②で入力信号・第1出力が OPN.C. になる（同じ画面で表記が割れない）',
  isoO25.specOf('入力信号') === 'OPN.C.' && isoO25.specOf('第1出力') === 'OPN.C.',
  `入力信号: ${isoO25.specOf('入力信号') ?? '欄が無い'}`
  + ` / 第1出力: ${isoO25.specOf('第1出力') ?? '欄が無い'}`);
check('MS3749-A-O25 の③に MS3749-A-O22 が候補として出ない（第2出力の種別が違う）',
  !isoO25.cards.includes('MS3749-A-O22'), isoO25.cards.join(' | ') || '候補0件');

const isoO22 = await insulationResult('MS3749-A-O22');
check('MS3749-A-O22 を検索して②確認画面に到達する', isoO22.reached);
check('MS3749-A-O22 の③に MS3749-A-O25 が候補として出ない（逆向きでも同じ）',
  !isoO22.cards.includes('MS3749-A-O25'), isoO22.cards.join(' | ') || '候補0件');

/**
 * 0件パネルの検査は MS3749-A-D44/H で見る。
 *
 * もとは MS3749-A-O22 で見ていたが、MS3749-A-O22/H を登録したことで
 * この型式は候補1件になり、0件パネルそのものが出なくなった（検査の前提が消えた）。
 * 落ちた検査を消さずに、**0件になる型式へ付け替える**。
 *
 * MS3749-A-D44/H を選んだのは、`MS3749-A-D4/H` と入力信号・第1出力が同一で
 * 違うのは第2出力の有無だけ——文面が名乗る「第2出力を一方だけが持つ組は
 * 候補にしません」がまさに効いて0件になる型式だから。
 * 候補が1件でも出れば0件パネルは出ないので、この検査は空振りしない。
 *
 * **絶縁変換器が下の段を持ったので、見る段を「判定条件がすべて一致」に限った**（設計 8-2）。
 * D44/H の下の段には WGP-FZ-14FK-1 が出る（下の検査）ので、全段0件ではなくなり、
 * 0件パネルの代わりに「判定条件がすべて一致する候補はありません。」が出る（D8）。
 * 0件パネルの文面を見る検査は、全段0件の MS3749-A-D4/H に付け替えた（下）。
 */
const isoD44 = await insulationResult('MS3749-A-D44/H');
check(`MS3749-A-D44/H の③の「判定条件がすべて一致」の段が${isoD44.cards.length}件になり、その断りが出る（第2出力を一方だけが持つ組を候補にしない）`,
  isoD44.reached && isoD44.cards.length === 0 && isoD44.noExact && isoD44.note === '',
  `判定条件がすべて一致: ${isoD44.cards.join(' | ') || '0件'} / 断り: ${isoD44.noExact ? 'あり' : '無い'}`
  + ` / 0件パネル: ${isoD44.note ? 'あり' : '無い'}`);

/**
 * 「候補に出ない」は、カテゴリごと壊れて0件でも真になってしまう。
 * 0件パネルが insulation 自身の文面（必要条件を名乗る形）であることを併せて見て、
 * 判定まで到達したうえでの0件だと言えるようにする。
 * コアの既定文やセンサーの文面に差し替わる壊れ方は、ここで落ちる。
 *
 * 0件パネルは全段が0件のときだけ出る（設計 1-3）ので、MS3749-A-D44/H から全段0件の
 * MS3749-A-D4/H に付け替えた。D4/H は D44/H と入力信号・第1出力が同じで、第2出力を持たない
 * 1出力型（2出力型の D44/H とは第2出力の条件で外れる）。
 */
const isoD4Empty = await insulationResult('MS3749-A-D4/H');
const isoLeak = ['出力極性', '配線本数', '電源相数', '判定条件を満たす型式']
  .filter((p) => isoD4Empty.note.includes(p));
check('絶縁変換器の0件パネルが必要条件（入力信号・出力信号・第2出力・応答時間・入力の相数）を名乗る（全段0件の MS3749-A-D4/H で確認）',
  isoD4Empty.cards.length === 0 && isoD4Empty.lowerCards.length === 0
  && isoD4Empty.note.includes('入力信号の種別が一致し')
  && isoD4Empty.note.includes('出力信号（2出力型は第1出力）の種別も一致する')
  && isoD4Empty.note.includes('第2出力を一方だけが持つ組は候補にしません')
  && isoD4Empty.note.includes('基準と同じか速いものだけを候補にします')
  && isoD4Empty.note.includes('応答時間が型式から決まらない型式どうしは、候補にしません')
  && isoD4Empty.note.includes('入力の相数（回路数）が違う組を候補にしません')
  && isoD4Empty.note.includes('どの条件で外れたかはこの画面では判別できません')
  && isoLeak.length === 0,
  isoLeak.length ? `他カテゴリの語が混ざった: ${isoLeak.join(' / ')}` : isoD4Empty.note || '0件パネルが無い');

/* ---- 絶縁変換器: 下の段「分類が一致・違いあり」（docs/design-common-alternates.md 5-1・8-1） ---- */

/**
 * D44/H の下の段に WGP-FZ-14FK-1 が「別メーカー」で出て、確認項目の「入力の H と見る電圧」が
 * 「現場で確認」になる（12-6 の決定1。MS3749 のほうが低い電圧から H と見て高い電圧まで受けるので、
 * FZ に替えるとセンサの H 電圧が FZ の範囲に入っているかを確かめる必要がある）。
 * 件数は段ごとに出て、合計を「互換品候補」と呼ばない（D9）。カードの枠（detailPanels）は出ない（設計 2-3）。
 */
const lowerOf = (r, model) => r.lowerCards.find((c) => c.model === model) ?? null;
const checkOf = (card, label) => card?.checks.find((c) => c.label === label) ?? null;
const d44Fz = lowerOf(isoD44, 'WGP-FZ-14FK-1');
const d44High = checkOf(d44Fz, '入力の H と見る電圧');
check(`MS3749-A-D44/H の③に「分類が一致・違いあり」の段が出て、WGP-FZ-14FK-1 が「別メーカー」で出る（下の段 ${isoD44.lowerCards.length} 件）`,
  isoD44.zoneTitles.includes('分類が一致・違いあり') && isoD44.lowerCards.length === 1
  && d44Fz?.zone === '分類が一致・違いあり' && d44Fz.maker.includes('別メーカー') && !d44Fz.maker.includes('他社互換')
  && d44Fz.panels === 0,
  `見出し: ${isoD44.zoneTitles.join(' → ') || '無い'} / 下の段: ${isoD44.lowerCards.map((c) => `${c.model}[${c.maker}]`).join(' | ') || '0件'}`);
check('MS3749-A-D44/H → WGP-FZ-14FK-1 の確認項目で「入力の H と見る電圧」が「現場で確認」、候補の範囲 5V以上30V以下が読める',
  d44High?.state === 'ck-field' && d44High.text.includes('現場で確認') && d44High.text.includes('5V以上30V以下')
  && d44High.text.includes('センサの H 電圧'),
  d44High ? d44High.text : '行が無い');
/*
 * MS3749 の 50V は H のしきい値ではなく入力許容電圧。「約2V以上50V以下」のように H の範囲として読める形で
 * 出さず、しきい値と許容電圧を分けて出す。版（Rev.1.90）も添える（登録済みの出典 Rev.2.10 では未確認）。
 */
check('同じ行の基準の値が、しきい値 約2V と入力許容 50V DC を分けて出し、資料 Rev.1.90 の値だと添える',
  d44High?.text.includes('基準 しきい値 約2V・入力許容 50V DC まで（資料 Rev.1.90 の値）') === true
  && !d44High.text.includes('約2V以上50V以下'),
  d44High ? d44High.text : '行が無い');

/**
 * 第1出力と第2出力の間の絶縁は向きがある（`insulation.mjs` の `OUTPUT_ISOLATION`）。
 * D44/H は出力が2つとも電圧パルスなので同電位（MS3749 仕様書 Rev.1.90 の注記）、FZ は各端子間相互で絶縁。
 * 基準 D44/H → 候補 FZ は「現場で確認」（マイナス側の配線が機器の中のつながりに頼っていないか）、
 * 逆向きは「違う」（別電位の2つの行き先を候補が同電位でつなぐおそれ）。値には出典と版が読める。
 */
const d44Iso = checkOf(d44Fz, '第1出力と第2出力の間の絶縁');
check('MS3749-A-D44/H → WGP-FZ-14FK-1 の「第1出力と第2出力の間の絶縁」が「現場で確認」で、基準 同電位（Rev.1.90）・候補 絶縁が読める',
  d44Iso?.state === 'ck-field' && d44Iso.text.includes('基準 同電位') && d44Iso.text.includes('Rev.1.90')
  && d44Iso.text.includes('候補 絶縁') && d44Iso.text.includes('マイナス側の配線を現場で確認'),
  d44Iso ? d44Iso.text : '行が無い');
check(`MS3749-A-D44/H の③の件数は段ごとに出て、「互換品候補」と呼ばない（${isoD44.count || '件数行が無い'}）`,
  isoD44.count === '分類が一致・違いあり 1件', isoD44.count);

/**
 * 逆向き（FZ が基準）では同じ行が「同じ」になる（12-6 の決定1）。FZ の資料の範囲の信号は MS3749 のしきい値で
 * 区別できると読めるため。向きの入れ替わりを全件で見る検査は `tools/test-insulation-classes.mjs`。
 * FZ の第1出力はスイッチで選ぶ値なので、現場への問いに「今どれに設定しているか」が出る（D4）。
 */
const fzFK1 = await insulationResult('WGP-FZ-14FK-1');
const fzD44 = lowerOf(fzFK1, 'MS3749-A-D44/H');
const fzSame = fzD44?.checks.find((c) => c.state === 'ck-same');
check('WGP-FZ-14FK-1 の③の下の段に MS3749-A-D44/H が出て、「入力の H と見る電圧」が「同じ」の行に入る（逆向き）',
  fzD44?.maker.includes('別メーカー') === true && checkOf(fzD44, '入力の H と見る電圧') === null
  && fzSame?.text.includes('入力の H と見る電圧') === true,
  fzD44 ? `同じ: ${fzSame?.text ?? '行が無い'}` : '下の段に無い');
const fzIso = checkOf(fzD44, '第1出力と第2出力の間の絶縁');
check('WGP-FZ-14FK-1 → MS3749-A-D44/H の「第1出力と第2出力の間の絶縁」が「違う」で、行き先の電位を現場で確認する文が出る（逆向き）',
  fzIso?.state === 'ck-differs' && fzIso.text.includes('基準 絶縁') && fzIso.text.includes('候補 同電位')
  && fzIso.text.includes('使えないおそれ') && fzIso.text.includes('行き先の電位を現場で確認'),
  fzIso ? fzIso.text : '行が無い');
check('WGP-FZ-14FK-1 の③に第1出力の設定を問う現場への問いが出る',
  fzFK1.questions.some((q) => q.includes('第1出力のディップスイッチを今どれに設定しているか')),
  fzFK1.questions.join(' / ') || '問いが無い');

/**
 * 下の段のカードは「候補No.1」を名乗らない（設計 1-5）。断定語も出さない（設計 8-1。
 * ③の「容量不足」「使用不可」の検査と同じ形）。下の段を持つ2画面で見る。
 */
const lowerScreens = [isoD44, fzFK1];
const lowerAssertive = ['交換可', '互換品です', '使用可', '使用できません'];
check(`下の段を持つ絶縁変換器の③（${lowerScreens.length} 画面）で、下の段に「候補No.1」が付かず、断定語が出ない`,
  lowerScreens.every((r) => r.lowerCards.length > 0 && r.lowerCards.every((c) => !c.maker.includes('候補No.1')))
  && lowerScreens.every((r) => lowerAssertive.every((w) => !r.result.includes(w))),
  lowerScreens.map((r) => lowerAssertive.filter((w) => r.result.includes(w)).join('・')).join(' / '));

/* ---- 絶縁変換器: 下の段のカードの要約・やること・詳細（docs/design-common-alternates.md 2-7。D18〜D22） ---- */

/**
 * 下の段の2組（実データの全組。`tools/test-insulation-classes.mjs` が下の段 2 本を数えている）の
 * 要約・やること・詳細を、向きごとに文字列で固定する（設計 9章の11「組み合わせごとに正しく出るか」）。
 *
 * - やることの並びは**間違えたときの被害が大きい順**：電源電圧 → 第1出力の方式 → H と見る電圧 →
 *   出力間の絶縁 → 別メーカーの端子 → 外形寸法 → 登録の無い項目（依頼者の決定 2026-09-27）。並びごと比べるので、
 *   `todoOrder` を入れ替えると落ちる
 * - 第1出力は向きで文が変わる。MS3749 が基準なら候補 FZ のスイッチを「12V電圧パルス」に合わせる文、
 *   FZ が基準なら候補は 12V 固定なので、基準の今の設定を確かめる文（`insulation.mjs` の `output1Todo`）
 * - 出力間の絶縁も向きで文が変わる（同電位→絶縁はマイナス側の配線、絶縁→同電位は行き先の電位）
 * - 入力の方式も向きで文が変わる（`docs/design-insulation-converter.md` 17-4。WGP-FZ の入力 14 が電圧パルスと接点を
 *   ディップスイッチで選ぶ `selectable` になり、この2枚の「入力信号の分類」が `equal` から covers／coveredBy の
 *   「現場で確認」に変わった）。MS3749 が基準なら候補 FZ の入力のスイッチを「電圧パルス入力」に合わせる文、
 *   FZ が基準なら基準の今の設定を確かめる文。位置は出力の方式の直後（`todoOrder` の JSDoc。この PR の判断）。
 *   表の行は1行増え（「同じ」の1行から外れる）、詳細の見出しの項目の数（13件）は変わらない
 * - 外形寸法の差は「候補 − 基準」の符号で、向きを逆にすると符号が入れ替わる
 */
const MAKER_LINE = '別メーカーのため、端子の並びを確認して配線する';
const MISSING_LINE = '登録の無い項目が 5 件ある（入力抵抗・第1出力 最大周波数・第2出力 最大周波数・出力の定格・オプション）。詳細で確認';
const lowerGuides = [
  { screen: isoD44, card: d44Fz, pair: 'MS3749-A-D44/H → WGP-FZ-14FK-1', rows: 12,
    gist: ['同じ：入力の相数・第2出力の方式', '違う：電源電圧・外形寸法・入力の方式・入力の H と見る電圧・第1出力の方式・出力間の絶縁'],
    todos: [
      '盤の電源電圧が候補の範囲（AC100〜120V）に入るか確認する',
      '第1出力のディップスイッチを「12V電圧パルス」に設定する',
      '候補の入力のディップスイッチを、基準と同じ方式（「電圧パルス入力」）に設定する',
      'センサの H 電圧が候補の範囲（5V以上30V以下）に入っているかを確認する',
      '2つの出力のマイナス側の配線を確認する（基準は2つの出力が同電位、候補は出力の間が絶縁）',
      MAKER_LINE,
      '取付スペースを確認する（今の機器より 高さ +19mm・幅 −3.4mm・奥行き +11.5mm）',
      MISSING_LINE,
    ] },
  { screen: fzFK1, card: fzD44, pair: 'WGP-FZ-14FK-1 → MS3749-A-D44/H', rows: 11,
    gist: ['同じ：入力の H と見る電圧・入力の相数・第2出力の方式', '違う：出力間の絶縁・電源電圧・外形寸法・入力の方式・第1出力の方式'],
    todos: [
      '盤の電源電圧が候補の範囲（AC100〜240V）に入るか確認する',
      '基準の第1出力のディップスイッチが今どれに設定されているかを確認する（候補の第1出力は「12V電圧パルス」固定）',
      '基準の入力のディップスイッチが今どれに設定されているかを確認する（候補の入力は「電圧パルス入力」固定）',
      '2つの出力の行き先の電位（マイナス側）を確認する（基準は出力の間が絶縁、候補は2つの出力が同電位）',
      MAKER_LINE,
      '取付スペースを確認する（今の機器より 高さ −19mm・幅 +3.4mm・奥行き −11.5mm）',
      MISSING_LINE,
    ] },
];
for (const { card, pair, gist, todos, rows } of lowerGuides) {
  check(`${pair} の要約が「同じ：」「違う：」の2行で、確認項目の短い言い方を並べる（未登録は入れない）`,
    JSON.stringify(card?.gist) === JSON.stringify(gist), card ? card.gist.join(' / ') : '下の段に無い');
  check(`${pair} のやることが、間違えたときの被害が大きい順に ${todos.length} 行並ぶ（電源電圧 → 第1出力 → … → 登録の無い項目）`,
    JSON.stringify(card?.todos) === JSON.stringify(todos), card ? card.todos.map((t, i) => `${i + 1}. ${t}`).join(' | ') : '下の段に無い');
  check(`${pair} は別メーカーなので、端子の並びの行が1回だけ出る`,
    card?.maker.includes('別メーカー') === true && card.todos.filter((t) => t === MAKER_LINE).length === 1,
    card ? card.todos.join(' | ') : '下の段に無い');
  // 件数は詳細の表の「未登録・現物で確認」の行の数と突き合わせる（行を消すか件数だけ変えると落ちる）
  const missingRows = card?.checks.filter((c) => c.state === 'ck-missing').length ?? -1;
  const missingLine = card?.todos.filter((t) => t.startsWith('登録の無い項目が')) ?? [];
  check(`${pair} の登録の無い項目の行が最後に1行だけ出て、件数（${missingRows} 件）と項目名が詳細の表と合う`,
    missingLine.length === 1 && card.todos[card.todos.length - 1] === MISSING_LINE && missingRows === 5,
    card ? `${missingLine.join(' | ') || '行が無い'} / 表の未登録 ${missingRows} 行` : '下の段に無い');
  // 見出しの件数は項目の数（「同じ」を1行にまとめた中の項目も数える。依頼者の決定 2026-09-27）。表の行の数とは違う数になる組で見る
  const sameItems = card?.checks.filter((c) => c.state === 'ck-same').flatMap((c) => c.label.split('・')).length ?? 0;
  const items = (card?.checks.filter((c) => c.state !== 'ck-same').length ?? 0) + sameItems;
  check(`${pair} の確認項目の詳細は初期状態で閉じていて、見出しに項目の数（${items}件）が出る。閉じていても表の行が読める`,
    card?.detail?.open === false && card.detail.summary === `確認項目の詳細（${items}件）` && card.detail.hasTable
    && items === 13 && card.checks.length === rows,
    card ? JSON.stringify(card.detail) + ` / 表の行 ${card.checks.length}` : '下の段に無い');
  check(`${pair} のカードは note → 要約 → やること → 確認項目の詳細 の順に並ぶ`,
    JSON.stringify(card?.order) === JSON.stringify(['note', 'gist', 'todo', 'ck-detail']), card ? card.order.join(' → ') : '下の段に無い');
}
/**
 * 要約・やること・詳細に、交換できると読める語を出さない（D19・8-4）。上の検査の4語に、要約で使われうる
 * 「互換あり」「概ね互換」を足してカードの全文で見る。
 */
const guideAssertive = ['交換可', '互換品です', '使用可', '使用できません', '互換あり', '概ね互換'];
check(`下の段のカード（${lowerGuides.length} 枚）の要約・やること・詳細に断定語（${guideAssertive.join('・')}）が出ない`,
  lowerGuides.every(({ card }) => card && guideAssertive.every((w) => !card.body.includes(w))),
  lowerGuides.map(({ card }) => guideAssertive.filter((w) => card?.body.includes(w)).join('・')).join(' / '));

/* ---- ③の候補カード右上: 外形寸法の差を方向ごとに出す（docs/design-common-alternates.md 1-7。D23） ---- */

/**
 * 寸法の差の表示（`dim-verdict`）を、Σ が出ていた6カテゴリの画面で読む。
 *
 * - 画面は、方向ごとの差が1枚以上出るもの（実測）を各カテゴリから選んだ。どの画面も寸法が違う候補が
 *   0枚になれば、形の検査が「対象0件で PASS」にならないよう、カテゴリごとの枚数を条件に入れる
 * - 「寸法一致」「寸法未確認」は D23 で変えない表示なので、同じ画面で文言がそのままかも見る
 * - 画面幅は iPhone の 375px。`.card-right` は縮まないので、1行に並べると右の列が広がって
 *   カードからはみ出す（実測で10枚）。1方向1行（3行）で、枠の中に収まるかを見る
 * - 方向の並び・区切り・符号の書式は `dimDeltaText` と同じ（`・` は文字として残し画面では隠す）ので、textContent で読む
 * - 3方向の頭に「今の機器より」を独立した1行で添える（依頼者の決定 2026-09-27）。textContent では
 *   「今の機器より 高さ …」と1続きに読めること、画面では3方向の上の別の行にあることを分けて見る
 */
async function dimVerdicts(cat, model) {
  await gotoCategory(cat);
  await search(model);
  const reached = await page.waitForSelector('.model.big', { timeout: 3000 })
    .then(async () => (await page.textContent('.model.big')).trim() === model, () => false);
  if (!reached) return { reached: false, cards: [], scroll: false };
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(200);
  return page.evaluate(() => ({
    reached: true,
    scroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    cards: [...document.querySelectorAll('#app .card')].map((card) => {
      const v = card.querySelector('.dim-verdict');
      const cr = card.getBoundingClientRect();
      const rr = card.querySelector('.card-right').getBoundingClientRect();
      // 行の数は、方向ごとの `.dd` が画面上で何段に並んだかで数える（高さを行の高さで割ると余白で狂う）
      const tops = new Set([...(v?.querySelectorAll('.dd') ?? [])].map((e) => Math.round(e.getBoundingClientRect().top)));
      // 「今の機器より」の行。3方向のどの行よりも上にあれば、独立した1行として出ている。
      // 隠した要素（display:none）は位置が 0 になり「上にある」と数えてしまうので、描かれていることも見る
      const lead = v?.querySelector('.dd-lead');
      const leadTop = lead && lead.getClientRects().length > 0 ? Math.round(lead.getBoundingClientRect().top) : null;
      return {
        model: card.querySelector('.model').textContent.trim(),
        tone: [...(v?.classList ?? [])].find((k) => k !== 'dim-verdict') ?? '',
        text: v?.textContent.trim() ?? '',
        lines: tops.size,
        lead: lead?.textContent ?? null,
        leadAbove: leadTop !== null && tops.size > 0 && [...tops].every((t) => t > leadTop),
        inside: rr.left >= cr.left - 0.5 && rr.right <= cr.right + 0.5,
        todos: [...card.querySelectorAll('.todo li')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
      };
    }),
  }));
}

const dimViewport = page.viewportSize();
await page.setViewportSize({ width: 375, height: 812 });
const dimScreens = [
  ['insulation', 'MS3749-A-D44/H'], ['insulation', 'WGP-FZ-14FK-1'], ['contactor', 'S-T12'], ['starter', 'MSO-T21'],
  ['thermal', 'TH-T18'], ['photo', 'E3Z-R61'], ['proximity', '203.65R'],
];
const dimShots = [];
for (const [cat, model] of dimScreens) dimShots.push({ cat, model, ...(await dimVerdicts(cat, model)) });
await page.setViewportSize(dimViewport);

const DELTA = /^今の機器より 高さ [+−±]\d+(\.\d+)?mm・幅 [+−±]\d+(\.\d+)?mm・奥行き [+−±]\d+(\.\d+)?mm$/;
const dimAll = dimShots.flatMap((s) => s.cards.map((c) => ({ ...c, cat: s.cat, screen: s.model })));
const dimWarn = dimAll.filter((c) => c.tone === 'warn');
const dimCats = [...new Set(dimScreens.map(([cat]) => cat))];
const warnPerCat = dimCats.map((cat) => [cat, dimWarn.filter((c) => c.cat === cat).length]);
check(`③の候補カード右上に「差 Σ」が出ず、寸法が違う候補は「今の機器より」に続けて高さ・幅・奥行きの3方向の差を出す（${dimCats.length} カテゴリ ${dimShots.length} 画面、${dimWarn.length} 枚）`,
  dimShots.every((s) => s.reached) && warnPerCat.every(([, n]) => n > 0)
  && dimAll.every((c) => !c.text.includes('Σ')) && dimWarn.every((c) => DELTA.test(c.text)),
  [...dimShots.filter((s) => !s.reached).map((s) => `${s.model} に着かない`),
    ...warnPerCat.filter(([, n]) => n === 0).map(([cat]) => `${cat} は寸法が違う候補が0枚`),
    ...dimAll.filter((c) => c.text.includes('Σ') || (c.tone === 'warn' && !DELTA.test(c.text))).map((c) => `${c.screen}→${c.model}: ${c.text}`)].join(' / '));
// D23 は寸法が違うときの表示だけを変える。一致・未確認の表示は同じ画面の中で文言ごと固定する
const dimOk = dimAll.filter((c) => c.tone === 'ok');
const dimNone = dimAll.filter((c) => c.tone === 'dim');
check(`寸法が同じ候補は「寸法一致」、寸法を信用できない候補は「寸法未確認」のまま（${dimOk.length} 枚・${dimNone.length} 枚）`,
  dimOk.length > 0 && dimNone.length > 0
  && dimOk.every((c) => c.text === '寸法一致') && dimNone.every((c) => c.text === '寸法未確認'),
  [...dimOk, ...dimNone].filter((c) => c.text !== (c.tone === 'ok' ? '寸法一致' : '寸法未確認')).map((c) => `${c.screen}→${c.model}: ${c.text}`).join(' / '));
/**
 * 符号は「候補 − 基準」（設計 1-7 の実測）。向きを逆にすると符号だけが入れ替わる。
 * 右上と、同じカードのやることの「取付スペース」の行は同じ関数で作るので、括弧の中と一致する。
 */
const dimPairs = [
  { screen: 'MS3749-A-D44/H', model: 'WGP-FZ-14FK-1', want: '今の機器より 高さ +19mm・幅 −3.4mm・奥行き +11.5mm' },
  { screen: 'WGP-FZ-14FK-1', model: 'MS3749-A-D44/H', want: '今の機器より 高さ −19mm・幅 +3.4mm・奥行き −11.5mm' },
];
for (const { screen, model, want } of dimPairs) {
  const card = dimAll.find((c) => c.screen === screen && c.model === model);
  check(`${screen} → ${model} のカード右上が「${want}」（候補 − 基準）で、やることの取付スペースの行と同じ差を出す`,
    card?.text === want && card.todos.includes(`取付スペースを確認する（${want}）`),
    card ? `右上 ${card.text} / やること ${card.todos.find((t) => t.startsWith('取付スペース')) ?? '行が無い'}` : 'カードが無い');
}
// 203.65R の候補は差の桁が最も長い組（高さ +108mm・幅 +150mm・奥行き +43mm）。1行に並べたときはみ出した10枚に入る
check(`画面幅 375px で、寸法の差は1方向1行（3行）で出て、右上の列がカードの枠からはみ出さない（${dimWarn.length} 枚）`,
  dimWarn.length > 0 && dimWarn.every((c) => c.lines === 3 && c.inside) && dimShots.every((s) => !s.scroll),
  [...dimWarn.filter((c) => c.lines !== 3 || !c.inside).map((c) => `${c.screen}→${c.model}: ${c.lines}行${c.inside ? '' : ' はみ出し'}`),
    ...dimShots.filter((s) => s.scroll).map((s) => `${s.model} の③が横にスクロールする`)].join(' / '));
// 「今の機器より」は3方向の上に別の行として出る。同じ行に入ると、右の列が広がって上の検査のはみ出しに戻る
check(`寸法の差の頭に「今の機器より」が3方向の上の独立した1行で出る（${dimWarn.length} 枚）`,
  dimWarn.length > 0 && dimWarn.every((c) => c.lead === '今の機器より' && c.leadAbove),
  dimWarn.filter((c) => c.lead !== '今の機器より' || !c.leadAbove)
    .map((c) => `${c.screen}→${c.model}: ${c.lead === null ? '行が無い' : c.leadAbove ? c.lead : `${c.lead}（3方向の上の行に出ていない）`}`).join(' / '));

/* ---- 絶縁変換器: オプション（specs.option）の表示 ---- */

/**
 * `option` は `gate` に入れていないので、**判定では一切見えない**。
 * MS3749-A-O25 と MS3749-A-O25/H は仕様値が1つも違わず、差はオプションだけなので、
 * 画面に出していなければ③は同じ内容のカードが並ぶだけになる。
 * 「候補に出る」と「その差が読める」を別々に見る。
 *
 * カードの本文は `code` だけでなく `text`（仕様書 p.1 のオプション表の文言）まで
 * 見る。「H」とだけ出ても現場には伝わらないため、これは表示の要件そのもの。
 */
check('MS3749-A-O25 の③に MS3749-A-O25/H が候補として出る（差はオプションだけ）',
  isoO25.cards.includes('MS3749-A-O25/H'), isoO25.cards.join(' | ') || '候補0件');
check('MS3749-A-O25/H の候補カードに「ポリウレタン系コーティング」が出る（code だけでは伝わらない）',
  isoO25.panels.some((t) => t.includes('ポリウレタン系コーティング') && t.includes('/H')),
  isoO25.panels.join(' | ') || 'カテゴリ固有パネルが無い');

/**
 * オプションを持たない型式では、②に**オプションの欄そのものを出さない**。
 *
 * 「―」の欄を残すと、1出力型の「該当なし」とデータ未登録が同じ見た目になる
 * （`specs.option` を空配列で持たせないのと同じ理由）。
 * 欄が消えたのではなく出さないことを言えるように、**同じ画面が仕様欄を
 * 描いていること**（第1出力の欄がある）も併せて見る。
 */
check('MS3749-A-O25（option なし）の②にオプションの欄が出ない',
  !isoO25.labels.includes('オプション') && isoO25.labels.includes('第1出力'),
  isoO25.labels.join(' / '));

const isoD33 = await insulationResult('MS3749-A-D33/D');
check('MS3749-A-D33/D の②のオプション欄に「センサ供給電源 12V DC（±10%）3線式」が出る',
  isoD33.specOf('オプション')?.includes('センサ供給電源 12V DC（±10%）3線式') === true,
  `オプション欄: ${isoD33.specOf('オプション') ?? '欄が無い'}`);

/* ---- 絶縁変換器: 電源電圧（specs.powerSupply）の差を③に出す ---- */

/**
 * `powerSupply` も `gate` に入れていないので、**電源電圧が違っていても候補に並ぶ**。
 * MS3749-A-D45（AC100〜240V）と MS3749-D-D45（DC24V）は入力信号・第1出力・
 * 第2出力・外形寸法が同一で、どちらもオプションを持たない。違うのは電源電圧だけ
 * なので、パネルが無ければ③は差の読めない2枚のカードになる。
 *
 * **画面全体の文字列（`textContent('#app')`）で見ない。** このカテゴリは
 * `evidence.specs.srcNote` に型式コードの読み下しを書くので、
 * `DC24V` も `AC100〜240V` も出典行に現れる。パネルを消しても画面全体の検索では
 * 通ってしまう（オプションの `text`・第2出力の表記で2回踏んだ形。
 * `docs/design-insulation-converter.md` 6章）。だから**パネルの要素から**、
 * しかも**そのカードのパネル**から読む。
 *
 * 両方向を見るのは、基準機側の値だけ・候補側の値だけを出す実装でも
 * 片方向では通ってしまうため（`gate` の対称性検査と同じ考え方）。
 * 本文には基準機の値とこの候補の値の両方を要求する。
 */
const isoD45 = await insulationResult('MS3749-A-D45');
const psD45 = isoD45.panelOf('MS3749-D-D45', '電源電圧');
check('MS3749-A-D45 の③に電源電圧のパネルが出て、AC100〜240V と DC24V の両方が読める',
  psD45?.body.includes('AC100〜240V') === true
  && psD45.body.includes('DC24V')
  && psD45.body.includes('盤に来ている電源を確認')
  && psD45.tone === 'cmp-warn',
  psD45 ? `${psD45.tone} / ${psD45.body}` : `パネルが無い（${isoD45.panelTitlesOf('MS3749-D-D45')?.join(' / ') ?? 'カードが無い'}）`);

const isoDD45 = await insulationResult('MS3749-D-D45');
const psDD45 = isoDD45.panelOf('MS3749-A-D45', '電源電圧');
check('MS3749-D-D45 の③にも電源電圧のパネルが出る（逆向きでも基準機と候補の値がそろう）',
  psDD45?.body.includes('DC24V') === true
  && psDD45.body.includes('AC100〜240V')
  && psDD45.tone === 'cmp-warn',
  psDD45 ? `${psDD45.tone} / ${psDD45.body}` : `パネルが無い（${isoDD45.panelTitlesOf('MS3749-A-D45')?.join(' / ') ?? 'カードが無い'}）`);

/**
 * 電源電圧が同じ組では、パネルを出さない。
 *
 * MS3749-A-O25 と MS3749-A-O25/H はどちらも AC100〜240V。「電源電圧 同じ」の枠は
 * 情報を増やさず、本当に差がある枠と同じ場所を占める（オプションの
 * 「どちらも持たない組では出さない」と同じ扱い）。
 *
 * 空振り防止に、**同じカードにオプションのパネルが出ていること**を併せて見る。
 * これが無いと、`detailPanels` がパネルを1枚も返さない壊れ方や、
 * ③のカードごと描かれない壊れ方でも「電源電圧のパネルが無い」は真になる。
 */
const o25hTitles = isoO25.panelTitlesOf('MS3749-A-O25/H');
check('MS3749-A-O25 の③に電源電圧のパネルが出ない（候補と電源が同一・オプションのパネルは出る）',
  o25hTitles !== null
  && !o25hTitles.includes('電源電圧')
  && o25hTitles.includes('オプション'),
  `MS3749-A-O25/H のパネル: ${o25hTitles?.join(' / ') ?? 'カードが無い'}`);

/**
 * 1出力型（型式コードの第2出力が未記入）では、②に第2出力の欄を出さない。
 *
 * 前方一致で見るのは、「第2出力」と「第2出力 最大周波数」の2欄をまとめて
 * 落とすため。ここでも空振り防止に、第2出力を持つ MS3749-A-O25 では
 * 同じ欄が出ていることを併せて見る（欄の描画ごと壊れたら両方が落ちる）。
 */
const isoD4 = await insulationResult('MS3749-A-D4/H');
check('MS3749-A-D4/H の②に第2出力の欄が出ない（1出力型・MS3749-A-O25 では出る）',
  !isoD4.labels.some((l) => l.startsWith('第2出力'))
  && isoD4.labels.includes('第1出力')
  && isoO25.labels.includes('第2出力'),
  `A-D4/H: ${isoD4.labels.join(' / ')} ／ A-O25: ${isoO25.labels.join(' / ')}`);

/**
 * 銘板表記の変換表に無い値は、仕様書の表記のまま出す。
 *
 * 銘板の写真で読めたのは OPN.C. と Line Driver Pulse の2つだけで、
 * DC電圧パルス・電圧パルス10V・電圧パルス12V は未確認。**未知の値を握りつぶさない**
 * ことをここで固定する。`formatSignal` が表に無い値を空文字や「―」に倒す実装に
 * なると、登録済みの値が画面から消えるが、O25 側の検査だけでは落ちない。
 */
check('MS3749-A-D4/H の②で第1出力が「電圧パルス12V」のまま（変換表に無い値はそのまま出す）',
  isoD4.specOf('第1出力') === '電圧パルス12V' && isoD4.specOf('入力信号') === 'DC電圧パルス',
  `入力信号: ${isoD4.specOf('入力信号') ?? '欄が無い'}`
  + ` / 第1出力: ${isoD4.specOf('第1出力') ?? '欄が無い'}`);

/**
 * 略記であることを②で名乗る（`nameplateNote`）。
 *
 * 「OPN.C.」は仕様書のどこにも出てこない綴りなので、仕様書だけを持っている人は
 * これだけでは照合できない。②に対応表を1行出して結び付ける。値そのものを
 * 併記にしない理由は `insulation.mjs` の `nameplateNote` に書いた
 * （同じ `format` が③のカード右上にも掛かり、短くした意味が消えるため）。
 *
 * 変換が1つも起きていない型式（MS3749-A-D4/H）に**この行が出ないこと**も併せて見る。
 * 出てしまうと、仕様書の表記のまま出している値まで「銘板の印字」と名乗る。
 * 両側を見るので、行を常時出す実装でも常時出さない実装でも落ちる。
 */
const npRow = isoO25.specOf('信号名の表記');
check('②が銘板表記であることを名乗る（MS3749-A-O25 に対応表・MS3749-A-D4/H には出ない）',
  npRow?.includes('銘板') === true
  && npRow.includes('OPN.C.＝無電圧接点・オープンコレクタ')
  && npRow.includes('OPN.C.＝オープンコレクタ')
  && npRow.includes('Line Driver Pulse＝ラインドライバ・パルス')
  && !isoD4.labels.includes('信号名の表記'),
  `A-O25: ${npRow ?? '欄が無い'} ／ A-D4/H のラベル: ${isoD4.labels.join(' / ')}`);

/* ---- 絶縁変換器: 渡辺電機工業 WVP-DS（MS3749 と同じカテゴリに同居する） ---- */

/**
 * WVP-DS 25件は MS3749 14件と `specs` のキーが違う（出力が1系統・応答時間を持つ）。
 * 同じカテゴリに置いたので、**混ざらないこと**と**WVP どうしは判定が働くこと**の
 * 両方を見る。
 *
 * ここでも `#app` 全体の文字列では見ない。このカテゴリは
 * `evidence.specs.srcNote` に型式コードの読み下しを書くので、「約25ms」も
 * 「AC110V」も出典行に現れる（同じ罠を2回踏んだ記録が
 * `docs/design-insulation-converter.md` 6章にある）。欄とパネルの要素から読む。
 */
const wvpR1 = await insulationResult('WVP-DS-25R-1');
check('WVP-DS-25R-1 を検索して②確認画面に到達する', wvpR1.reached);

/**
 * 応答時間はデータでは μs の数値（25000）で、資料の表記は「約25ms」。
 * **「約」を落とさない**のが要件そのもの（資料は3機種とも「約」付きで書いている）。
 * 25000 を 25ms ちょうどと読ませないため、`formatResponse` が付けている。
 */
check('WVP-DS-25R-1 の②で応答時間が「約25ms」と表示される',
  wvpR1.specOf('応答時間') === '約25ms', `応答時間欄: ${wvpR1.specOf('応答時間') ?? '欄が無い'}`);

/**
 * 応答時間が同値なら候補になる。
 *
 * WVP-DS-25R-1 / -4 / -5 は入力信号・出力信号・応答時間が同一で、違うのは電源だけ
 * （AC100V / AC110V / AC220V）。電源電圧は `gate` に入れていないので候補に並ぶ。
 *
 * 「遅いものを候補にしない」ことを見る検査は、下の DE・DZ の節にある。
 * WVP-DS 25件だけを登録していた時点では全件が 25000μs で、応答時間で落ちる組が
 * 0件だったため作れなかった（対象0件のまま PASS する検査になる。CLAUDE.md）。
 */
check('WVP-DS-25R-1 の③に WVP-DS-25R-4 と WVP-DS-25R-5 が出る（応答時間が同値なら候補になる）',
  wvpR1.cards.includes('WVP-DS-25R-4') && wvpR1.cards.includes('WVP-DS-25R-5'),
  wvpR1.cards.join(' | ') || '候補0件');

/**
 * その2件に電源電圧の橙パネルが出る。基準機の値とこの候補の値の両方を要求する
 * （MS3749 側の同じ検査と同じ形。片側の値だけを出す実装でも落ちるように）。
 * カードごとに読むので、「どちらかのカードに出ていれば通る」にはならない。
 */
const wvpPanels = ['WVP-DS-25R-4', 'WVP-DS-25R-5'].map((model) => ({
  model, panel: wvpR1.panelOf(model, '電源電圧'), supply: model.endsWith('-4') ? 'AC110V' : 'AC220V',
}));
check('WVP-DS-25R-4 と WVP-DS-25R-5 の候補カードに電源電圧の橙パネルが出る',
  wvpPanels.every((x) => x.panel?.tone === 'cmp-warn'
    && x.panel.body.includes(x.supply)
    && x.panel.body.includes('AC100V')
    && x.panel.body.includes('盤に来ている電源を確認')),
  wvpPanels.map((x) => `${x.model}: ${x.panel ? `${x.panel.tone} / ${x.panel.body}` : `パネルが無い（${wvpR1.panelTitlesOf(x.model)?.join(' / ') ?? 'カードが無い'}）`}`).join(' ／ '));

/**
 * パルス（MS3749）とアナログ（WVP）は互いの候補にならない。
 *
 * `gate` は出力信号のキーが違う組を候補にしない（MS3749 は `output1Signal`、
 * WVP は `outputSignal`）。入力信号の値も一致しないので二重に落ちる。
 * **両方向を見る**のは、片方向だけでは非対称に壊れたときに素通りするため。
 * 候補が0件のまま真になる空振りを防ぐため、候補が1件以上あることも併せて見る。
 */
check('WVP-DS-25R-1 の③に MS3749 のどの型式も出ない（パルスとアナログは混ざらない）',
  wvpR1.cards.length > 0 && !wvpR1.cards.some((m) => m.startsWith('MS3749')),
  wvpR1.cards.join(' | ') || '候補0件');
check('MS3749-A-O25 の③に WVP のどの型式も出ない（逆向きでも同じ）',
  isoO25.cards.length > 0 && !isoO25.cards.some((m) => m.startsWith('WVP')),
  isoO25.cards.join(' | ') || '候補0件');

/* ---- 絶縁変換器: 応答時間の判定が画面で働く（WVP-DE 500μs / DZ 200ms） ---- */

/**
 * 入力 DC0～10V ／ 出力 DC0～10V の4件は、**応答時間だけが違う**（添付 §8-1 [1]）。
 *
 *   WVP-DE-15P-4  約500μs
 *   WVP-DS-15P-1  約25ms   WVP-DS-15P-4  約25ms
 *   WVP-DZ-15P-1  約200ms
 *
 * 電源電圧は `gate` に入れていないので、判定に残るのは応答時間だけ。
 * つまりこの4件は、**非対称な条件が画面でどう出るかをそのまま示す組**になる。
 * 判定そのもの（全件を通した辺の向き）は `tools/test-insulation-response.mjs` が
 * 全件走査で見るので、ここで見るのは画面に出るか出ないかに絞る。
 *
 * ③のカード一覧（`.card .model`）から読む。`#app` 全体の文字列では見ない——
 * このカテゴリは `evidence.specs.srcNote` に型式コードの読み下しを書くので、
 * 「WVP-DZ」も「約200ms」も出典行に現れる（同じ罠を2回踏んだ記録が
 * `docs/design-insulation-converter.md` 6章にある）。
 *
 * **どの検査にも「候補が1件以上ある」を併せて見る**（0件のまま真になる空振り防止）。
 * 「出ない」側の検査は、カテゴリごと壊れて③が空になっても真になるため。
 */
const wvpDs15 = await insulationResult('WVP-DS-15P-1');
check('WVP-DS-15P-1 を検索して②確認画面に到達する', wvpDs15.reached);
check('WVP-DS-15P-1（25ms）の③に WVP-DE-15P-4（500μs）が出る（速い側は候補になる）',
  wvpDs15.cards.includes('WVP-DE-15P-4'), wvpDs15.cards.join(' | ') || '候補0件');
check('WVP-DS-15P-1（25ms）の③に WVP-DZ-15P-1（200ms）が出ない（遅いため）',
  wvpDs15.cards.length > 0 && !wvpDs15.cards.includes('WVP-DZ-15P-1'),
  wvpDs15.cards.join(' | ') || '候補0件');

/**
 * 逆向き。WVP-DE-15P-4（最速）を基準にすると、同じ入力・出力の DS・DZ は
 * すべて遅いので候補が0件になる。**0件パネルが出ていることも併せて見る**——
 * ③が描かれない壊れ方でも「DS が出ない」は真になるため。
 * 0件パネルの文面そのものは MS3749-A-D44/H 側の検査が見ている。
 */
const wvpDe15 = await insulationResult('WVP-DE-15P-4');
check('WVP-DE-15P-4 を検索して②確認画面に到達する', wvpDe15.reached);
check('WVP-DE-15P-4（500μs）の③に WVP-DS-15P-1（25ms）が出ない（遅いため・③は0件）',
  !wvpDe15.cards.includes('WVP-DS-15P-1') && wvpDe15.cards.length === 0 && wvpDe15.note !== '',
  wvpDe15.cards.join(' | ') || `候補0件（0件パネル: ${wvpDe15.note ? 'あり' : '無い'}）`);

/**
 * 最も遅い DZ を基準にすると、同じ入力・出力のものは全部が同じか速いので全件が並ぶ。
 * **DS と DE の両方**を要求するのは、`responseWithin` が `<` （同値を落とす）や
 * 等号のみに壊れたときに片方だけでは素通りするため。
 */
const wvpDz15 = await insulationResult('WVP-DZ-15P-1');
check('WVP-DZ-15P-1 を検索して②確認画面に到達する', wvpDz15.reached);
check('WVP-DZ-15P-1（200ms）の③に WVP-DS-15P-1 と WVP-DE-15P-4 の両方が出る',
  wvpDz15.cards.includes('WVP-DS-15P-1') && wvpDz15.cards.includes('WVP-DE-15P-4'),
  wvpDz15.cards.join(' | ') || '候補0件');

/**
 * ②の応答時間の表示が、μs と ms を**資料の表記どおりに出し分ける**こと。
 *
 * データは3機種とも μs の数値（500 / 25000 / 200000）で、`formatResponse` が
 * 1000μs 以上のときだけ ms へ寄せる。DE の 500μs を「約0.5ms」と出すと、
 * 資料（2206A-06）のどこにも無い表記になって照合できない。
 * PR #40 では DS（25ms）しか通っていなかったので、両端をここで固定する。
 *
 * **「約」を落とさない**のが要件そのもの（資料は3機種とも「約」付きで書いている）。
 * 500 を 500μs ちょうどと読ませないため、`formatResponse` が付けている。
 * 欄そのものから読むのは、「約200ms」も「約500μs」も `evidence.specs.srcNote` の
 * 型式コードの読み下しに現れるため（`#app` 全体では空振りする）。
 */
check('WVP-DE-15P-4 の②で応答時間が「約500μs」と表示される（μs はそのまま・ms に寄せない）',
  wvpDe15.specOf('応答時間') === '約500μs',
  `応答時間欄: ${wvpDe15.specOf('応答時間') ?? '欄が無い'}`);
check('WVP-DZ-15P-1 の②で応答時間が「約200ms」と表示される（200000μs → ms）',
  wvpDz15.specOf('応答時間') === '約200ms',
  `応答時間欄: ${wvpDz15.specOf('応答時間') ?? '欄が無い'}`);

/* ---- 絶縁変換器: 渡辺電機工業 WGP（WVP と外形寸法が違う） ---- */

/**
 * WGP 9件は WVP 39件と入力・出力の表が同じ（資料が同じ表を載せている）ので、
 * `gate` の条件——入力信号・出力信号・応答時間——をすべて通る。
 * つまり**シリーズをまたいで候補が並ぶ**（実測で30本）。
 * 違うのは外形寸法（WGP 105×25.6×136.5mm ／ WVP 97×51×126mm）と、
 * データに持っていない端子配列。どちらも `gate` には入っていない。
 *
 * ここで見るのは、その差が③で読めること。
 *
 * **`#app` 全体の文字列では見ない。** このカテゴリは `evidence.specs.srcNote` に
 * 型式コードの読み下しを、`evidence.dims.srcNote` に外形寸法をそのまま書くので、
 * 「105(H)×25.6(W)×136.5(D)mm」は出典行に必ず現れる。パネルを消しても
 * 画面全体の検索では通ってしまう（オプションの `text`・第2出力の表記で2回踏んだ形。
 * `docs/design-insulation-converter.md` 6章）。だから**そのカードのパネル**から読む。
 */
const wvpDs36 = await insulationResult('WVP-DS-36P-1');
check('WVP-DS-36P-1 を検索して②確認画面に到達する', wvpDs36.reached);
check('WVP-DS-36P-1 の③に WGP-DS-36P-1 が出る（入力・出力・応答時間が同じでシリーズが違う）',
  wvpDs36.cards.includes('WGP-DS-36P-1'), wvpDs36.cards.join(' | ') || '候補0件');

/**
 * 外形寸法のパネルは、基準機の寸法とこの候補の寸法の**両方**を出す
 * （電源電圧のパネルと同じ要件。片側の値だけを出す実装では落ちる）。
 * 資料の書き方（`105(H)×25.6(W)×136.5(D)mm`）に合わせているので、
 * 検査もその綴りで見る——`dims` の3つの数値を別々に見ると、
 * H と W を取り違えた実装（`97(H)` を `51(H)` と出すなど）が通ってしまう。
 * 枠の色はクラス名（`cmp-warn`）で読む。色コードは検査に書かない（CLAUDE.md）。
 */
const dimPanel36 = wvpDs36.panelOf('WGP-DS-36P-1', '外形寸法');
check('WGP-DS-36P-1 の候補カードに外形寸法の橙パネルが出て、基準と候補の寸法が両方読める',
  dimPanel36?.tone === 'cmp-warn'
  && dimPanel36.body.includes('105(H)×25.6(W)×136.5(D)mm')
  && dimPanel36.body.includes('97(H)×51(W)×126(D)mm')
  && dimPanel36.body.includes('取付スペースと、端子配列が同じかを確認'),
  dimPanel36 ? `${dimPanel36.tone} / ${dimPanel36.body}`
    : `パネルが無い（${wvpDs36.panelTitlesOf('WGP-DS-36P-1')?.join(' / ') ?? 'カードが無い'}）`);

/**
 * **端子配列が違うと断定しない。**
 *
 * WGP と WVP は現に端子配列が違うが、データに持っていないのだから画面で
 * 断定はできない。将来、寸法が違っても端子配列が同じシリーズが入れば
 * 断定はそのまま嘘になる（段4で「容量不足」と断定しなかったのと同じ原則。
 * `docs/design-c-legacy-inverters.md` 6-10 節）。
 *
 * 断定の形を並べて**1つも現れないこと**を見る。「確認してください」の形が
 * 出ていることは上の検査が見ているので、ここは断定が混ざらないことだけに絞る。
 * パネルが無いと空振りするので、パネルが取れていることも併せて見る。
 */
const assertive = ['端子配列も異なります', '端子配列が異なります', '端子配列も違います', '端子配列が違います']
  .filter((w) => dimPanel36?.body.includes(w));
check('外形寸法のパネルが「端子配列も異なります」と断定しない（データに持っていない）',
  dimPanel36 !== null && assertive.length === 0,
  dimPanel36 ? (assertive.join(' / ') || dimPanel36.body) : 'パネルが無い');

/**
 * **パネルが2枚並ぶ組。** WGP-DS-15P-1（AC100〜120V・105×25.6×136.5mm）と
 * WVP-DS-15P-4（AC110V・97×51×126mm）は電源電圧も外形寸法も違う。
 * PR #36 の電源電圧のパネルを足した時点では、2枚並ぶ組がデータに1組も無く
 * 並び順を固定できなかった（対象0件のまま PASS する検査になる。CLAUDE.md）。
 * WGP を足したことで実在するようになったので、**並び順ごとここで固定する**。
 *
 * 順は 電源電圧 → 外形寸法（理由は `src/categories/insulation.mjs` の
 * `detailPanels`）。見出しの配列をそのまま突き合わせるので、
 * 片方が消えても順が入れ替わっても落ちる。
 */
const wgpDs15 = await insulationResult('WGP-DS-15P-1');
check('WGP-DS-15P-1 を検索して②確認画面に到達する', wgpDs15.reached);
check('WGP-DS-15P-1 の③に WVP-DS-15P-4 が出る（電源も寸法も違う組）',
  wgpDs15.cards.includes('WVP-DS-15P-4'), wgpDs15.cards.join(' | ') || '候補0件');

const twoPanels = wgpDs15.panelTitlesOf('WVP-DS-15P-4');
const psPanel15 = wgpDs15.panelOf('WVP-DS-15P-4', '電源電圧');
const dimPanel15 = wgpDs15.panelOf('WVP-DS-15P-4', '外形寸法');
check('WVP-DS-15P-4 の候補カードに電源電圧と外形寸法のパネルが 電源電圧 → 外形寸法 の順で2枚出る',
  JSON.stringify(twoPanels) === JSON.stringify(['電源電圧', '外形寸法'])
  && psPanel15?.body.includes('AC110V') === true && psPanel15.body.includes('AC100〜120V')
  && dimPanel15?.body.includes('97(H)×51(W)×126(D)mm') === true
  && dimPanel15.body.includes('105(H)×25.6(W)×136.5(D)mm'),
  `パネル: ${twoPanels?.join(' / ') ?? 'カードが無い'}`
  + ` ／ 電源電圧: ${psPanel15?.body ?? '無い'} ／ 外形寸法: ${dimPanel15?.body ?? '無い'}`);

/**
 * **寸法が同じ組には外形寸法のパネルを出さない。**
 *
 * WVP どうし（WVP-DS-25R-1 ⇔ WVP-DS-25R-4）は 97×51×126mm で同一。
 * 「外形寸法 同じ」の枠は情報を増やさず、本当に差がある枠と同じ場所を占める
 * （オプション・電源電圧の「差が無い組では出さない」と同じ扱い）。
 *
 * 空振り防止に、**同じカードに電源電圧のパネルが出ていること**を併せて見る。
 * これが無いと、`detailPanels` がパネルを1枚も返さない壊れ方や、
 * ③のカードごと描かれない壊れ方でも「外形寸法のパネルが無い」は真になる。
 */
const sameDimTitles = wvpR1.panelTitlesOf('WVP-DS-25R-4');
check('WVP-DS-25R-1 の③に外形寸法のパネルが出ない（WVP どうしは寸法が同じ・電源電圧のパネルは出る）',
  sameDimTitles !== null
  && !sameDimTitles.includes('外形寸法')
  && sameDimTitles.includes('電源電圧'),
  `WVP-DS-25R-4 のパネル: ${sameDimTitles?.join(' / ') ?? 'カードが無い'}`);

/**
 * **WGP-DE は全データで最速（120μs）なので、③が0件になる。**
 *
 * WGP-DE-25R-1 と同じ DC±10V → DC±10V を持つのは WVP-DS-25R-1/-4/-5（25ms）と
 * WVP-DE-25R-1（500μs）で、いずれも遅い。0件は登録の欠落ではなく
 * **判定が働いた結果**なので、逆向き（WVP-DS-25R-1 を基準）では
 * WGP-DE-25R-1 が候補に出ることを併せて見る。片方向だけだと、
 * WGP-DE-25R-1 がデータから消えても・入力信号が壊れても同じ0件になる。
 *
 * 0件パネルが出ていることも見る（③が描かれない壊れ方でも「0件」は真になる）。
 * 文面そのものは MS3749-A-D44/H 側の検査が見ている。
 */
const wgpDe25 = await insulationResult('WGP-DE-25R-1');
check('WGP-DE-25R-1 を検索して②確認画面に到達する', wgpDe25.reached);
check('WGP-DE-25R-1（120μs）の②で応答時間が「約120μs」と表示される（μs のまま・ms に寄せない）',
  wgpDe25.specOf('応答時間') === '約120μs',
  `応答時間欄: ${wgpDe25.specOf('応答時間') ?? '欄が無い'}`);
check('WGP-DE-25R-1 の③が0件になる（全データで最速なので、同じ入出力の遅い機器は候補にならない）',
  wgpDe25.cards.length === 0 && wgpDe25.note !== '',
  wgpDe25.cards.join(' | ') || `候補0件（0件パネル: ${wgpDe25.note ? 'あり' : '無い'}）`);
check('WVP-DS-25R-1（25ms）の③には WGP-DE-25R-1 が出る（逆向きは出る＝0件は判定の結果）',
  wvpR1.cards.includes('WGP-DE-25R-1'), wvpR1.cards.join(' | ') || '候補0件');

/* ---- 絶縁変換器: 渡辺電機工業 WGP-FZ（同じ WGP でパルス側） ---- */

/**
 * **WGP-FZ-14FK-1 の③は0件になる。** 第2出力が `電圧パルス12V` で、
 * 他の2件（`オープンコレクタ`）と違うため。入力信号・第1出力・電源は
 * `WGP-FZ-14FC-1` と同一なので、**落ちているのは第2出力の条件だけ**で、
 * `MS3749-A-O22` ⇔ `MS3749-A-O25`（第2出力だけが違うので互いの候補に出ない）と
 * 同じ形になる。
 *
 * 0件パネルが出ていることも併せて見る（③のカードごと描かれない壊れ方でも
 * 「候補0件」は真になる）。文面そのものは MS3749-A-D44/H 側の検査が見ている。
 * その文面は「出力信号（2出力型は第1出力）」と**系列名を出さない**形にしてある。
 * FZ も2出力型なので、系列名で書くと FZ の0件画面が他人の条件を名乗ることになる。
 *
 * **見る段を「判定条件がすべて一致」に限った**（設計 8-2）。D4 で候補が基準の一部だけを含む組も
 * 下の段に出すので、FZ-14FK-1 の下の段には MS3749-A-D44/H が出て、全段0件ではなくなった。
 * 0件パネルの代わりに「判定条件がすべて一致する候補はありません。」が出ていることを見る
 * （③が描かれない壊れ方でも「0件」は真になるため、という元の意図と同じ）。画面は上で読んである。
 */
check('WGP-FZ-14FK-1 を検索して②確認画面に到達する', fzFK1.reached);
check(`WGP-FZ-14FK-1 の③の「判定条件がすべて一致」の段が${fzFK1.cards.length}件になり、その断りが出る（第2出力の種別が違う。下の段 ${fzFK1.lowerCards.length} 件）`,
  fzFK1.reached && fzFK1.cards.length === 0 && fzFK1.noExact,
  fzFK1.cards.join(' | ') || `判定条件がすべて一致 0件（断り: ${fzFK1.noExact ? 'あり' : '無い'}）`);

/**
 * **WGP-FZ-14FC-1 ⇔ WGP-FZ-14FC-3 は電源だけが違う。**
 *
 * 入力信号・第1出力・第2出力・外形寸法が同一で、どちらもオプションを持たない。
 * `gate` は `powerSupply` を見ないので候補に並び、差は③の電源電圧のパネルでしか
 * 読めない（`MS3749-A-D45` ⇔ `MS3749-D-D45` と同じ形。8-1 の再現）。
 *
 * **そのカードのパネルから読む。** 画面全体の文字列で見ると、
 * `evidence.specs.srcNote` の型式コードの読み下しに `DC24V` も `AC100〜120V` も
 * 出ているので、パネルを消しても通ってしまう（`docs/design-insulation-converter.md` 6章）。
 * 本文には基準機の値とこの候補の値の両方を、枠の色はクラス名で要求する。
 */
const fzFC1 = await insulationResult('WGP-FZ-14FC-1');
check('WGP-FZ-14FC-1 を検索して②確認画面に到達する', fzFC1.reached);
const psFC3 = fzFC1.panelOf('WGP-FZ-14FC-3', '電源電圧');
check('WGP-FZ-14FC-1 の③に WGP-FZ-14FC-3 が出て、電源電圧のパネルに DC24V と AC100〜120V の両方が読める',
  fzFC1.cards.includes('WGP-FZ-14FC-3')
  && psFC3?.body.includes('DC24V') === true
  && psFC3.body.includes('AC100〜120V')
  && psFC3.tone === 'cmp-warn',
  fzFC1.cards.join(' | ') || '候補0件');

/* ---- 絶縁変換器: 渡辺電機工業 WGP-MS（ポテンショメータ入力。入力レンジで分かれる） ---- */

/**
 * **WGP-MS-24P-1（0～1kΩ）と WGP-MS-23P-1（0～500Ω）は、入力レンジだけが違う。**
 * 出力（P＝DC0～10V）・応答時間（25ms）・電源・外形寸法が同一なので、
 * `inputSignal` がレンジを持たず種別の語（`ポテンショメータ`）だけになると、
 * この2件は互いの候補に出る。0～500Ω の機器と 0～1kΩ の機器が互換だと画面に出る。
 * `DC0～5V` と `DC0～10V` がレンジごと別の値になっているのと同じ扱いを、
 * 入力が抵抗値の機種でも保っていることをここで固定する。
 *
 * 両方向を見る（片方向だけだと、非対称に壊れたときに素通りする）。
 * 0件パネルが出ていることも併せて見るのは、③のカードごと描かれない壊れ方でも
 * 「相手が出ない」は真になるため（WGP-FZ-14FK-1 と同じ形）。
 */
const ms24 = await insulationResult('WGP-MS-24P-1');
const ms23 = await insulationResult('WGP-MS-23P-1');
check('WGP-MS-24P-1 と WGP-MS-23P-1 が互いの③に出ない（入力レンジが違う）',
  ms24.reached && ms23.reached
  && !ms24.cards.includes('WGP-MS-23P-1') && !ms23.cards.includes('WGP-MS-24P-1')
  && ms24.note !== '' && ms23.note !== '',
  `24P-1 の③: ${ms24.reached ? (ms24.cards.join(' | ') || `候補0件（0件パネル: ${ms24.note ? 'あり' : '無い'}）`) : '②に到達しない'}`
  + ` / 23P-1 の③: ${ms23.reached ? (ms23.cards.join(' | ') || `候補0件（0件パネル: ${ms23.note ? 'あり' : '無い'}）`) : '②に到達しない'}`);

/* ---- 絶縁変換器: 渡辺電機工業 WGP-FV（パルス入力・直流出力。アナログ側） ---- */

/**
 * **測定周波数は型式コードに現れないので、データに持たず `note` で言う。**
 * 同じ型式でも測定周波数が違えば互換ではないので、現場が交換時に知る必要のある
 * 1点になる。`spec`（#app 全体）で見ると `srcNote` の語で通り得るので、
 * ②の note の欄から読む。
 */
const fv14A = await insulationResult('WGP-FV-14A-1');
check('WGP-FV-14A-1 を検索して②確認画面に到達する', fv14A.reached);
check('WGP-FV-14A-1 の②に note（測定周波数は注文時に指定）が描かれる',
  fv14A.deviceNote.includes('測定周波数（フルスケール）は注文時に指定する値'),
  `取得: "${fv14A.deviceNote}"`);

/**
 * 生産終了の印は2件とも付ける（D120 追記10）。代替はお知らせの表で系列名（WSP-FV）だけなので後継は持たず、
 * 代わりに note が生産終了の時期と代替系列を言う。印だけ付いて note が消えると、次に何を探すかが画面から読めなくなる。
 * 印が付いても候補の出方は変わらない（2件とも③に1枚も出ない）ことも、ここで一緒に見る。
 */
const fv14P = await insulationResult('WGP-FV-14P-1');
check('WGP-FV 2件の②に生産終了の注意書きと、note の「2026年12月末に生産終了、推奨代替品型式は WSP-FV」が出て、③の候補は0件',
  [fv14A, fv14P].every((r) => r.reached && r.spec.includes('この型式は生産終了です')
    && r.deviceNote.includes('2026年12月末に生産終了、推奨代替品型式は WSP-FV')
    && r.cards.length === 0 && r.lowerCards.length === 0),
  [fv14A, fv14P].map((r) => `注意書き ${r.spec.includes('この型式は生産終了です') ? 'あり' : '無い'} / note "${r.deviceNote}" / 候補 ${r.cards.length + r.lowerCards.length}`).join(' ｜ '));

/**
 * **WGP-FZ と WGP-FV は入力信号が同じ綴りで、分けているのは出力信号のキーだけ。**
 * 仕様書が入力コード `14` を同じ文言で書いているので同じ値にした（`insulation.mjs`
 * の「WGP-FV」3.）。FZ は `output1Signal`、FV は `outputSignal` を持つので `gate` の
 * 条件2で落ちる。**綴りが同じであることも併せて見る**——綴りがずれると条件1で落ち、
 * 条件2を消しても「互いに出ない」が真のまま素通りするため（WGP-MS の検査と同じ形）。
 * なお条件2のうちキーの比較（`outputSignalKey(a) !== outKey`）だけを外しても、
 * この検査は落ちない。基準のキーで値を比べる `signalMatch` が、相手がそのキーを
 * 持たないことで false を返すため（キーの違いが2箇所で効いている。実測で確認）。
 */
/**
 * 入力 14 は電圧パルスと接点（ON-OFFパルス）をディップスイッチで選ぶ（17-2・D96）ので、WGP-FZ・WGP-FV が基準の画面に
 * 入力のスイッチの今の設定を問う問いが出る（17-6。第1出力の問いと同じ考え方）。FZ では第1出力の問いより前に並ぶ。
 * 入力が1つの方式に決まる型式（MS3749-A-D44/H）には出ない。
 */
const IN_Q = '入力のディップスイッチを今どれに設定しているか（電圧パルス入力・接点入力（検出 5V））';
const inQAt = (r) => r.questions.findIndex((q) => q.includes(IN_Q));
const out1QAt = (r) => r.questions.findIndex((q) => q.includes('第1出力のディップスイッチを今どれに設定しているか'));
check('WGP-FZ-14FC-1・WGP-FV-14A-1 の③に入力のディップスイッチの問いが出て（FZ は第1出力の問いより前）、MS3749-A-D44/H には出ない',
  inQAt(fzFC1) >= 0 && inQAt(fzFC1) < out1QAt(fzFC1) && inQAt(fv14A) >= 0 && isoD44.reached && inQAt(isoD44) === -1,
  `FZ: ${fzFC1.questions.join(' / ') || '無い'} / FV: ${fv14A.questions.join(' / ') || '無い'} / D44/H: ${isoD44.questions.join(' / ') || '無い'}`);

const fzIn = fzFC1.specOf('入力信号');
check('WGP-FZ-14FC-1 と WGP-FV-14A-1 が互いの③に出ない（入力信号の綴りは同じ、出力信号のキーが違う）',
  fv14A.reached && fzFC1.reached && fzIn !== null && fzIn === fv14A.specOf('入力信号')
  && !fzFC1.cards.includes('WGP-FV-14A-1') && !fv14A.cards.includes('WGP-FZ-14FC-1'),
  `入力信号 FZ「${fzIn}」/ FV「${fv14A.specOf('入力信号')}」`
  + ` / FZ の③: ${fzFC1.cards.join(' | ') || '候補0件'} / FV の③: ${fv14A.cards.join(' | ') || '候補0件'}`);

/* ---- 絶縁変換器: エムジー WRPP（2相入力） ---- */

/**
 * **WRPP-A1NNR-M2 の②に外形図が描かれる。**
 *
 * 登録した当初（PR #52）は `dims` を持たず、②は外形図の代わりに「外形寸法は未確認のため
 * 図を表示しません。」を出していた。外形図 NG-2222 Rev.3 で寸法が確かめられ（依頼者が図を
 * 目で見て確認。`docs/msystem-wrpp-verified.md` 3章）、`dims` は外形の最大寸法
 * 高さ 80・幅 72（ソケット）・奥行き 136mm、`evidence.dims` は `verified` になった。
 *
 * 見るのは3つ:
 *
 * - 外形図（svg）が描かれ、外形図なしの断りが**要素としても文言としても**出ないこと。
 *   要素だけを見ると、断りの文言が別の枠で残る壊れ方を拾えない
 * - 図のラベルが辺ごとに `W 72mm` / `H 80mm` / `D 136mm` であること。数値だけを見ると、
 *   本体の幅 50mm で登録し直す・W と H を入れ替える、という壊れ方が通る
 * - 出典行の寸法のバッジが「確認済」で、リンク先が外形図のPDF（仕様書ではない）であること。
 *   srcUrl を仕様書のまま残す取り違えを止める
 */
const wrpp = await insulationResult('WRPP-A1NNR-M2');
check('WRPP-A1NNR-M2 を検索して②確認画面に到達する', wrpp.reached);
check('WRPP-A1NNR-M2 の②に外形図が描かれ、「外形寸法は未確認のため図を表示しません」が出ない',
  wrpp.flow.includes('外形図') && !wrpp.flow.includes('外形図なしの断り')
  && !wrpp.spec.includes('外形寸法は未確認のため図を表示しません'),
  `②の並び: ${wrpp.flow.join(' → ') || '取得できない'}`);
check('WRPP-A1NNR-M2 の②の外形図が W 72mm・H 80mm・D 136mm（外形の最大寸法。幅はソケット）',
  ['W 72mm', 'H 80mm', 'D 136mm'].every((l) => wrpp.dimLabels.includes(l)) && wrpp.dimLabels.length === 3,
  `図のラベル: ${wrpp.dimLabels.join(' / ') || '図が無い'}`);
check('WRPP-A1NNR-M2 の②の出典行で寸法が「確認済」になり、出典が外形図のPDFを指す',
  !!wrpp.dimsEvidence && wrpp.dimsEvidence.text.startsWith('寸法 確認済')
  && wrpp.dimsEvidence.href === 'https://www.mgco.jp/mssjapanese/PDF/NG/W/ngwrpp.pdf'
  && wrpp.dimsEvidence.text.includes('外形図 NG-2222 Rev.3'),
  wrpp.dimsEvidence ? `${wrpp.dimsEvidence.text.slice(0, 40)}… / ${wrpp.dimsEvidence.href}` : '寸法のバッジが無い');
/**
 * 相数・論理は②の仕様欄から読む（`#app` 全体だと `srcNote` の語で通る）。
 * note も欄（`.note`）から読み、2相であること・論理が反転であること・
 * 接点の ON/OFF と出力の対応が未確認であることの3点を見る。
 */
check('WRPP-A1NNR-M2 の②に入力の相数 2・出力の論理 反転が出る',
  wrpp.specOf('入力の相数（回路数）') === '2' && wrpp.specOf('出力の論理') === '反転',
  `入力の相数: ${wrpp.specOf('入力の相数（回路数）') ?? '欄が無い'} / 出力の論理: ${wrpp.specOf('出力の論理') ?? '欄が無い'}`);
check('WRPP-A1NNR-M2 の②の note が2相・反転・論理の対応が未確認であることを言う',
  wrpp.deviceNote.includes('A相・B相の2相')
  && wrpp.deviceNote.includes('出力の論理は反転')
  && wrpp.deviceNote.includes('接点の ON/OFF と出力の対応は、資料の図を未確認'),
  `取得: "${wrpp.deviceNote}"`);

/**
 * **WRPP の判定一致は0件のまま。** 入力信号 `無電圧スイッチ` を持つのがこの1件だけで、
 * `gate` の条件1で全件が落ちる（MS3749 の綴りに寄せていない。`insulation.mjs` の「WRPP」2.）。
 *
 * もとは「③が0件になり、0件パネルが出る」と「全段0件」の2つの検査だった。D96 で D1 が解け
 * （`docs/design-insulation-converter.md` 17章）、配線変更または台数増の段に 17-3 の6枚が出るようになったので、
 * 名前と中身を合わせて直した（17-8）。判定一致が0件で下の段だけがあるので、0件パネルは出ず、
 * 下の段の前に「判定条件がすべて一致する候補はありません。」の1行が出る（D8）。
 */
check('WRPP-A1NNR-M2 の③は判定一致が0件で、0件パネルが出ず、下の段の前に「判定条件がすべて一致する候補はありません。」が出る',
  wrpp.reached && wrpp.cards.length === 0 && !wrpp.note.includes('互換品候補は見つかりませんでした') && wrpp.noExact,
  `判定一致: ${wrpp.cards.join(' | ') || '0件'} / 0件パネル: ${wrpp.note ? 'あり' : '無い'} / D8 の1行: ${wrpp.noExact}`);

/**
 * 配線変更または台数増の段（17-3・17-8・17-11 の4）。見出しはこの段だけで、6枚のカードの型式と台数の表示
 * （「× 1台」「× 2台」「× 4台」）を、段の中の並びのまま固定する。同じ型式が2枚ずつ並ぶ（ルール違い）ので、
 * 台数の表示で見分けられることを見る。カードの中身（構成・接点の電流など）は `tools/test-insulation-classes.mjs` が見る。
 * 2相の基準機なので、B相を使っているかの問いは今までどおり出る（設計 2-5。カードの「B相を使わない」の行とつながる）。
 */
const WRPP_REWORK = ['WGP-FZ-14FC-1 × 2台', 'WGP-FZ-14FC-1 × 4台', 'WGP-FZ-14FK-1 × 2台', 'WGP-FZ-14FK-1 × 1台',
  'WGP-FZ-14FC-3 × 2台', 'WGP-FZ-14FC-3 × 4台'];
const wrppLower = wrpp.lowerCards.map((c) => `${c.model} ${c.qty}`);
check(`WRPP-A1NNR-M2 の③に「配線変更または台数増が必要」の段だけが出て、${WRPP_REWORK.length} 枚が「× 1台」「× 2台」「× 4台」を型式の横に出す`
  + `（現場への問いに B相の配線が出る。問い ${wrpp.questions.length} 件）`,
  wrpp.reached && JSON.stringify(wrpp.zoneTitles) === JSON.stringify(['配線変更または台数増が必要'])
  && JSON.stringify(wrppLower) === JSON.stringify(WRPP_REWORK)
  && wrpp.lowerCards.every((c) => c.zone === '配線変更または台数増が必要' && c.maker.includes('別メーカー'))
  && wrpp.count === `配線変更または台数増が必要 ${WRPP_REWORK.length}件`
  && wrpp.questions.some((q) => q.includes('B相の配線を使っているか')),
  `段: ${wrpp.zoneTitles.join(' / ') || '無い'} / カード: ${wrppLower.join(' | ') || '0枚'} / 件数: ${wrpp.count} / 問い: ${wrpp.questions.join(' / ') || '無い'}`);

/**
 * 6枚のやることの先頭は「構成」の行で、電源電圧より前に組み直しの行が並ぶ（17-5-1）。断定語も出さない（8-4）。
 * 中身の全行は `tools/test-insulation-classes.mjs` が見るので、ここは画面に出ていることだけを見る。
 */
const wrppTodoBad = wrpp.lowerCards.filter((c) => !/^(A相用に1台|1台を置き|相ごとに2台)/.test(c.todos[0] ?? '')
  || c.todos.findIndex((t) => t.startsWith('盤の電源電圧')) < 1
  || ['交換可', '互換品です', '使用可', '使用できません', '互換あり', '概ね互換'].some((w) => c.body.includes(w)));
check('WRPP-A1NNR-M2 の配線変更または台数増のカードは、やることの先頭が構成の行で、電源電圧より前に組み直しの行があり、断定語が出ない',
  wrpp.lowerCards.length === WRPP_REWORK.length && wrppTodoBad.length === 0,
  wrppTodoBad.map((c) => `${c.model} ${c.qty}: ${c.todos.slice(0, 3).join(' | ')}`).join(' // ') || `${wrpp.lowerCards.length} 枚`);

/**
 * **入力の相数が違う組は候補にしない（`insulation.mjs` の `phasesMatch`）。**
 *
 * 実データでは、この条件で落ちる組が無い。WRPP は入力信号で先に落ち、
 * 他の17件は相数がすべて1。画面を歩く形で「WRPP が MS3749 の③に出ない」を見ても、
 * 相数の条件を消したまま通ってしまう（CLAUDE.md が禁じる空振りの形）。
 *
 * そこで**判定そのものを仮想の組で見る**。`MS3749-A-D44/H` を複製して相数だけを2にした
 * レコードを検査の中だけで作り（`data/` には入れない。実在の根拠が無い）、
 * `src/categories/insulation.mjs` の `gate` に直接掛ける。`dist/index.html` はビルドで
 * 同じソースを連結したもので、アプリは `gate` を外から呼べる形で公開していないため、
 * ここだけは画面ではなくモジュールを読み込む（`tools/test-insulation-response.mjs` の
 * WGP-FV の仮想の組と同じ形）。
 *
 * 2つ目の検査は、同じ組の相数を揃えると互いの候補になることを示す。
 * これで1つ目が止めているのが相数の条件だけだと言える。
 *
 * 画面の側は、MS3749-A-D44/H の②に「入力の相数 1」が出ることを見る
 * （相数が②で読めないと、③で外れた理由が画面に無い）。
 */
const { loadDevices: loadIso, devicesOf: isoDevicesOf } = await import('../src/core/store.mjs');
const { getCategory: getIsoCategory } = await import('../src/core/registry.mjs');
const { checkRows } = await import('../src/core/tiers.mjs');
await import('../src/categories/insulation.mjs');
const { readFileSync: readIsoData } = await import('node:fs');
loadIso(JSON.parse(readIsoData(join(ROOT, 'data', 'insulation.json'), 'utf8')));
const isoCat = getIsoCategory('insulation');
const phaseBase = isoDevicesOf('insulation').find((d) => d.model === 'MS3749-A-D44/H');
const phaseVirtual = phaseBase && {
  ...phaseBase, id: 'VIRTUAL_MS3749_A_D44_H_2PH', model: 'MS3749-A-D44/H（仮想・2相）',
  specs: { ...phaseBase.specs, inputPhases: 2 },
};
check('入力の相数が違う組は互いの候補にならない（MS3749-A-D44/H の相数だけを2にした仮想の組で確認）',
  phaseBase?.specs.inputPhases === 1
  && !isoCat.gate(phaseVirtual, phaseBase) && !isoCat.gate(phaseBase, phaseVirtual),
  phaseBase ? `仮想→実 ${isoCat.gate(phaseVirtual, phaseBase)} / 実→仮想 ${isoCat.gate(phaseBase, phaseVirtual)}`
    : 'MS3749-A-D44/H が data に無い');
const phaseSame = phaseVirtual && { ...phaseVirtual, specs: { ...phaseVirtual.specs, inputPhases: 1 } };
check('同じ仮想の組の相数を揃えると互いの候補になる（上の検査が止めているのは相数の条件だけ）',
  !!phaseSame && isoCat.gate(phaseSame, phaseBase) && isoCat.gate(phaseBase, phaseSame));
check('MS3749-A-D44/H の②に入力の相数 1 が出る',
  isoD44.specOf('入力の相数（回路数）') === '1',
  `入力の相数: ${isoD44.specOf('入力の相数（回路数）') ?? '欄が無い'}`);

/**
 * **外形寸法（`dims`）を持たない型式の経路を、仮想のレコードで固定する。**
 *
 * PR #52 から、`dims` を持たない絶縁変換器は WRPP-A1NNR-M2 の1件だけで、②の断りの検査が
 * この経路の足場だった。WRPP が外形図で `dims` を持ったので、**実データでは対象が0件**になった。
 * 実データを歩く形のまま残すと、経路を壊しても何も落ちない（CLAUDE.md が禁じる空振り）。
 *
 * そこで相数の検査と同じく、`MS3749-A-D44/H` を複製して `dims` だけを外し
 * `evidence.dims` を `unverified` にしたレコードを**検査の中だけで**作り（`data/` には入れない）、
 * カテゴリの関数に直接掛ける。見るのは `dims` の不在を「同じ」にも「違う」にも倒さないこと:
 *
 * 1. 候補からは外さない（外形寸法は `gate` に入れていない）。両方向で見る
 * 2. 外形寸法のパネル（`dimsPanel`）を出さない。片側の寸法しか言えない枠になるため。両方向で見る
 * 3. 確認項目の「外形寸法」は「未登録・現物で確認」（`missing`）で、`whenMissing` の文を出す
 *
 * 4つ目は反対側。同じ仮想のレコードに**実在の別の寸法**（基準と寸法が違う最初の登録品のもの）を持たせると、
 * パネルが出て確認項目が「違う」になる。これで 2・3 を止めているのが `dims` の不在だけだと言える
 * （パネルや確認項目そのものを消す壊れ方では 4 が落ちる）。
 *
 * ②で外形図の代わりに断りを出す経路（`src/core/app.mjs`）はカテゴリに依らない共通の分岐で、
 * 末尾の「寸法未確認なら外形図を描かず理由を明示する」（接触器 S-T35）が画面で見ている。
 */
const noDimsBase = isoDevicesOf('insulation').find((d) => d.model === 'MS3749-A-D44/H');
const noDimsVirtual = noDimsBase && (() => {
  const v = {
    ...noDimsBase, id: 'VIRTUAL_MS3749_A_D44_H_NODIMS', model: 'MS3749-A-D44/H（仮想・寸法なし）',
    evidence: { ...noDimsBase.evidence, dims: { state: 'unverified' } },
  };
  delete v.dims;
  return v;
})();
const dimsPanelTitles = (m, c) => isoCat.detailPanels(m, c).map((p) => p.title);
const dimsRowOf = (m, c) => checkRows(isoCat, m, c).find((r) => r.key === 'dims') ?? null;
check('外形寸法を持たない型式も、他の条件が同じなら互いの候補になる（仮想のレコードで確認。寸法は gate に入れていない）',
  !!noDimsBase?.dims && !('dims' in noDimsVirtual)
  && isoCat.gate(noDimsVirtual, noDimsBase) && isoCat.gate(noDimsBase, noDimsVirtual),
  noDimsBase ? `仮想→実 ${isoCat.gate(noDimsVirtual, noDimsBase)} / 実→仮想 ${isoCat.gate(noDimsBase, noDimsVirtual)}`
    : 'MS3749-A-D44/H が data に無い');
check('片方が外形寸法を持たない組には、外形寸法のパネルを出さない（両方向）',
  !!noDimsVirtual
  && !dimsPanelTitles(noDimsBase, noDimsVirtual).includes('外形寸法')
  && !dimsPanelTitles(noDimsVirtual, noDimsBase).includes('外形寸法'),
  noDimsVirtual ? `実→仮想: ${dimsPanelTitles(noDimsBase, noDimsVirtual).join(' / ') || 'パネル無し'}`
    + ` / 仮想→実: ${dimsPanelTitles(noDimsVirtual, noDimsBase).join(' / ') || 'パネル無し'}` : '仮想のレコードを作れない');
const noDimsRow = noDimsVirtual && dimsRowOf(noDimsBase, noDimsVirtual);
check('片方が外形寸法を持たない組の確認項目「外形寸法」は「未登録・現物で確認」で、現物での確認を促す',
  noDimsRow?.state === 'missing' && noDimsRow.cand === '―'
  && noDimsRow.note === '外形寸法が登録されていません。取付スペースと端子配列を現物で確認してください。',
  noDimsRow ? `${noDimsRow.state} / 基準 ${noDimsRow.base} / 候補 ${noDimsRow.cand} / ${noDimsRow.note}` : '確認項目が無い');
// 特定の型式に寄せない。その型式の寸法が直されたときに、この反対側の検査まで巻き込まないため
const otherDimsSrc = noDimsBase && isoDevicesOf('insulation')
  .find((d) => d.dims && !(d.dims.w === noDimsBase.dims.w && d.dims.h === noDimsBase.dims.h && d.dims.d === noDimsBase.dims.d));
const otherDims = noDimsVirtual && otherDimsSrc && { ...noDimsVirtual, dims: { ...otherDimsSrc.dims } };
const otherRow = otherDims && dimsRowOf(noDimsBase, otherDims);
check('同じ仮想のレコードに別の寸法を持たせると、外形寸法のパネルが出て確認項目が「違う」になる（上の2つを止めているのは寸法の不在だけ）',
  !!otherDims && dimsPanelTitles(noDimsBase, otherDims).includes('外形寸法') && otherRow?.state === 'differs',
  otherDims ? `パネル: ${dimsPanelTitles(noDimsBase, otherDims).join(' / ') || '無し'} / 確認項目: ${otherRow?.state ?? '無い'}`
    : '基準と寸法が違う登録品が無い');

/* ---- 絶縁変換器: エムジー RPPD（入力2回路・出力2点） ---- */

/**
 * RPPD の5件は予備品リストに実在する型式だけを登録した（設計 13章）。画面の側で固定するのは次の6つ。
 *
 * - 予備品リストの表記 `RPPD-JJ1NN1NK`（⑧の前のハイフンが無い）で検索して、`RPPD-JJ1NN1N-K` の②に着くこと（D44）。
 *   ハイフンの位置だけの違いは `normExact` が吸収する仕様なので、英数字が変わったとき（例：-R で登録）に落ちる
 * - ②に入力の相数 2・出力の論理 非反転が出て、第1出力が仕様書の表記「12V 電圧パルス」（空白あり）で出ること（D32）。
 *   仕様欄から読む（`#app` 全体だと `srcNote` の語で通る）
 * - ②の note が、入力1→第1出力・入力2→第2出力、論理の対応が未確認、出力の間の絶縁の記載が無い、の3点を言うこと
 * - 5件とも全段0件で0件パネルが出て、現場への問いに B相の配線が出ること（13-8 の見込み）。
 *   候補が出るように `gate` や分類表が変わったら、ここで気づく
 * - `dims` を持たないので、②に外形図が描かれず断りが出ること（D41）。図を確かめて `dims` を足すときは、
 *   この検査を寸法の検査に置き換える（WRPP の PR #64 と同じ）。
 *   ②の外形図は `evidence.dims` が `verified` のときだけ描かれる（`src/core/app.mjs`）ので、`dims` を推定のまま
 *   （`estimated` で）足しても②は変わらない。それでも推定の寸法は③の並び順と寸法の差の表示に使われるので、
 *   画面だけでなくデータの側でも、5件が `dims` をキーごと持たず `evidence.dims` が `unverified` であることを見る
 */
const rppdModels = isoDevicesOf('insulation').filter((d) => d.series === 'RPPD').map((d) => d.model);

await gotoCategory('insulation');
await search('RPPD-JJ1NN1NK');
const rppdListBig = await page.waitForSelector('.model.big', { timeout: 3000 })
  .then(async () => (await page.textContent('.model.big')).trim(), () => null);
check('予備品リストの表記「RPPD-JJ1NN1NK」で検索すると RPPD-JJ1NN1N-K の②に直行する',
  rppdListBig === 'RPPD-JJ1NN1N-K', `着いた画面: ${rppdListBig ?? '②に着かない'}`);

const rppdDD4 = await insulationResult('RPPD-DD4NN1N-R');
check('RPPD-DD4NN1N-R の②に入力の相数 2・出力の論理 非反転が出て、第1出力が仕様書の表記「12V 電圧パルス」で出る',
  rppdDD4.reached && rppdDD4.specOf('入力の相数（回路数）') === '2' && rppdDD4.specOf('出力の論理') === '非反転'
  && rppdDD4.specOf('第1出力') === '12V 電圧パルス',
  `入力の相数: ${rppdDD4.specOf('入力の相数（回路数）') ?? '欄が無い'} / 出力の論理: ${rppdDD4.specOf('出力の論理') ?? '欄が無い'}`
  + ` / 第1出力: ${rppdDD4.specOf('第1出力') ?? '欄が無い'}`);
check('RPPD-DD4NN1N-R の②の note が、入力1→第1出力・入力2→第2出力であること、論理の対応が未確認であること、出力の間の絶縁の記載が無いことを言う',
  rppdDD4.deviceNote.includes('入力1を第1出力、入力2を第2出力に出す')
  && rppdDD4.deviceNote.includes('入力の ON/OFF と出力の H/L の対応は、資料の図を未確認')
  && rppdDD4.deviceNote.includes('第1出力と第2出力の間に絶縁の記載が無い'),
  `取得: "${rppdDD4.deviceNote}"`);

const rppdScreens = [];
for (const model of rppdModels) rppdScreens.push({ model, r: model === 'RPPD-DD4NN1N-R' ? rppdDD4 : await insulationResult(model) });
const rppdQCounts = [...new Set(rppdScreens.map(({ r }) => r.questions.length))];
const rppdBad = rppdScreens.filter(({ r }) => !(r.reached && r.cards.length === 0 && r.lowerCards.length === 0 && r.zoneTitles.length === 0
  && r.note.includes('互換品候補は見つかりませんでした') && r.questions.some((q) => q.includes('B相の配線を使っているか'))));
check(`RPPD の${rppdModels.length}件は全段0件で0件パネルが出て、現場への問いに B相の配線が出る（問い ${rppdQCounts.join('・')} 件）`,
  rppdModels.length > 0 && rppdBad.length === 0,
  rppdBad.map(({ model, r }) => `${model}: 到達 ${r.reached} / 上 ${r.cards.length} / 下 ${r.lowerCards.length}`
    + ` / 0件パネル ${r.note ? 'あり' : '無い'} / 問い ${r.questions.join('・') || '無い'}`).join(' | ') || 'RPPD が data に無い');

const rppdNN = rppdScreens.find(({ model }) => model === 'RPPD-JJ1NN1N-K')?.r;
const rppdWithDims = isoDevicesOf('insulation').filter((d) => d.series === 'RPPD' && ('dims' in d || d.evidence?.dims?.state !== 'unverified'));
check(`RPPD の${rppdModels.length}件は dims をキーごと持たず（evidence.dims は unverified）、RPPD-JJ1NN1N-K の②で外形図が描かれず、「外形寸法は未確認のため図を表示しません」が出る`,
  rppdModels.length > 0 && rppdWithDims.length === 0
  && !!rppdNN?.reached && !rppdNN.flow.includes('外形図') && rppdNN.flow.includes('外形図なしの断り')
  && rppdNN.spec.includes('外形寸法は未確認のため図を表示しません'),
  `dims を持つか unverified でない: ${rppdWithDims.map((d) => d.model).join(' / ') || '0件'}`
  + ` / ${rppdNN ? `②の並び: ${rppdNN.flow.join(' → ') || '取得できない'}` : 'RPPD-JJ1NN1N-K が data に無い'}`);

/* ---- 絶縁変換器: エムジー M2VS（直流入力変換器。アナログ側の別メーカー） ---- */

/**
 * M2VS の6件は予備品リストに実在する型式だけを登録した（設計 14章）。画面の側で固定するのは次の7つ（14-9 の検査10〜13・15・16）。
 *
 * - 予備品リストの表記 `M2VS-5A-R/N/Q /C03`（／Q と ／C03 の間に空白）で検索して、`M2VS-5A-R/N/Q/C03` の②に着くこと（D48）。
 *   空白の有無だけの違いは `normExact` が吸収する仕様なので、英数字が変わったときに落ちる
 * - 5A の②の応答時間が「500ms以下」で「約」が付かないこと（D51）。印（`responseBound`）を落とすと「約500ms」に戻る
 * - 6件が `dims` をキーごと持たず `evidence.dims` が `unverified` で、②に外形図が描かれず断りが出ること（D59）。
 *   RPPD と同じく、推定の寸法を `estimated` で足しても②は変わらないので、データの側でも見る。
 *   M2VS の型式が予備品リストの6件と同じであること（型式コード表から組み立てた型式を足していない・どれも落ちていない）もここで見る（D47）
 * - WVP-DS-36P-1 の③に「分類が一致・違いあり」の見出しが出て、M2VS-A4-R/K/N と M2VS-A4-M/K/N が別メーカーのカードで並び、
 *   判定一致の5件は M2VS を足す前と同じ並びのまま（14-9）。綴りを渡辺電機工業に寄せると M2VS が判定一致に入って落ちる
 * - 入力 A の2件の②の note が、電流入力に抵抗器（0.5W）が付属することと、旧品の抵抗器の扱いを確認することを言い、
 *   ほかの4件は note を持たないこと（D56）。note は②の欄から読む（`#app` 全体だと `srcNote` の語で通る）
 * - 5A の②のオプションが「/C03 ラバーコーティング」だけで、／N・／K が出ないこと（D58）
 */
const M2VS_MODELS = ['M2VS-4A-R/K/N', 'M2VS-A4-R/K/N', 'M2VS-4A-M/K/N', 'M2VS-A4-M/K/N', 'M2VS-24-M/K/N', 'M2VS-5A-R/N/Q/C03'];
const m2vsRecords = isoDevicesOf('insulation').filter((d) => d.series === 'M2VS');

await gotoCategory('insulation');
await search('M2VS-5A-R/N/Q /C03');
const m2vsListBig = await page.waitForSelector('.model.big', { timeout: 3000 })
  .then(async () => (await page.textContent('.model.big')).trim(), () => null);
check('予備品リストの表記「M2VS-5A-R/N/Q /C03」で検索すると M2VS-5A-R/N/Q/C03 の②に直行する',
  m2vsListBig === 'M2VS-5A-R/N/Q/C03', `着いた画面: ${m2vsListBig ?? '②に着かない'}`);

const m2vs5A = await insulationResult('M2VS-5A-R/N/Q/C03');
check('M2VS-5A-R/N/Q/C03 の②の応答時間が「500ms以下」で、「約」が付かない',
  m2vs5A.reached && m2vs5A.specOf('応答時間') === '500ms以下',
  `応答時間: ${m2vs5A.specOf('応答時間') ?? '欄が無い'}`);
check('M2VS-5A-R/N/Q/C03 の②のオプションが「/C03 ラバーコーティング」で出て、／N・／K は出ない',
  m2vs5A.reached && m2vs5A.specOf('オプション') === '/C03 ラバーコーティング',
  `オプション: ${m2vs5A.specOf('オプション') ?? '欄が無い'}`);

const m2vs4AR = await insulationResult('M2VS-4A-R/K/N');
const m2vsModelsGot = m2vsRecords.map((d) => d.model).sort();
const m2vsWithDims = m2vsRecords.filter((d) => 'dims' in d || d.evidence?.dims?.state !== 'unverified');
check(`M2VS の${m2vsRecords.length}件は dims をキーごと持たず（evidence.dims は unverified）、M2VS-4A-R/K/N の②で外形図が描かれず、「外形寸法は未確認のため図を表示しません」が出る`,
  JSON.stringify(m2vsModelsGot) === JSON.stringify([...M2VS_MODELS].sort()) && m2vsWithDims.length === 0
  && m2vs4AR.reached && !m2vs4AR.flow.includes('外形図') && m2vs4AR.flow.includes('外形図なしの断り')
  && m2vs4AR.spec.includes('外形寸法は未確認のため図を表示しません'),
  `M2VS の型式: ${m2vsModelsGot.join(' / ') || '0件'} / dims を持つか unverified でない: ${m2vsWithDims.map((d) => d.model).join(' / ') || '0件'}`
  + ` / ②の並び: ${m2vs4AR.flow.join(' → ') || '取得できない'}`);

const ds36 = await insulationResult('WVP-DS-36P-1');
const ds36Lower = ds36.lowerCards.filter((c) => c.zone === '分類が一致・違いあり');
check('WVP-DS-36P-1 の③に「分類が一致・違いあり」の見出しが出て、M2VS-A4-R/K/N と M2VS-A4-M/K/N が別メーカーのカードで並び、判定一致の5件は変わらない',
  ds36.reached && ds36.zoneTitles.includes('分類が一致・違いあり')
  && JSON.stringify(ds36Lower.map((c) => c.model).sort()) === JSON.stringify(['M2VS-A4-M/K/N', 'M2VS-A4-R/K/N'])
  && ds36Lower.every((c) => c.maker.includes('エムジー') && c.todos.includes('別メーカーのため、端子の並びを確認して配線する'))
  && JSON.stringify(ds36.cards) === JSON.stringify(['WVP-DS-36P-3', 'WVP-DS-36P-4', 'WVP-DS-36P-5', 'WVP-DE-36P-1', 'WGP-DS-36P-1']),
  `見出し: ${ds36.zoneTitles.join(' / ') || '無い'} / 下の段: ${ds36Lower.map((c) => `${c.model}（${c.maker}）`).join(' / ') || '0件'}`
  + ` / 判定一致: ${ds36.cards.join(' / ') || '0件'}`);

/*
 * ③の下の段の応答時間も②と同じく「500ms以下」と出す（D51）。③の表とやることの文は `checkDefs` の `format` を通るので、
 * ②の `detailPanels` だけ印を渡していると③で「約500ms」に戻る（PR-B2 の途中まで、この形で食い違っていた）。
 * 表の行とやることの両方を見るのは、やることの文が表の値（`r.base`）をそのまま埋め込むため、片方だけ見ると
 * 文の側で値を組み立て直したときの食い違いを見逃すから。カードが0枚でも通らないよう、2枚が揃うことも見る
 */
const m2vs5ALowerModels = ['WVP-DE-13A-1', 'WVP-DS-13A-1'];
const m2vs5ALower = await insulationResult('M2VS-5A-R/N/Q/C03');
const m2vs5ABad = m2vs5ALowerModels.map((model) => {
  const card = lowerOf(m2vs5ALower, model);
  const row = card ? checkOf(card, '応答時間') : null;
  const todo = card?.todos.find((t) => t.startsWith('応答が速くなる')) ?? null;
  const ok = !!row && row.text.includes('500ms以下') && !row.text.includes('約500ms')
    && !!todo && todo.includes('（500ms以下 → ') && !todo.includes('約500ms');
  return ok ? null : `${model}: ${card ? `表 ${row?.text ?? '行が無い'} / やること ${todo ?? '文が無い'}` : 'カードが無い'}`;
}).filter(Boolean);
check('M2VS-5A-R/N/Q/C03 の③の下の段のカードで、応答時間が「500ms以下」と出て「約500ms」と出ない（表・やることの両方）',
  m2vs5ALower.reached && JSON.stringify(m2vs5ALower.lowerCards.map((c) => c.model).sort()) === JSON.stringify(m2vs5ALowerModels)
  && m2vs5ABad.length === 0,
  `下の段: ${m2vs5ALower.lowerCards.map((c) => c.model).join(' / ') || '0件'} / ${m2vs5ABad.join(' | ')}`);

const m2vsNotes = [];
for (const model of M2VS_MODELS) {
  const r = model === 'M2VS-5A-R/N/Q/C03' ? m2vs5A : model === 'M2VS-4A-R/K/N' ? m2vs4AR : await insulationResult(model);
  m2vsNotes.push({ model, reached: r.reached, note: r.deviceNote });
}
const m2vsInputA = ['M2VS-A4-R/K/N', 'M2VS-A4-M/K/N'];
const m2vsNoteBad = m2vsNotes.filter(({ model, reached, note }) => !reached || (m2vsInputA.includes(model)
  ? !(note.includes('電流入力には、入力端子に取り付ける抵抗器（0.5W）が付属する') && note.includes('旧品の入力端子に付いている抵抗器の扱いを確認すること'))
  : note !== ''));
check('M2VS-A4-R/K/N と M2VS-A4-M/K/N の②の note が、電流入力に抵抗器（0.5W）が付属することと、交換時に旧品の抵抗器の扱いを確認することを言い、ほかの M2VS 4件は note を持たない',
  m2vsNotes.length === M2VS_MODELS.length && m2vsNoteBad.length === 0,
  m2vsNoteBad.map(({ model, reached, note }) => `${model}: ${reached ? `"${note}"` : '②に着かない'}`).join(' | '));

/* ---- 出典バッジがページを横に伸ばさない（`.evidence .badge` の折り返し） ---- */

/**
 * 出典（`srcNote`）を出す evidence バッジは、長いものが1つで 3273px になる。
 * `.badge` の `white-space:nowrap` のままだと②のページ全体が横スクロールになり、
 * 390px 幅の実測で 530件中72件（srcNote を持つ追加レコード全件）がそうなっていた。
 * `src/index.html` の `.evidence .badge{white-space:normal}` がこれを折り返す。
 *
 * **測るのは 390px 幅**（iPhone 標準幅。このアプリの主対象）。既定の 1280px でも
 * 最大級の2件は超えるが、はみ出しは画面が狭いほど効くので、狭い側で固定する。
 * 対象の2件は実測ではみ出しが最大だったレコード
 * （絶縁 MS3749-A-O25 3298px / インバータ FR-E720-3.7K 2241px）。
 * ③も見るのは、候補カードが1件ごとに evidence 行を持つため。
 */
const baseViewport = page.viewportSize();
await page.setViewportSize({ width: 390, height: 844 });

async function pageWidth(cat, model, step3) {
  await gotoCategory(cat);
  await search(model);
  await page.waitForSelector('.model.big');
  if (step3) {
    await page.click('[data-act="step"][data-v="3"]');
    await page.waitForTimeout(200);
  }
  return page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    widest: (() => {
      const cw = document.documentElement.clientWidth;
      let w = null;
      for (const e of document.querySelectorAll('#app *')) {
        const r = e.getBoundingClientRect();
        if (r.right > cw + 1 && (!w || r.right > w.right)) {
          w = { right: Math.round(r.right), cls: e.className, text: (e.textContent || '').replace(/\s+/g, ' ').slice(0, 40) };
        }
      }
      return w;
    })(),
  }));
}

for (const [cat, model] of [['insulation', 'MS3749-A-O25'], ['inverter', 'FR-E720-3.7K']]) {
  const p2 = await pageWidth(cat, model, false);
  check(`${model} の②が横にはみ出さない（画面幅 390px）`,
    p2.scrollW <= p2.clientW + 1,
    `scrollWidth ${p2.scrollW} / clientWidth ${p2.clientW}${p2.widest ? ` ← ${p2.widest.cls} "${p2.widest.text}"` : ''}`);
}

const p3 = await pageWidth('inverter', 'FR-E720-3.7K', true);
check('FR-E720-3.7K の③（候補カードの出典行）も横にはみ出さない',
  p3.scrollW <= p3.clientW + 1,
  `scrollWidth ${p3.scrollW} / clientWidth ${p3.clientW}${p3.widest ? ` ← ${p3.widest.cls} "${p3.widest.text}"` : ''}`);

/* ---- ③の候補カード: 銘板表記にすると型式名が折り返さない ---- */

/**
 * カード右上（`.card-right`）は主スペックの幅で決まり、`flex-shrink:0` なので縮まない。
 * 左列（型式名）だけが削られるため、**右上が長いほど型式名が折り返す**。
 *
 * 390px 幅の実測で、主スペックが「無電圧接点・オープンコレクタ」（全角14字）の
 * ときは `.card-right` が 212.5px、`.model` が 117.5×51.2px（行高 25.6px）で
 * 2行に割れていた。銘板の印字「OPN.C.」にすると 54px / 137.7×25.6px の1行になる。
 * 折り返しの境目は全角13字と14字のあいだにあり、差は約2文字分しかない。
 * この検査が無いと、変換表から O25 の値を外しても全検査が通ってしまう。
 *
 * 行数は「一覧の行内バッジが1行のまま」と同じく、実高さ ÷ 行高で数える。
 * 行高が数値で取れないときは `lines` を null にして**落とす**。
 * 割り算できないことを「1行だった」に倒さない。
 *
 * 対象は MS3749-A-O25 の③に出る候補カード全件。名指しの MS3749-A-O25/H は
 * その中で型式名が最も長い（`/H` 付き）行で、実測で2行に割れていた当人。
 * 候補が0件になったら（判定が壊れたら）落ちるように、件数と名指しの1件も見る。
 */
await gotoCategory('insulation');
await search('MS3749-A-O25');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForSelector('.card .model');
const isoCards = await page.$$eval('.card', (els) => els.map((e) => {
  const m = e.querySelector('.model');
  const lh = parseFloat(getComputedStyle(m).lineHeight);
  const r = m.getBoundingClientRect();
  return {
    model: m.textContent.trim(),
    primary: e.querySelector('.card-right .primary-spec').textContent.trim(),
    rightW: Math.round(e.querySelector('.card-right').getBoundingClientRect().width * 10) / 10,
    modelW: Math.round(r.width * 10) / 10,
    modelH: Math.round(r.height * 10) / 10,
    lh: lh > 0 ? lh : null,
    lines: lh > 0 ? Math.max(1, Math.round(r.height / lh)) : null,
  };
}));
const ISO_ANCHOR = 'MS3749-A-O25/H';
const isoAnchor = isoCards.find((c) => c.model === ISO_ANCHOR);
const isoCardDetail = isoCards
  .map((c) => `${c.model}: 右上 "${c.primary}" ${c.rightW}px / .model ${c.modelW}×${c.modelH}px 行高${c.lh ?? '不明'} ${c.lines ?? '?'}行`)
  .join(' ／ ') || '候補0件';

check(`MS3749-A-O25 の③のカード右上が OPN.C. になる（${ISO_ANCHOR} を含む）`,
  isoCards.length > 0 && !!isoAnchor && isoCards.every((c) => c.primary === 'OPN.C.'),
  isoCardDetail);
check(`MS3749-A-O25 の③で型式名が1行に収まる（画面幅 390px・${ISO_ANCHOR} を含む）`,
  isoCards.length > 0 && !!isoAnchor && isoCards.every((c) => c.lines === 1),
  isoCardDetail);

/**
 * 一覧の行内バッジは1行のまま。
 *
 * 折り返しを `.badge` 全体へ広げると、一覧の行（`.row-main`）はフレックスではなく
 * インラインの文字列なので、バッジが行末にかかると**枠線ごと2行に割れる**。
 * 390px 幅の実測で、サーボの一覧27行のうち11行がそうなった。
 * この検査が無いと、その変更を入れても全検査が通ってしまう。
 *
 * 名指しの `SGDM / SGDH / SGDP / SGDJ / SGDD`（`data/servo.json` の SVD_SGDM_2015）は、
 * その11行のうちの1つ——「シリーズ単位」バッジが 321x34px の2行に割れた行——を
 * 実測から選んだもの。行が消えたら検査は落ちる（対象0件で PASS しないため）。
 */
await gotoCategory('servo');
await page.click('[data-act="browse"]');
await page.waitForSelector('.rows [data-act="pick"]');
const servoRows = await page.$$eval('.rows [data-act="pick"]', (els) => els.map((e) => ({
  model: e.querySelector('.mono').textContent.trim(),
  badges: [...e.querySelectorAll('.badge')].map((b) => {
    const cs = getComputedStyle(b);
    const lh = parseFloat(cs.lineHeight) || 12;
    const r = b.getBoundingClientRect();
    const inner = r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth);
    return { text: b.textContent.trim(), w: Math.round(r.width), lines: Math.max(1, Math.round(inner / lh)) };
  }),
})));
const ANCHOR = 'SGDM / SGDH / SGDP / SGDJ / SGDD';
const anchorRow = servoRows.find((r) => r.model === ANCHOR);
check(`一覧の行内バッジが1行のまま（案Aで割れた ${ANCHOR} を含む）`,
  !!anchorRow && anchorRow.badges.length > 0
  && servoRows.every((r) => r.badges.every((b) => b.lines === 1)),
  !anchorRow
    ? `基準にした行 "${ANCHOR}" が一覧に無い（data/servo.json を確認）`
    : servoRows.flatMap((r) => r.badges.filter((b) => b.lines > 1)
        .map((b) => `${r.model}: [${b.text}] ${b.w}px ${b.lines}行`)).join(' / '));

await page.setViewportSize(baseViewport);

/* ---- ②の出典行は操作ボタンより後ろに置く ---- */

/**
 * 出典行（`.evidence`）が「この仕様で互換品を表示」「型式を選び直す」の両方より
 * 後ろにあることを DOM 出現順で固定する。
 *
 * 出典は表示された仕様を疑ったときに読むもので、交換作業中の動線には要らない。
 * 仕様欄と外形図の間にあったときは、`srcNote` を持つレコードでこの1行が画面1枚分を
 * 占め、操作ボタンへ到達するまでにその本文をスクロールで越える必要があった。
 *
 * 対象は2件で、本文の有無で位置が変わらないことを見る。
 *   MS3749-A-O25（絶縁変換器）… `evidence` の3側面すべてに `srcNote` と `checkedAt` が
 *     あり、出典行は813字。うち状態表示は18字。この画面が今回の動機そのもの。
 *   S-T10（電磁接触器）… `data/contactor.json` の MIT-ST10 は `evidence` が
 *     3側面とも `state` だけで、`srcNote` も `srcUrl` も `checkedAt` も持たない。
 *     出典行は状態表示の18字だけになる。
 *
 * 本文の有無そのものも下で検査する。データが変わって両方とも本文ありに（あるいは
 * 両方とも本文なしに）なると、この2件は「本文の有無に依らない」ことを示さなくなるが、
 * 位置だけを見る検査はその状態でも黙って通ってしまうため。落ちたときは条件を緩めず、
 * `data/**` を読んで該当する側のレコードを選び直す。
 */
const CONFIRM_FLOW_TARGETS = [
  ['insulation', 'MS3749-A-O25', '出典の本文あり'],
  ['contactor', 'S-T10', '出典の本文なし'],
];
const confirmFlows = [];
for (const [cat, model, why] of CONFIRM_FLOW_TARGETS) {
  await gotoCategory(cat);
  await search(model);
  await page.waitForSelector('.model.big');
  const flow = await confirmFlow();
  confirmFlows.push({ model, why, flow, body: await confirmEvidenceBody() });
  const evAt = flow.indexOf('出典行');
  const goAt = flow.indexOf('互換品を表示ボタン');
  const backAt = flow.indexOf('型式を選び直すボタン');
  check(`②で出典行が操作ボタンより後ろに出る（DOM順・${model}／${why}）`,
    evAt >= 0 && goAt >= 0 && backAt >= 0 && evAt > goAt && evAt > backAt,
    `並び: ${flow.join(' → ')}`);
}

const withBody = confirmFlows.find((x) => x.model === 'MS3749-A-O25');
const withoutBody = confirmFlows.find((x) => x.model === 'S-T10');
check('②の出典行の検査が、本文を持つレコードと持たないレコードの両方を通っている',
  withBody?.body.notes > 0 && withBody?.body.links > 0 && withBody?.body.len > 100
  && withoutBody?.body.notes === 0 && withoutBody?.body.links === 0,
  `${withBody?.model}: 本文${withBody?.body.notes}件・リンク${withBody?.body.links}件・${withBody?.body.len}字`
  + ` / ${withoutBody?.model}: 本文${withoutBody?.body.notes}件・リンク${withoutBody?.body.links}件・${withoutBody?.body.len}字`);

/* ---- サーボ: 安川の生産中止シリーズ27件と、型式ごとのレコード225件（D117・D120 順番表4 と MR-J2S・MR-J2、MR-J4 の生産終了品と MR-J5、MR-JN の生産中止品） ---- */
await gotoCategory('servo');
const servoCount = await page.$eval('[data-act="cat"][data-v="servo"] .cnt', (e) => Number(e.textContent));
// 生産中止一覧のシリーズの行27件と、銘板の値で登録した SGDB-10ADG・CACR-HR20BB の2件（D117）と、
// 三菱電機の生産終了品（代替機種）の表による MR-J3-□A 13件・代替の MR-J4-□A 13件、
// MR-J3-□A4 9件・代替の MR-J4-□A4 9件、MR-J3-□A-LR・□A4-LR 4件（代替は登録済みの MR-J4。D120 順番表4）、
// 置換え資料の表による MR-J2S-□A 13件・□A4 9件・MR-J2-□A 8件（代替は登録済みの MR-J4）、
// MR-J4 の生産終了品（-RJ010・-GF・100V 級）84件と代替の MR-J5 56件、
// セールスとサービス No.26-06 付1 の MR-JN 5件（代替は登録済みの MR-J5-□A）
check('サーボが252件（生産中止シリーズ27件＋型式ごとの225件）で表示される', servoCount === 252, `実際 ${servoCount}件`);
check('サーボで「データが未登録」と出ない', !(await page.textContent('#app')).includes('実在確認済みのデータが未登録'));

// 「SGDM」はシリーズ単位のレコード「SGDM / SGDH / SGDP / SGDJ / SGDD」への一部一致の1件なので、一覧から選ぶ（D120 追記34）
await search('SGDM');
await pickRow('SGDM / SGDH / SGDP / SGDJ / SGDD');
await page.waitForSelector('.model.big');
const servoText = await page.textContent('#app');
check('SGDM から生産中止シリーズに到達できる', (await page.textContent('.model.big')).includes('SGDM'));
check('シリーズ単位であることを明示する', servoText.includes('シリーズ単位'));
check('生産中止日と修理対応期限が出る', servoText.includes('2015.3.20') && servoText.includes('2025.3.20'), servoText.includes('2025.3.20') ? '' : '修理期限が無い');

/**
 * ②の枠の並び順（scopeNote が discontinuedNote より先）を DOM順で固定する。
 *
 * SGDM は `modelScope:"series"` と `discontinued` の両方が立つレコードで、
 * 2つの全幅警告が同じ画面に並ぶ数少ない例。順序が入れ替わると、読み手は先に
 * 「この型式は生産終了です。新規発注はできません」を読む。しかしこの行はそもそも
 * 個別の発注可能型式ではない（`SGDM / SGDH / SGDP …` というシリーズ単位のマスク）ので、
 * 発注番号として実在する型式が終息した、と読み替えられてしまう。
 * 「これは型式ではない」を先に言い切る scopeNote が先。
 */
const servoBoxes = await confirmBoxOrder();
const scopeAt = servoBoxes.indexOf('scopeNote');
const servoDiscAt = servoBoxes.indexOf('discontinuedNote');
check('②でシリーズ単位の注意が生産終了の警告より先に出る（DOM順）',
  scopeAt >= 0 && servoDiscAt >= 0 && scopeAt < servoDiscAt,
  `枠の並び: ${servoBoxes.join(' → ')}`);

await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(150);
const servoResult = await page.textContent('#app');
check('シリーズ単位の行では互換判定をせず理由を説明する',
  (await page.$$('.card')).length === 0 && servoResult.includes('型式ごとの互換判定は行いません'));
check('代替シリーズをメーカー案内として出す', servoResult.includes('Σ-Xシリーズ'));

/* ---- 絶縁変換器: 機種の記号だけの生産終了の行（D120 追記13） ---- */

/**
 * 代替を1つ持つ行・複数持つ行・持たない行を1件ずつ、検索 → ② → ③ と画面で歩く。全件の中身は
 * `tools/test-insulation-classes.mjs` が見るので、ここは利用者が記号を打って代替の案内に着けることを見る。
 * 別のカテゴリを選んだまま検索するのは、銘板の記号だけを見た人はカテゴリを選んでいないため。
 * エムティティの「M4701 B」は案内の綴りに空白があり、製品ページは「M4701B」なので、詰めて打っても着けることを見る。
 * 「MS2311」と「MS2311A」は末尾の1字だけ違い、代替があるのは MS2311 だけなので、打ったとおりの側に着くことを見る。
 * 横河の「MS2」は、エムティティの MS2301 などの頭と重なる短い記号なので、完全一致が先に選ばれることを見る。
 * 「JA11」は JA11-14-1AA などの形名の行の頭と重なるので、記号の行に着くことを見る（形名の側は下で見る）。
 */
for (const [model, alt, label = model] of [['CV1', 'WS6V1'], ['LDC', 'WS2DC / WF1DC（補助電源DC24V用） / WF2DC（補助電源AC100～240V用）'], ['PTD', 'なし'], ['JPAD', 'JPA2'],
  ['MS3301', 'MS3701 / MS3701F / MS5301'], ['M4701B', 'なし', 'M4701 B'], ['MS2311', 'MS3711'], ['MS2311A', 'なし'], ['MS3817', 'MS3717'], ['WB1V', 'JUXTA VJシリーズ：VJB1、JUXTA Mシリーズ：MB1, MCT7'], ['MS2', 'JUXTA Mシリーズ：MS5'],
  ['JA11', 'JUXTA Mシリーズ：MA5'], ['FA1A', 'VJA1、MA1、MA7、MA7D'], ['WB2V', 'JUXTA VJシリーズ：VJB1、JUXTA Mシリーズ：MB1, MCT7']]) {
  await gotoCategory('contactor');
  await search(model);
  await page.waitForSelector('.model.big');
  const shown = (await page.textContent('.model.big')).trim();
  const body = await page.textContent('#app');
  const altRow = (await confirmSpecRows()).find(([l]) => l === 'メーカー案内の代替')?.[1];
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(150);
  const result = (await page.textContent('#app')).replace(/\s+/g, ' ');
  check(`絶縁変換器の生産終了の記号「${model}」を検索すると、②にシリーズ単位・生産終了と代替「${alt}」が出て、③は候補0件で同じ案内が出る`,
    shown === label && body.includes('シリーズ単位') && body.includes('生産終了') && altRow === alt
    && (await page.$$('.card')).length === 0 && result.includes('型式ごとの互換判定は行いません')
    && (alt === 'なし' ? result.includes('代替の機種の案内がありません') : result.includes(`代替は ${alt} です`)),
    `②=${shown} / 代替=${altRow} / ③=${result.slice(0, 200)}`);
}

/**
 * 横河の形名まで決まった行（D120 追記32）。記号の行（JA11）と同じ頭を持つので、形名を打てば形名の行に1件で着き、
 * ②に推奨代替の形名が出て、③は候補0件であること。ハイフンを省いた入力でも同じ行に着く。
 * 「JA11-14」のような途中までの入力は、4件の一覧から選ばせる（どれかに決めない）。
 */
for (const [q, model, alt] of [['JA11-14-1AA', 'JA11-14-1AA', 'MA5-016-AA00'], ['JH11141AA', 'JH11-14-1AA', 'MH5-016-AA00'], ['JH12-14-1AA6', 'JH12-14-1AA6', 'MH5D-026-AA60']]) {
  await gotoCategory('contactor');
  await search(q);
  await page.waitForSelector('.model.big');
  const shown = (await page.textContent('.model.big')).trim();
  const body = await page.textContent('#app');
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(150);
  const cards = (await page.$$('.card')).length;
  check(`横河の形名「${q}」を検索すると ${model} の②に生産終了と推奨代替 ${alt} が出て、シリーズ単位とは出ず、③は候補0件`,
    shown === model && body.includes('生産終了') && body.includes(`推奨代替は ${alt}`) && !body.includes('シリーズ単位の記載') && cards === 0,
    `②=${shown} / カード ${cards}`);
}
await gotoCategory('contactor');
await search('JA11-14');
await page.waitForTimeout(150);
const ja11List = await page.textContent('#app');
check('横河の形名を途中まで「JA11-14」と打つと、1件に決めず JA11-14-1AA・-1A6・-2AA・-2A6 の一覧から選ばせる',
  (await page.$('.model.big')) === null && ['JA11-14-1AA', 'JA11-14-1A6', 'JA11-14-2AA', 'JA11-14-2A6'].every((m) => ja11List.includes(m)),
  ja11List.replace(/\s+/g, ' ').slice(0, 200));

/* ---- インバータ: 出典付きで昇格した実データだけを出す ---- */
await gotoCategory('inverter');
const invCount = await page.$eval('[data-act="cat"][data-v="inverter"] .cnt', (e) => Number(e.textContent));
// 現行品 FR-E800 が40件、生産終了の旧機種 FR-E700 が30件、写真から登録した7件
// （2026-12-13 の4件〔富士 FRENIC-MEGA G2 の2件・安川 Varispeed G7 の1件・旧機種 FR-A044 の1件。設計 D105〜D108〕と、
// 2026-12-14 の4件〔安川 CIMR-G5A4015・CIMR-G7A4015・東洋電機製造 VF5140H-7.5／-7.5A。設計 D114〕）、
// 現行品 FR-D800 が30件（置換え資料 BCN-C21002-229B の置換え先。D120 順番表6）、
// その旧機種 FR-D700 が30件、旧機種 FR-A700 と現行品 FR-A800 が41件ずつ（置換え資料 BCN-C21002-162H。D120 順番表5）、
// 旧機種 FR-F700PJ が36件（セールスとサービス No.832 の「３．対象機種」。後継は登録済みの FR-D800。D120 順番表20）、
// 旧機種 FR-E500 が20件（置換え資料 BCN-C21002-218B）、FR-S500・FR-S500E が21件ずつ（同 232A）、FR-A500(L) が39件（同 163F）、
// 旧機種 FR-F700・FR-F700P と現行品 FR-F800 が41件ずつ（同 171M）、
// 旧機種 FR-F500(L) が39件（同 173D）、FR-A024/A044 の残り11件（同 225）、FR-Z024 が7件（同 226）、FR-U100 が39件（同 209）、
// 旧機種 FR-V500(L) が34件（同 165H）、FR-A200E が30件（同 164C）、FR-Z200 が18件（同 193）
// 旧機種 FR-F500J が18件（同 107C）、FR-E700-NF が18件（セールスとサービス No.853）、FR-E700-NC とその後継 FR-E800-NC が10件ずつ（同 No.856）
// 旧機種 FR-V200E が24件（同 117B）、FR-Z200 の保留を解いた3件（同 193。D120 追記34）
// 旧機種 FR-A100・FR-A100E が28件ずつ（同 125 の表の括弧書き「FR-A120(E)」を2形名に読む。D120 追記48）
// 富士電機の旧形と代替（置き換え形式一覧・仕様ページ。D120 追記29）の数は、表の書き写しから取る
const { FUJI_ADDED, FUJI_OLD, FUJI_RATINGS, FUJI_G2P } = await import('./fuji-inverter-tables.mjs');
const INV_TOTAL = 797 + FUJI_ADDED.old + FUJI_ADDED.current;
check(`インバータが実在確認済み${INV_TOTAL}件で表示される`, invCount === INV_TOTAL, `実際 ${invCount}件`);
check('インバータで「データが未登録」と出ない', !(await page.textContent('#app')).includes('実在確認済みのデータが未登録'));

await page.click('[data-act="browse"]');
await page.waitForSelector('.rows .row');
const invModels = await page.$$eval('.rows .row .mono', (els) => els.map((e) => e.textContent.trim()));
/**
 * 形名の綴りは世代で違う。FR-E800 は末尾の `-1`（インバータ本体の仕様コード）まで
 * 含めるのが公式形名で、FR-E700 にはそれが無い（`FR-E720-3.7K` で1つの公式形名）。
 * どちらも「その世代の公式形名どおり」であることを、世代ごとの綴りで見る。
 */
/** 通信専用の FR-E700-NF・-NC、FR-E800-NC は K の後ろに NF・NC が付くのが公式形名。標準仕様の綴りの検査に混ぜると、NF・NC の落ちた形名が標準品として通るので分けて見る。 */
const INV_NET_RE = /^FR-(E7[24]0-(0\.4|0\.75|1\.5|2\.2|3\.7|5\.5|7\.5|11|15)KNF|(E720|E820)-(0\.1|0\.2|0\.4|0\.75|2\.2|3\.7)KNC|(E740|E840)-(0\.4|0\.75|2\.2|3\.7)KNC)$/;
const netModels = invModels.filter((m) => /^FR-E.*N[A-Z]$/.test(m));
const e800Models = invModels.filter((m) => /^FR-E8/.test(m) && !netModels.includes(m));
const e700Models = invModels.filter((m) => /^FR-E7/.test(m) && !netModels.includes(m));
/**
 * 写真から登録した8件は、銘板・メーカー資料の綴りそのもの（FRN・VF5140H は容量の小数点を . で書く）。
 * 8件を名指しで固定するのは、ここに無い型式が紛れ込んだとき（生成データの昇格など）に
 * 「三菱以外の行があるが件数は合う」で黙って通さないため。
 */
const PHOTO_INVERTERS = [
  'FR-A044-0.4K', 'FRN0.75G2S-4J', 'FRN7.5G2S-4J', 'CIMR-G7A45P5',
  'CIMR-G5A4015', 'CIMR-G7A4015', 'VF5140H-7.5', 'VF5140H-7.5A',
];
/**
 * FR-D800 は容量記号の後ろに ND 定格電流の3桁コード（0.1A 単位）まで含めるのが公式形名
 * （置換え資料 BCN-C21002-229B p.2・カタログ L(名)06152-D p.36）。基板コーティング品の `-60` は登録していない。
 * 3桁コードの欠けた `FR-D820-0.1K` は、容量だけでは定格電流が決まらない綴りなので通さない。
 */
const d800Models = invModels.filter((m) => /^FR-D8/.test(m));
/**
 * FR-A800 は置換え資料 BCN-C21002-162H p.2 の表の綴り（容量記号まで。末尾の `-1` なし。D120 追記6）。
 * `-1` の付く形名が混ざると、同じ機種が2つの綴りで並ぶ。
 */
const a800Models = invModels.filter((m) => /^FR-A8/.test(m));
const a700d700Models = invModels.filter((m) => /^FR-[AD]7/.test(m));
/** FR-F700PJ は標準仕様品（K）とフィルタパック付（KF）が別の形名。F が落ちると、別途 FR-BFP2 が要る機種が要らない機種に化ける。 */
const f700pjModels = invModels.filter((m) => /^FR-F7\d\dPJ/.test(m));
/** FR-F700 と FR-F700P は P の有無で別の機種。FR-F800 は FR-A800 と同じく置換え資料の表の綴り（末尾の -1 なし）。 */
const f700Models = invModels.filter((m) => /^FR-F[78]/.test(m) && !f700pjModels.includes(m));
/**
 * 500系。FR-A500 は 75K 以上だけ L が付き（FR-A520L-75K）、FR-S500 は E の有無で別の機種。L や E の位置がずれた綴り・置換え表に無い末尾 N／ND／NMR／R を通さないため、系列ごとに綴りを書く。
 */
const inv500 = invModels.filter((m) => /^FR-[AES]5/.test(m));
const INV500_RE = /^FR-(A5[24]0-(\d\.\d+|[1-5]\d(\.5)?)K|A5[24]0L-(7\d|9\d|\d{3})K|E5(20|40|20S)-[\d.]+K|S5(20|40|20S|10W)E?-[\d.]+K)$/;
/** FR-F500 は 75K 以上だけ L が付く。FR-A044-0.4K は写真の8件の側で数える。FR-U100 の N は多機能低騒音形（末尾 -F）にだけ付く（表の (N) は登録していない）。 */
const f500jModels = invModels.filter((m) => /^FR-F5\d\dJ/.test(m));
const invOlder = invModels.filter((m) => /^FR-(F5|A0|Z0|U1)/.test(m) && m !== 'FR-A044-0.4K' && !f500jModels.includes(m));
const INV_OLDER_RE = /^FR-(F5[24]0-(\d\.\d+|[1-5]\d(\.5)?)K|F5[24]0L-(7\d|9\d|\d{3})K|A0[24]4-[0-3]\.\d+K|Z024-[0-3]\.\d+K|U1(20S?|10W)-[01]\.\d+K(-F?C|-F)?|U120-N[01]\.\d+K-F)$/;
/**
 * FR-V500(L)・FR-A200E・FR-Z200。FR-V500 は 75K 以上だけ L が付く（「セールスとサービス No.471」の綴り。置換え資料の表の L の無い綴りは通さない）。
 * FR-Z240 は置換え資料に載る容量が飛び飛びなので、容量を1つずつ書く。7.5K・15K・55K は小数点違いの相手（75K・1.5K・5.5K）が表に無く、
 * 以前は保留していたが、D120 追記34（小数点の位置が入力と違う型式は確定させずに一覧で選ばせる）で登録した。
 * FR-V200E（BCN-C21002-117B）は 1.5K〜45K の12容量ずつで、E は容量記号の前に付く。
 * FR-A100(E)（BCN-C21002-125）は 0.75K〜55K の14容量ずつで、表の「FR-A120(E)」を E の無い形名と付く形名の両方に読む（D120 追記48）。
 */
const invVAZ = invModels.filter((m) => /^FR-(V5|V2|A2|Z2|A1)/.test(m));
const INV_VAZ_RE = /^FR-(V5[24]0-(1\.5|2\.2|3\.7|5\.5|7\.5|11|15|18\.5|22|30|37|45|55)K|V520L-75K|V540L-(75|90|110|132|160|200|250)K|A2[24]0E-(0\.4|0\.75|1\.5|2\.2|3\.7|5\.5|7\.5|11|15|18\.5|22|30|37|45|55)K|Z220-(0\.4|0\.75|1\.5|2\.2|3\.7|5\.5|7\.5|11|15|22|30|37|45|55)K|Z240-(2\.2|3\.7|7\.5|15|22|37|55)K|V2[24]0E-(1\.5|2\.2|3\.7|5\.5|7\.5|11|15|18\.5|22|30|37|45)K|A1[24]0E?-(0\.75|1\.5|2\.2|3\.7|5\.5|7\.5|11|15|18\.5|22|30|37|45|55)K)$/;
/** 富士電機は形名を1件ずつ表の書き写しと突き合わせる。写真から登録した G2 の2件は写真の8件の側で数える */
const fujiTable = [...FUJI_OLD, ...FUJI_RATINGS, ...FUJI_G2P].map((r) => r[0]).filter((m) => !PHOTO_INVERTERS.includes(m));
const fujiModels = invModels.filter((m) => fujiTable.includes(m));
const otherInv = invModels.filter((m) => !fujiTable.includes(m) && !/^FR-E[578]/.test(m) && !/^FR-[AD][78]/.test(m) && !/^FR-(F[78]|S5|A5)/.test(m) && !invOlder.includes(m) && !invVAZ.includes(m) && !f500jModels.includes(m));
check('公式形名で登録されている（FR-E800 は末尾 -1 まで／FR-D800 は末尾の3桁の定格電流コードまで／FR-E700・D700・A700・A800 は容量記号まで／FR-F700PJ は容量記号とフィルタパック付の F まで／FR-A500(L)・E500・S500(E)・F700(P)・F800・F500(L)・F500J・A024・Z024・V200E・V500(L)・A100(E)・A200E・Z200 は容量記号まで／FR-E700-NF・-NC、FR-E800-NC は通信の記号まで／FR-U100 は機能・保護構造の記号まで／写真の8件は銘板どおり／富士電機は置き換え形式一覧・仕様ページの綴りどおり）',
  invModels.length === INV_TOTAL && fujiModels.length === fujiTable.length && new Set(fujiTable).size === FUJI_ADDED.old + FUJI_ADDED.current
  && invVAZ.length === 165 && invVAZ.every((m) => INV_VAZ_RE.test(m))
  && netModels.length === 38 && netModels.every((m) => INV_NET_RE.test(m))
  && f500jModels.length === 18 && f500jModels.every((m) => /^FR-F5[24]0J-(0\.4|0\.75|1\.5|2\.2|3\.7|5\.5|7\.5|11|15)K$/.test(m))
  && invOlder.length === 96 && invOlder.every((m) => INV_OLDER_RE.test(m))
  && f700Models.length === 123 && f700Models.every((m) => /^FR-F(7[24]0P?|8[24]0)-(\d\.\d+|\d\d(\.5)?|\d{3})K$/.test(m))
  && inv500.length === 101 && inv500.every((m) => INV500_RE.test(m))
  && f700pjModels.length === 36 && f700pjModels.every((m) => /^FR-F7[24]0PJ-[\d.]+KF?$/.test(m))
  && a800Models.length === 41 && a800Models.every((m) => /^FR-A8[24]0-[\d.]+K$/.test(m))
  && a700d700Models.length === 71 && a700d700Models.every((m) => /^FR-(D7(20|40|20S|10W)|A7[24]0)-[\d.]+K$/.test(m))
  && e800Models.length === 40 && e800Models.every((m) => /^FR-E8(20|40|60|20S|10W)-[\d.]+K-1$/.test(m))
  && d800Models.length === 30 && d800Models.every((m) => /^FR-D8(20|40|20S|10W)-[\d.]+K-\d{3}$/.test(m))
  && e700Models.length === 30 && e700Models.every((m) => /^FR-E7(20|40|20S|10W)-[\d.]+K$/.test(m))
  && otherInv.length === PHOTO_INVERTERS.length && PHOTO_INVERTERS.every((m) => otherInv.includes(m)),
  invModels.join(' '));
// 5つの電圧クラスが揃っている（3相200/400/575V・単相200/100V）。
// 旧機種は575V機が無く4クラス（置換え資料 BCN-C21002-214C の対応表どおり）
const invByClass = (re) => invModels.filter((m) => re.test(m)).length;
check('電圧クラス別の機種数が容量表と一致する',
  invByClass(/^FR-E820-.*-1$/) === 13 && invByClass(/^FR-E840-.*-1$/) === 11 && invByClass(/^FR-E860-/) === 6
  && invByClass(/^FR-E820S-/) === 6 && invByClass(/^FR-E810W-/) === 4,
  `E820 ${invByClass(/^FR-E820-.*-1$/)} / E840 ${invByClass(/^FR-E840-.*-1$/)} / E860 ${invByClass(/^FR-E860-/)} / E820S ${invByClass(/^FR-E820S-/)} / E810W ${invByClass(/^FR-E810W-/)}`);
check('旧機種も電圧クラス別の機種数が置換え資料と一致する',
  invByClass(/^FR-E720-.*K$/) === 11 && invByClass(/^FR-E740-.*K$/) === 9
  && invByClass(/^FR-E720S-/) === 6 && invByClass(/^FR-E710W-/) === 4,
  `E720 ${invByClass(/^FR-E720-.*K$/)} / E740 ${invByClass(/^FR-E740-.*K$/)} / E720S ${invByClass(/^FR-E720S-/)} / E710W ${invByClass(/^FR-E710W-/)}`);
// FR-D800 は置換え資料 BCN-C21002-229B p.2 の「置換えインバータ」欄の行数（3相200V 11・3相400V 9・単相200V 6・単相100V 4）
check('FR-D800 の電圧クラス別の機種数が置換え資料と一致する',
  invByClass(/^FR-D820-/) === 11 && invByClass(/^FR-D840-/) === 9
  && invByClass(/^FR-D820S-/) === 6 && invByClass(/^FR-D810W-/) === 4,
  `D820 ${invByClass(/^FR-D820-/)} / D840 ${invByClass(/^FR-D840-/)} / D820S ${invByClass(/^FR-D820S-/)} / D810W ${invByClass(/^FR-D810W-/)}`);
check('FR-D700・FR-A700・FR-A800 の電圧クラス別の機種数が置換え資料と一致する',
  invByClass(/^FR-D720-/) === 11 && invByClass(/^FR-D740-/) === 9
  && invByClass(/^FR-D720S-/) === 6 && invByClass(/^FR-D710W-/) === 4
  && invByClass(/^FR-A720-/) === 17 && invByClass(/^FR-A740-/) === 24
  && invByClass(/^FR-A820-/) === 17 && invByClass(/^FR-A840-/) === 24,
  `D720 ${invByClass(/^FR-D720-/)} / D740 ${invByClass(/^FR-D740-/)} / D720S ${invByClass(/^FR-D720S-/)} / D710W ${invByClass(/^FR-D710W-/)}`
  + ` / A720 ${invByClass(/^FR-A720-/)} / A740 ${invByClass(/^FR-A740-/)} / A820 ${invByClass(/^FR-A820-/)} / A840 ${invByClass(/^FR-A840-/)}`);
check('FR-F700PJ の電圧クラス・フィルタパックの有無別の機種数が「セールスとサービス No.832」と一致する（9機種ずつ4通り）',
  [/^FR-F720PJ-.*K$/, /^FR-F720PJ-.*KF$/, /^FR-F740PJ-.*K$/, /^FR-F740PJ-.*KF$/].every((re) => invByClass(re) === 9),
  f700pjModels.join(' '));
check('FR-A500(L)・FR-E500・FR-S500(E) の電圧クラス別の機種数が置換え資料と一致する',
  [[/^FR-A520-/, 15], [/^FR-A520L-/, 2], [/^FR-A540-/, 15], [/^FR-A540L-/, 7], [/^FR-E520-/, 9], [/^FR-E540-/, 7], [/^FR-E520S-/, 4],
    [/^FR-S520-/, 7], [/^FR-S520E-/, 7], [/^FR-S540-/, 5], [/^FR-S540E-/, 5],
    [/^FR-S520S-/, 5], [/^FR-S520SE-/, 5], [/^FR-S510W-/, 4], [/^FR-S510WE-/, 4]].every(([re, n]) => invByClass(re) === n),
  inv500.join(' '));
check('FR-F700・FR-F700P・FR-F800 の電圧クラス別の機種数が置換え資料と一致する（200V 17・400V 24 ずつ）',
  [/^FR-F720-/, /^FR-F720P-/, /^FR-F820-/].every((re) => invByClass(re) === 17)
  && [/^FR-F740-/, /^FR-F740P-/, /^FR-F840-/].every((re) => invByClass(re) === 24), f700Models.join(' '));
check('FR-F500(L)・FR-A024/A044・FR-Z024・FR-U100 の電圧クラス別の機種数が置換え資料と一致する',
  [[/^FR-F520-/, 14], [/^FR-F520L-/, 3], [/^FR-F540-/, 14], [/^FR-F540L-/, 8], [/^FR-A024-/, 7], [/^FR-A044-/, 5], [/^FR-Z024-/, 7],
    [/^FR-U120-/, 25], [/^FR-U120S-/, 8], [/^FR-U110W-/, 6]].every(([re, n]) => invByClass(re) === n),
  invOlder.join(' '));
check('FR-V200E・FR-V500(L)・FR-A100(E)・FR-A200E・FR-Z200 の電圧クラス別の機種数が、置換え資料の表と一致する（FR-Z240 の保留3件は D120 追記34 で登録した。FR-A100(E) は表の1行を E の有無の2形名に読む。追記48）',
  [[/^FR-A120-/, 14], [/^FR-A120E-/, 14], [/^FR-A140-/, 14], [/^FR-A140E-/, 14], [/^FR-V220E-/, 12], [/^FR-V240E-/, 12], [/^FR-V520-/, 13], [/^FR-V520L-/, 1], [/^FR-V540-/, 13], [/^FR-V540L-/, 7], [/^FR-A220E-/, 15], [/^FR-A240E-/, 15], [/^FR-Z220-/, 14], [/^FR-Z240-/, 7]].every(([re, n]) => invByClass(re) === n),
  invVAZ.join(' '));
check('FR-F500J・FR-E700-NF・FR-E700-NC・FR-E800-NC の電圧クラス別の機種数が、資料の表から保留を除いた数と一致する',
  [[/^FR-F520J-/, 9], [/^FR-F540J-/, 9], [/^FR-E720-.*KNF$/, 9], [/^FR-E740-.*KNF$/, 9], [/^FR-E720-.*KNC$/, 6], [/^FR-E740-.*KNC$/, 4],
    [/^FR-E820-.*KNC$/, 6], [/^FR-E840-.*KNC$/, 4]].every(([re, n]) => invByClass(re) === n), [...f500jModels, ...netModels].join(' '));
// FR-E846 は SCE 仕様のみで末尾 -1 の標準仕様品が無い
check('ラインアップに無い FR-E846 を出さない', !invModels.some((m) => /^FR-E846-/.test(m)));
// _seed の生成データは末尾 -1 が欠けている。昇格時にそれをコピーしていないことを見る。
// 旧機種は末尾がKで終わるのが公式形名なので、この検査は FR-E800 側にだけ課す
const e800Dropped = e800Models.filter((m) => /K$/.test(m));
check('生成データ由来の末尾欠け形名（FR-E820-0.4K）が出ない',
  e800Dropped.length === 0, e800Dropped.join(' '));

await search('FR-E820-3.7K-1');
await page.waitForSelector('.model.big');
const invText = await page.textContent('#app');
check('FR-E820-3.7K-1 で確認画面に進む', (await page.textContent('.model.big')) === 'FR-E820-3.7K-1');
check('ND定格の定格出力電流が出る (17.5A)', invText.includes('17.5A'), (invText.match(/[\d.]+A/) || [])[0]);
check('ND定格の定格容量が出る (7kVA)', invText.includes('7kVA'), (invText.match(/[\d.]+kVA/) || [])[0]);
check('公式確認済みの適用モータ容量は出る', invText.includes('3.7kW'));
// カタログの括弧付き(16.5A)は周囲温度40℃超・PWM2kHz以上の低減値、19.6A は LD定格
check('括弧付きの低減値(16.5A)を通常定格として出さない', !invText.includes('16.5A'));
check('LD定格(19.6A)を出さない', !invText.includes('19.6A'));
check('寸法未取得なので外形図を描かない', (await page.$('#app svg')) === null);

// 主スペックが揃ったので、インバータで初めて候補算出まで到達する
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const invCards = await page.$$eval('.card', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ')));
check('インバータで互換候補が表示される', invCards.length > 0, `${invCards.length}件`);
// 富士電機は形名の末尾 -2J が3相200V。FRN…G2S・C2S・C2E・E3S・E3E（D120 追記29）
// FR-D800（D120 順番表6）の FR-D820 と FR-A800（同5）の FR-A820 も、3相200V で同じ電圧クラス・同じ電源相数なので候補に出てよい
check('候補は同じ電圧クラス(3相200V)の型式だけ',
  invCards.every((t) => /FR-[EDA]820-|FRN[\d.]+(G2S|C2[SE]|E3[SE])-2J/.test(t) && !/FRN[\d.]+\w+-[467]J/.test(t) && !/FR-[EDA]8(40|60|20S|10W)-/.test(t)), invCards.join(' | '));
check('寸法未確認の候補には「寸法未確認」と出る', invCards.every((t) => t.includes('寸法未確認')));

// 単相入力機は電源相数が違う。出力が3相200Vであることを注記から読めること
await gotoCategory('inverter');
await search('FR-E820S-1.5K-1');
await page.waitForSelector('.model.big');
const singleText = await page.textContent('#app');
check('単相200V入力機の電源電圧が「単相200V」と出る', singleText.includes('単相200V'));
check('単相入力機はモータ出力が3相200Vであることを注記する', singleText.includes('出力は3相200V'));

/**
 * 電源相数の一致条件（PR #6）が画面上でも効いていること。
 *
 * FR-E820S-1.5K-1（単相200V入力）と FR-E820-1.5K-1（3相200V入力）は
 * voltClass=200・定格出力電流=8.0A で完全に同値なので、相数を見なければ
 * 候補の先頭に並ぶ。ここは定格が入って初めて実際に検証できるようになった。
 */
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const singleCards = await page.$$eval('.card', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ')));
check('単相200V入力機でも候補が出る', singleCards.length > 0, `${singleCards.length}件`);
check('単相入力機の候補に3相入力の FR-E820 が混ざらない（電源相数の一致条件）',
  singleCards.every((t) => !/FR-[EDA]820-\d/.test(t)), singleCards.join(' | '));
// FR-D820S（単相200V入力。D120 順番表6）も単相入力機なので候補に出てよい。富士電機は形名の末尾 -7J が単相200V（D120 追記29）
check('単相入力機の候補は単相入力機だけ',
  singleCards.every((t) => /FR-[ED]820S-|FRN[\d.]+(C2|E3)[SE]-7J/.test(t) && !/FRN[\d.]+\w+-[246]J/.test(t)), singleCards.join(' | '));

/* ---- 生産終了品の表示（発注してはいけない型式を目立たせる） ---- */

/**
 * FR-E720-3.7K は生産終了品で、置換えには FR-E8AT03（取付互換アタッチメント）が要る。
 *
 * ②では後継型式が警告に出ること、③では型式が最大文字で出る結果ヘッダに
 * 「生産終了」バッジが付くこと。③のバッジが無いと、画面で一番目立つのが
 * 「発注してはいけない型式」になる。
 */
await gotoCategory('inverter');
await search('FR-E720-3.7K');
await page.waitForSelector('.model.big');
check('FR-E720-3.7K で確認画面に進む', (await page.textContent('.model.big')) === 'FR-E720-3.7K');
const discWarns = await page.$$eval('.warn', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
check('②画面の警告に「生産終了」と後継型式が出る',
  discWarns.some((t) => t.includes('生産終了') && t.includes('FR-E820-3.7K-1')),
  discWarns.join(' | '));

/**
 * ②の枠の並び順（discontinuedNote が後継品枠より先）を DOM順で固定する。
 *
 * 後継品枠（`.cmp-info`）は「FR-E720-3.7K → FR-E820-3.7K-1」と置換え先を示す枠で、
 * 生産終了の警告より先に出ると、既設品がまだ発注できるうえでの参考情報として読める。
 * 「新規発注はできない」が先にあって初めて、後継品枠が代替の提示になる。
 */
const invBoxes = await confirmBoxOrder();
const invDiscAt = invBoxes.indexOf('discontinuedNote');
const succAt = invBoxes.indexOf('後継品枠');
check('②で生産終了の警告が後継品枠より先に出る（DOM順）',
  invDiscAt >= 0 && succAt >= 0 && invDiscAt < succAt,
  `枠の並び: ${invBoxes.join(' → ')}`);

/**
 * 置換えの条件（FR-E8AT03 が要ること）が現場に届いていること。
 *
 * これは警告枠に限定せず②画面全体で見る。生産終了品の note 25件のうち置換えの条件は
 * 5件だけで、残る20件は仕様説明や来歴なので、note をまとめて ⚠ にはできない。
 * どの枠で出すかは今後も変わりうるが、枠が変わっても情報そのものが画面から
 * 消えてはいけない。守りたいのは見た目ではなく、後継の型式だけを見て発注すると
 * アタッチメントが無く取り付けられない、という事実が読めることのほう。
 */
check('②画面のどこかに置換えの条件（FR-E8AT03）が出ている',
  (await page.textContent('#app')).includes('FR-E8AT03'));

/**
 * 置換えの条件は後継品枠の中、後継型式の直下に出す。
 *
 * 「FR-E820-3.7K-1 に置換えられる」と「そのために FR-E8AT03 が要る」はひとつづきの
 * 手順なので、別枠に離すと後継型式だけを読んで発注される。品名（取付互換
 * アタッチメント）まで出すのは、型式だけでは何を買えばよいのか電話で伝えられないため。
 */
const succBox = (await page.textContent('.cmp-info')).replace(/\s+/g, ' ').trim();
check('後継品枠の中に品名と型式（取付互換アタッチメント / FR-E8AT03）が出る',
  succBox.includes('取付互換アタッチメント') && succBox.includes('FR-E8AT03'), succBox);

/**
 * 品名と型式が実際に橙で描画されること。クラス名ではなく描画された色を見る。
 *
 * `.cmp b{color:var(--sub)}` は `.amber` より詳細度が高いので、後継品枠の中で
 * <b class="amber"> と書くと class は付いているのに灰色で描かれる。クラスの有無だけを
 * 見る検査だと、その書き換えを通してしまい画面だけ色が落ちる。
 * 期待値は --amber をその場で解決して作る（色コードを検査に直書きすると、
 * テーマの色を変えたときに二重管理になる）。
 */
const amberPaint = await page.evaluate((labels) => {
  const box = document.querySelector('.cmp-info');
  // --amber をブラウザに解決させて期待色を作る。probe は枠の中に置き、同じ継承下で測る
  const probe = document.createElement('span');
  probe.style.color = 'var(--amber)';
  box.appendChild(probe);
  const want = getComputedStyle(probe).color;
  probe.remove();
  // 語を包む要素が span でも b でも拾えるよう、葉の要素をテキストで引く
  const leaves = [...box.querySelectorAll('*')].filter((e) => e.children.length === 0);
  return {
    want,
    got: labels.map((text) => {
      const el = leaves.find((e) => e.textContent.trim() === text);
      return { text, tag: el?.tagName.toLowerCase() ?? null, color: el ? getComputedStyle(el).color : null };
    }),
  };
}, ['取付互換アタッチメント', 'FR-E8AT03']);
check('置換えに必要な品名と型式が橙で描画される（--amber の実測色と一致）',
  amberPaint.got.length === 2 && amberPaint.got.every((g) => g.color === amberPaint.want),
  `期待 ${amberPaint.want} / 実際 ${amberPaint.got.map((g) => `${g.text}=<${g.tag}>${g.color}`).join(' , ')}`);

/**
 * 部品の要る機種でも、受注終了日などの注意が画面の枠に出ること（D120 追記15）。
 *
 * 部品の行は後継品枠、注意はその上の note の枠に出る。片方だけになると、部品が無くて取り付けられないか、
 * 修理の期限を知らないまま置換えを先送りする。形名は部品の行にだけ出す（2か所に書くと片方だけ更新される）。
 * 系列ごとに1台見るのは、注意を出典の欄から移した系列が3つあるため。
 */
{
  const bothBad = [];
  for (const [model, part, until] of [
    ['FR-D720-3.7K', 'FR-E8AT03', '2034年1月末日'],
    ['FR-F740PJ-0.4K', 'FR-D8AT01', '2034年1月末日'],
    ['FR-E520-3.7K', 'FR-E8AT03', '2018年4月末日'],
  ]) {
    await gotoCategory('inverter');
    await search(model);
    await page.waitForSelector('.model.big');
    const text = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
    const succ = await text('#app .cmp-info');
    const note = await text('#app .note');
    const order = await page.$$eval('#app .note, #app .cmp-info', (els) => els.map((e) => (e.classList.contains('note') ? 'note' : '後継品枠')).join('→'));
    if ((await page.textContent('.model.big')).trim() !== model) bothBad.push(`${model}: ②に到達しない`);
    if (!succ.includes(part) || !succ.includes('別途必要')) bothBad.push(`${model}: 後継品枠「${succ}」`);
    if (!note.includes(`修理・サービス対応は ${until}`) || note.includes(part)) bothBad.push(`${model}: note「${note}」`);
    if (order !== 'note→後継品枠') bothBad.push(`${model}: 枠の並び ${order}`);
  }
  check('取付互換アタッチメントの要る FR-D720-3.7K・FR-F740PJ-0.4K・FR-E520-3.7K の②に、後継品枠の部品の行と、その上の枠の修理・サービス対応の期限の両方が出る（D120 追記15）',
    bothBad.length === 0, bothBad.join(' / '));
}

// 上で別の型式を開いたので、③のバッジを見る FR-E720-3.7K に戻す
await gotoCategory('inverter');
await search('FR-E720-3.7K');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const resultHeadBadges = await page.$$eval('.result-head .badge', (els) => els.map((e) => e.textContent.trim()));
check('③画面の結果ヘッダに「生産終了」バッジが出る',
  resultHeadBadges.some((t) => t.includes('生産終了')), `バッジ: ${resultHeadBadges.join(' / ') || 'なし'}`);

/**
 * 軽負荷の定格の機種（FR-F800。D120 追記12）。
 * ②に負荷区分が出ないと、適用モータ容量だけを見て重負荷側の機種と同じに読まれる。
 * 候補0件の説明は、比べていない定格出力電流を理由に挙げないこと。区分を持たない機種の②には欄を出さない。
 */
{
  const spec = () => page.$$eval('#app .spec', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  await gotoCategory('inverter');
  await search('FR-F820-0.75K');
  await page.waitForSelector('.model.big');
  const light = await spec();
  const lightNote = await page.$eval('#app .note', (e) => e.textContent);
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForSelector('.result-head');
  const cards = (await page.$$('.card')).length;
  const text = await page.textContent('#app');
  await gotoCategory('inverter');
  await search('FR-E820-3.7K-1');
  await page.waitForSelector('.model.big');
  const heavy = await spec();
  check('FR-F820-0.75K の②に負荷区分「軽負荷」と LD 定格の値であることが出て、③の0件の説明は負荷区分・適用モータ容量で絞ったと言う。FR-E820-3.7K-1 の②に負荷区分の欄は出ない（D120 追記12）',
    light.some((t) => t === '負荷区分軽負荷') && lightNote.includes('軽負荷（LD）定格の値') && cards === 0
    && text.includes('電圧クラス・電源相数・負荷区分・適用モータ容量の4条件') && !text.includes('定格出力電流の3条件')
    && heavy.length > 0 && !heavy.some((t) => t.includes('負荷区分')),
    `②: ${light.join(' | ')} / ③カード ${cards} 枚`);
}

/**
 * 生産終了の印の無い型式に後継だけがある組（D114 12-1。CIMR-G5A4015 → CIMR-G7A4015）。
 *
 * 後継の根拠は撮影資料と依頼者の置き換え実績で、生産状況は公式で確かめていない。②は生産終了と言わずに、
 * 後継品の欄で後継を示し、アタッチメント（手配コード EZZ08677D）と耐振性の注記を note の枠で出す。
 * replacementNote は生産終了品だけの決まりなので使えず、note から手配コードが消えると、
 * 後継の型式だけを見て発注され取り付けられない。③では後継がメーカー指定の後継品の段に出る。
 */
await gotoCategory('inverter');
await search('CIMR-G5A4015');
await page.waitForSelector('.model.big');
const g5Note = (await page.$eval('.note', (e) => e.textContent).catch(() => '')).replace(/\s+/g, ' ');
const g5Succ = (await page.$eval('.cmp-info', (e) => e.textContent).catch(() => '')).replace(/\s+/g, ' ').trim();
const g5Boxes = await confirmBoxOrder();
check('CIMR-G5A4015 の②の note の枠にアタッチメントの手配コード EZZ08677D と耐振性の注記が出て、後継品の欄が G5A4015 → G7A4015、生産終了の警告は出ない（D114）',
  g5Note.includes('EZZ08677D') && g5Note.includes('耐振性')
  && g5Succ.includes('CIMR-G5A4015 → CIMR-G7A4015') && !g5Boxes.includes('discontinuedNote'),
  `note: ${g5Note.slice(0, 60)}… / 欄: ${g5Succ} / 枠: ${g5Boxes.join(' → ')}`);
await page.click('[data-act="step"][data-v="3"]');
await page.waitForSelector('.result-head');
const g5Zones = await resultZones();
check('CIMR-G5A4015 の③で、メーカー指定の後継品の段に CIMR-G7A4015 だけが入る（D114）',
  g5Zones[0]?.title === 'メーカー指定の後継品' && g5Zones[0]?.models.join(' ') === 'CIMR-G7A4015',
  g5Zones.map((z) => `${z.title || '(見出し無し)'}:${z.models.join(',')}`).join(' → '));

/**
 * replacementNote を持たない生産終了品では、この行を出さない。
 *
 * S-N18（生産終了・後継 S-T20）は置換えに別部品が要らないので、後継品枠は
 * 後継型式だけになる。出しっぱなしにすると「何か買い足すのだろう」と読まれる。
 */
await gotoCategory('contactor');
await search('S-N18');
await page.waitForSelector('.model.big');
const plainSuccBox = (await page.textContent('.cmp-info')).replace(/\s+/g, ' ').trim();
check('置換えの条件を持たない生産終了品の後継品枠には、その行が出ない',
  plainSuccBox.includes('S-T20') && !plainSuccBox.includes('別途必要')
  && (await page.$$('.cmp-info .amber')).length === 0, plainSuccBox);

/**
 * **後継も生産終了なら、②の注意書きがそれを言う（設計 D68・4章。検査6）。**
 *
 * 「後継は S-N10 です」で止めると、生産終了の S-N10 がそのまま発注番号として読まれる。
 * 注意書きの文言と、後継品の欄の連鎖を同じ画面で見る。欄は変えていないが、注意書きが
 * 「その先は欄を見て」と案内する以上、欄が S-T10 まで届いていなければ案内が空振りになる。
 *
 * 2つ目は反対側。後継 S-T20 が生産中の S-N18 では、文が今までどおりであること
 * （「生産終了」の判定を外して、後継があれば必ず言う形に壊すとここで落ちる）。
 * 最初の検査が S-2S に「登録がありません」が無いことも見るのは、連鎖の終わり S-T10 が
 * 生産中だから（終わりの判定を外すと、ここで落ちる）。
 */
await gotoCategory('contactor');
await search('S-2S');
await page.waitForSelector('.model.big');
const chainDisc = (await page.$$eval('.warn', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim())))
  .find((t) => t.includes('生産終了')) ?? '';
const chainBox = (await page.textContent('.cmp-info > span')).replace(/\s+/g, ' ').trim();
check('S-2S の②で、後継 S-N10 も生産終了であることを注意書きが言い、後継品の欄が S-2S → S-N10 → S-T10',
  chainDisc.includes('後継は S-N10 です。S-N10 も生産終了です。その先の後継は下の「後継品」の欄を見てください。')
  && !chainDisc.includes('登録がありません')
  && chainBox === 'S-2S → S-N10 → S-T10',
  `注意書き: ${chainDisc || '無い'} / 欄: ${chainBox}`);
await gotoCategory('contactor');
await search('S-N18');
await page.waitForSelector('.model.big');
const liveSuccDisc = (await page.$$eval('.warn', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim())))
  .find((t) => t.includes('生産終了')) ?? '';
check('後継が生産中の S-N18 の②の注意書きは「後継は S-T20 です。」で終わり、後継の生産終了を言わない',
  liveSuccDisc.endsWith('後継は S-T20 です。') && !liveSuccDisc.includes('も生産終了'),
  `注意書き: ${liveSuccDisc || '無い'}`);

/**
 * **連鎖の終わりまで生産終了なら、その先の登録が無いことを言う（設計 4章）。**
 *
 * 今の実データには当たる型式が無い（PR-B2 の TH-K60KP → TH-N60KP で初めて現れる）。
 * （2026-12-17）TH-N60KP に後継 TH-T65KP を付けた（D121）ので、TH-K60KP の形も実データから無くなった。
 * 仮想のレコードで見る作りは、この変化でも対象0件にならないためにも要る。
 * 実データを歩く形にすると対象0件で通ってしまうので、`phasesMatch`・`dims` の検査と同じく
 * 仮想のレコードを検査の中だけで作り（`data/` には入れない）、`discontinuedNote` に直接掛ける。
 * S-2S と S-N10 を複製し、S-N10 の後継だけを外して「S-N10 で連鎖が終わる」形にする。
 *
 * 1つ目は「欄を見てください」が**出ない**ことも見る（依頼者の決定 2026-10-22）。欄には
 * S-N10 より先が無いので、案内すると読み手は欄で何も見つけられない。
 * 2つ目は、同じ仮想の連鎖の終わりを生産中にすると、文が今までどおりに戻ること
 * （仮想のレコードの作り方で1つ目が通っているのではないと言える）。
 * 後継は生産終了だが終わりは生産中、という組は実データの S-2S（上の検査6）が見ている。
 */
const { discontinuedNote: discNote } = await import('../src/core/ui.mjs');
const { readFileSync: readCtData } = await import('node:fs');
const ctData = JSON.parse(readCtData(join(ROOT, 'data', 'contactor.json'), 'utf8'));
const ctS2S = ctData.find((d) => d.model === 'S-2S');
const ctSN10 = ctData.find((d) => d.model === 'S-N10');
const ctST10 = ctData.find((d) => d.model === 'S-T10');
const plainText = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const endNote = (endDisc) => {
  const head = { ...ctS2S, id: 'VIRTUAL_S2S_CHAIN_END', model: 'S-2S（仮想）', successorId: 'VIRTUAL_SN10_CHAIN_END' };
  const end = { ...ctSN10, id: 'VIRTUAL_SN10_CHAIN_END', model: 'S-N10（仮想・後継なし）', discontinued: endDisc };
  delete end.successorId;
  return plainText(discNote(head, new Map([head, end].map((d) => [d.id, d]))));
};
const chainEndDisc = ctS2S && ctSN10 ? endNote(true) : '';
check('後継が生産終了で連鎖の終わりでもあるとき、②の注意書きが「このアプリには、その先の後継の登録がありません。」と言い、欄へは案内しない（仮想の S-2S → S-N10 で確認）',
  ctS2S?.discontinued === true && ctSN10?.discontinued === true
  && chainEndDisc.endsWith('後継は S-N10（仮想・後継なし） です。S-N10（仮想・後継なし） も生産終了です。'
    + 'このアプリには、その先の後継の登録がありません。')
  && !chainEndDisc.includes('欄を見てください'),
  `注意書き: ${chainEndDisc || 'S-2S か S-N10 が data に無い'}`);
const chainEndLive = ctS2S && ctSN10 ? endNote(false) : '';
check('同じ仮想の連鎖の終わりを生産中にすると、注意書きは「後継は … です。」に戻る（後継の生産終了も登録の不在も言わない）',
  !!chainEndLive && chainEndLive.endsWith('後継は S-N10（仮想・後継なし） です。')
  && !chainEndLive.includes('も生産終了') && !chainEndLive.includes('登録がありません'),
  `注意書き: ${chainEndLive || 'S-2S か S-N10 が data に無い'}`);

/**
 * **後継も、その先の連鎖の終わりも生産終了なら、欄へ案内したうえで終わりの型式名を添えて
 * 登録が無いことを言う（依頼者の決定 2026-10-22）。**
 *
 * 今の実データには当たる型式が無いので、上と同じく仮想のレコードで固定する。
 * S-2S → S-N10 → S-T10 を複製し、終わりの S-T10 だけを生産終了にする。
 * 終わりの型式名が文に出ることを見るのは、「その先」だけでは後継の先か欄の終わりの先かを
 * 読み分けられないため。型式名は仮想の名前で見るので、実装が S-T10 を直書きしていれば落ちる。
 */
const twoStageNote = (() => {
  if (!ctS2S || !ctSN10 || !ctST10) return '';
  const head = { ...ctS2S, id: 'VIRTUAL_S2S_TWO_STAGE', model: 'S-2S（仮想）', successorId: 'VIRTUAL_SN10_TWO_STAGE' };
  const mid = { ...ctSN10, id: 'VIRTUAL_SN10_TWO_STAGE', model: 'S-N10（仮想）', successorId: 'VIRTUAL_ST10_TWO_STAGE' };
  const end = { ...ctST10, id: 'VIRTUAL_ST10_TWO_STAGE', model: 'S-T10（仮想・生産終了）', discontinued: true };
  delete end.successorId;
  return plainText(discNote(head, new Map([head, mid, end].map((d) => [d.id, d]))));
})();
check('後継もその先の連鎖の終わりも生産終了なら、②の注意書きが欄へ案内し、続けて「このアプリには、（終わりの型式）より先の後継の登録がありません。」と言う（仮想の S-2S → S-N10 → S-T10 で確認）',
  twoStageNote.endsWith('後継は S-N10（仮想） です。S-N10（仮想） も生産終了です。'
    + 'その先の後継は下の「後継品」の欄を見てください。'
    + 'このアプリには、S-T10（仮想・生産終了） より先の後継の登録がありません。'),
  `注意書き: ${twoStageNote || 'S-2S・S-N10・S-T10 のどれかが data に無い'}`);

/* ---- ③の候補リストを根拠で2つに分ける ---- */

/**
 * ③の候補を、ゾーン見出しと DOM順の所属で拾う。
 *
 * 「見出しの文字列が画面のどこかにある」だけでは、見出しと候補の対応が入れ替わっても
 * 通ってしまう。守りたいのは「メーカーが後継として指定した型式が、後継品側の見出しの
 * 下にある」ことなので、`#app` の子要素を文書順に走査して所属を決める。
 */
async function resultZones() {
  return page.evaluate(() => {
    const zones = [];
    for (const el of document.getElementById('app').children) {
      if (el.classList.contains('zone-head')) {
        zones.push({
          title: el.querySelector('.t').textContent.trim(),
          note: el.querySelector('.n')?.textContent.replace(/\s+/g, ' ').trim() || '',
          models: [],
        });
      } else if (el.classList.contains('card')) {
        // 見出しの無い（分割していない）画面のために、暗黙のゾーンを1つ作る
        if (!zones.length) zones.push({ title: '', note: '', models: [] });
        zones[zones.length - 1].models.push(el.querySelector('.model').textContent.trim());
      }
    }
    return zones;
  });
}

/** ③の候補カードを「型式・主スペック・大小表示」に落として拾う */
async function resultCards() {
  return page.$$eval('.card', (els) => els.map((e) => ({
    model: e.querySelector('.model').textContent.trim(),
    spec: e.querySelector('.primary-spec').textContent.trim(),
    standing: e.querySelector('.standing')?.textContent.replace(/\s+/g, ' ').trim() || '',
  })));
}

/** 結果ヘッダの件数行（`.result-head` の中の `.sub` ではなく、パネル直下の1行） */
async function countLine() {
  return page.$eval('.panel > .sub', (e) => e.textContent.replace(/\s+/g, ' ').trim());
}

/**
 * S-N18 は生産終了・後継 S-T20 を持ちつつ、電流窓の近傍とも当たる接触器。
 * メーカーが指定した1件と、アプリが窓で拾った候補が同じ列に並んでいた代表例。
 */
await gotoCategory('contactor');
await search('S-N18');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const sn18Zones = await resultZones();
check('S-N18 の③が「メーカー指定の後継品」と「当アプリの判定による候補」の2つに分かれる',
  sn18Zones.length === 2
  && sn18Zones[0].title === 'メーカー指定の後継品'
  && sn18Zones[1].title === '当アプリの判定による候補',
  sn18Zones.map((z) => `${z.title || '(見出し無し)'}:${z.models.length}件`).join(' → '));
check('S-N18 の後継品側の見出しの下には、登録された後継 S-T20 だけが入る',
  sn18Zones[0]?.models.join(' ') === 'S-T20', sn18Zones[0]?.models.join(' '));
check('判定側の見出しに、メーカー指定ではない旨を添える',
  sn18Zones[1]?.note === 'メーカーが後継として指定した型式ではありません。', sn18Zones[1]?.note);

/**
 * 件数は根拠ごとの内訳で出す。合算した「N件」だけだと、メーカーが保証した1件と
 * アプリが拾った候補が同じ数字に溶ける。期待値は実際のゾーンの件数から組み立てる
 * （画面の数字を検査に直書きすると、データが増えたときに二重管理になる）。
 */
const sn18Counts = sn18Zones.map((z) => z.models.length);
check('件数表示が根拠ごとの内訳になる',
  (await countLine()) === `互換品候補 ${sn18Counts[0] + sn18Counts[1]}件`
    + `（メーカー指定の後継品 ${sn18Counts[0]}件 / 当アプリの判定による候補 ${sn18Counts[1]}件）`,
  await countLine());

/**
 * 片方しか無いときは見出しを出さない。
 *
 * FR-E700 の旧機種30件は候補が後継品ちょうど1件（`test-compat` 検査14）なので、
 * 判定側は必ず空になる。中身の無い見出しと対で並べても対比する相手がいないため、
 * ③の見た目は従来のまま（見出し無しで候補が並ぶ）であることを固定する。
 */
await gotoCategory('inverter');
await search('FR-E720-3.7K');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const invZones = await resultZones();
check('FR-E720-3.7K の③には見出しが出ない（候補が後継品1件だけで、分ける相手がいない）',
  (await page.$$('.zone-head')).length === 0
  && invZones.length === 1 && invZones[0].title === ''
  && invZones[0].models.join(' ') === 'FR-E820-3.7K-1',
  invZones.map((z) => `${z.title || '(見出し無し)'}:${z.models.join(',')}`).join(' → '));
check('分けていない画面の件数表示は従来どおり内訳を付けない',
  (await countLine()) === '互換品候補 1件', await countLine());

/* ---- 候補カードの添字は分割前の通し番号のまま ---- */

/** ③の候補カードを、そのカードに付いているバッジの文言つきで文書順に拾う */
async function cardBadges() {
  return page.$$eval('.card', (els) => els.map((e) => ({
    model: e.querySelector('.model').textContent.trim(),
    badges: [...e.querySelectorAll('.badge')].map((b) => b.textContent.trim()),
  })));
}

/**
 * 分けた③に「候補No.1」バッジを出さない。
 *
 * `candidateCard` はこのバッジを添字0にだけ付ける。`viewResult` がゾーンごとに
 * 添字を数え直すと、公式後継の隣で判定側の先頭が「候補No.1」を名乗り、
 * 「No.1がだめならNo.2で代用」という読みが戻る。根拠で分けた意味が見た目で消える。
 *
 * 2ゾーンに分かれていること自体も同じ検査で見る。分割が壊れて1列に戻ると先頭は
 * 後継品（＝「メーカー後継品」バッジ）になるので「候補No.1」はやはり出ず、
 * 出ないことだけを見る検査はその状態でも黙って通ってしまう。
 */
await gotoCategory('contactor');
await search('S-N18');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const sn18Split = await resultZones();
const sn18Numbered = (await cardBadges()).filter((c) => c.badges.includes('候補No.1'));
check('2ゾーンに分けた③には「候補No.1」バッジが1つも出ない（添字をゾーンごとに数え直さない）',
  sn18Split.length === 2 && sn18Split.every((z) => z.models.length > 0)
  && sn18Numbered.length === 0,
  sn18Numbered.length
    ? `バッジの付いた候補: ${sn18Numbered.map((c) => c.model).join(' ')}`
    : `ゾーン: ${sn18Split.map((z) => `${z.title || '(見出し無し)'}:${z.models.length}件`).join(' → ')}`);

/**
 * 反対側。後継品を持たない型式は分割しないので、先頭が「候補No.1」を名乗る。
 *
 * 上の検査は「出ない」ことしか見ていないため、バッジを描く実装ごと消しても通る。
 * 今もバッジが出る画面を1つ押さえて、上の検査が空振りしていないことを示す。
 * S-T10 は `successorId` を持たない現行品なので、③は見出し無しの1列になる。
 *
 * 対象が「1列のまま」であることがこの検査の前提で、これはデータ側の都合で崩れる。
 * `data/contactor.json` の S-T10 に `successorId` が付くと③は2ゾーンに分かれ、
 * 先頭は後継品（＝「メーカー後継品」バッジ）になるので「候補No.1」は出なくなり、
 * この検査は落ちる。画面が実際に変わっているので、落ちること自体は正しい。
 *
 * そのときは検査を消したり「バッジが0個でもよい」と条件を緩めたりしない。
 * それをすると上の検査を支える足場が無くなり、バッジを描く実装ごと消えても
 * 両方黙って通る状態に戻る。直し方は対象の差し替えで、`successorId` を持たない
 * 別の現行品を選ぶ。型式は記憶で決めず、`data/contactor.json` にそのレコードが
 * あり `successorId` を持たないことを読んで確かめてから使う。
 */
await gotoCategory('contactor');
await search('S-T10');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const st10Cards = await cardBadges();
const st10Numbered = st10Cards.filter((c) => c.badges.includes('候補No.1'));
check('後継品を持たない型式の③では、先頭の候補に「候補No.1」バッジが出る',
  (await page.$$('.zone-head')).length === 0
  && st10Cards.length > 0 && st10Numbered.length === 1
  && st10Numbered[0].model === st10Cards[0].model,
  `候補 ${st10Cards.length}件 / 先頭 ${st10Cards[0]?.model}`
  + ` / バッジの付いた候補 ${st10Numbered.map((c) => c.model).join(' ') || 'なし'}`);

/* ---- 主スペックが基準より小さい候補を明示する ---- */

/**
 * S-N35（34A）は、基準より小さい候補が最も多く混ざる組。
 *
 * 候補16件のうち 26A が9件・32A が2件で、後継の S-T35 は 35A。
 * 「26A に表示が出る」だけだと 34A 以上にも出る実装で通ってしまうので、
 * 34A 未満と 34A 以上の全件を突き合わせて、境界の両側を1回で見る。
 */
await gotoCategory('contactor');
await search('S-N35');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const sn35Cards = await resultCards();
const sn35Small = sn35Cards.filter((c) => c.spec === '26A');
check('S-N35（34A）の③で、26A の候補に「基準より小さい」が出る',
  sn35Small.length > 0 && sn35Small.every((c) => c.standing.includes('基準 34A より小さい')),
  `26A の候補 ${sn35Small.length}件 / 表示あり ${sn35Small.filter((c) => c.standing).length}件`);

const st35Card = sn35Cards.find((c) => c.model === 'S-T35');
check('S-N35 の③で、S-T35（35A ＝ 基準34A以上）には「基準より小さい」が出ない',
  !!st35Card && st35Card.spec === '35A' && st35Card.standing === '',
  `${st35Card?.spec} / 表示「${st35Card?.standing}」`);

const boundary = sn35Cards.filter((c) =>
  (Number(c.spec.replace('A', '')) < 34) !== c.standing.includes('より小さい'));
check('S-N35 の③で、34A 未満の候補にだけ表示が付く（境界の両側を全件で見る）',
  sn35Cards.length > 0 && boundary.length === 0,
  boundary.map((c) => `${c.model} ${c.spec} 表示「${c.standing}」`).join(' / '));

/**
 * 適合の可否は断定しない。
 *
 * アプリが知っているのは交換前の機器の**定格**であって、実際の負荷電流ではない。
 * 34A の機器が付いていても実負荷が 20A なら 26A 品で足りるので、「容量不足」と
 * 書くと成立する置換えを現場が捨てる。書いてよいのは大小の事実と、実負荷を
 * 確認する必要があるという注意まで。
 */
const sn35Text = (await page.textContent('#app')).replace(/\s+/g, ' ');
check('③に「容量不足」「使用不可」など適合の可否を断定する文言を出さない',
  !/容量不足|容量が足りな|使用不可/.test(sn35Text),
  (sn35Text.match(/容量不足|容量が足りな|使用不可/) || [])[0]);
check('「基準より小さい」を出す画面には、実負荷を現場で確認する注意を添える',
  sn35Text.includes('実際の負荷電流は定格とはかぎらない'),
  (await page.$$('.load-note')).length ? '注意はあるが文面が違う' : '注意が無い');

/**
 * 大小に意味の無いカテゴリでは何も出さない。
 *
 * サーマルリレーの主スペック `setRangeA` は `{min, max}` の区間で、区間どうしに
 * 大小は無い（TH-N20 の 0.24〜15A に対し後継 TH-T25 は 0.2〜26A で、下限は下がり上限は上がる）。
 * 判定できないものを黙って「基準以上」に倒さず、表示そのものを出さない。
 */
await gotoCategory('thermal');
await search('TH-N18');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const thCards = await resultCards();
check('サーマルリレーの生産終了品では、大小の表示が1件も出ない（整定範囲は区間で比較できない）',
  thCards.length > 0 && thCards.every((c) => c.standing === '')
  && (await page.$$('.standing')).length === 0,
  `候補 ${thCards.length}件中 ${thCards.filter((c) => c.standing).length}件に表示`);
check('大小の表示が無い画面には、実負荷の注意書きも出さない',
  (await page.$$('.load-note')).length === 0);

/* ---- 大小の判定を宣言した残りのカテゴリでも 'below' の経路を通す ---- */

/**
 * `primaryStanding` を宣言しているのは6カテゴリだが、上の S-N35 が通しているのは
 * 電磁接触器の1カテゴリだけだった。残りも「基準より小さい候補が実際に並ぶ型式」を
 * data から選んで1件ずつ通す。型式は候補を実測して選んである（後述の基準値の
 * 突き合わせが、データが変わったときにこの前提ごと落とす）。
 */

/**
 * 主スペックの表示値を数値に戻す。`26A` は 26、`500mm` は 500、`1.3m` は 1300。
 *
 * 書式はカテゴリの specDef の `format` が決めるので、ここで解くのは実際に出る
 * 3書式だけ。**解けない書式は NaN にして、呼び出し側が必ず落とす。**
 * 「解析できないから一致とみなす」経路を作ると、書式が変わった瞬間に
 * 全候補が「基準以上」に倒れて、この検査が黙って空振りする。
 */
function specNumber(text) {
  const m = /^([\d.]+)(mm|m|A)$/.exec(text);
  if (!m) return NaN;
  return m[2] === 'm' ? Number(m[1]) * 1000 : Number(m[1]);
}

/** 基準の主スペック（結果ヘッダの「メーカー ・ 値」の値側） */
async function baseSpec() {
  return page.$eval('.result-head .sub', (e) => e.textContent.trim().split('・').pop().trim());
}

/** カテゴリを開いて型式を検索し、③まで進んで候補カードを拾う */
async function standingCards(catId, model) {
  await gotoCategory(catId);
  await search(model);
  await page.waitForSelector('.model.big');
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(200);
  return resultCards();
}

/**
 * 候補を基準との大小で3つに分ける。
 * `unparsable` が1件でもあれば、大小の集合そのものが信用できない。
 */
function byStanding(cards, base) {
  return {
    unparsable: cards.filter((c) => Number.isNaN(specNumber(c.spec))),
    smaller: cards.filter((c) => specNumber(c.spec) < base),
    notSmaller: cards.filter((c) => specNumber(c.spec) >= base),
  };
}

/**
 * インバータ（定格出力電流）。
 *
 * FR-E820-5.5K-1（24A）の候補は ±30%窓の両側に1件ずつで、
 * 3.7K-1（17.5A）が基準より小さく、7.5K-1（33A）が基準より大きい。
 * 旧機種と違って現行品どうしなので、値が揃っていて 'unknown' にならない。
 */
const invStanding = await standingCards('inverter', 'FR-E820-5.5K-1');
const invBase = await baseSpec();
const inv = byStanding(invStanding, 24);
check('FR-E820-5.5K-1（24A）の③で、17.5A の候補に「基準より小さい」が出る',
  invBase === '24A' && inv.unparsable.length === 0
  && inv.smaller.length > 0 && inv.smaller.every((c) => c.standing.includes('基準 24A より小さい')),
  `基準 ${invBase} / 小さい候補 ${inv.smaller.map((c) => `${c.model}(${c.spec})`).join(' ') || 'なし'}`);
check('FR-E820-5.5K-1 の③で、33A の候補には「基準より小さい」が出ない',
  inv.notSmaller.length > 0 && inv.notSmaller.every((c) => c.standing === ''),
  inv.notSmaller.map((c) => `${c.model}(${c.spec}) 表示「${c.standing}」`).join(' / ') || '基準以上の候補が無い');

/**
 * フォトスイッチ（検出距離）。
 *
 * E3Z-D61（100mm）を選んだのは、候補に **100mm ちょうど**の HP7-D11 が居るため。
 * 大小を `<` ではなく `<=` で書いた実装だと、同値のこの1件に表示が出て落ちる。
 * 候補は 50mm〜1.5m と mm / m 両方の書式にまたがるので、単位の読み替えも通る。
 */
const photoStanding = await standingCards('photo', 'E3Z-D61');
const photoBase = await baseSpec();
const photo = byStanding(photoStanding, 100);
check('E3Z-D61（100mm）の③で、検出距離が基準より短い候補に「基準より小さい」が出る',
  photoBase === '100mm' && photo.unparsable.length === 0
  && photo.smaller.length > 0 && photo.smaller.every((c) => c.standing.includes('基準 100mm より小さい')),
  `基準 ${photoBase} / 短い候補 ${photo.smaller.map((c) => `${c.model}(${c.spec})`).join(' ') || 'なし'}`
  + ` / 読めない書式 ${photo.unparsable.map((c) => c.spec).join(' ')}`);
const equalCard = photoStanding.find((c) => c.model === 'HP7-D11');
check('E3Z-D61 の③で、基準と同値（100mm）の HP7-D11 には表示が出ない',
  !!equalCard && equalCard.spec === '100mm' && equalCard.standing === ''
  && photo.notSmaller.every((c) => c.standing === ''),
  `HP7-D11 ${equalCard?.spec} 表示「${equalCard?.standing}」`);

/**
 * 電磁開閉器（定格使用電流）。
 *
 * MSO-N20（18A・生産終了）の候補は 13A が2件、18A が3件、22A が1件。
 * 同値（18A）の3件に出ないことも、この1画面で一緒に見る。
 */
const msoStanding = await standingCards('starter', 'MSO-N20');
const msoBase = await baseSpec();
const mso = byStanding(msoStanding, 18);
check('MSO-N20（18A）の③で、13A の候補に「基準より小さい」が出る',
  msoBase === '18A' && mso.unparsable.length === 0
  && mso.smaller.length > 0 && mso.smaller.every((c) => c.standing.includes('基準 18A より小さい')),
  `基準 ${msoBase} / 小さい候補 ${mso.smaller.map((c) => `${c.model}(${c.spec})`).join(' ') || 'なし'}`);
check('MSO-N20 の③で、18A・22A の候補には「基準より小さい」が出ない',
  mso.notSmaller.length > 0 && mso.notSmaller.every((c) => c.standing === ''),
  mso.notSmaller.map((c) => `${c.model}(${c.spec}) 表示「${c.standing}」`).join(' / ') || '基準以上の候補が無い');

/**
 * 超音波センサ（検出距離）。
 *
 * 「基準より小さい候補が並ぶ画面」は US-T50 / US-T50PN の2型式だけで、どちらも
 * 候補は US-T04AN（400mm）の1件。この画面には基準以上の候補が居ないので、
 * ここで見るのは小さい側だけ（出ない側は上の3カテゴリが見ている）。
 */
const usStanding = await standingCards('ultrasonic', 'US-T50');
const usBase = await baseSpec();
const us = byStanding(usStanding, 500);
check('US-T50（500mm）の③で、400mm の候補に「基準より小さい」が出る',
  usBase === '500mm' && us.unparsable.length === 0
  && us.smaller.length > 0 && us.smaller.every((c) => c.standing.includes('基準 500mm より小さい')),
  `基準 ${usBase} / 候補 ${usStanding.map((c) => `${c.model}(${c.spec}) 表示「${c.standing}」`).join(' ')}`);

/* ---- 注意書きの文面を主スペックに合わせる ---- */

/** ③の注意書き（`.load-note`）の全文。出ていなければ空文字 */
async function loadNote() {
  const el = await page.$('.load-note');
  return el ? (await el.textContent()).replace(/\s+/g, ' ').trim() : '';
}

/**
 * 注意書きを出す6カテゴリを、1画面ずつ実際に開いて文面を拾う。
 *
 * 文面はコアが持つ枠と、カテゴリが持つ真ん中の1文でできている。枠だけを見ると
 * 「文面がある」ことしか分からないので、カテゴリ側の1文が主スペックの量に
 * 合っているかまで見る。検出距離の画面に「実際の負荷電流は…」が出ていたのは、
 * 文面がまるごとコアに直書きされていたため。
 *
 * 表はここに置くしかない（配布物は1つのIIFEに畳まれていて、ブラウザ側から
 * レジストリを読めない）。カテゴリを足したときにこの表へ足し忘れても、
 * 既定の文面は量に依らない中立文なので、掛からない量の話が出ることはない。
 */
const NOTE_SCREENS = [
  { cat: 'contactor', model: 'S-N35', family: '電流系' },
  { cat: 'starter', model: 'MSO-N20', family: '電流系' },
  { cat: 'inverter', model: 'FR-E820-5.5K-1', family: '電流系' },
  { cat: 'proximity', model: 'E2E-X12C318', family: '距離系' },
  { cat: 'photo', model: 'E3Z-D61', family: '距離系' },
  { cat: 'ultrasonic', model: 'US-T50', family: '距離系' },
];
const CURRENT_PHRASE = '実際の負荷電流は定格とはかぎらない';
const DISTANCE_PHRASE = '実際に必要な検出距離は設置条件で決まる';

const notes = [];
for (const s of NOTE_SCREENS) {
  await standingCards(s.cat, s.model);
  notes.push({ ...s, text: await loadNote() });
}
const noteOf = (model) => notes.find((x) => x.model === model)?.text ?? '';
const distanceNotes = notes.filter((x) => x.family === '距離系');
const currentNotes = notes.filter((x) => x.family === '電流系');

check('注意書きを出す6カテゴリすべてで、文面が空でない',
  notes.length === 6 && notes.every((x) => x.text.length > 0),
  notes.filter((x) => !x.text).map((x) => `${x.cat}/${x.model}`).join(' ') || `${notes.length}カテゴリ`);

check('E3Z-D61（フォトスイッチ）の注意書きに「負荷電流」が出ない',
  !!noteOf('E3Z-D61') && !noteOf('E3Z-D61').includes('負荷電流')
  && noteOf('E3Z-D61').includes(DISTANCE_PHRASE),
  noteOf('E3Z-D61'));

check('S-N35（電磁接触器）の注意書きには従来どおり負荷電流の記述がある',
  noteOf('S-N35').includes(CURRENT_PHRASE), noteOf('S-N35'));

check('距離系3カテゴリの注意書きが、検出距離の話になっている（電流の話が混ざらない）',
  distanceNotes.length === 3
  && distanceNotes.every((x) => x.text.includes(DISTANCE_PHRASE) && !x.text.includes('負荷電流')),
  distanceNotes.map((x) => `${x.cat}: ${x.text}`).join(' | '));

check('電流系3カテゴリの注意書きが、定格と実負荷の話になっている',
  currentNotes.length === 3 && currentNotes.every((x) => x.text.includes(CURRENT_PHRASE)),
  currentNotes.map((x) => `${x.cat}: ${x.text}`).join(' | '));

/**
 * 量に依らない2文（何と比べたのか／表示が無い候補は何なのか）は、どのカテゴリでも出る。
 * カテゴリ側の1文だけを差し替える設計なので、枠が欠けたらここで落ちる。
 */
check('どのカテゴリの注意書きにも、比較の対象と「表示が無い候補」の意味を書く',
  notes.every((x) => x.text.includes('交換前の機器の登録値との比較')
    && x.text.includes('基準以上か、比較できる値が登録されていない')),
  notes.filter((x) => !x.text.includes('交換前の機器の登録値との比較')
    || !x.text.includes('基準以上か、比較できる値が登録されていない')).map((x) => `${x.cat}: ${x.text}`).join(' | '));

/* ---- 比較できる値が無い組（'unknown'）では、大小の表示も注意書きも出さない ---- */

/**
 * FR-E700 の旧機種30件は定格出力電流をキーごと持たないので、これを基準にした組は
 * 全件 `primaryStanding` が 'unknown' になる（`numericStanding` は値の不在を
 * 'atOrAbove' に倒さない）。'unknown' は「基準以上」ではないので大小の表示は出さず、
 * 'below' が0件なので注意書きも出ない。
 *
 * 基準の主スペックが「―」（＝キーごと持たない）であることを先に確かめてから見る。
 * 候補が0件になったり、旧機種に定格が登録されたりして 'unknown' の経路を通らなく
 * なったとき、「表示が無い」ことだけを見る検査は黙って通ってしまう。
 * サーマルリレーの検査（判定しないカテゴリ＝null）とは別の経路で、こちらは
 * 判定を宣言したカテゴリの中で値が無い組が通る。
 */
const legacyCards = await standingCards('inverter', 'FR-E720-3.7K');
const legacyBase = await baseSpec();
check('FR-E720-3.7K（定格出力電流を持たない）の③では、大小の表示が1件も出ない',
  legacyBase === '―' && legacyCards.length > 0
  && legacyCards.every((c) => c.standing === '') && (await page.$$('.standing')).length === 0,
  `基準 ${legacyBase} / 候補 ${legacyCards.map((c) => `${c.model}(${c.spec}) 表示「${c.standing}」`).join(' ') || 'なし'}`);
check('FR-E720-3.7K の③には実負荷の注意書きも出さない（比較できない組を「基準より小さい」に数えない）',
  (await page.$$('.load-note')).length === 0, await loadNote());

/* ---- ③の0件パネルは、そのカテゴリの gate が実際に使っている理由だけを言う ---- */

/**
 * ③の0件パネル（`.empty-note`）の全文。パネルが無ければ空文字。
 *
 * 以下の検査はどれも「この語が出ない」を含むので、**パネルが出ていること自体を
 * 毎回いっしょに要求する**。0件の画面に到達できなくなったとき（候補が付いた・
 * 型式が消えた・検索が曖昧一致に落ちた）、出ないことだけを見る検査は
 * 対象0件のまま黙って全部PASSになる。
 */
async function emptyNoteText() {
  const el = await page.$('.empty-note');
  return el ? (await el.textContent()).replace(/\s+/g, ' ').trim() : '';
}

/**
 * インバータの0件画面（FR-E860-0.75K-1 ＝ 3相575V・1.7A）。
 *
 * この画面が0件なのは、登録が無いからでも電気的に成立しないからでもない。
 * 同じ電圧クラス・同じ電源相数の型式は5件登録済みで、定格出力電流が gate の窓に
 * 入らないだけ（隣の FR-E860-1.5K-1 は 2.7A）。
 * 以前は FR-E820-0.1K-1（3相200V・0.8A）を使っていたが、D120 順番表6 で同じ 0.8A の
 * FR-D820-0.1K-008 を登録して候補が1件付いたため、0件のまま残る 575V 機に替えた
 * （575V 機は FR-D800 に無く、置換えの登録で候補が付きにくい）。コアの既定文は `sensorGate` にしか
 * 無い2条件（出力極性・配線本数）を9カテゴリ共通で名乗っていたため、
 * インバータの0件20件はここで「実際には使っていない除外理由」を読まされていた。
 */
const invZeroCards = await standingCards('inverter', 'FR-E860-0.75K-1');
const invZeroNote = await emptyNoteText();
const invZeroScreen = (await page.textContent('#app')).replace(/\s+/g, ' ');
check('FR-E860-0.75K-1 の③が候補0件で、0件パネルが出る（以下4件の足場）',
  invZeroCards.length === 0 && invZeroNote.length > 0,
  `候補 ${invZeroCards.length}件 / パネル「${invZeroNote || 'なし'}」`);

check('インバータの0件パネルに、gate が見ていない除外理由（出力極性・配線本数）を書かない',
  invZeroNote.length > 0 && !invZeroNote.includes('出力極性') && !invZeroNote.includes('配線本数'),
  invZeroNote);

// 0件は登録の有無とは限らない。同クラス・同相の型式が登録済みで窓を外れているだけの
// ことがあるので、③の画面のどこにもこの断定を出さない（見出しに限らず画面全体で見る）
check('インバータの0件画面に「登録されていません」と断定しない',
  invZeroNote.length > 0 && !invZeroScreen.includes('登録されていません'),
  invZeroScreen.slice(0, 200));

/**
 * インバータ向けの文面が出ていること。何を見るかは要素で決める。
 *
 * 見るのは「gate が実際に使っている3条件の名前」と「範囲外は使えないことを意味しない」
 * の両方。前者だけ（たとえば「電源相数」の1語）を見る検査にすると、後半を落としても
 * 通ってしまう。後半はこの段の目的そのもの——アプリが知っているのは登録された定格だけで
 * 現場の実負荷は知らない、という段4と同じ原則——なので、条件の名前と同じ強さで固定する。
 * ±30% の窓幅は文面に出していないので、ここでも数値は見ない
 * （`withinWindow` は大きい方を基準に取るため、基準値から見た幅は上下で非対称になる）。
 */
const INV_EMPTY_PARTS = ['電圧クラス', '電源相数', '定格出力電流',
  '使えないことを意味しません', '現場の負荷', 'メーカーの選定資料'];
const invMissing = INV_EMPTY_PARTS.filter((p) => !invZeroNote.includes(p));
check('インバータの0件パネルが、判定に使う3条件と「範囲外＝使えないではない」を書く',
  invZeroNote.length > 0 && invMissing.length === 0,
  `欠けている要素: ${invMissing.join(' / ') || 'なし'} / パネル「${invZeroNote}」`);

// 0件パネルにも③の他の文言と同じ制約が掛かる（`smoke` の S-N35 の検査と同じ原則）。
// 「該当なし」を「使えない」と書き換えた瞬間に、成立する置換えを現場が捨てる
check('インバータの0件パネルで適合の可否を断定しない（「使用不可」「代替なし」など）',
  invZeroNote.length > 0 && !/使用不可|代替なし|容量不足|容量が足りな/.test(invZeroNote),
  (invZeroNote.match(/使用不可|代替なし|容量不足|容量が足りな/) || [])[0]);

/**
 * センサー側の0件パネル。文面は同じでも、0件になった理由は画面ごとに違う。
 *
 * 移設直後の文面は「（出力極性・配線本数の相違）は候補から除外しています」と、
 * その画面で起きたことを語る形だった。`emptyNote(m)` は基準機しか受け取らないので
 * アプリはそれを知らず、実測（`docs/sensor-empty-note-audit.md`）では候補0件16件のうち
 * 1件で偽・5件で何も説明しない文になっていた。文面を必要条件の言い方に変えたので、
 * **理由の違う3画面で同じ文面が出ること**を検査でも固定する。3件は実測の分類から取った。
 *
 *   IM5132（A・極性が実効）… 同じ `compatGroup`「PX角型」・同じ `threadSize`「角型」の
 *     GX-F8B / GX-F12B が居るが、どちらも NPN なので `polarityOK` が落とす。
 *     この画面だけを見て検査を書くと、移設直後の文面でも通ってしまう。
 *   9800-0159（B・系列が単独）… `compatKey`「PX-SEJリング」を持つのは自身だけで、
 *     `compatGroup` も持たない。極性・配線で落ちた候補は0件なので、
 *     移設直後の文面はこの画面で何も説明していなかった。
 *   GX-4M（C・ねじ径で落ちた）… `compatGroup`「PX円柱」を共有する19件は全部ねじ径違い。
 *     極性・配線を外しても1件も候補にならないので、移設直後の文面はここで偽だった。
 *
 * 見るのは3画面で同じ文面が出ることと、その文面が必要条件の言い方になっていること。
 * 「どの条件で外れたか」を画面ごとに言い分ける実装に戻したら、ここで落ちる。
 */
const SENSOR_EMPTY_PARTS = ['メーカー指定の後継品', '互換系列', '出力極性', '配線本数',
  'ものだけです', 'どの条件で外れたかはこの画面では判別できません'];
const sensorZeroScreens = [];
for (const [model, why] of [['IM5132', 'A:極性が実効'], ['9800-0159', 'B:系列が単独'], ['GX-4M', 'C:ねじ径で落ちた']]) {
  const cards = await standingCards('proximity', model);
  sensorZeroScreens.push({
    model, why, cards: cards.length, note: await emptyNoteText(),
    screen: (await page.textContent('#app')).replace(/\s+/g, ' '),
  });
}
for (const s of sensorZeroScreens) {
  const missing = SENSOR_EMPTY_PARTS.filter((p) => !s.note.includes(p));
  check(`近接スイッチの0件型式 ${s.model}（${s.why}）の③に、候補の必要条件を語る文面が出る`,
    s.cards === 0 && s.note.length > 0 && missing.length === 0,
    `候補 ${s.cards}件 / 欠けている要素: ${missing.join(' / ') || 'なし'} / パネル「${s.note || 'なし'}」`);
}

// 理由の違う3画面で文面が割れていないこと。1件ずつ見る検査では、
// 画面ごとに理由を言い分ける実装（アプリが知らないことを語る形）に戻っても気づけない
const noteSet = new Set(sensorZeroScreens.map((s) => s.note));
check('理由の違う3画面（A/B/C）で0件パネルの文面が同一（画面ごとに理由を言い分けない）',
  noteSet.size === 1 && sensorZeroScreens.every((s) => s.note.length > 0),
  [...noteSet].map((t) => `「${t}」`).join(' ≠ '));

/**
 * 「登録されていません」は0件画面のどこにも出さない。
 *
 * 実測では候補0件16件のうち11件で、互換系列を共有する型式が登録済みだった。
 * 判定で外れただけなのに「登録されていません」と書くと、データの欠落と読める。
 * この語は検索画面が「実在確認済みのデータが未登録です」の意味で使っている
 * （`src/core/app.mjs`）ので、意味が衝突する。
 *
 * 見出しだけでなく③の画面全体で見る。インバータの0件画面には同じ制約の検査が
 * すぐ上にあるので、ここではセンサー側の3画面を見る（同じ defect で2件落とさない）。
 */
const declaresUnregistered = sensorZeroScreens.filter((s) => s.screen.includes('登録されていません'));
check('センサーの0件画面（A/B/C の3件）のどこにも「登録されていません」と断定しない',
  sensorZeroScreens.length === 3 && sensorZeroScreens.every((s) => s.screen.length > 0)
  && declaresUnregistered.length === 0,
  declaresUnregistered.map((s) => s.model).join(' / '));

/**
 * サーボの0件画面は今回の対象外。文面が変わっていないことを見る。
 *
 * 全文一致にしないのは、代替シリーズ名が `data/servo.json` 由来（`Σ-Xシリーズ`）で、
 * データが増えたときに文面の検査がデータの検査に化けるため。代わりに、サーボ固有の
 * 3要素が残っていることと、**他カテゴリの文面が混ざっていないこと**を見る。
 * コアの既定文やセンサーの文面に差し替わる壊れ方は、この後半で落ちる。
 */
await gotoCategory('servo');
await search('SGDM');
await pickRow('SGDM / SGDH / SGDP / SGDJ / SGDD');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(200);
const servoZeroNote = await emptyNoteText();
const servoLeak = ['出力極性', '配線本数', '電源相数', '判定条件を満たす型式']
  .filter((p) => servoZeroNote.includes(p));
check('サーボの0件パネルが従来どおり（シリーズ単位の説明のままで、他カテゴリの文面が混ざらない）',
  (await page.$$('.card')).length === 0
  && servoZeroNote.includes('シリーズ単位のため、型式ごとの互換判定は行いません')
  && servoZeroNote.includes('メーカーが案内する代替は')
  && servoZeroNote.includes('個別型式を確定させたうえでメーカー選定資料で確認してください')
  && servoLeak.length === 0,
  servoLeak.length ? `他カテゴリの語が混ざった: ${servoLeak.join(' / ')}` : servoZeroNote);

/**
 * 型式ごとのレコード（D117）の0件パネル。シリーズの行の文は上で見ているので、ここは
 * 型式ごとのレコードに条件と組み合わせの注意が出ることを見る。
 *
 * 開くのは CACR-HR20BB だけ。SGDB-10ADG もここで見ていたが、三菱 MR-J3・MR-J4 に定格出力を持たせて
 * 候補が出るようになった（D120 追記7）。今の型式ごとのレコードで0件になるのは、定格出力を持たない
 * CACR-HR20BB だけ。SGDB-10ADG の画面は下の「窓の候補の注意書き」で見る。
 * 確認画面の型式名（`.model.big`）が開いた型式と一致することも条件にする。検索が
 * 曖昧一致や別の行に落ちると、別の画面の文を見て PASS するため。
 * シリーズの行の文（「シリーズ単位のため」）が出ないことも見る。`modelScope` の分岐が
 * 逆になる壊れ方は、文が出ること自体では落ちない。
 */
async function openServoResult(model) {
  await gotoCategory('servo');
  await search(model);
  await page.waitForSelector('.model.big');
  const shown = (await page.textContent('.model.big')).trim();
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForSelector('#app .card, #app .empty-note');
  return shown;
}
const cacrShown = await openServoResult('CACR-HR20BB');
const cacrCards = (await page.$$('.card')).length;
const cacrNote = await emptyNoteText();
check('サーボの型式ごとのレコード（CACR-HR20BB）の0件パネルに、候補にする条件（電圧クラスが同じ・電源の相数・定格出力が ±30%）と組み合わせの注意が出る（D117・D120 追記23）',
  cacrShown.includes('CACR-HR20BB') && cacrCards === 0
  && cacrNote.includes('電圧クラスが同じ') && cacrNote.includes('電源の相数（3相・単相）が食い違わず') && cacrNote.includes('定格出力が ±30%')
  && cacrNote.includes('アンプ・モータ・エンコーダ・指令インタフェースの組み合わせ')
  && !cacrNote.includes('シリーズ単位のため')
  && !['出力極性', '配線本数', '電源相数', '判定条件を満たす型式'].some((p) => cacrNote.includes(p)),
  `表示 ${cacrShown}・カード ${cacrCards}件: ${cacrNote || '(文なし)'}`);

/**
 * サーボの窓の候補の注意書き（D120 追記7）を、画面のカードで見る。判定の側は test-compat の 13 が全組を見る。
 *
 * 3つの基準機で、段の見出しの出方が違う。
 *   MR-J3-70A … 後継と窓の候補の両方があり、見出しで分かれる。後継のカードにだけ注意書きが無い
 *   MR-J4-10A … 後継を持たず、見出しが出ない。注意書きがカードに無いと、指定の代替かどうかが画面から読めない。
 *                候補は表の代替を逆に引いた MR-J3-10A・MR-J2S-10A・MR-J2-10A の3件で、向きの文も出る
 *   SGDB-10ADG … 別メーカーの候補だけが並ぶ。指令インタフェースが無いので「指令I/F」は ? で出る
 * 期待するカードは型式を書き下す（0枚のまま「全カードに出た」で通さないため）。
 * 並びは 後継 → 発売中 → 生産終了（D120 追記25）。`small` は定格出力が今の機種より小さい型式で、
 * 「容量不足に注意」がそのカードにだけ出る（D120 追記24）。
 */
const SERVO_NOTICE = 'メーカー指定の代替ではない候補';
const SERVO_SCREENS = [
  { model: 'MR-J3-70A', succ: 'MR-J4-70A', zones: 2, judged: ['MR-J4-60A', 'MR-J4-100A', 'SGDB-10ADG', 'MR-J2S-70A', 'MR-J2-70A', 'MR-J3-60A', 'MR-J2S-60A', 'MR-J2-60A', 'MR-J3-100A', 'MR-J2S-100A', 'MR-J2-100A'],
    small: ['MR-J4-60A', 'MR-J3-60A', 'MR-J2S-60A', 'MR-J2-60A'] },
  { model: 'MR-J4-10A', succ: null, zones: 1, judged: ['MR-J3-10A', 'MR-J2S-10A', 'MR-J2-10A'], small: [] },
  { model: 'SGDB-10ADG', succ: null, zones: 1, judged: ['MR-J4-70A', 'MR-J4-100A', 'MR-J4-60A', 'MR-J3-70A', 'MR-J2S-70A', 'MR-J2-70A', 'MR-J3-100A', 'MR-J2S-100A', 'MR-J2-100A', 'MR-J3-60A', 'MR-J2S-60A', 'MR-J2-60A'],
    small: ['MR-J4-70A', 'MR-J4-60A', 'MR-J3-70A', 'MR-J2S-70A', 'MR-J2-70A', 'MR-J3-60A', 'MR-J2S-60A', 'MR-J2-60A'] },
];
for (const { model, succ, zones, judged, small } of SERVO_SCREENS) {
  const shown = await openServoResult(model);
  const cards = await page.$$eval('.card', (els) => els.map((e) => ({
    model: e.querySelector('.model').textContent.trim(),
    succ: !!e.querySelector('.b-succ'),
    spec: e.querySelector('.primary-spec').textContent.trim(),
    badges: [...e.querySelectorAll('.badges .badge')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
    panels: [...e.querySelectorAll('.cmp')].map((p) => ({
      title: p.querySelector('b').textContent.trim(), body: p.querySelector('span').textContent.replace(/\s+/g, ' ').trim() })),
  })));
  const want = [...(succ ? [succ] : []), ...judged];
  const bad = cards.flatMap((c) => {
    const p = c.panels.find((x) => x.title === SERVO_NOTICE);
    const errs = [];
    if (c.succ !== (c.model === succ)) errs.push('後継の印が違う');
    if (c.model === succ ? !!p : !p) errs.push(p ? '後継に注意書きが出た' : '注意書きが無い');
    if (p && !['モータの組み合わせ', 'エンコーダ', 'ケーブル', 'パラメータ'].every((t) => p.body.includes(t))) errs.push(`文「${p.body}」`);
    if (c.panels.some((x) => x.title === '容量不足に注意') !== small.includes(c.model)) errs.push('「容量不足に注意」の有無が違う');
    if (c.panels.some((x) => ['交換可', '互換品です', '使用可', '使用できません', '使用不可'].some((w) => x.body.includes(w) || x.title.includes(w)))) errs.push('断定語が出た');
    if (c.spec === '―') errs.push('定格出力が ―');
    if (!c.badges.includes('? 取付方式')) errs.push(`取付方式の印「${c.badges.join('・')}」`);
    const unknown = [model, c.model].includes('SGDB-10ADG');
    if (!c.badges.includes(unknown ? '? 指令I/F' : '✓ 指令I/F')) errs.push(`指令I/F の印「${c.badges.join('・')}」`);
    return errs.map((e) => `${c.model}: ${e}`);
  });
  if (model === 'MR-J4-10A' && !cards[0]?.panels.some((p) => p.body.includes('MR-J3-10A の代替を MR-J4-10A とする向きだけ'))) bad.push('向きの文が無い');
  const gotZones = (await resultZones()).length;
  check(`サーボ ${model} の③で、${succ ? `後継 ${succ} が先頭に注意書きなしで、` : '後継が無く、'}窓の候補 ${judged.length} 枚の全部に「メーカー指定の代替ではない」が、定格出力の小さい ${small.length} 枚にだけ「容量不足に注意」が出る（D120 追記7・24・25）`,
    shown.includes(model) && cards.map((c) => c.model).join() === want.join() && gotZones === zones && bad.length === 0,
    `表示 ${shown} / 段 ${gotZones} / カード ${cards.map((c) => c.model).join(' ') || '(0枚)'} / ${bad.join(' / ')}`);
}

/* ---- 容量の取り違え防止（normLoose で同じ綴りになる型式） ---- */

/**
 * normLoose はハイフンと小数点を落とすため 1.5K-1 と 15K-1 が同じ綴りになる。
 * 確定させずに選ばせるだけでなく、選ぶための材料（容量）が実際に出ていること。
 * 識別材料は specDefs の宣言順で最初に値が割れたスペックなので、判定に使う
 * 定格出力電流ではなく適用モータ容量が出る。現場の保全員は銘板やモータ側から
 * 型式に入るため、8A / 60A より 1.5kW / 15kW のほうが即断できる。
 */
async function ambiguousRows() {
  // 一覧に落ちない壊れ方（黙って確定する）で既定の30秒待ちに任せると例外で止まるので、短く待って空で返す
  if (!(await page.waitForSelector('.gsearch .rows [data-act="pick"]', { timeout: 3000 }).then(() => true, () => false))) return [];
  return page.$$eval('.rows [data-act="pick"]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
}

/**
 * 上部の欄（D118）は選んでいるカテゴリに関わらず全カテゴリから探す。以下の検索の検査は、
 * 型式のカテゴリとは別のカテゴリを選んだまま上部の欄に入れて、カテゴリの中の欄だった
 * ころと同じこと（確定させない・見分ける材料が出る・直行する）が守られるかを見る。
 * 型式のカテゴリを選んでから入れると、全カテゴリから探していなくても通ってしまう。
 */
const invLabel = catLabels.find((c) => c.id === 'inverter')?.label;
// FR-A200E・FR-Z200 は容量の欄が資料に無く、形名から取った容量（D120 追記30）だけが見分ける材料になる
for (const q of ['FR-E820-15K-1', 'FR-E820-1.5K-1', 'FR-A220E-15K', 'FR-A240E-1.5K', 'FR-Z220-1.5K']) {
  await gotoCategory('contactor');
  await search(q);
  const rows = await ambiguousRows();
  const text = (await page.textContent('#app')).replace(/\s+/g, ' ');
  check(`電磁接触器を選んだまま上部の欄に「${q}」を入れても確定させず、インバータの名前を付けて選ばせる`,
    text.includes('取り違え') && rows.length >= 2 && (await page.$('.model.big')) === null && !!invLabel
      && rows.every((t) => t.startsWith(`${invLabel}｜`)), `候補 ${rows.length}件: ${rows.join(' | ')}`);
  check(`「${q}」の候補に 1.5kW と 15kW が併記される`,
    rows.some((t) => t.includes('1.5kW')) && rows.some((t) => t.includes('15kW')), rows.join(' | '));
  check(`「${q}」で何倍違うのかを警告に書く`, text.includes('10倍違います'), text.slice(0, 200));
  // 判定に使う主スペックは定格出力電流のまま。識別材料だけを容量にしている
  check(`「${q}」の識別材料が電流ではなく容量で出る`,
    rows.length >= 2 && rows.every((t) => t.includes('適用モータ容量')) && !rows.some((t) => /\d+A\b/.test(t)), rows.join(' | ') || '一覧が無い');
  check(`「${q}」に完全一致する候補へバッジが付き、先頭に出る`,
    !!rows[0] && rows[0].includes('入力と完全一致') && rows[0].includes(q), rows[0] || '一覧が無い');
}

// 小数点を省いた入力は 15K と完全一致するが、それを根拠に確定させてはいけない
await gotoCategory('contactor');
await search('FRE82015K1');
const dotless = await ambiguousRows();
check('小数点を省いた入力でも確定させず両方を見せる（電磁接触器を選んだまま上部の欄で）',
  dotless.length >= 2 && dotless.some((t) => t.includes('1.5kW')) && dotless.some((t) => t.includes('15kW'))
    && (await page.$('.model.big')) === null,
  dotless.join(' | '));

/* ---- 小数点の違う型式の②を確認なしで開かない（D120 追記34） ---- */

/**
 * 1件しか当たらなくても、小数点まで含めた綴り（O と 0 は同じとみなす）が入力と合わなければ②へ直行せず、
 * 一覧に「入力と小数点の位置が違う」を添えて選ばせる。以前は件数だけで決めていたので、FR-V520-75K で
 * FR-V520-7.5K（10倍違う容量）の②が確認なしで開いた。
 *
 * 入力の前提（その型式が登録にあるか・無いか）は data から確かめ、崩れていたら NG にする。
 * 例えば L なしの FR-V520-75K が登録されると、この入力は綴りの合う型式に直行するのが正しくなり、
 * 検査が見ている「綴りの合う型式が無い」経路を通らなくなる。
 */
const smokeModels = new Set(allConfirmed.map((d) => d.model));
/** 一覧の行の型式と添え書き（`.row-why`）を読む。一覧に落ちない壊れ方では短く待って空で返す */
async function whyRows() {
  if (!(await page.waitForSelector('.gsearch .rows [data-act="pick"]', { timeout: 3000 }).then(() => true, () => false))) return [];
  return page.$$eval('.gsearch .rows [data-act="pick"]', (els) => els.map((e) => ({
    id: e.dataset.v,
    model: e.querySelector('.row-main .mono')?.textContent.trim() || '',
    why: e.querySelector('.row-why')?.textContent.replace(/\s+/g, ' ').trim() || '',
  })));
}

await gotoCategory('contactor');
await search('FR-V520-75K');
const v520 = await whyRows();
const v520Text = (await gsearchText()).replace(/\s+/g, ' ');
const v520Pre = !smokeModels.has('FR-V520-75K') && smokeModels.has('FR-V520-7.5K') && smokeModels.has('FR-V520L-75K');
check('「FR-V520-75K」（L なしの 75K は未登録）で FR-V520-7.5K の②を確認なしで開かず、「入力と小数点の位置が違う」を添えた一覧に出す',
  v520Pre && (await page.$('.model.big')) === null
    && v520.some((r) => r.model === 'FR-V520-7.5K' && r.why === '入力と小数点の位置が違う')
    && v520Text.includes('入力と綴り（小数点の位置まで）が合う型式は登録にありません'),
  `前提 ${v520Pre} / ${v520.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い'} / ${v520Text.slice(0, 160)}`);
check('「FR-V520-75K」の一覧に、英字が1文字だけ多い FR-V520L-75K を「入力より英字が1文字多い」を添えて足し（確定はさせない）、件数の文は「入力に近い綴りの型式」と言う',
  v520Pre && (await page.$('.model.big')) === null
    && v520.some((r) => r.model === 'FR-V520L-75K' && r.why === '入力より英字が1文字多い')
    && v520Text.includes('入力より英字が1文字多い型式')
    // L の有無はハイフン・小数点を落としても同じ綴りにならないので、件数の文で「同じ綴りに読める」と言わない
    && v520Text.includes(`入力に近い綴りの型式が ${v520.length} 件あります`) && !v520Text.includes('同じ綴りに読める'),
  v520.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い');
// 一覧から選べば、選んだ型式の②に着く（一覧に出すだけで行き止まりにしていない）
const v520L = v520.find((r) => r.model === 'FR-V520L-75K');
if (v520L) await page.click(`.gsearch .rows [data-act="pick"][data-v="${v520L.id}"]`);
const v520Pick = await jumpsToConfirm();
check('「FR-V520-75K」の一覧で FR-V520L-75K を選ぶと、その②に着く', !!v520L && v520Pick.model === 'FR-V520L-75K', `型式=${v520Pick.model}`);

// 小数点を省いた入力も、当たるのが1件でも一覧に出す。打った人が I-210.31 のつもりかをアプリは知らない
await gotoCategory('contactor');
await search('I21031');
const dotRows = await whyRows();
const dotTarget = dotRows.find((r) => r.model === 'I-210.31');
check('小数点を省いた「I21031」は I-210.31 の②を確認なしで開かず、「入力と小数点の位置が違う」を添えた一覧に出す（電磁接触器を選んだまま上部の欄で）',
  smokeModels.has('I-210.31') && (await page.$('.model.big')) === null && dotTarget?.why === '入力と小数点の位置が違う',
  dotRows.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い');
// ドットを省いても引けること（うろ覚え入力の曖昧一致）は維持する。一覧から選べば I-210.31 の②に着く
if (dotTarget) await page.click(`.gsearch .rows [data-act="pick"][data-v="${dotTarget.id}"]`);
const dotJump = await jumpsToConfirm();
check('ドットを省いた「I21031」の一覧から I-210.31 を選ぶと、その②に着く（曖昧一致の維持）',
  dotJump.model === 'I-210.31', `型式=${dotJump.model}`);

// 一部一致の1件も、綴りが合わないので確定させない。入力は data で一部一致がちょうど1件で、綴りの合う型式が無いものを選ぶ
const PART_Q = 'FR-V520L-7';
const partHits = allConfirmed.filter((d) => smokeNormLoose(d.model).includes(smokeNormLoose(PART_Q)));
await gotoCategory('contactor');
await search(PART_Q);
const partRows = await whyRows();
check(`一部一致が1件だけの「${PART_Q}」（data で数えて ${partHits.length} 件・${partHits.map((d) => d.model).join('')}）でも②へ直行せず一覧で選ばせ、綴りが合わないことを言う`,
  partHits.length === 1 && expectedHits(PART_Q) === 1 && !smokeModels.has(PART_Q)
    && (await page.$('.model.big')) === null && partRows.length === 1 && partRows[0].model === partHits[0].model
    && (await gsearchText()).includes('入力と綴り（小数点の位置まで）が合う型式は登録にありません'),
  partRows.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い');

// 一覧の並びは、綴りが入力と合う → 小数点の位置違い → 英字が1文字多い の順（kindRank）。some では並びの崩れを見逃すので、
// 行の位置で確かめる。3種類が1つの一覧にそろう入力は無い（綴りの合う型式があると英字1文字多い型式は足さない）ので、2つの入力で見る
const v520Dec = v520.findIndex((r) => r.why === '入力と小数点の位置が違う');
const v520Ext = v520.findIndex((r) => r.why === '入力より英字が1文字多い');
const v520LastDec = v520.map((r) => r.why).lastIndexOf('入力と小数点の位置が違う');
check('「FR-V520-75K」の一覧で、小数点の位置が違う行がすべて、英字が1文字多い行より前に並ぶ',
  v520Dec >= 0 && v520Ext >= 0 && v520LastDec < v520Ext
    && v520.slice(v520Ext).every((r) => r.why === '入力より英字が1文字多い'),
  v520.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い');

// 綴りの合う型式があるときは、英字が1文字多い型式を足さない（FR-E820S-1.5K-1 は登録にあるが出さない）。並びは 綴りが合う → 小数点違い
const E820_Q = 'FR-E820-1.5K-1';
await gotoCategory('contactor');
await search(E820_Q);
const e820 = await whyRows();
const e820Pre = ['FR-E820-1.5K-1', 'FR-E820-15K-1', 'FR-E820S-1.5K-1'].every((m) => smokeModels.has(m));
check(`綴りの合う型式がある「${E820_Q}」では、英字が1文字多い FR-E820S-1.5K-1（登録あり）を一覧に足さず、綴りの合う行が先頭で、その後に小数点の位置が違う FR-E820-15K-1 が並ぶ`,
  e820Pre && e820.length === 2 && e820[0].model === E820_Q && e820[0].why === ''
    && e820[1].model === 'FR-E820-15K-1' && e820[1].why === '入力と小数点の位置が違う'
    && !e820.some((r) => r.why === '入力より英字が1文字多い') && !(await gsearchText()).includes('登録にありません'),
  `前提 ${e820Pre} / ${e820.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い'}`);

/*
 * 短い入力では英字が1文字多い型式を足さない（D120 追記43。依頼者「SC を打っても SLC が出ないようにして下さい」）。
 * 下限の両側を1つずつ見る。足さない側は「SC」（記号を除いて2文字）、足す側は追記34 の例「FR-V520-75K」（9文字）。
 *
 * 「SC」は一部一致が20件を超えて一覧が切られるので、行に SLC が無いことだけでは、足したうえで切られた場合と
 * 見分けられない。件数の文の総数が一部一致だけの数（data で数える。英字1文字多いを含めない）と合うことも見る。
 * 前提（SLC が登録にあり、SC から英字1文字多い綴りで、SC と綴りの合う型式が無い）は data で確かめ、崩れたら NG にする。
 * 前提が崩れると、この入力では足さない理由が長さ以外になり、下限を見ていない検査になる。
 */
const SHORT_Q = 'SC';
const shortSpell = smokeNormSpelling(SHORT_Q);
const shortPartial = allConfirmed.filter((d) => smokeNormLoose(d.model).includes(smokeNormLoose(SHORT_Q)));
const shortPre = smokeModels.has('SLC') && smokeNormSpelling('SLC').replace('l', '') === shortSpell
  && !allConfirmed.some((d) => smokeNormSpelling(d.model) === shortSpell) && shortPartial.length > 0
  && !shortPartial.some((d) => d.model === 'SLC');
await gotoCategory('contactor');
await search(SHORT_Q);
const shortRows = await whyRows();
const shortText = (await gsearchText()).replace(/\s+/g, ' ');
check(`記号を除いて2文字の「${SHORT_Q}」では、英字が1文字多い SLC（登録あり）を一覧に足さない（件数の文は一部一致だけの ${shortPartial.length} 件で、「入力より英字が1文字多い」の行も見出しも出さない）`,
  shortPre && !shortRows.some((r) => r.model === 'SLC' || r.why === '入力より英字が1文字多い')
    && shortText.includes(`入力を型式名に含む型式が ${shortPartial.length} 件あります`)
    && !shortText.includes('入力より英字が1文字多い型式'),
  `前提 ${shortPre} / 一覧 ${shortRows.length}行 / 文: ${shortText.slice(0, 160)}`);
// 足す側。上の「FR-V520-75K」の検査と同じ一覧を、下限の側から名前で言う（下限を上げすぎて 9文字で足さなくなると落ちる）
check(`記号を除いて${smokeNormLoose('FR-V520-75K').length}文字の「FR-V520-75K」では、英字が1文字多い FR-V520L-75K を一覧に足す（短い入力で足さない下限より長い）`,
  v520Pre && v520.some((r) => r.model === 'FR-V520L-75K' && r.why === '入力より英字が1文字多い'),
  v520.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い');

/*
 * 下限そのもの（4）を固定する。上の2つは 2文字と9文字なので、下限を 3〜9 のどれに変えても通る。
 * 3文字の「S65」は足さず、4文字の「S125」は足すことを見る。値を変えるなら、依頼者の確認を受けてここを直す。
 *
 * どちらも、英字が1文字多い型式が登録にあり（S-N65 など・S-N125）、入力と綴りの合う型式が無く、一部一致が
 * 足す型式の他に無い入力を選んだ。一部一致が多いと一覧が20行で切られ、足したかどうかが行に出ないため。
 * 前提は data で数え、崩れたら NG にする（足さない理由が長さ以外になると、下限を見ていない検査になる）。
 * 足す型式の数え方は expectedHits と同じく「英字を1文字除くと入力と同じ綴り」を素直に書く（アプリの関数を使わない）。
 */
function extraLetterModels(q) {
  const s = smokeNormSpelling(q);
  return allConfirmed.filter((d) => {
    const m = smokeNormSpelling(d.model);
    return m.length === s.length + 1 && [...m].some((c, i) => /[a-z]/.test(c) && m.slice(0, i) + m.slice(i + 1) === s);
  }).map((d) => d.model);
}
for (const [q, len, shouldAdd] of [['S65', 3, false], ['S125', 4, true]]) {
  const extras = extraLetterModels(q);
  const partial = allConfirmed.filter((d) => smokeNormLoose(d.model).includes(smokeNormLoose(q)) && !extras.includes(d.model));
  const pre = smokeNormLoose(q).length === len && extras.length > 0 && partial.length === 0
    && !allConfirmed.some((d) => smokeNormSpelling(d.model) === smokeNormSpelling(q));
  await gotoCategory('contactor');
  await search(q);
  const rows = await whyRows();
  const added = rows.filter((r) => extras.includes(r.model) && r.why === '入力より英字が1文字多い');
  check(shouldAdd
    ? `記号を除いて${len}文字の「${q}」（下限ちょうど）では、英字が1文字多い ${extras.join('・')}（登録あり）を一覧に足し、②へは直行しない`
    : `記号を除いて${len}文字の「${q}」（下限より1文字短い）では、英字が1文字多い ${extras.join('・')}（登録あり）を一覧に足さない`,
  pre && (shouldAdd
    ? added.length === extras.length && rows.length === extras.length && (await page.$('.model.big')) === null
    : !rows.some((r) => extras.includes(r.model) || r.why === '入力より英字が1文字多い')),
  `前提 ${pre}（足す型式 ${extras.join(',') || '無し'}・一部一致 ${partial.length}件） / ${rows.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い'}`);
}

// 一部一致で小数点の位置も違う1件（「FR-V520-75」→ FR-V520-7.5K）は、その旨を行に添え、見出しは「入力を型式名に含む型式」
const PDEC_Q = 'FR-V520-75';
const pdecHits = allConfirmed.filter((d) => smokeNormLoose(d.model).includes(smokeNormLoose(PDEC_Q)));
await gotoCategory('contactor');
await search(PDEC_Q);
const pdec = await whyRows();
const pdecText = (await gsearchText()).replace(/\s+/g, ' ');
check(`「${PDEC_Q}」（data で数えて一部一致 ${pdecHits.length} 件）は FR-V520-7.5K の②を開かず、行に「入力を一部に含み、小数点の位置が違う」を添え、見出しは「入力を型式名に含む型式が 1 件」`,
  pdecHits.length === 1 && pdecHits[0].model === 'FR-V520-7.5K' && (await page.$('.model.big')) === null
    && pdec.length === 1 && pdec[0].model === 'FR-V520-7.5K' && pdec[0].why === '入力を一部に含み、小数点の位置が違う'
    && pdecText.includes('入力を型式名に含む型式が 1 件あります') && !pdecText.includes('同じ綴りに読める'),
  `${pdec.map((r) => `${r.model}［${r.why}］`).join(' | ') || '一覧が無い'} / ${pdecText.slice(0, 160)}`);

// シリーズ単位のレコードへの一部一致（「SGDM」）は、入力が登録に無いかのように「登録にありません」と言わない
await gotoCategory('contactor');
await search('SGDM');
await whyRows();
const sgdmText = (await gsearchText()).replace(/\s+/g, ' ');
check('「SGDM」（シリーズ単位のレコードへの一部一致の1件）の一覧で、「登録にありません」と言わず、シリーズ単位の記載は型式を1つに決めないので確定させないと言う',
  (await page.$('.model.big')) === null && !sgdmText.includes('登録にありません')
    && sgdmText.includes('シリーズ単位の記載は型式を1つに決めない') && sgdmText.includes('入力を型式名に含む型式が 1 件あります'),
  sgdmText.slice(0, 200));

// 綴りが小数点まで合う型式は、今までどおり②へ直行する（小数点の位置違いの相手が無い型式で見る）
const sameJumps = [];
for (const q of ['FR-V520-7.5K', 'FR-V520L-75K', 'I-210.31']) {
  await gotoCategory('contactor');
  await search(q);
  sameJumps.push({ q, n: expectedHits(q), ...(await jumpsToConfirm()) });
}
check('綴りが小数点まで合う FR-V520-7.5K・FR-V520L-75K・I-210.31 は、今までどおりそれぞれの②に直行する（data で数えて型式名の一致が各1件）',
  sameJumps.every((r) => r.n === 1 && r.model === r.q && r.ambiguous === 0),
  sameJumps.map((r) => `${r.q}→${r.model}（一致 ${r.n}件・曖昧一致 ${r.ambiguous}件）`).join(' / '));

/* ---- O（英字）と 0（数字）の読み違い（normLoose だけで同一視する） ---- */

/**
 * 銘板の O をゼロで打っても引けること。
 *
 * MS3749-A-O25 は3セグメント目の1桁目が英字 O で、現場がゼロで打つと以前は
 * 完全一致・部分一致とも0件（＝「見つかりませんでした」）になっていた。
 * 同一視は候補を「集める」normLoose にだけ入れてあるので、期待するのは
 * 曖昧一致リストではなく②への直行。曖昧一致リストに落ちるようなら、
 * 同一視で新しい衝突が生まれている（その場合 verify-data の検査13 も落ちる）。
 */
async function jumpsToConfirm() {
  // 引けなくなる壊れ方（0件で①に留まる）は待っても②が来ないので、待ち切りを
  // 短くして NG として報告する。既定の30秒待ちに任せると例外で落ち、
  // どの検査が何を見て落ちたのかが出力に残らない
  const reached = await page.waitForSelector('.model.big', { timeout: 3000 }).then(() => true, () => false);
  return {
    model: reached ? (await page.textContent('.model.big')).replace(/\s+/g, ' ').trim() : '（②へ進んでいない）',
    ambiguous: (await page.$$('.rows [data-act="pick"]')).length,
  };
}

for (const q of ['MS3749-A-025', 'MS3749-A-O25']) {
  await gotoCategory('contactor');
  await search(q);
  const r = await jumpsToConfirm();
  check(`電磁接触器を選んだまま上部の欄に「${q}」を入れると、絶縁変換器の MS3749-A-O25 の②に直行する`,
    r.model.includes('MS3749-A-O25') && r.ambiguous === 0,
    `型式=${r.model} / 曖昧一致 ${r.ambiguous}件`);
}

// 特定カテゴリの細工ではなく正規化そのものの変更であること（他カテゴリでも効く）
await gotoCategory('insulation');
await search('06H200');
const ifm = await jumpsToConfirm();
check('絶縁変換器を選んだまま上部の欄に「06H200」を入れると、フォトスイッチの O6H200 の②に直行する（他カテゴリでも効く）',
  ifm.model.includes('O6H200') && ifm.ambiguous === 0,
  `型式=${ifm.model} / 曖昧一致 ${ifm.ambiguous}件`);

// 打ち切りの途中でサジェストが消えないこと（0件だと候補ごと見えなくなる）
await gotoCategory('contactor');
await page.fill('#q', 'MS3749-A-0');
await page.dispatchEvent('#q', 'input');
await page.waitForTimeout(60);
const isoLabel = catLabels.find((c) => c.id === 'insulation')?.label;
const zeroSug = await page.$$eval('#sug [data-act="pick"]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
check('入力途中の「MS3749-A-0」でサジェストが0件にならない（電磁接触器を選んだまま上部の欄で。行頭に絶縁変換器の名前）',
  zeroSug.length > 0 && zeroSug.some((t) => t.startsWith(`${isoLabel}｜MS3749-A-O25`)),
  `サジェスト ${zeroSug.length}件: ${zeroSug.join(' | ')}`);

// サジェストと Enter の母集団が一致していること（メーカー絞り込みに引きずられない）
await gotoCategory('contactor');
await page.click('[data-act="browse"]');
await page.click('[data-act="maker"][data-v="パナソニック"]');
await page.fill('#q', 'S-N10');
await page.dispatchEvent('#q', 'input');
await page.waitForTimeout(60);
const sugModels = await page.$$eval('#sug [data-act="pick"]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
check('メーカー絞り込み中でも上部の欄のサジェストが絞り込みを効かせない（S-N10・SN10 の両方が電磁接触器の名前付きで出る）',
  sugModels.some((t) => t.startsWith(`${contactorLabel}｜S-N10`)) && sugModels.some((t) => t.startsWith(`${contactorLabel}｜SN10`)),
  sugModels.join(' | '));
// 同じ絞り込みのまま Enter（lookup）も、パナソニック以外の S-N10 を落とさない（母集団がサジェストと同じ）
await page.click('[data-act="search"]');
await page.waitForTimeout(120);
const enterRows = await labeledRows('.gsearch .rows [data-act="pick"]');
check('メーカー絞り込み中でも上部の欄の Enter が絞り込みを効かせない（S-N10・SN10 の両方を電磁接触器の名前付きで選ばせる）',
  (await page.$('.model.big')) === null
    && ['S-N10', 'SN10'].every((m) => enterRows.some((r) => catLabels[r.cat]?.id === 'contactor' && r.rest.startsWith(m))),
  enterRows.map((r) => r.text).join(' | ') || '一覧が無い');

/* ---- 三菱 MS-K・MS-N の旧形（docs/design-mitsubishi-legacy-magnets.md 10章） ---- */

/**
 * **設備リストの表記のまま引けること（検査4）と、KP の付かない型式で KP の画面に黙って着かないこと（検査5）。**
 *
 * 検索は1件だけ当たると確定して②へ直行する（設計 1章の F4）。「TH-K60」を部分一致で引くと
 * TH-K60KP にも当たるので、TH-K60 のレコードが無ければ黙って TH-K60KP（2E）の②に着く。
 * 期待するのは曖昧一致リストではなく、打った型式そのものの②。
 * 型式名は `.model.big` の全文で比べる（含むかで見ると TH-K60 と TH-K60KP を見分けられない）。
 */
const LEGACY_CAT = {
  'S-K65': 'contactor', 'S-N11': 'contactor', 'TH-K60': 'thermal', 'TH-K60KP': 'thermal',
  'TH-N60KP': 'thermal', 'TH-N20KP': 'thermal', 'TH-N20TAKP': 'thermal', 'TH-N20TA': 'thermal',
  'TH-N20': 'thermal', 'TH-N60': 'thermal', 'TH-N60TA': 'thermal',
};
async function legacyJump(q) {
  // 上部の欄は全カテゴリから探すので、型式のカテゴリ（LEGACY_CAT）とは別のカテゴリを選んだまま入れる（D118）。
  // KP の付く型式に黙って着かないことが、カテゴリを先に選ばなくても守られるかを見る。
  // 別のカテゴリには接触器とサーマルを互いに使う（TH-K60 を接触器から、S-K65 をサーマルから引く）
  await gotoCategory(LEGACY_CAT[q] === 'contactor' ? 'thermal' : 'contactor');
  await search(q);
  return jumpsToConfirm();
}
const listJumps = [];
for (const q of ['S-K65', 'S-N11', 'TH-K60KP', 'TH-N20KP', 'TH-N20TAKP']) listJumps.push({ q, ...(await legacyJump(q)) });
check('設備リストの表記 S-K65・S-N11・TH-K60KP・TH-N20KP・TH-N20TAKP を別のカテゴリを選んだまま上部の欄で検索すると、それぞれの②に直行する',
  listJumps.every((r) => r.model === r.q && r.ambiguous === 0),
  listJumps.map((r) => `${r.q}→${r.model}（曖昧一致 ${r.ambiguous}件）`).join(' / '));
const baseJumps = [];
for (const q of ['TH-K60', 'TH-N20TA']) baseJumps.push({ q, ...(await legacyJump(q)) });
check('TH-K60・TH-N20TA を別のカテゴリを選んだまま上部の欄で検索すると、KP の付いた型式ではなく、それぞれの②に直行する',
  baseJumps.every((r) => r.model === r.q && r.ambiguous === 0),
  baseJumps.map((r) => `${r.q}→${r.model}（曖昧一致 ${r.ambiguous}件）`).join(' / '));

/**
 * **S-K65 の後継（検査7）と、2段の後継（TH-K60）。**
 *
 * S-K65 の後継は旧機種情報の表の S-T65（D120 追記3）。以前の S-N65（生産終了）を③に出すと、買えない型式を
 * 勧めることになるので、S-N65 に戻したらここで落とす。
 * S-K65 は定格を持たない（メーカー資料で確かめていない）ので、窓の候補は出ない。
 * 出典の無い定格を足すと、窓で拾った候補が③に並び、この検査が落ちる。
 *
 * 2段の後継の見え方は、S-K65 が1段になったので TH-K60（TH-K60 → TH-N60 → TH-T65。同じく定格なし）で見る。
 * 2段目は③に出さない（`gate` の後継バイパスは1段目だけ。設計 4章で選ばなかった案）。
 */
async function legacyChain(q) {
  await legacyJump(q);
  const chain = (await page.textContent('.cmp-info > span')).replace(/\s+/g, ' ').trim();
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForSelector('.result-head');
  const cards = await page.$$eval('.card', (els) => els.map((e) => ({
    model: e.querySelector('.model').textContent.trim(),
    succ: !!e.querySelector('.badge.b-succ'),
  })));
  return { chain, cards, text: `欄: ${chain} / ③: ${cards.map((c) => `${c.model}${c.succ ? '（後継）' : ''}`).join(', ') || '0件'}` };
}
const sk65 = await legacyChain('S-K65');
check('S-K65 の②の後継品の欄が S-K65 → S-T65 で、③はメーカー指定の後継品 S-T65 の1件だけ（生産終了の S-N65 は出さない）',
  sk65.chain === 'S-K65 → S-T65'
  && sk65.cards.length === 1 && sk65.cards[0].model === 'S-T65' && sk65.cards[0].succ, sk65.text);
const thk60 = await legacyChain('TH-K60');
check('TH-K60 の②の後継品の欄が TH-K60 → TH-N60 → TH-T65 で、③はメーカー指定の後継品 TH-N60 の1件だけ（2段目は③に出さない）',
  thk60.chain === 'TH-K60 → TH-N60 → TH-T65'
  && thk60.cards.length === 1 && thk60.cards[0].model === 'TH-N60' && thk60.cards[0].succ, thk60.text);

/**
 * **KP の3型式の後継は三菱の生産終了品（代替機種）の表どおりで、③はその1件だけ（検査8。D121）。**
 *
 * 以前は「KP の後継は資料に無い」ので③は全段0件だった（設計 3-1）。生産終了品（代替機種）の表（S11）に
 * KP の行が1件ずつ載っていたので、依頼者の決定（2026-12-17）で後継を付けた（設計 18章）。
 * 整定範囲は今も資料で確かめていないので、判定による候補は出ない。推測の整定範囲を足すと③に
 * 候補が並び、ここで落ちる（以前の検査8 が止めていた壊れ方を引き続き止める）。
 * ②の注記には、表の受注終了日・生産終了日と、TH-N20KP・TH-N20TAKP の行だけにある補足
 * 「TH-T形とS-N形を組合せて電磁開閉器とすることはできません」が出ることも見る。補足の無い TH-N60KP に
 * 補足を書くと、表に無いことを画面が言うので落とす。
 */
const KP_SUCC = [['TH-N20KP', 'TH-T25KP', true], ['TH-N20TAKP', 'TH-T50KP', true], ['TH-N60KP', 'TH-T65KP', false]];
const KP_HOSOKU = 'TH-T形とS-N形を組合せて電磁開閉器とすることはできません';
const kpSucc = [];
for (const [q, succ, hosoku] of KP_SUCC) {
  await legacyJump(q);
  const note = await confirmNote();
  const chain = (await page.textContent('.cmp-info > span')).replace(/\s+/g, ' ').trim();
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForSelector('.result-head');
  const cards = await page.$$eval('.card', (els) => els.map((e) => ({
    model: e.querySelector('.model').textContent.trim(),
    succ: !!e.querySelector('.badge.b-succ'),
  })));
  kpSucc.push({ q, succ, hosoku, note, chain, cards, head: (await page.textContent('.result-head .mono')).trim() });
}
check('TH-N20KP・TH-N20TAKP・TH-N60KP の後継品の欄が生産終了品（代替機種）の表の代替品（TH-T25KP・TH-T50KP・TH-T65KP）を指し、③はメーカー指定の後継品の1件だけ',
  kpSucc.every((r) => r.head === r.q && r.chain === `${r.q} → ${r.succ}`
    && r.cards.length === 1 && r.cards[0].model === r.succ && r.cards[0].succ),
  kpSucc.map((r) => `${r.q}: 欄 ${r.chain} / ③ ${r.cards.map((c) => `${c.model}${c.succ ? '（後継）' : ''}`).join(', ') || '0件'}`).join(' / '));
check('KP の3型式の②の注記が受注終了日 2017/01/31・生産終了日 2017/02/28 を言い、表の補足は補足のある TH-N20KP・TH-N20TAKP にだけ出る',
  kpSucc.every((r) => r.note.includes('受注終了日は 2017/01/31、生産終了日は 2017/02/28')
    && r.note.includes(KP_HOSOKU) === r.hosoku
    && !r.note.includes('という記載から読んだもの')),
  kpSucc.map((r) => `${r.q}: ${r.note || '注記なし'}`).join(' / '));

/** ②の note 枠（`.note`）の全文。枠が無ければ空文字 */
async function confirmNote() {
  const el = await page.$('#app .note');
  return el ? (await el.textContent()).replace(/\s+/g, ' ').trim() : '';
}

/**
 * **TH-N20TAKP の②の注記（検査9）。** 設備リストで S-N25 と組になっている TH-N20TAKP を、
 * 「TH-N20TA の代替は TH-T50」とだけ読んで手配すると、TH-T50 は S-T25 に付かない（設計 7章）。
 * その筋道を断つ3つの事実（S-N25 に組めるのは 22A、TH-T50 の取付先に S-T25 が無い、
 * 置き換え先が資料から決まらない）が同じ枠にあることを見る。1文でも消すと落ちる。
 */
await legacyJump('TH-N20TAKP');
const takpNote = await confirmNote();
check('TH-N20TAKP の②の注記が、S-N25 に組めるヒータ呼びが 22A であること、TH-T50 の取付先に S-T25 が無いこと、置き換え先が資料から決まらないことを言う',
  takpNote.includes('S-N25 に組めるのは 22A')
  && takpNote.includes('取付先が S-T35・S-T50 で、S-N25 の代替 S-T25 は入っていない')
  && takpNote.includes('組み合わせるサーマルは、メーカー資料からは決まらない'),
  `注記: ${takpNote || '無い'}`);

/**
 * **S-K65 の②の注記（検査10）。** K シリーズ専用の補助接点ユニット（UA-AX2140 など）は代替品が無い
 * （セールスとサービス 009 の原文）。後継に替えるとユニットを流用できないことは、同じ交換の手順の中の事実（設計 8章）。
 */
await legacyJump('S-K65');
const sk65Note = await confirmNote();
check('S-K65 の②の注記が、K シリーズ専用のオプションユニットに代替品が無いことを言う',
  sk65Note.includes('K シリーズ専用のオプションユニット') && sk65Note.includes('代替品がありませんので注意願います'),
  `注記: ${sk65Note || '無い'}`);

/**
 * **旧形は外形寸法を持たない（検査11）。** 寸法はメーカー資料で確かめていない（設計 3-1）。
 * data にキーごと無いことと、②が外形図を描かず断りを出すことの両方を見る。
 * 推定の寸法を足すと data の側で落ち、`evidence.dims` を verified にすると画面の側で落ちる。
 * 型式の一覧は `tools/schema-map.mjs` の宣言から取る（ここに並べ直すと一覧が二重になる）。
 */
const { MITSUBISHI_LEGACY_MODELS } = await import('./schema-map.mjs');
const legacyData = [
  ...ctData,
  ...JSON.parse(readCtData(join(ROOT, 'data', 'thermal.json'), 'utf8')),
].filter((d) => MITSUBISHI_LEGACY_MODELS.includes(d.model) && d.maker === '三菱電機');
const legacyDims = [];
for (const model of MITSUBISHI_LEGACY_MODELS) {
  const rec = legacyData.find((d) => d.model === model);
  await legacyJump(model);
  legacyDims.push({
    model,
    inData: !!rec,
    keys: rec ? ['dims', 'holes'].filter((k) => k in rec) : [],
    svg: (await page.$('#app svg')) !== null,
    none: (await page.$('#app .dim-none')) !== null,
  });
}
check(`新しく登録した旧形 ${legacyDims.filter((r) => r.inData).length} 件は dims をキーごと持たず、②で外形図を描かない`,
  legacyDims.length > 0 && legacyDims.every((r) => r.inData && !r.keys.length && !r.svg && r.none),
  legacyDims.filter((r) => !r.inData || r.keys.length || r.svg || !r.none)
    .map((r) => `${r.model}: data ${r.inData ? 'あり' : '無し'} / キー ${r.keys.join(',') || '―'} / 図 ${r.svg ? 'あり' : '無し'}`).join(' / '));

/**
 * **KP の3型式の注記が、母体の型式で検索するよう案内し、その案内が実際に当たること（D75）。**
 *
 * KP の型式の③は後継の1件だけで、整定範囲の近い候補は出ない（検査8）。整定範囲で比べた候補を見たい人は、
 * ②の注記の最後の1文で母体の画面へ向かう（D75。後継を付けた D121 のあとも残した。設計 18-3）。
 * 文があることに加えて、案内どおりに母体を打つと母体の②に直行し（KP の付いた型式や曖昧一致リストに
 * 落ちない）、その後継が文の名乗る代替であることまで見る。母体の後継が変われば文が嘘になるので落とす。
 * 案内の文の型式名は、文を書いた依頼者の決定（設計 D75）のとおりにここで持つ。
 */
const KP_PARENTS = [['TH-N20KP', 'TH-N20', 'TH-T25'], ['TH-N20TAKP', 'TH-N20TA', 'TH-T50'], ['TH-N60KP', 'TH-N60', 'TH-T65']];
const kpGuide = [];
for (const [kp, parent, succ] of KP_PARENTS) {
  await legacyJump(kp);
  const note = await confirmNote();
  const jump = await legacyJump(parent);
  const chain = jump.model === parent ? (await page.textContent('.cmp-info > span')).replace(/\s+/g, ' ').trim() : '';
  kpGuide.push({
    kp, parent, succ, jump, chain,
    says: note.endsWith(`このアプリでは、母体の ${parent} で検索すると、メーカーの代替 ${succ} と、整定範囲の近い候補が出ます。`),
  });
}
check('TH-N20KP・TH-N20TAKP・TH-N60KP の②の注記が、それぞれの母体（TH-N20・TH-N20TA・TH-N60）で検索するよう案内し、母体を打つと母体の②に直行して後継が案内の代替になっている',
  kpGuide.every((r) => r.says && r.jump.model === r.parent && r.jump.ambiguous === 0 && r.chain.startsWith(`${r.parent} → ${r.succ}`)),
  kpGuide.map((r) => `${r.kp}: 案内 ${r.says ? 'あり' : '無し'} / ${r.parent}→${r.jump.model} / 欄 ${r.chain || '無し'}`).join(' / '));

/* ---- 外形寸法を持たないカテゴリの警告と印（docs/design-limit-switch.md 2-5 の D100） ---- */

/**
 * **リミットスイッチ・マイクロスイッチは、外形寸法の未確認を理由にした警告・「要確認」・「寸法未確認」を出さない。**
 *
 * このカテゴリは外形寸法（`dims`）を持たず、取付穴を仕様（`specs`）に持って資料で比べる（`mountHolesInSpecs`）。
 * 外形寸法の状態で警告と印を出すと、34型式すべてに「要確認」と「未確認のため寸法比較は行いません」が付いていた。
 * 見ること：
 * - ①の一覧・②の見出し・③の見出しと候補カードの「要確認」は、仕様の状態だけで決まる。
 *   仕様が代表値の 311SM6-T2 には残り、ほかの33型式には出ない（印が消えすぎる壊れ方も止める）
 * - ②の外形寸法の警告が出ず、仕様の代表値の警告は 311SM6-T2 に残る
 * - ②の外形図の場所は「未確認」と言わず、取付穴を仕様欄で比べると案内する
 * - ③のカードに「寸法未確認」（`dim-verdict`）が出ない
 * - 出典の欄の「寸法 未確認」は変えない（資料の状態をそのまま示す欄。2-5）
 * - 宣言の無いカテゴリ（絶縁変換器の M2VS-4A-R/K/N。仕様は確認済・外形寸法は未確認）では、今までどおり全部出る
 *
 * 文言の照合に使う語は警告の本文の一部で、画面の色や記号ではない（`CLAUDE.md`「色コードを検査に直書きしない」）。
 */
const DIMS_WARN = '外形寸法・取付穴ピッチが未確認';
const DIMS_NONE_OLD = '外形寸法は未確認のため図を表示しません。';
const DIMS_NONE_LS = '外形寸法は登録していません（取付穴は仕様欄で比べます）。';
async function dimsScreens(cat, model) {
  await gotoCategory(cat);
  await search(model);
  const reached = await page.waitForSelector('.model.big', { timeout: 3000 })
    .then(async () => (await page.textContent('.model.big')).trim() === model, () => false);
  if (!reached) return { reached: false };
  const confirm = await page.evaluate(() => ({
    headBadges: [...document.querySelectorAll('#app > .panel .card-head .maker .badge')].map((e) => e.textContent.trim()),
    warns: [...document.querySelectorAll('#app .warn')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
    dimNone: document.querySelector('#app .dim-none')?.textContent.trim() ?? null,
    svg: !!document.querySelector('#app > .panel > svg'),
    dimsEvidence: [...document.querySelectorAll('#app .evidence .badge')].map((e) => e.textContent.replace(/\s+/g, ' ').trim())
      .find((t) => t.startsWith('寸法')) ?? null,
  }));
  await page.click('[data-act="step"][data-v="3"]');
  await page.waitForTimeout(150);
  const result = await page.evaluate(() => ({
    headBadges: [...document.querySelectorAll('.result-head .badge')].map((e) => e.textContent.trim()),
    cards: [...document.querySelectorAll('#app > .card')].map((el) => ({
      model: el.querySelector('.model').textContent.trim(),
      badges: [...el.querySelectorAll('.card-head .maker .badge')].map((e) => e.textContent.trim()),
      verdict: el.querySelector('.dim-verdict')?.textContent.trim() ?? null,
    })),
  }));
  return { reached, confirm, result };
}

const lsX = await dimsScreens('limitswitch', 'X-10GD-B');
const lsT2 = await dimsScreens('limitswitch', '311SM6-T2');
const lsT = await dimsScreens('limitswitch', '311SM6-T');
check('リミットスイッチの X-10GD-B・311SM6-T2・311SM6-T を検索して②③に到達する', lsX.reached && lsT2.reached && lsT.reached,
  `X-10GD-B ${lsX.reached} / 311SM6-T2 ${lsT2.reached} / 311SM6-T ${lsT.reached}`);
check('リミットスイッチの②に外形寸法の警告が出ず、外形図の場所が「外形寸法は登録していません（取付穴は仕様欄で比べます）。」（X-10GD-B・311SM6-T2）',
  [lsX, lsT2].every((s) => s.reached && !s.confirm.warns.some((w) => w.includes(DIMS_WARN))
    && s.confirm.dimNone === DIMS_NONE_LS && !s.confirm.svg),
  [lsX, lsT2].map((s) => s.reached ? `警告: ${s.confirm.warns.join(' / ') || 'なし'} ／ 図の場所: ${s.confirm.dimNone}` : '未到達').join(' | '));
check('リミットスイッチの②③の見出しに、仕様が確認済の X-10GD-B は「要確認」が出ず、仕様が代表値の 311SM6-T2 は出る',
  lsX.reached && lsT2.reached
  && !lsX.confirm.headBadges.includes('要確認') && !lsX.result.headBadges.includes('要確認')
  && lsT2.confirm.headBadges.includes('要確認') && lsT2.result.headBadges.includes('要確認'),
  `X-10GD-B ② ${lsX.confirm?.headBadges.join(',')} ③ ${lsX.result?.headBadges.join(',')}`
  + ` ／ 311SM6-T2 ② ${lsT2.confirm?.headBadges.join(',')} ③ ${lsT2.result?.headBadges.join(',')}`);
check('311SM6-T2 の②に、仕様が代表値であることの警告が今までどおり出る',
  lsT2.reached && lsT2.confirm.warns.some((w) => w.includes('この型式の仕様値は代表値です')), lsT2.confirm?.warns.join(' / '));
check('リミットスイッチの②の出典の欄は「寸法 未確認」のまま（X-10GD-B・311SM6-T2）',
  [lsX, lsT2].every((s) => s.reached && s.confirm.dimsEvidence?.startsWith('寸法 未確認')),
  [lsX, lsT2].map((s) => s.confirm?.dimsEvidence ?? '無い').join(' / '));
{
  // 311SM6-T の③には 311SM6-T2 がカードで並ぶ。カードの「要確認」も仕様の状態だけで決まることを、同じ画面の両側で見る
  const cards = [...(lsX.result?.cards ?? []), ...(lsT.result?.cards ?? [])];
  const t2Card = lsT.result?.cards.find((c) => c.model === '311SM6-T2');
  const others = cards.filter((c) => c.model !== '311SM6-T2');
  const bad = others.filter((c) => c.badges.includes('要確認'));
  check(`リミットスイッチの③のカード（${cards.length}枚）に「寸法未確認」が出ず、「要確認」は仕様が代表値の 311SM6-T2 のカードにだけ出る`,
    cards.length > 0 && cards.every((c) => c.verdict === null) && others.length > 0 && bad.length === 0
    && !!t2Card && t2Card.badges.includes('要確認'),
    `寸法の表示: ${[...new Set(cards.map((c) => c.verdict))].join(',')} ／ 要確認の付いたカード: ${bad.map((c) => c.model).join('・') || 'なし'}`
    + ` ／ 311SM6-T2 のカード: ${t2Card ? t2Card.badges.join(',') : '無い'}`);
}
{
  // ①の一覧。行ごとの「要確認」も同じ規則
  await gotoCategory('limitswitch');
  await page.click('[data-act="browse"]');
  const rows = await page.$$eval('.rows.scroll .row', (els) => els.map((e) => ({
    model: e.querySelector('.row-main .mono').textContent.trim(),
    flagged: [...e.querySelectorAll('.badge')].some((b) => b.textContent.trim() === '要確認'),
  })));
  const flagged = rows.filter((r) => r.flagged).map((r) => r.model);
  check(`リミットスイッチの①の一覧（${rows.length}行）で「要確認」が付くのは仕様が代表値の 311SM6-T2 だけ`,
    rows.length === 34 && JSON.stringify(flagged) === JSON.stringify(['311SM6-T2']), `付いた行: ${flagged.join('・') || 'なし'}`);
}
{
  // 宣言の無いカテゴリは今までどおり。仕様は確認済で外形寸法だけが未確認の型式を使うので、「要確認」は外形寸法から出ている
  const m2 = await dimsScreens('insulation', 'M2VS-4A-R/K/N');
  check('宣言の無い絶縁変換器の M2VS-4A-R/K/N（仕様は確認済・外形寸法は未確認）では、②③の「要確認」・②の外形寸法の警告・「外形寸法は未確認のため図を表示しません。」・③の「寸法未確認」が今までどおり出る',
    m2.reached && m2.confirm.headBadges.includes('要確認') && m2.result.headBadges.includes('要確認')
    && m2.confirm.warns.some((w) => w.includes(DIMS_WARN)) && m2.confirm.dimNone === DIMS_NONE_OLD
    && m2.result.cards.some((c) => c.verdict === '寸法未確認'),
    m2.reached ? `② ${m2.confirm.headBadges.join(',')} ／ 警告 ${m2.confirm.warns.join(' / ')} ／ 図の場所 ${m2.confirm.dimNone}`
      + ` ／ ③ ${m2.result.headBadges.join(',')} ／ 寸法の表示 ${[...new Set(m2.result.cards.map((c) => c.verdict))].join(',')}` : '未到達');
}

/* ---- 絶縁変換器: 銘板だけで登録したサムタク SHC-115 系（docs/design-insulation-converter.md 18-3。D103） ---- */

/**
 * SHC-115 系3件は入力・出力の信号を持たない、このカテゴリで初めての記録。画面の部品は信号があることを前提に
 * 書かれてきた（主スペックの入力信号・`emptyNote`・`summary`）ので、**3件それぞれ**の②③を開いて見る。
 *   - ③は4段とも0件で、0件の説明（必要条件を名乗る insulation の文面）が出る。カードが1枚でも出れば説明は出ないので、
 *     候補が出る壊れ方でも、説明が欠ける壊れ方でも落ちる
 *   - ②③を歩くあいだに JS の例外が1件も起きない（信号の無い記録で描画が止まる壊れ方を、②に着かないことと別に見る）
 *   - ②の見出しに「生産終了」と「要確認」の印が出て、生産終了の注意は後継の文を持たない
 *     （`successorId` を持たない。製造中止品一覧表は機種を指定していない。18-2）
 *   - ②の警告に、仕様が未確認であることが出る（「要確認」は外形寸法の未確認からも出るので、仕様の側を別に見る）
 *   - ②の仕様欄の電源電圧が AC100V で、外形図の場所は「外形寸法は未確認のため図を表示しません。」
 * 3件のどれかに着かなければ NG（型式の名前違いで、見る相手が0のまま PASS しないため）。
 */
{
  const SHC = ['SHC-115F15E', 'SHC-115E24C', 'SHC-115E15E'];
  const errorsBefore = consoleErrors.length;
  const shots = [];
  // ③の描画が例外で止まると、件数行などが無くて読み取り側（`insulationResult`）が例外を投げ、smoke 全体が
  // 検査名を残さずに止まる。捕まえて NG として報告する（どの型式のどの画面で止まったかを出力に残すため）
  const walkErrors = [];
  for (const model of SHC) {
    try {
      shots.push({ model, dims: await dimsScreens('insulation', model), res: await insulationResult(model) });
    } catch (e) {
      walkErrors.push(`${model}: ${e.message.split('\n')[0]}`);
      shots.push({ model, dims: { reached: false }, res: { reached: false, cards: [], lowerCards: [], note: '', specOf: () => null } });
    }
  }
  const newErrors = [...consoleErrors.slice(errorsBefore), ...walkErrors];
  const notReached = shots.filter((s) => !s.dims.reached || !s.res.reached).map((s) => s.model);
  check(`サムタク SHC-115 系3件（${SHC.join('・')}）を検索して②③に到達し、そのあいだに JS の例外が起きない`,
    notReached.length === 0 && newErrors.length === 0,
    `未到達: ${notReached.join('・') || 'なし'} / 例外: ${newErrors[0] ?? 'なし'}`);
  const emptyBad = shots.filter(({ res }) => !(res.reached && res.cards.length === 0 && res.lowerCards.length === 0
    && res.note.includes('互換品候補は見つかりませんでした。')
    && res.note.includes('入力信号の種別が一致し')
    && res.note.includes('どの条件で外れたかはこの画面では判別できません')));
  check('サムタク SHC-115 系3件の③は4段とも候補0件で、絶縁変換器の0件の説明（入力信号の種別・判別できない旨）が3件とも出る',
    shots.length === 3 && emptyBad.length === 0,
    emptyBad.map(({ model, res }) => `${model}: 候補 ${res.cards.length}件・下の段 ${res.lowerCards.length}件・説明「${res.note || 'なし'}」`).join(' / '));
  const confirmBad = shots.filter(({ dims, res }) => {
    const c = dims.confirm;
    return !(dims.reached && c.headBadges.includes('生産終了') && c.headBadges.includes('要確認')
      && dims.result.headBadges.includes('生産終了') && dims.result.headBadges.includes('要確認')
      && c.warns.some((w) => w.includes('この型式は生産終了です。') && w.includes('新規発注はできません。') && !w.includes('後継'))
      && c.warns.some((w) => w.includes('この型式の仕様は未確認です'))
      && res.specOf('電源電圧') === 'AC100V' && c.dimNone === DIMS_NONE_OLD && !c.svg);
  });
  check('サムタク SHC-115 系3件の②③の見出しに「生産終了」「要確認」が出て、②に生産終了の注意（後継の文なし）・仕様が未確認の警告・'
    + '電源電圧 AC100V・「外形寸法は未確認のため図を表示しません。」が3件とも出る',
    shots.length === 3 && confirmBad.length === 0,
    confirmBad.map(({ model, dims, res }) => `${model}: ② ${dims.confirm?.headBadges.join(',')} ③ ${dims.result?.headBadges.join(',')}`
      + ` ／ 警告 ${dims.confirm?.warns.join(' / ')} ／ 電源電圧 ${res.specOf('電源電圧')} ／ 図の場所 ${dims.confirm?.dimNone}`).join(' | '));
}

/* ---- 絶縁変換器: 2026-12-14 の写真の型式（docs/design-photo-batch-2026-12-13.md 13章。D115） ---- */

/**
 * 東洋計器 DGP-2・DGP-2F は、形名の数字が補助電源の記号で、入出力のレンジは注文時に別に指定する（カタログ p.3・p.6・p.7）。
 * 同じ形名でレンジの違う品があるので、②に「現物の銘板の入出力レンジを確かめる」注意を出す（D115）。
 * 注意は `note`（②の型式名の直下の枠）で出すので、**その枠から**読む。`#app` 全体の文字列で見ると、
 * 出典の行（`evidence.specs.srcNote`）にある語で通ってしまう（`confirmSpecRows` の JSDoc と同じ理由）。
 * あわせて、仕様欄の入力信号・出力信号が銘板のレンジ（綴りは銘板の表記のまま。D49）で出ることを見る。
 * 注意だけ出てレンジが仕様欄から消えると、現物と何を比べるのかが画面に無くなるため。
 *
 * エムジー SVH-44-C は生産終了で、後継は SV-44-C（代替機種一覧の「SVH ｜ SV」。D115）。②の生産終了の注意に
 * 「後継は SV-44-C です」が出て、後継品の欄が SVH-44-C → SV-44-C になることを見る。
 * どの型式にも着かなければ NG（型式の名前違いで、見る相手が0のまま PASS しないため）。
 */
{
  const RANGE_NOTE = '現物の銘板の入出力レンジ（INPUT・OUTPUT）を確かめること';
  const DGP = [
    { model: 'DGP-2', input: 'DC 0-10V', output: 'DC 0-10V' },
    { model: 'DGP-2F', input: 'DC -10～0～+10V', output: 'DC -10～0～+10V' },
  ];
  const errorsBefore = consoleErrors.length;
  const walkErrors = [];
  const readConfirm = async (model) => {
    await gotoCategory('insulation');
    await search(model);
    const reached = await page.waitForSelector('.model.big', { timeout: 3000 })
      .then(async () => (await page.textContent('.model.big')).trim() === model, () => false);
    if (!reached) return { reached: false };
    const view = await page.evaluate(() => ({
      notes: [...document.querySelectorAll('#app .note')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
      warns: [...document.querySelectorAll('#app .warn')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
      chain: [...document.querySelectorAll('#app .cmp-info')].map((e) => e.textContent.replace(/\s+/g, ' ').trim())
        .find((t) => t.startsWith('後継品')) ?? null,
    }));
    return { reached, ...view, specs: Object.fromEntries(await confirmSpecRows()) };
  };
  const dgpShots = [];
  for (const d of DGP) {
    try { dgpShots.push({ ...d, v: await readConfirm(d.model) }); } catch (e) {
      walkErrors.push(`${d.model}: ${e.message.split('\n')[0]}`);
      dgpShots.push({ ...d, v: { reached: false } });
    }
  }
  let svh = { reached: false };
  try { svh = await readConfirm('SVH-44-C'); } catch (e) { walkErrors.push(`SVH-44-C: ${e.message.split('\n')[0]}`); }
  const newErrors = [...consoleErrors.slice(errorsBefore), ...walkErrors];
  const dgpBad = dgpShots.filter(({ model, input, output, v }) => !(v.reached
    && v.notes.some((t) => t.includes(RANGE_NOTE) && t.includes(`同じ形名 ${model} で入出力レンジの違う品がある`))
    && v.specs['入力信号'] === input && v.specs['出力信号'] === output));
  check(`東洋計器 DGP-2・DGP-2F の②の型式名の下に「${RANGE_NOTE}」（同じ形名でレンジの違う品がある）の注意が出て、`
    + '仕様欄の入力信号・出力信号が銘板のレンジ（DC 0-10V／DC -10～0～+10V）で出る',
    dgpShots.length === 2 && dgpBad.length === 0 && newErrors.length === 0,
    [...dgpBad.map(({ model, v }) => (v.reached ? `${model}: 注意「${v.notes.join(' / ') || 'なし'}」 入力 ${v.specs['入力信号']} 出力 ${v.specs['出力信号']}` : `${model}: 未到達`)),
      ...(newErrors.length ? [`例外: ${newErrors[0]}`] : [])].join(' | '));
  check('エムジー SVH-44-C の②に生産終了の注意と「後継は SV-44-C です。」が出て、後継品の欄が SVH-44-C → SV-44-C になる',
    svh.reached && svh.warns.some((w) => w.includes('この型式は生産終了です。') && w.includes('後継は SV-44-C です。'))
    && svh.chain === '後継品SVH-44-C → SV-44-C',
    svh.reached ? `警告: ${svh.warns.join(' / ') || 'なし'} ／ 後継品の欄: ${svh.chain ?? 'なし'}` : '未到達');
}

/* ---- 通信変換器: 製品ページの説明文だけで登録した PSI-MOS-PROFIB/FO 850 E（docs/design-photo-batch-2026-12-13.md 9章の D112） ---- */

/**
 * 通信変換器は `alternates`・`checkDefs` を持たず、外形寸法も持たない最初のカテゴリ（9章が決めていないことを作らない）。
 * 宣言の少ないカテゴリで描画が止まらないことを、②③を実際に開いて見る。
 *   - 検索して②③に着き、そのあいだに JS の例外が1件も起きない
 *   - ②の仕様欄に、説明文の値（プロトコル・最大伝送速度・光の波長）が出る（値の読み方の取り違えで「―」になる壊れ方を落とす）
 *   - ③は候補0件で、0件パネルが候補にする5条件を言う（パネルが無ければ NG。カードが1枚でも出ればパネルは出ない）
 * 型式に着かなければ NG（名前違いで、見る相手が0のまま PASS しないため）。
 */
{
  const MODEL = 'PSI-MOS-PROFIB/FO 850 E';
  const errorsBefore = consoleErrors.length;
  let shot = { reached: false };
  let walkError = '';
  let specs = {};
  let note = '';
  try {
    shot = await dimsScreens('commconv', MODEL);
    if (shot.reached) {
      // ②の仕様欄は dimsScreens が③へ進んだあとなので、もう一度②を開いて読む
      await page.click('[data-act="step"][data-v="1"]').catch(() => {});
      await gotoCategory('commconv');
      await search(MODEL);
      await page.waitForSelector('.model.big', { timeout: 3000 });
      specs = Object.fromEntries(await confirmSpecRows());
      await page.click('[data-act="step"][data-v="3"]');
      await page.waitForTimeout(150);
      note = await emptyNoteText();
    }
  } catch (e) {
    walkError = e.message.split('\n')[0];
  }
  const newErrors = [...consoleErrors.slice(errorsBefore), ...(walkError ? [walkError] : [])];
  check(`通信変換器の ${MODEL} を検索して②③に到達し、そのあいだに JS の例外が起きない`,
    shot.reached === true && newErrors.length === 0, `到達 ${shot.reached} / 例外: ${newErrors[0] ?? 'なし'}`);
  check(`通信変換器の ${MODEL} の②の仕様欄に、プロトコル PROFIBUS・最大伝送速度 12 Mbps・光の波長 850 nm が出る`,
    specs['プロトコル'] === 'PROFIBUS' && specs['最大伝送速度'] === '12 Mbps' && specs['光の波長'] === '850 nm', JSON.stringify(specs));
  const words = ['プロトコル', '光の波長', '光コネクタ', 'ファイバの種類', '光のポート数'];
  const missing = words.filter((w) => !note.includes(w));
  check(`通信変換器の ${MODEL} の③は候補0件で、0件パネルが候補にする5条件（${words.join('・')}）を言う`,
    shot.reached === true && (shot.result?.cards.length ?? -1) === 0 && note.length > 0 && missing.length === 0,
    `カード ${shot.result?.cards.length ?? '―'}枚 / パネル「${note || 'なし'}」`);
}

/* ---- 既知の不具合5件の修正確認 ---- */

// (a) 接触器直付 — サーマルの取付方式が選択肢に出る
await gotoCategory('thermal');
await search('TH-T18');
await page.waitForSelector('.model.big');
const mountChips = await page.$$eval('[data-act="mount"]', (els) => els.map((e) => e.textContent.trim()));
check('サーマルの取付方式「接触器直付」が選択肢にある', mountChips.includes('接触器直付'), mountChips.join(','));
const selected = await page.$$eval('[data-act="mount"].on', (els) => els.length);
check('取付方式がいずれか選択状態になっている', selected === 1, `選択数 ${selected}`);

// (b) note の描画（移行元では一度も描画されていなかった）
await gotoCategory('contactor');
await search('HC35');
await page.waitForSelector('.model.big');
const noteEl = await page.$('.note');
const noteText = noteEl ? (await noteEl.textContent()).trim() : '';
check('デバイスの note が実際に描画される',
  noteText.includes('電気的耐久性100万回'), `取得: "${noteText}"`);

// (c) S-N10 / SN10 の取り違え防止（インバータを選んだまま上部の欄で。D118）
await gotoCategory('inverter');
await search('SN10');
await page.waitForTimeout(120);
const ambiguous = await labeledRows('.gsearch .rows [data-act="pick"]');
const warnText = (await gsearchText()) || '';
check('SN10 が曖昧なとき確定せず、電磁接触器の名前を付けて S-N10・SN10 を選ばせる（インバータを選んだまま上部の欄で）',
  warnText.includes('取り違え') && ambiguous.length >= 2 && (await page.$('.model.big')) === null
    && ['S-N10', 'SN10'].every((m) => ambiguous.some((r) => catLabels[r.cat]?.id === 'contactor' && r.rest.startsWith(m))),
  `候補 ${ambiguous.length}件: ${ambiguous.map((r) => r.text).join(' | ')}`);

// (d) NPN/PNP のハードフィルタ
await gotoCategory('proximity');
await search('E2E-X4D1');
await page.waitForSelector('.model.big');
await page.click('[data-act="step"][data-v="3"]');
await page.waitForTimeout(150);
const npnResult = await page.$$eval('.card', (els) => els.map((e) => e.textContent));
const pnpLeak = npnResult.filter((t) => /PNP/.test(t) && !/NPN/.test(t));
check('NPN機の候補にPNP専用機が出ない', pnpLeak.length === 0, `${pnpLeak.length}件混入`);

// (e) 寸法が確認済みなら外形図を描き、未確認なら描かない
await gotoCategory('contactor');
await search('S-T10');            // evidence.dims = verified
await page.waitForSelector('.model.big');
check('寸法確認済みなら外形図(SVG)を描く', (await page.$('#app svg')) !== null);

await gotoCategory('contactor');
await search('S-T35');            // evidence.dims = verified 以外
await page.waitForSelector('.model.big');
const noSvg = (await page.$('#app svg')) === null;
const noticed = (await page.textContent('#app')).includes('外形寸法は未確認');
check('寸法未確認なら外形図を描かず理由を明示する', noSvg && noticed, `svg無=${noSvg} 文言=${noticed}`);

/**
 * リレー（D110・7-3）。SH-4/G の後継 SCH4XG はシリーズ単位（`modelScope: "series"`）で、コアの `computeCompatibles` は
 * シリーズ単位を候補にしない。そのため後継は②の「後継品」の欄と生産終了の注意に出て、③にはカードが出ない。
 * 後継のカードで言うはずの注意（取付穴・コイルの極性）は、③の「交換前に現場で確かめること」の問いが言う（7-3）。
 * 登録した型式どうしには候補にする条件（取付の形・コイル・接点）を満たす組が無いので、③はリレーの0件の説明になる。
 * どちらかが変わったら（後継のカードが出る・候補が出る）この検査を理由ごと直す（`tools/test-relay.mjs` も同じ事実を見る）。
 */
{
  const s = await dimsScreens('relay', 'SH-4/G（DC24V・4a）');
  const confirmText = s.reached ? s.confirm.warns.join(' / ') : '';
  const fq = s.reached ? await page.$$eval('.field-q li', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim())) : [];
  check('リレーの SH-4/G（DC24V・4a）の②の生産終了の注意に後継 SCH4XG が出て、③は候補カード0枚でリレーの0件の説明（取付の形・コイル・接点）が出る',
    s.reached && confirmText.includes('生産終了') && confirmText.includes('後継は SCH4XG です')
      && s.result.cards.length === 0 && (await emptyNoteText()).startsWith('取付の形（ソケット形は共通の適用ソケット'),
    s.reached ? `②: ${confirmText} ／ ③ カード ${s.result.cards.length}枚・0件の説明: ${(await emptyNoteText()).slice(0, 40)}` : '②に到達しない');
  check('その③に「交換前に現場で確かめること」が1回だけ出て、問いは接点の数と端子番号・後継 SCH4XG の取付穴（35×60・34×(48〜)52）・後継のコイルの＋・−の3つ',
    s.reached && (await page.$$('.field-q')).length === 1 && fq.length === 3
      && fq[0].includes('今使っている接点（a・b・c）の数と、その端子番号')
      && fq[1].includes('今の取付穴が、後継 SCH4XG の取付穴（35×60・34×(48〜)52）のどれかか')
      && fq[2].includes('後継 SCH4XG はコイルに＋・−がある'),
    fq.join(' ／ ') || '問いが無い');
}

/**
 * メーカー資料のボタン（D119）を実データの画面で見る。対象は D119 が最初に決めたサーボ・インバータ。
 *
 * - 資料を持つ型式（`docLinks`）は、②にボタンが出て href がデータの url・`target="_blank"`・文にページが入る。
 * - 資料を持たない型式（各カテゴリで候補の出る1台）は、②にも③の全カードにも枠ごと出ない。
 *
 * 2つの検査に分ける。資料を持つ型式が0件の間、前半を「0件なのに通る」形で並べないため：
 * 0件のときは前半の代わりに「0件のため test:ext の仮データで確かめる」と名乗る検査を出し、
 * 仮データの画面の検査（`tools/test-extensibility.mjs` の `docLinkScreenChecks`）がファイルにあることだけを見る。
 * ボタンが出ることそのもの（置換え資料の出し分け・候補カードの描画を含む）は、そちらが仮のデータで見る。
 * 実データの JSON を node で読むのは、画面の外にある「どの型式が資料を持つか」を決めるため（他の検査と同じ形）。
 */
{
  const { readFileSync: readDocData } = await import('node:fs');
  const DOC_CATS = ['inverter', 'servo'];
  const recs = DOC_CATS.flatMap((c) => JSON.parse(readDocData(join(ROOT, 'data', `${c}.json`), 'utf8')))
    .filter((r) => r.modelScope !== 'series');
  const holders = recs.filter((r) => Array.isArray(r.docLinks));
  /**
   * 型式で②を開く。同じ綴りに読める型式が並ぶ（FR-E820-1.5K-1 と 15K）ときは曖昧一致リストから id で選ぶ。
   * 入力だけで決めると、別の型式の②を見て検査することになる。
   */
  const openConfirm = async (r) => {
    await gotoCategory(r.category);
    await search(r.model);
    const pick = `[data-act="pick"][data-v="${r.id}"]`;
    await page.waitForSelector(`.model.big, ${pick}`);
    if (!(await page.$('.model.big'))) await page.click(pick);
    await page.waitForSelector('.model.big');
    return (await page.textContent('.model.big')).trim() === r.model;
  };
  if (holders.length === 0) {
    const extSrc = readDocData(join(ROOT, 'tools', 'test-extensibility.mjs'), 'utf8');
    check('サーボ・インバータで資料を持つ型式は0件のため、②③のボタンは test:ext の仮データで確かめる（test-extensibility.mjs に docLinkScreenChecks がある）',
      /await docLinkScreenChecks\(/.test(extSrc), 'test-extensibility.mjs に docLinkScreenChecks の呼び出しが無い');
  } else {
    const holderBad = [];
    for (const r of holders) {
      if (!(await openConfirm(r))) { holderBad.push(`${r.model}: ②に到達しない`); continue; }
      const got = await page.$$eval('#app .doc-links a', (els) => els.map((a) => ({
        kind: a.dataset.kind, href: a.getAttribute('href'), target: a.getAttribute('target'), text: a.textContent })));
      // ②に出るのは置換え以外（src/core/doclinks.mjs の onConfirm）
      const want = r.docLinks.filter((l) => l.kind !== 'replacement');
      for (const l of want) {
        // 種類と href の組で引く。配線とパラメータが同じ url を指す資料がある（富士電機の資料ページは #page を持てず、
        // 2件とも同じ url になる）。href だけで引くと先頭のボタンにばかり当たり、もう一方のページの文を見ないまま食い違う
        const btn = got.find((g) => g.kind === l.kind && g.href === l.url);
        if (!btn || btn.target !== '_blank' || !btn.text.includes(l.page)) holderBad.push(`${r.model}: ${l.url}`);
      }
      if (got.length !== want.length) holderBad.push(`${r.model}: ボタン ${got.length} 個（データ ${want.length} 件）`);
    }
    check(`サーボ・インバータで資料を持つ型式（${holders.length} 件）の②にボタンが出て、href・target="_blank"・文のページがデータどおり`,
      holderBad.length === 0, holderBad.join(' / '));
  }
  /*
   * 代表の型式（資料の出どころごとに1台）には、決まった資料の配線・パラメータが1件ずつ付いていて、②のボタンがデータどおり。
   *
   * 上の検査は「資料を持つ型式」をデータから拾うので、レコードから docLinks が消えると対象から外れるだけで落ちない。
   * ここは型式を名指しし、資料番号（docNo）まで固定して、どの型式にどの資料が付くかを仕様として書く。
   * url とページはデータから取る（URL を検査に直書きすると、メーカーが URL を移したときにデータと検査の両方を直すことになる。
   * 資料が別物に替わったことは docNo で分かる）。
   */
  const DOC_REPS = [
    { model: 'FR-E720-1.5K', docNo: 'BCN-C21002-214C' },
    { model: 'FR-A044-0.4K', docNo: 'BCN-C21002-225' },
    { model: 'FR-D720-1.5K', docNo: 'BCN-C21002-229B' },
    { model: 'FR-A720-1.5K', docNo: 'BCN-C21002-162H' },
    { model: 'FR-F720PJ-1.5K', docNo: 'BCN-C21002-230B' },
    { model: 'FR-F740P-1.5K', docNo: 'BCN-C21002-171M' },
    { model: 'FR-F840-1.5K', docNo: 'L(名)06084-J' },
    { model: 'FR-A520-1.5K', docNo: 'BCN-C21002-163F' },
    { model: 'FR-E520-1.5K', docNo: 'BCN-C21002-218B' },
    { model: 'FR-S520E-1.5K', docNo: 'BCN-C21002-232A' },
    { model: 'FR-F520-1.5K', docNo: 'BCN-C21002-173D' },
    { model: 'FR-Z024-1.5K', docNo: 'BCN-C21002-226' },
    { model: 'FR-U120-1.5K', docNo: 'BCN-C21002-209' },
    { model: 'FR-F520J-1.5K', docNo: 'BCN-C21002-107C' },
    { model: 'FR-E740-1.5KNF', docNo: 'セールスとサービス No.853' },
    { model: 'FR-E720-2.2KNC', docNo: 'セールスとサービス No.856' },
    { model: 'FR-V220E-1.5K', docNo: 'BCN-C21002-117B' },
    { model: 'FR-A120-1.5K', docNo: 'BCN-C21002-125' },
    { model: 'FR-A140E-15K', docNo: 'BCN-C21002-125' },
    { model: 'FR-V520-1.5K', docNo: 'BCN-C21002-165H' },
    { model: 'FR-A220E-7.5K', docNo: 'BCN-C21002-164C' },
    { model: 'FR-Z220-7.5K', docNo: 'BCN-C21002-193' },
    { model: 'FR-V540L-250K', docNo: 'BCN-C21002-165H' },
    { model: 'FR-Z240-22K', docNo: 'BCN-C21002-193' },
    { model: 'FR-A820-1.5K', docNo: 'L(名)06074-R' },
    { model: 'FR-E840-7.5K-1', docNo: 'L(名)06130-J' },
    { model: 'FRN7.5G2S-4J', docNo: '24A1-J-0166h' },
  ];
  const repBad = [];
  for (const { model, docNo } of DOC_REPS) {
    const r = recs.find((x) => x.model === model);
    if (!r) { repBad.push(`${model} が data に無い`); continue; }
    const links = Array.isArray(r.docLinks) ? r.docLinks : [];
    const kinds = links.map((l) => l.kind).sort().join(',');
    if (kinds !== 'parameter,wiring') repBad.push(`${model}: 資料の種類が「${kinds || 'なし'}」（配線・パラメータを1件ずつのはず）`);
    if (links.some((l) => l.docNo !== docNo)) repBad.push(`${model}: 資料番号が ${links.map((l) => l.docNo).join('・')}（${docNo} のはず）`);
    if (!links.length) continue;
    if (!(await openConfirm(r))) { repBad.push(`${model}: ②に到達しない`); continue; }
    const got = await page.$$eval('#app .doc-links a', (els) => els.map((a) => ({
      kind: a.dataset.kind, href: a.getAttribute('href'), target: a.getAttribute('target'), text: a.textContent })));
    for (const l of links) {
      const btn = got.find((g) => g.kind === l.kind);
      if (!btn) { repBad.push(`${model}: ${l.kind} のボタンが無い`); continue; }
      if (btn.href !== l.url) repBad.push(`${model}: ${l.kind} の href ${btn.href}（データ ${l.url}）`);
      if (btn.target !== '_blank') repBad.push(`${model}: ${l.kind} の target ${btn.target}`);
      if (!btn.text.includes(l.page) || !btn.text.includes(docNo)) repBad.push(`${model}: ${l.kind} の文「${btn.text}」にページ ${l.page}・資料番号が無い`);
    }
    if (got.length !== links.length) repBad.push(`${model}: ボタン ${got.length} 個（データ ${links.length} 件）`);
  }
  check(`代表の ${DOC_REPS.map((x) => `${x.model}（${x.docNo}）`).join('・')} は配線・パラメータの資料を1件ずつ持ち、`
    + '②のボタンの href・target="_blank"・文のページと資料番号がデータどおり', repBad.length === 0, repBad.join(' / '));
  /*
   * 資料を持たない型式。②と③をサーボ・インバータから1台ずつ見る。
   * サーボの③は、三菱 MR-J3・MR-J4 に定格出力を持たせて SGDB-10ADG に候補が出るようになったので、ここで見る（D120 追記7）。
   * ③の型式は候補が1枚以上出るものにする（0枚なら落とす。空振りさせない）。
   * インバータは安川電機の型式にする。三菱電機（E700・E800・A044）と富士電機 G2 には資料を付けたので（2026-12-15）、
   * 資料を持たないのは安川電機・東洋電機製造の型式だけになった。安川電機の資料はログインが要りページを確かめられず、付けていない。
   * CIMR-G7A45P5 は③の候補がどれも資料を持つ型式になり、資料を持たない候補カードが0枚になるので使えない。
   * CIMR-G5A4015 は③に後継 CIMR-G7A4015（資料なし）のカードが出る。
   */
  const PROBES = [
    { cat: 'inverter', model: 'CIMR-G5A4015', result: true },
    { cat: 'servo', model: 'SGDB-10ADG', result: true },
  ];
  const holderModels = holders.map((h) => h.model);
  const noneBad = [];
  let noneCards = 0;
  for (const { cat, model, result } of PROBES) {
    const r = recs.find((x) => x.category === cat && x.model === model);
    if (!r) { noneBad.push(`${model} が data/${cat}.json に無い`); continue; }
    if (r.docLinks) { noneBad.push(`${model} は資料を持つ … 資料を持たない型式に替える`); continue; }
    if (!(await openConfirm(r))) { noneBad.push(`${model}: ②に到達しない`); continue; }
    const c2 = await page.$$eval('.doc-links', (els) => els.length);
    if (c2) noneBad.push(`${model}: ②に資料ボタンの枠が ${c2} 個`);
    if (!result) continue;
    await page.click('[data-act="step"][data-v="3"]');
    await page.waitForSelector('#app .card, #app .empty-note');
    // 資料を持つ型式の候補カードは数えない（候補の資料は候補のカードに出てよい）
    const plain = await page.$$eval('#app .card', (els, hm) => els
      .filter((e) => !hm.includes(e.querySelector('.model')?.textContent.trim()))
      .map((e) => !!e.querySelector('.doc-links')), holderModels);
    noneCards += plain.length;
    if (plain.length === 0) noneBad.push(`${model}: ③に資料を持たない候補カードが無い … 候補の出る型式に替える`);
    if (plain.some(Boolean)) noneBad.push(`${model}: ③の候補カード ${plain.filter(Boolean).length} 枚に資料ボタンの枠`);
  }
  check(`資料を持たない ${PROBES.map((p) => p.model).join('・')} の②と、${PROBES.filter((p) => p.result).map((p) => p.model).join('・')} の③の`
    + `資料を持たない候補カード（${noneCards} 枚）に資料ボタンの枠が出ない`,
  noneBad.length === 0, noneBad.join(' / '));

  /*
   * 仕様資料（`spec`。D119 追記 2026-12-16）を、配布物そのものの画面で見る。
   *
   * 実データに spec はまだ1件も無い（別の作業で入る）。実データだけを見ると「spec のボタンを出す」ことは
   * 確かめようがなく、宣言から spec を消しても smoke は通る。そこで dist/index.html の写しを一時フォルダに作り、
   * 埋め込みデータ（EMBEDDED_DEVICES）のインバータ全件に仮の仕様資料を1件ずつ足して開く。
   * dist/ と data/ は書き換えない（写しは最後に消す）。
   *
   * test:ext の仮データ（ダミーのカテゴリ）ではなくここでも見るのは、実データのレコードは既に配線・パラメータを
   * 持っていて、そこに仕様資料が加わったときに既にある2つのボタンの並びと文が崩れないかは実データでしか見られないため。
   * 基準機は代表の FR-E720-1.5K（配線・パラメータを持つ）。③は出た候補カードをすべて見る（0枚なら落とす。空振りさせない）。
   * 仮の資料の url は型式ごとに変え（id を入れる）、③のカードに出たのがそのカードの型式の資料であることまで見る。
   */
  const fsMod = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { docLinkProblems } = await import('./schema-map.mjs');
  const { DOC_LINK_KINDS } = await import('../src/core/doclinks.mjs');
  // 並びは宣言から作らずに書き下す（test-extensibility.mjs の DOC_KIND_ORDER と同じ理由：宣言から作ると並びを検査しない）
  const KIND_ORDER = ['spec', 'wiring', 'parameter', 'replacement'];
  const specOf = (r) => ({
    kind: 'spec', title: `スモーク用 仕様 ${r.model}`,
    url: `https://www.mitsubishielectric.co.jp/smoke-spec/${encodeURIComponent(r.id)}.pdf#page=14`,
    page: 'p.12（PDF 14/60）', section: '定格・外形', checkedAt: '2026-12-16',
  });
  const distHtml = readDocData(join(ROOT, 'dist', 'index.html'), 'utf8');
  const EMB = /const EMBEDDED_DEVICES = (.*?);\nconst EMBEDDED_REFERENCE/s;
  const embMatch = EMB.exec(distHtml);
  const specBad = [];
  let specCards = 0;
  if (!embMatch) specBad.push('dist/index.html に EMBEDDED_DEVICES の行が見つからない … build.mjs の埋め込みの形が変わった');
  else {
    const devs = JSON.parse(embMatch[1]);
    const specByModel = new Map();
    for (const d of devs) {
      if (d.category !== 'inverter') continue;
      const s = specOf(d);
      // 仕様資料を末尾に足す。データの順のまま出す実装なら仕様が最後に出て、下の並びの検査で落ちる
      d.docLinks = [...(Array.isArray(d.docLinks) ? d.docLinks : []), s];
      specByModel.set(d.model, s);
      // 検査では落ちるデータで画面が通る、という食い違いを作らない（verify-data と同じ判定）
      for (const p of docLinkProblems(d.docLinks, DOC_LINK_KINDS.map((k) => k.id))) specBad.push(`仮の資料 ${d.model}: ${p}`);
    }
    const specDir = fsMod.mkdtempSync(join(tmpdir(), 'magnet-smoke-spec-'));
    // 途中で例外が出ても写しを残さない
    try {
      const specFile = join(specDir, 'index.html');
      // build.mjs の embedJson と同じく `<` を `\u003c` に直す（</script> で埋め込みが切れないように）
      fsMod.writeFileSync(specFile, distHtml.replace(embMatch[1], () => JSON.stringify(devs).replace(/</g, '\\u003c')));
      // JSエラーの検査はこれより前に済んでいるので、写しの画面で出たエラーはここで拾う
      const errsBefore = consoleErrors.length;
      await page.goto(pathToFileURL(specFile).href);
      await page.waitForSelector('.chiprow');

      const base = recs.find((x) => x.model === 'FR-E720-1.5K');
      const readBtns = (scope) => page.$$eval(`${scope} .doc-links a`, (els) => els.map((a) => ({
        kind: a.dataset.kind, href: a.getAttribute('href'), target: a.getAttribute('target'),
        text: a.textContent.replace(/\s+/g, ' ').trim() })));
      const line = (label, l) => `${label} ${[l.title, l.page, l.section].filter(Boolean).join(' ')}`;
      /** 1枠分のボタンを見る。want は宣言の種類ごとのデータ（仕様は仮の資料） */
      const judge = (where, got, want) => {
        const kinds = got.map((g) => g.kind);
        const order = KIND_ORDER.filter((k) => kinds.includes(k));
        if (kinds.join(',') !== order.join(',')) specBad.push(`${where}: 並び ${kinds.join('→')}（${order.join('→')} のはず）`);
        if (kinds[0] !== 'spec') specBad.push(`${where}: 先頭が ${kinds[0] || 'なし'}（仕様資料のはず）`);
        if (got.length !== want.length) specBad.push(`${where}: ボタン ${got.length} 個（データ ${want.length} 件）`);
        for (const l of want) {
          const btn = got.find((g) => g.kind === l.kind && g.href === l.url);
          if (!btn) { specBad.push(`${where}: ${l.kind} のボタンが無い（${l.url}）`); continue; }
          if (btn.target !== '_blank') specBad.push(`${where}: ${l.kind} の target ${btn.target}`);
          if (l.kind === 'spec' && !btn.text.startsWith(line('仕様資料', l))) {
            specBad.push(`${where}: 文「${btn.text}」が「${line('仕様資料', l)}」で始まらない`);
          }
          if (l.kind !== 'spec' && !btn.text.includes(l.page)) specBad.push(`${where}: ${l.kind} の文にページ ${l.page} が無い`);
        }
      };
      if (!base) specBad.push('FR-E720-1.5K が data/inverter.json に無い');
      else if (!(await openConfirm(base))) specBad.push('FR-E720-1.5K: ②に到達しない');
      else {
        // ②：仕様（仮）＋実データの配線・パラメータ。既にある2つは実データのまま、仕様の後ろに出る
        judge('② FR-E720-1.5K', await readBtns('#app'), [specByModel.get(base.model), ...base.docLinks.filter((l) => l.kind !== 'replacement')]);
        await page.click('[data-act="step"][data-v="3"]');
        await page.waitForSelector('#app .card, #app .empty-note');
        // カードごとにボタンを読む（カードの中だけを見る。基準機の②のボタンや他のカードの資料を数えない）
        const cards = await page.$$eval('#app .card', (els) => els.map((e) => ({
          model: e.querySelector('.model')?.textContent.trim(),
          btns: [...e.querySelectorAll('.doc-links a')].map((a) => ({
            kind: a.dataset.kind, href: a.getAttribute('href'), target: a.getAttribute('target'),
            text: a.textContent.replace(/\s+/g, ' ').trim() })),
        })));
        specCards = cards.length;
        if (!cards.length) specBad.push('FR-E720-1.5K: ③に候補カードが無い … 候補の出る型式に替える');
        for (const c of cards) {
          const r = recs.find((x) => x.model === c.model);
          if (!r) { specBad.push(`③ ${c.model}: data/inverter.json に無い`); continue; }
          judge(`③ ${c.model}`, c.btns, [specByModel.get(r.model), ...(r.docLinks || [])]);
        }
      }
      if (consoleErrors.length > errsBefore) specBad.push(`写しの画面で JS エラー: ${consoleErrors[errsBefore]}`);
    } finally {
      fsMod.rmSync(specDir, { recursive: true, force: true });
    }
  }
  check(`仕様資料（spec）を足した写しの画面で、FR-E720-1.5K の②と③の候補カード（${specCards} 枚）に仕様資料のボタンが先頭に出て`
    + `（${KIND_ORDER.join(' → ')}）、文が「仕様資料 資料名 ページ 節」の形、既にある配線・パラメータのボタンはデータどおり`,
  specBad.length === 0, specBad.join(' / '));
}

await browser.close();

console.log('');
if (failures.length) {
  console.error(`スモークテスト失敗: ${failures.length} / ${n} 項目が NG`);
  process.exit(1);
}
console.log(`スモークテスト成功: ${n} / ${n} 項目すべて PASS`);
