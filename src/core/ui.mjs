/** 描画部品。3アプリに重複していたウィザード・外形図・バッジをここに集約。 */
import { esc, num, dimDeltaText, DIM_DELTA_LEAD, successorChain } from './util.mjs';
import { primarySpec, formatSpec } from './registry.mjs';
import { evidenceRow, warningFor, stateOf, holdsNoDims } from './evidence.mjs';
import { CHECK_STATES } from './tiers.mjs';
import { docLinksOf } from './doclinks.mjs';

export function badge(ok, label, neutralLabel) {
  if (ok === null || ok === undefined) return `<span class="badge ev-dim">? ${esc(neutralLabel || label)}</span>`;
  return `<span class="badge ${ok ? 'ev-ok' : 'ev-warn'}">${ok ? '✓' : '△'} ${esc(label)}</span>`;
}

export function panelBox({ tone, title, body }) {
  return `<div class="cmp cmp-${tone}"><b>${esc(title)}</b><span>${body}</span></div>`;
}

/** 外形寸法の図。寸法が信用できるときだけ描く。 */
export function dimDiagram(dims, holes) {
  if (!dims) return '';
  const scale = Math.min(1.6, 180 / Math.max(dims.h, dims.w, 1));
  const w = dims.w * scale;
  const h = dims.h * scale;
  // 上に穴ピッチと奥行、下に幅、左に高さを置くので上下は非対称に空ける
  const padX = 34;
  const padTop = 40;
  const padBottom = 26;
  // ラベルが収まる最低幅を確保する。細長い部品でも上端の2つのラベルが重ならない。
  const vw = Math.max(w + padX * 2, 260);
  const vh = h + padTop + padBottom;
  const left = (vw - w) / 2; // 本体は常に中央
  let inner = '';
  if (holes) {
    const hw = holes.w * scale;
    const hh = holes.h * scale;
    const hx = left + (w - hw) / 2;
    const hy = padTop + (h - hh) / 2;
    inner =
      `<rect x="${hx}" y="${hy}" width="${hw}" height="${hh}" fill="none" stroke="var(--green)" stroke-width="1.2" stroke-dasharray="4 3"/>` +
      [[hx, hy], [hx + hw, hy], [hx, hy + hh], [hx + hw, hy + hh]]
        .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="3" fill="var(--green)"/>`).join('') +
      // 本体の外（上端より上）に置いて枠線と重ならないようにする
      `<text x="8" y="14" fill="var(--green)" font-size="11" text-anchor="start">穴 ${num(holes.w)}×${num(holes.h)}mm</text>`;
  }
  // 等倍で描く（width:100% で引き伸ばすと文字だけ巨大になるため）
  return `<svg viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}" style="max-width:100%" role="img" aria-label="外形寸法図">
    <rect x="${left}" y="${padTop}" width="${w}" height="${h}" fill="none" stroke="var(--amber)" stroke-width="1.6"/>
    ${inner}
    <text x="${vw - 8}" y="14" fill="var(--sub)" font-size="11" text-anchor="end">D ${num(dims.d)}mm</text>
    <text x="${vw / 2}" y="${padTop + h + 17}" fill="var(--sub)" font-size="11" text-anchor="middle">W ${num(dims.w)}mm</text>
    <text x="${left - 12}" y="${padTop + h / 2}" fill="var(--sub)" font-size="11" text-anchor="middle" transform="rotate(-90 ${left - 12} ${padTop + h / 2})">H ${num(dims.h)}mm</text>
  </svg>`;
}

/**
 * 生産終了 / メーカー撤退 / 検証状態の見出しバッジ。
 *
 * 「要確認」は仕様か外形寸法のどちらかが確認済みでないときに出す。外形寸法を持たないと宣言した
 * カテゴリ（`holdsNoDims`）では仕様の状態だけで決める（D100）。外形寸法の状態を見たままにすると、
 * そのカテゴリの全型式に「要確認」が付き、仕様が代表値の型式（311SM6-T2）の印が埋もれる。
 */
export function statusBadges(d) {
  let h = '';
  if (d.modelScope === 'series') h += '<span class="badge b-scope">シリーズ単位</span>';
  if (d.discontinued) h += '<span class="badge b-disc">生産終了</span>';
  if (d.makerExited) h += '<span class="badge b-disc">メーカー撤退</span>';
  const dimsOpen = !holdsNoDims(d) && stateOf(d, 'dims') !== 'verified';
  if (stateOf(d, 'specs') !== 'verified' || dimsOpen) {
    h += '<span class="badge ev-warn">要確認</span>';
  }
  return h;
}

/**
 * シリーズ単位のレコードであることの注意書き。
 *
 * 安川の生産中止一覧は1行が `SGDM / SGDH / SGDP` や `CACR-SR□□BB/BC` という
 * ワイルドカード付きのマスクで、個別の発注可能型式ではない。型式欄をそのまま
 * 発注番号と読まれると誤発注になるため、確認画面で明示する。
 */
export function scopeNote(d) {
  if (d.modelScope !== 'series') return '';
  return `<div class="warn"><div>⚠ この行は<b class="amber">シリーズ単位の記載</b>です
    （<span class="mono">□</span> <span class="mono">△</span> は容量などのワイルドカード）。
    個別の発注可能型式ではないので、実機の銘板で型式を確認してください。</div></div>`;
}

/**
 * 生産終了品であることの注意書き。
 *
 * ②の確認画面は型式を最大文字で見せる画面なので、ここに「新規発注できない」と
 * 書かれていなければ、その型式がそのまま発注番号として読まれる。
 * 後継は successorId から byId で解決する（型式名を文面に直書きしない。
 * データ側の後継指定が変われば表示もそのまま追随する）。
 *
 * ここが出すのは「生産終了・新規発注できない・後継は○○」だけで、note は取り込まない。
 * 生産終了品25件のうち note が置換えの条件なのは5件（「置換えに FR-E8AT03 が必要」など）で、
 * 残り20件は仕様説明・来歴・データ品質の注記。全部を ⚠ にすると本当に警告すべき5件と
 * 同じ重みになり、警告そのものが読み流される。note は noteBox が中立の枠で出す。
 *
 * 後継も生産終了のときは、そのことを言う（設計 D68・4章）。「後継は S-N10 です」で
 * 止めると、生産終了の S-N10 が発注番号として読まれ、上で防いだことが1段先で起きる。
 * その先の型式名はここに並べず、下の「後継品」の欄（successorChain）へ案内する。
 * 欄と同じ連鎖を同じ関数でたどるので、2つの表示の型式がずれない。
 * 連鎖の終わりまで生産終了なら、欄を見ても発注できる型式が無いので、
 * 登録が無いことまで言う（「アプリに無い」であって「後継が無い」とは言わない）。
 * 後継が生産中なら文は今までどおりで、gate・候補・③は変えていない
 * （後継バイパスを連鎖全体に広げる案は選ばなかった。設計 4章）。
 *
 * 後継そのものが連鎖の終わりなら、「欄を見てください」は出さない。欄には後継より
 * 先が無いので、案内しても読み手は何も見つけられない（TH-K60KP → TH-N60KP の形）。
 * 欄の先に型式があって終わりも生産終了なら、欄へ案内したうえで終わりの型式名を
 * 添えて登録が無いことを言う。「その先」だけだと、後継の先なのか欄の終わりの先なのか
 * 読み分けられない。終わりの型式名も successorChain から取り、直書きしない
 * （依頼者の決定 2026-10-22）。
 */
export function discontinuedNote(d, byId) {
  if (!d.discontinued) return '';
  const succ = d.successorId ? byId?.get(d.successorId) : null;
  let succLine = '';
  if (succ) {
    succLine = `後継は <b class="amber mono">${esc(succ.model)}</b> です。`;
    if (succ.discontinued) {
      // 後継が自分自身を指す壊れたデータでは連鎖が空になる。そのときは後継を終わりとみなす。
      const end = successorChain(d, byId).at(-1) ?? succ;
      succLine += `<b class="amber mono">${esc(succ.model)}</b> も<b class="amber">生産終了</b>です。`;
      if (end.id === succ.id) {
        succLine += 'このアプリには、その先の後継の登録がありません。';
      } else {
        succLine += 'その先の後継は下の「後継品」の欄を見てください。';
        if (end.discontinued) {
          succLine += `このアプリには、<b class="amber mono">${esc(end.model)}</b> より先の後継の登録がありません。`;
        }
      }
    }
  }
  return `<div class="warn"><div>⚠ この型式は<b class="amber">生産終了</b>です。
    新規発注はできません。${succLine}</div></div>`;
}

/**
 * 後継品への置換えに別途必要な部品の1行。後継品枠の中に置く。
 *
 * 「FR-E820-3.7K-1 に置換えられる」と「そのために FR-E8AT03 が要る」は
 * ひとつづきの手順なので、後継型式と物理的に離さない。別枠の警告にすると、
 * 後継型式だけを読んで発注され、アタッチメントが無くて取り付けられない。
 *
 * 品名も型式も replacementNote から解決する（表示側には直書きしない）。
 * 受注終了日・置換え後の注意は note が持ち、後継品枠より上の枠（noteBox）に出る（D120 追記15）。
 * ここへ混ぜないのは、長い注意文に埋もれて部品の形名が読み飛ばされるのを防ぐため。
 * `.cmp b` が色を上書きするため、橙にする語は b ではなく span で出す。
 */
export function replacementLine(d) {
  const r = d.replacementNote;
  if (!r) return '';
  return `<span>置換えには <span class="amber">${esc(r.partType)}</span>
    <span class="amber mono">${esc(r.partModel)}</span> が別途必要です。</span>`;
}

/**
 * メーカー公式資料へのボタン（`docs/design-doc-links.md` の D119）。②は既設品、③は候補カードに1つずつ。
 *
 * - 資料の無い型式には何も出さない（枠も見出しも）。空の枠を出すと「資料が登録されていない」と
 *   「資料が無い」の区別が付かないまま、押せない場所が画面に増える。
 * - 新しいタブで開く（`target="_blank"`）。アプリの画面（②の型式・③の候補）を残したまま資料を読むため。
 *   `rel="noopener"` は開いた先のページからアプリのタブを操作させないため（出典のリンクと同じ。`evidence.mjs`）。
 * - 文は「資料名 ページ 節」の形で、ページを必ず入れる。iPhone では `#page=` で目的のページに飛ばない
 *   ことがあり、ボタンの文だけがページを伝える（D119）。
 * - 「この資料のとおりに配線すれば使える」とは言わない。資料は確かめるための材料で、置換えの保証ではない。
 *   見出しの断りは「通信が要る」ことだけにする（アプリはオフラインで動くが、資料はメーカーのサイトにある）。
 * - 要ログインの資料は、押してからログイン画面に止まって迷わないよう、ボタンに「要ログイン」と出す。
 *
 * どのカテゴリでも同じ部品を使う（コア）。出るかどうかはレコードが `docLinks` を持つかだけで決まる。
 *
 * @param place `'confirm'`（②）なら置換え資料を出さない（`src/core/doclinks.mjs` の `onConfirm`）
 */
export function docLinksBlock(d, place) {
  const links = docLinksOf(d, { place });
  if (!links.length) return '';
  const btn = (l) => {
    const text = [l.title, l.page, l.section].filter(Boolean).join(' ');
    return `<a class="doc-link" data-kind="${esc(l.kind)}" href="${esc(l.url)}" target="_blank" rel="noopener">`
      // 部品の間の空白は文字として残す（flex の行では見た目に出ない）。無いと読み上げやコピーで「配線資料FR-…」と語がつながる
      + `<span class="dl-kind">${esc(l.kindLabel)}</span> <span class="dl-text">${esc(text)}</span>`
      + `${l.docNo ? ` <span class="dl-no mono">${esc(l.docNo)}</span>` : ''}`
      + `${l.loginRequired ? ' <span class="badge ev-warn dl-login">要ログイン</span>' : ''}</a>`;
  };
  return `<div class="doc-links"><b>メーカー資料（開くには通信が必要）</b>${links.map(btn).join('')}</div>`;
}

/** デバイスの note。移行元では一度も描画されていなかった。 */
export function noteBox(d) {
  if (!d.note) return '';
  return `<div class="note">${esc(d.note)}</div>`;
}

/**
 * 確認画面のスペック欄。
 *
 * 宣言された specDefs を必ず先頭に出し、そのあとにカテゴリ固有の summary を続ける。
 * こうしておくと、カテゴリ側が主スペックを summary に書き忘れても、
 * そのカテゴリの見出しスペック（電流／検出距離／導光路長など）が必ず表示される。
 */
export function specGrid(category, d) {
  const declared = category.specDefs
    .map((s) => ({ label: s.label, value: formatSpec(s, d) }))
    // シリーズ単位の行は個別型式の定格を持たない。「― だけの枠」を並べても読めない
    .filter((r) => !(d.modelScope === 'series' && r.value === '―'));
  const rows = [];
  for (const r of [...declared, ...category.summary(d)]) {
    if (rows.some((x) => x.label === r.label)) continue;
    rows.push(r);
  }
  return `<div class="grid">${rows.map((r) =>
    `<div class="spec"><div class="l">${esc(r.label)}</div><div class="v">${esc(r.value)}</div></div>`).join('')}</div>`;
}

/**
 * ③の候補リストのゾーン見出し。
 *
 * 「メーカーが後継として指定した1件」と「当アプリが窓や重なりで拾った候補」は
 * 根拠の強さが違う。1つの列に並べると、公式後継が候補No.1として並ぶだけになり、
 * 「No.1がだめならNo.2で代用」と読める。見出しで根拠を分けて、後者が
 * メーカーの保証ではないことを列の入口で言う。
 *
 * `.zone-head` は `.card` の外側に置く（カード内の見出しにすると、1件目の候補に
 * 属する説明のように読める）。
 */
export function zoneHead(kind, title, note) {
  return `<div class="zone-head ${esc(kind)}"><div class="t">${esc(title)}</div>${
    note ? `<div class="n">${esc(note)}</div>` : ''}</div>`;
}

/**
 * 主スペックが基準より小さい候補の数。
 *
 * `primaryStanding` は 'below' / 'atOrAbove' / 'unknown' / null を返す。
 * ここで数えるのは 'below' だけで、'unknown'（値が無くて比較できない）を
 * 小さい側にも大きい側にも寄せない。
 */
export function belowCount(category, m, list) {
  return list.filter((c) => category.primaryStanding(c, m) === 'below').length;
}

/**
 * カテゴリが `standingNote` を用意していないときに当てる中立文。
 *
 * どの物理量にも掛かる書き方にしてある。ここに電流の文を置くと、宣言を忘れた
 * カテゴリの画面へ「実際の負荷電流は…」が出る。実際、検出距離を主スペックに持つ
 * センサ3カテゴリで一度これが起きた（文面がコアに直書きされていたため）。
 * 中立文はぼやけるが、掛からない量の話をするよりはよい。
 */
const NEUTRAL_STANDING_NOTE = '実際に必要な値は現場の条件で決まるので、現場で確認してください。';

/**
 * 「基準より小さい」候補があるときの注意書き。候補リストの前に1回だけ出す。
 *
 * **書けるのは大小という事実までで、適合の可否は書かない。** アプリが知っているのは
 * 交換前の機器について登録されている値であって、現場で実際に必要な値ではない。
 * 34A の機器が付いていても実負荷が 20A なら 26A 品で足りるので、「容量不足」
 * 「使用不可」と書くと、成立する置換えを現場が捨てることになる。
 *
 * 前後の2文（何と比べたのか／表示が無い候補は何なのか）は**このアプリの挙動の説明**
 * なのでコアが持つ。真ん中の1文だけが物理量ごとに変わるので、カテゴリから受け取る。
 * 全文をカテゴリに持たせると、挙動を変えたときに全カテゴリの文面を直して回ることになる。
 *
 * 表示が無い候補について断りを入れているのは、無印が「基準以上」と
 * 「比較できる値が登録されていない」の2つを兼ねるため。無印を黙って
 * 「基準以上」と読ませない。
 */
export function loadCheckNote(category, n) {
  if (!n) return '';
  return `<div class="load-note">「基準より小さい」は、交換前の機器の登録値との比較です。
    ${esc(category.standingNote || NEUTRAL_STANDING_NOTE)}
    表示が無い候補は、基準以上か、比較できる値が登録されていないかのどちらかです。</div>`;
}

/**
 * 候補の主スペックが基準より小さいことの表示。
 *
 * 出すのは 'below' のときだけ。'atOrAbove' に「基準以上」と出すと、それ自体が
 * 使えるという保証に読める（実負荷を確認しないと決まらないのは大きい側も同じ）。
 * 'unknown' と null に何も出さないのは、判定していないものを判定したように
 * 見せないため。どちらも無印になるが、その断りは loadCheckNote が引き受ける。
 *
 * 置き場所は主スペックの値の直下。バッジ行に混ぜると「生産終了」「要確認」と
 * 同じ橙のピルが並び、どれが何の話なのか見分けがつかなくなる。
 */
function standingMark(category, m, c) {
  if (category.primaryStanding(c, m) !== 'below') return '';
  const ps = primarySpec(category);
  // 頭の △ は、カード内のバッジで「相違あり」を表しているのと同じ記号。値の直下に
  // 置くと主スペック（同じ橙）と地続きに見えるので、行の始まりを記号で示す。
  return `<span class="standing below">△ 基準 ${esc(formatSpec(ps, m))} より小さい</span>`;
}

/**
 * 下の段（classMatch / rework）の候補か。`c.tier` は `tiersOf` が下の段にだけ付ける。
 * 上の2段のカードは `computeCompatibles` の戻り値そのままで、`tier` を持たない。
 */
function isLowerTier(c) {
  return c.tier === 'classMatch' || c.tier === 'rework';
}

/**
 * 確認項目の表（設計 2-4）。1枚のカードに1つ。
 *
 * 違う・未登録・現場で確認は1行ずつ、1つも省かない（件数で打ち切ると、未登録を隠さない決定
 * 11-2-3 の目的に反する）。「同じ」は1行にまとめるが、項目名を並べて数えられる形で残す。
 * チェック欄は置かない（D14。保存する場所が無く、付いたチェックが「確認済み」と読まれる）。
 */
export function checkTable(rows) {
  if (!rows.length) return '';
  const st = new Map(CHECK_STATES.map((s) => [s.id, s]));
  const mark = (id) => `<span class="ck-mark">${esc(st.get(id).mark)} ${esc(st.get(id).label)}</span>`;
  const open = rows.filter((r) => r.state !== 'same').map((r) => `<div class="ck-row ck-${esc(r.state)}">
      <span class="ck-l">${esc(r.label)}</span>
      <span class="ck-v">基準 <span class="mono">${esc(r.base)}</span> / 候補 <span class="mono">${esc(r.cand)}</span></span>
      ${mark(r.state)}${r.note ? `<span class="ck-n">${esc(r.note)}</span>` : ''}
    </div>`).join('');
  const same = rows.filter((r) => r.state === 'same');
  const sameLine = same.length
    ? `<div class="ck-row ck-same">${mark('same')}<span class="ck-l">${same.map((r) => esc(r.label)).join('・')}</span></div>`
    : '';
  return `<div class="checks"><b>確認項目</b>${open}${sameLine}</div>`;
}

/**
 * 下の段のカードの中身（設計 2-7。D18〜D21）。要約 → この候補を使うときにやること → 確認項目の詳細の順。
 *
 * 故障対応中に表を最後まで読む人はいない（2-7-1）ので、やることを先に並べ、表は折りたたむ。
 * 表の中身は `checkTable` のまま変えずに `<details>` で包むだけにしてある。折りたたんでも DOM に残るので、
 * 行を `textContent` で読む検査はそのまま読める。見出しの件数は詳細に並ぶ項目の数（`guide.count`）。
 * 要約の空の行を消さずに「なし」と書くのは、行が無いと「同じ」「違う」のどちらかを読み落としたように見えるため。
 *
 * メーカー指定の後継品のカードも、`onSuccessor` の行が「同じ」でなかったときはこれを使う（D101）。
 * 後継のカードの `checks`・`guide` は宣言した行だけから作られているので、件数も宣言した行の数になる。
 */
export function lowerCardBody(c) {
  const g = c.guide;
  const line = (cls, head, items) => `<div class="${cls}">${esc(head)}：${items.length ? items.map(esc).join('・') : 'なし'}</div>`;
  const todos = g.todos.length
    ? `<div class="todo"><b>この候補を使うときにやること</b><ol>${g.todos.map((t) => `<li>${esc(t)}</li>`).join('')}</ol></div>`
    : '';
  return `<div class="gist">${line('gist-same', '同じ', g.same)}${line('gist-differs', '違う', g.differs)}</div>${todos}`
    + `<details class="ck-detail"><summary>確認項目の詳細（${num(g.count)}件）</summary>${checkTable(c.checks)}</details>`;
}

/**
 * 現場への問い（設計 2-5）。③の結果ヘッダの直下に1回だけ出す。
 * 問いは基準機の性質から出るので、候補の数だけ繰り返すと同じ文が何十回も並ぶ。
 * 答えを入力させて絞る仕組みは作らない（答えを保存する場所が無い）。
 */
export function fieldQuestionsPanel(questions) {
  if (!questions.length) return '';
  return `<div class="panel field-q"><b>交換前に現場で確かめること</b><ol>${
    questions.map((q, i) => `<li><span class="fq-n">問い${i + 1}</span> ${esc(q)}</li>`).join('')}</ol></div>`;
}

/**
 * 候補カード1件。
 *
 * 下の段のカードは同じ部品を使い、次だけを変える（設計 1-5）。
 * - 「候補No.1」は付けない。呼び出し側が添字 -1 を渡すうえ、ここでも下の段なら付けない。
 *   下の段の先頭が No.1 を名乗ると「一番の候補」と読まれる。
 * - 別メーカーのバッジは「別メーカー」。「互換」を名乗らない（11-2-1 ③）。
 *   上の段の「他社互換」は変えない（接触器・サーマルの画面が広く変わるため。D10）。
 * - `detailPanels` の代わりに確認項目の表。両方出すと同じ差が枠と表で2回出る（設計 2-3）。
 *   表の前に要約とやることを置き、表は折りたたむ（`lowerCardBody`。D18）。`note` は今までどおりその前
 * - 右上の寸法の表示（`dim-verdict`）は上の段と同じ（方向ごとの差。D23 は全カテゴリ・全段のカードに当てる）
 * - rework の段は型式の横に「× N台」。`.model` の中身は登録された綴りのままにする。
 *   rework では台数が 1 でも「× 1台」を出す（`docs/design-insulation-converter.md` 17-11 の4）。同じ型式が
 *   ルール違いで2枚並ぶ（相ごとに1台の × 2台と、B相を使わない場合の1台）ので、台数の表示の有無で見分けさせると、
 *   表示が無いカードを「台数の話ではない候補」と読ませる。classMatch は1台で置き換える段なので、今のまま出さない
 */
export function candidateCard(category, m, c, index) {
  const ps = primarySpec(category);
  const lower = isLowerTier(c);
  const lead = c.isSuccessor
    ? '<span class="badge b-succ">メーカー後継品</span>'
    : index === 0 && !lower ? '<span class="badge ev-ok">候補No.1</span>' : '';
  const cross = c.sameMaker ? ''
    : lower ? '<span class="badge b-cross">別メーカー</span>'
    : '<span class="badge b-cross">他社互換</span>';

  /*
   * 寸法が違うときは方向ごとの差（候補 − 基準）を出す（設計 1-7。D23）。
   * 「差 Σ…mm」（`dimDiff` の和）では、どの方向がどれだけ違うかも、候補が大きいのか小さいのかも読めなかった。
   * 分岐の条件（寸法未確認・寸法一致の判定）は `c.diff` のまま変えない。`diff` は各カテゴリの `rank` が
   * 並び順に使っているので、表示のためだけに別の値を作り、`diff` そのものには触れない。
   *
   * 1方向を1行にする（`.dd` を block に。区切りの「・」は文字として残し、画面では隠す）。
   * `.card-right` は縮まない（`flex-shrink:0`）ので、1行のままだと 375px 幅で右の列が 250px 前後に広がり、
   * 型式の列が細って折り返し、10枚はカードの枠からはみ出した（実測）。文字として「・」を残すのは、
   * 読み上げやコピーで3方向がつながって読めなくならないようにするため。
   *
   * 3方向の上に「今の機器より」を1行添える（依頼者の決定 2026-09-27）。符号だけでは、どちらから見た差かを
   * 画面から読み取れなかった。後ろの空白は「・」と同じく文字として残して画面では隠す（`.dd-sep`）。
   * 隠さないと行頭に空白が出る。残さないと textContent で「今の機器より高さ」と語がくっつく。
   *
   * 外形寸法を持たないと宣言したカテゴリ（`holdsNoDims`）では何も出さない（D100）。
   * そのカテゴリの `dimsTrustworthy` は必ず偽なので、全カードに「寸法未確認」が付き、
   * 取付穴を資料で比べた結果（バッジの「取付穴」）と食い違って読める。基準機のカテゴリで決めるのは、
   * 候補は同じカテゴリの型式しか来ない（`resolveAlternate` が別カテゴリの id を止める）ため。
   */
  const dimVerdict = holdsNoDims(m) ? ''
    : !c.dimsTrustworthy
    ? '<span class="dim-verdict dim">寸法未確認</span>'
    : c.diff === 0 ? '<span class="dim-verdict ok">寸法一致</span>'
    : `<span class="dim-verdict warn"><span class="dd-lead">${DIM_DELTA_LEAD}</span><span class="dd-sep"> </span>${dimDeltaText(c.dims, m.dims).split('・')
      .map((t) => `<span class="dd">${esc(t)}</span>`).join('<span class="dd-sep">・</span>')}</span>`;

  const badges = [
    c.holeMatch === null ? badge(null, '取付穴', '取付穴 要検証') : badge(c.holeMatch, '取付穴一致'),
    badge(c.mountingMatch, '取付方式'),
    c.methodMatch !== undefined ? badge(c.methodMatch, '検出方式') : '',
    c.threadMatch !== undefined ? badge(c.threadMatch, 'サイズ/ねじ径') : '',
    c.contactMatch !== undefined ? badge(c.contactMatch, '接点形式(NO/NC)') : '',
    c.outputMatch !== undefined ? badge(c.outputMatch, '出力方式') : '',
    c.tempDown !== undefined ? badge(!c.tempDown, '使用温度') : '',
    c.auxMatch !== undefined ? badge(c.auxMatch, '補助接点') : '',
    c.ifaceMatch !== undefined ? badge(c.ifaceMatch, '指令I/F') : '',
  ].filter(Boolean).join('');

  // 後継のカードは、`onSuccessor` の行が「同じ」でなかったときだけ `tiersOf` が `guide` を付ける（D101）。
  // 付いたときは下の段と同じ部品で要約とやることを出し、`detailPanels` は出さない（同じ差を枠と表で
  // 2回出さない。docs/design-common-alternates.md 2-3）。付かない後継のカードは今までどおり。
  const panels = lower || c.guide ? lowerCardBody(c) : category.detailPanels(m, c).map(panelBox).join('');
  const qty = lower && (c.qty > 1 || c.tier === 'rework') ? ` <span class="qty">× ${num(c.qty)}台</span>` : '';

  return `<div class="card">
    <div class="card-head">
      <div>
        <div class="maker">${esc(c.maker)} ${lead}${cross}${statusBadges(c)}</div>
        <div class="model mono">${esc(c.model)}</div>${qty}
      </div>
      <div class="card-right">
        <div class="primary-spec mono">${esc(formatSpec(ps, c))}</div>
        ${standingMark(category, m, c)}
        ${dimVerdict}
      </div>
    </div>
    <div class="badges">${badges}</div>
    ${noteBox(c)}
    ${panels}
    ${docLinksBlock(c, 'card')}
    <div class="evidence">${evidenceRow(c)}</div>
  </div>`;
}

export function warningBox(d) {
  const warns = warningFor(d);
  if (!warns.length) return '';
  return `<div class="warn">${warns.map((w) => `<div>⚠ ${w}</div>`).join('')}</div>`;
}
