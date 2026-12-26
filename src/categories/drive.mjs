/**
 * インバータ / サーボユニット。
 *
 * 移行元の1467件のうち1440件は buildInv/buildServo による組み合わせ生成物で
 * 実在確認が取れていない。data/_seed/ に provisional として凍結してあり、
 * 誤発注防止のため配布物にも入れない。インバータの実データはこの結果0件から
 * 始まり、出典URL付きで昇格したものから順に表示される（三菱 FREQROL の現行品 FR-E800 と
 * 生産終了品 FR-E700 に、2026-12-13 の写真の4件〔富士 FRENIC-MEGA G2 の2件・安川 Varispeed G7・
 * 三菱 FR-A044〕と、2026-12-14 の写真の4件〔安川 CIMR-G5A4015・CIMR-G7A4015・東洋電機製造 VF5140H-7.5／-7.5A。D114〕を
 * 足した。件数は tools/smoke.mjs と tools/test-compat.mjs が持つ。
 * docs/mitsubishi-fr-e800-verified.md・docs/fr-e700-to-e800-replacement.md・
 * docs/design-photo-batch-2026-12-13.md 参照）。
 *
 * 昇格したレコードは公式で確認できた項目しか持たない。FR-E800 の40機種は
 * 専用カタログ L(名)06130-J p.81-83 から定格出力電流と定格容量(kVA)を取得済みで、
 * gate が引く主スペック specs.ratedCurrentA が揃ったため互換候補が算出できる。
 * 外形寸法は未取得なので dims 由来のバッジは「要検証」のまま出る。
 *
 * 三菱の定格は **ND定格**（Pr.570 多重定格選択の初期設定）で統一する（富士は HHD 定格を同じ扱いにする。D108）。形名の容量表記と
 * 4桁電流コード（FR-E820-3.7K-1 ≡ FR-E820-0175 ＝ 17.5A）がND基準なので、
 * 形名から引ける値と specs が一致する。LD定格は登録しない。ratedCurrentA という
 * 名前はどちらの定格かを語らず、多重定格を持たない接触器カテゴリとも共有している
 * ため、同じキー空間にLD値を並べると取り違えの入口になる。
 *
 * 例外は三菱 FR-F800（FR-F700・F700P の後継）で、カタログに ND 定格が無い（SLD・LD だけ）。
 * 定格出力電流・定格容量は持たせず、適用モータ容量と、その値が軽負荷の定格であること（`specs.loadClass`）だけを
 * 持つ（D120 追記12）。
 *
 * 残る27件は安川サーボの生産中止一覧（メーカー公表の実データ）で、
 * data/servo.json に入っている。1行が `SGDM / SGDH / SGDP` や
 * `CACR-SR□□BB/BC` というワイルドカード付きのシリーズ単位マスクなので
 * `modelScope:"series"` が付いており、コアが互換判定から除外する。
 * 「その型式がいつ生産中止になり、いつまで修理できるか」を引くための行。
 *
 * このほかに、銘板の値だけで登録した型式ごとのレコードが2件ある（SGDB-10ADG・
 * CACR-HR20BB。D117）。こちらは `modelScope` を持たないので gate を通る。
 * 三菱電機の生産終了品（代替機種）の表による MR-J3-□A・□A4・-LR と、その代替の MR-J4-□A・□A4 も
 * 型式ごとのレコードとして持つ（D120 順番表4）。こちらは仕様ページの容量 [kW] を定格出力
 * （ratedPowerW）として持ち、電圧クラスと定格出力の窓で、別容量・別メーカーの型式も候補に出す
 * （依頼者の決定。D120 追記7）。窓で出た候補はメーカー指定の代替ではないので、後継以外の
 * 全カードに注意書きを付ける（detailPanels。tools/test-compat.mjs の 11〜13）。
 * 置換え資料の表による MR-J2S-□A・□A4 も同じ扱い。MR-J2-□A は、置換え資料の「同一容量での比較」の表から
 * 代替の MR-J4 と同じ容量とした（D120 追記22）。電源電圧は型式ごとの値が載った資料が無いので持たない。
 * 件数は tools/verify-data.mjs・tools/test-compat.mjs・tools/smoke.mjs が持つ。
 */
