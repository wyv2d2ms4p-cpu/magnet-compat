/**
 * 絶縁変換器の信号の分類表。別メーカー品を比べる（`classMatch` の段）ためだけに使う。
 *
 * 中身は `docs/design-insulation-converter.md` 12章の表をそのまま写したもので、各行の `src` が
 * その表の行 ID を指す。表の形と検査は `docs/design-common-alternates.md` 3-1・3-3。
 *
 * **`specs` の信号名（綴り）は変えない。** 綴りを寄せると `gate` がそのまま一致させ、
 * 別メーカー品が「判定条件がすべて一致」の段に入る（同 3-1。案A'' の実測で候補の辺 81本 → 83本）。
 * 綴りはそのままにして、比べるときだけこの表で分類に引き直す。
 *
 * **表に無い綴りを「一致」にも「不一致」にも倒さない。** `signalRowOf` は例外で止め、
 * `tools/verify-data.mjs` の「絶縁変換器の信号名 … 表に無い綴り 0」がビルド前に落とす
 * （CLAUDE.md「解析できないから一致とみなす」経路を作らない）。
 *
 * `src/categories/` に置くのは、`build.mjs` がこのディレクトリのモジュールを自動で拾うため。
 * `data/reference/` に置くと `build.mjs` を直すことになる（同 3-1）。カテゴリの登録はしない。
 */

/**
 * 分類名の閉じた一覧（12-3。入力21・出力11の32個）。表の行はこの一覧の名前しか使えない。
 * 一覧を別に持つのは、行の分類名の綴り間違いが「どれとも重ならない新しい分類」として
 * 黙って通り、候補が静かに消えるのを検査で落とすため（3-3 の検査4）。
 */
export const SIGNAL_CLASS_NAMES = {
  input: [
    '直流電圧入力 0〜10V', '直流電圧入力 0〜5V', '直流電圧入力 1〜5V', '直流電圧入力 0〜60mV',
    '直流電圧入力 ±10V', '直流電圧入力 ±5V', '直流電圧入力 ±1V', '直流電圧入力 ±100mV', '直流電圧入力 ±50mV',
    // M2VS の入力 2（0～100mV DC）。±100mV（IN-08）とはレンジが違うので別の分類（12-3・D50）
    '直流電圧入力 0〜100mV',
    '直流電流入力 4〜20mA', '直流電流入力 0〜1mA',
    '抵抗入力 0〜500Ω', '抵抗入力 0〜1kΩ', '抵抗入力 0〜2kΩ',
    '電圧パルス入力',
    // WVP-FZH の入力 12（PEAK TO PEAK 電圧検出・0V 中心 200mVp-p〜50Vp-p）。H を一定の電圧で判定する
    // 「電圧パルス入力」に入れると、しきい値で判定する機器に数百mV の信号を入れる置き換えが候補に出るので別の分類（D94）
    '電圧パルス入力 0V中心 200mVp-p〜50Vp-p',
    // 接点を受ける分類は、接点に掛ける電圧で分ける（12-6 の決定2）。WRPP（5V DC／10mA）と WGP-FZ・FV の入力 14 の
    // ON-OFFパルス（OFF時5V、ON時1mA）は電圧が同じ 5V なので同じ分類にした（D96）。電流の違いは分類名に入れず、
    // 行の `contactCurrent` と確認項目「接点に流れる電流」で示す。もとの名前「接点入力（検出 5V／10mA）」は WRPP だけの値だった
    '接点・オープンコレクタ入力', '接点入力（検出 5V）', 'ラインドライバ入力',
    // エムジー AC-AZ4-C の入力（銘板 AC 0-1A）。交流の入力は直流の入力と受ける信号が違うので、どの直流の分類にも
    // 入れない（D115・D49）。今の登録で同じ分類の型式は他に無く、候補は0件になる（10-1-7 の受け皿と同じ扱い）
    '交流電流入力 0〜1A',
  ],
  output: [
    '直流電圧出力 0〜10V', '直流電圧出力 0〜5V', '直流電圧出力 1〜5V', '直流電圧出力 ±10V',
    '直流電流出力 4〜20mA',
    '24V電圧パルス出力', '12V電圧パルス出力', '10V電圧パルス出力', '5V電圧パルス出力', 'オープンコレクタ出力', 'ラインドライバ出力',
  ],
};

