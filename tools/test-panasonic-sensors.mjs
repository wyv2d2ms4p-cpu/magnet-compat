/**
 * パナソニックの受注終了品（光電センサ・近接センサ）の旧形と代替の検査（D120 順番表15・57・58）。
 *
 * 公式の「受注終了品」の PDF（completion_<年>.pdf）の表の対応（対象型式名→代替型式名）と、PDF に載らない古い終了品の
 * 受注終了品の検索の対応（品番→代替品番。順番表58）を、ここに書き写して data と両向きで突き合わせる。
 * data から作らずここに書くのは、data の `successorId` を書き換えたとき・表に無い対応を足したときに、
 * 表との食い違いとして落とすため（`tools/test-relay.mjs` の `MIT_SR_SUCCESSORS` と同じ考え）。
 *
 * もう1つ守るのは候補の出方。表には、ケーブル長・コネクタ・反射ミラーの有無だけが違う形が1件ずつ載っている。
 * 全部に互換系列（`compatKey`・`compatGroup`）を持たせると、他社の型式の候補が、受注終了の形とケーブル違いの形で埋まる。
 * そのため旧形は系列を持たず（候補は後継の1件だけ、他の型式の候補には出ない）、代替は標準の形だけが系列を持つ。
 *
 *   node tools/test-panasonic-sensors.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import '../src/categories/sensors.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CATEGORIES = ['photo', 'proximity'];
const records = CATEGORIES.flatMap((c) => JSON.parse(readFileSync(join(ROOT, 'data', `${c}.json`), 'utf8')));
loadDevices(records);

const failures = [];
let n = 0;
function check(name, cond, detail) {
  n++;
  if (cond) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else { failures.push(name); console.log(`  ${String(n).padStart(2)}. NG  ${name}${detail ? ` — ${detail}` : ''}`); }
}

/**
 * 受注終了品の表の対応（2018・2020〜2024 は 2026-12-18、2017 は 2026-12-19 に読んだ）。キーは PDF の年、値は `対象型式名→代替型式名`（表の順）。
 * 2018 の MQ-W は代替が2形名ある行で、既設品に近い方だけを後継にする（D120 追記1）。もう一方は `OTHER_ALT` で note を見る。
 * MQ-W3A・W3AR・WN3A は、もう一方の CX-443 も受注終了品なので CX-441 にした（D120 追記27）。
 */
const TABLE = {
  2017: [
    'PM-F24→PM-F25', 'PM-F24P→PM-F25-P', 'PM-F24-R→PM-F25-R', 'PM-K24→PM-K25', 'PM-K24P→PM-K25-P',
    'PM-K24-R→PM-K25-R', 'PM-L24→PM-L25', 'PM-L24P→PM-L25-P', 'PM-L24-R→PM-L25-R', 'PM-R24→PM-R25',
    'PM-R24P→PM-R25-P', 'PM-R24-R→PM-R25-R', 'PM-U24→PM-U25', 'PM-U24P→PM-U25-P', 'PM-U24-R→PM-U25-R',
    'PM-F44→PM-F45', 'PM-F44P→PM-F45-P', 'PM-K44→PM-K45', 'PM-K44P→PM-K45-P', 'PM-L44→PM-L45',
    'PM-L44P→PM-L45-P', 'PM-R44→PM-R45', 'PM-R44P→PM-R45-P', 'PM-T44→PM-T45', 'PM-T44P→PM-T45-P',
    'PM-Y44→PM-Y45', 'PM-Y44P→PM-Y45-P', 'PM-F54→PM-F65W', 'PM-F54P→PM-F65W-P', 'PM-K54→PM-K65',
    'PM-K54P→PM-K65-P', 'PM-L54→PM-L65', 'PM-L54P→PM-L65-P', 'PM-R54→PM-R65W', 'PM-R54P→PM-R65W-P',
    'PM-T54→PM-T65', 'PM-T54P→PM-T65-P', 'PM-Y54→PM-Y65', 'PM-Y54P→PM-Y65-P', 'PM-F64→PM-F65',
    'PM-F64P→PM-F65-P', 'PM-K64→PM-K65', 'PM-K64P→PM-K65-P', 'PM-L64→PM-L65', 'PM-L64P→PM-L65-P',
    'PM-R64→PM-R65', 'PM-R64P→PM-R65-P', 'PM-T64→PM-T65', 'PM-T64P→PM-T65-P', 'PM-T64W→PM-T65W',
    'PM-Y64→PM-Y65', 'PM-Y64P→PM-Y65-P',
    'PM-F24-C3→PM-F25-C3', 'PM-K24-C3→PM-K25-C3', 'PM-L24-C3→PM-L25-C3', 'PM-R24-C3→PM-R25-C3',
    'PM-U24-C3→PM-U25-C3', 'PM-F44-C3→PM-F45-C3', 'PM-F44P-C3→PM-F45-P-C3', 'PM-K44-C3→PM-K45-C3',
    'PM-K44P-C3→PM-K45-P-C3', 'PM-L44-C3→PM-L45-C3', 'PM-L44P-C3→PM-L45-P-C3', 'PM-R44-C3→PM-R45-C3',
    'PM-R44P-C3→PM-R45-P-C3', 'PM-T44-C3→PM-T45-C3', 'PM-T44P-C3→PM-T45-P-C3', 'PM-Y44-C3→PM-Y45-C3',
    'PM-Y44P-C3→PM-Y45-P-C3',
  ],
  2018: [
    'MQ-W3A-DC12-24V→CX-441', 'MQ-W3AR-DC12-24V→CX-441', 'MQ-WN3A-DC12-24V→CX-441',
    'MQ-W20A-DC12-24V→CX-442', 'MQ-W20AR-DC12-24V→CX-442', 'MQ-W20AR-C5→CX-442', 'MQ-WN20A-DC12-24V→CX-442',
    'MQ-W70A-DC12-24V→EQ-512', 'MQ-WN70A-DC12-24V→EQ-512',
  ],
  2020: [
    'CX-443→CX-444', 'CX-443-P→CX-444-P', 'CX-443-Z→CX-444-Z', 'CX-443-P-Z→CX-444-P-Z', 'GS-3S→GH-3SE',
    'GS-3S-C5→GH-3SE', 'GS-5S→GH-5SE', 'GS-5S-C5→GH-5SE', 'GS-8S→GH-8SE', 'GS-8S-C8→GH-8SE', 'GA-2D→GA-311',
  ],
  2021: [
    'CX-411A-C05→CX-411', 'CX-411A-P-C05→CX-411-P', 'CX-411B-C05→CX-411', 'CX-411B-P-C05→CX-411-P',
    'CX-411-C05→CX-411', 'CX-411-P-C05→CX-411-P', 'CX-412A-C05→CX-412', 'CX-412A-P-C05→CX-412-P',
    'CX-412B-C05→CX-412', 'CX-412B-P-C05→CX-412-P', 'CX-412-C05→CX-412', 'CX-412-P-C05→CX-412-P', 'CX-413-C05→CX-413',
    'CX-413-P-C05→CX-413-P', 'CX-491A-C05-Y→CX-491-Y', 'CX-491A-P-C05-Y→CX-491-P', 'CX-491B-C05-Y→CX-491-Y',
    'CX-491B-P-C05-Y→CX-491-P', 'CX-491-C05→CX-491', 'CX-491-P-C05→CX-491-P', 'CX-491-C05-Y→CX-491-Y',
    'CX-491-P-C05-Y→CX-491-P', 'CX-491-C5-Y→CX-491-C5', 'CX-491-P-C5-Y→CX-491-P-C5', 'CX-491-P-Y→CX-491-P',
    'CX-491-P-J-Y→CX-491-P-J', 'CX-491-Z-Y→CX-491-Z', 'CX-491-P-Z-Y→CX-491-P-Z', 'CX-493-C05→CX-493',
    'CX-493-P-C05→CX-493-P', 'CX-493-C05-Y→CX-493-Y', 'CX-493-P-C05-Y→CX-493-P-Y', 'CX-493-C5-Y→CX-493-C5',
    'CX-493-P-C5-Y→CX-493-P-C5', 'CX-493-J-Y→CX-493-J', 'CX-493-P-J-Y→CX-493-P-J', 'CX-493-Z-Y→CX-493-Z',
    'CX-493-P-Z-Y→CX-493-P-Z', 'CX-481-C05→CX-481', 'CX-481-P-C05→CX-481-P', 'CX-482-C05→CX-482',
    'CX-482-P-C05→CX-482-P', 'CX-483-C05→CX-483', 'CX-483-P-C05→CX-483-P', 'CX-421-C05→CX-421',
    'CX-421-P-C05→CX-421-P', 'CX-422-C05→CX-422', 'CX-422-P-C05→CX-422-P', 'CX-423-C05→CX-423',
    'CX-423-P-C05→CX-423-P', 'CX-424-C05→CX-424', 'CX-424-P-C05→CX-424-P', 'EX-43T→EX-43', 'EX-43T-C5→EX-43-C5',
  ],
  2022: [
    'GX-N12M→GX-312MK-A-N', 'GX-N12MB→GX-312MK-B-N', 'GX-N12MB-C5→GX-312MK-B-N-C5', 'GX-N12M-C5→GX-312MK-A-N-C5',
    'GX-N18M→GX-318MK-A-N', 'GX-N18MB→GX-318MK-B-N', 'GX-N18MB-C5→GX-318MK-B-N-C5', 'GX-N18M-C5→GX-318MK-A-N-C5',
    'GX-N30M→GX-330M-A-N', 'GX-N30MB→GX-330M-B-N', 'GX-N30MB-C5→GX-330M-B-N-C5', 'GX-N30M-C5→GX-330M-A-N-C5',
    'GX-N12ML→GX-312MLK-A-N', 'GX-N12MLB→GX-312MLK-B-N', 'GX-N12MLB-C5→GX-312MLK-B-N-C5',
    'GX-N12ML-C5→GX-312MLK-A-N-C5', 'GX-N18ML→GX-318MLK-A-N', 'GX-N18MLB→GX-318MLK-B-N',
    'GX-N18MLB-C5→GX-318MLK-B-N-C5', 'GX-N18ML-C5→GX-318MLK-A-N-C5', 'GX-N30ML→GX-330MLK-A-N',
    'GX-N30MLB→GX-330MLK-B-N', 'GX-N30MLB-C5→GX-330MLK-B-N-C5', 'GX-N30ML-C5→GX-330MLK-A-N-C5', 'GX-3S→GX-304S-A-N',
    'GX-3SB→GX-304S-B-N', 'GX-3SB-C5→GX-304S-B-N-C5', 'GX-3SB-R→GX-304S-B-N-R', 'GX-3SB-R-C5→GX-304S-B-N-R5',
    'GX-3S-C5→GX-304S-A-N-C5', 'GX-3S-R→GX-304S-A-N-R', 'GX-3S-R-C5→GX-304S-A-N-R5', 'GX-4S→GX-304S-A-N',
    'GX-4SB→GX-304S-B-N', 'GX-4SB-R→GX-304S-B-N-R', 'GX-4S-C5→GX-304S-A-N-C5', 'GX-4S-R→GX-304S-A-N-R',
    'GX-4S-R-C5→GX-304S-A-N-R5', 'GX-5M→GX-305M-A-N', 'GX-5MB→GX-305M-B-N', 'GX-5MB-C5→GX-305M-B-N-C5',
    'GX-5MB-R→GX-305M-B-N-R', 'GX-5M-C5→GX-305M-A-N-C5', 'GX-5M-R→GX-305M-A-N-R', 'GX-5M-R-C5→GX-305M-A-N-R5',
    'GX-5S→GX-305S-A-N', 'GX-5SB→GX-305S-B-N', 'GX-5SB-C5→GX-305S-B-N-C5', 'GX-5SB-R→GX-305S-B-N-R',
    'GX-5S-C5→GX-305S-A-N-C5', 'GX-5S-R→GX-305S-A-N-R', 'GX-5S-R-C5→GX-305S-A-N-R5', 'GX-8M→GX-308M-A-N',
    'GX-8MB→GX-308M-B-N', 'GX-8MB-C5→GX-308M-B-N-C5', 'GX-8MB-R→GX-308M-B-N-R', 'GX-8MB-R-C5→GX-308M-B-N-R5',
    'GX-8M-C5→GX-308M-A-N-C5', 'GX-8M-R→GX-308M-A-N-R', 'GX-8M-R-C5→GX-308M-A-N-R5', 'GX-8ML→GX-308ML-A-N',
    'GX-8MLB→GX-308ML-B-N', 'GX-8MLB-C5→GX-308ML-B-N-C5', 'GX-8ML-C5→GX-308ML-A-N-C5',
  ],
  2023: [
    'CX-L411→EX-L212', 'CX-L411-P→EX-L212-P', 'CX-L421→EX-L221', 'CX-L421-P→EX-L221-P',
  ],
  2024: [
    'EQ-34→EQ-511', 'EQ-34-C5→EQ-511', 'EQ-34-J→EQ-511', 'EQ-34-PN→EQ-511', 'EQ-34-PN-J→EQ-511',
  ],
};

