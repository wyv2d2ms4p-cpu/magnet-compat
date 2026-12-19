/**
 * リレー（補助継電器・ミニパワーリレー）。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` 6章（D109）・7章（D110）。
 * 富士電機 SH-4/G は電磁接触器と同じ形だが主接点が無く、電磁接触器の比べ方（定格使用電流・適用モータ容量）では
 * 比べられないので、電磁接触器ではなくこのカテゴリに入れる（D109）。
 *
 * **候補にする条件は3つ**（D110 7-2。値が片方に無い組は出さない）。
 * 1. 取付の形が同じ … ソケット形は適用ソケットに共通がある、取付穴形は取付穴のパターンに共通がある。
 *    ソケット形と取付穴形の組は出さない（`sameMounting`）
 * 2. コイルの交流・直流の別と定格電圧が表記で同じ（`sameCoil`）
 * 3. 候補の接点で基準機の接点がまかなえる（`contactsCover`）
 *
 * **段は接点の構成で分ける**（D110 7-2 の段）。
 * - 「判定条件がすべて一致」（`gate`）… 3つの条件を満たし、接点の a・b・c の数がすべて同じ
 * - 「配線変更または台数増が必要」（`alternates`）… 3つの条件を満たし、接点の構成が違う。
 *   やることに「配線を変える」を出す（確認項目の `contacts` の行）
 * 設計文書の「候補にする条件（gate）」は、コアの `gate`（上の段）と `alternates`（下の段）の両方に掛かる
 * 共通の条件（`eligible`）として実装した。コアの `gate` に3つの条件だけを置くと、構成の違う型式も
 * 上の段に入り、下の段（配線を変える）が空になる。
 *
 * **補助接点（`aux`）は接点の構成（`contacts`）と別の項目で比べる**（D120 追記21。富士 RN40 の補助接点付）。
 * 補助接点は定格が主接点よりずっと小さい（RN40 は主 40A・補助 1A）ので、数を足すと、主接点の代わりに補助接点を
 * 数えた組が候補になる。補助接点を持つ基準機には同じ構成の補助接点を持つ型式だけを出し、登録の無い基準機には
 * 補助接点付も出して、カードで違いを見せる（`auxCovers`・`detailPanels`）。
 *
 * **下の段は `rework`（配線変更または台数増）に置く**（D110 7-3。ルール名「接点の配線を変える」）。
 * `docs/design-common-alternates.md` 1-1 の見出し「配線変更または台数増が必要」に当たる。リミットスイッチの下の段
 * （`classMatch`）は配線を変えずに付け替える候補なので、同じにしない。4-3 の決まりで `rework` には現場への問いを
 * 必ず付ける（`fieldQuestions`）。
 *
 * **上の段のカードには確認項目が出ない**（コアの `tiersOf` は下の段と、`onSuccessor` の行の後継のカードにだけ
 * `checkRows` を呼ぶ）。接点の定格・外形などの違いは、上の段では画面に出ない。これは D110 の段の決め方
 * （「接点の a・b・c の数がすべて同じなら上の段」）どおりで、このモジュールでは変えていない。
 */
import { registerCategory } from '../core/registry.mjs';
import { preferTrue, isSeriesScope } from '../core/compat.mjs';
import { devicesOf, store } from '../core/store.mjs';
import { MAKER_TODO } from '../core/tiers.mjs';

/** 空でない配列か。空配列を「共通なし」と「値なし」のどちらにも読まないよう、値なしとして扱う */
function filled(v) {
  return Array.isArray(v) && v.length > 0;
}

function intersects(x, y) {
  return x.some((v) => y.includes(v));
}

/**
 * 取付の形が同じか（D110 7-2 の1）。ソケット形どうしは適用ソケットに、取付穴形どうしは
 * 取付穴のパターンに、共通のものが1つでもあれば true。
 * 片方がソケット形・片方が取付穴形の組、どちらかが取付の値を持たない組、1台が両方を持つ組は false
 * （1台が両方を持つと、どちらで付いているかを決められない。データに無い形なので候補にしない側に倒す）。
 */
export function sameMounting(a, m) {
  const sa = a.specs || {};
  const sm = m.specs || {};
  const sockA = filled(sa.sockets);
  const sockM = filled(sm.sockets);
  const holeA = filled(sa.mountHolePatterns);
  const holeM = filled(sm.mountHolePatterns);
  if (sockA && sockM && !holeA && !holeM) return intersects(sa.sockets, sm.sockets);
  if (holeA && holeM && !sockA && !sockM) return intersects(sa.mountHolePatterns, sm.mountHolePatterns);
  return false;
}

