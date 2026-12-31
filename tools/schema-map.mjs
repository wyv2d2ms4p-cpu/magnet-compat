/**
 * 移行仕様（宣言）。
 *
 * extract.mjs と verify-data.mjs は、このファイルを「唯一の仕様」として
 * それぞれ独立に実装する。extract は仕様に従って変換し、verify は仕様に従って
 * 移行元と移行先を突合する。両者が同じ変換コードを共有しないことで、
 * 変換バグを検証側が検出できるようにしている。
 */

/** 移行元キー → 移行先トップレベルキー（値は無変換） */
export const TOP_LEVEL = {
  id: 'id',
  maker: 'maker',
  model: 'model',
  category: 'category',
  capacityClass: 'compatKey',
  dims: 'dims',
  holes: 'holes',
  mounting: 'mounting',
  discontinued: 'discontinued',
  makerExited: 'makerExited',
  successorId: 'successorId',
  note: 'note',
  series: 'series',
};

/** 移行元キー → specs.* のキー（カテゴリ別、値は無変換） */
export const SPEC_MAP = {
  contactor: { ratedA: 'ratedCurrentA', ratedKW: 'ratedPowerKW', coil: 'coil', aux: 'aux', widthMM: 'widthMM' },
  starter:   { ratedA: 'ratedCurrentA', ratedKW: 'ratedPowerKW', coil: 'coil', aux: 'aux', widthMM: 'widthMM' },
  thermal:   { protect: 'protect', mountsOn: 'mountsOn', standalone: 'standalone', coil: 'coil', aux: 'aux' },

  proximity:  { ratedA: 'sensingDistanceMM', threadSize: 'threadSize', voltage: 'voltage', outputSpec: 'outputSpec', tempMax: 'tempMaxC', cableColors: 'cableColors', compatGroup: 'compatGroup' },
  photo:      { ratedA: 'sensingDistanceMM', threadSize: 'threadSize', voltage: 'voltage', outputSpec: 'outputSpec', tempMax: 'tempMaxC', cableColors: 'cableColors', compatGroup: 'compatGroup', detectMethod: 'detectMethod' },
  ultrasonic: { ratedA: 'sensingDistanceMM', threadSize: 'threadSize', voltage: 'voltage', outputSpec: 'outputSpec', tempMax: 'tempMaxC', cableColors: 'cableColors', compatGroup: 'compatGroup', detectMethod: 'detectMethod' },
  // special の ratedA は下記 SPECIAL_DISTANCE_KEY で動的に決まる
  special:    { threadSize: 'threadSize', voltage: 'voltage', outputSpec: 'outputSpec', tempMax: 'tempMaxC', cableColors: 'cableColors', compatGroup: 'compatGroup', detectMethod: 'detectMethod' },

  inverter: { ratedA: 'ratedCurrentA', ratedKW: 'ratedPowerKW', voltage: 'voltage', voltClass: 'voltClass', brand: 'brand', controlTerminals: 'controlTerminals', parameters: 'parameters', controlModes: 'controlModes', vclass: 'vclass', pgOption: 'pgOption', pgFeedback: 'pgFeedback' },
  servo:    { ratedW: 'ratedPowerW', voltage: 'voltage', voltClass: 'voltClass', brand: 'brand', iface: 'iface', ikey: 'ikey', motor: 'motor', encoder: 'encoder', io: 'io' },
};

/**
 * 移行元に対応が無く、追加レコードだけが持つ specs キー。
 *
 * SPEC_MAP は「移行元キー → 移行先キー」の対応表なので、移行元に存在しない
 * スペックをそこへ書くと、対応の無い左辺が混ざって突合の仕様が読めなくなる。
 * フェーズ2以降に公式資料から足したスペックはこちらに宣言し、
 * verify-data.mjs の「追加レコードの規約」がホワイトリストとして参照する。
 */
