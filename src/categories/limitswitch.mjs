/**
 * リミットスイッチ・マイクロスイッチ（基本スイッチ）。
 *
 * 設計は `docs/design-limit-switch.md`、型式と値の出典は `docs/limit-switch-sources.md`。
 * 依頼者の決定の番号（D76〜D93・D100・D101）は設計文書2章。
 *
 * **候補にするかは取付穴の数とピッチで決める**（D77・D78・D93）。数とピッチが同じなら、
 * 金具の穴の位置を変えずに付け替えられる。違えばどの段にも出さない（金具の穴あけ・作り直しが要り、
 * 故障対応の応急の置き換えにならない）。数かピッチの値がどちらかに無い組も出さない
 * （値の不在を「同じ」とみなす経路を作らない。`CLAUDE.md`「検査を足すとき」）。
 * 穴の径は候補の条件にしない。ビス（ねじ）のサイズを変えれば取り付けられるので、径の違いは
 * 留意点として出す（D93。最初の版は径も候補の条件だった）。
 *
 * **数とピッチが同じ組の中で、段を2つに分ける**（D82・D89・D93）。
 * - 「判定条件がすべて一致」（`gate`）… `TIER_KEYS` の値がすべて両方にあり、すべて同じ
 * - 「分類が一致・違いあり」（`alternates`）… 数とピッチは同じで、それ以外
 * 「すべて一致」の段のカードには確認項目の表が出ない（コアの `tiersOf` は下の段にだけ
 * `checkRows` を呼ぶ）。違い（穴の径・定格・端子・防滴など）を留意点として見せるには、違う組を
 * 下の段に出すしかないので、`TIER_KEYS` と `checkDefs` を同じ項目にしてある。
 * 片方にしか無い項目を作ると、違いがあるのに「すべて一致」に入る組か、違いが無いのに
 * 下の段に入る組ができる（`tools/test-limit-switch.mjs` が両方が同じ集合であることを見る）。
 *
 * **既存の `holes`（`{w, h}`）は使わない**（設計文書4章）。基本スイッチの取付穴は「2つが1列」で、
 * 縦横の2つのピッチでは表せない。片方を 0 で埋めると「0 同士だから一致」になる（README「該当なし」）。
 * 外形寸法（`dims`）も持たないので、コアの寸法の比較（`holeMatch`・`dimDiff`）はこのカテゴリでは働かない。
 */
import { registerCategory } from '../core/registry.mjs';
import { devicesOf } from '../core/store.mjs';
import { MAKER_TODO } from '../core/tiers.mjs';

/**
 * 取付穴の数とピッチが同じか（候補にするかの条件。D77・D93）。2つの値がすべて両方にあり、
 * すべて同じときだけ true。穴の径は見ない（`TIER_KEYS` の `mountHoleDiameters` で段を分ける）。
 */
export function sameHolePattern(a, m) {
  const sa = a.specs || {};
  const sm = m.specs || {};
  if (!Number.isInteger(sa.mountHoleCount) || !Number.isInteger(sm.mountHoleCount)) return false;
  if (typeof sa.mountHolePitchMM !== 'number' || typeof sm.mountHolePitchMM !== 'number') return false;
  return sa.mountHoleCount === sm.mountHoleCount && sa.mountHolePitchMM === sm.mountHolePitchMM;
}

/**
 * 取付穴が径まで同じか。3つの値がすべて両方にあり、すべて同じときだけ true。
 * カードの「取付穴」のバッジに使う（径が違えば「△ 取付穴」）。候補にするかの条件ではない（D93）。
 *
 * 穴の径は**穴ごとの表記**の配列で比べる（D90）。オムロンの基本スイッチは2つの穴で径が違う
 * （φ4.36 と φ4.2）。Honeywell SM は資料に数値の径が無く、注記の表記を持つ（D90 の後半）。
 * 数値の径と注記の表記の組は綴りが違うので「同じ」にならない。読み替えて同じに倒す経路は作らない。
 */
/**
 * カードの「取付穴」のバッジの値。径まで同じなら true（✓）、径が両方にあって違えば false（△）、
 * 径が片方でも無ければ null（「? 取付穴 要検証」）。径が無い組を △（違う）にすると、同じカードの確認項目の
 * 「未登録・現物で確認」と食い違うので、不明は不明として出す。
 */