/** 取付穴形どうしの組か（取付穴のパターンの確認項目を出す組。ソケット形の組には意味が無い） */
function bothHoleMounted(a, m) {
  return filled(a.specs?.mountHolePatterns) && filled(m.specs?.mountHolePatterns)
    && !filled(a.specs?.sockets) && !filled(m.specs?.sockets);
}

/**
 * コイルの交流・直流の別と定格電圧が表記で同じか（D110 7-2 の2）。`DC24V` と `DC24V` だけを同じとする。
 * 表記を数値に読み替えない（`AC/DC24V` のような共用の表記を「同じ」に倒す経路を作らない）。
 */
export function sameCoil(a, m) {
  const ca = a.specs?.coilVoltage;
  const cm = m.specs?.coilVoltage;
  return typeof ca === 'string' && ca !== '' && ca === cm;
}

/**
 * 接点の数 `{ a, b, c }`。3つとも 0 以上の整数のときだけ返し、どれかが欠けていれば null。
 * 欠けた数を 0 で補わない（4a の型式の `b` が欠けていると、0 とみなした瞬間に「b 接点は要らない」になる）。
 */
export function contactsOf(d) {
  const k = d?.specs?.contacts;
  if (!k || typeof k !== 'object') return null;
  for (const x of ['a', 'b', 'c']) if (!Number.isInteger(k[x]) || k[x] < 0) return null;
  return { a: k.a, b: k.b, c: k.c };
}

/**
 * 候補の接点で基準機の接点がまかなえるか（D110 7-2 の3、7-3 で基準の c を足した）。
 * 基準の a・b のうち候補の a・b で足りない分と、基準の c 接点（切換接点）の全部を、候補の c で埋められるか。
 * `max(0, 基準a−候補a) + max(0, 基準b−候補b) + 基準c ≤ 候補c`。
 * 基準の c を候補の a・b で代えない（7-3）。a では切換の NC 側が、b では NO 側が作れない。7-2 の式は基準の c を数えず、
 * 基準 4c に候補 4a が通っていた。
 * 式は基準機の接点を全部使っている前提で数える。使っていない接点があれば候補の幅は広がるので、③の問いで
 * 今使っている接点の数を聞く（`fieldQuestions`。7-3）。
 */
export function contactsCover(base, cand) {
  const b = contactsOf(base);
  const c = contactsOf(cand);
  if (!b || !c) return false;
  return Math.max(0, b.a - c.a) + Math.max(0, b.b - c.b) + b.c <= c.c;
}

/** 接点の a・b・c の数がすべて同じか（上の段の条件）。数が無ければ false */
export function sameContacts(a, m) {
  const x = contactsOf(a);
  const y = contactsOf(m);
  return !!x && !!y && x.a === y.a && x.b === y.b && x.c === y.c;
}

/** 補助接点のキーを持つか。値の形が正しいかは `auxOf` が見る（キーがあるのに読めない値を「登録なし」に倒さない） */
function hasAux(d) {
  return d?.specs?.aux !== undefined && d.specs.aux !== null;
}

/**
 * 補助接点の数 `{ a, b }`。2つとも 0 以上の整数で、合わせて1つ以上あるときだけ返し、それ以外は null。
 * `{ a: 0, b: 0 }` を認めないのは、「補助接点なし」を 0 で表す経路を作らないため（README「該当なし」はキーの不在）。
 */
export function auxOf(d) {
  const x = d?.specs?.aux;
  if (!x || typeof x !== 'object') return null;
  for (const k of ['a', 'b']) if (!Number.isInteger(x[k]) || x[k] < 0) return null;
  return x.a + x.b > 0 ? { a: x.a, b: x.b } : null;
}

/** 補助接点の構成が両方に登録されていて、同じか */
export function sameAux(a, m) {
  const x = auxOf(a);
  const y = auxOf(m);
  return !!x && !!y && x.a === y.a && x.b === y.b;
}

/**
 * 補助接点の条件（D120 追記21）。基準機に補助接点の登録が無ければ問わない（補助接点付も候補になる。違いはカードで見せる）。
 * 登録があれば、同じ構成の補助接点を持つ候補だけを通す。登録の無い候補は、補助接点が無いのか、まだ登録していないのかを
 * 決められないので通さない。基準機の値が読めない形のときも通さない（「登録なし」とみなすと、条件が黙って外れる）。
 */