/**
 * 分類表（12-4・12-5 の47行）。1行は「入力か出力か」と「綴り」の組。
 *
 * 出力は `outputSignal`・`output1Signal`・`output2Signal` を1つの欄として扱う（12-2）。
 * 「出力ごとに1台」のとき各台のどちらの出力を使ってもよい（D16）ので、第1出力と第2出力で
 * 別の表を持つと比べ方が書けない。
 *
 * `mode` の `selectable` は、1台がスイッチで複数の分類のどれか1つに設定されるもの（3-4）。
 *
 * `highV` は電圧パルス入力の2行だけが持つ「H と見る電圧の範囲」（12-6 の決定1）。
 * 同じ分類にした2社の入力で H の範囲が違い、その違いを向きのある確認項目で出すための値で、
 * 出典は同じ行（IN-15 は WGP-FZ の資料、IN-18 は MS3749 の **Rev.1.90**。登録済みの出典 Rev.2.10 では
 * 確かめていない。12-10 の1）。`data/` に持たないのは、綴り（型式コードの1欄）で決まる資料の値で、
 * レコードごとに変わらないため。
 *
 * `contactCurrent` は「接点入力（検出 5V）」を持つ2行（IN-15・IN-19）だけが持つ「接点に流れる電流」（D96・17-5-2）。
 * 形は `{ text, note?, src }` で、`text` は資料の電流の値の表記、`note` は資料の注記（使ってよい回路の条件。IN-15 だけ）、
 * `src` はその出典。`highV` と同じく綴りで決まる資料の値なので行に持つ。
 * `text` と `note` を分けたのは、もとは1つの文字列（`OFF時5V、ON時1mA（残留電圧が1.5V以下の回路で使用）`）で持っていて、
 * やることの文「接点が候補の電流（…）でも確実に働くかを確認する」に入れると括弧が入れ子になったため（PR #89 のレビューの指摘）。
 * 文言は分ける前と同じ。表の値は `insulation.mjs` の `formatContactCurrent` が分ける前と同じ1つの文字列に戻して出す。
 * 同じ分類にした2社の接点入力で、検出電圧は同じ 5V だが流す電流が違う（10mA と 1mA）。その違いを確認項目
 * 「接点に流れる電流」（`insulation.mjs` の `checkDefs`）で「現場で確認」として出すための値。
 * `highV` と違って出典を行の中に持たせたのは、IN-15 の出典の欄（設計文書 12-4）が電圧パルスの文言を主に書いていて、
 * 電流の値がどの文言から来たかを行だけで追えるようにするため。形と、持つ行が「接点入力（検出 5V）」の行と
 * 一致することは `tools/verify-data.mjs` が落とす。
 */
