/**
 * リレー（`relay`）の候補の条件と段の振り分けの検査。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` 7章（D110）。守っていること：
 * - 登録した型式は 7-1 の4件・MM2XP-JE・三菱 SR-N 系の旧形と代替（D120 順番表8）・富士 HH63/HH64 と代替の IDEC RH・富士 RN（同18）・富士 HH22P/HH23P の鉄道車両向け特殊品（同21）だけ（多くても少なくても落ちる。
 *   写真に無い構成の型式を作っていない。三菱は生産終了品〔代替機種〕の表に1行ずつ載る形名だけ）
 * - 三菱の旧形の後継は、表の代替品と1本ずつ一致する（`MIT_SR_SUCCESSORS`）。その前の SR-K（D120 順番表40）は、
 *   セールスとサービス 960701 と旧機種情報の表の両方と一致する（`MIT_SRK`）
 * - SR-K10 系は 911201 の代替品 SR-K100 系（発売中）が後継（`MIT_SRK10`。同41）。SR-K の二種耐熱形は 990101 の新形 SR-N の FN が後継（`MIT_FN`。同42）。
 *   一種耐熱形 SR-80FK は代替 SR-N4FK（極数 8→4・「２台使用」）を後継にせず note に書く
 * - SR-K6/K63 系は、062 の代替品 SR-N8 系と旧機種情報の推奨代替品 SR-T9（行がある2件）の両方と一致する（`MIT_SRK6`。同61）
 * - 富士 HH63・HH64 の後継は、富士の資料が挙げる IDEC の形式と1本ずつ一致する（`FUJI_HH_SUCCESSORS`。D120 順番表18）。
 *   富士 RN は代替（オムロン）を後継にせず、資料の代替形名を note に持つ（`FUJI_RN_ALTERNATIVES`）
 * - 富士 RN40 の補助接点付は、補助接点を主接点と別の項目（`aux`）に持ち（`FUJI_RN_AUX_ALTERNATIVES`。D120 追記21）、
 *   補助接点を持つ基準機には同じ構成の補助接点を持つ型式だけが出る。登録の無い基準機には補助接点付も出て、カードに違いが出る
 * - 富士 HH22P・HH23P の鉄道車両向け特殊品は、代替 RL3600号リレーを後継にせず、表の形式を note に持つ（`FUJI_HH2_ALTERNATIVES`）。
 *   資料に適用ソケットが無いので取付の値を持たず、どの段にも出ない
 * - MM2XP-JE は銘板の情報（コイル AC220V）だけで登録し、資料で確かめられない値（取付・接点・定格・極性・外形・シリーズ名）を持たない
 * - 候補にする条件（取付の形・コイル・接点がまかなえる）を満たさない組は、どの段にも出ない
 * - 接点のまかなえる式 `max(0, 基準a−候補a) + max(0, 基準b−候補b) + 基準c ≤ 候補c` の境界（基準の c は 7-3 で足した）
 * - 接点の構成まで同じなら上の段、違えば下の段（配線変更）で、やることに「配線を変える」が出る
 * - SH-4/G 2件の後継は SCH4XG（シリーズ単位）で、③にカードが出ない代わりに、取付穴と極性の問いが出る（7-3）
 *
 * 実データに当たる組が無い性質（コイルだけが違う組・まかなえる組など）は、実データのレコードを写して1項目だけを
 * 変えたものを `gate`・`eligible` に直接渡して確かめる（登録〔store〕には入れない）。段の組み立てと並びを見る検査だけは、
 * 写したレコードを一時的に登録に足して `computeTiers` を通し、終わったら元に戻す（`tools/test-limit-switch.mjs` と同じ形）。
 * 対象0件で PASS する検査を作らない（`CLAUDE.md`「検査を足すとき」）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf, store } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeTiers, tiersOf, checkRows } from '../src/core/tiers.mjs';
import { isSeriesScope } from '../src/core/compat.mjs';
import { successorChain } from '../src/core/util.mjs';
import { candidateCard } from '../src/core/ui.mjs';
import { sameMounting, sameCoil, contactsCover, eligible, contactsOf, formatContacts, auxOf, auxCovers, formatAux } from '../src/categories/relay.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const DATA = JSON.parse(readFileSync(join(ROOT, 'data', 'relay.json'), 'utf8'));
loadDevices(DATA);
const cat = getCategory('relay');
const all = devicesOf('relay');
const byId = new Map(all.map((d) => [d.id, d]));

const SH_4A = byId.get('FUJI-SH4G-DC24-4A');
const SH_2A2B = byId.get('FUJI-SH4G-DC24-2A2B');
const SCH4XG = byId.get('FUJI-SCH4XG');
const MY4ZN = byId.get('OMRON-MY4ZN-DC24');
const MM2XP = byId.get('OMRON-MM2XP-JE');

console.log('リレーの検査\n');

/**
 * 登録件数と id（D110 7-1 の4件と、2026-12-14 の写真の MM2XP-JE）。検査の中に書き写すのは、型式を足すときに
 * ここを直す約束にするため（構成表から写真に無い型式を作ると、ここで落ちる）。
 */
const FIRST_IDS = ['FUJI-SH4G-DC24-4A', 'FUJI-SH4G-DC24-2A2B', 'FUJI-SCH4XG', 'OMRON-MY4ZN-DC24', 'OMRON-MM2XP-JE'];

/**
 * 三菱電機 FA「低圧開閉器 生産終了品（代替機種）」の「電磁継電器」の表の、代替品のある行（D120 順番表8。2026-12-17 に読んだ）。
 * `旧形→代替品` を表の順に書き写す。data から作らずここに書くのは、data の successorId を書き換えたとき・表に無い対応を
 * 足したときに、表との食い違いとして落とすため（`tools/schema-map.mjs` の `MITSUBISHI_LEGACY_SUCCESSORS` と同じ考え）。
 * 代替品の欄が空の行（SRD-N4LC など13行）は、比べる値の無いシリーズ単位になるので登録していない（D120「代替機種無」）。
 */
const MIT_SR_SUCCESSORS = [
  'SR-N4→SR-T5', 'SR-N5→SR-T5', 'SR-N8→SR-T9', 'SR-N4CX→SR-T5BC',
  'SR-N5CX→SR-T5BC', 'SR-N8CX→SR-T9BC', 'SR-N4SA→SR-T5SA', 'SR-N5SA→SR-T5SA',
  'SR-N8SA→SR-T9SA', 'SR-N4CXSA→SR-T5BCSA', 'SR-N5CXSA→SR-T5BCSA', 'SR-N8CXSA→SR-T9BCSA',
  'SRD-N4→SRD-T5', 'SRD-N5→SRD-T5', 'SRD-N8→SRD-T9', 'SRD-N4CX→SRD-T5BC',
  'SRD-N5CX→SRD-T5BC', 'SRD-N8CX→SRD-T9BC', 'SRD-N4SA→SRD-T5SA', 'SRD-N5SA→SRD-T5SA',
  'SRD-N8SA→SRD-T9SA', 'SRD-N4CXSA→SRD-T5BCSA', 'SRD-N5CXSA→SRD-T5BCSA', 'SRD-N8CXSA→SRD-T9BCSA',
  'SRL-N4→SRL-T5', 'SRL-N4CX→SRL-T5BC', 'SRLD-N4→SRLD-T5', 'SRLD-N4CX→SRLD-T5BC',
  'SR-N4JH→SR-T5JH', 'SR-N5JH→SR-T5JH', 'SR-N8JH→SR-T9JH', 'SR-N4CXJH→SR-T5BCJH',
  'SR-N5CXJH→SR-T5BCJH', 'SR-N8CXJH→SR-T9BCJH', 'SR-N4JHSA→SR-T5JHSA', 'SR-N5JHSA→SR-T5JHSA',
  'SR-N8JHSA→SR-T9JHSA', 'SR-N4CXJHSA→SR-T5BCJHSA', 'SR-N5CXJHSA→SR-T5BCJHSA', 'SR-N8CXJHSA→SR-T9BCJHSA',
  'SRD-N4JH→SRD-T5JH', 'SRD-N5JH→SRD-T5JH', 'SRD-N8JH→SRD-T9JH', 'SRD-N4CXJH→SRD-T5BCJH',
  'SRD-N5CXJH→SRD-T5BCJH', 'SRD-N8CXJH→SRD-T9BCJH', 'SRD-N4JHSA→SRD-T5JHSA', 'SRD-N5JHSA→SRD-T5JHSA',
  'SRD-N8JHSA→SRD-T9JHSA', 'SRD-N4CXJHSA→SRD-T5BCJHSA', 'SRD-N5CXJHSA→SRD-T5BCJHSA', 'SRD-N8CXJHSA→SRD-T9BCJHSA',
  'SR-N4LC→SR-T5LC', 'SR-N5LC→SR-T5LC', 'SR-N8LC→SR-T9LC', 'SR-N4CXLC→SR-T5BCLC',
  'SR-N5CXLC→SR-T5BCLC', 'SR-N8CXLC→SR-T9BCLC', 'SR-N4LCSA→SR-T5LCSA', 'SR-N5LCSA→SR-T5LCSA',
  'SR-N8LCSA→SR-T9LCSA', 'SR-N4CXLCSA→SR-T5BCLCSA', 'SR-N5CXLCSA→SR-T5BCLCSA', 'SR-N8CXLCSA→SR-T9BCLCSA',
  'SR-N4DL→SR-T5DL', 'SR-N8DL→SR-T9DL', 'SR-N4FN→SR-T5FN', 'SR-N8FN→SR-T9FN',
  'SRL-N4FN→SRL-T5FN', 'SRLD-N4FN→SRLD-T5FN',
];
const mitPairs = MIT_SR_SUCCESSORS.map((p) => p.split('→'));
const mitId = (model) => `MIT-${model.replace(/[^A-Z0-9]/g, '')}`;
const MIT_OLD_IDS = mitPairs.map(([from]) => mitId(from));
const MIT_NEW_IDS = [...new Set(mitPairs.map(([, to]) => mitId(to)))];

/**
 * 三菱電機 セールスとサービス 960701「電磁開閉器・電磁継電器生産中止のお知らせ」p.3「4．電磁継電器」の表の14行
 * （D120 順番表40。2026-12-27 に読んだ）。`旧形→960701 の代替機種（SR-N）` を表の順に書き写し、旧機種情報の
 * 「電磁継電器」の表にも行がある8形名は、その推奨代替品（SR-T）を `t` に書く。
 *
 * 後継（successorId）は `t` があれば `t`、無ければ SR-N。960701 の SR-N も今は生産終了で、旧機種情報の表が推奨代替品を
 * 1件で示すときはそちらを採る（S-K65 → S-T65 と同じ。D120 追記3）。2つの資料を両方書き写すのは、後継を付け替えたとき・
 * SR-N の側を note から落としたときに、資料との食い違いとして落とすため。旧形は SR-N の宣言（`MIT_SR_SUCCESSORS`）と
 * 別に持つ：日付の書き方（表の受注終了日・生産終了日ではなく「1997年3月末日」）と、仕様の根拠（無い）が違うため。
 */
const MIT_SRK = [
  { from: 'SR-K4', n: 'SR-N4', t: 'SR-T5' }, { from: 'SR-K4CX', n: 'SR-N4CX' },
  { from: 'SR-K5', n: 'SR-N5', t: 'SR-T5' }, { from: 'SR-K5CX', n: 'SR-N5CX' },
  { from: 'SR-K8', n: 'SR-N8', t: 'SR-T9' }, { from: 'SR-K8CX', n: 'SR-N8CX' },
  { from: 'SRD-K4', n: 'SRD-N4', t: 'SRD-T5' }, { from: 'SRD-K4CX', n: 'SRD-N4CX' },
  { from: 'SRD-K5', n: 'SRD-N5', t: 'SRD-T5' }, { from: 'SRD-K5CX', n: 'SRD-N5CX' },
  { from: 'SRD-K8', n: 'SRD-N8', t: 'SRD-T9' }, { from: 'SRD-K8CX', n: 'SRD-N8CX' },
  { from: 'SRL-K4', n: 'SRL-N4', t: 'SRL-T5' }, { from: 'SRLD-K4', n: 'SRLD-N4', t: 'SRLD-T5' },
];
const MIT_SRK_IDS = MIT_SRK.map((x) => mitId(x.from));
const MIT_SRK_SUCCESSORS = MIT_SRK.map((x) => `${x.from}→${x.t ?? x.n}`);
/**
 * 三菱電機 セールスとサービス 911201「SR-K10，SRL(D)-K10，SRD-100 形 電磁継電器生産中止のお知らせ」p.1「４，代替品」の表の4行
 * （D120 順番表41。2026-12-28 に読んだ）。旧機種情報の電磁継電器の表の推奨代替品も同じ形名。代替の SR-K100 系は仕様ページで
 * 発売中なので、代替も登録して後継にした（D120 本文）。表を書き写すのは、後継を付け替えたときに資料との食い違いとして落とすため。
 */
const MIT_SRK10 = ['SR-K10→SR-K100', 'SRD-100→SRD-K100', 'SRL-K10→SRL-K100', 'SRLD-K10→SRLD-K100'];
const srk10Pairs = MIT_SRK10.map((p) => p.split('→'));
const MIT_SRK10_IDS = srk10Pairs.map(([from]) => mitId(from));
const MIT_SRK100_IDS = srk10Pairs.map(([, to]) => mitId(to));
/**
 * 三菱電機 セールスとサービス 990101「一種耐熱形旧形電磁接触器・電磁継電器 生産中止のお知らせ」p.1「５．」の表の、
 * 二種耐熱形電磁継電器の4行（D120 順番表42。2026-12-28 に読んだ）。代替の SR-N の二種耐熱形は登録済み（D120 順番表8）。
 */
const MIT_FN = ['SR-K4FN→SR-N4FN', 'SR-K8FN→SR-N8FN', 'SRL-K4FN→SRL-N4FN', 'SRLD-K4FN→SRLD-N4FN'];
const fnPairs = MIT_FN.map((p) => p.split('→'));
const MIT_FN_IDS = fnPairs.map(([from]) => mitId(from));
/**
 * 同じ 990101 p.1「4.2 一種耐熱形電磁継電器」の1行。代替 SR-N4FK は極数が 8→4 で、資料は「不足する場合は2台使用」と書く。
 * 2台での置き換えを後継にするかは設計に無い判断で、SR-N4FK の今の発売状況も公式で確かめられないので、後継にせず note に書く。
 * ここに書くのは、確かめないまま後継を足したときに落とすため。
 */
const MIT_SR80FK_ID = 'MIT-SR80FK';
/**
 * 三菱電機 セールスとサービス 062「SR-K6/K63 形 コンタクタ形電磁継電器 生産終了のお知らせ」p.2〜4 の新旧比較表の4行
 * （D120 順番表61。2026-12-31 に読んだ）。`n` は 062 の代替品（SR-N8 系）、`t` は旧機種情報の電磁継電器の表の推奨代替品
 * （行があるのは SR-K6・SR-K63 だけ）。後継は `MIT_SRK`（順番表40）と同じく `t` があれば `t`、無ければ `n`。
 * `ith` は表の開放熱電流（旧形・代替品）、`weaker` は表の注「裏塗り部の仕様は，同一または代替品が同等以上」で
 * 裏塗りの無い欄の書き出し（PDF のページの画像で読んだ）。note から値を読まずに表を書き写すのは、note の値ごと書き違えたとき・
 * 代替品の方が小さい欄を note から落としたときにも落とすため。開放熱電流は SR-K6・K63 の 16A に対し SR-N8 は 10A で、
 * 「代替品は同等以上」と思い込むと負荷の電流を確かめずに付け替えることになる。
 */