import { registerCategory, numericStanding } from '../core/registry.mjs';
import { withinWindow, preferTrue, ascending, logRatio } from '../core/compat.mjs';
import { evidenceRank } from '../core/evidence.mjs';
import { num, esc } from '../core/util.mjs';

/**
 * 比べる量を決める（D106）。定格出力電流が両方にあれば電流で、どちらかに無ければ
 * 適用モータ容量が両方にあるときだけ容量で比べる。
 *
 * 容量で比べるのは、**どちらにも後継の指定（`successorId`）が無い組だけ**。
 * 旧機種（FR-E700 など）は置換え資料の後継だけを出すと決めている（`tools/test-compat.mjs`
 * 「旧機種の候補は登録した後継品ちょうど1件」）。旧機種も定格出力電流を持たず容量だけを持つので、
 * この条件が無いと容量の近い現行品が旧機種の候補に混ざる。条件は両側に同じく掛けるので、
 * A→B と B→A は同じ結果になる（対称）。
 * 銘板だけで登録した安川 CIMR-G7A45P5（D105）は銘板に定格出力電流が無く、後継の指定も無い。
 *
 * 負荷区分（`loadClass`）が違う組は比べない（D120 追記12）。FR-F800 の適用モータ容量は軽負荷（LD）定格の値で、
 * 同じ 15kW でも重負荷側（ND・HHD）の機種より過負荷に弱い。容量だけで比べると、互いの候補に混ざる。
 * 区分の無い型式どうしは今までどおり比べる。後継は区分に関わらず出す（gate の後継バイパスが先に通す）。
 */
function invComparedQuantity(a, m) {
  if ((a.specs?.loadClass ?? null) !== (m.specs?.loadClass ?? null)) return null;
  const has = (d, k) => typeof d.specs?.[k] === 'number';
  if (has(a, 'ratedCurrentA') && has(m, 'ratedCurrentA')) return 'ratedCurrentA';
  if (a.successorId || m.successorId) return null;
  if (has(a, 'ratedPowerKW') && has(m, 'ratedPowerKW')) return 'ratedPowerKW';
  return null;
}

/** 登録している値の定格の名前。負荷区分の無い型式は重負荷側、`loadClass` を持つ型式は軽負荷の定格の値 */
const HEAVY_RATING = { 三菱電機: 'ND', 富士電機: 'HHD' };
const LIGHT_RATING = { 三菱電機: 'LD', 富士電機: 'HND' };
/** 定格が1種類しかなく、HHD などの名前が付いていない機種。富士電機だからと HHD と書くと、資料に無い区分を言うことになる */
const SINGLE_RATING = { 'FRENIC-Mini C2': '過負荷 150% 1分' };

/**
 * 別メーカーの候補で、どの定格の何を比べたかを言う文（D108・D120 追記37）。
 *
 * 実際に比べた量（`invComparedQuantity`）と、両方の型式の定格から文を作る。前はどの組でも「定格出力電流は各社の
 * 重負荷側の定格（三菱電機は ND、富士電機は HHD）で比べています」と言っていた。軽負荷の定格の適用モータ容量
 * だけで比べた FR-F800 と FRENIC-MEGA G2P のカードでは、比べていない電流を、それも重負荷側で比べたと読めた。
 *
 * 銘板だけで登録した安川電機・東洋電機製造の値は、どの負荷の定格かが銘板から分からない（D105・D114）ので、
 * 定格の名前を言わず、確かめていないと書く。上の表に無いメーカーを足したときも、黙ってこちらの文になる。
 */
function ratingNote(m, c) {
  const key = invComparedQuantity(c, m);
  if (!key) return '';
  const what = key === 'ratedCurrentA' ? '定格出力電流' : '適用モータ容量';
  const light = m.specs?.loadClass;
  const names = light ? LIGHT_RATING : HEAVY_RATING;
  const side = light ? `${esc(light)}の定格` : '重負荷側の定格';
  const both = [m, c];
  if (both.every((d) => names[d.maker] && !SINGLE_RATING[d.series])) {
    // 並びは表の順に固定する。基準機の順にすると、同じ組なのにどちらから引いたかで文が変わる
    const makers = Object.keys(names).filter((k) => both.some((d) => d.maker === k));
    return `${what}は各社の${side}（${makers.map((k) => `${k}は ${names[k]}`).join('、')}）で比べています。`;
  }
  return `比べているのは${what}です。${both.map((d) => {
    if (SINGLE_RATING[d.series]) return `${esc(d.maker)} ${esc(d.series)} は定格が1種類だけ（${SINGLE_RATING[d.series]}）で、その値です。`;
    if (names[d.maker]) return `${esc(d.maker)}の値は${side}（${names[d.maker]}）です。`;
    return `${esc(d.maker)}の値は、どの負荷の定格かを確かめていません。`;
  }).join('')}`;
}