export const ADDED_SPEC_KEYS = {
  /**
   * ratedCapacityKVA … 定格容量(kVA)。
   * インバータの多重定格(ND/LD)のうち **ND定格** の値だけを入れる。
   * 主スペックの ratedCurrentA も同じくND定格で、形名の容量表記・電流コードが
   * ND基準であることに合わせてある。LD定格は登録しない（README「データの約束」）。
   *
   * loadClass … 負荷区分。適用モータ容量（ratedPowerKW）が軽負荷の定格の値である機種だけが '軽負荷' を持つ（D120 追記12）。
   * 三菱 FR-F800 は ND 定格が無く、容量は LD 定格の値。区分を持たずに容量だけで比べると、過負荷に弱い機種が
   * 重負荷側（ND・HHD）の機種の候補に混ざる。キーの無い機種は「軽負荷と分かっていない」の意味で、重負荷側とは名乗らせない。
   */
  inverter: ['ratedCapacityKVA', 'loadClass'],

  /**
   * 電磁開閉器（D120 追記16）。`enclosure` … ケースカバー・押しボタンの有無。資料が「ケースカバー付」「押しボタン付」と
   * 分けている型式だけが持ち、ほかはキーごと不在（「ケース無し」と確かめたわけではないので、値で「無し」と書かない）。
   * 使ってよい値は `src/categories/contactor.mjs` の `ENCLOSURES`。値が同じ型式どうしだけを比べる。
   */
  starter: ['enclosure'],

  /**
   * サーマルリレー（D120 追記47・設計 D122。`docs/design-common-alternates.md` 11章）。`tripClass` … トリップクラス。
   * 資料に書かれたクラスの数字の文字列（`"20"` など）。使ってよい値は `src/categories/thermal.mjs` の `TRIP_CLASSES`。
   * 資料でクラスを確かめた型式だけが持ち、ほかはキーごと不在（標準形はクラス10 が多いという一般論で埋めない）。
   * 両方が持って値が違う組は候補に出さず、片方だけが持つ組はカードで「クラスを確かめる」と言う。
   */
  thermal: ['tripClass'],

  /**
   * フォトスイッチのうちファイバアンプ（`compatGroup: "ファイバアンプ"`。D120 追記39・設計 D123。`docs/design-common-alternates.md` 12章）。
   * `lightColor` … 光源の色（`"赤色"`・`"赤外"`）。`lightWavelengthNM` … 光源の波長(nm)。表示だけで、比べる条件にしない（追記39 の言葉は「色」）。
   * `controlOutputCount` … 制御出力の数（仕様の表の「1出力+1入力/出力切替タイプ」は 1）。
   * `connectionType` … `"コード式"`・`"コネクタ式"`。`amplifierType` … `"単独型"`・`"連結型の親機"`・`"連結型の子機"`。
   * 使ってよい綴りは `src/categories/sensor-common.mjs` の `FIBER_*`。公式の表で確かめた型式だけが持ち、ほかはキーごと不在
   * （同じ系列のほかの型式から流用しない）。値が片方に無い組は、比べる経路では候補にしない。
   */
  photo: ['lightColor', 'lightWavelengthNM', 'controlOutputCount', 'connectionType', 'amplifierType'],

  /**
   * 絶縁変換器（MTT MS3749 系・渡辺電機工業 WVP / WGP 系・エムジー WRPP）。移行元の3アプリには存在しない
   * カテゴリなので、全キーがここの宣言になる。
   *
   * **1つのカテゴリに2系統が同居していて、持つキーが違う。**
   * MS3749（パルスアイソレータ）は出力を2系統持ち、応答の速さを
   * 「最大出力周波数」で語る。WVP（アナログのアイソレータ）は出力が1系統で、
   * 応答の速さを「応答時間」で語る。同じ物理量ではないので同じキーに寄せない
   * （`output1Signal` と `outputSignal`、`output1MaxFreqHz` と `responseUs` は
   * それぞれ別のキー）。持たない側はキーごと不在にする。
   * どちらの系統かは `specs` のキーで決まり、`src/categories/insulation.mjs` の
   * gate は「出力信号のキーが違う組は候補にしない」でこの2系統を分けている。
   *
   * 出力を `output1Signal` / `output2Signal` と**別キー**にしてあるのは、
   * 集合（配列）で持つと第1出力・第2出力の**位置情報が失われる**ため。
   * 現場は端子番号で配線し、仕様書 p.2 の端子配置図でも第1出力は端子④⑤、
   * 第2出力は⑥⑦⑧と物理的に分かれている。どちらの出力かは判定にも直結する
   * （`src/categories/insulation.mjs` の gate）。
   *
   * 第2出力を持たない1出力型は `output2Signal` を**キーごと不在**にする
   * （型式コードの第2出力に「未記入：なし」がある）。空文字や "なし" で
   * 埋めないこと。周波数も同様に `output2MaxFreqHz` ごと落とす。
   *
   * 周波数を Hz の整数で持つのは、キー名だけで物理量と単位が決まるようにする
   * ため（README「データの約束」）。表示の kHz 換算はカテゴリ側の format が行う。
   *
   * `option` は型式コード末尾の `／□`（`/AT` のように複数指定できる）なので
   * **配列**で持つ。要素は `{ code, text }` の2つ組で、`code` だけでは現場に
   * 伝わらない（画面に「H」とだけ出ても意味が読めない）ため `text` を必ず添える。
   * オプションを持たない型式は**キーごと不在**にする。空配列にすると、
   * `formatSpecValue` の `v == null` に掛からず「―」にならないため、
   * 「持たない」と「持つが空」が画面で見分けられなくなる。
   * この2つは `tools/verify-data.mjs` の option の検査が機械的に見る。
   *
   * WVP 側の4キー（`inputResistance` / `outputSignal` / `outputLoad` /
   * `responseUs`）について。
   *
   * - `responseUs` だけを **μs の数値**にしてあるのは、判定に使う唯一の量だから。
   *   資料の表記は機種ごとに「約500μs」「約25ms」「約200ms」と単位が割れていて、
   *   文字列のままでは DE と DS の大小を比較できない。μs にそろえて持ち、
   *   表示の「約〜ms」への変換はカテゴリ側の format が行う（周波数を Hz の整数で
   *   持って kHz で出すのと同じ形）。キー名に単位を入れるのは README「データの約束」。
   * - `inputResistance` / `outputLoad` / `powerSupply` を**文字列**にしてあるのは、
   *   値そのものが単位と向きを含むから（`1MΩ` / `750Ω以下` / `2.5kΩ以上`）。
   *   許容負荷抵抗は出力コードによって「以下」と「以上」が入れ替わる（電流出力は
   *   上限、電圧出力は下限）ので、数値だけにすると意味が反転したまま残る。
   *   判定にも使わないため、資料の表記をそのまま持つ。
   *
   * パルス側の2キー（`inputPhases` / `outputLogic`）について。
   *
   * - `inputPhases` … 入力の相数（入力回路数）。**整数**で持つ。エムジー WRPP は
   *   ロータリエンコーダの A相・B相を別々の回路で受ける2相入力で、MS3749・WGP-FZ は
   *   入力1回路。信号種別の綴りだけでは「2相を受ける機器」と「1相しか受けない機器」を
   *   区別できないので、キーを分けた。`gate` は**出力信号のキーが `output1Signal`
   *   （パルス側）のときだけ**この値の一致を要求する（`src/categories/insulation.mjs` の
   *   `phasesMatch`）。アナログ側（`outputSignal`）は相数で語らないので、キーごと不在にする。
   *   名前を `input` で始めたのは `inputSignal` / `inputResistance` と同じく、型式コードの
   *   入力欄から決まる量であることを名前で示すため。数だけで単位が無い量なので、
   *   単位の接尾辞は付けない（README「データの約束」の単位の約束は物理量の話）。
   *   ラインドライバ入力の INPUT A・B は差動の2本で1回路なので、相数は1
   *   （`docs/mtt-ms3749-input-terminals.md` 2章）。
   * - `outputLogic` … 出力の論理（`反転` など）。**表示だけに使い、判定には使わない**
   *   （依頼者の判断）。型式コードで論理を選ぶ機種（WRPP の ④欄）だけが持つ。
   *   MS3749 は論理を前面の極性反転スイッチで決めるので型式から決まらず、キーごと不在
   *   （その旨は各レコードの `note` にある）。
   *
   * `responseBound` … `responseUs` が**上限**であることの印（`docs/design-insulation-converter.md` 14-5・D51）。
   * 値は `'max'` だけ。エムジー M2VS の標準応答形は資料が「0.5s以下」と上限だけを書いているので、
   * `responseUs: 500000` にこの印を添え、画面は「約」を付けずに「500ms以下」と出す。
   * 印を `responseUs` の値の中（文字列 `'500ms以下'` など）に入れないのは、`gate`（`responseWithin`）が
   * 数値の大小で比べる唯一の量で、値を数値のまま保つため。上限で比べるのは候補の側では安全側（D51）。
   * `responseUs` を持たないレコードは持たない（`tools/verify-data.mjs` が落とす）。単位を持たない印なので、
   * 単位の接尾辞は付けない（`inputPhases` と同じ。README「データの約束」の単位の約束は物理量の話）。
   *
   * `phaseOutputAssign` … 入力の相と出力の割り付け（`docs/design-insulation-converter.md` 17-3・17-5-2）。
   * **入力2相（`inputPhases: 2`）の型式だけが持ち、2相の型式は必ず持つ。** 値は2つだけで、宣言は
   * `src/categories/insulation.mjs` の `PHASE_OUTPUT_ASSIGNS`。
   *   - `各相を第1・第2出力に分配` … エムジー WRPP（仕様書の「2相パルス入力信号を絶縁して2出力に分配」。
   *     `docs/msystem-wrpp-verified.md` 3章）
   *   - `入力1を第1出力・入力2を第2出力` … エムジー RPPD（仕様書 p.8 のブロック図「入力信号1 → 第1出力、入力信号2 → 第2出力」。`docs/msystem-rppd-verified.md` 2章）
   * 同じ「2相・2出力」でも、1台あたりの出力の点数が違う（WRPP 4点・RPPD 2点）。`inputPhases` と出力のキーの
   * 有無だけでは2つを見分けられず、「相ごとに1台」の組み合わせ（`alternates` の `rework`）が RPPD にも当たる。
   * 注記（`note`）の文を読んで見分けると、文を直しただけで候補が変わるので、値として持つ。
   * キーが無いことを「分配でない」とみなさない（CLAUDE.md「解析できないから一致とみなす」経路を作らない）。
   * 欠けと値の綴り違いは `tools/verify-data.mjs` が落とす。表示（②）には出さない（判定の材料で、
   * 同じことを `note` が文で言っている）。
   *
   * `altSeries`・`discontinuedAt` … 機種の記号だけの生産終了の行（`modelScope: "series"`。D120 追記13）だけが持つ。
   * サーボの生産中止シリーズ（`DISCONTINUED_SERIES.SPEC_MAP`）と同じ意味なので、同じキー名にした。
   * サーボの残り2つ（部品の受付終了・修理期限）は、富士電機・エムジーの一覧に欄が無いので宣言しない。
   * 代替の記号は型式ではなく、指す先のレコードも無い。`successorId` に入れず、表の綴りのまま文字列で持つ。
   */
  insulation: [
    'inputSignal', 'output1Signal', 'output2Signal',
    'output1MaxFreqHz', 'output2MaxFreqHz', 'powerSupply', 'option',
    'inputResistance', 'outputSignal', 'outputLoad', 'responseUs',
    'inputPhases', 'outputLogic', 'responseBound', 'phaseOutputAssign',
    'altSeries', 'discontinuedAt',
  ],

  /**
   * リミットスイッチ・マイクロスイッチ（基本スイッチ）。移行元に無いカテゴリなので全キーがここの宣言。
   * 設計は `docs/design-limit-switch.md` 4章、値の出典は `docs/limit-switch-sources.md`。
   *
   * - 取付穴は既存の `holes`（`{w, h}`。4穴の縦横）では表せない（2穴1列）ので、3つのキーに分けた。
   *   `mountHoleCount`（整数）・`mountHolePitchMM`（数値）・`mountHoleDiameters`（穴ごとの表記の配列）。
   *   径を数値にしないのは、Honeywell SM の資料に数値の径が無く、注記（2,21 mm 以下のピン・ねじ）しか
   *   無いため（D90）。数値と注記を同じ型に寄せると、読み替えが要る。
   * - `mountScrew` は取付ねじの呼び（`M4`）。表示だけに使う。
   * - `operatingPositionMM` は動作位置の表記（`21.5±0.5`）。公差ごと表記で持ち、表記どうしで比べる。
   * - `dcRating` / `acRating` は電圧ごとの行（抵抗負荷・誘導負荷）の**配列**。交流と直流は分けて持つ
   *   （設計文書4章）。資料に欄が無い側はキーごと不在。
   * - `actuator` / `terminal` / `protection` / `contactForm` は資料の表記の文字列。
   */
  limitswitch: [
    'mountHoleCount', 'mountHolePitchMM', 'mountHoleDiameters', 'mountScrew',
    'actuator', 'operatingPositionMM', 'dcRating', 'acRating',
    'terminal', 'protection', 'contactForm',
  ],

  /**
   * リレー（補助継電器・ミニパワーリレー）。移行元に無いカテゴリなので全キーがここの宣言。
   * 設計は `docs/design-photo-batch-2026-12-13.md` 7章（D110）。
   *
   * - `contacts` … 接点の数 `{ a, b, c }`（整数）。3つとも必ず持つ。b 接点が無い型式の `b: 0` は
   *   「該当なし」ではなく「数が 0」という値なので、キーの不在で表さない（README「該当なし」は番兵の話）。
   *   どれかが欠けた・整数でないレコードは `gate` が候補にせず、`tools/test-relay.mjs` が落とす。
   *   シリーズ単位（SCH4XG、三菱の SR-N 系の旧形と代替 SR-T 系〔D120 順番表8〕、その前の SR-K 系〔同40〕、SR-K10 系と代替 SR-K100 系・SR-K の耐熱形〔同41・42〕、SR-K6/K63 系〔同61〕）は接点構成が形名だけでは決まらない
   *   （注文の記号で選ぶ・仕様ページに複数の構成が並ぶ）ので、キーごと持たない。SR-K 系（SR-K4・K5・K8）と SR-K の二種耐熱形は仕様の資料が無く、specs そのものが空。
   *   銘板の情報だけで登録した MM2XP-JE も、資料で接点構成を確かめられないのでキーごと持たない（D105 と同じ扱い。
   *   取付の形も持たないので候補は0件）。例外はシリーズ単位・MM2XP-JE・取付の値が資料に無い富士 HH22P/HH23P の鉄道車両向け特殊品・取付の値を持たせないパナソニック HC/HJ/HL/HG/HP だけで、`tools/test-relay.mjs` が名指しで確かめる。
   * - `aux` … 補助接点の数 `{ a, b }`（整数。電磁接触器の `aux` と同じ形）。主接点（`contacts`）と定格が違うので足さずに別に持つ
   *   （D120 追記21。富士 RN40 の補助接点付）。登録の無い型式はキーごと不在で、画面では「登録なし」と出す（「補助接点なし」と言い切らない）。
   *   補助接点の定格は比べる項目にしていないので note に書く。
   * - `coilVoltage` … コイルの交流・直流の別と定格電圧の表記（`DC24V`）。表記どうしで比べる（D110 7-2 の2）。
   * - `sockets` / `mountHolePatterns` … 取付の形。ソケット形は適用ソケットの形式の配列、取付穴形は
   *   取付穴のパターン（縦×横の表記。穴が2つで1方向のピッチしか無い富士 RN は「縦35（2穴）」のように向きと穴数を書く）の配列。1つの型式はどちらか一方だけを持つ（`tools/test-relay.mjs`）。
   *   既存の `holes`（`{w, h}`）を使わないのは、SH-4/G が3通りの取付穴を持ち、1組の縦横で表せないため。
   * - `contactRating` … 接点の定格の行の配列（資料の表記）。メーカーで試験の条件が違う
   *   （富士電機は IEC の AC-15・DC-13〔L/R=70ms〕、オムロンは誘導負荷 L/R=7ms・cosφ=0.4）ので、
   *   数値に分けず表記のまま持ち、表記どうしで比べる（D110 7-2 の確認項目）。
   * - `coilPolarity` … コイルの極性の表記。資料で極性が読めた型式だけが持つ（読めない型式はキーごと不在）。
   */
  relay: [
    'contacts', 'aux', 'coilVoltage', 'sockets', 'mountHolePatterns', 'contactRating', 'coilPolarity',
  ],

  /**
   * 電源（`power`。`docs/design-photo-batch-2026-12-13.md` 8章の D111）。移行元に無いカテゴリなので全キーがここの宣言。
   *
   * - `powerType` … 種類（`DC電源`／`冗長モジュール`）。種類が違う組は比べない（D111）。
   * - `inputRanges` … 入力の種類ごとの範囲の**配列**。要素は `{ kind, phases, minV, maxV, text }`。
   *   `kind` は `交流`／`直流`、`phases` は交流だけが持つ（直流に相数は無いのでキーごと不在）。
   *   交流と直流の両方を受ける型式（TRIO3）があるので、1つの区間にまとめない。まとめると「直流も受けるか」が消え、
   *   交流だけの型式を、直流で使っている基準機の候補に出してしまう。`text` は資料の書き方（公称と許容差）を見せるためだけに持ち、比べない。
   * - `outputVoltageV` … 出力電圧（公称）。冗長モジュールは入力の電圧がそのまま出る（入力 − 電圧差）ので持たない。
   * - `outputVoltageAdjustV` … 出力電圧の調整範囲 `{min, max}`。コアの `fits` で比べる。
   * - `ratedOutputCurrentA`・`outputPowerW` … 定格出力電流・出力電力。
   * - `inputCount`・`ratedInputCurrentPerInputA`・`voltageDropV` … 冗長モジュールだけが持つ（8-3）。
   * - `terminal` … 端子の方式 `{ input, output }`。冗長モジュールは入力と出力で方式が違う（2907380）ので、1つの文字列にしない。
   * - `dinRail` … DIN レールの種類（資料の表記）。
   * - `installClearanceMM` … 上下の空き `{ top, bottom }`。
   * - `railMountedDepthMM` … DIN レールに付けたときの奥行き。資料が `Depth` とは別に書いている型式（TRIO3）だけが持つ。
   * - `parallelConnection`・`seriesConnection` … 並列・直列運転の可否（真偽）。可否だけを比べるので、
   *   資料の目的の書き方（冗長・容量アップなど）は `note` に置く。
   * - `deratingFromC` … 出力電力を下げ始める周囲温度。
   */
  power: [
    'powerType', 'inputRanges', 'outputVoltageV', 'outputVoltageAdjustV', 'ratedOutputCurrentA', 'outputPowerW',
    'inputCount', 'ratedInputCurrentPerInputA', 'voltageDropV',
    'terminal', 'dinRail', 'installClearanceMM', 'railMountedDepthMM',
    'parallelConnection', 'seriesConnection', 'deratingFromC',
  ],

  /**
   * 通信変換器（`commconv`。`docs/design-photo-batch-2026-12-13.md` 9章の D112）。移行元に無いカテゴリなので全キーがここの宣言。
   * 製品ページの説明文にある分だけを持つ（伝送距離・電源電圧の範囲・消費電流・電気側のコネクタはデータシートを
   * 読んでいないので宣言もしない。宣言しておくと、出典の無い値を入れても検査で止まらない）。
   *
   * - `protocol` … プロトコル（資料の表記。`PROFIBUS`）。
   * - `maxDataRateMbps` … 最大伝送速度。候補は基準機と同じか大きい（D112）。
   * - `opticalWavelengthNM` … 光の波長。
   * - `opticalConnector` … 光コネクタ（資料の表記。`BFOC`）。
   * - `opticalPortCount` … 光のポート数。終端用（E、1点）と中継用（T、2点）をこの値で分ける（9章）。
   * - `fiberTypes` … 対応するファイバの種類の**配列**。集合として比べる（並べ方の違いを違いにしない）。
   */
  commconv: [
    'protocol', 'maxDataRateMbps', 'opticalWavelengthNM', 'opticalConnector', 'opticalPortCount', 'fiberTypes',
  ],
};