// 062 p.2〜4 の表の生産終了品の列（SR-K6・SR-K6CX・SR-K63 は同じ値、SR-K6JH は別の表）。（ ）内の値は表の注のとおり別の行
const SRK6_RATING = [
  '開放熱電流 16A',
  'AC-15級 AC110V 3A・AC220V 3A・AC440V 2A・AC550V 2A',
  'AC-12級 AC110V 10A・AC220V 8A・AC440V 3A・AC550V 2A',
  'DC-13級 DC24V 3A・DC48V 2A・DC110V 0.5A・DC220V 0.1A',
  'DC-13級 2極直列で負荷を開閉する場合 DC110V 1.2A・DC220V 0.3A',
  'DC-12級 DC24V 6A・DC48V 5A・DC110V 2A・DC220V 0.5A',
  'DC-12級 2極直列で負荷を開閉する場合 DC110V 3A・DC220V 1A',
];
const SRK6JH_RATING = [
  '開放熱電流 20A',
  'AC-15級 AC110V 6A・AC220V 5A・AC440V 3A・AC550V 3A',
  'AC-15級 異電圧使用する場合 AC110V 3A・AC220V 3A・AC440V 2A・AC550V 2A',
  'AC-12級 AC110V 16A・AC220V 12A・AC440V 8A・AC550V 8A',
  'DC-13級 DC24V 3A・DC48V 2A・DC110V 0.5A・DC220V 0.1A',
  'DC-12級 DC24V 6A・DC48V 5A・DC110V 2A・DC220V 0.5A',
];
/**
 * 同じ表の代替品の列の DC の欄（SR-N8 と SR-N8JH）。（ ）の無い値を単極と読む根拠として、data の SR-N8 系（仕様ページの値）の
 * 単極・2極直列の欄と同じであることを見る。この読みで旧形の DC の欄を後継の単極の欄と比べているので、読みが崩れたら落とす。
 */
const SRK6_N8_DC = {
  'SR-N8': ['DC-13級 DC24V 3A・DC48V 1.5A・DC110V 0.6A・DC220V 0.3A', 'DC-13級 2極直列で負荷を開閉する場合 DC110V 2A・DC220V 0.8A',
    'DC-12級 DC24V 10A・DC48V 8A・DC110V 5A・DC220V 1A', 'DC-12級 2極直列で負荷を開閉する場合 DC110V 8A・DC220V 3A'],
  'SR-N8JH': ['DC-13級 DC24V 7A・DC48V 5A・DC110V 1.2A・DC220V 0.2A', 'DC-12級 DC24V 10A・DC48V 8A・DC110V 5A・DC220V 1A'],
};
const MIT_SRK6 = [
  { from: 'SR-K6', n: 'SR-N8', t: 'SR-T9', page: 2, rating: SRK6_RATING, ith: [16, 10],
    weaker: 'AC-15級の AC440V（SR-K6 2A・SR-N8 1.5A）と AC550V（2A・1.2A）、DC-13級の DC48V（2A・1.5A）、開放熱電流（16A・10A）、外形寸法、取付寸法' },
  { from: 'SR-K6CX', n: 'SR-N8CX', page: 2, rating: SRK6_RATING, ith: [16, 10],
    weaker: 'AC-15級の AC440V（SR-K6CX 2A・SR-N8CX 1.5A）と AC550V（2A・1.2A）、DC-13級の DC48V（2A・1.5A）、開放熱電流（16A・10A）、外形寸法、取付寸法' },
  { from: 'SR-K6JH', n: 'SR-N8JH', page: 3, rating: SRK6JH_RATING, ith: [20, 20], weaker: '外形寸法、取付寸法' },
  { from: 'SR-K63', n: 'SR-N8', t: 'SR-T9', page: 4, rating: SRK6_RATING, ith: [16, 10],
    weaker: 'AC-15級の AC440V（SR-K63 2A・SR-N8 1.5A）と AC550V（2A・1.2A）、DC-13級の DC48V（2A・1.5A）、開放熱電流（16A・10A）、外形寸法、取付寸法' },
];
const MIT_SRK6_IDS = MIT_SRK6.map((x) => mitId(x.from));
const MIT_SRK6_SUCCESSORS = MIT_SRK6.map((x) => `${x.from}→${x.t ?? x.n}`);

/**
 * 富士電機機器制御 Rep No.C22020 p.2「HH63、HH64他社相当製品仕様一覧」（D120 順番表18。2026-12-18 に読んだ）。
 * 一覧は形式の列とコイル電圧の行で、富士と IDEC の表が同じ位置で並ぶ。`形式 電圧→IDEC の形式` を1本ずつ書き写す。
 * IDEC の形式は製品ページの綴り（コイル電圧の V が付かない）。AC240V は HH64P だけにある（HH64P-L の欄は空）。
 */
const FUJI_HH_SUCCESSORS = [
  'HH63P DC24V→RH3B-UWDC24', 'HH63P AC100V→RH3B-UWAC100', 'HH63P AC200V→RH3B-UWAC200',
  'HH63P-L DC24V→RH3B-ULWDC24', 'HH63P-L AC100V→RH3B-ULWAC100', 'HH63P-L AC200V→RH3B-ULWAC200',
  'HH64P DC24V→RH4B-UWDC24', 'HH64P AC100V→RH4B-UWAC100', 'HH64P AC200V→RH4B-UWAC200', 'HH64P AC240V→RH4B-UWAC240',
  'HH64P-L DC24V→RH4B-ULWDC24', 'HH64P-L AC100V→RH4B-ULWAC100', 'HH64P-L AC200V→RH4B-ULWAC200',
];
/**
 * 同 Rep No.C22021 添付資料1「パワーリレーRNシリーズ 他社代替品比較表」の、補助接点の無い本体の行。代替はオムロンで、値を
 * 公式の資料で確かめていないので後継にしない（D120 本文）。補助接点付の18行は下の `FUJI_RN_AUX_ALTERNATIVES`。
 */
const FUJI_RN_ALTERNATIVES = [
  'RN2540-DB→G7J-4A-B DC12V', 'RN2540-DE→G7J-4A-B DC24V', 'RN2540-A1→G7J-4A-B AC100-120V', 'RN2540-A2→G7J-4A-B AC200-240V',
  'RN2531-DB→G7J-3A1B-B DC12V', 'RN2531-DE→G7J-3A1B-B DC24V', 'RN2531-A1→G7J-3A1B-B AC100-120V', 'RN2531-A2→G7J-3A1B-B AC200-240V',
  'RN2522-DB→G7J-2A2B-B DC12V', 'RN2522-DE→G7J-2A2B-B DC24V', 'RN2522-A1→G7J-2A2B-B AC100-120V', 'RN2522-A2→G7J-2A2B-B AC200-240V',
  'RN4040-DB→G7Z-4A DC12V', 'RN4040-DE→G7Z-4A DC24V', 'RN4031-DB→G7Z-3A1B DC12V', 'RN4031-DE→G7Z-3A1B DC24V',
  'RN4022-DB→G7Z-2A2B DC12V', 'RN4022-DE→G7Z-2A2B DC24V',
];
/**
 * 同じ表の、補助接点付の18行（D120 追記21。2026-12-19 に読んだ）。形式の末尾2桁が補助接点の構成（20=2a、11=1a1b、02=2b）。
 * 代替の綴りは表のまま（3a1b は `-20Z-R`、2a2b は `-Z20-R` と並びが違う）。代替を後継にしないのは補助接点なしと同じ理由。
 */
const FUJI_RN_AUX_ALTERNATIVES = [
  'RN4040-DB20→G7Z-4A-20Z DC12V', 'RN4040-DE20→G7Z-4A-20Z DC24V', 'RN4040-DB11→G7Z-4A-11Z DC12V',
  'RN4040-DE11→G7Z-4A-11Z DC24V', 'RN4040-DB02→G7Z-4A-02Z DC12V', 'RN4040-DE02→G7Z-4A-02Z DC24V',
  'RN4031-DB20→G7Z-3A1B-20Z-R DC12V', 'RN4031-DE20→G7Z-3A1B-20Z-R DC24V', 'RN4031-DB11→G7Z-3A1B-11Z-R DC12V',
  'RN4031-DE11→G7Z-3A1B-11Z-R DC24V', 'RN4031-DB02→G7Z-3A1B-02Z-R DC12V', 'RN4031-DE02→G7Z-3A1B-02Z-R DC24V',
  'RN4022-DB20→G7Z-2A2B-Z20-R DC12V', 'RN4022-DE20→G7Z-2A2B-Z20-R DC24V', 'RN4022-DB11→G7Z-2A2B-Z11-R DC12V',
  'RN4022-DE11→G7Z-2A2B-Z11-R DC24V', 'RN4022-DB02→G7Z-2A2B-Z02-R DC12V', 'RN4022-DE02→G7Z-2A2B-Z02-R DC24V',
];
/**
 * 同 Rep No.C17001A 添付資料1「形式置換え表」（D120 順番表21。2026-12-19 に読んだ）。`形式 コイル→RL3600号リレーの形式`。
 * 表は No.1〜54 の54行だが、空白・コンマ・「コイル」の有無など書き方だけが違う行（例：No.8・9・10）は、形式・コイル定格・仕様・
 * 代替がすべて同じなので1件にまとめ、44件にした。別々に登録すると、同じ品が複数の型式として並ぶ。
 * 矢印は表の欄の違い：`→` は「置換え形式」（仕様が同じ）、`⇢` は「代替候補形式」（「置換え形式」は無しで、仕様が違う）。
 * 取り違えると、接点の種類や付属品の違う形式を同じ仕様として案内してしまうので、分けて照合する。
 * RL3600 の外形・ソケット・接点の定格は公式のカタログで確かめられていないので、後継にしない（D120 本文）。
 */
const FUJI_HH2_ALTERNATIVES = [
  'HH22PN/023 AC100V⇢RL3602B-1', 'HH22PN/023 DC24V⇢RL3601A-3', 'HH22PW-F/023 AC100V⇢RL3602B-1',
  'HH22PW-F/023 DC24V⇢RL3601B-3', 'HH23PN/023 DC24V⇢RL3603A-3', 'HH23PN-F/023 AC100V⇢RL3607A-1',
  'HH23PN-F/023 DC100V⇢RL3606A-1', 'HH23PN-F/023 DC24V⇢RL3606A-3', 'HH23PN-L/023 DC24V⇢RL3606A-3',
  'HH23PN-FL/023 DC24V⇢RL3606A-3', 'HH23PN-FJ/023 DC24V⇢RL3606A-3', 'HH23PW-F/023 DC100V⇢RL3606A-1',
  'HH23PW-F/023 DC12V⇢RL3603B-4', 'HH23PW-F/023 DC24V⇢RL3606B-3', 'HH23PW-FL/023 DC24V⇢RL3606B-3',
  'HH23PW-FJ/023 DC24V⇢RL3606B-3', 'HH23PW-JF/023 DC24V⇢RL3606B-3', 'HH23PW-JL/023 DC24V⇢RL3606B-3',
  'HH23PW-FJL/023 DC24V→RL3606B-3', 'HH23PW-JFL/023 DC24V→RL3606B-3', 'HH23PW-JFL/023 AC100V⇢RL3604B-1',
  'HH23PW-J/031 DC100V→RL3603B-1', 'HH23PW-JL/031 DC100V⇢RL3606B-1', 'HH23PW-JFL/031 DC100V→RL3606B-1',
  'HH23PW-JFL/031 DC24V→RL3606B-3', 'HH23PW-JFL/031 DC50V⇢RL3603B-2', 'HH23PN-J/040 DC12V→RL3603A-4',
  'HH23PN-J/040 DC24V→RL3603A-3', 'HH23PN-J/040 DC50V→RL3603A-2', 'HH23PN-J/040 DC100V→RL3603A-1',
  'HH23PW-J/040 DC12V→RL3603B-4', 'HH23PW-J/040 DC24V→RL3603B-3', 'HH23PW-J/040 DC50V→RL3603B-2',
  'HH23PW-J/040 DC100V→RL3603B-1', 'HH22PW-J/043 AC100V→RL3602B-1', 'HH22PW-J/043 DC12V→RL3601B-4',
  'HH22PW-J/043 DC24V→RL3601B-3', 'HH22PW-J/043 DC50V→RL3601B-2', 'HH22PW-J/043 DC100V→RL3601B-1',
  'HH22PW-FLJ/043 DC24V→RL3605B-3', 'HH23PW-J/043 AC100V→RL3604B-1', 'HH23PW-LJ/043 DC24V⇢RL3606B-3',
  'HH23PW-FLJ/043 DC24V→RL3606B-3', 'HH23PW-FLJ/043 DC100V→RL3606B-1',
];
const hhPairs = FUJI_HH_SUCCESSORS.map((p) => p.split('→'));
const rnPairs = FUJI_RN_ALTERNATIVES.map((p) => p.split('→'));
const rnAuxPairs = FUJI_RN_AUX_ALTERNATIVES.map((p) => p.split('→'));
// HH は「HH63P DC24V」の形。id は電圧の V を落とす（FUJI-HH63P-DC24）
const hhId = (model) => `FUJI-${model.split(' ')[0].replace('-', '')}-${model.split(' ')[1].replace(/V$/, '')}`;
const idecId = (model) => `IDEC-${model.replace('-', '')}`;
const rnId = (model) => `FUJI-${model.replace('-', '')}`;
const hh2Pairs = FUJI_HH2_ALTERNATIVES.map((p) => { const [from, to] = p.split(/[→⇢]/); return { from, to, same: p.includes('→') }; });
// HH2 は「HH23PW-F/023 DC24V」の形。id は FUJI-HH23PWF-023-DC24
const hh2Id = (model) => `FUJI-${model.replace('-', '').replace('/', '-').replace(' ', '-').replace(/V$/, '')}`;
const HH2_IDS = hh2Pairs.map(({ from }) => hh2Id(from));
const HH_IDS = hhPairs.map(([from]) => hhId(from));
const IDEC_IDS = hhPairs.map(([, to]) => idecId(to));
const RN_IDS = rnPairs.map(([from]) => rnId(from));
const RN_AUX_IDS = rnAuxPairs.map(([from]) => rnId(from));
/**
 * パナソニック HC リレーのカタログ（ds_61C04_en_hc）p.3・5・6・7 の、プラグイン端子の表（D120。2026-12-20 に読んだ）。
 * 表は「型式の頭」×「コイル」の格子で、空欄のマスは無い。表ごとに頭とコイルの見出しを書き写し、表に無いコイルの型式
 * （表示灯付の標準形に AC48V は無い、など）を足したとき・行を落としたときに、ここで止める。
 * プリント板形・TM形の表（1 の 3)〜5)、2 の 3)〜5)、3 の右の列）は、盤のソケットに差す品ではないので登録していない。
 * HJ リレーは、品番ページで1件ずつ確かめた型式だけ（受注終了品の表は「AHJ3＊＊＊＊＊＊＊」のような伏せ字で、型式を作れない）。
 */
