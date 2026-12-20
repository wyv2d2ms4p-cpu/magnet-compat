/**
 * 富士電機インバータの表の書き写し（D120 追記29。2026-12-20 に読んだ）。`tools/test-fuji-inverters.mjs` と、件数を数える
 * `tools/test-compat.mjs`・`tools/smoke.mjs` が使う。data から作らない（作ると、後継や定格を書き換えたときに期待値も一緒に変わって通る）。
 *
 * 出典は富士電機の公式ページ（https://www.fujielectric.co.jp/products/drive_ctrl_equipment/inverter/product_series/ の下）。
 * - 旧形 → 代替 … 置き換え形式一覧 discontinued_frenic-mini.html・-mini-semi.html・-ace.html・-mega-hd.html・-mega-ld.html
 * - 代替の定格 … 標準仕様の表 frenic-mini_specification_01〜03.html・frenic-acee3_specification_01〜03.html・frenic-megag2_specification_01・02.html
 *
 * 1行が表の1行で、「旧形 代替 取付け アタッチメント」。取付けは表の「取り付け互換性」（有り・無し。注の印は落とした）、
 * アタッチメントは表の欄の綴り（不要・必要・アタッチメント図面・形名）。
 */
const rows = (text) => text.trim().split('\n').map((l) => l.trim().split(' '));

