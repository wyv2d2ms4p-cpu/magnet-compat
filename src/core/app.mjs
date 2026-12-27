/** 状態・画面遷移・イベント。 */
import { esc, normLoose, normExact, normSpelling, extraLetterAllowed, num, mountingOptions, successorChain } from './util.mjs';
import { store, devicesOf, makersOf } from './store.mjs';
import { allCategories, getCategory, primarySpec, distinguishingSpec, formatSpec, formatSpecValue } from './registry.mjs';
import { computeCompatibles } from './compat.mjs';
import { TIERS, tiersOf, fieldQuestionsOf } from './tiers.mjs';
import { candidateCard, specGrid, dimDiagram, statusBadges, noteBox, warningBox, scopeNote, discontinuedNote, replacementLine, zoneHead, belowCount, loadCheckNote, fieldQuestionsPanel } from './ui.mjs';
import { evidenceRow, holdsNoDims } from './evidence.mjs';
// 検索まわりの変更と同じ行を触らないよう、資料ボタンは別の import 行にしてある
import { docLinksBlock } from './ui.mjs';

const S = {
  step: 1,
  cat: null,
  q: '',
  maker: 'すべて',
  matchedId: null,
  mounting: '',
  notFound: false,
  ambiguous: [],
  // 曖昧一致の切り捨て前の件数。一覧は上限 AMBIGUOUS_MAX 件で切るので、切ったことと本当の件数を言うために持つ
  ambiguousTotal: 0,
  // 曖昧一致の一覧が型式名の一致か、シリーズ名の一致か（D118 追記）。行の添え書き（シリーズ名か、
  // 綴りの違い〔D120 追記34〕か）と並び順を決める。'model' | 'series'
  ambiguousBy: 'model',
  browse: false,
};

const ALL = 'すべて';

/**
 * 曖昧一致の一覧に出す上限。全カテゴリから集めるので短い入力では上限を超えやすい。
 * 超えたときは黙って切らず、総数と「もう少し入力」を言う（ambiguousPanel）。
 * 切った先に目的の型式があると、一覧に無いことを「登録が無い」と読まれるため。
 */
const AMBIGUOUS_MAX = 20;

function category() {
  return getCategory(S.cat);
}

function matched() {
  return S.matchedId ? store.byId.get(S.matchedId) : null;
}

function filtered() {
  return devicesOf(S.cat).filter((d) => S.maker === ALL || d.maker === S.maker);
}

/* ---------- 検索 ---------- */

/**
 * 検索欄が見る母集団。全カテゴリの登録（D118。docs/design-global-search.md）。
 *
 * 検索欄は画面の上部に1つだけ置き、選んでいるカテゴリに関わらず全カテゴリから探す
 * （依頼者の要望「カテゴリに関わらず、型式で全てのカテゴリを検索したい」）。
 * カテゴリで絞ると、別カテゴリの型式は「見つかりませんでした」になり、登録が無いのか
 * 選んだカテゴリが違うのかを画面から区別できない。
 *
 * メーカーチップは一覧パネルの絞り込みであって検索欄の絞り込みではない。
 * 以前は lookup() がカテゴリ全体を、suggestions() が絞り込み後を見ており、
 * サジェストに出ない型式が Enter では出るという食い違いがあった。画面外の
 * 絞り込みで候補が消えると取り違えの温床になるので、どちらも絞り込みを効かせない。
 * カテゴリのチップも同じ理由で効かせない（チップは一覧を見るときの絞り込み）。
 */
function searchPool() {
  return store.devices;
}

/**
 * 型式名で引く。集めるのは normLoose、見分けるのは normExact。
 *
 * normLoose はハイフンも小数点も落とすため、三菱 S-N10 とパナソニック SN10、
 * FR-E820-1.5K-1（1.5kW）と FR-E820-15K-1（15kW）が同じ綴りになる。移行元は
 * 先頭一致の1件を無条件に採用していたため、前者では後者の型式に到達できず、
 * インバータでは10倍容量の違う機種を黙って掴んでいた。
 * ここでは複数一致したら確定させず、必ず選ばせる。カテゴリをまたいでも同じ
 * （集め方を全カテゴリに広げただけで、完全一致があればそれだけ、という規則は変えない）。
 */
function lookup(query) {
  const q = normLoose(query);
  if (!q) return [];
  const pool = searchPool();
  const exact = pool.filter((d) => normLoose(d.model) === q);
  if (exact.length) return exact;
  return pool.filter((d) => normLoose(d.model).includes(q));
}

/**
 * シリーズ名（`series`）で引く（D118 追記。「FRENIC」で FRN7.5G2S-4J が出なかった指摘）。
 *
 * 呼ぶのは型式名で1件も当たらなかったときだけ（doSearch・suggestions）。型式名で当たった
 * 入力に混ぜると、型式名で1件に決まって②へ直行していた入力が一覧に落ちる（SC-05 など）。
 * 綴りの規則は型式名と同じ normLoose で、一部一致だけを見る。シリーズ名は型式を決めない
 * ので、完全一致を特別扱いする理由が無い。
 */
function lookupSeries(query) {
  const q = normLoose(query);
  if (!q) return [];
  return searchPool().filter((d) => d.series && normLoose(d.series).includes(q));
}