export const SIGNAL_CLASS_ROWS = [
  { src: 'IN-01', field: 'input', spelling: 'DC0～10V', classes: ['直流電圧入力 0〜10V'], mode: 'single' },
  { src: 'IN-02', field: 'input', spelling: 'DC0～5V', classes: ['直流電圧入力 0〜5V'], mode: 'single' },
  { src: 'IN-03', field: 'input', spelling: 'DC1～5V', classes: ['直流電圧入力 1〜5V'], mode: 'single' },
  { src: 'IN-04', field: 'input', spelling: 'DC0～60mV', classes: ['直流電圧入力 0〜60mV'], mode: 'single' },
  { src: 'IN-05', field: 'input', spelling: 'DC±10V', classes: ['直流電圧入力 ±10V'], mode: 'single' },
  { src: 'IN-06', field: 'input', spelling: 'DC±5V', classes: ['直流電圧入力 ±5V'], mode: 'single' },
  { src: 'IN-07', field: 'input', spelling: 'DC±1V', classes: ['直流電圧入力 ±1V'], mode: 'single' },
  { src: 'IN-08', field: 'input', spelling: 'DC±100mV', classes: ['直流電圧入力 ±100mV'], mode: 'single' },
  { src: 'IN-09', field: 'input', spelling: 'DC±50mV', classes: ['直流電圧入力 ±50mV'], mode: 'single' },
  { src: 'IN-10', field: 'input', spelling: 'DC4～20mA', classes: ['直流電流入力 4〜20mA'], mode: 'single' },
  { src: 'IN-11', field: 'input', spelling: 'DC0～1mA', classes: ['直流電流入力 0〜1mA'], mode: 'single' },
  { src: 'IN-12', field: 'input', spelling: 'ポテンショメータ 0～500Ω', classes: ['抵抗入力 0〜500Ω'], mode: 'single' },
  { src: 'IN-13', field: 'input', spelling: 'ポテンショメータ 0～1kΩ', classes: ['抵抗入力 0〜1kΩ'], mode: 'single' },
  { src: 'IN-14', field: 'input', spelling: 'ポテンショメータ 0～2kΩ', classes: ['抵抗入力 0〜2kΩ'], mode: 'single' },
  // 入力 14 は電圧パルスと ON-OFFパルス（無電圧接点）をディップスイッチで選ぶ（仕様書の型式コード表の枠と縦書きの
  // 「ディップスイッチにて選択」。17-2）。D1（確認できるまで接点を含まない）が解けたので selectable にした（D96）。
  // FV は同じ綴りを共有するので、FV の入力も selectable になる（12-4 の注1。FV は D5 で下の段に出ない）。
  // `highV` は電圧パルスの側の値、`contactCurrent` は接点の側の値
  { src: 'IN-15', field: 'input', spelling: '電圧パルス（大信号レベル）', classes: ['電圧パルス入力', '接点入力（検出 5V）'], mode: 'selectable',
    highV: { min: 5, max: 30, text: '5V以上30V以下' },
    contactCurrent: { text: 'OFF時5V、ON時1mA', note: '残留電圧が1.5V以下の回路で使用',
      src: '渡辺電機工業 仕様書 WGP-FZ（ページ表記 2105A-06）入力信号 コード 14「ON-OFFパルス（無電圧接点・オープンコレクタ対応タイプ）OFF時5V、ON時1mA ⚠残留電圧が1.5V以下の回路でご使用ください」。docs/watanabe-wgp-fz-verified.md 1章' } },
  { src: 'IN-16', field: 'input', spelling: '無電圧接点・オープンコレクタ', classes: ['接点・オープンコレクタ入力'], mode: 'single' },
  { src: 'IN-17', field: 'input', spelling: 'ラインドライバ・パルス', classes: ['ラインドライバ入力'], mode: 'single' },
  { src: 'IN-18', field: 'input', spelling: 'DC電圧パルス', classes: ['電圧パルス入力'], mode: 'single',
    // 50V は H のしきい値ではなく入力許容電圧（DC電圧入力型 50V DC max. 連続）。比べる区間の上限に使うが、
    // 表示ではしきい値と区別する（FZ の 5V以上30V以下は資料どおりの H の範囲なので、そのまま）
    highV: { min: 2, max: 50, text: 'しきい値 約2V・入力許容 50V DC まで（資料 Rev.1.90 の値）' } },
  { src: 'IN-19', field: 'input', spelling: '無電圧スイッチ', classes: ['接点入力（検出 5V）'], mode: 'single',
    contactCurrent: { text: '5V DC／10mA',
      src: 'エムジー 仕様書 WRPP（NS-2222 Rev.6）入力「入力検出電圧／電流 5V DC／10mA」。docs/msystem-wrpp-verified.md 3章' } },
  // RPPD の入力 J。MS3749 の L と同じく RS-422 の差動信号を受ける。回路の数は inputPhases が別に持つ（13-4）
  { src: 'IN-20', field: 'input', spelling: 'RS-422 ラインドライバ・パルス', classes: ['ラインドライバ入力'], mode: 'single' },
  // RPPD の入力 D。資料にあるのは H の下限（VH 5.25V以上）だけで上限の記載が無い。今の fits は閉じた区間しか
  // 受けないので、資料に無い上限で埋めずに highV を持たせない（確認項目は「未登録・現物で確認」。D37）
  { src: 'IN-21', field: 'input', spelling: '12V、24V電圧パルス', classes: ['電圧パルス入力'], mode: 'single' },
  // M2VS の入力4行。綴りは仕様書の表記のまま（単位と DC の間に空白1つ）で、渡辺電機工業の `DC0～10V` などに寄せない（D49）。
  // 寄せると `gate` が綴りで一致させ、別メーカーが「判定条件がすべて一致」に入る。分類で比べて下の段に出す（14-4）
  { src: 'IN-22', field: 'input', spelling: '0～10V DC', classes: ['直流電圧入力 0〜10V'], mode: 'single' },
  { src: 'IN-23', field: 'input', spelling: '4～20mA DC', classes: ['直流電流入力 4〜20mA'], mode: 'single' },
  { src: 'IN-24', field: 'input', spelling: '0～100mV DC', classes: ['直流電圧入力 0〜100mV'], mode: 'single' },
  { src: 'IN-25', field: 'input', spelling: '0～5V DC', classes: ['直流電圧入力 0〜5V'], mode: 'single' },
  // WVP-FZH の入力 12。綴りは資料の語から組み立て、WGP-FZ の `電圧パルス（大信号レベル）` に寄せない（D49）。
  // レンジを省くと、別の入力の電圧パルスと見分けが付かなくなる（10-1-5）。IN-15・IN-18・IN-21 と別の分類（D94。15-2）。
  // `highV` は持たせない。資料は PEAK TO PEAK 電圧検出で、H と見る電圧の記載が無い（一次資料メモ 1章）。
  // 資料に無い値で埋めない（IN-21 の D37 と同じ考え方。比べる組が出たときのカードは「未登録・現物で確認」になる）
  { src: 'IN-26', field: 'input', spelling: '電圧パルス（PEAK TO PEAK電圧検出タイプ、0Vを中心に200mVp-p～50Vp-p）',
    classes: ['電圧パルス入力 0V中心 200mVp-p〜50Vp-p'], mode: 'single' },
  // 東洋計器 DGP-2・DGP-2F の入力。レンジは型式から決まらず銘板の表記を値にした（D115）ので、綴りも銘板の表記のまま。
  // 渡辺電機工業の `DC0～10V`・`DC±10V`、エムジーの `0～10V DC` に寄せると、別メーカーが「判定条件がすべて一致」に入る（D49）
  { src: 'IN-27', field: 'input', spelling: 'DC 0-10V', classes: ['直流電圧入力 0〜10V'], mode: 'single' },
  { src: 'IN-28', field: 'input', spelling: 'DC -10～0～+10V', classes: ['直流電圧入力 ±10V'], mode: 'single' },
  // エムジー AC-AZ4-C の入力。型式コード AZ は指定電流レンジで、範囲は銘板の AC 0-1A で確定させた（D115）。
  // 綴りは同じ型式コード表の電流入力の書き方（`0～500mA AC`）に合わせた（D49）
  { src: 'IN-29', field: 'input', spelling: '0～1A AC', classes: ['交流電流入力 0〜1A'], mode: 'single' },
  { src: 'OUT-01', field: 'output', spelling: 'DC0～10V', classes: ['直流電圧出力 0〜10V'], mode: 'single' },
  { src: 'OUT-02', field: 'output', spelling: 'DC0～5V', classes: ['直流電圧出力 0〜5V'], mode: 'single' },
  { src: 'OUT-03', field: 'output', spelling: 'DC1～5V', classes: ['直流電圧出力 1〜5V'], mode: 'single' },
  { src: 'OUT-04', field: 'output', spelling: 'DC±10V', classes: ['直流電圧出力 ±10V'], mode: 'single' },
  { src: 'OUT-05', field: 'output', spelling: 'DC4～20mA', classes: ['直流電流出力 4〜20mA'], mode: 'single' },
  { src: 'OUT-06', field: 'output', spelling: '電圧パルス12V', classes: ['12V電圧パルス出力'], mode: 'single' },
  { src: 'OUT-07', field: 'output', spelling: '電圧パルス10V', classes: ['10V電圧パルス出力'], mode: 'single' },
  { src: 'OUT-08', field: 'output', spelling: 'オープンコレクタ', classes: ['オープンコレクタ出力'], mode: 'single' },
  { src: 'OUT-09', field: 'output', spelling: 'ラインドライバ・パルス', classes: ['ラインドライバ出力'], mode: 'single' },
  { src: 'OUT-10', field: 'output', spelling: '電圧パルス／オープンコレクタ（ディップスイッチ選択）',
    classes: ['5V電圧パルス出力', '12V電圧パルス出力', 'オープンコレクタ出力'], mode: 'selectable' },
  { src: 'OUT-11', field: 'output', spelling: '12V電圧パルス', classes: ['12V電圧パルス出力'], mode: 'single' },
  // RPPD の出力 P。H の電圧の違う出力を同じ分類にすると、12V を受ける入力に 24V が行く組が「分類が一致」に入り得る（D35）
  { src: 'OUT-12', field: 'output', spelling: '24V 電圧パルス', classes: ['24V電圧パルス出力'], mode: 'single' },
  // RPPD の出力 N。WRPP の `12V電圧パルス`（OUT-11）とは空白の有無だけが違う綴りで、資料の表記のまま別の行にした（D32・D38）
  { src: 'OUT-13', field: 'output', spelling: '12V 電圧パルス', classes: ['12V電圧パルス出力'], mode: 'single' },
  // RPPD の出力 J。入力 J（IN-20）とは空白の有無が違うが、欄が違うので別の行になる（13-3）
  { src: 'OUT-14', field: 'output', spelling: 'RS-422ラインドライバ・パルス', classes: ['ラインドライバ出力'], mode: 'single' },
  // M2VS の出力2行。入力と同じく仕様書の表記のまま（D49）。許容負荷抵抗の違いは確認項目で示す（12-7）
  { src: 'OUT-15', field: 'output', spelling: '4～20mA DC', classes: ['直流電流出力 4〜20mA'], mode: 'single' },
  { src: 'OUT-16', field: 'output', spelling: '0～10V DC', classes: ['直流電圧出力 0〜10V'], mode: 'single' },
  // 東洋計器 DGP-2・DGP-2F の出力。入力（IN-27・IN-28）と同じく銘板の表記のまま（D115・D49）
  { src: 'OUT-17', field: 'output', spelling: 'DC 0-10V', classes: ['直流電圧出力 0〜10V'], mode: 'single' },
  { src: 'OUT-18', field: 'output', spelling: 'DC -10～0～+10V', classes: ['直流電圧出力 ±10V'], mode: 'single' },
];

/** `specs` のキーから表の欄へ。出力の3つのキーは1つの欄（12-2） */
export const SIGNAL_FIELD_OF_KEY = {
  inputSignal: 'input', outputSignal: 'output', output1Signal: 'output', output2Signal: 'output',
};

/**
 * 綴りの行を引く。表に無ければ例外で止める（冒頭の「表に無い綴りを倒さない」）。
 * 表に同じ欄・同じ綴りの行が2つあっても止める。どちらを採ったかで分類が変わるため。
 */
export function signalRowOf(field, spelling) {
  const hits = SIGNAL_CLASS_ROWS.filter((r) => r.field === field && r.spelling === spelling);
  if (hits.length !== 1) {
    throw new Error(`絶縁変換器の分類表: ${field} の綴り ${JSON.stringify(spelling)} の行が ${hits.length} 行あります（1行であること）`);
  }
  return hits[0];
}