/**
 * 受注終了品の検索（「受注終了品・代替推奨品」のページの検索が使う公式の API。順番表58）の対応（2026-12-30 に読んだ）。
 * キーは系列、値は `品番→代替品番@終了日`。年ごとの PDF に載らない古い終了品（2005〜2011年）が、ここにだけ1件ずつ載っている。
 * 検索語（`SEARCH_PHOTO_TERMS`）で offset を進めて全件を取り、商品名が系列の終了品の行だけを写した。代替推奨品の無い行は入れていない（`SEARCH_PHOTO_HELD`）。
 */
const SEARCH_PHOTO = {
  'CX': [
    'CX-D100→CX-424@2011-12-31', 'CX-D100-C5→CX-424-C5@2011-12-31', 'CX-D100-J→CX-424-J@2011-12-31',
    'CX-D100-PN→CX-424-P@2011-12-31', 'CX-D100-PN-C5→CX-424-P-C5@2011-12-31', 'CX-D100-PN-J→CX-424-P-J@2011-12-31',
    'CX-D800→CX-422@2011-12-31', 'CX-D800-C5→CX-422-C5@2011-12-31', 'CX-D800-J→CX-422-J@2011-12-31',
    'CX-D800-PN→CX-422-P@2011-12-31', 'CX-D800-PN-C5→CX-422-P-C5@2011-12-31', 'CX-D800-PN-J→CX-422-P-J@2011-12-31',
    'CX-M10→CX-412@2011-12-31', 'CX-M10-C5→CX-412-C5@2011-12-31', 'CX-M10-J→CX-412-J@2011-12-31',
    'CX-M10-PN→CX-412-P@2011-12-31', 'CX-M10-PN-C5→CX-412-P-C5@2011-12-31', 'CX-M10-PN-J→CX-412-P-J@2011-12-31',
    'CX-ND300R→CX-423@2011-12-31', 'CX-ND300R-C5→CX-423-C5@2011-12-31', 'CX-ND300R-J→CX-423-J@2011-12-31',
    'CX-ND300R-PN→CX-423-P@2011-12-31', 'CX-ND300R-PN-C5→CX-423-P-C5@2011-12-31',
    'CX-ND300R-PN-J→CX-423-P-J@2011-12-31', 'CX-PRVM3→CX-491@2011-12-31', 'CX-PRVM3-C5→CX-491-C5@2011-12-31',
    'CX-PRVM3-J→CX-491-J@2011-12-31', 'CX-PRVM3-PN→CX-491-P@2011-12-31', 'CX-PRVM3-PN-C5→CX-491-P-C5@2011-12-31',
    'CX-PRVM3-PN-J→CX-491-P-J@2011-12-31', 'CX-RVM5→CX-493@2011-12-31', 'CX-RVM5-C5→CX-493-C5@2011-12-31',
    'CX-RVM5-J→CX-493-J@2011-12-31', 'CX-RVM5-PN→CX-493-P@2011-12-31', 'CX-RVM5-PN-C5→CX-493-P-C5@2011-12-31',
    'CX-RVM5-PN-J→CX-493-P-J@2011-12-31',
  ],
  'CX-30': [
    'CX-39B-Y→CX-491-Y@2005-09-30', 'CX-31A→CX-411@2005-09-30', 'CX-31B→CX-411@2005-09-30', 'CX-39A→CX-491@2005-09-30',
    'CX-39A-Y→CX-491-Y@2005-09-30', 'CX-39B→CX-491@2005-09-30',
  ],
  'CX-20': [
    'CX-24-PN→CX-421-P@2005-09-30', 'CX-24-PN-J→CX-421-P-Z@2005-09-30', 'CX-28→CX-481@2005-09-30',
    'CX-28-C5→CX-481-C5@2005-09-30', 'CX-28-J→CX-481-Z@2005-09-30', 'CX-28-J-Y→CX-481-Z@2005-09-30',
    'CX-28-PN→CX-481-P@2005-09-30', 'CX-28-PN-J→CX-481-P-Z@2005-09-30', 'CX-28-PN-J-Y→CX-481-P-Z@2005-09-30',
    'CX-28-PN-Y→CX-481-P@2005-09-30', 'CX-28-Y→CX-481@2005-09-30', 'CX-28-Y-C5→CX-481-C5@2005-09-30',
    'CX-28IR→CX-483@2011-12-31', 'CX-28IR-C5→CX-483-C5@2005-09-30', 'CX-28IR-J→CX-483-Z@2005-09-30',
    'CX-28IR-J-Y→CX-483-Z@2005-09-30', 'CX-28IR-PN→CX-483-P@2005-09-30', 'CX-28IR-PN-J→CX-483-P-Z@2005-09-30',
    'CX-28IR-PN-J-Y→CX-483-P-Z@2005-09-30', 'CX-28IR-PN-Y→CX-483-P@2005-09-30', 'CX-28IR-Y→CX-483@2005-09-30',
    'CX-28IR-Y-C5→CX-483-C5@2005-09-30', 'CX-29→CX-491@2005-09-30', 'CX-29-C5→CX-491-C5@2005-09-30',
    'CX-29-J→CX-491-Z@2005-09-30', 'CX-29-J-Y→CX-491-Z@2005-09-30', 'CX-29-PN→CX-491-P@2005-09-30',
    'CX-29-PN-J→CX-491-P-Z@2005-09-30', 'CX-29-PN-J-Y→CX-491-P-Z@2005-09-30', 'CX-29-PN-Y→CX-491-P@2005-09-30',
    'CX-29-Y→CX-491-Y@2005-09-30', 'CX-29-Y-C5→CX-491-C5@2005-09-30', 'CX-21→CX-411@2005-09-30',
    'CX-21-C5→CX-411-C5@2005-09-30', 'CX-21-J→CX-411-Z@2005-09-30', 'CX-21-PN→CX-411-P@2005-09-30',
    'CX-21-PN-J→CX-411-P-Z@2005-09-30', 'CX-22→CX-422@2005-09-30', 'CX-22-C5→CX-422-C5@2005-09-30',
    'CX-22-J→CX-422-Z@2005-09-30', 'CX-22-PN→CX-422-P@2005-09-30', 'CX-22-PN-J→CX-422-P-Z@2005-09-30',
    'CX-23→CX-411@2005-09-30', 'CX-23-C5→CX-411-C5@2005-09-30', 'CX-23-J→CX-411-Z@2005-09-30',
    'CX-23-PN→CX-411-P@2005-09-30', 'CX-23-PN-J→CX-411-P-Z@2005-09-30', 'CX-24→CX-421@2005-09-30',
    'CX-24-C5→CX-421-C5@2005-09-30', 'CX-24-J→CX-421-Z@2005-09-30',
  ],
  'EQ-20': [
    'EQ-22→CX-444@2005-09-30', 'EQ-22-C5→CX-444@2005-09-30', 'EQ-22-J→CX-444-Z@2005-09-30',
    'EQ-22-PN→CX-444-P@2005-09-30', 'EQ-22-PN-J→CX-444-P-Z@2005-09-30', 'EQ-23→CX-444@2005-09-30',
    'EQ-23-C5→CX-444@2005-09-30', 'EQ-23-J→CX-444-Z@2005-09-30', 'EQ-23-PN→CX-444-P@2005-09-30',
    'EQ-23-PN-J→CX-444-P-Z@2005-09-30', 'EQ-24→CX-442@2005-09-30', 'EQ-24-C5→CX-442@2005-09-30',
    'EQ-24-J→CX-442-Z@2005-09-30', 'EQ-24-PN→CX-442-P@2005-09-30', 'EQ-24-PN-J→CX-442-P-Z@2005-09-30',
  ],
  'RX': [
    'RX-PRV500→CX-481@2010-09-30', 'RX-PRV500-C5→CX-481@2010-09-30',
  ],
  'PM-53': [
    'PM-T53→PM-T65W@2008-09-30', 'PM-T53-C1→PM-T65W@2008-09-30', 'PM-T53B→PM-T65W@2008-09-30',
    'PM-T53B-C1→PM-T65W@2008-09-30', 'PM-K53→PM-K65@2008-09-30', 'PM-K53-C1→PM-K65@2008-09-30',
    'PM-K53B→PM-K65@2008-09-30', 'PM-K53B-C1→PM-K65@2008-09-30', 'PM-L53→PM-L65@2008-09-30',
    'PM-L53-C1→PM-L65@2008-09-30', 'PM-L53B→PM-L65@2008-09-30', 'PM-L53B-C1→PM-L65@2008-09-30',
  ],
};
/** 系列ごとの検索語（`SEARCH_PHOTO` の）。旧形の根拠の URL がこの語の検索を指すことを確かめる */
const SEARCH_PHOTO_TERMS = { 'CX-20': 'CX-2', 'CX-30': 'CX-3', 'EQ-20': 'EQ-2', CX: 'CX-', 'PM-53': 'PM-', RX: 'RX' };

