/**
 * 通信変換器（光ファイバのメディアコンバータなど）。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` の 6章（D109。カテゴリを分けたこと）と 9章（D112。比べ方）。
 * 型式と値の出典は各レコードの `evidence`（Phoenix Contact の製品ページの説明文を WebFetch で読んだ）。
 *
 * **候補にする条件**（D112）… プロトコル・光の波長・光コネクタ・ファイバの種類・光のポート数がすべて両方にあり、
 * すべて同じ。最大伝送速度は基準機と同じか大きい。
 * - 値が片方に無い組は出さない。値の不在を「同じ」とみなす経路を作らない（`CLAUDE.md`「検査を足すとき」）。
 *   このカテゴリの型式は製品ページの説明文の分しか値を持たない（9章）ので、不在は実際に起きる。
 * - 光のポート数を条件に入れているので、終端用（E、光1点）と中継用（T、光2点）は互いの候補にならない（9章）。
 *   T を E の代わりに使えるかは公式の資料に記載が無いので、別の段に出す経路も作らない。
 * - 最大伝送速度が小さい型式は出さない。基準機が今その速度で通信しているかは画面から分からないので、
 *   届かない速度がある候補を出さない側に倒す。
 * - 他社品との組み合わせは、公式の資料に記載が無いので特別な経路を作らない（9章）。
 *
 * **段は上の段（`gate`）だけ**。9章は段の分け方と確認項目を決めていないので、`alternates`・`checkDefs`・
 * `todoOrder` を宣言しない（決まっていないことを実装で決めない）。下の段に出す条件が無い以上、
 * 条件を満たす型式はすべて「判定条件がすべて一致」の段になり、満たさない型式はどの段にも出ない。
 *
 * 生産の状態・後継は持たない（9章。公式の資料に記載を確かめていない）。`gate` に「後継だから通す」経路も置かない。
 *
 * **ファイル名をカテゴリ id（`commconv`）にしない理由** … `build.mjs` はカテゴリのモジュールをファイル名の順に連結し、
 * 登録順がそのままカテゴリの並びになり、型式を持つ最初のカテゴリが起動時の既定になる（`app.mjs`）。
 * `commconv.mjs` は `contactor.mjs` より前に並ぶので、既定が電磁接触器から通信変換器に変わってしまう。
 * コアと `build.mjs` を変えずに並びを保つため、`power.mjs` の後ろに並ぶ名前にした
 * （ファイル名と id は一致しなくてよい。README「カテゴリを追加する」）。
 */
import { registerCategory } from '../core/registry.mjs';

/** 文字列で比べるキー。綴りが違えば別の値（表記ゆれを寄せない。寄せ方を決めた資料が無い） */
const COMMCONV_TEXT_KEYS = ['protocol', 'opticalConnector'];

function commconvIsNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 1つの型式の、候補の条件に使う値を読む。キーが無い値は undefined のまま返す（候補にしない）。
 * キーがあるのに書式が違えば例外で止める。黙って undefined にすると、綴り・型の間違いの型式が
 * 候補から消えるだけで気づけない（`CLAUDE.md`「書式違いは黙って読み飛ばさず NG にする」）。
 */
export function commconvSpecsOf(d) {
  const s = d.specs || {};
  const bad = (key, why) => { throw new Error(`${d.model}: specs.${key} ${why}: ${JSON.stringify(s[key])}`); };
  for (const key of COMMCONV_TEXT_KEYS) {
    if (key in s && (typeof s[key] !== 'string' || !s[key].trim())) bad(key, 'は空でない文字列です');
  }
  if ('opticalWavelengthNM' in s && !(commconvIsNum(s.opticalWavelengthNM) && s.opticalWavelengthNM > 0)) bad('opticalWavelengthNM', 'は正の数です');
  if ('maxDataRateMbps' in s && !(commconvIsNum(s.maxDataRateMbps) && s.maxDataRateMbps > 0)) bad('maxDataRateMbps', 'は正の数です');
  if ('opticalPortCount' in s && !(Number.isInteger(s.opticalPortCount) && s.opticalPortCount > 0)) bad('opticalPortCount', 'は正の整数です');
  if ('fiberTypes' in s) {
    const f = s.fiberTypes;
    // 重複を許すと、集合として比べたときに「同じ」になる並べ方が増えるだけで意味が無いので止める
    if (!Array.isArray(f) || !f.length || f.some((x) => typeof x !== 'string' || !x.trim()) || new Set(f).size !== f.length) {
      bad('fiberTypes', 'は重複の無い、空でない文字列の配列です');
    }
  }
  return {
    protocol: s.protocol,
    opticalWavelengthNM: s.opticalWavelengthNM,
    opticalConnector: s.opticalConnector,
    // ファイバの種類は集合として比べる（資料の並べ方の違いを違いにしない）
    fiberTypes: s.fiberTypes === undefined ? undefined : [...s.fiberTypes].sort(),
    opticalPortCount: s.opticalPortCount,
    maxDataRateMbps: s.maxDataRateMbps,
  };
}