export function auxCovers(base, cand) {
  return !hasAux(base) || sameAux(base, cand);
}

/** 候補にする条件（D110 7-2 の1〜3 と、D120 追記21 の補助接点）。`a` が候補、`m` が基準機 */
export function eligible(a, m) {
  return sameMounting(a, m) && sameCoil(a, m) && contactsCover(m, a) && auxCovers(m, a);
}

/**
 * 接点の構成の表記（`4a`・`2a2b`・`4c`）。数が 0 の記号は書かない（資料の書き方。`2a2b` に `0c` を付けない）。
 * 3つの数のどれかが欠けている・整数でないときは「―」にする（`contactsOf` と同じ条件）。欠けた数を 0 とみなして
 * 表示すると、`{ a: 4 }` だけのレコードが「4a」と出て、b・c が無いことを確かめた値に見える（値の不在を 0 で補わない）。
 */
export function formatContacts(k) {
  const v = contactsOf({ specs: { contacts: k } });
  if (!v) return '―';
  return ['a', 'b', 'c'].filter((x) => v[x] > 0).map((x) => `${v[x]}${x}`).join('') || 'なし（a・b・c とも 0）';
}

/**
 * 補助接点の表記（`2a`・`1a1b`・`2b`）。項目の無い型式は「登録なし」で、「なし」とは書かない
 * （資料で補助接点が無いと確かめたのか、まだ登録していないのかを、項目の不在からは言えないため）。
 */
export function formatAux(v) {
  if (v === undefined || v === null) return '登録なし';
  const x = auxOf({ specs: { aux: v } });
  return x ? ['a', 'b'].filter((k) => x[k] > 0).map((k) => `${x[k]}${k}`).join('') : '―';
}

const relayLines = (v) => (Array.isArray(v) ? v.join('； ') : String(v));
const relayDims = (v) => `幅${v.w}×高さ${v.h}×奥行き${v.d}mm`;