/** カテゴリの並び順（チップの並び＝登録順）。曖昧一致リストの並べ替えに使う */
function categoryOrder(d) {
  return allCategories().findIndex((c) => c.id === d.category);
}

/**
 * 英字が1文字だけ多い綴りか（D120 追記34）。s と t は normSpelling 済み。
 *
 * `FR-V520-75K` の 75K は L なしでは未登録で、登録は `FR-V520L-75K` だけ（D120 追記31）。loose でも
 * 一部一致でも当たらないので、以前はこの入力で 7.5K の②が黙って開き、L 付きの 75K は画面に出なかった。
 * 数字や小数点が1つ多いものは数えない。数字が1つ増えると容量が変わる（7.5K と 75K）ので「近い型式」と言えない。
 */
function oneExtraLetter(s, t) {
  if (s.length !== t.length + 1) return false;
  let i = 0;
  while (i < t.length && s[i] === t[i]) i++;
  return /[a-z]/.test(s[i]) && s.slice(i + 1) === t.slice(i);
}

/**
 * 入力より英字が1文字だけ多い型式（D120 追記34）。入力と綴りの合う型式が無いときだけ呼ぶ。
 * 短い入力では足さない（D120 追記43。「SC」で SLC を出さない。下限の理由は EXTRA_LETTER_MIN_LEN の JSDoc）
 */
function lookupExtraLetter(query) {
  const q = normSpelling(query);
  if (!q || !extraLetterAllowed(query)) return [];
  return searchPool().filter((d) => oneExtraLetter(normSpelling(d.model), q));
}

/**
 * 一覧の行が、入力とどう合っているか（D120 追記34）。並び順と行の添え書きに使う。
 * - same … 小数点まで含めて綴りが合う（O と 0 は同じとみなす）
 * - decimal … loose では同じ綴りで、小数点の位置だけが違う（loose と normSpelling の差は小数点だけ）
 * - partialDecimal … 入力を一部に含むが、小数点の位置が違う（`FR-V520-75` と `FR-V520-7.5K`）
 * - partial … 入力を型式名の一部にそのまま含む
 * - extra … 英字が1文字だけ多い
 */
function matchKind(d) {
  const q = normSpelling(S.q);
  const m = normSpelling(d.model);
  if (m === q) return 'same';
  if (normLoose(d.model) === normLoose(S.q)) return 'decimal';
  if (normLoose(d.model).includes(normLoose(S.q))) return m.includes(q) ? 'partial' : 'partialDecimal';
  if (oneExtraLetter(m, q)) return 'extra';
  return 'partial';
}

/** 行の添え書き。綴りが入力と違う理由を行ごとに言う。添え書きの無い種類は空文字 */
const KIND_NOTE = {
  decimal: '入力と小数点の位置が違う',
  partialDecimal: '入力を一部に含み、小数点の位置が違う',
  extra: '入力より英字が1文字多い',
};

/**
 * 一覧の並び。入力と完全一致 → O と 0 の違いだけ → 小数点の位置違い → 一部一致 → 英字が1文字多い。
 * 打った綴りに近い順にして、打った人の意図に近い型式を上に置く。並びを決めるだけで、どれも確定はさせない。
 */
function kindRank(d) {
  if (isExactInput(d)) return 0;
  return { same: 1, decimal: 2, partialDecimal: 3, partial: 3, extra: 4 }[matchKind(d)];
}

function doSearch() {
  const byModel = lookup(S.q);
  const same = byModel.filter(isSameSpelling);
  S.ambiguous = [];
  S.ambiguousTotal = 0;
  S.notFound = false;
  // ②へ直行するのは、型式名の一致が1件で、その綴りが小数点まで入力と合うときだけ（D120 追記34）。
  // 件数だけで決めると、FR-V520-75K で FR-V520-7.5K の②が確認なしで開く（相手の 75K が L なしで未登録のため1件になる）。
  // 一部一致の1件も綴りは合わないので一覧に出す。小数点を省いた入力（I21031 → I-210.31）も同じで、
  // 打った人が I-210.31 のつもりか、未登録の別の型式のつもりかをアプリは知らない
  if (byModel.length === 1 && same.length === 1) {
    // そのカテゴリへ切り替えて②へ（切り替えは select が行う）
    select(byModel[0].id);
    return;
  }
  // 入力と綴りの合う型式が無いときは、英字が1文字だけ多い型式も一覧に足す（FR-V520-75K → FR-V520L-75K）。
  // 綴りの合う型式があるときに足さないのは、打った綴りどおりの型式が登録にあるのに、別の型式を並べて迷わせないため。
  // 短い入力（「SC」）でも足さない（D120 追記43。判定は lookupExtraLetter の中）
  const extra = same.length ? [] : lookupExtraLetter(S.q).filter((d) => !byModel.includes(d));
  const byModelAll = [...byModel, ...extra];
  // 型式名で0件のときに限ってシリーズ名で探す（lookupSeries の JSDoc）。英字が1文字多い型式は型式名の一致として数える
  const bySeries = byModelAll.length ? [] : lookupSeries(S.q);
  const hits = byModelAll.length ? byModelAll : bySeries;
  S.ambiguousBy = byModelAll.length ? 'model' : 'series';
  // ここに来た一致は、件数が1件でも②へ進まず一覧で選ばせる。シリーズ名だけの一致も同じで、同じシリーズには
  // 容量違いが並び、今1件でも登録が増えれば別の型式になる。シリーズ名は型式を決めない（D118 追記）
  if (hits.length) {
    // loose では同じ綴りになる型式が複数ある。取り違えを防ぐため選ばせる。
    // normExact が入力と一致する候補は先頭に出すが、それでも確定はさせない。
    // 小数点を省いた入力（FRE82015K1）は 1.5K ではなく 15K と exact 一致するため、
    // 一致を根拠に確定させると「黙って10倍の機種を掴む」経路が復活する。
    // 同じ合い方の中はカテゴリの並び順にまとめる（D118 の決定）。同じカテゴリの行が
    // 隣り合うので、行頭のカテゴリ名と合わせて、どのカテゴリの型式かを取り違えにくい。
    // sort は安定なので、同じカテゴリの中は今までどおり登録順のまま。
    // シリーズ名の一致は綴りの合い方を比べる意味が無い（型式名は入力を含まない）ので、カテゴリの並びだけにする
    const rank = (d) => (S.ambiguousBy === 'model' ? kindRank(d) : 0);
    S.ambiguous = [...hits]
      .sort((a, b) => (rank(a) - rank(b)) || (categoryOrder(a) - categoryOrder(b)))
      .slice(0, AMBIGUOUS_MAX);
    S.ambiguousTotal = hits.length;
    render();
    return;
  }
  // 0件。以前はカテゴリの一覧を開いて選ばせたが、全カテゴリで探した結果なので
  // 開くべきカテゴリが決まらない。今のカテゴリの一覧を開くと、そこに有るかのように読める。
  S.notFound = true;
  render();
}