/**
 * thermal の rangeMin/rangeMax は specs.setRangeA:{min,max} へ集約する。
 * 1対1でないため SPEC_MAP と分けて宣言する。
 */
export const THERMAL_RANGE = { from: ['rangeMin', 'rangeMax'], to: 'setRangeA' };

/**
 * special カテゴリの ratedA は detectMethod によって意味が変わる。
 * LLK(導光路) のみ長さを持ち、それ以外は ratedA:0（＝該当なし）でキーを持たない。
 */
export const SPECIAL_LLK_METHOD = 'LLK(導光路/ライトガイド)';
export const SPECIAL_DISTANCE_KEY = 'lightGuideLengthMM';

/**
 * 生成データのID名前空間化。
 *
 * fa-compat.html の makeId(key, volt, kw) は系列キー・電圧・容量しか見ないため、
 * 同じ系列キーが INV_SERIES と VEC_SERIES の両方に登録されている FR-A800 系で
 * IDが衝突する（40件）。元アプリでは GENERAL_DEVICES と VECTOR_DEVICES が
 * 別配列で同時に表示されないため露見していなかったが、1つの名前空間に統合すると
 * 衝突する。
 *
 * 元コードが capacityClass に対して既に使っている INV / VINV / SV の接頭辞を
 * IDにも適用して解決する（新しい規則を発明しない）。
 * model（実際の型式名）は一切変更しない。
 */