const HC_AC = ['AC6V', 'AC12V', 'AC24V', 'AC48V', 'AC100V', 'AC120V', 'AC200V', 'AC240V'];
const HC_DC = ['DC6V', 'DC12V', 'DC24V', 'DC48V', 'DC100V'];
const PANA_HC_TABLES = [
  { heads: ['HC1-H', 'HC2-H', 'HC3-H', 'HC4-H', 'HC4D-H'], coils: [...HC_AC, ...HC_DC], tail: '' },
  { heads: ['HC1-HL', 'HC2-HL', 'HC3-HL', 'HC4-HL', 'HC4D-HL'], coils: [...HC_AC.filter((c) => c !== 'AC48V'), ...HC_DC], tail: '' },
  { heads: ['HC1E-H', 'HC2E-H', 'HC4E-H', 'HC4ED-H'], coils: [...HC_AC, ...HC_DC], tail: '' },
  { heads: ['HC1E-L', 'HC2E-L', 'HC4E-L', 'HC4ED-L'], coils: [...HC_AC, ...HC_DC], tail: '' },
  { heads: ['HC2K'], coils: [...HC_AC.slice(0, 5), ...HC_DC], tail: '' },
  { heads: ['HC1', 'HC2', 'HC3', 'HC4', 'HC4D'], coils: HC_DC, tail: '-D' },
  { heads: ['HC1-L', 'HC2-L', 'HC3-L', 'HC4-L', 'HC4D-L'], coils: HC_DC, tail: '-D' },
  { heads: ['HC1', 'HC2', 'HC3', 'HC4', 'HC4D'], coils: HC_AC.slice(4), tail: '-R' },
  { heads: ['HC1-L', 'HC2-L', 'HC3-L', 'HC4-L', 'HC4D-L'], coils: HC_AC.slice(4), tail: '-R' },
];
// 1c〜3c は接点材質の記号 -F が末尾に付き、4c には付かない（カタログ p.1 の形名の説明と、どの表も同じ）
const PANA_HC_MODELS = PANA_HC_TABLES.flatMap(({ heads, coils, tail }) => coils.flatMap((c) => heads.map((h) => `${h}-${c}${tail}${h[2] === '4' ? '' : '-F'}`)));
const PANA_IDS = [...PANA_HC_MODELS, 'HJ2-L-DC12V'].map((m) => `PANA-${m}`);
/**
 * パナソニック HL・HJ・HG・HP リレーの、プラグイン端子の表（D120。2026-12-20 に読んだ）。
 * - HL：カタログ ds_61C03_en_hl p.2 の表1・2。プリント板形（表3・4）と TM形（表5）は、盤のソケットに差す品ではないので登録していない
 * - HJ：カタログ ASCTB6E p.2・3 の全表（どれもプラグイン端子）
 * - HG：カタログ ds_61C08_en_hg p.2 の表。HP：カタログ ds_61C07_en_hp p.2 の表1・2。TM形と直付け形（表3・4）は登録していない
 * - HG・HP の AC6V・AC12V・DC6V はカタログの表に無く、品番ページだけにある（`page: true`）。受注終了も 2008年5月31日で、
 *   表にある電圧の 2012年8月31日と違う
 * コイルは [型式の綴り, 登録する表記, 品番の電圧の桁]。品番の桁まで書き写すのは、note の品番と型式の取り違えを止めるため
 * （現物には品番だけが書かれていることがあり、品番がずれると別の電圧の品を指す）。
 */
const same = (v, digit) => [v, v, digit];
const HL_COILS = [same('AC6V', 0), same('AC12V', 1), same('AC24V', 2), same('AC48V', 3), ['AC100V', 'AC100/110V', 4], ['AC120V', 'AC110/120V', 6],
  ['AC200V', 'AC200/220V', 5], ['AC240V', 'AC220/240V', 8], same('DC6V', 0), same('DC12V', 1), same('DC24V', 2), same('DC48V', 3), ['DC100V', 'DC100/110V', 4]];
const HJ_DC = [same('DC12V', 1), same('DC24V', 2), same('DC48V', 3), ['DC110V', 'DC100/110V', 9]];
const HJ_AC_HIGH = [['AC100V', 'AC100/110V', 4], ['AC120V', 'AC110/120V', 6], ['AC200V', 'AC200/220V', 5], same('AC220/240V', 8)];
const HJ_AC = [same('AC12V', 1), same('AC24V', 2), same('AC48V', 3), ...HJ_AC_HIGH];
const HJ_TEST = [HJ_DC[0], HJ_DC[1], HJ_AC_HIGH[0], HJ_AC_HIGH[2]];
const HG_COILS = [same('AC24V', 2), same('AC48V', 3), same('AC100V', 4), same('AC115V', 7), same('AC200V', 5), same('AC220V', 8), same('AC240V', 9),
  same('DC12V', 1), same('DC24V', 2), same('DC48V', 3), same('DC100V', 4), same('DC110V', 6), same('DC200V', 5)];
const HP_COILS = HG_COILS.filter(([v]) => v !== 'DC200V');
const PAGE_COILS = [same('AC6V', 0), same('AC12V', 1), same('DC6V', 0)];
const PANA_PLUGIN_TABLES = [
  { s: 'HL', poles: [1, 2], mark: '-H', coils: HL_COILS, tail: '-F' },
  { s: 'HL', poles: [1, 2], mark: '-L', coils: HL_COILS, tail: '-F', lamp: true },
  ...['-6', ''].flatMap((au) => [false, true].flatMap((lamp) => [
    { s: 'HJ', poles: [2, 4], mark: lamp ? '-L' : '', coils: [...HJ_DC, ...HJ_AC], tail: au, lamp },
    { s: 'HJ', poles: [2, 4], mark: lamp ? '-L' : '', coils: HJ_DC, tail: `-D${au}`, lamp, diode: true },
    { s: 'HJ', poles: [2, 4], mark: lamp ? '-L' : '', coils: HJ_AC_HIGH, tail: `-R${au}`, lamp },
  ])),
  { s: 'HJ', poles: [2, 4], mark: '-T', coils: HJ_TEST, tail: '', button: true },
  { s: 'HJ', poles: [2, 4], mark: '-L-T', coils: HJ_TEST, tail: '', lamp: true, button: true },
  { s: 'HG', poles: [2, 3, 4], mark: '', coils: HG_COILS, tail: '-F' },
  { s: 'HG', poles: [2, 3, 4], mark: '', coils: PAGE_COILS, tail: '-F', page: true },
  { s: 'HP', poles: [2, 3, 4], mark: '', coils: HP_COILS, tail: '' },
  // 表示灯付に AC48V は無い
  { s: 'HP', poles: [2, 3, 4], mark: '-L', coils: HP_COILS.filter(([v]) => v !== 'AC48V'), tail: '', lamp: true },
  { s: 'HP', poles: [2, 3, 4], mark: '', coils: PAGE_COILS, tail: '', page: true },
  { s: 'HP', poles: [2, 3, 4], mark: '-L', coils: PAGE_COILS, tail: '', lamp: true, page: true },
];
const panaPartNo = (t, pole, coil, digit) => {
  const acdc = coil.startsWith('AC') ? 1 : 2;
  const lamp = t.lamp ? '06' : '';
  if (t.s === 'HL') return `AP5${acdc}${pole}${digit}${lamp}F`;
  if (t.s === 'HG') return `AP6${acdc}${pole}${digit}F`;
  if (t.s === 'HP') return `AW5${acdc}${pole}${digit}${lamp}${pole === 4 ? 'F' : ''}`;
  const kind = t.button ? 2 : t.diode ? 9 : t.tail.startsWith('-R') ? 8 : 3;
  return `AHJ${kind}${acdc}${pole}${digit}${lamp}${t.tail.endsWith('-6') ? '30' : ''}`;
};
// HP は 4c だけ接点材質の記号 -F が付く（カタログ p.1 の形名の説明と、どの表も同じ）
const PANA_PLUGIN = PANA_PLUGIN_TABLES.flatMap((t) => t.poles.flatMap((pole) => t.coils.map(([v, coil, digit]) => ({
  ...t, pole, coil, partNo: panaPartNo(t, pole, v, digit), model: `${t.s}${pole}${t.mark}-${v}${t.tail}${t.s === 'HP' && pole === 4 ? '-F' : ''}`,
})))).filter((x) => x.model !== 'HJ2-L-DC12V'); // 先に PANA_IDS で登録した1件
const PANA_PLUGIN_IDS = PANA_PLUGIN.map((x) => `PANA-${x.model}`);
const WANT_IDS = [...FIRST_IDS, ...MIT_OLD_IDS, ...MIT_NEW_IDS, ...HH_IDS, ...IDEC_IDS, ...RN_IDS, ...RN_AUX_IDS, ...HH2_IDS, ...PANA_IDS, ...PANA_PLUGIN_IDS, ...MIT_SRK_IDS,
  ...MIT_SRK10_IDS, ...MIT_SRK100_IDS, ...MIT_FN_IDS, MIT_SR80FK_ID, ...MIT_SRK6_IDS];
check(`登録は ${WANT_IDS.length} 件（D110 の4件・MM2XP-JE・三菱の旧形 ${MIT_OLD_IDS.length} 件・代替 ${MIT_NEW_IDS.length} 件・SR-K ${MIT_SRK_IDS.length} 件・SR-K10 系 ${MIT_SRK10_IDS.length} 件と代替 SR-K100 系 ${MIT_SRK100_IDS.length} 件・SR-K の二種耐熱形 ${MIT_FN_IDS.length} 件・一種耐熱形 SR-80FK 1件・SR-K6/K63 系 ${MIT_SRK6_IDS.length} 件・富士 HH63/HH64 ${HH_IDS.length} 件・代替の IDEC RH ${IDEC_IDS.length} 件・富士 RN ${RN_IDS.length} 件・補助接点付 ${RN_AUX_IDS.length} 件・富士 HH22P/HH23P 特殊品 ${HH2_IDS.length} 件・パナソニック HC/HJ ${PANA_IDS.length} 件・HL/HJ/HG/HP ${PANA_PLUGIN_IDS.length} 件）で、id は宣言どおり（登録順）`,
  JSON.stringify(all.map((d) => d.id)) === JSON.stringify(WANT_IDS),
  `宣言に無い: ${all.map((d) => d.id).filter((id) => !WANT_IDS.includes(id)).join('・')} ／ data に無い: ${WANT_IDS.filter((id) => !byId.has(id)).join('・')}`);
check('5件がそろっている（以下の検査の前提）', !!(SH_4A && SH_2A2B && SCH4XG && MY4ZN && MM2XP));

{
  /*
   * MM2XP-JE は銘板の情報だけで登録した（D105 と同じ扱い）。カタログ「パワーリレー MM」に形MM2XP はあるが -JE の形式は無く、
   * 形MM2XP の値をこの型式の値にしない。持つ値をキーの一覧で固定するのは、確かめていない値（形MM2XP の接点構成・ソケットなど）を
   * 後から足したときに、ここで止めるため。
   */
  const keys = Object.keys(MM2XP.specs ?? {}).sort();
  check('MM2XP-JE は登録され、specs はコイル AC220V の1つだけ（接点・取付・接点の定格・極性を持たない）',
    MM2XP.model === 'MM2XP-JE' && MM2XP.maker === 'オムロン' && JSON.stringify(keys) === JSON.stringify(['coilVoltage'])
      && MM2XP.specs.coilVoltage === 'AC220V',
    `model=${MM2XP.model} specs=${JSON.stringify(MM2XP.specs)}`);
  check('MM2XP-JE は外形・シリーズ名・後継・生産終了の印を持たず、specs・dims の根拠は unverified',
    !('dims' in MM2XP) && !('series' in MM2XP) && !('successorId' in MM2XP) && !('discontinued' in MM2XP) && !('modelScope' in MM2XP)
      && MM2XP.evidence?.specs?.state === 'unverified' && MM2XP.evidence?.dims?.state === 'unverified',
    JSON.stringify(Object.keys(MM2XP)));
}

{
  // 型式単位のレコードは、候補の条件に使う3つ（取付・コイル・接点）を必ず持つ。欠けると黙って0件になる。
  // 例外は、銘板の情報だけで登録した MM2XP-JE（上の検査が、持たないことを確かめている）と、資料に適用ソケットの無い
  // 富士 HH22P・HH23P の特殊品（下の検査が、接点とコイルを持ち取付だけを持たないことを確かめている）。どれも id で名指しで外す。
  // パナソニック HC・HJ・HL・HG・HP も取付を持たない（理由は下の「パナソニック HC・HJ」の検査）
  const single = all.filter((d) => !isSeriesScope(d) && d !== MM2XP && !HH2_IDS.includes(d.id) && !PANA_IDS.includes(d.id) && !PANA_PLUGIN_IDS.includes(d.id));
  const bad = single.filter((d) => {
    const s = d.specs || {};
    const mounts = [Array.isArray(s.sockets) && s.sockets.length > 0, Array.isArray(s.mountHolePatterns) && s.mountHolePatterns.length > 0]
      .filter(Boolean).length;
    return !contactsOf(d) || typeof s.coilVoltage !== 'string' || !s.coilVoltage || mounts !== 1;
  });
  check(`型式単位の ${single.length} 件（MM2XP-JE・富士 HH22P/HH23P 特殊品・パナソニック HC/HJ/HL/HG/HP を除く）はすべて、接点の数 a・b・c（整数）・コイルの表記・取付の形（適用ソケットか取付穴のどちらか一方）を持つ`,
    single.length === 3 + HH_IDS.length + IDEC_IDS.length + RN_IDS.length + RN_AUX_IDS.length && bad.length === 0, bad.map((d) => d.model).join('・'));
  const series = all.filter(isSeriesScope);
  // 三菱の SR 系は、形名だけではコイル電圧と接点の構成が決まらない（仕様ページの接点構成が複数・コイル電圧の記載なし）ので
  // シリーズ単位。SCH4XG と同じく、決まらない値（接点の構成・コイル電圧・取付）を持たせない
  // SR-K（D120 順番表40）も、形名にコイル電圧の記号が無く同じ並びの SR-N がシリーズ単位なので、同じ扱い
  // SR-K10・SR-K100・SR-K の二種耐熱形・SR-80FK（D120 順番表41・42）も、形名にコイル電圧の記号が無く接点構成が複数なので同じ扱い
  // SR-K6/K63 系（同61）も、形名にコイル電圧の記号が無く 062 の表に操作コイルの欄も無い（コイル電圧が形名で決まらない）ので同じ扱い。
  // SR-K6・K6CX・K6JH は 062 の表の補助接点構成も複数。SR-K63 は 3a3b の1通りだが、コイル電圧が決まらないのでシリーズ単位のまま
  const wantSeries = [SCH4XG, ...[...MIT_OLD_IDS, ...MIT_NEW_IDS, ...MIT_SRK_IDS,
    ...MIT_SRK10_IDS, ...MIT_SRK100_IDS, ...MIT_FN_IDS, MIT_SR80FK_ID, ...MIT_SRK6_IDS].map((id) => byId.get(id))];
  const holdsUndetermined = series.filter((d) => ['contacts', 'coilVoltage', 'sockets', 'mountHolePatterns'].some((k) => k in (d.specs ?? {}))
    && d !== SCH4XG);
  check(`シリーズ単位は SCH4XG と三菱の SR 系 ${wantSeries.length - 1} 件だけで、接点の構成・コイル電圧を持たない（注文の記号で選ぶため。D110 7-1）。三菱の分は取付も持たない`,
    series.length === wantSeries.length && wantSeries.every((d) => series.includes(d))
      && series.every((d) => !('contacts' in d.specs) && !('coilVoltage' in d.specs)) && holdsUndetermined.length === 0,
    `${series.length} 件 ／ 値を持つ: ${holdsUndetermined.map((d) => d.model).join('・')}`);
}

