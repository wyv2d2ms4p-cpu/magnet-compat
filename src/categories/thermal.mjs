/** サーマルリレー。整定電流の調整範囲の重なりで候補を絞り、トリップクラスが両方にあって違う組は外す（D122）。 */
import { registerCategory } from '../core/registry.mjs';
import { rangeOverlap, preferTrue, ascending } from '../core/compat.mjs';
import { evidenceRank } from '../core/evidence.mjs';
import { num } from '../core/util.mjs';

export const OVERLAP_THRESHOLD = 0.3;

/** 保護方式の変化。2E→1E は欠相保護を失うので、発売中どうし・生産終了どうしの中で最下位に落とす（`rank`）。 */
function protectDiff(a, m) {
  const pa = a.specs?.protect;
  const pm = m.specs?.protect;
  if (!pa || !pm) return { level: 'diff', text: '保護方式不明' };
  if (pa === pm) return { level: 'same', text: `${pa} 同一` };
  if (pm === '1E' && pa === '2E') return { level: 'up', text: '1E→2E 欠相保護が追加' };
  if (pm === '2E' && pa === '1E') return { level: 'down', text: '2E→1E 欠相保護を失う' };
  return { level: 'diff', text: `${pm}→${pa}` };
}

/**
 * 取付先の接触器が共通かどうか。共通でなければ接触器ごと交換になる。
 *
 * どちらかが取付先（`mountsOn`）を持たないときは、共通かどうかを言わない（`unknown`）。
 * 登録が無いのは「取付先が違う」ではない。シュナイダー TeSys D の旧形と代替は資料で新旧とも「D09-D32用」なのに、
 * 取付先を型式で登録していないだけで「同一メーカーだが取付可能な接触器が異なる」と出ていた（レビューの指摘）。
 * 並び（`fitOrder`）は変えない。表示だけを直す指摘なので、登録の無い組は今までと同じく、同じメーカーなら `warn`、
 * 別メーカーなら `ng` の位置に置く（変えると、既存の基準機 93台で候補の順が動く。2026-12-27 に数えた）。
 */
function fitLevel(a, m) {
  const am = a.specs?.mountsOn || [];
  const mm = m.specs?.mountsOn || [];
  if (!am.length || !mm.length) return { level: 'unknown', text: '取付先の接触器の登録がないので、取付できる接触器を確かめる', shared: [] };
  const shared = am.filter((x) => mm.includes(x));
  if (shared.length) return { level: 'ok', text: `共通取付: ${shared.slice(0, 3).join(' / ')}`, shared };
  if (a.maker === m.maker) return { level: 'warn', text: '同一メーカーだが取付可能な接触器が異なる', shared: [] };
  return { level: 'ng', text: '取付穴が異なるため接触器も交換が必要', shared: [] };
}

/**
 * 登録してよいトリップクラスの綴り（設計 D122・`docs/design-common-alternates.md` 11-2）。
 *
 * 閉じた一覧にするのは、`"クラス20"`・`"Class20"`・数値の `20` のような書式違いが、比べるときに黙って
 * 「別のクラス」になり、候補が消えるのを防ぐため（`verify-data` がこの一覧で NG にする）。
 * 一覧は依頼者の決定（D120 追記47）が例に挙げた 10・20・30 から始めた。規格の区分を記憶で書き写さず、
 * ほかのクラスが書かれた資料で登録するときに、その資料を出典として足す。
 *
 * `'10A'` は、シュナイダー TeSys D（TeSys Deca）LRD01・LRD313 などの製品データシートの
 * 「Thermal overload class: Class 10A conforming to IEC 60947-4-1」から足した（D120 順番表44。富士 Rep No. C23027・C21001 の代替品）。
 * `'10'` に寄せないのは、資料が 10 と 10A を別の綴りで書いており、同じクラスかどうかを資料から読めないため。
 * 寄せると、クラス10 と書かれた型式と「同一」の枠が出て、資料に無い同一を言うことになる。
 * 帰結：比べるのは綴りだけなので、`'10'` と `'10A'` は違うクラスとして扱われ、`gate` で互いに候補から外れる
 * （後継でも外れる。今 `'10'` を持つデータは0件なので、実データでこの組は起きていない）。
 */
export const TRIP_CLASSES = ['10', '10A', '20', '30'];

/**
 * トリップクラスの比べ方（D120 追記47・設計 D122 11-3）。
 *
 * - `differ` … 両方にあって違う。`gate` が候補から外す
 * - `same`   … 両方にあって同じ
 * - `unknown`… 片方だけが持つ。公式の値が無いのに「同じ」とみなさないので、カードで「クラスを確かめる」と言う
 * - `none`   … 両方に無い。クラスの情報がどちらにも無く、クラスを登録する前と同じ前提で比べているので、
 *              画面を変えない（既存のサーマルどうしの組がこれ。注意を出すと今の全部の候補のカードが変わる）
 *
 * 大小は比べない。クラスの数字の大小を「良い・悪い」と読ませないため。
 */
export function tripClassDiff(a, m) {
  const ca = a.specs?.tripClass;
  const cm = m.specs?.tripClass;
  if (ca == null && cm == null) return { level: 'none' };
  if (ca == null || cm == null) {
    const side = (v) => (v == null ? 'トリップクラスの登録がありません' : `クラス${v}`);
    return {
      level: 'unknown',
      text: `基準は${side(cm)}、候補は${side(ca)}。登録が無いので同じクラスとはみなしていません。銘板・カタログでクラスを確かめる。`,
    };
  }
  if (ca === cm) return { level: 'same', text: `クラス${ca} 同一` };
  return { level: 'differ', text: `クラス${cm}→クラス${ca}` };
}