export function generatedId(rawId, capacityClass) {
  const prefix = String(capacityClass || '').split('-')[0];
  if (!prefix) throw new Error(`capacityClass から接頭辞を導出できません: ${rawId}`);
  return `${prefix}_${rawId}`;
}

/** evidence の状態を導出する元になるキー（specs へは移さない） */
export const EVIDENCE_SOURCE_KEYS = [
  'unverified', 'dimVerified', 'specVerified', 'rangeVerified', 'verified', 'anchor',
];

/**
 * 意図的に破棄するキーと、その理由。
 * verify-data.mjs は「移行元の全キーが TOP_LEVEL / SPEC_MAP / THERMAL_RANGE /
 * EVIDENCE_SOURCE_KEYS / DROPPED のいずれかに属すること」を検査する。
 * 未知のキーが1つでもあれば失敗する（将来データが増えた際の取りこぼし検出）。
 */
export const DROPPED = {
  anchor: 'シリーズ単位の継承バッジ。レコード単位の evidence に置換するため破棄',
  ratedLabel: 'ratedW から導出可能な表示用文字列',
  discRef: '参照専用行を示すフラグ。参照データを別ファイルに分離したため不要',
};

/** evidence の状態は3値。キー欠落時は unverified（安全側）とみなす。 */
export const EVIDENCE_STATES = ['verified', 'estimated', 'unverified'];
export const EVIDENCE_ASPECTS = ['model', 'dims', 'specs'];

/**
 * evidence 状態の導出規則。上から順に最初に一致したものを採用する。
 * extract.mjs / verify-data.mjs はこの規則をそれぞれ実装する。
 *
 *  dims :  dimVerified===true → verified
 *          dimVerified===false → estimated
 *          その他 → unverified
 *  specs:  rangeVerified===false → estimated
 *          specVerified===true → verified
 *          その他 → unverified
 *  model:  常に verified（人手でカタログから起こした実データのため）
 *
 * index_3.html は record 全体の verified しか持たないため、
 * true → 3側面すべて verified / false → 3側面すべて estimated と展開する。
 * fa-compat.html の生成データは3側面すべて unverified。
 */

/** modelStatus の2値 */
export const MODEL_STATUS = { CONFIRMED: 'catalog-confirmed', PROVISIONAL: 'provisional' };

/**
 * modelScope の許可値。
 *
 * `modelScope` はコア側で `=== 'series'` の文字列一致でしか見られておらず
 * （`src/core/compat.mjs` の `isSeriesScope`、`src/core/ui.mjs` のバッジと注意書き、
 * `src/categories/drive.mjs` のサーボの summary と emptyNote）、値を宣言と突き合わせる
 * 経路がどこにも無かった。綴り違いや別の語を入れると、互換判定からの除外・
 * 「シリーズ単位」バッジ・「個別の発注可能型式ではない」警告・0件画面の説明が
 * **同時に、エラーを出さずに**無効化される。`SGDM / SGDH / SGDP` のような
 * ワイルドカード付きマスクが個別型式として候補に並ぶことになるため、
 * `modelStatus` と同じく宣言と照合する。
 *
 * **キーを持たないレコードは対象外**。個別の発注可能型式には付けない。
 */
export const MODEL_SCOPE = { SERIES: 'series' };
export const MODEL_SCOPES = Object.values(MODEL_SCOPE);

/**
 * 移行時点の件数（移行元を node:vm で評価して確定させた実測値）。
 *
 * これは**移行の非破壊性を測る基準線**であって、上限ではない。フェーズ2以降に
 * 出典付きで追加されたレコードは移行元に対応が無いので、この件数には含めず
 * 「追加分」として別に数える（verify-data.mjs 参照）。
 */
export const EXPECTED_COUNTS = {
  contactor: 95, starter: 29, thermal: 48,
  proximity: 123, photo: 118, ultrasonic: 6, special: 12,
  inverter: 0, servo: 27,
  _seed_inverter: 904, _seed_servo: 536,
  reference_makers: 10,
};