/**
 * 検索の旧形のうち、終了品のページの「仕様」の表に型式名が1件ずつ載っていて、値を持たせた形。
 * CX-39A-Y・CX-39B-Y は表の型式名の欄に無いが、表の注1 に「反射ミラーを付属していないタイプ」として形名が載っている。
 * ほかの形（-C5・-J・-Y・CX の -PN・PM-53 の -C1・RX-PRV500）は表に形名が無く、値を持たない（`NO_SPECS`）。
 */
const SEARCH_PHOTO_SPECCED = [
  'CX-D100', 'CX-39B-Y', 'CX-24-PN', 'CX-28', 'CX-28-PN', 'CX-28IR', 'CX-28IR-PN', 'CX-D800', 'CX-M10', 'CX-ND300R', 'CX-PRVM3', 'CX-RVM5', 'CX-29', 'CX-29-PN', 'CX-31A', 'CX-31B', 'CX-39A', 'CX-39A-Y', 'CX-39B', 'CX-21', 'CX-21-PN', 'CX-22', 'CX-22-PN', 'CX-23', 'CX-23-PN', 'CX-24', 'EQ-22', 'EQ-22-PN', 'EQ-23', 'EQ-23-PN', 'EQ-24', 'EQ-24-PN', 'PM-T53', 'PM-T53B', 'PM-K53', 'PM-K53B', 'PM-L53', 'PM-L53B',
];

/**
 * 検索に載っているが登録しない形。代替推奨品が無く（「代替推奨品はございません」）、終了品のページの仕様の表にも形名が無いので、
 * 比べる値が公式で取れない（D120「代替機種無」の旧形は、比べる値が公式で取れる場合だけ登録する）。
 */
const SEARCH_PHOTO_HELD = ['CX-21S', 'CX-22S', 'CX-24S', 'CX-29S', 'CX-29S-Y'];

/**
 * 受注終了品の検索（`searchEndedItem`）の行（順番表57。2026-12-30 に読んだ）。年ごとの PDF は 2015年以降しか無く、
 * 2006〜2010年に受注終了した GXL の3線式・GL・GA-10/GH はこの検索にだけ載っている。キーは検索語、値は `品番→代替品番`
 * （検索結果の順。代替推奨品の無い行と、近接センサでない行〔検索語 GA の GAD- など〕は入れない。GA-2D は 2020年の PDF の行で
 * `TABLE` にあるので、ここには入れない）。旧形の根拠は PDF ではなく検索結果のページ（offset）を指す。
 */