{
  /*
   * 三菱 SR-N 系の旧形と代替（D120 順番表8）。旧形はすべて生産終了で、後継は表の代替品。
   * 向きは2つ見る：宣言 → data（宣言した旧形が data にあり、後継が宣言の代替品）と、data → 宣言（三菱のリレーで後継を持つものは
   * すべて宣言にある。表に無い対応を足すと落ちる）。代替品は現行品（仕様ページで発売中）なので、生産終了・後継の印を持たない。
   */
  // SR-K（D120 順番表40）は下の別の検査で見る。ここでは、data → 宣言の向きで SR-K の宣言も「宣言」に数えるだけ
  // （SR-K を外すと、SR-K の後継を表に無い対応に付け替えても、どちらの検査にも引っかからなくなる）
  // 911201・990101 の旧形（D120 順番表41・42）も、仕様の根拠が仕様ページでなく PDF なので下の別の検査で見る。
  // 代替の SR-K100 系は仕様ページの品なので、ここの「出典は形名ごとの仕様ページ」の対象に入れる
  // 062 の SR-K6/K63 系（D120 順番表61）も仕様の根拠が PDF なので同じ。data → 宣言の向きでは宣言に数える（SR-K と同じ理由）
  const PDF_OLD_IDS = [...MIT_SRK_IDS, ...MIT_SRK10_IDS, ...MIT_FN_IDS, MIT_SR80FK_ID, ...MIT_SRK6_IDS];
  const mit = all.filter((d) => d.maker === '三菱電機' && !PDF_OLD_IDS.includes(d.id));
  const wrong = mitPairs.filter(([from, to]) => {
    const r = byId.get(mitId(from));
    return !r || r.model !== from || r.discontinued !== true || byId.get(r.successorId)?.model !== to;
  });
  const undeclared = all.filter((d) => d.maker === '三菱電機').filter((d) => d.successorId
    && ![...MIT_SR_SUCCESSORS, ...MIT_SRK_SUCCESSORS, ...MIT_SRK10, ...MIT_FN, ...MIT_SRK6_SUCCESSORS].includes(`${d.model}→${byId.get(d.successorId)?.model}`));
  check(`三菱の旧形 ${MIT_OLD_IDS.length} 件はすべて生産終了で、後継は表の代替品（宣言 ${MIT_SR_SUCCESSORS.length} 本と一致。宣言に無い後継 0 本）`,
    MIT_SR_SUCCESSORS.length > 0 && wrong.length === 0 && undeclared.length === 0,
    `食い違い: ${wrong.map((p) => p.join('→')).join('・')} ／ 宣言に無い: ${undeclared.map((d) => d.model).join('・')}`);
  const newBad = MIT_NEW_IDS.map((id) => byId.get(id)).filter((d) => !d || 'discontinued' in d || 'successorId' in d);
  check(`三菱の代替 ${MIT_NEW_IDS.length} 件は生産終了・後継の印を持たない（仕様ページで発売中）`,
    MIT_NEW_IDS.length > 0 && newBad.length === 0, newBad.map((d) => d?.model).join('・'));
  /*
   * 出典はメーカー公式だけ（D120）。三菱の全件で、型式と仕様の根拠が verified で、URL が三菱電機のサイトであることを見る。
   * 仕様の URL は形名ごとの仕様ページ（detail.page の id=spec）で、型式の URL とは別に持つ。
   */
  const MIT_SITE = 'https://www.mitsubishielectric.co.jp/fa/products/';
  const srcBad = mit.filter((d) => d.evidence?.model?.state !== 'verified' || !String(d.evidence.model.srcUrl).startsWith(MIT_SITE)
    || d.evidence?.specs?.state !== 'verified' || !String(d.evidence.specs.srcUrl).startsWith(`${MIT_SITE}faspec/detail.page?kisyu=/lvsw&formNm=`)
    || !String(d.evidence.specs.srcUrl).endsWith('&id=spec') || !d.evidence.specs.srcNote.includes(`${d.model} の仕様ページ`));
  check(`三菱の ${mit.length} 件は、型式と仕様の根拠が verified で、出典は三菱電機 FA のページ（仕様は形名ごとの仕様ページ）`,
    mit.length === MIT_OLD_IDS.length + MIT_NEW_IDS.length + MIT_SRK100_IDS.length && srcBad.length === 0, srcBad.map((d) => d.model).join('・'));
  // 生産終了の日付は表の値を note に書く（D120。専用のキーはまだ無い）
  const noDate = MIT_OLD_IDS.map((id) => byId.get(id)).filter((d) => !/受注終了日 \d{4}\/\d{2}\/\d{2}・生産終了日 \d{4}\/\d{2}\/\d{2}/.test(d?.note ?? ''));
  check(`三菱の旧形 ${MIT_OLD_IDS.length} 件の note に、表の受注終了日・生産終了日がある`, noDate.length === 0, noDate.map((d) => d?.model).join('・'));
}

{
  /*
   * 三菱 SR-K（D120 順番表40）。960701 p.3 の14行と、旧機種情報の電磁継電器の表の8行を書き写した `MIT_SRK` と照合する。
   * - 後継は旧機種情報の推奨代替品（あれば）か 960701 の SR-N で、どちらの場合も note に 960701 の代替機種の形名がある
   *   （旧機種情報の側を後継にした行で、960701 の対応が画面から消えないように）。
   * - 後継の連鎖（②の「後継品」の欄）の終わりは、生産終了の印を持たない SR-T。SR-N を後継にした CX の6件でも、
   *   SR-N の後継をたどって発売中の品に着く（着かなければ、買えない品だけを案内することになる）。
   * - 仕様の資料が無いので specs は空で、根拠は unverified。型式の根拠は 960701 の PDF（三菱電機のサイト）で verified。
   * - 生産中止の時期（1997年3月末日）と補用部品の年限は 960701 p.1 の値を note に書く。
   */
  const PDF = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/960701/960701.pdf';
  // 形名は、直後に英数字が続かないところまで照合する。includes の部分一致では「SR-N4」が「SR-N4CX」にも当たり、
  // CX の行と CX でない行の形名を取り違えても通ってしまう
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hasModel = (text, lead, model) => new RegExp(`${esc(lead)}${esc(model)}(?![A-Z0-9])`).test(text ?? '');
  const bad = MIT_SRK.filter((x) => {
    const r = byId.get(mitId(x.from));
    if (!r) return true;
    const chain = successorChain(r, byId);
    const end = chain.at(-1);
    return r.model !== x.from || r.maker !== '三菱電機' || r.discontinued !== true || r.modelScope !== 'series'
      || byId.get(r.successorId)?.model !== (x.t ?? x.n)
      || !hasModel(r.note, '代替機種は SR-N シリーズの ', x.n)
      || (x.t ? !hasModel(r.note, '推奨代替品は ', x.t) : !r.note.includes('旧機種情報の電磁継電器の表には端子カバー付（CX）の行が無い'))
      || !end || 'discontinued' in end || !/^SR[LD]*-T/.test(end.model)
      || Object.keys(r.specs ?? {}).length !== 0 || r.evidence?.specs?.state !== 'unverified' || r.evidence?.dims?.state !== 'unverified'
      || r.evidence?.model?.state !== 'verified' || r.evidence.model.srcUrl !== PDF
      || !r.evidence.model.srcNote.includes('生産中止機種 SR-K シリーズ') || !hasModel(r.evidence.model.srcNote, x.from.endsWith('CX') ? '端子カバー付 ' : 'SR-K シリーズ ', x.from)
      || !r.note.includes('1997年3月末日で生産中止') || !r.note.includes('2004年3月まで供給') || !r.note.includes('2002年3月まで供給');
  });
  check(`三菱 SR-K の ${MIT_SRK.length} 件（セールスとサービス 960701 p.3）は生産終了・シリーズ単位で、後継は旧機種情報の推奨代替品 ${MIT_SRK.filter((x) => x.t).length} 件・960701 の SR-N ${MIT_SRK.filter((x) => !x.t).length} 件、note に 960701 の代替機種と 1997年3月末日の生産中止・補用部品の年限があり、後継の連鎖は発売中の SR-T で終わり、仕様を持たない`,
    MIT_SRK.length === 14 && bad.length === 0, bad.map((x) => x.from).join('・'));
}

{
  /*
   * 三菱 SR-K10 系（911201）と SR-K の二種耐熱形・一種耐熱形 SR-80FK（990101）。D120 順番表41・42。
   * - SR-K10 系の後継は 911201 の代替品で、代替の SR-K100 系は発売中（生産終了・後継の印を持たない）。
   * - SR-K10 系の接点の定格は 911201 p.2 の旧い級（AC11級など）の表記で、SR-K100 系の仕様ページの今の級（AC-15級など）と
   *   同じ配列にしない。級の名前の違う表記を同じ定格とみなさないため（比べる値は表記どうし）。
   * - 二種耐熱形の後継は 990101 の新形（登録済みの SR-N の FN）で、連鎖の終わりは発売中の SR-T の FN。
   * - SR-80FK は後継を持たず、note に代替の形名 SR-N4FK と「２台使用」の注がある（2台での置き換えは設計に無い判断のため）。
   * - 生産中止の時期と出典の PDF は資料ごとに見る。二種耐熱形は資料に時期が無いので「読み取れない」と書いてあることを見る
   *   （時期を推測で埋めたら落ちる）。
   */
  const P911 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/911201/911201.pdf';
  const P990 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/990101/990101.pdf';
  const rating = (d) => JSON.stringify(d?.specs?.contactRating ?? null);
  const srk10Bad = srk10Pairs.filter(([from, to]) => {
    const o = byId.get(mitId(from));
    const s = byId.get(mitId(to));
    return !o || !s || o.model !== from || s.model !== to || o.maker !== '三菱電機' || s.maker !== '三菱電機'
      || o.discontinued !== true || o.successorId !== s.id || 'discontinued' in s || 'successorId' in s
      || o.evidence?.model?.srcUrl !== P911 || o.evidence?.specs?.srcUrl !== P911
      || o.evidence.model.state !== 'verified' || o.evidence.specs.state !== 'verified'
      || !o.note.includes('平成4年（1992年）3月で生産中止') || !o.note.includes(`推奨代替品は ${to}`)
      || !o.specs.contactRating?.some((l) => l.startsWith('AC11級')) || rating(o) === rating(s)
      || !s.specs.contactRating?.some((l) => l.startsWith('AC-15級')) || !s.note.includes('発売状況 発売中');
  });
  check(`三菱 SR-K10 系 ${srk10Pairs.length} 件（セールスとサービス 911201 p.1）は生産終了で、後継は表の代替品 SR-K100 系（発売中・印なし）。旧形の接点の定格は 911201 p.2 の旧い級の表記で、後継の仕様ページの級と同じものとしない`,
    srk10Pairs.length === 4 && srk10Bad.length === 0, srk10Bad.map(([from]) => from).join('・'));

  /*
   * 911201 p.2 新旧比較表の操作コイルの欄を、旧形と代替で書き写す（2026-12-28 に PDF のページの画像で読んだ）。
   * note の「新旧で同じ」「新旧で違う」が表の値と合っていることを見る。値が同じ SR-K10・SRLD-K10 に「違うので確かめる」と
   * 書いていた誤りがレビューで見つかったため。note から値を読まずに表を書き写すのは、note の値ごと書き違えたときにも落とすため。
   */
  const SRK10_COIL = {
    'SR-K10': { old: '入力 瞬時 50VA・常時 10VA、消費電力 3W', new: '入力 瞬時 50VA・常時 10VA、消費電力 3W' },
    'SRD-100': { old: '消費電力 14W', new: '消費電力 7W' },
    'SRL-K10': { old: '入力 投入 60VA・引外し 90VA', new: '入力 投入 100VA・引外し 90VA' },
    'SRLD-K10': { old: '入力 投入 90VA・引外し 100VA', new: '入力 投入 90VA・引外し 100VA' },
  };
  const coilBad = srk10Pairs.filter(([from, to]) => {
    const c = SRK10_COIL[from];
    const note = byId.get(mitId(from))?.note ?? '';
    if (!c) return true;
    return c.old === c.new
      ? !note.includes(`操作コイルは旧形・${to} とも ${c.old}（新旧で同じ）`) || note.includes('新旧で違う')
      : !note.includes(`操作コイルは旧形 ${c.old}・${to} ${c.new}（新旧で違うので、操作回路の容量を確かめる）`) || note.includes('新旧で同じ）');
  });
  const sameCount = Object.values(SRK10_COIL).filter((c) => c.old === c.new).length;
  check(`三菱 SR-K10 系 ${srk10Pairs.length} 件の note の操作コイルの値と「新旧で同じ／違う」は 911201 p.2 の表と合う（同じ ${sameCount} 件・違う ${srk10Pairs.length - sameCount} 件）`,
    Object.keys(SRK10_COIL).length === srk10Pairs.length && sameCount > 0 && sameCount < srk10Pairs.length && coilBad.length === 0,
    coilBad.map(([from]) => from).join('・'));

  const fnBad = fnPairs.filter(([from, to]) => {
    const o = byId.get(mitId(from));
    if (!o) return true;
    const end = successorChain(o, byId).at(-1);
    return o.model !== from || o.discontinued !== true || byId.get(o.successorId)?.model !== to
      || !end || 'discontinued' in end || !/^SR[LD]*-T\d+FN$/.test(end.model)
      || o.evidence?.model?.srcUrl !== P990 || o.evidence.model.state !== 'verified'
      || Object.keys(o.specs ?? {}).length !== 0 || o.evidence?.specs?.state !== 'unverified'
      || !o.note.includes('生産中止の時期・補用品の扱いはこの資料に書かれておらず、読み取れない');
  });
  check(`三菱 SR-K の二種耐熱形 ${fnPairs.length} 件（セールスとサービス 990101 p.1「５．」）は生産終了で、後継は表の新形 SR-N の FN、後継の連鎖は発売中の SR-T の FN で終わり、仕様を持たず、生産中止の時期は「読み取れない」と書く`,
    fnPairs.length === 4 && fnBad.length === 0, fnBad.map(([from]) => from).join('・'));

  const fk = byId.get(MIT_SR80FK_ID);
  check('三菱 SR-80FK（990101 p.1 4.2）は生産終了で後継を持たず、note に代替の SR-N4FK・「２台使用」の注・平成11年6月の生産中止があり、SR-N4FK は登録していない',
    !!fk && fk.model === 'SR-80FK' && fk.discontinued === true && !('successorId' in fk)
      && fk.note.includes('代替品（新形）は SR-N4FK') && fk.note.includes('SR-N4FK 形を２台使用して対応願います') && fk.note.includes('平成11年（1999年）6月で生産中止')
      && fk.evidence?.model?.srcUrl === P990 && fk.evidence?.specs?.srcUrl === P990
      && !all.some((d) => d.model === 'SR-N4FK'),
    JSON.stringify(fk && { successorId: fk.successorId, discontinued: fk.discontinued }));
}