/**
 * 安川電機のサーボ生産中止一覧（fa-compat.html の `YASKAWA_DISC` 27行）。
 *
 * 1a ではこれを data/reference/servo-discontinued.json に「参照情報」として置いた。
 * だが参照情報を描画する経路はどこにも無く、配布物に埋め込まれたまま画面には
 * 一度も出ていなかった（サーボが0件表示になっていた原因）。生成物1440件と違って
 * この27行はメーカー公表の実データなので、サーボカテゴリのレコードとして扱う。
 *
 * 1行が `SGDM / SGDH / SGDP` や `CACR-SR□□BB/BC/BD` のようなワイルドカード付きの
 * シリーズ単位マスクである点は変わらないため、`modelScope:"series"` で明示する。
 * 個別の発注可能型式ではないことをUIが表示し、互換判定にも入れない。
 *
 * `catalog-confirmed` にするのは、生成物ではなくメーカー公表値を人手で起こした
 * データだからで、既存431件と同じ扱い（出典URLの付与はフェーズ3の対象）。
 */
export const DISCONTINUED_SERIES = {
  category: 'servo',
  maker: '安川電機',
  modelScope: MODEL_SCOPE.SERIES,

  /** 移行元キー → 移行先トップレベルキー（値は無変換） */
  TOP_LEVEL: { models: 'model', name: 'series' },

  /** 移行元キー → specs.* のキー（値は無変換） */
  SPEC_MAP: { stop: 'discontinuedAt', parts: 'partsOrderUntil', repair: 'repairUntil', alt: 'altSeries' },

  /** 「値が無い」を表す表記。キーごと落とす（0番兵と同じ考え方） */
  ABSENT: ['-', 'なし', ''],

  /** 意図的に破棄するキーと理由 */
  DROPPED: {
    altKey: '代替シリーズの内部キー。指す先のレコードが data/ に存在しないため、表示名(alt)だけを残す',
  },

  /** 3側面の evidence。寸法は移行元に無いので unverified */
  EVIDENCE: { model: 'verified', dims: 'unverified', specs: 'verified' },

  /** 出典の注記（URLはフェーズ3で付与する） */
  SRC_NOTE: '安川電機 サーボ生産中止機種一覧',
};

/**
 * 生産中止シリーズのID。
 *
 * 先頭の型式トークン（`□△` などのワイルドカードと記号を除いた英数字）＋生産中止年。
 * これだけでは `Σシリーズ SGDB-□□AD/VD/DD/AN/AM` と
 * `大容量Σシリーズ(22kW以上) SGDB-□□AD / DD` が同じ 2008 年で衝突するため、
 * 衝突時は入力順に連番を足す。入力は移行元HTMLの配列なので順序は決定的。
 */