const SEARCH_PROX = {
  GXL: [
    'GXL-15F→GX-F15A', 'GXL-15F-C5→GX-F15A-C5', 'GXL-15F-P→GX-F15A-P', 'GXL-15F-P-C5→GX-F15A-P-C5',
    'GXL-15F-R→GX-F15A-R', 'GXL-15F-R-C5→GX-F15A-R', 'GXL-15FB→GX-F15B', 'GXL-15FB-C5→GX-F15B-C5',
    'GXL-15FB-P→GX-F15B-P', 'GXL-15FB-P-C5→GX-F15B-P-C5', 'GXL-15FB-R→GX-F15B-R', 'GXL-15FB-R-C5→GX-F15B-R',
    'GXL-15FI→GX-F15AI', 'GXL-15FI-C5→GX-F15AI-C5', 'GXL-15FI-P→GX-F15AI-P', 'GXL-15FI-P-C5→GX-F15AI-P-C5',
    'GXL-15FI-R→GX-F15AI-R', 'GXL-15FI-R-C5→GX-F15AI-R', 'GXL-15FIB→GX-F15BI', 'GXL-15FIB-C5→GX-F15BI-C5',
    'GXL-15FIB-P→GX-F15BI-P', 'GXL-15FIB-P-C5→GX-F15BI-P-C5', 'GXL-15FIB-R→GX-F15BI-R', 'GXL-15H→GX-H15A',
    'GXL-15H-C5→GX-H15A-C5', 'GXL-15HB→GX-H15B', 'GXL-15HB-C5→GX-H15B-C5', 'GXL-15HI→GX-H15AI', 'GXL-15HIB→GX-H15BI',
    'GXL-8F→GX-F8A', 'GXL-8F-C5→GX-F8A-C5', 'GXL-8F-R→GX-F8A-R', 'GXL-8F-R-C5→GX-F8A-R', 'GXL-8FB→GX-F8B',
    'GXL-8FB-C5→GX-F8B-C5', 'GXL-8FB-R→GX-F8B-R', 'GXL-8FI→GX-F8AI', 'GXL-8FI-C5→GX-F8AI-C5', 'GXL-8FI-R→GX-F8AI-R',
    'GXL-8FI-R-C5→GX-F8AI-R', 'GXL-8FIB→GX-F8BI', 'GXL-8FIB-C5→GX-F8BI-C5', 'GXL-8FIB-R→GX-F8BI-R',
    'GXL-8FIB-R-C5→GX-F8BI-R', 'GXL-8H→GX-H8A', 'GXL-8H-C5→GX-H8A-C5', 'GXL-8H-R→GX-H8A-R', 'GXL-8HB→GX-H8B',
    'GXL-8HB-C5→GX-H8B-C5', 'GXL-8HB-R→GX-H8B-R', 'GXL-8HI→GX-H8AI', 'GXL-8HI-C5→GX-H8AI-C5', 'GXL-8HI-R→GX-H8AI-R',
    'GXL-8HIB→GX-H8BI', 'GXL-8HIB-C5→GX-H8BI-C5', 'GXL-8HIB-R→GX-H8BI-R', 'GXL-N12F→GX-F12A', 'GXL-N12F-C5→GX-F12A-C5',
    'GXL-N12F-P→GX-F12A-P', 'GXL-N12F-P-C5→GX-F12A-P-C5', 'GXL-N12F-R→GX-F12A-R', 'GXL-N12F-R-C5→GX-F12A-R',
    'GXL-N12FB→GX-F12B', 'GXL-N12FB-C5→GX-F12B-C5', 'GXL-N12FB-P→GX-F12B-P', 'GXL-N12FB-P-C5→GX-F12B-P-C5',
    'GXL-N12FB-R→GX-F12B-R', 'GXL-N12FB-R-C5→GX-F12B-R', 'GXL-N12FI→GX-F12AI', 'GXL-N12FI-C5→GX-F12AI-C5',
    'GXL-N12FI-P→GX-F12AI-P', 'GXL-N12FI-P-C5→GX-F12AI-P-C5', 'GXL-N12FI-R→GX-F12AI-R', 'GXL-N12FI-R-C5→GX-F12AI-R',
    'GXL-N12FIB→GX-F12BI', 'GXL-N12FIB-C5→GX-F12BI-C5', 'GXL-N12FIB-P→GX-F12BI-P', 'GXL-N12FIB-P-C5→GX-F12BI-P-C5',
    'GXL-N12FIB-R→GX-F12BI-R', 'GXL-N12FIB-R-C5→GX-F12BI-R', 'GXL-N12FT→GX-F12A', 'GXL-N12FT-P→GX-F12A-P',
    'GXL-N12FTB→GX-F12B', 'GXL-N12FTB-P→GX-F12B-P', 'GXL-N12FTI→GX-F12AI', 'GXL-N12FTI-P→GX-F12AI-P',
    'GXL-N12FTIB→GX-F12BI', 'GXL-N12FTIB-P→GX-F12BI-P',
  ],
  GL: [
    'GL-12F-C5x10→GX-F12A-C5', 'GL-12Fx10→GX-F12A', 'GL-6F→GX-F6A', 'GL-6F-C5→GX-F6A-C5', 'GL-6FB→GX-F6B',
    'GL-6FB-C5→GX-F6B-C5', 'GL-6FI→GX-F6AI', 'GL-6FI-C5→GX-F6AI-C5', 'GL-6FIB→GX-F6BI', 'GL-6H→GX-H6A',
    'GL-6H-C5→GX-H6A-C5', 'GL-6HB→GX-H6B', 'GL-6HB-C5→GX-H6B-C5', 'GL-6HI→GX-H6AI', 'GL-6HI-C5→GX-H6AI-C5',
    'GL-6HIB→GX-H6BI', 'GL-8F-C5x10→GX-F8A-C5', 'GL-8FB-C5x10→GX-F8B-C5', 'GL-8FBx10→GX-F8B',
    'GL-8FI-C5x10→GX-F8AI-C5', 'GL-8FIBx10→GX-F8BI', 'GL-8FIx10→GX-F8AI', 'GL-8Fx10→GX-F8A', 'GL-8H-C5x10→GX-H8A-C5',
    'GL-8HB-C5x10→GX-H8B-C5', 'GL-8HBx10→GX-H8B', 'GL-8HI-C5x10→GX-H8AI-C5', 'GL-8HIBx10→GX-H8BI', 'GL-8HIx10→GX-H8AI',
    'GL-8Hx10→GX-H8A', 'GL-N12F-C5x10→GX-F12A-C5', 'GL-N12F-P-C5x10→GX-F12A-P-C5', 'GL-N12F-Px10→GX-F12A-P',
    'GL-N12FB-C5x10→GX-F12B-C5', 'GL-N12FB-Px10→GX-F12B-P', 'GL-N12FBx10→GX-F12B', 'GL-N12FI-C5x10→GX-F12AI-C5',
    'GL-N12FI-Px10→GX-F12AI-P', 'GL-N12FIB-Px10→GX-F12BI-P', 'GL-N12FIBx10→GX-F12BI', 'GL-N12FIx10→GX-F12AI',
    'GL-N12Fx10→GX-F12A', 'GL-N12H-C5x10→GX-H12A-C5', 'GL-N12H-P-C5x10→GX-H12A-P-C5', 'GL-N12H-Px10→GX-H12A-P',
    'GL-N12HB-C5x10→GX-H12B-C5', 'GL-N12HB-P-C5x10→GX-H12B-P-C5', 'GL-N12HB-Px10→GX-H12B-P', 'GL-N12HBx10→GX-H12B',
    'GL-N12HI-C5x10→GX-H12AI-C5', 'GL-N12HI-Px10→GX-H12AI-P', 'GL-N12HIB-C5x10→GX-H12BI-C5',
    'GL-N12HIB-Px10→GX-H12BI-P', 'GL-N12HIBx10→GX-H12BI', 'GL-N12HIx10→GX-H12AI', 'GL-N12Hx10→GX-H12A',
  ],
  GH: [
    'GH-2S→GH-2SE', 'GH-3S→GH-3SE', 'GH-5S→GH-5SE', 'GH-8S→GH-8SE', 'GH-F8S→GH-F8SE',
  ],
  GA: [
    'GA-14→GA-311', 'GA-14-C5→GA-311', 'GA-14J→GA-311', 'GA-15→GA-311', 'GA-15-C5→GA-311', 'GA-15J→GA-311',
  ],
};
const SEARCH_URL = 'https://hubspot-gateway.industry.panasonic.com/ix/searchEndedItem?search_term=';

/**
 * 検索に代替つきで載っているが登録しない行。後継を付けると、誤った対応の型式を後継として案内するおそれがある。
 * - GXL-8FB-R-C5：代替が GX-H8BI-R（ヘッドON・異周波）で、同じ系列の他の行（GXL-8FB-R → GX-F8B-R など）の
 *   「フラットON はフラットON、I の無い形は I の無い形」の対応から外れている。表の誤記かを公式で確かめられない
 *   （依頼者に質問したが、2026-12-31 の回答にこの行への答えは無い）。
 * 代替が GX-F8B・GX-F12B の5行（GXL-8FB・GXL-N12FB・GXL-N12FTB・GL-8FBx10・GL-N12FBx10）は、移行由来の2件を
 * 公式の値に直したので登録した（2026-12-31 の依頼者の回答。直した値は `tools/schema-map.mjs` の MIGRATED_VALUE_FIXES）。
 */