/** 入力の綴りと（小数点まで含めて）完全に一致するか。「入力と完全一致」バッジに使う */
function isExactInput(d) {
  return normExact(d.model) === normExact(S.q);
}

/** 入力の綴りと（小数点まで含めて。O と 0 は同じとみなす）合うか。②へ直行してよいかに使う（normSpelling の JSDoc） */
function isSameSpelling(d) {
  return normSpelling(d.model) === normSpelling(S.q);
}

/**
 * 型式を確定して②へ。型式のカテゴリへ切り替える。
 *
 * ②③はカテゴリの定義（specDefs・gate・rank）で描くので、S.cat を型式のカテゴリに
 * 合わせずに開くと、別カテゴリの判定で候補を出すことになる。上部の検索欄は全カテゴリから
 * 集める（D118）ので、Enter の1件一致だけでなく、サジェストや曖昧一致リストの行を
 * 選んだときも別カテゴリになりうる。だから切り替えは選ぶ経路すべてが通るここで行う。
 * メーカーの絞り込みと一覧の開閉は前のカテゴリのものなので持ち越さない。
 */
function select(id) {
  const d = store.byId.get(id);
  if (d && d.category !== S.cat) {
    S.cat = d.category;
    S.maker = ALL;
    S.browse = false;
  }
  S.matchedId = id;
  S.mounting = '';
  S.ambiguous = [];
  S.ambiguousTotal = 0;
  S.step = 2;
  render();
}

/**
 * 入力中の候補。型式名で0件のときだけ、シリーズ名で当たった型式を出す（Enter と同じ規則。
 * D118 追記）。どちらで当たったかを行の添え書きに使うので、`by` を一緒に返す。
 */
function suggestions() {
  const q = normLoose(S.q);
  if (q.length < 2) return { by: 'model', list: [] };
  const pool = searchPool();
  const pre = pool.filter((d) => normLoose(d.model).indexOf(q) === 0);
  const mid = pool.filter((d) => normLoose(d.model).indexOf(q) > 0);
  if (pre.length || mid.length) return { by: 'model', list: [...pre, ...mid].slice(0, 12) };
  return { by: 'series', list: lookupSeries(S.q).slice(0, 12) };
}

/**
 * サジェストの行。全カテゴリから出すので、どのカテゴリの型式かを型式より先に出す。
 *
 * 曖昧一致の一覧か「見つかりませんでした」が出ている間は出さない。Enter の結果と
 * 入力中の候補が同じ欄に2つ並ぶと、どちらが検索の結果なのか分からない
 * （曖昧一致は「選んでください」と言っているのに、上に別の並びの候補が出る）。
 * 入力が変わると input ハンドラが両方を消すので、そこから先はまたサジェストが出る。
 */
function suggestionRows() {
  if (S.ambiguous.length || S.notFound) return '';
  const { by, list } = suggestions();
  return list.map((d) => deviceRow(d, 'pick', { cat: true, series: by === 'series' })).join('');
}

/* ---------- 画面 ---------- */

function header() {
  const total = store.devices.length;
  return `<header>
    <h1>FA部品 互換サーチ</h1>
    <div class="sub">${allCategories().length}カテゴリ / ${total}型式 ・ 完全オフライン</div>
  </header>`;
}

function steps() {
  const labels = ['型式を検索', '仕様を確認', '互換品を表示'];
  return `<div class="steps">${labels.map((l, i) => {
    const n = i + 1;
    const cls = n === S.step ? 'on' : n < S.step ? 'done' : '';
    return `<div class="st ${cls}"><span class="sn">${n}</span><span class="sl">${esc(l)}</span></div>`;
  }).join('')}</div>`;
}