export function discontinuedSeriesIds(rows) {
  const taken = new Set();
  return rows.map((row) => {
    const head = String(row.models).split(/[\s/]/)[0];
    const token = head.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    const year = String(row.stop).split('.')[0];
    if (!token || !/^\d{4}$/.test(year)) throw new Error(`IDを導出できません: ${JSON.stringify(row)}`);
    const base = `SVD_${token}_${year}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    return id;
  });
}

/**
 * レコードのトップレベルに置いてよいキー。
 *
 * フェーズ2以降に追加されるレコードの検査に使う。綴り間違い（`sucessorId` など）は
 * 黙って無視されて機能しないだけなので、宣言に無いキーは検証で落とす。
 */
export const RECORD_KEYS = [
  'id', 'category', 'maker', 'model', 'series', 'modelStatus', 'modelScope',
  'compatKey', 'dims', 'holes', 'mounting', 'discontinued', 'makerExited',
  'successorId', 'note', 'replacementNote', 'specs', 'evidence', 'docLinks',
];

/**
 * メーカー公式資料へのリンク（`docLinks`。`docs/design-doc-links.md` の D119）の要素のキー。
 *
 * 必須の5つは、ボタンを押す前に「何の資料の何ページか」が読めるのに要る最小の組。
 * `page` を必須にするのは、iPhone では `#page=` で目的のページに飛ばないことがあり、
 * ボタンの文のページ番号だけが頼りになるため（D119）。
 * 種類（`kind`）の宣言と表示名は画面も使うので `src/core/doclinks.mjs` にある。
 * 種類を足しても（2026-12-16 の仕様資料 `spec`）ここのキーは変えない。仕様資料も「何の資料の何ページか」で
 * 読む資料で、要るものは配線・パラメータと同じ。種類ごとに必須のキーを変えると、
 * 同じボタンの文（資料名・ページ・節）が種類によって欠けることになる。
 */
export const DOC_LINK_REQUIRED_KEYS = ['kind', 'title', 'url', 'page', 'checkedAt'];
export const DOC_LINK_OPTIONAL_KEYS = ['docNo', 'section', 'loginRequired'];

/**
 * リンクしてよいドメイン（メーカー公式だけ。販売店・転載サイトは入れない。D119）。
 *
 * **サブドメインは許す。** ホスト名が一覧のドメインそのものか、`.` を境にその下にあるもの
 * （`www.mitsubishielectric.co.jp` は `mitsubishielectric.co.jp` の下）を通す。
 * ドメインの持ち主はメーカーなので、サブドメインもメーカーの管理下にある。ホスト名の完全一致にすると、
 * 資料を足すたびにサブドメインを一覧に足すことになり、一覧が「確かめた公式のドメイン」ではなく
 * 「使ったホストの記録」になる。富士電機の `felib.fujielectric.co.jp` もこの規則で `fujielectric.co.jp` に
 * 含まれるので一覧に置かない（`tools/verify-data.mjs` の正しい見本の1つがこのホストを通ることを見る）。
 *
 * ホスト名は `new URL()` が解釈したあとの `hostname` で比べる。そのため、
 * - 大文字のホスト（`WWW.MITSUBISHIELECTRIC.CO.JP`）は小文字にされてから比べられ、通る（同じホストなので）。
 * - 末尾に点のあるホスト（`www.mitsubishielectric.co.jp.`）は点が残るので、一覧のどれとも合わず落ちる。
 * - 国際化ドメイン（`mitsubishiеlectric.co.jp` のように見た目の似た別の文字を含む綴り）は punycode
 *   （`xn--` で始まる綴り）に直されてから比べられ、一覧のどれとも合わず落ちる。
 * - `.` を境に見るので、`evilmitsubishielectric.co.jp`（末尾の綴りだけが同じ）や
 *   `mitsubishielectric.co.jp.example.com`（頭に付けた）は落ちる。
 * どれも `tools/verify-data.mjs` の見本で確かめている。
 */
export const DOC_LINK_DOMAINS = [
  'mitsubishielectric.co.jp',
  'fujielectric.co.jp',
  'e-mechatronics.com',
  'yaskawa.co.jp',
];

/** ホスト名が許可ドメインそのものか、`.` を境にその下にあるか */
export function isAllowedDocHost(hostname) {
  const h = String(hostname).toLowerCase();
  return DOC_LINK_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
}

/**
 * docLinks の1レコード分の問題を文で返す（問題が無ければ空配列）。
 *
 * `tools/verify-data.mjs` が実データと仮のレコード（見本）の両方に当て、`tools/test-extensibility.mjs` が
 * 画面の検査に使う仮のデータにも当てる。同じ関数を通すことで、画面の検査が「検査では落ちるデータ」で
 * 通っている、という食い違いを作らない。
 *
 * 書式に当たらない値は読み飛ばさず問題にする（CLAUDE.md「解析できないから一致とみなす経路を作らない」）。
 *
 * @param docLinks レコードの `docLinks` の値
 * @param kinds    種類の id の一覧（`src/core/doclinks.mjs` の `DOC_LINK_KINDS` から渡す）
 */
export function docLinkProblems(docLinks, kinds) {
  const out = [];
  // 空配列は「資料を持たない」と見分けがつかないので落とす。資料が無い型式はキーごと置かない
  // （README「データの約束」の「該当なし」はキーの不在で表す、と同じ扱い。specs.option を空配列で持たない検査も同じ理由）
  if (!Array.isArray(docLinks) || docLinks.length === 0) {
    return ['docLinks は1件以上の配列にする（持たないならキーごと置かない）'];
  }
  const seen = new Set();
  docLinks.forEach((l, i) => {
    const at = `docLinks[${i}]`;
    if (!l || typeof l !== 'object' || Array.isArray(l)) { out.push(`${at}: オブジェクトでない`); return; }
    for (const k of Object.keys(l)) {
      if (!DOC_LINK_REQUIRED_KEYS.includes(k) && !DOC_LINK_OPTIONAL_KEYS.includes(k)) out.push(`${at}: 宣言に無いキー "${k}"`);
    }
    for (const k of DOC_LINK_REQUIRED_KEYS) {
      if (typeof l[k] !== 'string' || !l[k].trim()) out.push(`${at}: ${k} が無い（空でない文字列にする）`);
    }
    for (const k of ['docNo', 'section']) {
      if (k in l && (typeof l[k] !== 'string' || !l[k].trim())) out.push(`${at}: ${k} は空でない文字列にする（無いならキーごと置かない）`);
    }
    // false は「要らない」をキーの不在と二重に表すことになるので、持つなら true だけ
    if ('loginRequired' in l && l.loginRequired !== true) out.push(`${at}: loginRequired は true だけ（要らないならキーごと置かない）`);
    if (typeof l.kind === 'string' && !kinds.includes(l.kind)) out.push(`${at}: kind "${l.kind}" は宣言に無い（${kinds.join('・')}）`);
    if (typeof l.checkedAt === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(l.checkedAt)) {
      out.push(`${at}: checkedAt "${l.checkedAt}" が YYYY-MM-DD でない`);
    }

    // ページ：印刷のページ番号と PDF の通しページの両方（D119）。PDF の通しページを抜いた残りに数字が要る
    let pdfPage = null;
    if (typeof l.page === 'string' && l.page.trim()) {
      const m = /PDF\s*(\d+)/.exec(l.page);
      if (!m) out.push(`${at}: page "${l.page}" に PDF の通しページ（「PDF 27」の形）が無い`);
      else pdfPage = Number(m[1]);
      if (!/\d/.test(l.page.replace(/[（(]?PDF[^）)]*[）)]?/, ''))) out.push(`${at}: page "${l.page}" に印刷のページ番号が無い`);
    }

    if (typeof l.url === 'string' && l.url.trim()) {
      // URL の解析は前後の空白とタブ・改行を黙って取り除き、途中の空白は %20 に直す。検査が解析後の値を見て通しても、
      // 画面の href は data の綴りのままなので、検査したものと開くものが食い違う。解析の前に止める
      if (/[\s\u0000-\u001f\u007f]/.test(l.url)) out.push(`${at}: url に空白・制御文字（タブ・改行など）がある`);
      let u = null;
      try { u = new URL(l.url); } catch { out.push(`${at}: url "${l.url}" が URL として読めない`); }
      if (u) {
        if (u.protocol !== 'https:') out.push(`${at}: url が https でない（${u.protocol}）`);
        // https://公式ドメイン@別ホスト/ の形は、表示の綴りと開く先が違う
        if (u.username || u.password) out.push(`${at}: url にユーザ情報（@ の前）がある`);
        if (u.port) out.push(`${at}: url にポート番号がある`);
        if (!isAllowedDocHost(u.hostname)) out.push(`${at}: url のホスト "${u.hostname}" は許可ドメイン（${DOC_LINK_DOMAINS.join('・')}）の外`);
        // #page=N を付けるなら、ボタンの文の PDF 通しページと同じページを指す
        const hp = /^#page=(\d+)$/.exec(u.hash);
        if (u.hash && !hp) out.push(`${at}: url の # 以降 "${u.hash}" は #page=N の形だけ`);
        if (hp && pdfPage !== null && Number(hp[1]) !== pdfPage) {
          out.push(`${at}: url の #page=${hp[1]} が page の PDF ${pdfPage} と違う`);
        }
      }
    }

    const key = `${l.kind}\t${l.url}\t${l.page}`;
    if (seen.has(key)) out.push(`${at}: 同じ種類・url・page の資料が2度ある`);
    seen.add(key);
  });
  return out;
}

/**
 * replacementNote（後継品への置換えに別途必要な部品）のキー。
 *
 * note とは別枠にする。note には仕様説明・来歴・データ品質の注記が入っており、
 * 「置換えに FR-E8AT03 が必要」という発注に必須の条件が同じ枠に埋もれる。
 * 分けておけば、表示側は条件だけを後継型式の隣に出せる。
 * note と同時に持ってよいが、partModel の形名を note に重ねて書かない（D120 追記15）。
 */
export const REPLACEMENT_NOTE_KEYS = ['partType', 'partModel'];

/**
 * 追加レコード（移行元に対応が無いレコード）の受け入れ条件。
 *
 * 「実在確認が取れた型式だけを候補に出す」がこのリポジトリの一番の約束なので、
 * 出典の無いレコードは機械的に弾く。人手のレビューだけに頼らない。
 */
export const ADDED_RECORD_RULES = {
  modelStatus: MODEL_STATUS.CONFIRMED,
  /** evidence.model.state はこれであること（実在確認が取れている、の意味） */
  modelEvidenceState: 'verified',
  /** evidence.model にこのいずれかが必要（出典URL または カタログ番号などの注記） */
  sourceKeys: ['srcUrl', 'srcNote'],
};

/**
 * 三菱電機 MS-K・MS-N の旧形として足した追加レコード（`docs/design-mitsubishi-legacy-magnets.md` 3章）。
 *
 * 「旧形の追加レコード」を一覧で持つのは、`verify-data.mjs` の後継の宣言・断定語の検査と、
 * `smoke.mjs` の外形図の検査が見る範囲をここで閉じるため。「三菱電機の追加レコード」のような
 * 条件で拾うと、将来出典つきで足す現行品（寸法も定格も持つ）まで旧形の規則で縛ることになる。
 * 一覧の型式が data に無ければ検査が落ちる（一覧が古いまま残らないように）。
 */
export const MITSUBISHI_LEGACY_MODELS = [
  'S-K65', 'S-N11', 'TH-K60', 'TH-K60KP', 'TH-N60KP', 'TH-N20KP', 'TH-N20TAKP', 'TH-N20TA', 'TH-N60TA',
];

/**
 * 三菱の旧形の後継（`successorId`）の出典の宣言（設計 6章・10章の検査1）。
 *
 * 出典は一次資料メモ `docs/mitsubishi-msn-msk-successors-verified.md` 0章の番号で、
 * メーカーの生産中止のお知らせの代替表（S3・S4・S5。メモ 3-1・3-2）と、
 * メーカーの生産終了品（代替機種）の表（S11。KP の3本。設計 18章・D121）・旧機種情報の表（S12。S-K65。D120 追記3）。
 * 新しく足した5本に加えて、**メモで出典を確かめられた既存の6本**もここに載せる。
 * 既存のレコードの `evidence.model.srcNote` に書くと、②の「型式 確認済」の出典として表示され、
 * 型式の実在の出典と後継の出典が混ざる（設計 6章）。コード側に置けば表示を変えずに出典が残り、
 * data の `successorId` を書き換えたら検査が落ちる。
 *
 * メモで出典を確かめられない既存の後継（TH-N12 → TH-T18 など15本。設計 6章）は載せない。
 * 載せると、出典の無い対応に出典があるように見える。
 * KP どうしの後継（TH-N20KP → TH-T25KP など）は、生産中止のお知らせ（S4・S5）には無く、
 * 以前は載せなかった（設計 3-1・D75）。三菱電機の生産終了品（代替機種）の表（S11）に1行ずつ
 * 載っていたので、依頼者の決定（2026-12-17）で S11 を出典に載せた（設計 18章・D121）。
 * 宣言に無い後継を旧形の追加レコードに足すと、検査1が落ちる（資料で確かめた対応だけが後継になる）。
 */
export const MITSUBISHI_LEGACY_SOURCES = {
  S3: 'セールスとサービス 009「電磁開閉器・電磁接触器 他 生産中止のお知らせ」（2001年2月）',
  S4: 'セールスとサービス 076「MS-N シリーズ(28AF 以下)生産中止に関するお知らせ」（2014年10月）',
  S5: 'セールスとサービス 109「MS-N シリーズ(中容量機種)生産終了に関するお知らせ」（2016年2月）',
  S11: '三菱電機 FA「低圧開閉器 生産終了品（代替機種）」の分類「サーマルリレー」の表（2026-12-17 に確認）',
  S12: '三菱電機 FA「旧機種情報 | 生産終了品 | 低圧開閉器」の「電磁接触器」の表（2026-12-18 に確認）',
};
export const MITSUBISHI_LEGACY_SUCCESSORS = [
  // 今回足した旧形の5本
  // 以前は S3 の「原則として、形名の『K』を『N』に置き換えたものが代替機種」で S-N65 としていた。S-N65 も生産終了で、
  // 旧機種情報の表は S-T65 を1件で示すので、依頼者の決定（D120 追記3。2026-12-17）で S-T65 に変えた
  { from: 'S-K65', to: 'S-T65', src: 'S12' }, // 行「S-A65｜S-K65｜S-T65」
  { from: 'S-N11', to: 'S-T12', src: 'S4' }, // 表「S-N11, S-N12 → S-T12」
  { from: 'TH-K60', to: 'TH-N60', src: 'S3' },
  { from: 'TH-K60KP', to: 'TH-N60KP', src: 'S3' }, // 原文「TH-K60KP → TH-N60KP」
  { from: 'TH-N20TA', to: 'TH-T50', src: 'S5' }, // 抽出テキストで「TH-N20TA TH-T50」が同じ行
  // KP の3本（D121。2026-12-17）。行は「形名｜受注終了日｜生産終了日｜代替品」
  { from: 'TH-N20KP', to: 'TH-T25KP', src: 'S11' }, // 「TH-N20KP｜2017/01/31｜2017/02/28｜TH-T25KP」
  { from: 'TH-N20TAKP', to: 'TH-T50KP', src: 'S11' }, // 「TH-N20TAKP｜2017/01/31｜2017/02/28｜TH-T50KP」
  { from: 'TH-N60TA', to: 'TH-T100', src: 'S11' }, // 「TH-N60TA｜2017/01/31｜2017/02/28｜TH-T100」（D120 追記9）
  { from: 'TH-N60KP', to: 'TH-T65KP', src: 'S11' }, // 「TH-N60KP｜2017/01/31｜2017/02/28｜TH-T65KP」
  // 既存の6本（data は変えない。出典だけをここに残す）
  { from: 'S-N21', to: 'S-T21', src: 'S4' },
  { from: 'S-N25', to: 'S-T25', src: 'S4' },
  { from: 'S-N65', to: 'S-T65', src: 'S5' }, // 原文「S(D)-(2X)N65 → S(D)-(2X)T65」
  { from: 'TH-N18', to: 'TH-T18', src: 'S4' },
  { from: 'TH-N20', to: 'TH-T25', src: 'S5' },
  { from: 'TH-N60', to: 'TH-T65', src: 'S5' },
];

/**
 * 移行元から直した値の宣言（D104。`docs/design-mitsubishi-legacy-magnets.md` 17章。引き継ぎ資料の高-7）。
 *
 * 移行由来のレコードの値は、`verify-data.mjs` の検査4「全レコード×全キーの値が一致」で
 * 移行元HTMLの値に固定されている。移行が非破壊であることを守るための固定で、
 * 移行元に誤りがあると直す道が無かった（直すと検査4が落ちる）。
 *
 * ここに「どのレコードのどのキーを、移行元の値（from）からどの値（to）へ、どの出典で直したか」を
 * **移行元のキーの単位で**宣言したものだけ、検査4は `to` を正として突き合わせる。
 * 移行元のキーの単位にするのは、検査4が移行元のキーを1つずつ回す作りだからで、
 * 宣言と検査の単位がずれると、片側（例: rangeMin だけ）を直して片側を忘れても通ってしまう。
 *
 * 守っていること（`verify-data.mjs` の「移行元から直した値の宣言 …」の検査）：
 * - `from` が今の移行元の値と一致する。移行元が変わったら宣言が古いと分かるようにするため
 *   （宣言だけが残って、知らないうちに別の値を上書きしない）。
 * - `to` が `from` と違う（意味の無い宣言を残さない）。
 * - `srcUrl` が https の一次資料で、レコードの `evidence.specs.srcUrl` と同じ。
 *   data を開いた人が出典をたどれるように、宣言とレコードの両方に置き、食い違いを検査で落とす。
 * - 宣言が1件も無いと落ちる（対象0件で PASS する検査を作らない。CLAUDE.md）。
 *
 * `evidence.specs.state` は変えない。検査9 が移行元のフラグ（specVerified）に固定しているうえ、
 * このレコードの specs には出典を確かめていない値（取付先・単体取付ユニット・補助接点）も残っていて、
 * 側面全体を verified にすると確かめていない値まで確かめたように見えるため。
 * 確かめた範囲は `evidence.specs.srcNote` の文で書く。
 *
 * パナソニックの GX-8M・EQ-502（D120 追記26）は `note` も宣言する。移行元の文が直す前の値
 * （「検出距離は要確認」「最大2.5m」）を書いていて、残すとカードの中で値と注意が食い違うため。
 *
 * 移行元にあるキーが、公式ではその型式に無いものだと分かったときは、`to` の代わりに `remove: true` を書く
 * （EQ-502 の電線の被覆色。端子台接続でリード線が無い）。「該当なし」はキーの不在で表す（README「データの約束」）ので、
 * 直した先が「キーが無い」になる。`to: null` や `to` の書き忘れを「消す」と読まないよう、別の印にする。
 *
 * `regress.mjs` はこの宣言を戻した状態でも候補を取り、宣言で生じた差分を分類 D として数える。
 * `extract.mjs` も移行元を読むときにこの宣言を当てる（作り直しで黙って元の値に戻らないように）。
 */
export const MIGRATED_VALUE_FIXES = (() => {
  const REMOVE = Symbol('remove');
  // 三菱電機 FA「低圧開閉器 仕様から探す」の各形名の仕様ページ（2026-12-12 取得）の「整定電流調整範囲 [A]」。
  // 移行元の 0.12〜15・0.24〜22 は同じページの「ヒータ呼び [A]」の範囲（D104）。
  const faspec = (formNm) =>
    `https://www.mitsubishielectric.co.jp/fa/products/faspec/detail.page?kisyu=/lvsw&formNm=${formNm}&category=ex&id=spec`;
  const range = (id, formNm, [fromMin, fromMax], [toMin, toMax]) => [
    { id, key: 'rangeMin', from: fromMin, to: toMin, srcUrl: faspec(formNm), decision: 'D104' },
    { id, key: 'rangeMax', from: fromMax, to: toMax, srcUrl: faspec(formNm), decision: 'D104' },
  ];
  // パナソニックの公式の製品ページの「仕様」の表（2026-12-19 に読んだ）。EQ-502 の移行元の 2500mm は、
  // 同じ表の隣の形 EQ-501 の値。出力は EQ-50□ がリレー接点1a で、トランジスタ出力は EQ-51□ だけ。
  const panasonic = (id, page, fixes) => fixes.map(([key, from, to]) => ({
    id, key, from, ...(to === REMOVE ? { remove: true } : { to }), srcUrl: `https://industry.panasonic.com/jp/ja/products/fasys/sensor/${page}`, decision: 'D120 追記26',
  }));
  return [
    ...range('MIT-THT18', 'THERMAL_TH-T18_1', [0.12, 15], [0.1, 18]),
    ...range('MIT-THT18KP', 'THERMAL_TH-T18KP_4158', [0.12, 15], [0.1, 18]),
    ...range('MIT-THT25', 'THERMAL_TH-T25_4160', [0.24, 22], [0.2, 26]),
    ...range('MIT-THT25KP', 'THERMAL_TH-T25KP_4162', [0.24, 22], [0.2, 26]),
    // 富士電機 TR-N2。生産終了のお知らせ（Rep No.C25030a）の添付資料4（PDF p.10）のヒートエレメント定格は 4-6〜32-42A。
    // 移行元の 54A は表に無い値で、範囲の重なりが広く出て、TH-N120（34〜100A）などの候補に並んでいた。下限の 4 は表と同じなので宣言しない
    { id: 'FUJI-TRN2', key: 'rangeMax', from: 54, to: 42, srcUrl: 'https://www.fujielectric.co.jp/fcs/pdf/discontinue/2026_APR_C25030a.pdf', decision: 'D120 追記37' },
    ...panasonic('PANA-GX8M', 'proximity/gx', [
      ['ratedA', 1.5, 1],
      ['voltage', 'DC12-24V', 'DC10-30V'],
      ['note', '【訂正】GX-8M=M8サイズ(旧登録M18/8mmは誤り。命名はGX-12M=M12/GX-18M=M18/GX-30M=M30)。生産終了・⚠検出距離は要確認',
        '受注終了品（受注終了時期 2022年9月末日）。パナソニックの「2022年受注終了品」の表の代替型式名は GX-308M-A-N。表の下の注：検出距離などの詳しい仕様は商品仕様書をご確認ください。シールドタイプ。検出距離は最大検出距離（安定検出範囲 0〜0.8mm）。出力動作は接近時ON（NO）。【訂正】以前の登録の検出距離 1.5mm・電源 DC12-24V は誤り。'],
    ]),
    // GX-F8B・GX-F12B（依頼者の 2026-12-31 の回答「メーカー公式の資料が確認できたら、その資料を正規として直してください」）。
    // 公式の「角型近接センサ[アンプ内蔵] GX-F/H」のページ（2026-12-31 に読んだ）の仕様の表は GX-8タイプ 2.5mm・GX-12タイプ 4.0mm で、
    // 型式名の B は「離れてON」。移行元の 1.6mm・2.5mm は1つ小さいタイプ（GX-6・GX-8）の値で、出力も NO になっていた。
    // 受注終了品の検索で GXL-8FB・GL-8FBx10 などの推奨代替品になっていて、直さないと誤った値の型式を後継として案内するため。
    // 互換系列（compatKey・compatGroup・threadSize）は直さない。IM5132 の0件画面で出力極性が効く組（smoke の A）を残すためで、
    // 直した後も2件とも NPN なので、その組の成り立ちは変わらない
    ...panasonic('PANA-GXF8B', 'proximity/gx-8', [
      ['ratedA', 1.6, 2.5],
      ['outputSpec', 'NPN NO(3線式)', 'NPN NC(3線式)'],
      ['note', '角型・薄型',
        '角型近接センサ[アンプ内蔵] GX-F/H の GX-8タイプ、フラットON。受注終了品の検索で GXL-8FB・GL-8FBx10 の推奨代替品になっている形。検出距離は最大動作距離（安定検出範囲 0〜2.1mm）。出力動作は離れてON（NC）。ケーブル長 1m。【訂正】以前の登録の検出距離 1.6mm（GX-6タイプの値）・出力 接近時ON（NO）は誤り。寸法は以前の登録のまま（公式の寸法図と突き合わせていない）。'],
    ]).map((f) => ({ ...f, decision: 'D120 追記52（2026-12-31 の回答、順番表57）' })),
    ...panasonic('PANA-GXF12B', 'proximity/gx-8', [
      ['ratedA', 2.5, 4],
      ['outputSpec', 'NPN NO(3線式)', 'NPN NC(3線式)'],
    ]).map((f) => ({ ...f, decision: 'D120 追記52（2026-12-31 の回答、順番表57）' })),
    ...panasonic('PANA-EQ502', 'photoelectric/eq-500', [
      ['ratedA', 2500, 1000],
      ['voltage', 'AC/DC24-240V', 'AC24-240V/DC12-240V'],
      ['outputSpec', 'NPN NO(3線式)', 'リレー接点1a NO/NC(端子台)'],
      ['dims', { w: 20, h: 44, d: 25 }, { w: 26, h: 68, d: 68 }], // 同じページの寸法図
      ['cableColors', { plus: '茶', minus: '青', out: '黒' }, REMOVE], // 端子台接続式でリード線が無い
      ['note', '距離設定・最大2.5m・フリー電源',
        '距離設定反射型・フリー電源。検出距離は 0.1〜1.0m（距離設定範囲 0.2〜1.0m）。200×200mm 白色無光沢紙での値。出力はリレー接点1a（開閉容量は抵抗負荷で 250V AC 3A・30V DC 3A）。接続は端子台（φ9〜φ11mm の丸型ケーブル）。出力動作は検出時ON／非検出時ON を切換スイッチで選ぶ。【訂正】以前の登録の検出距離 2.5m（EQ-501 の値）・NPN トランジスタ出力・外形 20×44×25mm・電線の被覆色は誤り（端子台接続で、リード線は付いていない）。'],
    ]),
  ];
})();

/**
 * 移行元のレコードに `MIGRATED_VALUE_FIXES` を当てた写しを返す（元のオブジェクトは変えない）。
 * `extract.mjs` と `regress.mjs` が使う。宣言の `from` が移行元と食い違うときは当てずに投げる
 * （古い宣言で黙って別の値を上書きしないため。検査では `verify-data.mjs` が同じ食い違いを落とす）。
 */
export function withMigratedFixes(src) {
  const fixes = MIGRATED_VALUE_FIXES.filter((f) => f.id === src.id);
  if (!fixes.length) return src;
  const out = { ...src };
  for (const f of fixes) {
    // 外形・被覆色はオブジェクトなので、中身で比べる
    if (JSON.stringify(out[f.key]) !== JSON.stringify(f.from)) {
      throw new Error(`MIGRATED_VALUE_FIXES: ${f.id}.${f.key} の from=${JSON.stringify(f.from)} が移行元の値 ${JSON.stringify(out[f.key])} と違う`);
    }
    if (f.remove) delete out[f.key];
    else out[f.key] = f.to;
  }
  return out;
}