const SEARCH_PROX_HELD = ['GXL-8FB-R-C5'];

/**
 * 近接の受注終了品の検索で代替推奨品の無い行（「誠に申し訳ございませんが、代替推奨品はございません。」）のうち、登録した形
 * （順番表57。2027-01-02 に読んだ）。キーは検索語、値は `品番@終了日`（検索結果の順）。
 * D120「『代替機種無』の旧形は、比べる値が公式で取れる場合だけ登録する」により、その形名の品番ページの「スペック詳細」の表に
 * 最大動作距離・電源電圧・出力・使用周囲温度が載る形だけを入れた。シリーズのページの仕様の表の型式名の欄に載るのは
 * GXL-8FU・8HU・15FU・15HU・15FLU・15HLU と GL の 14形名だけで、-B・-I・-R・-C5 の多くは品番ページにだけ値がある。
 * 代替が無く互換系列も持たせないので、候補は0件で、他の型式の候補にも出ない（値は見比べの表示だけ）。
 */
const SEARCH_PROX_NOALT = {
  GXL: [
    'GXL-15FLU@2022-09-30', 'GXL-15FLU-C5@2022-09-30', 'GXL-15FLU-R@2022-09-30', 'GXL-15FLU-R-C5@2022-09-30',
    'GXL-15FLUB@2022-09-30', 'GXL-15FLUB-C5@2022-09-30', 'GXL-15FLUB-R@2022-09-30', 'GXL-15FLUB-R-C5@2022-09-30',
    'GXL-15FLUI@2022-09-30', 'GXL-15FLUI-C5@2022-09-30', 'GXL-15FLUI-R@2022-09-30', 'GXL-15FLUI-R-C5@2022-09-30',
    'GXL-15FLUIB@2022-09-30', 'GXL-15FLUIB-C5@2022-09-30', 'GXL-15FLUIB-R@2022-09-30',
    'GXL-15FLUIB-R-C5@2022-09-30', 'GXL-15FU@2022-09-30', 'GXL-15FU-C5@2022-09-30', 'GXL-15FU-R@2022-09-30',
    'GXL-15FU-R-C5@2022-09-30', 'GXL-15FUB@2022-09-30', 'GXL-15FUB-C5@2022-09-30', 'GXL-15FUB-R@2022-09-30',
    'GXL-15FUB-R-C5@2022-09-30', 'GXL-15FUI@2022-09-30', 'GXL-15FUI-C5@2022-09-30', 'GXL-15FUI-R@2022-09-30',
    'GXL-15FUI-R-C5@2022-09-30', 'GXL-15FUIB@2022-09-30', 'GXL-15FUIB-C5@2022-09-30', 'GXL-15FUIB-R@2022-09-30',
    'GXL-15FUIB-R-C5@2022-09-30', 'GXL-15HLU@2022-07-15', 'GXL-15HLU-C5@2022-07-15', 'GXL-15HLU-R@2022-07-15',
    'GXL-15HLU-R-C5@2022-07-15', 'GXL-15HLUB@2022-07-15', 'GXL-15HLUB-C5@2022-07-15', 'GXL-15HLUB-R@2022-07-15',
    'GXL-15HLUB-R-C5@2022-07-15', 'GXL-15HLUI@2022-07-15', 'GXL-15HLUI-C5@2022-07-15', 'GXL-15HLUI-R@2022-07-15',
    'GXL-15HLUI-R-C5@2022-07-15', 'GXL-15HLUIB@2022-07-15', 'GXL-15HLUIB-C5@2022-07-15', 'GXL-15HLUIB-R@2022-07-15',
    'GXL-15HLUIB-R-C5@2022-07-15', 'GXL-15HU@2022-07-15', 'GXL-15HU-C5@2022-07-15', 'GXL-15HU-R@2022-07-15',
    'GXL-15HU-R-C5@2022-07-15', 'GXL-15HUB@2022-07-15', 'GXL-15HUB-C5@2022-07-15', 'GXL-15HUB-R@2022-07-15',
    'GXL-15HUB-R-C5@2022-07-15', 'GXL-15HUI@2022-07-15', 'GXL-15HUI-C5@2022-07-15', 'GXL-15HUI-R@2022-07-15',
    'GXL-15HUI-R-C5@2022-07-15', 'GXL-15HUIB@2022-07-15', 'GXL-15HUIB-C5@2022-07-15', 'GXL-15HUIB-R@2022-07-15',
    'GXL-15HUIB-R-C5@2022-07-15', 'GXL-8FU@2022-09-30', 'GXL-8FU-C5@2022-09-30', 'GXL-8FU-R@2022-09-30',
    'GXL-8FU-R-C5@2022-09-30', 'GXL-8FUB@2022-09-30', 'GXL-8FUB-C5@2022-09-30', 'GXL-8FUB-R@2022-09-30',
    'GXL-8FUB-R-C5@2022-09-30', 'GXL-8FUI@2022-09-30', 'GXL-8FUI-C5@2022-09-30', 'GXL-8FUI-R@2022-09-30',
    'GXL-8FUI-R-C5@2022-09-30', 'GXL-8FUIB@2022-09-30', 'GXL-8FUIB-C5@2022-09-30', 'GXL-8FUIB-R@2022-09-30',
    'GXL-8FUIB-R-C5@2022-09-30', 'GXL-8HU@2022-09-30', 'GXL-8HU-C5@2022-09-30', 'GXL-8HU-R@2022-09-30',
    'GXL-8HU-R-C5@2022-09-30', 'GXL-8HUB@2022-09-30', 'GXL-8HUB-C5@2022-09-30', 'GXL-8HUB-R@2022-09-30',
    'GXL-8HUB-R-C5@2022-09-30', 'GXL-8HUI@2022-09-30', 'GXL-8HUI-C5@2022-09-30', 'GXL-8HUI-R@2022-09-30',
    'GXL-8HUI-R-C5@2022-09-30', 'GXL-8HUIB@2022-09-30', 'GXL-8HUIB-C5@2022-09-30', 'GXL-8HUIB-R@2022-09-30',
    'GXL-8HUIB-R-C5@2022-09-30',
  ],
  GL: [
    'GL-18H@2021-09-30', 'GL-18HB@2021-09-30', 'GL-18HI@2021-09-30', 'GL-18HL@2021-09-30', 'GL-18HLB@2021-09-30',
    'GL-18HLI@2021-09-30', 'GL-8FU-C5x10@2017-09-30', 'GL-8FUB-C5x10@2017-09-30', 'GL-8FUBx10@2017-09-30',
    'GL-8FUI-C5x10@2017-09-30', 'GL-8FUIBx10@2017-09-30', 'GL-8FUIx10@2017-09-30', 'GL-8FUx10@2017-09-30',
    'GL-8HU-C5x10@2017-09-30', 'GL-8HUB-C5x10@2017-09-30', 'GL-8HUBx10@2017-09-30', 'GL-8HUI-C5x10@2010-04-15',
    'GL-8HUIBx10@2017-09-30', 'GL-8HUIx10@2017-09-30', 'GL-8HUx10@2017-09-30',
  ],
};
/** 品番ページ（`SEARCH_PROX_NOALT` の値の根拠）の URL の頭。末尾は形名の小文字（検索の行の part_page_url と同じ綴り） */
const PART_PAGE_URL = 'https://industry.panasonic.com/jp/ja/products/fasys/sensor/proximity/number/';

/**
 * `SEARCH_PROX_NOALT` の値の検算に使う、シリーズのページの仕様の表の値（種類ごと）。data から作らずここに書くのは、
 * 品番ページから写した値の打ち間違い（別の種類の距離・電源）を、表との食い違いとして落とすため。
 * 形名の B は離れてON（GL は表の出力動作の欄。GXL は表示灯の行「動作表示灯：離れてONタイプに装備」と品番ページの表示灯の欄から読んだ）。
 * 上から順に最初に当たった行を使う（GXL-15FLU は 15FU の行より先に当てる）。
 */
const NOALT_TYPES = [
  { re: /^GXL-8[FH]U/, dist: 2.5, voltage: 'DC12-24V', wire: 'DC2線式' },
  { re: /^GXL-15[FH]LU/, dist: 8, voltage: 'DC12-24V', wire: 'DC2線式' },
  { re: /^GXL-15[FH]U/, dist: 5, voltage: 'DC12-24V', wire: 'DC2線式' },
  { re: /^GL-18HL/, dist: 12, voltage: 'DC10-30V', wire: 'NPN' },
  { re: /^GL-18H/, dist: 5, voltage: 'DC10-30V', wire: 'NPN' },
  { re: /^GL-8[FH]U/, dist: 2.5, voltage: 'DC12-24V', wire: 'DC2線式' },
];