/** 電源相数。単相入力機と3相入力機は電圧クラスが同じでも置換できない。 */
function supplyPhase(d) {
  return /単相/.test(d.specs?.voltage || '') ? 1 : 3;
}

/**
 * 今の機種と一致する項目の数（0〜3。D120 追記36）。候補の並びだけに使い、候補に出すかどうかには使わない。
 *   1. 適用モータ容量が同じ
 *   2. 定格出力電流が今の機種より小さくない
 *   3. 同じメーカー（定格の決め方・制御端子・パラメータの番号が共通で、「別メーカーのインバータ」の注意が要らない）
 *
 * どちらかに値の無い項目は数えない。無いことを「一致」とみなすと、確かめていない型式ほど前に出る。
 * 電流を「同じ」でなく「小さくない」で見るのは、同じ容量でも機種ごとに電流が少しずつ違い（200V 級 5.5kW で
 * FR-E800 24A・FRENIC-Ace E3 25A など）、足りるかどうかは小さい側だけが問題になるため。
 *
 * メーカーだけを先に見ないのは、容量の足りない同じメーカーの品が、容量も電流も足りる他社の品より前に出るため
 * （FR-D840-2.2K-050 なら、1.5kW・4A の三菱の品が 2.2kW・6A の富士の品より前に来る）。
 */
export function inverterMatchCount(a, m) {
  const has = (k) => typeof a.specs?.[k] === 'number' && typeof m.specs?.[k] === 'number';
  return [
    has('ratedPowerKW') && a.specs.ratedPowerKW === m.specs.ratedPowerKW,
    has('ratedCurrentA') && a.specs.ratedCurrentA >= m.specs.ratedCurrentA,
    !!a.maker && a.maker === m.maker,
  ].filter(Boolean).length;
}

