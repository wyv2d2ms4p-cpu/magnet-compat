/**
 * 電源（DC 電源・冗長モジュール）。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` の 6章（D109。カテゴリを分けたこと）と 8章（D111。比べ方）。
 * 型式と値の出典は各レコードの `evidence`（Phoenix Contact のデータシートを WebFetch で読んだ）。
 *
 * **種類（DC 電源・冗長モジュール）が同じ型式の中で比べる**（D111）。冗長モジュールは電源の出力を受けて
 * 束ねる機器で、DC 電源の代わりにはならない。種類が違う組はどの段にも出さない。
 *
 * **候補にする条件**（値が片方に無い組は出さない。値の不在を「同じ」とみなす経路を作らない。`CLAUDE.md`）
 * - DC 電源（8-2）… 出力電圧（公称）が同じ／入力の種類（交流・直流・相数）が基準機の入力を含み、
 *   入力電圧の範囲が基準機の範囲を含む／定格出力電流が基準機と同じか大きい。
 *   定格出力電流が小さい型式は出さない（D111。依頼者の選択肢「出さない」）。負荷が今の電流を流している以上、
 *   小さい電源は過負荷で止まる・垂下するおそれがあり、確認項目で済む違いではないため。
 * - 冗長モジュール（8-3）… 入力の数が同じ／入力電圧の範囲が基準機の範囲を含む／
 *   入力1つあたりの定格電流と定格出力電流が基準機と同じか大きい。
 *
 * **段の分け方**
 * - DC 電源の上の段（`gate`。「判定条件がすべて一致」）… 上の条件に加えて、出力電圧の調整範囲が基準機の範囲を含み、
 *   端子の方式と DIN レールの種類が同じもの（8-2）。それ以外は下の段（`alternates`。「分類が一致・違いあり」）。
 *   段の名前はリミットスイッチと同じ `classMatch`（`docs/design-common-alternates.md` 1-1。段の名前はコアが持つ）。
 * - 冗長モジュールは 8-3 に上の段の条件が無く、確認項目（端子・外形・電圧の下がり）だけが決まっている。
 *   確認項目はコアが下の段のカードにしか出さない（`tiersOf`）ので、候補は全部下の段に出す。
 *   上の段に出すと、8-3 が決めた確認項目が画面に1つも出なくなる。
 *
 * **後継（`successorId`）は、条件を問わず後継として先頭に出す**（D120 追記14。ほかのカテゴリと同じ）。
 * D111 では後継を持たせず、「登録するときは、その資料に合わせて決め直す」としていた。オムロンの推奨代替品の資料
 * （S82J → S8FS-G など）は、直流で受けられる範囲が狭くなる組・出力電流が小さくなる組（5V の 20A → 16A）も推奨代替にしている。
 * 候補の条件で落とすと、メーカーが指定した代替が画面から消える。その代わり、条件が見ていた違い（入力電圧・出力電流）と
 * 外形・端子を、後継のカードの確認項目に出す（`checkDefs` の `onSuccessor`）。
 * Phoenix Contact の3型式は後継を持たないまま（TRIO3 を 2866310 の後継と書いた公式の資料が無い。D111）。
 */
import { registerCategory } from '../core/registry.mjs';
import { devicesOf } from '../core/store.mjs';
import { preferTrue } from '../core/compat.mjs';
import { MAKER_TODO, compareValues, checkStateOf } from '../core/tiers.mjs';

/** 種類の綴り。データの `specs.powerType` はこの2つだけ（ほかの綴りは `powerKindOf` が止める） */
export const POWER_DC = 'DC電源';
export const POWER_REDUNDANCY = '冗長モジュール';

const POWER_INPUT_KINDS = ['交流', '直流'];

function powerIsNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 種類を読む。値が無ければ null（候補にしない）。知らない綴りは例外で止める。
 * 黙って null にすると、綴り間違いの型式が候補から消えるだけで気づけない（`CLAUDE.md`「書式違いは NG にする」）。
 */
export function powerKindOf(d) {
  const t = d.specs?.powerType;
  if (t === undefined) return null;
  if (t !== POWER_DC && t !== POWER_REDUNDANCY) throw new Error(`${d.model}: specs.powerType「${t}」は ${POWER_DC}・${POWER_REDUNDANCY} のどちらでもありません`);
  return t;
}