/** FVR-C9S・FVR-C11S・FRENIC-Mini（C1）→ FRENIC-Mini（C2） */
export const FUJI_C = rows(`
  FVR0.1C9S-2 FRN0.1C2S-2J 有り 不要
  FVR0.2C9S-2 FRN0.2C2S-2J 有り 不要
  FVR0.4C9S-2 FRN0.4C2S-2J 有り 不要
  FVR0.75C9S-2 FRN0.75C2S-2J 有り 不要
  FVR1.5C9S-2 FRN1.5C2S-2J 有り 不要
  FVR2.2C9S-2 FRN2.2C2S-2J 有り 不要
  FVR3.7C9S-2 FRN3.7C2S-2J 有り 不要
  FVR0.1C9S-6 FRN0.1C2S-6J 有り 不要
  FVR0.2C9S-6 FRN0.2C2S-6J 有り 不要
  FVR0.4C9S-6 FRN0.4C2S-6J 有り 不要
  FVR0.1C11S-2 FRN0.1C2S-2J 有り 不要
  FVR0.2C11S-2 FRN0.2C2S-2J 有り 不要
  FVR0.4C11S-2 FRN0.4C2S-2J 有り 不要
  FVR0.75C11S-2 FRN0.75C2S-2J 有り 不要
  FVR1.5C11S-2 FRN1.5C2S-2J 有り 不要
  FVR2.2C11S-2 FRN2.2C2S-2J 有り 不要
  FVR3.7C11S-2 FRN3.7C2S-2J 有り 不要
  FVR0.1C11S-7 FRN0.1C2S-7J 有り 不要
  FVR0.2C11S-7 FRN0.2C2S-7J 有り 不要
  FVR0.4C11S-7 FRN0.4C2S-7J 有り 不要
  FVR0.75C11S-7 FRN0.75C2S-7J 有り 不要
  FVR1.5C11S-7 FRN1.5C2S-7J 有り 不要
  FVR2.2C11S-7 FRN2.2C2S-7J 有り 不要
  FVR0.1C11S-6 FRN0.1C2S-6J 有り 不要
  FVR0.2C11S-6 FRN0.2C2S-6J 有り 不要
  FVR0.4C11S-6 FRN0.4C2S-6J 有り 不要
  FVR0.75C11S-6 FRN0.75C2S-6J 有り 不要
  FRN0.1C1S-2J FRN0.1C2S-2J 有り 不要
  FRN0.2C1S-2J FRN0.2C2S-2J 有り 不要
  FRN0.4C1S-2J FRN0.4C2S-2J 有り 不要
  FRN0.75C1S-2J FRN0.75C2S-2J 有り 不要
  FRN1.5C1S-2J FRN1.5C2S-2J 有り 不要
  FRN2.2C1S-2J FRN2.2C2S-2J 有り 不要
  FRN3.7C1S-2J FRN3.7C2S-2J 有り 不要
  FRN0.4C1S-4J FRN0.4C2S-4J 有り 不要
  FRN0.75C1S-4J FRN0.75C2S-4J 有り 不要
  FRN1.5C1S-4J FRN1.5C2S-4J 有り 不要
  FRN2.2C1S-4J FRN2.2C2S-4J 有り 不要
  FRN3.7C1S-4J FRN3.7C2S-4J 有り 不要
  FRN0.1C1S-7J FRN0.1C2S-7J 有り 不要
  FRN0.2C1S-7J FRN0.2C2S-7J 有り 不要
  FRN0.4C1S-7J FRN0.4C2S-7J 有り 不要
  FRN0.75C1S-7J FRN0.75C2S-7J 有り 不要
  FRN1.5C1S-7J FRN1.5C2S-7J 有り 不要
  FRN2.2C1S-7J FRN2.2C2S-7J 有り 不要
  FRN0.1C1S-6J FRN0.1C2S-6J 有り 不要
  FRN0.2C1S-6J FRN0.2C2S-6J 有り 不要
  FRN0.4C1S-6J FRN0.4C2S-6J 有り 不要
  FRN0.75C1S-6J FRN0.75C2S-6J 有り 不要
  FRN0.1C1E-2J FRN0.1C2E-2J 有り 不要
  FRN0.2C1E-2J FRN0.2C2E-2J 有り 不要
  FRN0.4C1E-2J FRN0.4C2E-2J 有り 不要
  FRN0.75C1E-2J FRN0.75C2E-2J 有り 不要
  FRN1.5C1E-2J FRN1.5C2E-2J 有り 不要
  FRN2.2C1E-2J FRN2.2C2E-2J 有り 不要
  FRN3.7C1E-2J FRN3.7C2E-2J 有り 不要
  FRN0.4C1E-4J FRN0.4C2E-4J 有り 不要
  FRN0.75C1E-4J FRN0.75C2E-4J 有り 不要
  FRN1.5C1E-4J FRN1.5C2E-4J 有り 不要
  FRN2.2C1E-4J FRN2.2C2E-4J 有り 不要
  FRN3.7C1E-4J FRN3.7C2E-4J 有り 不要
  FRN0.1C1E-7J FRN0.1C2E-7J 有り 不要
  FRN0.2C1E-7J FRN0.2C2E-7J 有り 不要
  FRN0.4C1E-7J FRN0.4C2E-7J 有り 不要
  FRN0.75C1E-7J FRN0.75C2E-7J 有り 不要
  FRN1.5C1E-7J FRN1.5C2E-7J 有り 不要
  FRN2.2C1E-7J FRN2.2C2E-7J 有り 不要
  FRN0.2C1S-2J12 FRN0.2C2S-2J 有り 不要
  FRN0.4C1S-2J12 FRN0.4C2S-2J 有り 不要
  FRN0.75C1S-2J12 FRN0.75C2S-2J 有り 不要
  FRN1.5C1S-2J12 FRN1.5C2S-2J 有り 不要
  FRN2.2C1S-2J12 FRN2.2C2S-2J 有り 不要
  FRN3.7C1S-2J12 FRN3.7C2S-2J 有り 不要
  FRN0.4C1S-4J12 FRN0.4C2S-4J 有り 不要
  FRN0.75C1S-4J12 FRN0.75C2S-4J 有り 不要
  FRN1.5C1S-4J12 FRN1.5C2S-4J 有り 不要
  FRN2.2C1S-4J12 FRN2.2C2S-4J 有り 不要
  FRN3.7C1S-4J12 FRN3.7C2S-4J 有り 不要
`);

/** FRENIC-Multi → FRENIC-Ace（E3）。Ace（E2）の行は、E2 の生産終了が公式で読み取れないので書き写していない（まだ登録していない） */
export const FUJI_MULTI = [];

/** FRENIC5000G9S・G11S・FRENIC-MEGA（G1）→ FRENIC-MEGA（G2）HHD 仕様。G1 の行の代替は末尾 J の無い綴りで書かれているので、G1 の生産終了品ページ frenic-megag1.html の「代替機種」欄の綴り（J 付き）で写した。
 * FRN22G1S-2 の行は代替が FRN30G2S-2 と書かれているが、リンク先と frenic-megag1.html はどちらも FRN22G2S-2J（まだ登録していない） */
export const FUJI_G = [];