/**
 * カテゴリチップ。大分類は設けず全カテゴリを並べる。
 *
 * 以前は横一列＋横スクロールにしていたが、スマホでは画面外のカテゴリに
 * 気づけない（スクロールバーも出ない）。折り返して全件を一度に見せる。
 */
function categoryChips() {
  return `<div class="chiprow cats" role="tablist">${allCategories().map((c) => {
    const n = devicesOf(c.id).length;
    const on = c.id === S.cat ? ' on' : '';
    const dis = n === 0 ? ' empty' : '';
    return `<button class="chip${on}${dis}" role="tab" aria-selected="${c.id === S.cat}" data-act="cat" data-v="${esc(c.id)}">${esc(c.label)}<span class="cnt">${n}</span></button>`;
  }).join('')}</div>`;
}

function makerChips() {
  const makers = [ALL, ...makersOf(S.cat)];
  return `<div class="chiprow">${makers.map((m) =>
    `<button class="chip sm${m === S.maker ? ' on' : ''}" data-act="maker" data-v="${esc(m)}">${esc(m)}</button>`).join('')}</div>`;
}

/**
 * 一覧の1行。
 *
 * opts.spec を渡すと、主スペックではなくそのスペックをラベル付きで副表示にする。
 * 曖昧一致リストが「候補どうしで値が割れているスペック」を出すために使う。
 * 主スペック任せにすると、インバータのように主スペック（定格出力電流）が
 * 全件未登録のカテゴリで副表示が系列名に落ち、1.5kW と 15kW が同じ見た目になる。
 *
 * opts.cat を真にすると、型式より先にカテゴリ名を出す（「電磁接触器｜S-T100」）。
 * 上部の検索欄のサジェストと曖昧一致リストは全カテゴリから集めるので、綴りの似た
 * 別の機器（電磁接触器 S-T100 とサーマルリレー TH-T100 など）が1つの一覧に並ぶ。
 * カテゴリ名を型式より先に出すのは、D118 で取り違えを防ぐために決めた形。
 * 主スペックも行の型式のカテゴリで引く。今選んでいるカテゴリの定義で引くと、
 * 別カテゴリの行に、その行が持たないキーの値（「―」）や別の単位が出る。
 */
function deviceRow(d, act, opts = {}) {
  // 登録の無いカテゴリの型式でも行は描く（ラベルの `?.label || d.category`、distinguishingSpec の
  // `!category` と同じ備え）。primarySpec は undefined で例外になり、一覧ごと描けなくなる
  const rowCat = getCategory(d.category);
  const sd = opts.spec || (rowCat ? primarySpec(rowCat) : null);
  const spec = formatSpec(sd, d);
  let sub;
  if (opts.spec) {
    // 識別用の指定時は「―」であること自体が識別材料なので、系列名にすり替えない
    sub = `${esc(opts.spec.label)} ${esc(spec)}`;
  } else {
    // 主スペックを持たない行（シリーズ単位のマスクなど）は「―」だけになるので系列名を出す
    sub = esc(spec === '―' && d.series ? d.series : spec);
  }
  const exact = opts.exact ? '<span class="badge b-exact">入力と完全一致</span>' : '';
  const cat = opts.cat ? `<span class="row-cat">${esc(rowCat?.label || d.category)}</span>｜` : '';
  // シリーズ名で当たった行は、型式名では当たっていないことを行ごとに言う（D118 追記）。
  // 書かないと、入力した綴りを含まない型式がなぜ並んでいるのか分からず、型式名の一致と読まれる。
  // `.badge`（折り返さない）にしないのは、シリーズ名が長いと狭い画面で行の枠からはみ出すため
  const series = opts.series ? `<span class="row-series">シリーズ名で一致（${esc(d.series || '')}）</span>` : '';
  // 綴りが入力と違う理由（D120 追記34）。小数点の位置違いは容量が10倍違うことがあるので、件数の文だけでなく行ごとに言う
  const why = opts.why ? `<span class="row-why">${esc(opts.why)}</span>` : '';
  return `<button class="row" data-act="${act}" data-v="${esc(d.id)}">
    <span class="row-main">${cat}<span class="mono">${esc(d.model)}</span> ${exact}${statusBadges(d)}</span>
    ${series}${why}<span class="row-sub">${esc(d.maker)} ・ ${sub}</span>
  </button>`;
}

/**
 * 曖昧一致リスト。
 *
 * 「取り違えを防ぐため選んでください」と言う以上、見分ける材料を必ず添える。
 * 候補どうしで値が割れているスペックを1つ選んで全行に併記し、その差が大きい
 * ときは何倍違うのかまで警告文に書く（1.5kW と 15kW の取り違えは誤発注になる）。
 *
 * 全カテゴリから集める（D118）ので、見分けるスペックはカテゴリごとに選ぶ。
 * スペックの定義（キー・単位）はカテゴリのものなので、別カテゴリの行どうしで
 * 値を比べると、単位の違う数字を並べて「何倍違う」と言うことになる。
 * 候補が1つのカテゴリに収まるとき（FR-E820 の 1.5K / 15K など）は今までと同じ結果になる。
 */