/**
 * 入力の範囲の配列を読む。無ければ null。書式が違えば例外で止める（上と同じ理由）。
 * 交流は相数を必ず持ち、直流は持たない。相数の無い交流を許すと、相数の比べを素通りする組ができる。
 */
function powerInputsOf(d) {
  const list = d.specs?.inputRanges;
  if (list === undefined) return null;
  if (!Array.isArray(list) || !list.length) throw new Error(`${d.model}: specs.inputRanges は空でない配列です`);
  for (const r of list) {
    const bad = !r || !POWER_INPUT_KINDS.includes(r.kind) || !powerIsNum(r.minV) || !powerIsNum(r.maxV) || r.minV > r.maxV
      || (r.kind === '交流' ? !Number.isInteger(r.phases) : 'phases' in r);
    if (bad) throw new Error(`${d.model}: specs.inputRanges の要素の書式が違います: ${JSON.stringify(r)}`);
  }
  return list;
}

/**
 * 候補 a の入力が、基準 m の入力を全部含むか（D111 の条件3）。
 * 基準機が受ける入力の種類（交流の相数ごと・直流）の1つ1つについて、候補に同じ種類の入力があり、
 * その範囲が基準機の範囲を含むことを見る。基準機が直流でも受ける型式なら、候補も直流を受けないと出さない
 * （今その盤が直流で給電しているかは画面から分からないので、受けられない入力がある候補を出さない側に倒す）。
 */
export function powerInputsCover(a, m) {
  const ia = powerInputsOf(a);
  const im = powerInputsOf(m);
  if (!ia || !im) return false;
  return im.every((b) => ia.some((c) => c.kind === b.kind
    && (b.kind === '直流' || c.phases === b.phases)
    && c.minV <= b.minV && b.maxV <= c.maxV));
}

/** 候補の値が基準以上か。片方でも数値でなければ false（大小の分からない組を出さない） */
function powerAtLeast(a, m, key) {
  const av = a.specs?.[key];
  const mv = m.specs?.[key];
  return powerIsNum(av) && powerIsNum(mv) && av >= mv;
}

/**
 * 候補にする条件（どの段に出すかの前の、出すか出さないか）。8-2 の 1〜4 と 8-3 の 1〜4。
 */
export function powerCandidate(a, m) {
  const ka = powerKindOf(a);
  const km = powerKindOf(m);
  if (!ka || !km || ka !== km) return false;
  if (km === POWER_DC) {
    const va = a.specs?.outputVoltageV;
    const vm = m.specs?.outputVoltageV;
    if (!powerIsNum(va) || !powerIsNum(vm) || va !== vm) return false;
    return powerInputsCover(a, m) && powerAtLeast(a, m, 'ratedOutputCurrentA');
  }
  const na = a.specs?.inputCount;
  const nm = m.specs?.inputCount;
  if (!Number.isInteger(na) || !Number.isInteger(nm) || na !== nm) return false;
  return powerInputsCover(a, m)
    && powerAtLeast(a, m, 'ratedInputCurrentPerInputA')
    && powerAtLeast(a, m, 'ratedOutputCurrentA');
}

function powerHas(v) {
  return v !== undefined && v !== null && v !== '';
}

/**
 * 上の段の条件（8-2。DC 電源だけ）。出力電圧の調整範囲が基準機の範囲を含み、端子の方式と DIN レールの種類が同じ。
 * 調整範囲はコアの確認項目と同じ `fits` で比べる。段の判断と確認項目の印が別の比べ方だと、
 * 上の段なのに「現場で確認」の範囲がある、という食い違いが起きうる。
 * 冗長モジュールは常に false（ファイル冒頭の JSDoc。8-3 に上の段の条件が無い）。
 */
export function powerUpperTier(a, m) {
  if (powerKindOf(m) !== POWER_DC) return false;
  const adj = compareValues('fits', m.specs?.outputVoltageAdjustV, a.specs?.outputVoltageAdjustV);
  if (checkStateOf(adj) !== 'same') return false;
  for (const key of ['terminal', 'dinRail']) {
    const av = a.specs?.[key];
    const mv = m.specs?.[key];
    if (!powerHas(av) || !powerHas(mv) || JSON.stringify(av) !== JSON.stringify(mv)) return false;
  }
  return true;
}