/**
 * 代替推奨品の無い行のうち登録しない形と理由。値が取れない行を値なしで登録しない（D120 の決まり）。
 * 検索語 GA の GAD-8TA25 など（商品名が近接センサでない行）は、ここにも入れない。
 */
const SEARCH_PROX_NOALT_HELD = {
  // 直流2線式でない GXL-15HL の系列（2010年受注終了）。品番ページのスペック詳細が空で、シリーズのページの仕様の表は GXL-□U だけ
  'GXL-15HL': '値なし', 'GXL-15HL-C5': '値なし', 'GXL-15HLB': '値なし', 'GXL-15HLI': '値なし', 'GXL-15HLIB': '値なし',
  // アンプ分離形のアンプ単体。品番ページに電源・出力はあるが、検出距離はヘッドで決まるので欄が無く、近接センサの比べる値が揃わない
  'GA-2': 'アンプ単体', 'GA-2R': 'アンプ単体',
};

/** 代替が2形名ある行の、後継にしなかった方。旧形の note に書いてあること */
const OTHER_ALT = {
  'MQ-W3A-DC12-24V': 'CX-443', 'MQ-W3AR-DC12-24V': 'CX-443', 'MQ-WN3A-DC12-24V': 'CX-443',
  'MQ-W20A-DC12-24V': 'CX-444', 'MQ-W20AR-DC12-24V': 'CX-444', 'MQ-W20AR-C5': 'CX-444', 'MQ-WN20A-DC12-24V': 'CX-444',
  'MQ-W70A-DC12-24V': 'EQ-502', 'MQ-WN70A-DC12-24V': 'EQ-502',
};

/**
 * 表に載っているが登録しない形。公式の MQ-W のページの仕様の表に MQ-W70C の欄が無く、比べる値が無い。
 */
const HELD = ['MQ-W70C-DC12-24V'];

/**
 * 仕様の値を持たない旧形。公式の仕様ページに形名が無く、末尾の無い形の値がそのまま当てはまるかを確かめられないので、
 * 値を写さず後継の表示だけにする。PM-24・PM-44 の -C3（ケーブル 3m）は D120 追記18 の依頼者の決定。
 * 一覧で持つのは、仕様を入れ忘れた別の形がここに紛れて通るのを防ぐため。
 */
const NO_SPECS = [
  ...TABLE[2017].map((p) => p.split('→')[0]).filter((m) => m.endsWith('-C3')),
  'GS-3S-C5', 'GS-5S-C5', 'GS-8S-C8',
  // 近接（順番表57）：終了品のページの仕様の表は GXL が直流2線式（GXL-□U）だけ、GL が GL-18H・18HL だけで、GA-10/GH は仕様のページが無い。
  // 代替つきの行の旧形の値が公式サイトに無い
  ...Object.values(SEARCH_PROX).flat().map((p) => p.split('→')[0]),
  // 光電（順番表58）：終了品のページの仕様の表に形名が1件ずつ載る形（`SEARCH_PHOTO_SPECCED`）のほかは値が無い
  ...Object.values(SEARCH_PHOTO).flat().map((p) => p.split('→')[0]).filter((m) => !SEARCH_PHOTO_SPECCED.includes(m)),
];
/**
 * -C3 の 17件と GS の 3件、近接の検索の GXL 88・GL 56・GH 5・GA 6 件（GXL・GL は GX-F8B・GX-F12B を直して足した5件を含む）、光電の検索の旧形のうち仕様の表に形名の無い 83件
 * （CX-20 36・EQ-20 9・CX 30・PM-53 6・RX 2）。`TABLE`・`SEARCH_PROX`・`SEARCH_PHOTO` から拾っているので、件数を固定しないと、
 * 表の写しが欠けたとき一緒に減って気づけない。並びは `pairs` と同じ（PDF → 近接の検索 → 光電の検索）
 */
const NO_SPECS_COUNT = 17 + 3 + 88 + 56 + 5 + 6 + 83;

/**
 * 互換系列を持つ代替（標準の 2m ケーブル〔EQ-500 は端子台〕で、近接センサは接近時ON のねじ型）。移行由来の CX-411・413・421・441 を含む。
 * PM-25・PM-45・PM-65 は持たせない。登録済みのコの字形は溝幅が 2〜50mm で、取付の形も違うので、6mm 固定の形を
 * 系列に入れると、それらの候補が使えない形で埋まるため。
 */
const STANDARD_ALTS = [
  'CX-411', 'CX-413', 'CX-421', 'CX-441', 'CX-411-P', 'CX-412', 'CX-412-P', 'CX-413-P', 'CX-491-P', 'CX-491', 'CX-493',
  'CX-493-P', 'CX-481', 'CX-481-P', 'CX-482', 'CX-482-P', 'CX-483', 'CX-483-P', 'CX-421-P', 'CX-422', 'CX-422-P',
  'CX-423', 'CX-423-P', 'CX-424', 'CX-424-P', 'EX-43', 'CX-444', 'CX-444-P', 'CX-442', 'EQ-512', 'EX-L212',
  'EX-L212-P', 'EX-L221', 'EX-L221-P', 'EQ-511', 'GX-312MK-A-N', 'GX-318MK-A-N', 'GX-330M-A-N', 'GX-312MLK-A-N',
  'GX-318MLK-A-N', 'GX-330MLK-A-N', 'GX-308M-A-N', 'GX-308ML-A-N', 'CX-442-P',
];

/**
 * 移行由来の旧形。移行元の互換系列（`PX-M8`・`PX円柱`）を持ったままなので、後継のほかにも候補が出る。
 * 根拠の状態も移行元のフラグ（estimated）に固定されている（`verify-data.mjs` の検査9）。
 */
const MIGRATED_OLD = ['GX-8M'];

/**
 * 移行由来の代替。移行元の互換系列（GX-F8B は `PX-角8`、GX-F12B は `PX-角12`、どちらも `PX角型`・`角型`）を持ったまま。
 * 離れてON の形なので `STANDARD_ALTS`（系列を持つのは標準の形だけ）の外に置く。系列を外さないのは、IM5132（PNP の□40）の
 * 0件画面で出力極性が効く組を smoke の A として検算していて、その相手がこの2件だから。値は公式の GX-F/H の仕様の表に直してある
 * （2026-12-31 の依頼者の回答。`tools/schema-map.mjs` の MIGRATED_VALUE_FIXES）。ここでは直した値が data に入っていることを見る。
 */
const MIGRATED_ALTS = { 'GX-F8B': 2.5, 'GX-F12B': 4 };

const pdfPairs = Object.entries(TABLE).flatMap(([year, rows]) => rows.map((p) => [year, ...p.split('→')]));
/** 近接の検索の対応は [`search:<検索語>`, 旧形, 代替]（順番表57） */
const proxPairs = Object.entries(SEARCH_PROX).flatMap(([term, rows]) => rows.map((p) => [`search:${term}`, ...p.split('→')]));
/** 光電の検索の対応は [系列, 旧形, 代替, 終了日]（順番表58） */
const photoPairs = Object.entries(SEARCH_PHOTO).flatMap(([series, rows]) => rows.map((p) => {
  const [from, rest] = p.split('→');
  const [to, date] = rest.split('@');
  return [series, from, to, date];
}));
// 年の PDF の対応と同じ検査（後継・候補・代替の印）にかける。並びは NO_SPECS と揃える
const pairs = [...pdfPairs, ...proxPairs, ...photoPairs];
const pana = records.filter((d) => d.maker === 'パナソニック');
const byModel = new Map(pana.map((d) => [d.model, d]));
const byId = new Map(records.map((d) => [d.id, d]));
const alts = [...new Set(pairs.map(([, , to]) => to))];
const candidates = (m) => computeCompatibles(m, getCategory(m.category));

console.log('パナソニックの受注終了品（光電センサ・近接センサ）の検査\n');