/** FRENIC5000P9S・P11S・FRENIC-Eco → FRENIC-MEGA（G2）HND 仕様、零相リアクトル内蔵タイプ（G2P）（まだ登録していない） */
export const FUJI_P = [];

/** 登録していない行 [旧形, 表の置換えインバータの欄, 理由]。書き写しから外すと、登録漏れなのか、わざと登録していないのかが分からなくなる */
export const FUJI_HELD = [
  ['FRN1.5C1S-2J21', '外付け制動抵抗器で対応', '代替の形式が書かれていない'],
  ['FRN2.2C1S-2J21', '外付け制動抵抗器で対応', '代替の形式が書かれていない'],
  ['FRN3.7C1S-2J21', '外付け制動抵抗器で対応', '代替の形式が書かれていない'],
  ['FRN1.5C1S-4J21', '外付け制動抵抗器で対応', '代替の形式が書かれていない'],
  ['FRN2.2C1S-4J21', '外付け制動抵抗器で対応', '代替の形式が書かれていない'],
  ['FRN3.7C1S-4J21', '外付け制動抵抗器で対応', '代替の形式が書かれていない'],
  ['FRN0.1C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN0.2C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN0.4C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN0.75C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN1.5C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN2.2C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN3.7C1J-2J', '互換機なし', '代替の形式が書かれていない'],
  ['FRN0.1C1S-2J12', 'FRN3.7C1S-4J12', '置換えインバータの欄が旧形（C1）の別の容量の形式で、誤記とみられる'],
];

/** 代替の定格 [形式, 標準適用モータ kW, 定格電流 A, 定格容量 kVA, 主電源]。Ace（E3）・MEGA（G2）は HHD 仕様の表、Mini（C2）は（ ）の外の値。
 * 2026-12-13 に写真から登録した G2 の2件（FRN0.75G2S-4J・FRN7.5G2S-4J）も含む */
export const FUJI_RATINGS = rows(`
  FRN0.1C2S-2J 0.1 0.8 0.3 3相200〜240V
  FRN0.2C2S-2J 0.2 1.5 0.57 3相200〜240V
  FRN0.4C2S-2J 0.4 3 1.1 3相200〜240V
  FRN0.75C2S-2J 0.75 5 1.9 3相200〜240V
  FRN1.5C2S-2J 1.5 8 3 3相200〜240V
  FRN2.2C2S-2J 2.2 11 4.2 3相200〜240V
  FRN3.7C2S-2J 3.7 17 6.5 3相200〜240V
  FRN15C2S-2J 15 60 22 3相200〜240V
  FRN0.1C2E-2J 0.1 0.8 0.3 3相200〜240V
  FRN0.2C2E-2J 0.2 1.5 0.57 3相200〜240V
  FRN0.4C2E-2J 0.4 3 1.1 3相200〜240V
  FRN0.75C2E-2J 0.75 5 1.9 3相200〜240V
  FRN1.5C2E-2J 1.5 8 3 3相200〜240V
  FRN2.2C2E-2J 2.2 11 4.2 3相200〜240V
  FRN3.7C2E-2J 3.7 17 6.5 3相200〜240V
  FRN15C2E-2J 15 60 22 3相200〜240V
  FRN0.4C2S-4J 0.4 1.5 1.1 3相380〜480V
  FRN0.75C2S-4J 0.75 2.5 1.9 3相380〜480V
  FRN1.5C2S-4J 1.5 3.7 2.8 3相380〜480V
  FRN2.2C2S-4J 2.2 5.5 4.1 3相380〜480V
  FRN3.7C2S-4J 3.7 9 6.8 3相380〜480V
  FRN15C2S-4J 15 30 22 3相380〜480V
  FRN0.4C2E-4J 0.4 1.5 1.1 3相380〜480V
  FRN0.75C2E-4J 0.75 2.5 1.9 3相380〜480V
  FRN1.5C2E-4J 1.5 3.7 2.8 3相380〜480V
  FRN2.2C2E-4J 2.2 5.5 4.1 3相380〜480V
  FRN3.7C2E-4J 3.7 9 6.8 3相380〜480V
  FRN15C2E-4J 15 30 22 3相380〜480V
  FRN0.1C2S-7J 0.1 0.8 0.3 単相200〜240V
  FRN0.2C2S-7J 0.2 1.5 0.57 単相200〜240V
  FRN0.4C2S-7J 0.4 3 1.1 単相200〜240V
  FRN0.75C2S-7J 0.75 5 1.9 単相200〜240V
  FRN1.5C2S-7J 1.5 8 3 単相200〜240V
  FRN2.2C2S-7J 2.2 11 4.1 単相200〜240V
  FRN0.1C2E-7J 0.1 0.8 0.3 単相200〜240V
  FRN0.2C2E-7J 0.2 1.5 0.57 単相200〜240V
  FRN0.4C2E-7J 0.4 3 1.1 単相200〜240V
  FRN0.75C2E-7J 0.75 5 1.9 単相200〜240V
  FRN1.5C2E-7J 1.5 8 3 単相200〜240V
  FRN2.2C2E-7J 2.2 11 4.1 単相200〜240V
  FRN0.1C2S-6J 0.1 0.7 0.26 単相100〜120V
  FRN0.2C2S-6J 0.2 1.4 0.53 単相100〜120V
  FRN0.4C2S-6J 0.4 2.5 0.95 単相100〜120V
  FRN0.75C2S-6J 0.75 4.2 1.6 単相100〜120V
  FRN0.75G2S-4J 0.75 2.5 1.9 3相380〜480V
  FRN7.5G2S-4J 7.5 18.5 14 3相380〜480V
`);