const powerTerminalText = (v) => (v.input === v.output ? `${v.input}（入力・出力）` : `入力 ${v.input}／出力 ${v.output}`);
const powerRange = (v) => `${v.min}〜${v.max}V`;
const powerYesNo = (b) => (b ? '可' : '不可');

/**
 * 外形の確認項目の値。幅・高さ・奥行きと上下の空きの両方があるときだけ返す（片方でも無ければ「未登録」）。
 * DIN レールに付けたときの奥行きは、資料が別に書いている型式だけが持つ。比べる値に入れるのは、
 * 盤の奥行きに効く値が違えば違いとして出すため。
 */
function powerOutline(d) {
  const { dims } = d;
  const cl = d.specs?.installClearanceMM;
  if (!dims || !powerIsNum(dims.w) || !powerIsNum(dims.h) || !powerIsNum(dims.d)) return undefined;
  if (!cl || !powerIsNum(cl.top) || !powerIsNum(cl.bottom)) return undefined;
  const v = { w: dims.w, h: dims.h, d: dims.d, top: cl.top, bottom: cl.bottom };
  if (powerIsNum(d.specs?.railMountedDepthMM)) v.railDepth = d.specs.railMountedDepthMM;
  return v;
}
const powerOutlineText = (v) => `幅${v.w}×高さ${v.h}×奥行き${v.d}mm`
  + `${v.railDepth !== undefined ? `（DIN レールに付けたときの奥行き ${v.railDepth}mm）` : ''}、上下の空き ${v.top}mm／${v.bottom}mm`;

/**
 * 後継のカードで比べる外形。幅・高さ・奥行きだけで、上下の空きは見ない。
 * `powerOutline` は上下の空きが無い型式を「未登録」にする。推奨代替品の資料（オムロン）には外形図があって上下の空きが無いので、
 * そのまま使うと、資料で分かっている外形の違いが後継のカードに出ない。`powerOutline` を緩めないのは、
 * 上下の空きが両方とも分からない組を、下の段で「外形（上下の空きを含む）が同じ」と出さないため。
 */
function powerBody(d) {
  const { dims } = d;
  if (!dims || !powerIsNum(dims.w) || !powerIsNum(dims.h) || !powerIsNum(dims.d)) return undefined;
  return { w: dims.w, h: dims.h, d: dims.d };
}

/** 並列・直列運転の可否。両方が真偽値のときだけ返す */
function powerConnection(d) {
  const p = d.specs?.parallelConnection;
  const s = d.specs?.seriesConnection;
  if (typeof p !== 'boolean' || typeof s !== 'boolean') return undefined;
  return { parallel: p, series: s };
}

/** 確認項目の行を、基準機の種類で出し分ける（候補は同じ種類だけなので、基準機を見れば足りる） */
const powerOnlyDC = (m) => powerKindOf(m) === POWER_DC;
const powerOnlyRedundancy = (m) => powerKindOf(m) === POWER_REDUNDANCY;
/**
 * 後継のカードだけに出す行。下の段の候補は `powerCandidate` が入力の範囲と出力電流を見て通しているので、
 * 下の段にも出すと、いつも問題の無い行が増えるだけになる。後継はその条件を通らないので、ここで見せる。
 */
const powerOnSuccessorCard = (m, c, place) => place?.tier === 'successor';
const powerInputText = (list) => list.map((r) => `${r.kind} ${r.text}`).join('／');