{
  const wrong = pairs.filter(([, from, to]) => {
    const r = byModel.get(from);
    return !r || r.discontinued !== true || byId.get(r.successorId)?.model !== to;
  });
  check(`受注終了品の表と検索の対応 ${pairs.length} 本（年の PDF ${pdfPairs.length}・近接の検索 ${proxPairs.length}・光電の検索 ${photoPairs.length}。旧形 ${new Set(pairs.map(([, f]) => f)).size} 件・代替 ${alts.length} 件）が、data の受注終了の印と後継に一致する`,
    pairs.length > 0 && new Set(pairs.map(([, f]) => f)).size === pairs.length && wrong.length === 0,
    wrong.map(([, f, t]) => `${f}→${t}`).join('・'));
  const declared = new Set(pairs.map(([, f, t]) => `${f}→${t}`));
  const extra = pana.filter((d) => d.successorId && !declared.has(`${d.model}→${byId.get(d.successorId)?.model}`));
  check('パナソニックの光電・近接で後継を持つ型式は、すべて表か検索の対応にある（どちらにも無い対応 0 本）',
    pana.some((d) => d.successorId) && extra.length === 0, extra.map((d) => d.model).join('・'));
}

check(`後継にしなかった代替型式名（${Object.keys(OTHER_ALT).length} 件）が旧形の note にある（D120 追記1）`,
  Object.entries(OTHER_ALT).every(([from, other]) => byModel.get(from)?.note.includes(other)),
  Object.keys(OTHER_ALT).filter((f) => !byModel.get(f)?.note.includes(OTHER_ALT[f])).join('・'));

check(`仕様が確かめられない ${HELD.length} 件（${HELD.join('・')}）は登録していない`,
  HELD.every((m) => !byModel.has(m)), HELD.filter((m) => byModel.has(m)).join('・'));

check(`近接の受注終了品の検索の行のうち、代替の対応が系列から外れる ${SEARCH_PROX_HELD.length} 件（${SEARCH_PROX_HELD.join('・')}）は登録していない`,
  SEARCH_PROX_HELD.every((m) => !byModel.has(m)) && SEARCH_PROX_HELD.every((m) => !pairs.some(([, f]) => f === m)),
  SEARCH_PROX_HELD.filter((m) => byModel.has(m)).join('・'));

/* ---------- 近接の検索の代替推奨品の無い行（順番表57） ---------- */

{
  const rows = Object.entries(SEARCH_PROX_NOALT).flatMap(([term, list]) => list.map((p) => [term, ...p.split('@')]));
  const models = rows.map(([, m]) => m);
  const bad = rows.filter(([term, m, date]) => {
    const d = byModel.get(m);
    const src = d?.evidence.model;
    const [y, mo, day] = date.split('-').map(Number);
    // 型式の根拠は検索語の結果のページ（offset）。2ページ目以降の行がそのページを指すので offset を数字で受ける
    return !d || d.category !== 'proximity' || d.discontinued !== true || 'successorId' in d
      || src?.state !== 'verified' || src.checkedAt === undefined
      || !new RegExp(`^${SEARCH_URL.replace(/[.?]/g, '\\$&')}${term}&disp_lang_cd=1&offset=\\d+$`).test(src.srcUrl ?? '')
      || !src.srcNote.includes(`品番 ${m}・`) || !src.srcNote.includes(`終了時期 ${date.replaceAll('-', '/')}・代替品番 なし`)
      || !d.note.includes(`受注終了日 ${y}年${mo}月${day}日`) || !d.note.includes('代替推奨品はございません');
  });
  check(`近接の検索で代替推奨品の無い旧形 ${rows.length} 件（${Object.entries(SEARCH_PROX_NOALT).map(([t, l]) => `${t} ${l.length}`).join('・')}）は、受注終了の印があって後継を持たず、型式の根拠がその検索語の結果のページ（offset）の行を指し、note に行の受注終了日と「代替推奨品はございません」がある`,
    rows.length > 0 && new Set(models).size === rows.length && bad.length === 0, bad.map(([, m]) => m).join('・'));

  // 値は、その形名の品番ページのスペック詳細が根拠。値の無い形を登録しない（D120「代替機種無」の決まり）
  const specBad = models.filter((m) => {
    const d = byModel.get(m);
    const es = d?.evidence.specs;
    const t = NOALT_TYPES.find((x) => x.re.test(m));
    if (!d || !t || es?.state !== 'verified' || es.srcUrl !== `${PART_PAGE_URL}${m.toLowerCase()}` || es.checkedAt === undefined) return true;
    const nc = /B$/.test(m.replace(/x10$/, '').replace(/-C5$/, '').replace(/-R$/, ''));
    const output = t.wire === 'NPN' ? `NPN ${nc ? 'NC' : 'NO'}(3線式)` : `${nc ? 'N.C.' : 'N.O.'}(${t.wire})`;
    const s = d.specs;
    return s.sensingDistanceMM !== t.dist || s.voltage !== t.voltage || s.outputSpec !== output || s.tempMaxC !== 70
      || Object.keys(s).sort().join() !== 'outputSpec,sensingDistanceMM,tempMaxC,voltage';
  });
  check(`その ${models.length} 件の値（検出距離・電源電圧・出力・使用周囲温度）は、その形名の品番ページのスペック詳細を根拠に持ち、シリーズのページの仕様の表の種類ごとの値（B は離れてON）と一致する`,
    specBad.length === 0, specBad.join('・'));

  // 候補は後継か互換系列からしか出ない（`sensorGate`）。どちらも持たないので、候補0件・他の型式の候補にも出ない
  const ids = new Set(models.map((m) => byModel.get(m)?.id));
  const own = models.filter((m) => { const d = byModel.get(m); return !d || d.compatKey || d.specs.compatGroup || candidates(d).length > 0; });
  const leaks = CATEGORIES.flatMap((c) => devicesOf(c)).flatMap((m) => candidates(m).filter((x) => ids.has(x.id)).map((x) => `${m.model} ← ${x.model}`));
  check(`その ${models.length} 件は互換系列を持たず、候補は0件で、どの型式の候補にも出ない（代替が無い案内だけ）`,
    own.length === 0 && leaks.length === 0, [...own, ...leaks.slice(0, 5)].join('・'));

  // 逆向き：代替推奨品の無い行の一覧に無い GXL・GL の後継なしの旧形が data に紛れていない
  const stray = pana.filter((d) => /^(GXL|GL)-/.test(d.model) && d.category === 'proximity' && d.discontinued && !d.successorId && !models.includes(d.model));
  check('パナソニックの GXL・GL で後継を持たない受注終了品は、すべて代替推奨品の無い行の一覧にある（一覧に無い形 0 件）',
    stray.length === 0, stray.map((d) => d.model).join('・'));

  const held = Object.keys(SEARCH_PROX_NOALT_HELD);
  check(`代替推奨品の無い行のうち値が取れない ${held.length} 件（値なし ${held.filter((m) => SEARCH_PROX_NOALT_HELD[m] === '値なし').join('・')}、アンプ単体 ${held.filter((m) => SEARCH_PROX_NOALT_HELD[m] === 'アンプ単体').join('・')}）は登録していない`,
    held.every((m) => !byModel.has(m)) && held.every((m) => !models.includes(m)), held.filter((m) => byModel.has(m)).join('・'));
}

{
  const bad = alts.map((m) => byModel.get(m)).filter((d) => !d || 'discontinued' in d || 'successorId' in d);
  check(`代替 ${alts.length} 件は受注終了・後継の印を持たない`, alts.length > 0 && bad.length === 0, bad.map((d) => d?.model).join('・'));
}