export const FUJI_G2P = [];
export const FUJI_HND = [];

/** 海外向けの公式マニュアルに、国内の形名に当てはまると読める定格出力電流がある旧形 [形式, A]（2段の値は、低減しない側） */
export const FUJI_OLD_AMPS = rows(`
  FVR0.1C9S-2 0.7
  FVR0.2C9S-2 1.4
  FVR0.4C9S-2 2.5
  FVR0.75C9S-2 4
  FVR1.5C9S-2 7
  FVR2.2C9S-2 10
  FVR3.7C9S-2 16.5
  FRN0.1C1S-2J 0.8
  FRN0.2C1S-2J 1.5
  FRN0.4C1S-2J 3
  FRN0.75C1S-2J 5
  FRN1.5C1S-2J 8
  FRN2.2C1S-2J 11
  FRN3.7C1S-2J 17
  FRN0.4C1S-4J 1.5
  FRN0.75C1S-4J 2.5
  FRN1.5C1S-4J 3.7
  FRN2.2C1S-4J 5.5
  FRN3.7C1S-4J 9
  FRN0.1C1S-7J 0.8
  FRN0.2C1S-7J 1.5
  FRN0.4C1S-7J 3
  FRN0.75C1S-7J 5
  FRN1.5C1S-7J 8
  FRN2.2C1S-7J 11
  FRN0.1C1S-6J 0.7
  FRN0.2C1S-6J 1.4
  FRN0.4C1S-6J 2.5
  FRN0.75C1S-6J 4.2
  FRN0.1C1E-2J 0.8
  FRN0.2C1E-2J 1.5
  FRN0.4C1E-2J 3
  FRN0.75C1E-2J 5
  FRN1.5C1E-2J 8
  FRN2.2C1E-2J 11
  FRN3.7C1E-2J 17
  FRN0.4C1E-4J 1.5
  FRN0.75C1E-4J 2.5
  FRN1.5C1E-4J 3.7
  FRN2.2C1E-4J 5.5
  FRN3.7C1E-4J 9
  FRN0.1C1E-7J 0.8
  FRN0.2C1E-7J 1.5
  FRN0.4C1E-7J 3
  FRN0.75C1E-7J 5
  FRN1.5C1E-7J 8
  FRN2.2C1E-7J 11
`);

/** 旧形の代替ではないが、小数点を落とすと同じ綴りになる代替があるので登録したもの（15kW と 1.5kW、22kW と 2.2kW） */
export const FUJI_SIBLINGS = ['FRN15C2S-2J', 'FRN15C2E-2J', 'FRN15C2S-4J', 'FRN15C2E-4J'];

export const FUJI_OLD = [...FUJI_C, ...FUJI_MULTI, ...FUJI_G, ...FUJI_P];

/** data の富士電機の型式の数（写真から登録した G2 の2件は含まない） */
export const FUJI_ADDED = { old: FUJI_OLD.length, current: FUJI_RATINGS.length + FUJI_G2P.length - 2 };