/** すべて同じであることを求める5条件（D112）。検査が条件の数を数えるために export する */
export const COMMCONV_SAME_KEYS = ['protocol', 'opticalWavelengthNM', 'opticalConnector', 'fiberTypes', 'opticalPortCount'];

/**
 * 候補にする条件（D112）。5条件がすべて両方にあって同じで、最大伝送速度が両方にあり、候補が基準機と同じか大きい。
 */
export function commconvCandidate(a, m) {
  const sa = commconvSpecsOf(a);
  const sm = commconvSpecsOf(m);
  for (const key of COMMCONV_SAME_KEYS) {
    if (sa[key] === undefined || sm[key] === undefined) return false;
    if (JSON.stringify(sa[key]) !== JSON.stringify(sm[key])) return false;
  }
  if (!commconvIsNum(sa.maxDataRateMbps) || !commconvIsNum(sm.maxDataRateMbps)) return false;
  return sa.maxDataRateMbps >= sm.maxDataRateMbps;
}

const commconvDash = '―';

registerCategory({
  id: 'commconv',
  label: '通信変換器',
  group: 'comm',
  /**
   * 宣言順は見分けやすい順（README「データの約束」）。現場で最初に分かるのは、つながっている通信（プロトコル）と
   * 光の波長（型式の「850」）なので先にした。主スペックは最大伝送速度（大小で比べる値はこれだけのため）。
   */
  specDefs: [
    { key: 'protocol', label: 'プロトコル' },
    { key: 'opticalWavelengthNM', label: '光の波長', unit: 'nm', format: (v) => `${v} nm` },
    { key: 'maxDataRateMbps', label: '最大伝送速度', unit: 'Mbps', primary: true, format: (v) => `${v} Mbps` },
    { key: 'opticalPortCount', label: '光のポート数', format: (v) => `${v}点` },
    { key: 'opticalConnector', label: '光コネクタ' },
    { key: 'fiberTypes', label: 'ファイバの種類', format: (v) => v.join('・') },
  ],
  gate: (a, m) => commconvCandidate(a, m),
  rank: () => 0,
  summary(d) {
    const s = d.specs || {};
    return [
      { label: 'プロトコル', value: s.protocol || commconvDash },
      { label: '最大伝送速度', value: commconvIsNum(s.maxDataRateMbps) ? `${s.maxDataRateMbps} Mbps` : commconvDash },
      { label: '光の波長', value: commconvIsNum(s.opticalWavelengthNM) ? `${s.opticalWavelengthNM} nm` : commconvDash },
      { label: '光コネクタ', value: s.opticalConnector || commconvDash },
      { label: '光のポート数', value: Number.isInteger(s.opticalPortCount) ? `${s.opticalPortCount}点` : commconvDash },
      { label: 'ファイバの種類', value: Array.isArray(s.fiberTypes) ? s.fiberTypes.join('・') : commconvDash },
    ];
  },
  /**
   * 候補0件のときの説明。このカテゴリが候補にする条件だけを言う（ほかのカテゴリの除外理由を名乗らない。
   * `registerCategory` の emptyNote の既定の JSDoc）。9章が0件パネルに書くと決めたのは5条件なので、
   * 最大伝送速度の条件は足さない（9章に無い文を作らない）。
   */
  emptyNote: () => 'プロトコル・光の波長・光コネクタ・ファイバの種類・光のポート数がすべて同じ型式だけを候補にしています。登録の中に、この条件に合う型式がありません（値が登録されていない型式も候補にしません）。',
});
