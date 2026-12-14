/**
 * メーカー公式資料へのリンク（`docLinks`。`docs/design-doc-links.md` の D119）。
 *
 * **資料はレコード（型式）ごとに持つ。シリーズの表から引く形にはしない。**
 * D119 はどちらでもよいとしているが、シリーズ名で引くと、資料を確かめた人が見ていない型式にまで
 * リンクが黙って広がる。`series` の値は同じでも、型式によって別の取扱説明書を持つことがあり
 * （同じシリーズ名の下に通信仕様の違う型式が並ぶ）、後から同じシリーズ名で足したレコードにも
 * 確かめないまま資料が付く。型式に持てば、リンクは確かめた型式にだけ付き、検査もレコードを
 * そのまま見ればよい（間に表の引き当てが入らない）。代わりに、同じ資料を型式の数だけ書くことになる。
 * 表示は必ず `docLinksOf` を通すので、持ち方を変えるときに直すのはここと検査だけで済む。
 *
 * ここに置くのは画面が要る宣言（種類と表示名・並び）だけ。許可するドメインと書式の検査は
 * 画面に要らないので配布物に入れず、`tools/schema-map.mjs` に置く。
 */

/**
 * 資料の種類。並びは画面のボタンの並び（配線 → パラメータ → 置換え）。
 *
 * `onConfirm` は②（既設品の確認画面）に出すかどうか。置換え資料は「この組で置き換えるとき」の
 * 資料で、D119 は「後継・候補のカードに出してよい」としか書いていないので、②には出さない。
 * 置換え資料を持つのは、そのカードに出す側（後継・候補）のレコード。
 */
export const DOC_LINK_KINDS = [
  { id: 'wiring', label: '配線資料', onConfirm: true },
  { id: 'parameter', label: 'パラメータ資料', onConfirm: true },
  { id: 'replacement', label: '置換え資料', onConfirm: false },
];

/**
 * レコードの資料を、種類の宣言順に並べて返す（同じ種類の中はデータの順）。
 *
 * 宣言に無い種類は返さない。黙って捨てることになるが、`tools/verify-data.mjs` が
 * 宣言に無い種類をビルド前に落とすので、配布物に届くのは宣言にある種類だけになる。
 * 画面の側で知らない種類を「その他」として出すと、表示名の無いボタンが並ぶ。
 */
export function docLinksOf(d, { place } = {}) {
  /*
   * url が https: で始まらない要素は落とす（大文字・小文字は問わない。`new URL()` もスキームを小文字にして読むので、
   * verify-data を通る綴りをここで落とさない）。`javascript:`・`data:` の url を href に入れると、押したときに
   * アプリの画面でスクリプトが動く。verify-data は https 以外を落とすが、`node build.mjs` は verify を通さずに
   * 配布物を作れるので、画面の側でも止める。頭に空白がある url もここで落ちる（verify-data も空白を落とす）。
   * 許可ドメインまでは見ない（それは verify-data の仕事で、配布物に一覧を持たせない）。
   */
  const links = (Array.isArray(d?.docLinks) ? d.docLinks : [])
    .filter((l) => typeof l?.url === 'string' && /^https:\/\//i.test(l.url));
  const kinds = DOC_LINK_KINDS.filter((k) => place !== 'confirm' || k.onConfirm);
  return kinds.flatMap((k) => links.filter((l) => l?.kind === k.id).map((l) => ({ ...l, kindLabel: k.label })));
}