const PROTECT_ORDER = { same: 0, up: 1, diff: 2, down: 3 };
const FIT_ORDER = { ok: 0, warn: 1, ng: 2 };
/** 取付先の登録が無い組（`unknown`）は、表示を直す前の並びのまま、同じメーカーなら warn・別メーカーなら ng の位置 */
const fitOrder = (c) => FIT_ORDER[c.fitLevel.level === 'unknown' ? (c.sameMaker ? 'warn' : 'ng') : c.fitLevel.level];

registerCategory({
  id: 'thermal',
  label: 'サーマルリレー',
  group: 'magnet',
  specDefs: [
    {
      key: 'setRangeA', label: '整定電流調整範囲', unit: 'A', primary: true,
      format: (v) => `${num(v.min)}〜${num(v.max)}A`,
      distance: (a, b) => 1 - rangeOverlap(a, b),
    },
  ],
  /**
   * 主スペックの整定電流調整範囲は大小を判定しない。
   *
   * `setRangeA` は `{min, max}` の区間で、区間どうしに「小さい／大きい」は無い。
   * TH-N20（0.24〜15A）に対する後継 TH-T25（0.2〜26A）は下限が下がり上限が上がる。
   * どちらか片方の端だけを取り出して比べると、選んだ端しだいで結論が反転するので、
   * 大小を語れるふりをしない。重なり率（`overlap`）と保護方式は今までどおり
   * `rank` と `detailPanels` が扱う。
   */
  primaryStanding: () => null,
  gate(a, m) {
    // クラスの違う組は、後継の素通しより先に外す（D120 追記47 に後継の例外が無いため。設計 D122 11-4）。
    // 後継の型式名は②の注意書きと「後継品」の欄が successorId から出すので、ここで外しても消えない
    if (tripClassDiff(a, m).level === 'differ') return false;
    if (a.id === m.successorId) return true;
    // 保護方式が違っても候補には出す（バッジで明示し、順位で落とす）
    return rangeOverlap(a.specs?.setRangeA, m.specs?.setRangeA) >= OVERLAP_THRESHOLD;
  },
  enrich(a, m) {
    return {
      overlap: rangeOverlap(a.specs?.setRangeA, m.specs?.setRangeA),
      protectDiff: protectDiff(a, m),
      fitLevel: fitLevel(a, m),
      tripClassDiff: tripClassDiff(a, m),
    };
  },
  rank(a, b) {
    return (
      preferTrue(a.isSuccessor, b.isSuccessor) ||
      // 発売中を生産終了より先に（D120 追記28。contactor.mjs の baseRank と同じ）。新規に買えない型式なので、
      // 保護方式・取付先・整定範囲の近さより前に見る。そのため「2E→1E 欠相保護を失う」発売中の候補が、
      // 2E の生産終了品より前に出ることがある。保護を失うことはカードの「保護方式」の枠（detailPanels）が言う。
      // 発売中どうし・生産終了どうしの中では、今までどおり保護方式が先に効く。印の無い型式は発売中の側に並ぶ
      preferTrue(!a.discontinued, !b.discontinued) ||
      PROTECT_ORDER[a.protectDiff.level] - PROTECT_ORDER[b.protectDiff.level] ||
      fitOrder(a) - fitOrder(b) ||
      b.overlap - a.overlap ||
      preferTrue(a.mountingMatch, b.mountingMatch) ||
      evidenceRank(a) - evidenceRank(b) ||
      ascending(a.diff, b.diff)
    );
  },
  summary(d) {
    const r = d.specs?.setRangeA;
    return [
      { label: '整定電流調整範囲', value: r ? `${num(r.min)}〜${num(r.max)}A` : '―' },
      { label: '保護方式', value: d.specs?.protect === '2E' ? '2E（過負荷＋欠相）' : d.specs?.protect === '1E' ? '1E（過負荷）' : '―' },
      { label: '取付可能な接触器', value: (d.specs?.mountsOn || []).join(' / ') || '―' },
      { label: '単独取付アダプタ', value: d.specs?.standalone || '―' },
      // 値を持つ型式だけに出す。持たない既存の型式の確認画面を変えないため（設計 D122 11-2）
      ...(d.specs?.tripClass ? [{ label: 'トリップクラス', value: `クラス${d.specs.tripClass}` }] : []),
    ];
  },
  detailPanels(m, c) {
    const panels = [];
    if (c.protectDiff) {
      panels.push({
        tone: c.protectDiff.level === 'down' ? 'warn' : c.protectDiff.level === 'same' ? 'ok' : 'info',
        title: '保護方式',
        body: c.protectDiff.text + (c.protectDiff.level === 'down' ? '。欠相保護が必要な用途では使用できません。' : ''),
      });
    }
    if (c.fitLevel) {
      panels.push({
        tone: c.fitLevel.level === 'ok' ? 'ok' : c.fitLevel.level === 'warn' ? 'info' : 'warn',
        title: '取付適合',
        body: c.fitLevel.text,
      });
    }
    // 並び順（rank）はクラスを見ない。同じクラスの候補を分からない候補より先に並べるかは決まっていない（設計 D122 11-6 の3）
    const tc = c.tripClassDiff;
    if (tc && (tc.level === 'same' || tc.level === 'unknown')) {
      panels.push({ tone: tc.level === 'same' ? 'ok' : 'warn', title: 'トリップクラス', body: tc.text });
    }
    return panels;
  },
});