function ambiguousPanel() {
  if (!S.ambiguous.length) return '';
  const groups = new Map();
  for (const d of S.ambiguous) {
    if (!groups.has(d.category)) groups.set(d.category, []);
    groups.get(d.category).push(d);
  }
  const specOf = new Map([...groups].map(([id, ds]) => [id, distinguishingSpec(getCategory(id), ds)]));
  // 全候補が完全一致（S-N10 / SN10 のようにハイフン差だけの組）ならバッジは選別の
  // 役に立たないので出さない。一部だけが一致するときに絞り込みの手がかりになる
  const exactCount = S.ambiguous.filter(isExactInput).length;
  const marksExact = exactCount > 0 && exactCount < S.ambiguous.length;
  const byModel = S.ambiguousBy === 'model';
  const kinds = byModel ? S.ambiguous.map(matchKind) : [];
  const rows = S.ambiguous
    .map((d, i) => deviceRow(d, 'pick', { spec: specOf.get(d.category), exact: marksExact && isExactInput(d), cat: true,
      series: !byModel, why: byModel ? KIND_NOTE[kinds[i]] : '' }))
    .join('');
  const spread = [...groups].map(([id, ds]) => spreadNote(specOf.get(id), ds)).join('');
  // 件数の文は切り捨て前の総数を言う。表示した件数を言うと、21件以上でも「20 件あります」になる
  const total = Math.max(S.ambiguousTotal, S.ambiguous.length);
  const cut = total > S.ambiguous.length
    ? `<div class="amber">${total} 件中 ${S.ambiguous.length} 件を表示。型式をもう少し入力してください。</div>` : '';
  // 見出しは、並べた型式と入力の合い方を事実どおりに言う。
  // - シリーズ名だけの一致は「同じ綴りの型式」ではない（型式名は違う）
  // - 英字が1文字多い型式（D120 追記34）は、ハイフン・小数点を落としても入力と同じ綴りにならない
  // - 一部一致だけの一覧（same も decimal も無い）は、ハイフン・小数点を落としても入力と同じ綴りにならない。
  //   「同じ綴りに読める」と言うと、下の「綴りが合う型式は無い」と食い違って読める
  const lead = S.ambiguousBy === 'series'
    ? `型式名には一致せず、シリーズ名に入力を含む型式が ${total} 件あります。`
    : kinds.includes('extra')
      ? `入力に近い綴りの型式が ${total} 件あります。`
      : !kinds.includes('same') && !kinds.includes('decimal')
        ? `入力を型式名に含む型式が ${total} 件あります。`
        : `入力と同じ綴りに読める型式が ${total} 件あります。`;
  // 入力と綴りの合う型式が一覧に無いときは、そのことと、どう違う型式を並べたかを言う（D120 追記34）。
  // 1件だけの一覧で理由を言わないと、なぜ②へ進まなかったのかが分からず、行をそのまま押してしまう
  const differ = byModel && !kinds.includes('same')
    ? differNote(kinds, S.ambiguous.some((d) => d.modelScope === 'series')) : '';
  return `<div class="warn"><div>⚠ ${lead}
      ${differ}${spread}取り違えを防ぐため、目的の型式を選んでください。</div>${cut}</div>
    <div class="rows">${rows}</div>`;
}

/**
 * 入力と綴りの合う型式が無い一覧の断り書き（D120 追記34）。並べた型式の合い方を、一覧に有るものだけ名指しする。
 * 一覧に無い合い方まで言うと、例えば「小数点の位置が違う型式」を探して一覧を読み直させることになる。
 *
 * シリーズ単位のレコード（`SGDM / SGDH / SGDP / SGDJ / SGDD` など）が並ぶときは「登録にありません」と言わない。
 * 入力の SGDM はそのシリーズの記載に含まれていて、打った型式が登録から漏れているわけではない。
 * 確定させない理由は、シリーズ単位の記載が型式を1つに決めないことのほうなので、それを言う。
 */
function differNote(kinds, hasSeriesScope) {
  const parts = [];
  if (kinds.some((k) => k === 'decimal' || k === 'partialDecimal')) parts.push('入力と小数点の位置が違う型式');
  if (kinds.includes('extra')) parts.push('入力より英字が1文字多い型式');
  if (kinds.includes('partial')) parts.push('入力を型式名の一部に含む型式');
  const head = hasSeriesScope
    ? '入力と綴り（小数点の位置まで）が同じ型式名は一覧にありません。シリーズ単位の記載は型式を1つに決めないので、確定させずに選ばせます。'
    : '入力と綴り（小数点の位置まで）が合う型式は登録にありません。';
  return `<b class="amber">${head}
    並べたのは${parts.join('・')}です。</b>`;
}

/** 識別スペックの開きが大きいときに、何倍違うのかを名指しする */
function spreadNote(sd, devices) {
  if (!sd) return '';
  const vals = devices.map((d) => d.specs?.[sd.key]).filter((v) => typeof v === 'number' && v > 0);
  if (vals.length < 2) return '';
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const ratio = hi / lo;
  if (ratio < 2) return '';
  return `<b class="amber">${esc(sd.label)}が ${esc(formatSpecValue(sd, lo))} と ${esc(formatSpecValue(sd, hi))} で
    約${num(Math.round(ratio * 10) / 10)}倍違います。</b>`;
}