/**
 * 接点の定格の行（062 の書き方と仕様ページの書き方の両方）を「欄 → A」に読む。欄は級・極（2極直列だけ印を付ける）・電圧。
 * 062 の（ ）の無い DC の値は単極として読む（根拠は下の SR-N8 系の検査）。「異電圧使用する場合」の行は仕様ページに対応する欄が
 * 無いので欄にせず `alt` で知らせる。読めない行は黙って飛ばさず `bad` に入れる（CLAUDE.md「書式違いは NG にする」）。
 * 最小適用負荷レベルは電流の定格ではないので読まない。
 */
function srk6RatingCells(lines) {
  const cells = new Map();
  const bad = [];
  let alt = false;
  for (const l of lines) {
    const ith = l.match(/^開放熱電流 ([\d.]+)A$/);
    if (ith) { cells.set('開放熱電流', Number(ith[1])); continue; }
    if (l.startsWith('最小適用負荷レベル ')) continue;
    const m = l.match(/^(AC|DC)-(\d+)級/);
    if (!m) { bad.push(l); continue; }
    if (l.includes('異電圧使用する場合')) { alt = true; continue; }
    const pole = l.includes('2極直列') ? '2極直列 ' : '';
    const vs = [...l.matchAll(/((?:AC|DC)\d+V) ([\d.]+)A/g)];
    if (vs.length === 0) { bad.push(l); continue; }
    for (const [, v, a] of vs) cells.set(`${m[1]}-${m[2]}級 ${pole}${v}`, Number(a));
  }
  return { cells, bad, alt };
}
/**
 * note に書く「後継（の連鎖の終わり）が旧形より小さい欄」と「比べられない欄」の文を、data の値から組み立てる。
 * 062 の比較相手は SR-N8 系で、後継（連鎖の終わり）の SR-T9 系と旧形を並べた公式の表は無い。data に登録した SR-T9 系の
 * 仕様ページの値と同じ電圧の欄だけを比べ、電圧の違う欄（062 の AC110V・AC220V と仕様ページの AC120V・AC240V）は比べない。
 * note を手で書いたまま data の値が直されたとき、文が古いまま残るのを落とすため、検査は同じ規則で組み立てた文と突き合わせる。
 */
function srk6SuccessorText(oldLines, succ, end, endLines) {
  const o = srk6RatingCells(oldLines);
  const s = srk6RatingCells(endLines);
  if (o.bad.length || s.bad.length || o.cells.size === 0 || s.cells.size === 0) return null;
  const smaller = [];
  const missing = [];
  for (const [k, a] of o.cells) {
    if (!s.cells.has(k)) { missing.push(k); continue; }
    if (s.cells.get(k) < a) smaller.push(`${k}（旧形 ${a}A・${end} ${s.cells.get(k)}A）`);
  }
  const label = succ === end ? `後継 ${end}` : `後継 ${succ} の連鎖先 ${end}`;
  let t = `${label}（発売中）の仕様ページの値（data の ${end} の接点の定格）と同じ電圧の欄どうしで比べると、`;
  t += smaller.length ? `${end} が旧形より小さい欄は ${smaller.join('、')}。${label} は旧形より小さい欄があるので、負荷電流を確かめる。`
    : `${end} が旧形より小さい欄は無い。`;
  t += `比べられない欄（${end} の仕様ページに同じ電圧の欄が無い）は ${missing.join('、')}。`;
  if (o.alt) t += `062 の「異電圧使用する場合」の値も、${end} の仕様ページに対応する欄が無いので比べられない。`;
  t += 'DC の欄は、062 の（ ）の無い値を単極として比べた（062 の代替品 SR-N8 系の（ ）の無い値が、data の SR-N8 系の仕様ページの単極の値と同じため）。';
  return t;
}

{
  /*
   * 三菱 SR-K6/K63 系（062。D120 順番表61）。`MIT_SRK6` と照合する。
   * - 後継は旧機種情報の推奨代替品（行がある SR-K6・K63）か 062 の代替品（CX・JH）。どちらの場合も note に 062 の代替品の
   *   形名がある（順番表40 と同じく、旧機種情報の側を後継にした行で 062 の対応が画面から消えないように）。
   * - 後継の連鎖の終わりは発売中の SR-T9 系（SR-N8 系を後継にした CX・JH でも、買える品に着く）。
   * - 接点の定格は 062 の表の値で、後継の仕様ページの定格と同じ配列にしない（062 は AC110V・AC220V、仕様ページは AC120V・AC240V の
   *   欄で、電圧の違う欄を同じ定格とみなさない）。開放熱電流は表の値と合う。
   * - 取付互換性「なし」と、表で裏塗りの無い欄（代替品が同等以上と言えない欄）が note にある。
   * - 受注の終わり（2011年9月末日）は 062 p.1 の値を note に書く。
   * - 後継（の連鎖の終わり）の SR-T9 系が旧形より小さい欄と、電圧が違って比べられない欄が note にある（`srk6SuccessorText`）。
   */
  const P062 = 'https://www.mitsubishielectric.co.jp/fa/document/sales/lvsw/062/062.pdf';
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 形名は直後に英数字が続かないところまで照合する（SR-N8 が SR-N8CX にも当たらないように。順番表40 の検査と同じ理由）
  const hasModel = (text, lead, model) => new RegExp(`${esc(lead)}${esc(model)}(?![A-Z0-9])`).test(text ?? '');
  const rating = (d) => JSON.stringify(d?.specs?.contactRating ?? null);
  const bad = MIT_SRK6.filter((x) => {
    const r = byId.get(mitId(x.from));
    if (!r) return true;
    const succ = byId.get(r.successorId);
    const end = successorChain(r, byId).at(-1);
    const n = byId.get(mitId(x.n));
    return r.model !== x.from || r.maker !== '三菱電機' || r.discontinued !== true || r.modelScope !== 'series'
      || succ?.model !== (x.t ?? x.n)
      || !hasModel(r.note, '表の代替品は ', x.n)
      || (x.t ? !hasModel(r.note, '推奨代替品は ', x.t) : !hasModel(r.note, '旧機種情報の電磁継電器の表には ', x.from))
      || !end || 'discontinued' in end || !/^SR-T9/.test(end.model)
      || !n || n.discontinued !== true
      || JSON.stringify(r.specs?.contactRating) !== JSON.stringify(x.rating)
      || !r.specs.contactRating.includes(`開放熱電流 ${x.ith[0]}A`) || !n.specs?.contactRating?.includes(`開放熱電流 ${x.ith[1]}A`)
      // シリーズ単位の理由は資料で言えることだけ：SR-K63 の補助接点構成は 062 の表で 3a3b の1通りなので「複数」と書かない
      || (x.from === 'SR-K63') === r.note.includes('補助接点構成が複数')
      || (x.from === 'SR-K63' && !r.note.includes('062 の表にも操作コイルの欄が無いので、コイル電圧が形名で決まらない'))
      || !r.note.includes(srk6SuccessorText(r.specs.contactRating, succ.model, end.model, end.specs?.contactRating ?? []))
      || rating(r) === rating(succ) || rating(r) === rating(n)
      || !r.note.includes(`062 p.${x.page} の表（${x.from} と ${x.n} の比較）で、取付互換性「なし」`)
      || !r.note.includes(`裏塗りの無い欄は ${x.weaker}。`)
      || !r.note.includes('2011年9月末日受注をもって生産終了')
      || r.evidence?.model?.state !== 'verified' || r.evidence.model.srcUrl !== P062 || !r.evidence.model.srcNote.includes(`p.${x.page}`)
      || r.evidence?.specs?.state !== 'verified' || r.evidence.specs.srcUrl !== P062 || !r.evidence.specs.srcNote.startsWith(`062 p.${x.page}`)
      || r.evidence?.dims?.state !== 'unverified';
  });
  check(`三菱 SR-K6/K63 系の ${MIT_SRK6.length} 件（セールスとサービス 062 p.2〜4）は生産終了・シリーズ単位で、後継は旧機種情報の推奨代替品 ${MIT_SRK6.filter((x) => x.t).length} 件・062 の代替品 ${MIT_SRK6.filter((x) => !x.t).length} 件、後継の連鎖は発売中の SR-T9 系で終わり、note に 062 の代替品・取付互換性「なし」・代替品が同等以上と言えない欄・2011年9月末日の受注終了があり、接点の定格は全行が 062 の表の書き写しと一致し（後継・代替品の仕様ページの定格と同じものとしない）、note の「連鎖の終わりの SR-T9 系が旧形より小さい欄」「比べられない欄」が data の値どうしを同じ電圧の欄で比べた結果と一致する`,
    MIT_SRK6.length === 4 && bad.length === 0, bad.map((x) => x.from).join('・'));
  // 小さい欄が実際にある組（SR-K6・K63 と SR-T9 など）が無くなると、「負荷電流を確かめる」の文の検査が空回りする
  const withSmaller = MIT_SRK6.filter((x) => byId.get(mitId(x.from))?.note.includes('は旧形より小さい欄があるので、負荷電流を確かめる。'));
  check(`三菱 SR-K6/K63 系のうち、連鎖の終わりの SR-T9 系が旧形より小さい欄を持つのは SR-K6・SR-K6CX・SR-K63 の3件（開放熱電流 16A→10A など）で、note に「負荷電流を確かめる」がある`,
    JSON.stringify(withSmaller.map((x) => x.from)) === JSON.stringify(['SR-K6', 'SR-K6CX', 'SR-K63']), withSmaller.map((x) => x.from).join('・'));
  const dcBad = Object.entries(SRK6_N8_DC).filter(([model, lines]) => {
    const d = byId.get(mitId(model));
    if (!d) return true;
    const want = srk6RatingCells(lines);
    const have = srk6RatingCells(d.specs?.contactRating ?? []);
    return want.bad.length > 0 || have.bad.length > 0 || want.cells.size === 0
      || [...want.cells].some(([k, a]) => have.cells.get(k) !== a);
  });
  check(`062 の代替品の列の DC の欄で（ ）の無い値は、data の SR-N8・SR-N8JH（仕様ページ）の単極の値と同じ（旧形の DC の欄を後継の単極の欄と比べる読みの根拠）`,
    dcBad.length === 0, dcBad.map(([m]) => m).join('・'));
}

{
  /*
   * 富士 HH63・HH64 と IDEC RH、富士 RN（D120 順番表18・追記2）。向きは2つ見る：宣言 → data と、data → 宣言
   * （富士の HH・RN で宣言に無い後継を足す・後継を付け替えると落ちる）。
   */
  const bad = hhPairs.filter(([from, to]) => {
    const o = byId.get(hhId(from));
    const s = byId.get(idecId(to));
    return !o || !s || o.model !== from || s.model !== to || o.discontinued !== true || o.successorId !== s.id
      || s.maker !== 'IDEC' || 'discontinued' in s || 'successorId' in s;
  });
  const idec = new Set(all.filter((d) => d.maker === 'IDEC').map((d) => d.id));
  const undeclared = all.filter((d) => idec.has(d.successorId) && !FUJI_HH_SUCCESSORS.includes(`${d.model}→${byId.get(d.successorId).model}`));
  check(`富士 HH63・HH64 の ${HH_IDS.length} 件は生産終了で、後継は Rep No.C22020 の一覧の IDEC の形式（宣言と両向きで一致。IDEC ${idec.size} 件は現行品）`,
    bad.length === 0 && undeclared.length === 0 && idec.size === IDEC_IDS.length,
    `食い違い: ${bad.map((p) => p.join('→')).join('・')} ／ 宣言に無い: ${undeclared.map((d) => d.model).join('・')}`);
  // 後継は条件を問わず候補に出る（gate）ので、コイルと接点が旧形と違う形式を後継に書くと、そのまま誤発注になる
  const differs = hhPairs.filter(([from, to]) => {
    const o = byId.get(hhId(from));
    const s = byId.get(idecId(to));
    return !o || !s || !sameCoil(o, s) || !contactsOf(o) || JSON.stringify(contactsOf(o)) !== JSON.stringify(contactsOf(s))
      || o.specs.coilVoltage !== from.split(' ')[1] || contactsOf(o).c !== Number(from[3]);
  });
  check('富士 HH63・HH64 と後継の IDEC RH は、コイルの表記と接点の構成（HH63 は 3c・HH64 は 4c）が同じ',
    differs.length === 0, differs.map((p) => p.join('→')).join('・'));
  const noNote = HH_IDS.map((id) => byId.get(id)).filter((d) => !d?.note.includes('後継は富士電機の生産終了品の資料が推奨する他社品')
    || !d.note.includes('Rep No.C22020') || !d.note.includes('ソケットも変わる'));
  check('富士 HH63・HH64 の note に、後継が富士の資料が推奨する他社品であること・資料番号・ソケットが変わることがある',
    noNote.length === 0, noNote.map((d) => d?.model).join('・'));

  const coils = { DB: 'DC12V', DE: 'DC24V', A1: 'AC100-120V', A2: 'AC200-240V' };
  const rnBad = rnPairs.filter(([from, to]) => {
    const d = byId.get(rnId(from));
    const k = contactsOf(d);
    return !d || d.model !== from || d.discontinued !== true || 'successorId' in d || !d.note.includes(`オムロンの ${to}。`)
      || d.specs.coilVoltage !== coils[from.slice(-2)] || !k || `${k.a}${k.b}${k.c}` !== `${from.slice(4, 6)}0`;
  });
  const rnInData = all.filter((d) => d.maker === '富士電機' && d.model.startsWith('RN') && !RN_AUX_IDS.includes(d.id));
  check(`富士 RN の ${RN_IDS.length} 件は生産終了で、後継を持たず、Rep No.C22021 の代替形名を note に持つ（形式の記号とコイル・接点の構成も一致。宣言に無い RN 0 件）`,
    rnBad.length === 0 && rnInData.length === RN_IDS.length, rnBad.map((p) => p.join('→')).join('・'));
  /*
   * 補助接点付の18件。補助接点の構成・主接点・コイルを形式の記号と照合する。補助接点を `contacts` に足した（4a+2a を 6a と書く）とき、
   * 補助接点の構成を取り違えたとき、外形を補助接点なしの値（奥行き 60mm）のまま写したときに、ここで止める。
   */
  const auxBad = rnAuxPairs.filter(([from, to]) => {
    const d = byId.get(rnId(from));
    const k = contactsOf(d);
    const x = auxOf(d);
    const plain = byId.get(rnId(from.slice(0, -2)));
    return !d || !plain || d.model !== from || d.discontinued !== true || 'successorId' in d || !d.note.includes(`オムロンの ${to}。`)
      || d.specs.coilVoltage !== coils[from.slice(7, 9)] || !k || `${k.a}${k.b}${k.c}` !== `${from.slice(4, 6)}0`
      || !x || `${x.a}${x.b}` !== from.slice(-2) || JSON.stringify(d.dims) !== '{"w":45,"h":62,"d":84}'
      || JSON.stringify(plain.dims) !== '{"w":45,"h":62,"d":60}'
      || JSON.stringify(d.specs.mountHolePatterns) !== JSON.stringify(plain.specs.mountHolePatterns)
      || JSON.stringify(d.specs.contactRating) !== JSON.stringify(plain.specs.contactRating);
  });
  const auxInData = all.filter((d) => 'aux' in (d.specs ?? {}));
  check(`富士 RN40 の補助接点付 ${RN_AUX_IDS.length} 件は生産終了で、後継を持たず代替形名を note に持ち、補助接点を主接点の数に足さず別の項目に持つ（形式の記号と一致。外形の奥行きは補助接点なしの 60mm でなく 84mm。宣言のほかに補助接点を持つリレー 0 件）`,
    RN_AUX_IDS.length === 18 && auxBad.length === 0 && auxInData.length === 18 && auxInData.every((d) => RN_AUX_IDS.includes(d.id)),
    auxBad.map((p) => p.join('→')).join('・'));
  // 出典はメーカー公式だけ（D120）。社名のドメインで固定する
  const FUJI = 'https://www.fujielectric.co.jp/';
  const IDEC = 'https://www.idec.com/';
  const srcBad = [...HH_IDS, ...IDEC_IDS, ...RN_IDS, ...RN_AUX_IDS].map((id) => byId.get(id)).filter((d) => !d
    || ['model', 'dims', 'specs'].some((k) => d.evidence?.[k]?.state !== 'verified'
      || !String(d.evidence[k].srcUrl).startsWith(d.maker === 'IDEC' ? IDEC : FUJI)));
  check('富士 HH・RN と IDEC RH の型式・外形・仕様の根拠は verified で、出典はそれぞれのメーカーの公式サイト',
    srcBad.length === 0, srcBad.map((d) => d?.model).join('・'));
}