export function holeBadge(a, m) {
  const da = a.specs?.mountHoleDiameters;
  const dm = m.specs?.mountHoleDiameters;
  if (!Array.isArray(da) || !da.length || !Array.isArray(dm) || !dm.length) return null;
  return sameMountHoles(a, m);
}

export function sameMountHoles(a, m) {
  if (!sameHolePattern(a, m)) return false;
  const sa = a.specs || {};
  const sm = m.specs || {};
  if (!Array.isArray(sa.mountHoleDiameters) || !Array.isArray(sm.mountHoleDiameters)) return false;
  if (!sa.mountHoleDiameters.length || !sm.mountHoleDiameters.length) return false;
  return JSON.stringify(sa.mountHoleDiameters) === JSON.stringify(sm.mountHoleDiameters);
}

/**
 * 「判定条件がすべて一致」に要る項目（D77・D82・D89・D93）。`checkDefs` と同じ集合にする（上の JSDoc）。
 * 値は資料の表記のまま持ち、表記どうしで比べる（D62 の前例。数値に読み替えない）。
 * 穴の径（`mountHoleDiameters`）は D93 で候補の条件からここへ移した。
 */
export const TIER_KEYS = ['mountHoleDiameters', 'actuator', 'operatingPositionMM', 'dcRating', 'acRating', 'terminal', 'protection'];

function hasValue(v) {
  return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
}

/** `TIER_KEYS` の値がすべて両方にあり、すべて同じか。片方でも無ければ false（「違いあり」に回す。D91） */
export function sameTierKeys(a, m) {
  return TIER_KEYS.every((k) => hasValue(a.specs?.[k]) && hasValue(m.specs?.[k])
    && JSON.stringify(a.specs[k]) === JSON.stringify(m.specs[k]));
}

/**
 * 定格の行の並びを1つの文字列にする。区切りは「；」。行の中に「／」（常時閉路／常時開路）を
 * 含むものがあるので、行の区切りに「／」を使うと見分けにくい。
 */
const lines = (v) => (Array.isArray(v) ? v.join('； ') : String(v));