/**
 * 上部の検索欄（D118）。
 *
 * 型式の欄は画面に1つだけ置き、カテゴリのチップより上に出す（依頼者の要望「型式を記入する欄は
 * 上部に配置したい」）。チップの下（カテゴリの中）に置くと、選んだカテゴリの中だけを探す欄に読める。
 * 欄の文言に「全カテゴリから探します」と書くのも同じ理由。
 */
function searchPanel() {
  return `<div class="panel gsearch">
      <label class="lbl" for="q">型式を入力（全カテゴリから探します）</label>
      <div class="searchbar">
        <input id="q" type="search" autocomplete="off" autocapitalize="off" spellcheck="false"
               value="${esc(S.q)}" placeholder="例: S-T10 / TH-T18 / E2E-X4D1" />
        <button class="btn primary" data-act="search">検索</button>
      </div>
      <div id="sug">${suggestionRows()}</div>
      <div id="searchmsg">${S.notFound ? '<div class="warn"><div>全カテゴリで見つかりませんでした。</div></div>' : ''}
      ${ambiguousPanel()}</div>
    </div>`;
}

function viewSearch() {
  const cat = category();
  const list = filtered();
  const empty = devicesOf(S.cat).length === 0;

  let body = `${searchPanel()}${categoryChips()}`;

  if (empty) {
    body += `<div class="panel empty-note">
      <b class="amber">${esc(cat.label)}は実在確認済みのデータが未登録です。</b>
      <div>組み合わせ生成による型式は、実在しない品番を候補に出し誤発注を招くため表示していません。
      メーカー型式表で確認できたものから順次登録します。</div>
    </div>`;
  } else {
    body += `<div class="panel">
      <button class="btn ghost wide" data-act="browse">${S.browse ? '一覧を閉じる' : `一覧から選ぶ（${list.length}件）`}</button>
      ${S.browse ? `${makerChips()}<div class="rows scroll">${list.map((d) => deviceRow(d, 'pick')).join('')}</div>` : ''}
    </div>`;
  }
  return body;
}

/**
 * ②確認画面。
 *
 * **出典行（`.evidence`）は操作ボタンより後ろに置く。** 出典は「表示された仕様を
 * 疑ったときに読むもの」で、交換作業中の動線には要らない。仕様欄と外形図の間に
 * 置いていたときは、`srcNote` を持つレコードでこの1行が画面1枚分を占めていた
 * （MS3749-A-O25 で813字。うち現場が見る状態表示は「型式 確認済 / 寸法 確認済 /
 * 仕様 確認済」の18字だけで、残り795字は出典の本文）。ボタンの手前にあると、
 * 「この仕様で互換品を表示」へ到達するまでにその本文をスクロールで越えることになる。
 *
 * 位置を変えただけで、出典の内容も文言も削っていない（出典は削らない約束）。
 * 行そのものは DOM に残るので、`.evidence .badge` の折り返しは今までどおり効く。
 */