{
  /*
   * 富士 HH22P・HH23P の鉄道車両向け特殊品（D120 順番表21）。取付の値（適用ソケット）を足すと、接点の材質（銀・金メッキ）や
   * 付属品の違う形式どうしが「判定条件がすべて一致」に出る。資料で確かめていない標準品のソケットを後から写したときに、ここで止める。
   */
  const bad = hh2Pairs.filter(({ from, to, same }) => {
    const d = byId.get(hh2Id(from));
    const k = contactsOf(d);
    const said = same ? `「置換え形式」は ${to}（` : `「置換え形式」は無しで、「代替候補形式」が ${to}（今の形式と仕様が異なる：`;
    return !d || d.model !== from || d.maker !== '富士電機' || d.discontinued !== true || 'successorId' in d || 'dims' in d
      || JSON.stringify(Object.keys(d.specs).sort()) !== JSON.stringify(['coilVoltage', 'contacts'])
      || !k || `${k.a}${k.b}${k.c}` !== `00${from[3]}` || d.specs.coilVoltage !== from.split(' ')[1]
      || !d.note.includes(said) || !d.note.includes('Rep No.C17001A') || !d.note.includes('生産中止時期 2018年3月末日')
      || ['model', 'specs'].some((e) => d.evidence?.[e]?.state !== 'verified'
        || d.evidence[e].srcUrl !== 'https://www.fujielectric.co.jp/fcs/pdf/discontinue/2017_AUG_C17001A.pdf');
  });
  const inData = all.filter((d) => d.maker === '富士電機' && d.model.startsWith('HH2'));
  check(`富士 HH22P・HH23P 特殊品の ${HH2_IDS.length} 件は生産終了で、後継・取付・外形を持たず、Rep No.C17001A の RL3600 の形式を「置換え形式」「代替候補形式」の別ごと note に持つ（形式の記号と接点・コイルも一致。宣言に無い HH2 0 件）`,
    HH2_IDS.length === 44 && bad.length === 0 && inData.length === HH2_IDS.length, bad.map((p) => p.from).join('・'));
}