registerCategory({
  id: 'inverter',
  label: 'インバータ',
  group: 'drive',
  /**
   * 宣言順は「見分けやすさ」の順。主スペック（判定に使う値）とは別で、
   * `primary` フラグのほうが主スペックを決める。
   *
   * 適用モータ容量を先頭に置くのは、曖昧一致リストの識別材料が
   * `distinguishingSpec` によって宣言順の先頭から選ばれるため。現場の保全員は
   * 設備の銘板やモータ側から型式に入ることが多く、`FR-E820-1.5K-1` と
   * `FR-E820-15K-1` の取り違えは「1.5kW / 15kW」なら即断できるが、
   * 「8A / 60A」だとモータ容量からの変換が一段挟まる。判定は定格出力電流で
   * 行いつつ、人が見分ける材料は容量を出す。並べ替えないこと。
   */
  specDefs: [
    { key: 'ratedPowerKW', label: '適用モータ容量', unit: 'kW', format: (v) => `${num(v)}kW` },
    { key: 'ratedCurrentA', label: '定格出力電流', unit: 'A', primary: true, format: (v) => `${num(v)}A`, distance: (a, b) => Math.abs(a - b) },
    { key: 'ratedCapacityKVA', label: '定格容量', unit: 'kVA', format: (v) => `${num(v)}kVA` },
  ],
  gate(a, m) {
    if (a.id === m.successorId) return true;
    if (a.specs?.voltClass !== m.specs?.voltClass) return false;
    // 電圧クラスだけでは電源相数が区別できない。FR-E820S(単相200V入力) は
    // モータへの出力が3相200Vなので FR-E820(3相200V入力) と同じ 200 クラスだが、
    // 電源が違うので置換できない。voltClass の数値比較に任せると通ってしまう。
    if (supplyPhase(a) !== supplyPhase(m)) return false;
    const key = invComparedQuantity(a, m);
    if (!key) return false;
    return withinWindow(a.specs[key], m.specs[key], 0.3);
  },
  enrich(a, m) {
    // 差は、比べた量が両方にあるときだけ持つ（D106）。無い側を 0 で補うと、容量で比べた組の
    // 並びが「候補の電流が小さい順」になり、カードが言う「適用モータ容量で比べた」と食い違う。
    const diff = (k) => (typeof a.specs?.[k] === 'number' && typeof m.specs?.[k] === 'number'
      ? Math.abs(a.specs[k] - m.specs[k]) : null);
    return {
      matchCount: inverterMatchCount(a, m),
      currentDiff: diff('ratedCurrentA'),
      powerDiff: invComparedQuantity(a, m) === 'ratedPowerKW' ? diff('ratedPowerKW') : null,
    };
  },
  /**
   * カードの中の注意（D106・D108）。
   * - 適用モータ容量で比べた候補 … 定格出力電流で比べた候補と同じ顔で並ばないように、比べた量を言う。
   * - 別メーカー … 富士電機の HHD 定格（過負荷 150% 1分）を三菱電機の ND 定格（150% 60s）と同じ扱いで
   *   比べている（D108）。軽負荷の定格どうし・銘板だけの型式との組は、比べた量や定格が違うので文を変える
   *   （`ratingNote`。D120 追記37）。定格の名前・過負荷耐量・制御端子・パラメータはメーカーごとに違うので、
   *   定格出力電流や容量が近いことだけで置き換えられるとは言わない。
   */
  detailPanels(m, c) {
    if (c.isSuccessor) return [];
    const out = [];
    if (invComparedQuantity(c, m) === 'ratedPowerKW') {
      out.push({
        tone: 'warn',
        title: '適用モータ容量で比べた候補',
        body: '定格出力電流がどちらかに登録されていないので、適用モータ容量（kW）で比べています。'
          + '交換する前に、候補の定格出力電流がモータの定格電流に足りるか、電源の相数が同じかを、カタログ・銘板で確認してください。',
      });
    }
    if (c.maker && m.maker && c.maker !== m.maker) {
      out.push({
        tone: 'warn',
        title: '別メーカーのインバータ',
        body: `${esc(m.maker)} と ${esc(c.maker)} では、定格の決め方（重負荷・通常負荷など）・過負荷耐量・制御端子の並び・パラメータの番号が違います。`
          + ratingNote(m, c)
          + '交換する前に、主回路と制御回路の配線、パラメータの設定し直し、取付寸法をメーカーの資料で確認してください。',
      });
    }
    return out;
  },
  /**
   * 定格出力電流は接触器と同じく「小さい＝要注意」の一方向なので判定する。
   *
   * ただし旧機種30件（FR-E700）は置換え資料にしか載っておらず定格出力電流を
   * キーごと持たないため、旧機種を基準にした組は全件 'unknown' になる。
   * ここで 0 を補うと「0A は基準より小さくない」と読める判定が静かに混ざるので、
   * numericStanding が値の不在を 'unknown' として返すことに任せる。
   */
  primaryStanding: (a, m) => numericStanding(a, m, 'ratedCurrentA'),
  /**
   * 添える1文。接触器と同じ量・同じ要点なので文面も同じだが、カテゴリどうしは
   * 互いに import しないので、文はここに持つ（インバータが接触器の文言に
   * 追随する関係ではない。多重定格の話を足すなら、直すのはこの1行）。
   */
  standingNote: '実際の負荷電流は定格とはかぎらないので、現場で確認してください。',
  rank(a, b) {
    return (
      preferTrue(a.isSuccessor, b.isSuccessor) ||
      // 一致する項目の多い順（D120 追記36）。電流の差を先に見ると、電流が近いだけの他社品が先頭に来る
      // （FR-D840-2.2K-050 の先頭が、1つ小さい 1.5kW の富士の品だった）。数が同じなら今までどおり電流の差から見る
      b.matchCount - a.matchCount ||
      ascending(a.currentDiff, b.currentDiff) ||
      ascending(a.powerDiff, b.powerDiff) ||
      preferTrue(a.sameMaker, b.sameMaker) ||
      evidenceRank(a) - evidenceRank(b) ||
      ascending(a.diff, b.diff)
    );
  },
  /**
   * 候補0件のときの説明。
   *
   * インバータの0件20件（FR-E800 の最小容量帯）は、同じ電圧クラス・同じ電源相数の
   * 型式が**登録済み**で、定格出力電流が窓に入らないだけ。コアの既定文が言っていた
   * 「互換候補が登録されていません」も「出力極性・配線本数の相違で除外」も、
   * ここでは事実と違う（後者はそもそも `sensorGate` にしかない条件）。
   *
   * 書くのは gate が実際に見ている3つ（電圧クラス・電源相数・定格出力電流）まで。
   * **窓幅（±ratio）は画面に出さない。** `withinWindow` は大きい方を基準に取るので
   * （`src/core/compat.mjs:13-16`）、基準値から見た許容幅は下側 -30%・上側 +42.9% と
   * 非対称になる。「±30%」と書くと、実装がしていない判定を画面が説明することになる。
   * 数値を出すなら窓幅を drive.mjs から受け渡す必要もあり、二重管理の入口にもなる。
   *
   * 可否は断定しない。アプリが知っているのは登録された定格だけで、現場の実負荷は
   * 知らない（段4で「容量不足」と書かないと決めたのと同じ原則。
   * `docs/design-c-legacy-inverters.md` 6-10 節・`src/core/ui.mjs` の
   * `loadCheckNote` の JSDoc）。範囲外であることは使えないことを意味しない、と明示する。
   */
  emptyNote(m) {
    // 軽負荷の定格の機種（FR-F800）は定格出力電流を持たず、別の条件で絞っている。下の文のままだと、
    // 比べていない定格出力電流が合わなかったと読める
    if (m.specs?.loadClass) {
      return `<b class="amber">電圧クラス・電源相数・負荷区分・適用モータ容量の4条件を満たす型式が、登録データの中に見つかりませんでした。</b>
      <div>この型式の適用モータ容量は${esc(m.specs.loadClass)}の定格の値なので、候補は同じ負荷区分で、電圧クラスと電源相数が一致し、
      適用モータ容量が近い型式に絞っています。負荷区分の違う機種は過負荷の耐量が違うため、容量が同じでも出していません。
      容量の近い機種については、負荷に合う定格かどうかをメーカーの選定資料で確認してください。</div>`;
    }
    return `<b class="amber">電圧クラス・電源相数・定格出力電流の3条件を満たす型式が、登録データの中に見つかりませんでした。</b>
      <div>インバータの候補は、電圧クラスと電源相数が一致し、定格出力電流が基準に近い型式に絞っています。
      定格出力電流がこの範囲に入らないことは、その機種が使えないことを意味しません。
      実際に必要な容量は現場の負荷で決まるので、容量が近い機種についてはメーカーの選定資料で確認してください。</div>`;
  },
  summary(d) {
    return [
      { label: '定格出力電流', value: d.specs?.ratedCurrentA != null ? `${num(d.specs.ratedCurrentA)}A` : '―' },
      { label: '適用モータ容量', value: d.specs?.ratedPowerKW != null ? `${num(d.specs.ratedPowerKW)}kW` : '―' },
      { label: '定格容量', value: d.specs?.ratedCapacityKVA != null ? `${num(d.specs.ratedCapacityKVA)}kVA` : '―' },
      // 持っている型式だけに出す。無い型式に「―」を出すと、重負荷側と確かめてあるのか未確認なのかを読み違える
      ...(d.specs?.loadClass ? [{ label: '負荷区分', value: d.specs.loadClass }] : []),
      { label: '電源電圧', value: d.specs?.voltage || '―' },
    ];
  },
});