function viewConfirm() {
  const m = matched();
  const cat = category();
  if (!m) return viewSearch();

  const options = mountingOptions(devicesOf(S.cat));
  const chain = successorChain(m, store.byId);
  const disc = discontinuedNote(m, store.byId);

  return `<div class="panel">
      <div class="card-head">
        <div>
          <div class="maker">${esc(m.maker)} ${statusBadges(m)}</div>
          <div class="model mono big">${esc(m.model)}</div>
        </div>
      </div>
      ${scopeNote(m)}
      ${disc}
      ${noteBox(m)}
      ${warningBox(m)}
      ${chain.length ? `<div class="cmp cmp-info"><b>後継品</b><span>${[m, ...chain].map((d) => esc(d.model)).join(' → ')}</span>${replacementLine(m)}</div>` : ''}
      ${specGrid(cat, m)}
      ${m.evidence?.dims?.state === 'verified' && m.dims ? dimDiagram(m.dims, m.holes)
        // 外形寸法を持たないと宣言したカテゴリでは「未確認」と言わない（D100）。確かめていないのではなく
        // 持たない値で、取付穴は仕様欄に出して資料で比べているので、その置き場所を案内する
        : holdsNoDims(m) ? '<div class="dim-none">外形寸法は登録していません（取付穴は仕様欄で比べます）。</div>'
        : '<div class="dim-none">外形寸法は未確認のため図を表示しません。</div>'}
      ${docLinksBlock(m, 'confirm')}
    </div>
    <div class="panel">
      ${options.length ? `<label class="lbl">取付方式（既設に合わせて選択）</label>
      <div class="chiprow">${options.map((o) =>
        `<button class="chip sm${(S.mounting || m.mounting) === o ? ' on' : ''}" data-act="mount" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>` : ''}
      <button class="btn primary wide" data-act="step" data-v="3">この仕様で互換品を表示</button>
      <button class="btn ghost wide" data-act="step" data-v="1">型式を選び直す</button>
      <div class="evidence">${evidenceRow(m)}</div>
    </div>`;
}

function viewResult() {
  const m = matched();
  const cat = category();
  if (!m) return viewSearch();
  const ps = primarySpec(cat);
  const ctx = { mounting: S.mounting };
  const list = computeCompatibles(m, cat, ctx);

  /**
   * 候補を根拠で段に分ける（`src/core/tiers.mjs`）。判定そのもの（gate / rank / 並び順）は触らず、
   * `computeCompatibles` が返した順番のまま `isSuccessor` で振り分け、下の2段は口から足すだけ。
   * どのカテゴリの `rank` も後継品を先頭に置くので、分けても候補の前後関係は変わらない。
   */
  const tiers = tiersOf(list, m, cat, ctx);
  const succ = tiers.successor;
  const judged = tiers.exact;
  const lower = [...tiers.classMatch, ...tiers.rework];
  const filled = TIERS.filter((t) => tiers[t.id].length > 0);
  /**
   * 見出しは「中身のある段が2つ以上」または「下の段に中身がある」とき、中身のある段にだけ出す。
   * 片方しか無い列に見出しを付けても、対比する相手がいないので情報が増えない
   * （旧機種インバータ30件は必ず後継1件）。後者を足すのは、下の段の候補が見出し無しで並ぶと
   * 判定条件がすべて一致した候補と区別できないため（設計 1-3）。
   * 口を宣言しないカテゴリでは下の段が空なので、「後継品と判定候補の両方」という今の規則と同じになる。
   */
  const split = filled.length >= 2 || lower.length > 0;
  /**
   * 判定側の見出しは、口を宣言したカテゴリだけ設計 1-1 の「判定条件がすべて一致」にする。
   * 宣言していないカテゴリは今の見出しのまま（D13）。接触器・サーマルは窓や重なり率で拾うので、
   * 「すべて一致」と名乗ると「値が一致」と読まれる（S-N35 34A の候補に 26A が並ぶ）。
   */
  const tiered = typeof cat.alternates === 'function';
  const title = (id) => (id === 'exact' && !tiered ? '当アプリの判定による候補' : TIERS.find((t) => t.id === id).title);

  /**
   * 合算した件数は、根拠の違う候補を1つの数字にまとめてしまう。分けたときだけ内訳を出す。
   * 段を持つカテゴリでは合計を「互換品候補」と呼ばず、段ごとの件数だけにする（D9）。
   * 理由は同じで、下の段まで足すと、根拠の違う候補がさらに1つの数字に溶ける（設計 1-4）。
   */
  const count = !split
    ? `互換品候補 ${list.length}件`
    : tiered
      ? filled.map((t) => `${title(t.id)} ${tiers[t.id].length}件`).join(' / ')
      : `互換品候補 ${list.length}件（メーカー指定の後継品 ${succ.length}件 / 当アプリの判定による候補 ${judged.length}件）`;

  // 型式を画面で最大に見せる場所なので、生産終了バッジは他の呼び出し箇所と同様にここでも出す。
  // バッジが無いと「発注してはいけない型式」が一番目立つ見た目になる。
  const head = `<div class="panel">
    <div class="result-head">
      <span class="mono big">${esc(m.model)}</span>${statusBadges(m)}
      <span class="sub">${esc(m.maker)} ・ ${esc(formatSpec(ps, m))}</span>
    </div>
    <div class="sub">${esc(count)}</div>
    ${loadCheckNote(cat, belowCount(cat, m, [...list, ...lower]))}
  </div>${fieldQuestionsPanel(fieldQuestionsOf(cat, m))}`;

  /**
   * 0件の理由はカテゴリごとに違う。説明を持っているカテゴリにはそれを言わせる。
   *
   * 既定文に書けるのは**どのカテゴリでも真であること**だけ。ここには以前
   * 「互換候補が登録されていません。電気的に成立しない組み合わせ（出力極性・配線本数の
   * 相違）は候補から除外しています」が置かれていたが、この2条件は `sensorGate` にしか
   * 無く、インバータ・接触器・電磁開閉器・サーマルの gate は参照していない。
   * 存在しない除外理由を9カテゴリ共通の既定文として名乗っていたことになる
   * （文面はセンサー4カテゴリの `emptyNote` へ移した）。
   *
   * 同じ理由で「登録されていません」とも断定しない。0件は登録の有無とは限らず、
   * 同クラス・同相の型式が登録済みで判定の窓を外れているだけのこともある
   * （インバータの0件20件がこれ）。書けるのは「このアプリは候補を出せなかった」まで。
   */
  const empty = cat.emptyNote(m) ||
    `<b class="amber">互換品候補は見つかりませんでした。</b>
     <div>このカテゴリの判定条件を満たす型式が、登録データの中にありませんでした。
     判定に使えるのは登録された値だけなので、置換えできる型式が無いことを意味するものでは
     ありません。メーカーの選定資料で確認してください。</div>`;
  /**
   * カードに渡す添字は分割前の通し番号のまま。
   *
   * `candidateCard` は添字0に「候補No.1」バッジを付ける。ゾーンごとに数え直すと、
   * 公式後継の隣で判定候補の先頭が「候補No.1」を名乗ることになり、
   * 分けた意味（根拠が違う）が見た目で消える。下の段は `list` に無いので -1 になり、
   * どんな場合もバッジが付かない（設計 1-5）。
   *
   * 後継のカードも、`onSuccessor` の行が「同じ」でなかったときは `tiersOf` が作り直した別のオブジェクトなので
   * -1 になる（D101）。それで困らないのは、添字を読むのが「候補No.1」のバッジだけで、`candidateCard` は後継のカードに
   * 添字に関わらず「メーカー後継品」のバッジを付け、「候補No.1」を付けないため。後継のカードの添字の値は画面に出ない。
   */
  const zone = (cs) => cs.map((c) => candidateCard(cat, m, c, list.indexOf(c))).join('');
  const LOWER_NOTES = {
    classMatch: '判定条件の一部で登録値が基準と違います。違いは各候補の確認項目に示します。',
    rework: '配線の変更または台数の追加を前提にした候補です。確認項目と現場への問いを確かめてください。',
  };
  const lowerZone = (id) => (tiers[id].length
    ? zoneHead(id, title(id), LOWER_NOTES[id]) + zone(tiers[id]) : '');
  /**
   * 判定条件がすべて一致が0件で下の段があるときは、下の段の前に1行出す（D8。依頼者の決定）。
   * カテゴリの0件パネルは全段が0件のときだけ。見出しの「見つかりませんでした」が下の段と矛盾する。
   */
  const noExact = judged.length === 0 && lower.length > 0
    ? '<div class="panel tier-none">判定条件がすべて一致する候補はありません。</div>' : '';
  /**
   * 段を分けないときに描く並び。`list` の並びのまま、後継のカードだけを `tiersOf` が返したもの（`succ`）に差し替える。
   * `list` は `tiersOf` を通る前の配列なので、そのまま描くと、`onSuccessor` の行が「同じ」でなかった後継のカード
   * （確認項目・やることを付けて作り直したもの。D101）が元のカードのまま出て、確認項目が画面から消える。
   * 後継の段だけがあり、ほかの段が0件の基準機がこれに当たる（PR #91 で見つけた。`tools/test-extensibility.mjs` が
   * ダミーの基準機で見る）。判定一致のカードは差し替えないので同じオブジェクトのままで、`list.indexOf` の添字
   * （「候補No.1」）は変わらない。差し替えた後継のカードの添字は -1 になるが、上の `zone` の JSDoc のとおり困らない。
   */
  const succById = new Map(succ.map((c) => [c.id, c]));
  const unsplit = list.map((c) => (c.isSuccessor && succById.get(c.id)) || c);
  // `.zone-head` と `.card` は `#app` の直下に並べる（smoke の resultZones が直下の子で所属を決める）
  const body = !list.length && !lower.length
    ? `<div class="panel empty-note">${empty}</div>`
    : split
      ? (succ.length ? zoneHead('succ', 'メーカー指定の後継品') + zone(succ) : '')
        + (judged.length ? zoneHead('judged', title('exact'),
          'メーカーが後継として指定した型式ではありません。') + zone(judged) : '')
        + noExact + lowerZone('classMatch') + lowerZone('rework')
      : zone(unsplit);

  return `${head}${body}
    <div class="panel">
      <button class="btn ghost wide" data-act="step" data-v="2">仕様の確認に戻る</button>
      <button class="btn ghost wide" data-act="reset">最初からやり直す</button>
    </div>
    <div class="foot">表示内容はカタログ値に基づく参考情報です。発注前にメーカー仕様書で確定してください。</div>`;
}

/* ---------- 描画 ---------- */

function render() {
  const app = document.getElementById('app');
  const view = S.step === 1 ? viewSearch() : S.step === 2 ? viewConfirm() : viewResult();
  app.innerHTML = header() + steps() + view;

  const q = document.getElementById('q');
  if (q) {
    q.addEventListener('input', () => {
      S.q = q.value;
      S.notFound = false;
      S.ambiguous = [];
      S.ambiguousTotal = 0;
      // iOS Safari 対策: 入力中は全体を再描画せず候補欄だけ差し替える
      const sug = document.getElementById('sug');
      if (sug) sug.innerHTML = suggestionRows();
      // 前の Enter の結果（曖昧一致の一覧・見つかりませんでした）も消す。状態だけ消して画面に残すと、
      // 今の入力とは別の入力の結果が、今の入力の結果として読める。再描画はしないので枠ごと空にする
      const msg = document.getElementById('searchmsg');
      if (msg) msg.innerHTML = '';
    });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); q.blur(); doSearch(); }
    });
  }
  window.scrollTo(0, 0);
}

const ACTIONS = {
  cat(v) {
    S.cat = v;
    S.q = ''; S.maker = ALL; S.matchedId = null; S.step = 1;
    S.notFound = false; S.ambiguous = []; S.ambiguousTotal = 0; S.browse = false;
  },
  maker(v) { S.maker = v; },
  pick(v) { select(v); return true; },
  mount(v) { S.mounting = v; },
  search() { doSearch(); return true; },
  browse() { S.browse = !S.browse; },
  step(v) { S.step = Number(v); },
  reset() { S.q = ''; S.matchedId = null; S.mounting = ''; S.step = 1; S.notFound = false; S.ambiguous = []; S.ambiguousTotal = 0; S.browse = false; },
};

export function start() {
  S.cat = allCategories().find((c) => devicesOf(c.id).length > 0)?.id || allCategories()[0].id;
  document.getElementById('app').addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const fn = ACTIONS[t.dataset.act];
    if (!fn) return;
    if (fn(t.dataset.v) === true) return; // 自前で render 済み
    render();
  });
  render();
}