{
  /*
   * パナソニック HC・HJ（D120。2018年9月末に全品種が受注終了で、代替商品は「なし」）。
   * カタログには適用ソケットの表があるが、`sockets` を持たせない。持たせると、同じソケットに差せる HC どうしが
   * 「判定条件がすべて一致」に出るが、どれも受注終了で買えず、上の段のカードにはコイルの極性（表示灯付・ダイオード付の直流）、
   * 接点の容量（5A と、密封形の 2A・ツインの 3A）、キープリレーかどうかの違いが出ない。後からソケットを足すときは、
   * その違いを見せる方法を先に決める。
   */
  const bad = PANA_IDS.filter((id) => {
    const d = byId.get(id);
    const model = id.slice('PANA-'.length);
    const s = d?.specs ?? {};
    const k = contactsOf(d);
    const coil = model.match(/-((?:AC|DC)\d+)V/)[1];
    // 資料の行見出しは 100/110V・110/120V・200/220V・220/240V。キープの交流だけ 100V
    const wide = { AC100: 'AC100/110V', AC120: 'AC110/120V', AC200: 'AC200/220V', AC240: 'AC220/240V', DC100: 'DC100/110V' };
    const wantCoil = model.startsWith('HC2K-AC') ? `${coil}V` : wide[coil] ?? `${coil}V`;
    // 極性が資料で読めるのは、直流の表示灯付・ダイオード付・キープ。HJ は品番ページに記載が無い
    const polar = model.startsWith('HC') && coil.startsWith('DC') && (/-H?L-/.test(model) || /-D(-F)?$/.test(model) || model.startsWith('HC2K'));
    return !d || d.model !== model || d.maker !== 'パナソニック' || d.discontinued !== true || 'successorId' in d
      || 'sockets' in s || 'mountHolePatterns' in s
      || !k || k.a || k.b || k.c !== Number(model[2]) || s.coilVoltage !== wantCoil || ('coilPolarity' in s) !== polar
      || (!Array.isArray(s.contactRating) || s.contactRating.length < 1) || !d.note.includes('受注終了：2018年9月末') || !d.note.includes('代替商品・代替品番は「なし」')
      || ['model', 'specs'].some((e) => d.evidence?.[e]?.state !== 'verified'
        || !/^https:\/\/(mediap\.industry\.panasonic\.eu|industry\.panasonic\.com)\//.test(d.evidence[e].srcUrl));
  });
  const inData = all.filter((d) => d.maker === 'パナソニック' && !PANA_PLUGIN_IDS.includes(d.id));
  check(`パナソニック HC・HJ の ${PANA_IDS.length} 件は受注終了で、後継と取付を持たず（候補 0 件）、代替なしを note に持つ（接点・コイル・極性の有無は型式の記号と一致。宣言に無いパナソニック 0 件）`,
    PANA_IDS.length === 330 && bad.length === 0 && inData.length === PANA_IDS.length, bad.slice(0, 10).join('・'));
}

{
  /*
   * パナソニック HL・HJ・HG・HP（D120）。`sockets` を持たせない理由は上の HC・HJ と同じ。
   * 値は資料（カタログの仕様の表・外形図・接続図）からの書き写しで、data からは作らない。
   */
  const rated = (...v) => v.map((x) => `${x}（抵抗負荷）`);
  const RATING = {
    // HL 2c の 250V AC は、カタログの容量の欄に無く、寿命の欄と品番ページの定格制御容量にある
    HL: { 1: rated('AC125V 15A', 'AC250V 10A'), 2: rated('AC125V 10A', 'AC250V 10A') },
    HJ: { 2: rated('AC250V 7A', 'DC30V 7A'), 4: rated('AC250V 5A', 'DC30V 5A') },
    HG: { 2: rated('AC250V 20A'), 3: rated('AC250V 20A'), 4: rated('AC250V 20A') },
    HP: { 2: rated('AC250V 10A'), 3: rated('AC250V 10A'), 4: rated('AC250V 10A') },
  };
  const DIMS = {
    HL: () => [20.8, 27.2, 41.75],
    HJ: (x) => [21.5, 28, x.button ? 43.8 : 40.8],
    HG: (x) => [{ 2: 34, 3: 50, 4: 68 }[x.pole], 36, 64.5],
    HP: (x) => [{ 2: 25, 3: 38, 4: 50 }[x.pole], 36, 51],
  };
  // (+)・(−) の端子番号。HP の極性の表は LED（直流 48V まで）のもので、ネオンランプ（100V 以上）の接続図に極性は無い
  const polarityOf = (x) => {
    if (!x.coil.startsWith('DC') || x.page) return undefined;
    const pin = x.s === 'HL' && x.lamp ? [8, 7]
      : x.s === 'HJ' && (x.lamp || x.diode) ? [14, 13]
        : x.s === 'HP' && x.lamp && Number(x.coil.match(/\d+/)[0]) <= 48 ? { 2: [7, 2], 3: [10, 2], 4: [10, 1] }[x.pole] : null;
    return pin ? `(+)(−) の表示あり（${pin[0]} が (+)、${pin[1]} が (−)）` : undefined;
  };
  // 「数字6桁＋英大文字」の品番（表示灯付の HL と HP 4c）は、verify-data の社内ロット番号の書式の検査に当たる。検査を緩めず、
  // 品番を note に書かない。出典の品番ページの URL（小文字）で1件ずつたどれる
  const lotLike = (no) => /\d{6,}[A-Z]/.test(no);
  const bad = PANA_PLUGIN.filter((x) => {
    const d = byId.get(`PANA-${x.model}`);
    const s = d?.specs ?? {};
    const dims = x.page ? undefined : DIMS[x.s](x);
    const end = x.s === 'HL' || x.s === 'HJ' ? '受注終了：2018年9月末' : x.page ? '受注終了：2008年5月31日' : '受注終了：2012年8月31日';
    const none = x.s === 'HL' || x.s === 'HJ' ? '代替商品・代替品番は「なし」' : '代替推奨品は「ございません」';
    return !d || d.model !== x.model || d.maker !== 'パナソニック' || d.series !== `${x.s}リレー` || d.discontinued !== true || 'successorId' in d
      || 'sockets' in s || 'mountHolePatterns' in s
      || JSON.stringify(s.contacts) !== JSON.stringify({ a: 0, b: 0, c: x.pole }) || s.coilVoltage !== x.coil
      || JSON.stringify(s.contactRating) !== JSON.stringify(RATING[x.s][x.pole]) || s.coilPolarity !== polarityOf(x)
      || JSON.stringify(d.dims && [d.dims.w, d.dims.h, d.dims.d]) !== JSON.stringify(dims)
      || d.note.includes('品番 ') === lotLike(x.partNo) || (!lotLike(x.partNo) && !d.note.includes(`（品番 ${x.partNo}）`)) || !d.note.includes(end) || !d.note.includes(none)
      || ['model', 'specs'].some((e) => d.evidence?.[e]?.state !== 'verified'
        || !(x.page ? d.evidence[e].srcUrl === `https://industry.panasonic.com/jp/ja/products/control/relay/general/number/${x.partNo.toLowerCase()}`
          : d.evidence[e].srcUrl.startsWith(`https://mediap.industry.panasonic.eu/assets/download-files/import/ds_${x.s.toLowerCase()}_en_discon`)));
  });
  const count = (s) => PANA_PLUGIN.filter((x) => x.s === s).length;
  const inData = all.filter((d) => d.maker === 'パナソニック' && !PANA_IDS.includes(d.id));
  check(`パナソニック HL ${count('HL')}・HJ ${count('HJ')}・HG ${count('HG')}・HP ${count('HP')} 件は受注終了で、後継と取付を持たず（候補 0 件）、接点・コイル・容量・極性・外形・品番（ロット番号の書式に当たる ${PANA_PLUGIN.filter((x) => lotLike(x.partNo)).length} 件は書かない）・受注終了日が資料の書き写しと一致する（宣言に無いパナソニック 0 件）`,
    count('HL') === 52 && count('HJ') === 167 && count('HG') === 48 && count('HP') === 87 && new Set(PANA_PLUGIN_IDS).size === 354
      && bad.length === 0 && inData.length === PANA_PLUGIN.length, bad.slice(0, 10).map((x) => x.model).join('・'));
}

/** 全型式で段を作る。例外（`todoOrder` の抜けなど）はここで1回だけ拾う */
let tiersError = '';
const tiersById = new Map(all.map((m) => {
  try { return [m.id, computeTiers(m, cat, {})]; } catch (e) {
    tiersError ||= `${m.model}: ${e.message}`;
    return [m.id, { successor: [], exact: [], classMatch: [], rework: [] }];
  }
}));
check(`全 ${all.length} 型式で、段が例外で止まらずに作れる`, all.length === WANT_IDS.length && !tiersError, tiersError);
const edges = { successor: [], exact: [], classMatch: [], rework: [] };
for (const m of all) for (const t of Object.keys(edges)) for (const c of tiersById.get(m.id)[t]) edges[t].push(`${m.model}→${c.model}`);

/**
 * 段の本数（実データ）。出るのは富士 HH と IDEC RH、富士 RN40 の補助接点なし → 補助接点付だけ：
 * - 後継 … HH63・HH64 の各形式 → IDEC RH（型式単位なのでカードになる）
 * - すべて一致 … 同じコイル・同じ極数の、標準形と表示灯付（HH63P と HH63P-L、RH3B-UW と RH3B-ULW など）。両向き
 * - すべて一致 … RN40 の補助接点なし → 主接点とコイルが同じ補助接点付（D120 追記21）。片向きだけ（補助接点を持つ基準機に、
 *   登録の無い型式は出さない）。補助接点付どうしは、主接点・コイル・補助接点がすべて同じ型式がほかに無いので出ない
 * HH と RH は適用ソケットに共通が無いので、後継のほかの組は出ない。RN は c 接点が無く、RN25 と RN40 は取付穴が違うので出ない。
 * 残りが 0 本になる理由：
 * - SH-4/G の 4a と 2a2b は、どちらも c 接点を持たず、互いの b・a をまかなえない（下の検査）
 * - MY4ZN DC24 はソケット形で、SH-4/G は取付穴形（取付の形が違う）
 * - SCH4XG と三菱の SR 系はシリーズ単位で、コアが基準にも候補にもしない（`computeCompatibles`・`tiersOf`）
 * - 富士 HH22P・HH23P の特殊品は取付の値を持たないので、コイルと接点が同じ形式どうしも出ない
 * - パナソニック HC・HJ・HL・HG・HP も取付の値を持たないので出ない（持たせない理由は上の検査）
 * - MM2XP-JE は取付と接点の値を持たないので、どの組でも候補の条件を満たさない（値が片方に無い組は出さない）
 * 型式が増えて本数が変わったら、この期待値を理由ごと直す。
 */
{
  // MM2XP-JE は取付と接点を持たないので、コイルの照合より前に落ちる。同じコイルの写しを相手にしても通らないことで、
  // 「コイルが違うから出ない」のではなく「値が無いから出ない」ことを確かめる
  const sameCoilTwin = { ...MY4ZN, id: 'T-AC220', specs: { ...MY4ZN.specs, coilVoltage: 'AC220V' } };
  const others = [...all.filter((d) => d !== MM2XP), sameCoilTwin];
  check('MM2XP-JE は、ほかのどの型式（コイル AC220V の写しを含む）とも、どちら向きにも候補にしない（取付・接点の値が無いため）',
    sameCoil(MM2XP, sameCoilTwin)
      && others.every((o) => !eligible(MM2XP, o) && !eligible(o, MM2XP) && cat.gate(MM2XP, o, {}) === false && cat.gate(o, MM2XP, {}) === false));
}

// 標準形と表示灯付の組は、宣言の形式から作る（AC240V は表示灯付が無いので組にならない）
const lampPairs = [...hhPairs.map(([from]) => from), ...hhPairs.map(([, to]) => to)]
  .filter((m) => /^HH6\dP-L |^RH\dB-ULW/.test(m))
  .map((m) => [m.replace('P-L ', 'P ').replace('-ULW', '-UW'), m]);
const wantExact = lampPairs.flatMap(([x, y]) => [`${x}→${y}`, `${y}→${x}`]);
const wantAux = rnAuxPairs.map(([from]) => `${from.slice(0, -2)}→${from}`);
const sameSet = (x, y) => JSON.stringify([...x].sort()) === JSON.stringify([...y].sort());
check(`実データの段は、後継 ${FUJI_HH_SUCCESSORS.length}本（富士 HH → IDEC RH）・すべて一致 ${wantExact.length + wantAux.length}本（標準形と表示灯付の組の両向き ${wantExact.length}本・RN40 の補助接点なし → 補助接点付 ${wantAux.length}本）・分類一致 0本・配線変更 0本`,
  wantExact.length === 24 && wantAux.length === 18 && sameSet(edges.successor, FUJI_HH_SUCCESSORS) && sameSet(edges.exact, [...wantExact, ...wantAux])
    && edges.classMatch.length === 0 && edges.rework.length === 0,
  Object.entries(edges).map(([k, v]) => `${k} ${v.length}（${v.join('・')}）`).join(' / '));

{
  /*
   * 補助接点（D120 追記21）。RN4040-DE（登録なし）・RN4040-DE20（2a）・RN4040-DE11（1a1b）は、主接点・コイル・取付が同じで
   * 補助接点だけが違う実データの組なので、出る・出ないは補助接点の条件だけによる。
   */
  const [plain, aux20, aux11] = ['RN4040-DE', 'RN4040-DE20', 'RN4040-DE11'].map((m) => byId.get(rnId(m)));
  const twin20 = { ...aux20, id: 'T-AUX20', model: 'T-AUX20' };
  const othersSame = [[aux20, plain], [aux20, aux11], [aux20, twin20]].every(([m, c]) => sameMounting(c, m) && sameCoil(c, m) && contactsCover(m, c));
  check('補助接点 2a を持つ RN4040-DE20 には、同じ 2a の写しだけが候補になり、1a1b の RN4040-DE11 も、補助接点の登録が無い RN4040-DE も出ない（ほかの条件はどれも同じ）',
    othersSame && cat.gate(twin20, aux20) === true && cat.gate(aux11, aux20) === false && cat.gate(plain, aux20) === false
      && tiersById.get(aux20.id).exact.length === 0 && tiersById.get(aux20.id).rework.length === 0);
  // 下の段（配線変更）も同じ条件を通る。主接点を 4c に変えた写しで、補助接点の違う型式・登録の無い型式が配線変更の段から漏れないことを見る
  const c4 = (d, id) => ({ ...d, id, model: id, specs: { ...d.specs, contacts: { a: 0, b: 0, c: 4 } } });
  loadDevices([...DATA, c4(aux20, 'T-4C-20'), c4(aux11, 'T-4C-11'), c4(plain, 'T-4C-NONE')]);
  let low;
  let lowPlain;
  try {
    low = computeTiers(store.byId.get(aux20.id), cat, {}).rework;
    lowPlain = computeTiers(store.byId.get(plain.id), cat, {}).rework;
  } finally { loadDevices(DATA); }
  check('写し：配線変更の段でも、補助接点 2a を持つ基準機には同じ 2a の写しだけが出る。登録の無い基準機には3つとも出て、補助接点付の2つは確認項目の補助接点が「未登録・現物で確認」、両方に登録の無い写しにはその行が無い',
    low.map((c) => c.id).join() === 'T-4C-20' && low[0].checks.find((r) => r.key === 'aux')?.state === 'same'
      && lowPlain.map((c) => `${c.id}:${c.checks.find((r) => r.key === 'aux')?.state}`).join() === 'T-4C-20:missing,T-4C-11:missing,T-4C-NONE:undefined',
    `${low.map((c) => c.id).join('・')} ／ ${lowPlain.map((c) => c.id).join('・')}`);

  const bad = (aux) => ({ ...aux20, id: 'T-BADAUX', specs: { ...aux20.specs, aux } });
  check('補助接点の数が欠けた・0 だけの・整数でない基準機は「登録なし」とみなさず、補助接点の条件を通さない（欠けを 0 で補わない）',
    [{ a: 2 }, { a: 0, b: 0 }, { a: 2, b: '0' }, '2a'].every((v) => auxOf(bad(v)) === null && !auxCovers(bad(v), aux20) && !auxCovers(bad(v), plain) && !auxCovers(aux20, bad(v))));

  // 実際のカードの HTML で見る（枠を返しても画面に出なければ意味が無いため）
  const cards = RN_IDS.map((id) => byId.get(id)).filter((d) => d.model.startsWith('RN40'))
    .flatMap((m) => tiersById.get(m.id).exact.map((c) => ({ m, c, html: candidateCard(cat, m, c, 0) })));
  const unread = cards.filter(({ c, html }) => !html.includes(`今の機器：登録なし ／ 候補：${c.model.slice(-2).replace(/^20$/, '2a').replace(/^11$/, '1a1b').replace(/^02$/, '2b')}。`)
    || !html.includes('? 補助接点') || !html.includes('奥行き +24mm') || html.includes('補助接点なし。') || html.includes('✓ 補助接点'));
  check(`RN40 の補助接点なし 6件に出る補助接点付のカード ${cards.length} 枚はすべて、補助接点が「今の機器：登録なし ／ 候補：2a（1a1b・2b）」と読め、一致の印を付けず、奥行きの差 +24mm が出る`,
    cards.length === 18 && unread.length === 0, unread.slice(0, 2).map((x) => `${x.c.model}: ${x.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)}`).join(' | '));
  const hh = tiersById.get(hhId('HH63P DC24V')).exact[0];
  check('どちらにも補助接点の登録が無い組（HH63P と HH63P-L）のカードには、補助接点の枠もバッジも出さない',
    !!hh && cat.detailPanels(byId.get(hhId('HH63P DC24V')), hh).length === 0 && !candidateCard(cat, byId.get(hhId('HH63P DC24V')), hh, 0).includes('補助接点'));

  const shownAux = (d) => cat.summary(d).find((r) => r.label === '補助接点')?.value;
  check('②の補助接点の欄は、登録のある型式で「2a」「1a1b」「2b」、項目の無い型式は「登録なし」（「なし」と言い切らない）',
    shownAux(aux20) === '2a' && shownAux(aux11) === '1a1b' && formatAux({ a: 0, b: 2 }) === '2b' && shownAux(plain) === '登録なし' && shownAux(MY4ZN) === '登録なし' && formatAux({ a: 2 }) === '―');
  check('0件の説明は、補助接点を持つ基準機でだけ「同じ構成の補助接点が登録された型式だけに絞っている」ことを言う',
    cat.emptyNote(aux20).includes('補助接点（2a）付き') && cat.emptyNote(aux20).includes('同じ構成の補助接点') && !cat.emptyNote(plain).includes('補助接点'),
    cat.emptyNote(aux20));
}

{
  const f1 = contactsCover(SH_4A, SH_2A2B);
  const f2 = contactsCover(SH_2A2B, SH_4A);
  check('基準 SH-4/G 4a に候補 2a2b はまかなえない（max(0,4−2)+max(0,0−2)=2 ＞ 候補c 0）',
    f1 === false, `contactsCover=${f1}`);
  check('基準 SH-4/G 2a2b に候補 4a はまかなえない（max(0,2−4)+max(0,2−0)=2 ＞ 候補c 0）',
    f2 === false, `contactsCover=${f2}`);
  const shown = (m, c) => Object.values(tiersById.get(m.id)).flat().some((x) => x.id === c.id);
  check('SH-4/G の 4a と 2a2b は、互いのどの段にも出ない（取付とコイルは同じでも、接点がまかなえない）',
    sameMounting(SH_4A, SH_2A2B) && sameCoil(SH_4A, SH_2A2B) && !shown(SH_4A, SH_2A2B) && !shown(SH_2A2B, SH_4A)
      && cat.gate(SH_2A2B, SH_4A, {}) === false && cat.gate(SH_4A, SH_2A2B, {}) === false);
}

{
  // 後継（D110 7-1・7-2 の取付穴の確認項目）
  check('SH-4/G 2件の後継（successorId）は SCH4XG（シリーズ単位）で、2件とも生産終了',
    SH_4A.successorId === SCH4XG.id && SH_2A2B.successorId === SCH4XG.id && isSeriesScope(SCH4XG)
      && SH_4A.discontinued === true && SH_2A2B.discontinued === true && !SCH4XG.discontinued);
  const chains = [SH_4A, SH_2A2B].map((d) => successorChain(d, store.byId).map((x) => x.id));
  check('SH-4/G 2件の後継の連鎖（②の「後継品」の欄）は SCH4XG の1件',
    chains.every((c) => JSON.stringify(c) === JSON.stringify([SCH4XG.id])), JSON.stringify(chains));
  check('後継のカードで比べる行（onSuccessor）は取付穴のパターンだけ（D110 7-2）',
    JSON.stringify(cat.checkDefs.filter((d) => d.onSuccessor === true).map((d) => d.key)) === JSON.stringify(['mountHolePatterns']));

  /*
   * 後継のカードの中身。コアの `computeCompatibles` はシリーズ単位を候補にしないので、実際の③には SCH4XG のカードが出ない
   * （下の検査）。ここでは、後継のカードを作る経路（`tiersOf` の後継の段）に SCH4XG の候補を渡し、カードに付く確認項目と
   * やることを見る。シリーズ単位の候補を候補の列に載せるかはコアの判断で、このカテゴリでは変えない。
   */
  const succList = [{ ...SCH4XG, isSuccessor: true, sameMaker: true, mountingMatch: null, holeMatch: null, dimsTrustworthy: false, diff: null }];
  const cards = [SH_4A, SH_2A2B].map((m) => tiersOf(succList, m, cat, {}).successor[0]);
  const ok = cards.every((card) => card?.checks?.length === 1 && card.checks[0].key === 'mountHolePatterns'
    && card.checks[0].state === 'field' && card.checks[0].cand === '35×60、34×(48〜)52'
    && card.guide?.todos.includes('今の取付穴が 35×60 か 34×(48〜)52 かを確かめる'));
  check('SH-4/G 2件の後継 SCH4XG のカードには、取付穴のパターンが「現場で確認」で、やることに「今の取付穴が 35×60 か 34×(48〜)52 かを確かめる」が付く',
    ok, cards.map((c) => (c ? `${(c.checks ?? []).map((r) => `${r.key}:${r.state}:${r.cand}`).join('・')} ／ ${c.guide?.todos.join(' ／ ')}` : 'カードなし')).join(' | '));
  check('ただし実際の③（computeTiers）には、シリーズ単位の後継 SCH4XG のカードは出ない（コアの computeCompatibles がシリーズ単位を候補にしないため。注意は下の問いが言う。7-3）',
    [SH_4A, SH_2A2B].every((m) => tiersById.get(m.id).successor.length === 0));
  // 問いの文はデータから作る（7-3）。期待値もデータから組み、型式名・パターンを検査に書き写さない
  const want = [
    '今使っている接点（a・b・c）の数と、その端子番号',
    `今の取付穴が、後継 ${SCH4XG.model} の取付穴（${SCH4XG.specs.mountHolePatterns.join('・')}）のどれかか`,
    `後継 ${SCH4XG.model} はコイルに＋・−がある。付け替えるときに配線の向きを確かめる`,
  ];
  const got = [SH_4A, SH_2A2B].map((m) => cat.fieldQuestions(m));
  check(`SH-4/G 2件の③の問いは3つ：接点の数と端子番号・後継の取付穴（30×48 が後継に無い）・後継のコイルの＋・−（SH-4/G は極性が未登録）`,
    got.every((q) => JSON.stringify(q) === JSON.stringify(want)) && want[1].includes('35×60・34×(48〜)52'),
    JSON.stringify(got));
  check('後継がシリーズ単位でない型式（MY4ZN DC24）の問いは、接点の数と端子番号の1つだけ',
    JSON.stringify(cat.fieldQuestions(MY4ZN)) === JSON.stringify([want[0]]), JSON.stringify(cat.fieldQuestions(MY4ZN)));
  // 条件が外れたら出ないこと。基準機の取付穴が後継に全部含まれる・基準機に極性がある写しでは、後継の問いを作らない
  const covered = { ...SH_2A2B, id: 'T-COVERED', specs: { ...SH_2A2B.specs, mountHolePatterns: ['35×60'], coilPolarity: '(+)(−) の表示あり' } };
  check('写し：取付穴が後継に全部含まれ、極性が登録された基準機には、後継の取付穴・極性の問いを出さない',
    JSON.stringify(cat.fieldQuestions(covered)) === JSON.stringify([want[0]]), JSON.stringify(cat.fieldQuestions(covered)));
}

{
  // 取付の形（D110 7-2 の1）。MY4ZN（ソケット形）と SH-4/G（取付穴形）はコイルが同じで、MY4ZN の 4c は SH-4/G の接点をまかなえる。
  // 取付の形だけが違う組なので、出ないのは取付の形の条件による
  check('ソケット形の MY4ZN DC24 と取付穴形の SH-4/G は、コイルが同じで接点もまかなえるが、取付の形が違うので互いの候補にしない',
    sameCoil(MY4ZN, SH_2A2B) && contactsCover(SH_2A2B, MY4ZN)
      && !sameMounting(MY4ZN, SH_2A2B) && !sameMounting(SH_2A2B, MY4ZN)
      && !eligible(MY4ZN, SH_2A2B) && !eligible(SH_2A2B, MY4ZN) && !eligible(MY4ZN, SH_4A)
      && cat.gate(MY4ZN, SH_2A2B, {}) === false && cat.gate(SH_2A2B, MY4ZN, {}) === false);
  const both = { ...MY4ZN, id: 'T-BOTH', specs: { ...MY4ZN.specs, mountHolePatterns: ['35×60'] } };
  check('写し：適用ソケットと取付穴の両方を持つレコードは、どちらの形の相手とも取付が同じとみなさない（混在は不可）',
    !sameMounting(both, MY4ZN) && !sameMounting(both, SH_2A2B) && !sameMounting(MY4ZN, both));
  const noMount = { ...SH_2A2B, id: 'T-NOMOUNT', specs: { ...SH_2A2B.specs } };
  delete noMount.specs.mountHolePatterns;
  check('写し：取付の値が片方に無い組は、取付が同じとみなさない', !sameMounting(noMount, SH_2A2B) && !sameMounting(SH_2A2B, noMount));
  const otherHoles = { ...SH_2A2B, id: 'T-HOLES', specs: { ...SH_2A2B.specs, mountHolePatterns: ['40×70'] } };
  check('写し：取付穴のパターンに共通が無い組は、取付が同じとみなさない', !sameMounting(otherHoles, SH_2A2B));
  const otherSocket = { ...MY4ZN, id: 'T-SOCKET', specs: { ...MY4ZN.specs, sockets: ['PYF08A'] } };
  check('写し：適用ソケットに共通が無い組は、取付が同じとみなさない', !sameMounting(otherSocket, MY4ZN));
}

{
  // コイル（D110 7-2 の2）。実データにはコイルだけが違う組が無いので、実データの SH-4/G 2a2b を写し、コイルだけを変えて gate に直接渡す
  const ac = { ...SH_2A2B, id: 'T-AC100', specs: { ...SH_2A2B.specs, coilVoltage: 'AC100V' } };
  const dc48 = { ...SH_2A2B, id: 'T-DC48', specs: { ...SH_2A2B.specs, coilVoltage: 'DC48V' } };
  const none = { ...SH_2A2B, id: 'T-NOCOIL', specs: { ...SH_2A2B.specs } };
  delete none.specs.coilVoltage;
  const twin = { ...SH_2A2B, id: 'T-TWIN' };
  check('写し：取付・コイル・接点の構成がすべて同じ写しは gate を通る（下の3件と比べるための対照）', cat.gate(twin, SH_2A2B, {}) === true);
  check('写し：コイルの交流・直流が違う組（AC100V と DC24V）は、gate を通らず候補にしない',
    cat.gate(ac, SH_2A2B, {}) === false && cat.gate(SH_2A2B, ac, {}) === false && !eligible(ac, SH_2A2B));
  check('写し：コイルの定格電圧が違う組（DC48V と DC24V）は、gate を通らず候補にしない',
    cat.gate(dc48, SH_2A2B, {}) === false && !eligible(dc48, SH_2A2B));
  check('写し：コイルが片方に無い組は、gate を通らず候補にしない（値の不在を同じとみなさない）',
    cat.gate(none, SH_2A2B, {}) === false && cat.gate(SH_2A2B, none, {}) === false);
}

{
  // 接点のまかなえる式の境界（D110 7-2 の3）。基準は実データの SH-4/G 2a2b
  const k = (a, b, c) => ({ specs: { contacts: { a, b, c } } });
  const cases = [
    ['候補 4c は通る（2+2=4 ≤ 4）', k(0, 0, 4), true],
    ['候補 3c は通らない（2+2=4 ＞ 3）', k(0, 0, 3), false],
    ['候補 2c は通らない（2+2=4 ＞ 2）', k(0, 0, 2), false],
    ['候補 1a3c は通る（1+2=3 ≤ 3）', k(1, 0, 3), true],
    ['候補 2a2b は通る（0+0=0 ≤ 0）', k(2, 2, 0), true],
    ['候補 4a は通らない（0+2=2 ＞ 0）', k(4, 0, 0), false],
  ];
  const got = cases.map(([label, cand, want]) => [label, contactsCover(SH_2A2B, cand), want]);
  // 基準の c 接点は候補の c でしか代えない（7-3）。基準は実データの MY4ZN DC24（4c）
  const cCases = [
    ['候補 4a は通らない（0+0+4=4 ＞ 0。a では切換の NC 側が作れない）', k(4, 0, 0), false],
    ['候補 2a2b は通らない（0+0+4=4 ＞ 0）', k(2, 2, 0), false],
    ['候補 4c は通る（0+0+4=4 ≤ 4）', k(0, 0, 4), true],
    ['候補 3c は通らない（0+0+4=4 ＞ 3）', k(0, 0, 3), false],
  ];
  const gotC = cCases.map(([label, cand, want]) => [label, contactsCover(MY4ZN, cand), want]);
  check(`基準 4c（MY4ZN DC24）に対する接点の式の境界（${cCases.map((c) => c[0]).join('／')}）`,
    gotC.every(([, g, w]) => g === w), gotC.filter(([, g, w]) => g !== w).map(([l, g]) => `${l}: ${g}`).join('・'));
  check(`基準 2a2b に対する接点の式の境界（${cases.map((c) => c[0]).join('／')}）`,
    got.every(([, g, w]) => g === w), got.filter(([, g, w]) => g !== w).map(([l, g]) => `${l}: ${g}`).join('・'));
  const missingB = { specs: { contacts: { a: 0, c: 4 } } };
  check('接点の数が1つでも欠けた（b が無い）レコードは、まかなえるとみなさない（欠けを 0 で補わない）',
    contactsCover(SH_2A2B, missingB) === false && contactsCover(missingB, SH_2A2B) === false);
}

/**
 * 段の組み立てと並び。実データにまかなえる組が無いので、写したレコードを一時的に登録に足す。
 * - T-FUJI-4C … SH-4/G 2a2b を写し、接点を 4c にしたもの（同じメーカー）
 * - T-OMRON-HOLE … MY4ZN DC24 を写し、取付をソケットから SH-4/G の取付穴 35×60 に変えたもの（別メーカー）
 * - T-FUJI-2A2B … SH-4/G 2a2b を写しただけのもの（上の段に出るはずのもの）
 * 別メーカーの写しを先に登録し、同じメーカーが先に並ぶ（登録順ではなく）ことを見る。
 */
{
  const omronHole = { ...MY4ZN, id: 'T-OMRON-HOLE', model: 'T-OMRON-HOLE', specs: { ...MY4ZN.specs, mountHolePatterns: ['35×60'] } };
  delete omronHole.specs.sockets;
  const fuji4c = { ...SH_2A2B, id: 'T-FUJI-4C', model: 'T-FUJI-4C', specs: { ...SH_2A2B.specs, contacts: { a: 0, b: 0, c: 4 } } };
  const fujiTwin = { ...SH_2A2B, id: 'T-FUJI-2A2B', model: 'T-FUJI-2A2B' };
  delete fujiTwin.successorId;
  let t = null;
  let err = '';
  loadDevices([...DATA, omronHole, fuji4c, fujiTwin]);
  try {
    t = computeTiers(store.byId.get(SH_2A2B.id), cat, {});
  } catch (e) { err = e.message; } finally {
    loadDevices(DATA);
  }
  check('写し：基準 SH-4/G 2a2b で、接点の構成まで同じ写しは「判定条件がすべて一致」に出る',
    !!t && t.exact.map((c) => c.id).join() === 'T-FUJI-2A2B', err || (t ? `すべて一致 ${t.exact.map((c) => c.id).join('・')}` : ''));
  check('写し：まかなえるが構成が違う写し（4c）は「配線変更」（rework）の段に出て、同じメーカーの T-FUJI-4C が別メーカーの T-OMRON-HOLE より先（登録は後）',
    !!t && t.rework.map((c) => c.id).join() === 'T-FUJI-4C,T-OMRON-HOLE' && t.classMatch.length === 0,
    t ? `配線変更 ${t.rework.map((c) => c.id).join('・')} ／ 分類一致 ${t.classMatch.map((c) => c.id).join('・')}` : err);
  const fujiCard = t?.rework.find((c) => c.id === 'T-FUJI-4C');
  check('写し：その段のカードのやることの先頭に「配線を変える（候補は 4c）。基準の c 接点は候補の c 接点へ、足りない a・b は残りの c 接点の NO 側・NC 側へ…」が出る（式と同じ向き）',
    !!fujiCard && /^配線を変える（候補は 4c）。基準の c 接点は候補の c 接点へ、足りない a 接点・b 接点は候補の残りの c 接点の NO 側・NC 側へつなぎ、端子番号で確かめる$/.test(fujiCard.guide.todos[0] || ''),
    fujiCard ? fujiCard.guide.todos.join(' ／ ') : '');
  const omronCard = t?.rework.find((c) => c.id === 'T-OMRON-HOLE');
  const st = (card, key) => card?.checks.find((r) => r.key === key)?.state;
  check('写し：別メーカーのカードでは、接点の定格が「違う」（表記どうしで比べる）、取付穴が「現場で確認」、極性・外形が「未登録」',
    !!omronCard && st(omronCard, 'contacts') === 'differs' && st(omronCard, 'contactRating') === 'differs'
      && st(omronCard, 'mountHolePatterns') === 'field' && st(omronCard, 'coilPolarity') === 'missing' && st(omronCard, 'dims') === 'missing',
    omronCard ? omronCard.checks.map((r) => `${r.key}:${r.state}`).join('・') : '');
  check('写し：そのカードのやることは、配線 → 定格 → 取付穴 → 別メーカー → 未登録の行の順',
    !!omronCard && omronCard.guide.todos.length === 5
      && omronCard.guide.todos[0].startsWith('配線を変える') && omronCard.guide.todos[1].includes('接点の定格に収まるか')
      && omronCard.guide.todos[2] === '今の取付穴が 35×60 かを確かめる' && omronCard.guide.todos[3].startsWith('別メーカーのため')
      && omronCard.guide.todos[4] === '登録の無い項目が 2 件ある（コイルの極性・外形）。詳細で確認',
    omronCard ? omronCard.guide.todos.join(' ／ ') : '');
}

{
  // 極性（D110 7-2）。片方でも極性があれば向きの確認を出す。実データで極性を持つのはシリーズ単位の SCH4XG だけ
  const polar = { ...SH_2A2B, id: 'T-POLAR', specs: { ...SH_2A2B.specs, coilPolarity: SCH4XG.specs.coilPolarity } };
  const rows = checkRows(cat, SH_2A2B, polar);
  const row = rows.find((r) => r.key === 'coilPolarity');
  check('写し：極性が片方にだけある組は、コイルの極性が「未登録・現物で確認」で、文に「＋・−」の向きの確認がある',
    row?.state === 'missing' && row.note.includes('＋・−') && row.note.includes('向き'), row ? `${row.state} ${row.note}` : '行が無い');
}

{
  const ls = cat.checkDefs.find((d) => d.key === 'mountHolePatterns');
  check('ソケット形どうしの組には取付穴のパターンの行を出さない（applies）',
    ls.applies(MY4ZN, MY4ZN) === false && ls.applies(SH_2A2B, SH_4A) === true);
  const note = cat.emptyNote(SH_4A);
  check('0件の説明は、このカテゴリが候補にする条件（取付の形・コイル・接点）だけを言う',
    ['取付の形', 'コイル', '接点'].every((w) => note.includes(w)) && !/定格使用電流|出力|検出|容量|シリーズ単位/.test(note), note);
  const seriesNote = cat.emptyNote(SCH4XG);
  check('シリーズ単位の基準機（SCH4XG）の0件の説明は、条件ではなく「シリーズ単位なので基準にしていない」ことを言う',
    seriesNote.includes('シリーズ単位') && seriesNote.includes('基準にしていません') && !seriesNote.includes('取付の形'), seriesNote);
  /*
   * 三菱の旧形はシリーズ単位どうしの後継（SR-N4 → SR-T5）。③は候補0件で、0件の説明はシリーズ単位の文になる。
   * 問いは接点の数と端子番号の1つだけ（旧形も代替も取付穴・極性を持たないので、後継の取付穴・極性の問いは作れない）。
   */
  const srn4 = byId.get('MIT-SRN4');
  const t = tiersById.get('MIT-SRN4');
  const qs = srn4 ? cat.fieldQuestions(srn4) : [];
  check('三菱 SR-N4（シリーズ単位・後継 SR-T5）の③は全段0件、0件の説明はシリーズ単位の文、問いは接点の数と端子番号の1つだけ',
    !!srn4 && byId.get(srn4.successorId)?.model === 'SR-T5' && !!t && Object.values(t).every((v) => v.length === 0)
      && cat.emptyNote(srn4) === seriesNote && qs.length === 1 && qs[0] === '今使っている接点（a・b・c）の数と、その端子番号',
    `問い: ${qs.join(' ／ ')}`);
}

{
  // 接点の表示は、3つの数がそろっているときだけ（値の不在を 0 で補って「4a」と見せない）
  check('接点の表示：3つの数がそろえば「4a」「2a2b」「4c」、1つでも欠けたら「―」',
    formatContacts({ a: 4, b: 0, c: 0 }) === '4a' && formatContacts({ a: 2, b: 2, c: 0 }) === '2a2b' && formatContacts({ a: 0, b: 0, c: 4 }) === '4c'
      && formatContacts({ a: 4 }) === '―' && formatContacts({ a: 4, b: 0 }) === '―' && formatContacts(undefined) === '―'
      && formatContacts({ a: 4, b: '0', c: 0 }) === '―',
    `{a:4} → ${formatContacts({ a: 4 })}`);
}

{
  /*
   * カードのバッジ（`enrich`）。このカテゴリは `mounting` を持たないので、コアの既定（`a.mounting === 基準の mounting`）の
   * ままだと undefined どうしで「✓ 取付方式」になる。取付の値が片方に無い組では null（「?」）、比べた組では比べた結果。
   */
  const noMount = { ...SH_2A2B, id: 'T-NOMOUNT2', specs: { ...SH_2A2B.specs } };
  delete noMount.specs.mountHolePatterns;
  const otherSocket = { ...MY4ZN, id: 'T-SOCKET2', specs: { ...MY4ZN.specs, sockets: ['PYF08A'] } };
  const e1 = cat.enrich(noMount, SH_2A2B, {});
  const e2 = cat.enrich(SH_4A, SH_2A2B, {});
  const e3 = cat.enrich(otherSocket, MY4ZN, {});
  const e4 = cat.enrich(MY4ZN, SH_2A2B, {});
  check('バッジ：取付の値が片方に無ければ取付方式は null（「✓ 取付方式」にしない）、取付穴形どうしで共通があれば true、ソケット形どうしで共通が無ければ false、ソケット形と取付穴形は false',
    noMount.mounting === undefined && SH_2A2B.mounting === undefined
      && e1.mountingMatch === null && e2.mountingMatch === true && e3.mountingMatch === false && e4.mountingMatch === false,
    JSON.stringify({ e1, e2, e3, e4 }));
  check('バッジ：取付穴のバッジはソケット形の組では null（「取付穴一致」と言わない）、取付穴形どうしでは比べた結果',
    e3.holeMatch === null && e4.holeMatch === null && e2.holeMatch === true, JSON.stringify({ e2, e3, e4 }));
}

console.log('');
if (failures.length) {
  console.error(`リレーの検査失敗: ${failures.length} / ${n} 項目 NG`);
  process.exit(1);
}
console.log(`リレーの検査成功: ${n} / ${n} 項目すべて PASS`);