/**
 * 指令インタフェースが同じか。true / false / null（どちらかに登録が無く、比べていない）。
 *
 * 無い値どうしを `===` で比べると「一致」になり、確かめていないものに ✓ が付く。銘板だけで登録した
 * SGDB-10ADG（D117）は指令インタフェースを持たず、三菱 MR-J3・MR-J4 と互いに候補に出るようになったので
 * （D120 追記7）、「違う」とも「同じ」とも言わない3つ目の値が要る。
 */
function servoIfaceMatch(a, m) {
  const x = a.specs?.iface;
  const y = m.specs?.iface;
  return x && y ? x === y : null;
}

/** 電圧の値の部分（`200〜230V`）。相数の書き方だけを下の2つの正規表現で分ける */
const SERVO_VOLT = '(?:AC)?\\d+(?:〜\\d+)?V';
const SERVO_PHASED = `(?:3相|単相)(?:または(?:3相|単相))?${SERVO_VOLT}`;
const SERVO_PHASED_RE = new RegExp(`^${SERVO_PHASED}(?:または${SERVO_PHASED})*$`);
const SERVO_UNPHASED_RE = new RegExp(`^${SERVO_VOLT}$`);

/**
 * 電源電圧の綴りから、使える電源の相数を読む（D120 追記23）。
 *   [3]・[1]・[1, 3] … 読めた
 *   []               … 読めない（電源電圧の登録が無い、または `200〜230V` のように相数が書かれていない）
 *   null             … 知らない綴り
 *
 * インバータの `supplyPhase` のように「単相と書いてなければ3相」とは読まない。両対応の型式があるのと、
 * 相数の書かれていない値を3相と決めると、合わない組を残すことも合う組を外すこともあるため。
 * 知らない綴りを [] にまとめないのは、`三相` のような書き方の違いが「読めない」に紛れて、相数の判定が
 * その型式にだけ効かなくなるため。null は `tools/verify-data.mjs` が NG にするので、配布物には届かない。
 */