{
  const bad = [...pdfPairs, ...proxPairs].filter(([year, from]) => {
    const d = byModel.get(from);
    const src = d?.evidence.model;
    if (year.startsWith('search:')) {
      // 検索の行は、その検索語の結果のページ（offset）を指し、note に検索の行の受注終了日がある
      const term = year.slice('search:'.length);
      return !src?.srcUrl?.startsWith(`${SEARCH_URL}${term}&`) || !/&offset=\d+$/.test(src.srcUrl)
        || !src.srcNote.includes(`品番 ${from}・`) || src.checkedAt === undefined || src.state !== 'verified'
        || !/受注終了日 \d{4}年\d{1,2}月\d{1,2}日/.test(d.note);
    }
    if (!src?.srcUrl?.startsWith('https://industry.panasonic.com/') || !src.srcUrl.endsWith(`/completion_${year}.pdf`)
      || !src.srcNote.includes(from) || src.checkedAt === undefined) return true;
    return !d.note.includes(`受注終了時期 ${year}年`) || (!MIGRATED_OLD.includes(from) && src.state !== 'verified');
  });
  check(`旧形 ${pdfPairs.length + proxPairs.length} 件（年の PDF と近接の検索）の型式の根拠は、その行が載っている年の公式 PDF か受注終了品の検索の結果のページを指し、note に受注終了時期がある（移行由来の ${MIGRATED_OLD.join('・')} は状態を除く）`,
    bad.length === 0, bad.map(([, f]) => f).join('・'));
  // 光電の検索の行は、根拠がその行の載る検索結果のページ（offset）を指し、srcNote に行の品番・終了日・代替品番を写し、
  // note に行の終了日と代替品番がある。offset を数字で受けるのは、2ページ目以降の行がそのページを指すため（近接の行と同じ）
  const badSearch = photoPairs.filter(([series, from, to, date]) => {
    const d = byModel.get(from);
    const src = d?.evidence.model;
    const [y, m, day] = date.split('-').map(Number);
    return !src || src.state !== 'verified' || src.checkedAt === undefined
      || !new RegExp(`^${SEARCH_URL.replace(/[.?]/g, '\\$&')}${encodeURIComponent(SEARCH_PHOTO_TERMS[series])}&disp_lang_cd=1&offset=\\d+$`).test(src.srcUrl ?? '')
      || !src.srcNote.includes(`品番 ${from}｜`) || !src.srcNote.includes(`終了日 ${date.replaceAll('-', '/')}｜`) || !src.srcNote.includes(`代替品番 ${to}｜`)
      || !d.note.includes(`受注終了日 ${y}年${m}月${day}日`) || !d.note.includes(`代替品番は ${to}（`);
  });
  check(`光電の検索の旧形 ${photoPairs.length} 件の型式の根拠は、その系列の検索語の公式の受注終了品の検索の、行の載るページ（offset）を指し、行の品番・終了日・代替品番を写し、note に行の受注終了日と代替品番がある`,
    photoPairs.length > 0 && badSearch.length === 0, badSearch.map(([, f]) => f).join('・'));
  check(`光電の検索で代替推奨品が無く仕様の表にも形名の無い ${SEARCH_PHOTO_HELD.length} 件（${SEARCH_PHOTO_HELD.join('・')}）は登録していない`,
    SEARCH_PHOTO_HELD.every((m) => !byModel.has(m)), SEARCH_PHOTO_HELD.filter((m) => byModel.has(m)).join('・'));
  const added = [...pairs.map(([, f]) => f).filter((m) => !MIGRATED_OLD.includes(m)), ...alts].map((m) => byModel.get(m));
  // 仕様の値を持つなら、公式の仕様の表を根拠に持つ。値が無い形（`NO_SPECS`）は根拠も unverified のまま
  const specBad = added.filter((d) => d.evidence.model.srcUrl && (Object.keys(d.specs).length > 0
    ? d.evidence.specs.state !== 'verified' || !d.evidence.specs.srcUrl?.startsWith('https://industry.panasonic.com/')
    : d.evidence.specs.state !== 'unverified'));
  const empty = added.filter((d) => Object.keys(d.specs).length === 0).map((d) => d.model);
  check(`仕様の値を持つ形は公式の仕様の表を根拠に持ち、値を持たないのは仕様ページに形名の無い ${NO_SPECS_COUNT} 件（PM-24・PM-44 の -C3、GS の -C5・-C8、近接の検索の GXL・GL・GH・GA-1□、光電の検索の旧形の -C5・-J・-Y など）だけ`,
    NO_SPECS.length === NO_SPECS_COUNT && specBad.length === 0 && JSON.stringify(empty) === JSON.stringify(NO_SPECS),
    `${specBad.map((d) => d.model).join('・')} ／ 値なし: ${empty.join('・')}`);
}

/* ---------- 候補の出方 ---------- */

{
  const olds = pairs.filter(([, f]) => !MIGRATED_OLD.includes(f));
  const bad = olds.filter(([, from, to]) => {
    const got = candidates(byModel.get(from)).map((c) => c.model);
    return got.length !== 1 || got[0] !== to;
  });
  check(`旧形 ${olds.length} 件の候補は、表の代替の1件だけ（出力極性・配線本数で後継が落ちていない）`, bad.length === 0,
    bad.map(([, f]) => f).join('・'));
  const first = MIGRATED_OLD.map((m) => [m, candidates(byModel.get(m))[0]]);
  check(`移行由来の ${MIGRATED_OLD.join('・')} は、候補の先頭が後継`, first.every(([, c]) => c?.isSuccessor), first.map(([m, c]) => `${m}: ${c?.model}`).join('・'));

  const oldIds = new Set(olds.map(([, f]) => byModel.get(f).id));
  const leaks = CATEGORIES.flatMap((c) => devicesOf(c)).flatMap((m) => candidates(m).filter((x) => oldIds.has(x.id)).map((x) => `${m.model} ← ${x.model}`));
  check(`旧形 ${olds.length} 件は、どの型式の候補にも出ない`, oldIds.size > 0 && leaks.length === 0, leaks.slice(0, 5).join('・'));
}

{
  const holders = alts.filter((m) => !(m in MIGRATED_ALTS) && (byModel.get(m).compatKey || byModel.get(m).specs.compatGroup)).sort();
  check(`代替のうち互換系列を持つのは、移行由来の ${Object.keys(MIGRATED_ALTS).join('・')} を除くと標準の形 ${STANDARD_ALTS.length} 件だけ（ケーブル・コネクタ・反射ミラー違い、離れてON、小径、アンプ分離形、コの字形は持たない）`,
    JSON.stringify(holders) === JSON.stringify([...STANDARD_ALTS].sort())
      && STANDARD_ALTS.every((m) => byModel.get(m).compatKey && byModel.get(m).specs.compatGroup),
    `違い: ${[...holders.filter((m) => !STANDARD_ALTS.includes(m)), ...STANDARD_ALTS.filter((m) => !holders.includes(m))].join('・')}`);
  const migBad = Object.entries(MIGRATED_ALTS).filter(([m, dist]) => {
    const d = byModel.get(m);
    return !alts.includes(m) || !d?.compatKey || d.specs.compatGroup !== 'PX角型' || d.specs.sensingDistanceMM !== dist
      || d.specs.outputSpec !== 'NPN NC(3線式)' || d.evidence.specs.srcUrl !== 'https://industry.panasonic.com/jp/ja/products/fasys/sensor/proximity/gx-8';
  }).map(([m]) => m);
  check(`移行由来の代替 ${Object.keys(MIGRATED_ALTS).join('・')} は、公式の GX-F/H の仕様の表の値（検出距離・NPN 離れてON）に直してあり、移行元の互換系列を持ったまま`,
    migBad.length === 0, migBad.join('・'));
  // 移行由来の2件も系列を持つので回す（検査名の「互換系列を持つ代替は、すべて」のとおり）
  const none = [...STANDARD_ALTS, ...Object.keys(MIGRATED_ALTS)].filter((m) => candidates(byModel.get(m)).length === 0);
  check('互換系列を持つ代替は、すべて候補が1件以上ある', none.length === 0, none.join('・'));
}

/* ---------- 端子台の形の配線の表示 ---------- */

{
  // 端子台の形にはリード線が無い。移行元の EQ-502 は茶・青・黒を持っていて、詳細の「電線の被覆色」が
  // 3線式の相手に「既設品と同一です。」と出していた（リレー出力・AC 電源の形を色のとおりに結ぶおそれ）
  const terminal = pana.filter((d) => /端子台/.test(d.specs.outputSpec ?? ''));
  const panels = (m, c) => getCategory(m.category).detailPanels(m, c).filter((p) => p.title === '電線の被覆色');
  const photos = devicesOf('photo');
  const shown = terminal.flatMap((t) => photos.filter((x) => x.id !== t.id && (panels(t, x).length || panels(x, t).length)).map((x) => `${t.model} と ${x.model}`));
  // 被覆色どうしの組では今までどおり出ること（パネルごと消えて通るのを防ぐ）
  const wired = panels(byModel.get('CX-441'), byModel.get('CX-411'));
  check(`端子台接続の ${terminal.length} 件（${terminal.map((d) => d.model).join('・')}）は、基準機でも候補でも「電線の被覆色」（既設品と同一です）を出さない`,
    terminal.some((d) => d.model === 'EQ-502') && shown.length === 0 && wired.length === 1 && wired[0].body.includes('既設品と同一'),
    `${shown.slice(0, 5).join('・')} ／ 被覆色のある組のパネル: ${wired.length}`);
}

console.log(failures.length
  ? `\nパナソニックの受注終了品の検査に失敗: ${failures.length} / ${n} 項目\n  ${failures.join('\n  ')}`
  : `\nパナソニックの受注終了品の検査成功: ${n} / ${n} 項目すべて PASS`);
if (failures.length) process.exit(1);