registerCategory({
  id: 'limitswitch',
  label: 'リミットスイッチ・マイクロスイッチ',
  group: 'switch',
  /**
   * 外形寸法（`dims`）を持たず、取付穴を仕様（`specs`）で比べるカテゴリであることの宣言（D100）。
   * 宣言すると、コアは外形寸法の未確認を理由にした警告・「要確認」・③の「寸法未確認」を出さず、
   * ②の外形図の場所に「外形寸法は登録していません（取付穴は仕様欄で比べます）。」を出す。
   * 仕様が代表値・未確認の警告と「要確認」は今までどおり出る（311SM6-T2）。出典の欄の「寸法 未確認」も変えない。
   * 宣言どおり `dims` を持たないことは `tools/test-limit-switch.mjs` が全型式で見る（持つと②の文が嘘になる）。
   */
  mountHolesInSpecs: true,
  /**
   * 宣言順は見分けやすい順（README「データの約束」）。曖昧一致リストで型式を見分けるとき、
   * 現場の保全員が現物で最初に分かるのはアクチュエータの形と端子なので、その2つを先にした。
   */
  specDefs: [
    { key: 'actuator', label: 'アクチュエータ', primary: true },
    { key: 'terminal', label: '端子' },
    { key: 'mountHolePitchMM', label: '取付穴のピッチ', unit: 'mm', format: (v) => `${v}mm` },
    { key: 'operatingPositionMM', label: '動作位置', unit: 'mm', format: (v) => `${v}mm` },
    { key: 'protection', label: '保護構造' },
  ],
  gate(a, m) {
    if (!sameHolePattern(a, m)) return false;
    if (a.id === m.successorId) return true;
    return sameTierKeys(a, m);
  },
  rank: () => 0,
  /**
   * カードの「取付穴」「取付方式」のバッジを、このカテゴリで言えることに合わせて上書きする。
   * 取付穴は径まで同じなら「✓」、径が違えば「△」、径が片方に無ければ「?」（`holeBadge`。D93 で径違いも候補に出るため）。
   * `enrich` はコアがカードを作るときに `holeMatch`・`mountingMatch` の後で重ねる
   * （`src/core/compat.mjs`・`src/core/tiers.mjs`）。
   *
   * - `holeMatch` … コアは既存の `holes`（`{w, h}`）と外形寸法の確からしさで決め、このカテゴリは
   *   どちらも持たないので、そのままだと全部の候補に「取付穴 要検証」と出る。実際には取付穴の数と
   *   ピッチが同じ型式だけを候補にし、径まで資料で比べている（`gate`・`alternates`）ので、画面がその逆を言うことになる。
   * - `mountingMatch` … コアは `a.mounting === 基準の mounting` で決める。このカテゴリは `mounting` を
   *   持たないので `undefined === undefined` が true になり、資料に無いのに「✓ 取付方式」と出る
   *   （値の不在を一致とみなす経路。`CLAUDE.md`）。null にして「? 取付方式」と中立に出す。
   */
  enrich: (a, m) => ({ holeMatch: holeBadge(a, m), mountingMatch: null }),
  /**
   * 下の段。取付穴の数とピッチは同じで、`gate` に通らない型式（D82・D89・D93）。並びは登録順。
   * `tiersOf` が上の段に出た型式を除くので、ここで `gate` を除いても除かなくても段は同じだが、
   * 口が返す集合の意味（「取付穴の数とピッチが同じで、どれかが違う」）をはっきりさせるため除いておく。
   */
  alternates(m) {
    return devicesOf('limitswitch')
      .filter((a) => a.id !== m.id && sameHolePattern(a, m) && !sameTierKeys(a, m) && a.id !== m.successorId)
      .map((a) => ({ tier: 'classMatch', parts: [{ id: a.id, qty: 1 }] }));
  },
  /**
   * 下の段のカードの確認項目。`TIER_KEYS` と同じ7項目（上の JSDoc）。
   * 比べ方はどれも表記の完全一致（`equal`）。定格は電圧ごとの行の配列で、行が1つでも違えば「違う」。
   * 文面は事実と「何を確かめるか」まで。使えるかどうかは書かない（`docs/design-common-alternates.md` 8-4）。
   */
  checkDefs: [
    /*
     * 取付穴の径だけは、メーカー指定の後継品のカードでも比べる（`onSuccessor`。D101）。
     * 後継は `gate` が取付穴の数とピッチだけで通すので、径が違っても後継の段に出る。径が違うとビスを替えないと
     * 付かないので、後継でも注意を出すと依頼者が決めた。ほかの6行は宣言しない（依頼者の指定は径だけ。
     * 後継を登録するときに見直す。設計文書 2-5）。
     */
    { key: 'mountHoleDiameters', label: '取付穴の径', onSuccessor: true, read: (d) => d.specs?.mountHoleDiameters, compare: 'equal', format: (v) => (Array.isArray(v) ? v.join('、') : String(v)),
      whenDiffers: '取付穴の数とピッチは同じで、穴の径が違います。候補の穴に合うビス（ねじ）のサイズに替え、取付金具側のねじ穴にも合うかを確認してください。',
      todo: (r) => `取付穴の径が違う（候補：${r.cand}）。候補の穴に合うビス（ねじ）のサイズに替え、取付金具側のねじ穴にも合うか確かめてから取り付ける`,
      whenMissing: '取付穴の径が登録されていません。現物の穴とビス（ねじ）のサイズを確認してください。' },
    { key: 'dcRating', label: '直流の定格（抵抗負荷・誘導負荷）', short: '直流の定格', read: (d) => d.specs?.dcRating, compare: 'equal', format: lines,
      whenDiffers: '直流の定格が違います。使う回路の電圧と電流（誘導負荷を含む）が候補の定格に収まるかを確認してください。',
      todo: () => '使う回路の直流の電圧・電流（誘導負荷を含む）が、候補の直流の定格に収まるか確認する',
      whenMissing: '直流の定格が登録されていません。カタログ・現物で確認してください。' },
    { key: 'acRating', label: '交流の定格（抵抗負荷・誘導負荷）', short: '交流の定格', read: (d) => d.specs?.acRating, compare: 'equal', format: lines,
      whenDiffers: '交流の定格が違います。使う回路の電圧と電流が候補の定格に収まるかを確認してください。',
      todo: () => '使う回路の交流の電圧・電流が、候補の交流の定格に収まるか確認する',
      whenMissing: '交流の定格が登録されていません。カタログ・現物で確認してください。' },
    { key: 'actuator', label: 'アクチュエータの形', short: 'アクチュエータ', read: (d) => d.specs?.actuator, compare: 'equal',
      whenDiffers: 'アクチュエータの形が違います。カム・ドグに当たる位置と動きを確認してください。',
      todo: () => 'アクチュエータの形が違う。カム・ドグに当たる位置と動きを確かめてから取り付ける',
      whenMissing: 'アクチュエータの形が登録されていません。現物で確認してください。' },
    { key: 'operatingPositionMM', label: '動作位置', read: (d) => d.specs?.operatingPositionMM, compare: 'equal', format: (v) => `${v}mm`,
      whenDiffers: '動作位置が違います。取り付けたあと、狙った位置で動作するかを確認してください。',
      todo: (r) => `取り付けたあと、候補の動作位置（${r.cand}）で狙った位置に動作するか確かめ、必要ならカム・ドグを調整する`,
      whenMissing: '動作位置が登録されていません。取り付けたあと、狙った位置で動作するかを確認してください。' },
    { key: 'terminal', label: '端子', read: (d) => d.specs?.terminal, compare: 'equal',
      whenDiffers: '端子の種類が違います。配線の付け方と工具を確認してください。',
      todo: (r) => `端子の種類が違う（${r.cand}）。配線の付け方に合わせて工具・圧着端子などを用意する`,
      whenMissing: '端子の種類が登録されていません。現物で確認してください。' },
    { key: 'protection', label: '保護構造', read: (d) => d.specs?.protection, compare: 'equal',
      whenDiffers: '保護構造が違います。水・油・粉じんがかかる場所かを確認してください。',
      todo: (r) => `保護構造が違う（${r.cand}）。取付場所に水・油・粉じんがかかるか確かめる`,
      whenMissing: '保護構造が登録されていません。カタログ・現物で確認してください。' },
  ],
  /**
   * やることの並び。故障対応で取り違えたときの影響が大きい順にした。
   * 定格は回路を焼く・接点が溶けるおそれがあるので先頭（D78 の記録に残した懸念）。
   * 次に、取り付けるのに部品（ビス）が要るもの（取付穴の径。D93）。
   * その次に、付けても動かない・狙った位置で切れないもの（アクチュエータ・動作位置）。
   * 端子・保護構造は付け方と環境の話なので後ろ。別メーカーの行はその間に置く。
   */
  todoOrder: ['dcRating', 'acRating', 'mountHoleDiameters', 'actuator', 'operatingPositionMM', MAKER_TODO, 'terminal', 'protection'],
  summary(d) {
    const s = d.specs || {};
    const holes = Number.isInteger(s.mountHoleCount) && typeof s.mountHolePitchMM === 'number'
      ? `${s.mountHoleCount}穴・ピッチ ${s.mountHolePitchMM}mm` : '―';
    return [
      { label: 'アクチュエータ', value: s.actuator || '―' },
      { label: '取付穴', value: holes },
      { label: '取付穴の径', value: Array.isArray(s.mountHoleDiameters) ? s.mountHoleDiameters.join(' ／ ') : '―' },
      { label: '取付ねじ', value: s.mountScrew || '―' },
      { label: '動作位置', value: s.operatingPositionMM ? `${s.operatingPositionMM}mm` : '―' },
      { label: '接点', value: s.contactForm || '―' },
      { label: '直流の定格', value: Array.isArray(s.dcRating) ? lines(s.dcRating) : '―' },
      { label: '交流の定格', value: Array.isArray(s.acRating) ? lines(s.acRating) : '―' },
      { label: '端子', value: s.terminal || '―' },
      { label: '保護構造', value: s.protection || '―' },
    ];
  },
  /**
   * 候補0件のときの説明。このカテゴリが候補にしない理由は取付穴だけなので、それだけを言う
   * （ほかのカテゴリの除外理由を名乗らない。`registerCategory` の emptyNote の既定の JSDoc）。
   */
  emptyNote: () => '取付穴の数とピッチが同じ型式だけを候補にしています（穴の径の違いは、ビスのサイズを変えて取り付ける前提で候補に出します）。登録の中に、取付穴の数とピッチが同じ型式がありません（取付穴が登録されていない型式も候補にしません）。',
});