export function servoSupplyPhases(voltage) {
  if (voltage == null || SERVO_UNPHASED_RE.test(voltage)) return [];
  if (!SERVO_PHASED_RE.test(voltage)) return null;
  return [...(voltage.includes('単相') ? [1] : []), ...(voltage.includes('3相') ? [3] : [])];
}

/**
 * 2台の電源の相数の関係。'clash'（両方読めて共通の相数が無い）・'unread'（どちらかが読めない）・
 * 'dual'（共通の相数はあるが、どちらかが両対応）・'same'。左右を入れ替えても同じ値になる。
 *
 * 両対応を 'same' に含めないのは、今の配線が単相か3相かをアプリが知らないため。3相・単相両用の基準機が
 * 単相の配線で動いていれば、3相だけの候補は使えない。
 */
function servoPhaseRelation(a, m) {
  const x = servoSupplyPhases(a.specs?.voltage) ?? [];
  const y = servoSupplyPhases(m.specs?.voltage) ?? [];
  if (!x.length || !y.length) return 'unread';
  if (!x.some((p) => y.includes(p))) return 'clash';
  return x.length > 1 || y.length > 1 ? 'dual' : 'same';
}

/** 電源の相数の注意書きの文。'same' には出さない（出す文が無い） */
const SERVO_PHASE_NOTES = {
  // 窓の候補は gate が外すので、出るのはメーカー指定の後継だけ（後継は相数に関わらず通す）
  clash: '電源の相数（3相・単相）が異なります。交換する前に、今の配線で使えるかをメーカーの資料で確かめてください。',
  unread: '電源の相数（3相・単相）が登録の値から読めないので、比べていません。交換する前に、今の配線の相数で使えるかを、銘板とメーカーの資料で確かめてください。',
  dual: '3相と単相の両方に対応する型式が含まれます。今の配線が3相か単相かを確かめて、候補がその相数で使えるかを、銘板とメーカーの資料で確認してください。',
};

/** 並び順：同じ → 比べていない → 違う。`preferTrue` は null と false の前後を決められない。 */
const ifaceOrder = (c) => (c.ifaceMatch ? 0 : c.ifaceMatch === null ? 1 : 2);