registerCategory({
  id: 'power',
  label: '電源',
  group: 'power',
  /**
   * 宣言順は見分けやすい順（README「データの約束」）。現物の銘板で最初に読めるのは出力の電圧と電流なので先にした。
   * 主スペックは定格出力電流（冗長モジュールは出力電圧（公称）を持たないため、全型式が持つほうにした）。
   */
  specDefs: [
    { key: 'outputVoltageV', label: '出力電圧', unit: 'V', format: (v) => `${v}V` },
    { key: 'ratedOutputCurrentA', label: '定格出力電流', unit: 'A', primary: true, format: (v) => `${v}A` },
    { key: 'powerType', label: '種類' },
    { key: 'terminal', label: '端子の方式', format: powerTerminalText },
  ],
  // メーカー指定の後継品は条件を問わず候補にする（ファイル冒頭の JSDoc。D120 追記14）
  gate: (a, m) => a.id === m.successorId || (powerCandidate(a, m) && powerUpperTier(a, m)),
  rank: (a, b) => preferTrue(a.isSuccessor, b.isSuccessor),
  /**
   * 下の段。候補にする条件を満たし、上の段の条件を満たさない型式。並びは登録順。
   * `tiersOf` が上の段・後継の段に出た型式を除くが、口が返す集合の意味をはっきりさせるため、ここでも除く（limitswitch と同じ）。
   */
  alternates(m) {
    return devicesOf('power')
      .filter((a) => a.id !== m.id && a.id !== m.successorId && powerCandidate(a, m) && !powerUpperTier(a, m))
      .map((a) => ({ tier: 'classMatch', parts: [{ id: a.id, qty: 1 }] }));
  },
  /**
   * 下の段のカードの確認項目（8-2・8-3）。文面は事実と「何を確かめるか」まで。使えるかどうかは書かない
   * （`docs/design-common-alternates.md` 2-2）。
   */
  checkDefs: [
    /*
     * 後継のカードの行（D120 追記14）。入力は、範囲が1文字でも違えば「違う」にする。後継の範囲が広い組でも、
     * 製造時期で直流の範囲が変わる型式（S8FS-G）があり、範囲の書き方ごと読ませるほうが安全なため。
     */
    { key: 'inputRanges', label: '入力電圧', short: '入力電圧', onSuccessor: true, applies: powerOnSuccessorCard,
      read: (d) => powerInputsOf(d) || undefined, compare: 'equal', format: powerInputText,
      whenDiffers: '受けられる入力電圧の範囲が違います。今の給電（交流か直流か、電圧）が候補の範囲に入るか確かめてください。',
      todo: (r) => `今の給電（交流か直流か、電圧）が、候補の入力（${r.cand}）に入るか確かめる`,
      whenMissing: '入力電圧が登録されていません。カタログ・現物で確認してください。' },
    /*
     * 出力電流は「0 から定格まで」の区間にして `fits` で比べる。後継の定格が同じか大きければ「同じ」、小さければ
     * 「現場で確認」になる（今の負荷の電流が収まるかは現場でしか分からない）。
     */
    { key: 'ratedOutputCurrentA', label: '定格出力電流', short: '出力電流', onSuccessor: true,
      applies: (m, c, place) => powerOnSuccessorCard(m, c, place) && powerOnlyDC(m),
      read: (d) => d.specs?.ratedOutputCurrentA, compare: 'fits', compareBy: (v) => ({ min: 0, max: v }), format: (v) => `${v}A`,
      whenField: '定格出力電流が基準機より小さくなります。今の負荷の電流が候補の定格に収まるか確かめてください。',
      whenDiffers: '定格出力電流が違います。今の負荷の電流が候補の定格に収まるか確かめてください。',
      todo: (r) => `定格出力電流が小さくなる（候補：${r.cand}）。今の負荷の電流が収まるか確かめる`,
      whenMissing: '定格出力電流が登録されていません。カタログで、今の負荷の電流が足りるか確認してください。' },
    { key: 'body', label: '外形（幅・高さ・奥行き）', short: '外形', onSuccessor: true, applies: powerOnSuccessorCard,
      read: powerBody, compare: 'equal', format: (v) => `幅${v.w}×高さ${v.h}×奥行き${v.d}mm`,
      whenDiffers: '外形が違います。盤の取付場所に収まるか、取付穴・取付金具が合うかを確かめてください。',
      todo: (r) => `外形が違う（候補：${r.cand}）。盤の取付場所に収まるか、取付穴・取付金具が合うか確かめる`,
      whenMissing: '外形が登録されていません。カタログ・現物で確認してください。' },
    /*
     * 調整範囲は `fits`（基準の範囲が候補に収まれば「同じ」）。候補の範囲が狭いときは「現場で確認」になり、
     * 今の設定値が候補の範囲に入るかを確かめさせる（8-2）。設定値は盤ごとに違い、データからは分からない。
     */
    { key: 'outputVoltageAdjustV', label: '出力電圧の調整範囲', short: '調整範囲', applies: powerOnlyDC,
      read: (d) => d.specs?.outputVoltageAdjustV, compare: 'fits', format: powerRange,
      whenField: '出力電圧の調整範囲が基準機の範囲を含みません（一部だけ重なります）。今の設定値が候補の範囲に入るか確かめてください。',
      whenDiffers: '出力電圧の調整範囲が重なりません。今の設定値が候補の範囲に入るか確かめてください。',
      todo: (r) => `今の出力電圧の設定値が、候補の調整範囲（${r.cand}）に入るか確かめる`,
      whenMissing: '出力電圧の調整範囲が登録されていません。カタログ・現物で確認してください。' },
    { key: 'voltageDropV', label: '出力電圧が入力より下がる量', short: '電圧の下がり', applies: powerOnlyRedundancy,
      read: (d) => d.specs?.voltageDropV, compare: 'equal', format: (v) => `${v}V`,
      whenDiffers: '出力電圧が入力より下がる量が違います。負荷側に届く電圧が足りるか確かめてください。',
      todo: (r) => `出力電圧が入力より ${r.cand} 下がる。負荷側に届く電圧が足りるか確かめる`,
      whenMissing: '出力電圧が入力より下がる量が登録されていません。カタログで確認してください。' },
    { key: 'connection', label: '並列・直列運転の可否', short: '並列・直列', applies: powerOnlyDC,
      read: powerConnection, compare: 'equal', format: (v) => `並列 ${powerYesNo(v.parallel)}／直列 ${powerYesNo(v.series)}`,
      whenDiffers: '並列・直列運転の可否が違います。今、電源を並列・直列につないでいるか確かめてください。',
      todo: (r) => `並列・直列運転の可否が違う（候補：${r.cand}）。今、電源を並列・直列につないでいるか確かめる`,
      whenMissing: '並列・直列運転の可否が登録されていません。カタログで確認してください。' },
    { key: 'deratingFromC', label: '出力電力を下げ始める周囲温度', short: '出力を下げる温度', applies: powerOnlyDC,
      read: (d) => d.specs?.deratingFromC, compare: 'equal', format: (v) => `${v}℃から`,
      whenDiffers: '出力電力を下げ始める周囲温度が違います。盤内の温度と、そのときの負荷の電流を確かめてください。',
      todo: (r, m, c) => `候補は周囲温度 ${c.specs.deratingFromC}℃から出力電力を下げる。盤内の温度と、そのときの負荷の電流を確かめる`,
      whenMissing: '出力電力を下げ始める周囲温度が登録されていません。カタログで確認してください。' },
    { key: 'outline', label: '外形（幅・高さ・奥行き、上下の空き）', short: '外形',
      read: powerOutline, compare: 'equal', format: powerOutlineText,
      whenDiffers: '外形が違います。盤の取付場所に収まるか、上下の空きを取れるかを確かめてください。',
      todo: (r) => `外形が違う（候補：${r.cand}）。盤の取付場所に収まるか、上下の空きを取れるか確かめる`,
      whenMissing: '外形か上下の空きが登録されていません。カタログ・現物で確認してください。' },
    // 端子は後継のカードにも出す（コネクタ → ねじ、上向き → 正面で、線の処理が変わる。D120 追記14）
    { key: 'terminal', label: '端子の方式', short: '端子', onSuccessor: true,
      read: (d) => d.specs?.terminal, compare: 'equal', format: powerTerminalText,
      whenDiffers: '端子の方式が違います。工具と電線の処理（棒端子など）を確かめてください。',
      todo: (r) => `端子の方式が違う（候補：${r.cand}）。工具と電線の処理（棒端子など）を確かめる`,
      whenMissing: '端子の方式が登録されていません。現物で確認してください。' },
    /*
     * DIN レールの種類。上の段の条件（D111 8-2）に入れたのに確認項目に無いと、DIN レールだけが違う組が
     * 下の段に出て、表はすべて「同じ」に見える（違いがあるのに表に出ない）。上の段の条件と表の行をそろえる
     * （limitswitch の TIER_KEYS と checkDefs を同じ集合にしているのと同じ理由）。
     * 冗長モジュールは上の段の条件を持たない（8-3）ので、DC 電源にだけ出す。
     */
    { key: 'dinRail', label: 'DIN レールの種類', short: 'DIN レール', applies: powerOnlyDC,
      read: (d) => d.specs?.dinRail, compare: 'equal',
      whenDiffers: 'DIN レールの種類が違います。盤のレールにそのまま付くかを確かめてください。',
      todo: (r) => `DIN レールの種類が違う（候補：${r.cand}）。盤のレールにそのまま付くか確かめる`,
      whenMissing: 'DIN レールの種類が登録されていません。カタログ・現物で確認してください。' },
  ],
  /**
   * やることの並び。取り違えたときの影響が大きい順。
   * 後継のカードだけに出る入力電圧は、受けられない電圧をつなぐと壊れる・動かないので一番先、次に出力電流。
   * 出力電圧（調整範囲・電圧の下がり）は負荷に掛かる電圧そのものなので、下の段では先頭。次に、盤の電源の組み方
   * （並列・直列）と、暑いときに出力が足りなくなるか（低減の温度）。収まるか（外形）と付け方（端子）は後ろ。
   * 別メーカーの行は端子の前に置く（端子の並びの話なので、端子の方式と続けて読めるように）。
   */
  todoOrder: ['inputRanges', 'ratedOutputCurrentA', 'outputVoltageAdjustV', 'voltageDropV', 'connection', 'deratingFromC', 'body', 'outline', 'dinRail', MAKER_TODO, 'terminal'],
  summary(d) {
    const s = d.specs || {};
    const dash = '―';
    const kind = s.powerType;
    const inputs = Array.isArray(s.inputRanges) ? s.inputRanges.map((r) => (r.kind === '交流' ? `${r.kind}（${r.phases}相） ${r.text}` : `${r.kind} ${r.text}`)).join(' ／ ') : dash;
    const common = [
      { label: '種類', value: kind || dash },
      { label: '入力', value: inputs },
    ];
    const tail = [
      { label: '端子の方式', value: s.terminal ? powerTerminalText(s.terminal) : dash },
      { label: 'DIN レール', value: s.dinRail || dash },
      { label: '上下の空き', value: s.installClearanceMM ? `${s.installClearanceMM.top}mm／${s.installClearanceMM.bottom}mm` : dash },
      { label: '出力電力を下げ始める温度', value: powerIsNum(s.deratingFromC) ? `${s.deratingFromC}℃` : dash },
    ];
    if (kind === POWER_REDUNDANCY) {
      return [...common,
        { label: '入力の数', value: Number.isInteger(s.inputCount) ? String(s.inputCount) : dash },
        { label: '入力1つあたりの定格電流', value: powerIsNum(s.ratedInputCurrentPerInputA) ? `${s.ratedInputCurrentPerInputA}A` : dash },
        { label: '定格出力電流', value: powerIsNum(s.ratedOutputCurrentA) ? `${s.ratedOutputCurrentA}A` : dash },
        { label: '出力電圧が入力より下がる量', value: powerIsNum(s.voltageDropV) ? `${s.voltageDropV}V` : dash },
        ...tail];
    }
    return [...common,
      { label: '出力電圧（公称）', value: powerIsNum(s.outputVoltageV) ? `${s.outputVoltageV}V` : dash },
      { label: '出力電圧の調整範囲', value: s.outputVoltageAdjustV ? powerRange(s.outputVoltageAdjustV) : dash },
      { label: '定格出力電流', value: powerIsNum(s.ratedOutputCurrentA) ? `${s.ratedOutputCurrentA}A` : dash },
      { label: '出力電力', value: powerIsNum(s.outputPowerW) ? `${s.outputPowerW}W` : dash },
      { label: '並列・直列運転', value: powerConnection(d) ? `並列 ${powerYesNo(s.parallelConnection)}／直列 ${powerYesNo(s.seriesConnection)}` : dash },
      ...tail];
  },
  /**
   * 候補0件のときの説明。このカテゴリが候補にする条件だけを言う（ほかのカテゴリの除外理由を名乗らない。
   * `registerCategory` の emptyNote の既定の JSDoc）。条件は種類で違うので、基準機の種類で出し分ける。
   */
  emptyNote(m) {
    if (powerKindOf(m) === POWER_REDUNDANCY) {
      return '同じ種類（冗長モジュール）の中で、入力の数が同じで、入力電圧の範囲が基準機の範囲を含み、入力1つあたりの定格電流と定格出力電流が基準機と同じか大きい型式だけを候補にしています。登録の中に、この条件に合う型式がありません（値が登録されていない型式も候補にしません）。';
    }
    return '同じ種類（DC 電源）の中で、出力電圧（公称）が同じで、入力の種類（交流・直流・相数）と入力電圧の範囲が基準機を含み、定格出力電流が基準機と同じか大きい型式だけを候補にしています。登録の中に、この条件に合う型式がありません（値が登録されていない型式も候補にしません）。';
  },
});