registerCategory({
  id: 'relay',
  label: 'リレー',
  group: 'relay',
  /**
   * 宣言順は見分けやすい順（README「データの約束」）。同じ形式でコイル・接点違いを1件ずつ登録する
   * （SH-4/G の 4a と 2a2b）ので、曖昧一致リストで並んだときに見分ける材料は接点の構成になる。
   */
  specDefs: [
    { key: 'contacts', label: '接点の構成', primary: true, format: formatContacts },
    { key: 'coilVoltage', label: 'コイル' },
  ],
  gate(a, m) {
    // メーカー指定の後継品は条件を問わず通す（既存カテゴリと同じ）。シリーズ単位の後継はコアが候補から外す
    if (a.id === m.successorId) return true;
    return eligible(a, m) && sameContacts(a, m);
  },
  /** 並びは、後継を先頭、次に同じメーカー、それ以外は登録順（D110 7-2 の並び。sort は安定なので 0 で登録順が残る） */
  rank: (a, b) => preferTrue(a.isSuccessor, b.isSuccessor) || preferTrue(a.sameMaker, b.sameMaker),
  /**
   * カードの「取付穴」「取付方式」のバッジを、このカテゴリで比べた結果に合わせる。
   * コアは `holes`（`{w, h}`）と `mounting` で決めるが、このカテゴリはどちらも持たない。そのままだと
   * `mounting` の `undefined === undefined` で「✓ 取付方式」と出る（値の不在を一致とみなす経路。`CLAUDE.md`）。
   * - 取付方式 … 両方に取付の値があれば `sameMounting` の結果、無ければ null（「?」）
   * - 取付穴 … 取付穴形どうしなら `sameMounting` の結果、それ以外（ソケット形）は null。ソケット形に「取付穴一致」と言わない
   * - 補助接点 … どちらも登録が無ければバッジを出さない（undefined。ほとんどのリレーには関わらない項目のため）。
   *   片方だけなら null（「?」）。比べていないものを「✓」にも「△」にもしない
   */
  enrich(a, m) {
    const has = (d) => filled(d.specs?.sockets) || filled(d.specs?.mountHolePatterns);
    return {
      mountingMatch: has(a) && has(m) ? sameMounting(a, m) : null,
      holeMatch: bothHoleMounted(a, m) ? sameMounting(a, m) : null,
      auxMatch: !hasAux(a) && !hasAux(m) ? undefined : hasAux(a) && hasAux(m) ? sameAux(a, m) : null,
    };
  },
  /**
   * 上の段・後継のカードの補助接点の枠（D120 追記21）。上の段のカードには確認項目が出ないので、ここに出さないと
   * 補助接点付の候補が、付かない今の機器と「判定条件がすべて一致」の見出しの下に違いの表示なしで並ぶ。
   * どちらにも登録が無い組には出さない（補助接点に関わらないリレーの全カードに同じ枠が付き、読み流される）。
   * 下の段のカードは確認項目の `aux` の行が言う（コアは下の段では `detailPanels` を呼ばない）。
   */
  detailPanels(m, c) {
    if (!hasAux(m) && !hasAux(c)) return [];
    const same = sameAux(m, c);
    return [{
      tone: same ? 'ok' : 'warn',
      title: '補助接点',
      body: `今の機器：${formatAux(m.specs?.aux)} ／ 候補：${formatAux(c.specs?.aux)}。`
        + (same ? '構成は同じです。' : '今の機器の補助接点の有無と、使っている数を現物で確かめてください。「登録なし」は、補助接点が無いという意味ではありません。'),
    }];
  },
  /**
   * 下の段。候補にする条件を満たし、接点の構成が違う型式（D110 7-2 の段）。並びは同じメーカーを先、それ以外は登録順。
   * 後継は上の段（後継の段）に出るので除く（`tiersOf` も除くが、口が返す集合の意味をはっきりさせるため）。
   */
  alternates(m) {
    const list = devicesOf('relay')
      .filter((a) => a.id !== m.id && a.id !== m.successorId && eligible(a, m) && !sameContacts(a, m));
    const same = list.filter((a) => a.maker === m.maker);
    const other = list.filter((a) => a.maker !== m.maker);
    return [...same, ...other].map((a) => ({ tier: 'rework', parts: [{ id: a.id, qty: 1 }], rule: '接点の配線を変える' }));
  },
  /**
   * 確認項目（D110 7-2）。文面は事実と「何を確かめるか」まで。使えるかどうかは書かない
   * （`docs/design-common-alternates.md` 8-4）。
   *
   * 接点の構成の行は設計の確認項目の一覧に無いが、下の段のやることに「配線を変える」を出す（D110 7-2 の段）ために置く。
   * やることはコアの `cardGuide` が確認項目の行から作るので、行が無いと「配線を変える」を出す場所が無い。
   */
  checkDefs: [
    { key: 'contacts', label: '接点の構成', read: (d) => d.specs?.contacts, compare: 'equal', format: formatContacts,
      // 文の向きは `contactsCover` の式と同じ。基準の c は候補の c へ、足りない a・b は候補の余った c の NO 側・NC 側へ
      whenDiffers: '接点の構成が違います。配線を変えます。基準の c 接点（切換接点）は候補の c 接点につなぎます。候補の a・b で足りない基準の a 接点は候補の残りの c 接点の NO 側に、b 接点は NC 側につなぎます。どの端子がどちらかを端子番号で確かめてください。',
      todo: (r) => `配線を変える（候補は ${r.cand}）。基準の c 接点は候補の c 接点へ、足りない a 接点・b 接点は候補の残りの c 接点の NO 側・NC 側へつなぎ、端子番号で確かめる`,
      whenMissing: '接点の構成が登録されていません。現物の表示で確認してください。' },
    /*
     * 補助接点（D120 追記21）。どちらにも登録が無い組には出さない（`detailPanels` と同じ）。
     * 登録どうしが違う組は `auxCovers` が候補にしないので、出るのは「同じ」か、片方だけに登録のある「未登録」になる。
     * `whenDiffers`・`todo` は、条件を問わない組でこの行が使われたときに、文の無いまま止まらないように置く。
     */
    { key: 'aux', label: '補助接点', applies: (m, c) => hasAux(m) || hasAux(c),
      read: (d) => d.specs?.aux, compare: 'equal', format: formatAux,
      whenDiffers: '補助接点の構成が違います。今使っている補助接点の数と端子番号を確かめてください。',
      todo: (r) => `今使っている補助接点の数と端子番号を確かめる（候補の補助接点は ${r.cand}）`,
      whenMissing: '補助接点が片方にしか登録されていません（登録が無いことは、補助接点が無いという意味ではありません）。今の機器の補助接点の有無と、使っている数を現物で確かめてください。' },
    /*
     * 接点の定格は表記どうしで比べる。数値の大小では比べない。富士電機は IEC の AC-15・DC-13（L/R=70ms）、
     * オムロンは誘導負荷 L/R=7ms・cosφ=0.4 と試験の条件がメーカーで違い、数値を並べても大小が言えない（D110 7-2）。
     */
    { key: 'contactRating', label: '接点の定格', read: (d) => d.specs?.contactRating, compare: 'equal', format: relayLines,
      whenDiffers: '接点の定格の表記が違います（試験の条件がメーカーで違うため、数値の大小では比べていません）。使う回路の電圧・電流が候補の定格に収まるかを確かめてください。',
      todo: () => '使う回路の電圧・電流（コイル負荷・抵抗負荷の別を含む）が、候補の接点の定格に収まるか確かめる',
      whenMissing: '接点の定格が登録されていません。カタログ・現物で確認してください。' },
    /*
     * 取付穴のパターンは、メーカー指定の後継品のカードでも比べる（`onSuccessor`。D110 7-2）。
     * ただし後継がシリーズ単位（SCH4XG）だとコアがカードを作らないので、この行は出ない。その場合の注意は
     * ③の問い（`fieldQuestions`）が言う（7-3）。型式単位の後継を登録したときに、この行が働く。
     * SCH4XG の取付穴は 35×60 と 34×(48〜)52 の2通りで 30×48 の記載が無く、SH-4/G を 30×48 で付けている場合に
     * 付くかどうかは資料から言えない。集合で比べ、一部だけ共通なら「現場で確認」にする（今の穴が共通のどれかかを確かめる）。
     * ソケット形の組には取付穴が無いので出さない（`applies`）。
     */
    { key: 'mountHolePatterns', label: '取付穴のパターン', short: '取付穴', onSuccessor: true,
      applies: (m, c) => bothHoleMounted(m, c),
      read: (d) => d.specs?.mountHolePatterns, compare: 'set', format: (v) => v.join('、'),
      whenDiffers: '取付穴のパターンに共通のものがありません。',
      whenField: '取付穴のパターンの一部だけが共通です。今の取付穴が候補のパターンのどれかに当たるかを確かめてください。',
      todo: (r) => `今の取付穴が ${r.cand.split('、').join(' か ')} かを確かめる`,
      whenMissing: '取付穴のパターンが登録されていません。現物の穴の位置を確認してください。' },
    /*
     * コイルの極性。資料で極性が読めた型式だけが値を持つ（SCH4XG は接続図に (+)(−)。SH-4/G は「A1 A2」だけで
     * 有無が読めないのでキーが無い）。片方でも極性があれば向きを確かめる（D110 7-2）。
     * 片方に値が無い組は、コアが「未登録・現物で確認」にするので、その文で向きの確認を言う。
     */
    { key: 'coilPolarity', label: 'コイルの極性', read: (d) => d.specs?.coilPolarity, compare: 'equalOrField',
      whenField: 'コイルの極性の表記が違います。コイルの＋・−の向きを確かめて配線してください。',
      todo: () => 'コイルの＋・−の向きを確かめて配線する',
      whenMissing: 'コイルの極性が登録されていません（資料から読めない機種があります）。現物のコイル端子に＋・−の表示があるかを確かめ、あれば向きを合わせて配線してください。' },
    { key: 'dims', label: '外形', read: (d) => d.dims, compare: 'equal', format: relayDims,
      whenDiffers: '外形寸法が違います。盤に収まるか（幅・奥行き）を確かめてください。',
      todo: (r) => `盤に収まるか（幅・奥行き）を確かめる（候補：${r.cand}）`,
      whenMissing: '外形寸法が登録されていません。盤に収まるかを現物・カタログで確かめてください。' },
  ],
  /**
   * やることの並び。故障対応で取り違えたときの影響が大きい順にした。
   * 配線（接点の構成、次に補助接点）は間違えると回路が逆に動くので先頭。次に定格（接点が溶ける）、コイルの極性
   * （ダイオード入りでは逆につなぐと電源を短絡する）。取付と別メーカーの端子の並び、外形はその後。
   */
  todoOrder: ['contacts', 'aux', 'contactRating', 'coilPolarity', 'mountHolePatterns', MAKER_TODO, 'dims'],
  summary(d) {
    const s = d.specs || {};
    return [
      { label: '接点の構成', value: formatContacts(s.contacts) },
      { label: '補助接点', value: formatAux(s.aux) },
      { label: 'コイル', value: s.coilVoltage || '―' },
      { label: 'コイルの極性', value: s.coilPolarity || '―' },
      { label: '適用ソケット', value: filled(s.sockets) ? s.sockets.join('・') : '―' },
      { label: '取付穴', value: filled(s.mountHolePatterns) ? s.mountHolePatterns.join(' ／ ') : '―' },
      { label: '接点の定格', value: filled(s.contactRating) ? relayLines(s.contactRating) : '―' },
    ];
  },
  /**
   * 交換前に現場で確かめること（③の結果ヘッダの直下に1回だけ。`docs/design-common-alternates.md` 2-5、D110 7-3）。
   * `rework` の段には問いを必ず付ける（同 4-3）。基準機だけを受け取るので、後継はデータ（`successorId`）から引く。
   *
   * - いつも：今使っている接点の数と端子番号。接点の式（`contactsCover`）は基準機の接点を全部使っている前提なので、
   *   使っていない接点があれば候補の幅が広がる
   * - 後継がシリーズ単位のとき：コアがシリーズ単位をカードにしない（`computeCompatibles` の `isSeriesScope`）ので、
   *   後継のカードの確認項目（取付穴の `onSuccessor`）が画面に出ない。その代わりに次の2つを問いにする（7-3）
   *   - 後継の取付穴のパターンが、基準機のパターンを全部は含まないとき（SH-4/G の 30×48 が SCH4XG に無い）
   *   - 後継のコイルに極性があり、基準機の極性が登録されていない（資料から読めない・無い）とき
   *   型式名とパターンはデータから作る（文に直書きしない。データが変われば問いも変わる）。
   *   取付穴か極性のどちらかが片方に無い組では、その問いは作らない（含むかどうか・極性の有無を言えないため）
   */
  fieldQuestions(m) {
    const qs = ['今使っている接点（a・b・c）の数と、その端子番号'];
    const succ = m.successorId ? store.byId.get(m.successorId) : null;
    if (!succ || !isSeriesScope(succ)) return qs;
    const mine = m.specs?.mountHolePatterns;
    const theirs = succ.specs?.mountHolePatterns;
    if (filled(mine) && filled(theirs) && !mine.every((p) => theirs.includes(p))) {
      qs.push(`今の取付穴が、後継 ${succ.model} の取付穴（${theirs.join('・')}）のどれかか`);
    }
    if (typeof succ.specs?.coilPolarity === 'string' && succ.specs.coilPolarity && !m.specs?.coilPolarity) {
      qs.push(`後継 ${succ.model} はコイルに＋・−がある。付け替えるときに配線の向きを確かめる`);
    }
    return qs;
  },
  /**
   * 候補0件のときの説明。このカテゴリが候補にする条件（取付の形・コイル・接点）だけを言う
   * （ほかのカテゴリの除外理由を名乗らない。`registerCategory` の emptyNote の既定の JSDoc）。
   *
   * 基準機がシリーズ単位（SCH4XG）のときは、0件の理由が条件ではなく「シリーズ単位は基準にしない」こと
   * （`computeCompatibles` が空を返す）なので、その理由を言う。条件の文を出すと、登録に条件の合う型式が無いと読める。
   * 「個別の発注可能型式ではない」ことは②の `scopeNote` が言っているので、ここでは基準にしない理由と、次に何をするかだけ。
   */
  emptyNote: (m) => (isSeriesScope(m)
    ? 'この行はシリーズ単位の記載で、コイル電圧と接点構成が1つに決まらないので、候補を探す基準にしていません。実機の銘板でコイル電圧と接点構成を確かめてください。'
    : '取付の形（ソケット形は共通の適用ソケット、取付穴形は共通の取付穴のパターン）と、コイルの交流・直流の別と定格電圧が同じで、候補の接点で基準機の接点（c 接点は候補の c 接点で）をまかなえる型式だけを候補にしています。'
      // 補助接点の条件は、基準機に補助接点の登録があるときだけ掛かる。掛かっていない条件を0件の理由として名乗らない
      + (hasAux(m) ? `この機器は補助接点（${formatAux(m.specs.aux)}）付きなので、同じ構成の補助接点が登録された型式だけに絞っています。` : '')
      + '登録の中に、この条件に当たる型式がありません（取付・コイル・接点が登録されていない型式も候補にしません）。'),
});