registerCategory({
  id: 'servo',
  label: 'サーボユニット',
  group: 'drive',
  specDefs: [
    {
      key: 'ratedPowerW', label: '定格出力', unit: 'W', primary: true,
      format: (v) => (v >= 1000 ? `${num(v / 1000)}kW` : `${num(v)}W`),
      distance: logRatio,
    },
  ],
  /**
   * 主スペックの定格出力は大小を判定しない。
   *
   * 安川の生産中止一覧の27件は**シリーズ単位マスク**で、`ratedPowerW` を持たない
   * （`modelScope:"series"` なのでコアが互換判定から外し、候補は常に0件になる）。
   * 型式ごとのレコードでは、三菱 MR-J3・MR-J4 に定格出力を持たせて（D120 追記7）、容量の違う候補が
   * 実際に並ぶようになった。小さい候補の注意は「容量不足に注意」の枠（detailPanels。D120 追記24）で出し、
   * コアの「基準より小さい」は出さない。両方を出すと、同じ大小が1枚のカードで2回言われるため。
   */
  primaryStanding: () => null,
  gate(a, m) {
    if (a.id === m.successorId) return true;
    if (a.specs?.voltClass !== m.specs?.voltClass) return false;
    // 相数が食い違うと配線が決まらない（D120 追記23）。読めない・両対応の組は外さず、カードの注意書きで言う。
    if (servoPhaseRelation(a, m) === 'clash') return false;
    return withinWindow(a.specs?.ratedPowerW, m.specs?.ratedPowerW, 0.3);
  },
  enrich(a, m) {
    return {
      ifaceMatch: servoIfaceMatch(a, m),
      // サーボのレコードは `mounting` を持たない。コアの `a.mounting === 基準の mounting` に任せると、無い値どうしで
      // 「✓ 取付方式」と出る。取付寸法は確かめていないので「要検証」（null）にする（limitswitch.mjs と同じ扱い）
      ...(a.mounting && m.mounting ? {} : { mountingMatch: null }),
      powerGap: logRatio(a.specs?.ratedPowerW, m.specs?.ratedPowerW) ?? Infinity,
    };
  },
  rank(a, b) {
    return (
      preferTrue(a.isSuccessor, b.isSuccessor) ||
      // 発売中を生産終了より先に（D120 追記25）。生産終了品は容量が同じでも新規には買えないので、
      // 指令インタフェース・容量の近さより前に見る。印の無い型式は発売中の側に並ぶ
      preferTrue(!a.discontinued, !b.discontinued) ||
      ascending(ifaceOrder(a), ifaceOrder(b)) ||
      ascending(a.powerGap, b.powerGap) ||
      preferTrue(a.sameMaker, b.sameMaker) ||
      evidenceRank(a) - evidenceRank(b) ||
      ascending(a.diff, b.diff)
    );
  },
  summary(d) {
    // 生産中止シリーズは寸法も定格も持たない。持っている行だけを出す
    if (d.modelScope === 'series') {
      return [
        { label: 'シリーズ', value: d.series || '―' },
        { label: '生産中止', value: d.specs?.discontinuedAt || '―' },
        { label: '補修部品 受付終了', value: d.specs?.partsOrderUntil || '―' },
        { label: '修理対応 期限', value: d.specs?.repairUntil || '受付終了' },
        { label: 'メーカー案内の代替', value: d.specs?.altSeries || 'なし' },
      ];
    }
    return [
      { label: '定格出力', value: d.specs?.ratedPowerW != null ? (d.specs.ratedPowerW >= 1000 ? `${num(d.specs.ratedPowerW / 1000)}kW` : `${num(d.specs.ratedPowerW)}W`) : '―' },
      { label: '指令インタフェース', value: d.specs?.iface || '―' },
      { label: '電源電圧', value: d.specs?.voltage || '―' },
      { label: 'エンコーダ', value: d.specs?.encoder || '―' },
    ];
  },
  /**
   * 0件パネルの文。シリーズの行と型式ごとのレコードで言えることが違う。
   *
   * 型式ごとのレコードは gate を通るので（今0件になるのは、定格出力を持たない CACR-HR20BB だけ。D117）、
   * 0件の理由は「条件に合う型式が登録データに無い」ことになる。既定文
   * （「このカテゴリの判定条件を満たす型式が…」）では条件が何かが読めないので、
   * gate と同じ条件（電圧クラスが同じ・電源の相数が合う・定格出力が ±30%）を文で言う。
   * 条件の数値は gate の `withinWindow(…, 0.3)` と二重に持つことになるが、
   * smoke が文の中の「±30%」を見ているので、片方だけ変えると気づける。
   *
   * 条件を満たしても、サーボはアンプ単体で置換えが決まらない（モータ・エンコーダ・
   * 指令インタフェースの組み合わせ）。候補0件の画面で条件だけを言うと「条件に合う型式を
   * 探せばよい」と読めるので、シリーズの行と同じ注意を型式ごとのレコードにも出す。
   */
  emptyNote(m) {
    if (m.modelScope !== 'series') {
      return `<b class="amber">互換品候補は見つかりませんでした。</b>
      <div>候補にするのは、電圧クラスが同じで、電源の相数（3相・単相）が食い違わず、定格出力が ±30% の範囲にある型式です。
      この条件に合う型式が、登録データの中にありませんでした。
      置換えできる型式が無いことを意味するものではありません。
      置換にはアンプ・モータ・エンコーダ・指令インタフェースの組み合わせが関わるため、
      メーカー選定資料で確認してください。</div>`;
    }
    const alt = m.specs?.altSeries;
    const lead = alt
      ? `メーカーが案内する代替は <b class="amber">${esc(alt)}</b> です。`
      : 'メーカーが案内する代替シリーズはありません。';
    return `<b class="amber">この行はシリーズ単位のため、型式ごとの互換判定は行いません。</b>
      <div>${lead}
      置換にはアンプ・モータ・エンコーダ・指令インタフェースの組み合わせが関わるため、
      現物の銘板から個別型式を確定させたうえでメーカー選定資料で確認してください。</div>`;
  },
  /**
   * カードの中の注意（D120 追記7）。
   *
   * 後継以外の全カードに、メーカー指定の代替ではないことと、確かめることを出す。段の見出し
   * （「メーカーが後継として指定した型式ではありません。」）に任せないのは、後継を持たない基準機
   * （MR-J4・SGDB-10ADG）では段が分かれず、見出しが出ないため。
   *
   * 新しい型式から旧い型式を引いたとき（基準 MR-J4-10A・候補 MR-J3-10A）も注意書きを出す。メーカーの表が
   * 指定しているのは旧→新だけで、`successorId` も旧形の側にしか無い。対応表に載っている組なので
   * 「指定の代替の組」と読まれやすく、向きが逆であることを1文で言う。
   *
   * 「容量不足に注意」（D120 追記24）は、定格出力が今の機種より小さい候補にだけ出す。見出しは依頼者の言葉。
   * 足りるかは組み合わせるモータと負荷で決まり、アプリはどちらも知らないので、本文では「使えない」と言わない。
   * 大きい候補に何も出さないのは、大きいことを「足りる」と読ませる文を足さないため。
   *
   * 電源の相数（D120 追記23）は後継のカードにも出す。後継は相数を見ずに通すので、食い違いや読めないことを
   * 言う場所がカードのほかに無い（指令インタフェースと同じ扱い）。
   */
  detailPanels(m, c) {
    const out = [];
    if (!c.isSuccessor) {
      const reverse = c.successorId === m.id
        ? `メーカーが指定しているのは ${esc(c.model)} の代替を ${esc(m.model)} とする向きだけです。` : '';
      out.push({
        tone: 'warn',
        title: 'メーカー指定の代替ではない候補',
        body: `メーカー指定の代替ではありません。${reverse}`
          + '電圧クラスと定格出力が近いことだけで選んでいます。'
          + '交換する前に、モータの組み合わせ・エンコーダ・ケーブル・パラメータの置換えを確かめてください。',
      });
    }
    if (numericStanding(c, m, 'ratedPowerW') === 'below') {
      const w = (d) => num(d.specs.ratedPowerW);
      out.push({
        tone: 'warn',
        title: '容量不足に注意',
        body: `定格出力が今の機種より小さい候補です（${w(m)}W → ${w(c)}W）。`
          + '足りるかどうかは、組み合わせるモータと実際の負荷で決まります。'
          + '交換する前に、今のモータを動かせる容量かを、モータの銘板とメーカーの選定資料で確かめてください。',
      });
    }
    const phaseNote = SERVO_PHASE_NOTES[servoPhaseRelation(c, m)];
    if (phaseNote) {
      const volt = (d) => esc(d.specs?.voltage || '登録なし');
      out.push({ tone: 'warn', title: '電源の相数', body: `${volt(m)} → ${volt(c)}。${phaseNote}` });
    }
    if (c.ifaceMatch !== true) {
      const name = (d) => esc(d.specs?.iface || '登録なし');
      out.push({
        tone: 'warn',
        title: '指令インタフェース',
        body: c.ifaceMatch === false
          ? `${name(m)} → ${name(c)} と異なります。アンプ単体では置換できません。`
          : `${name(m)} → ${name(c)}。登録が無いので比べていません。交換する前に、銘板とメーカーの資料で確かめてください。`,
      });
    }
    return out;
  },
});
