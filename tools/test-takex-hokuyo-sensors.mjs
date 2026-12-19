/**
 * 竹中電子工業・北陽電機の生産終了品（光電センサ・超音波センサ）の検査。
 *
 * 竹中は公式の表の対応（生産終了品型式→代替品型式）をここに書き写し、data と両向きで突き合わせる。data から作らないのは、
 * `successorId` の書き換え・表に無い対応の追加を食い違いとして落とすため（`tools/test-panasonic-sensors.mjs` と同じ考え）。
 * 北陽の代替品はシリーズ名（PEY）だけで型式の対応が書かれていない。後継が付いたら、根拠の無い対応として落とす。
 *
 *   node tools/test-takex-hokuyo-sensors.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import '../src/categories/sensors.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CATEGORIES = ['photo', 'ultrasonic'];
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
 * 竹中の表の対応のうち登録した行（2026-12-20 に読んだ。表の順）。
 * ファイバ・ワイドセンサ・来客カウンタなど、このカテゴリに比べる相手の無い品目と、「BL(R)27」のように
 * 1つの型式と読めない書き方の行、代替が空欄か「営業所へ問い合わせ」の行は登録していない。
 * 「ST10 → GT1N」も登録していない。三菱の電磁接触器 S-T10 とハイフンの違いだけで、登録すると「S-T10」の検索が
 * 確認画面へ直接進まず、2件からの選択になる（`tools/smoke.mjs` の「S-T10 で確認画面に進む」が落ちる）ため。
 */
const TAKEX = [
  // 過去の生産終了品（～2012 年） https://www.takex-elec.co.jp/ja/product/type/discontinued/older
  'AT10D→NA-T20RA,B',
  'AT10F→NA-T20RFA,B',
  'CS-C1→CS-D3',
  'CS-C3N→CS-D3',
  'CS-C3N-PN→CS-D3PN',
  'GR02PN→GS20PN',
  'GR05→GSR05RN',
  'GR2M→GKS-M4RF',
  'GR2MPN→GKS-M4RFPN',
  'GR2MS→GKS-M4RF',
  'GT10→GKS-T10RF',
  'GT10S→GKS-T10RF',
  'IR3MD→GSM2RSN',
  'IR3N→GS20N',
  'IR7→GKS-R10F',
  'IT3D→GT3N',
  'IT3DS→GT3RSN',
  'LD-S33TR→LD-S33R',
  'LT20R→LD-T20R',
  'MU10NR→MU10N',
  'NT30→NT30F',
  'PR01→GS20N',
  'PR01N→GS20N',
  'PT02→GT1N',
  'PT02S→UM2-T50DTV',
  'PT10→GT1N',
  'PT10S→GT1SN',
  'PT30→GT3N',
  'SR01→GN-R40RS',
  'ST02IR→GT1N',
  'ST10IR→GT3N',
  'US-S303AN→USA-S1AN',
  'US-S305AN→USA-S1AN',
  'US-S310AN→USA-S1AN',
  // 生産終了品（U・C の欄） https://www.takex-elec.co.jp/ja/product/type/discontinued
  'UM-T50DNS→UM-T51DNS',
  'UM-T50DNSV→UM-T51DNSV',
  'UM-T50NS→UM-T51NS',
  'UM-T50NSV→UM-T51NSV',
  'UX-R5V→UX3-R5V',
  'UX-R5VPN→UX3-R5VPN',
  'CS-R80→CS-R85',
  'CS-R80PN→CS-R85',
  'CST-R80→CST-R85',
  'CST-R80PN→CST-R85',
];

/** 北陽の「生産・販売を終了しています」のページ（PEX・PX1/PX2・PE4）の形名。代替品は PEY シリーズ。PEX-14TC だけは代替が無い。 */
const HOKUYO = [
  'PEX-105C', 'PEX-105A', 'PEX-263C', 'PEX-263A', 'PEX-501C', 'PEX-501A', 'PEX-002C', 'PEX-14TC',
  'PX1-C', 'PX2-C', 'PX11-C', 'PX21-C', 'PX1-10C', 'PX2-10C', 'PX1-CW', 'PX1-2CW', 'PX1-H3C', 'PX2-H3C', 'PX1-H3CM', 'PX2-H3CM',
  'PX1-H1C', 'PX2-H1C', 'PX1-50H1C', 'PX2-50H1C', 'PX1-H2C', 'PX2-H2C',
  'PE4-10C', 'PE4-H3NM', 'PE4-H1T',
];

/** 仕様の表の検出距離が、同じページの別の欄と食い違う形。どちらが正しいか確かめられないので値を持たせない。 */
const NO_DISTANCE = ['PX1-CW', 'PX1-2CW', 'PEX-14TC'];

const pairs = TAKEX.map((p) => p.split('→'));
const find = (maker, model) => records.find((d) => d.maker === maker && d.model === model);
const takex = (m) => find('竹中TAKEX', m);
const hokuyo = (m) => find('北陽電機', m);
const candidates = (m) => computeCompatibles(m, getCategory(m.category));

console.log('竹中電子工業・北陽電機の生産終了品（光電センサ・超音波センサ）の検査\n');

{
  // 代替が登録済みなら後継、未登録なら note の形名。どちらでもない行を「確かめられないから一致」と扱わない
  const bad = pairs.filter(([from, to]) => {
    const r = takex(from);
    const alt = takex(to);
    return !r || r.discontinued !== true || r.successorId !== alt?.id || !r.note.includes(`代替品型式は ${to}。`)
      || !r.evidence.model.srcNote.includes(`${from} → ${to}`);
  });
  const linked = pairs.filter(([, to]) => takex(to));
  check(`竹中の表の対応 ${pairs.length} 本（後継の表示 ${linked.length}・代替は note だけ ${pairs.length - linked.length}）が data と一致する`,
    pairs.length > 0 && linked.length > 0 && bad.length === 0, bad.map(([f]) => f).join('・'));
  const extra = records.filter((d) => d.maker === '竹中TAKEX' && (d.discontinued || d.successorId) && !pairs.some(([f]) => f === d.model));
  check('竹中の生産終了・後継の印は、写した表の行だけが持つ', extra.length === 0, extra.map((d) => d.model).join('・'));
}

{
  const bad = HOKUYO.filter((m) => {
    const r = hokuyo(m);
    return !r || r.discontinued !== true || 'successorId' in r || !r.note.includes(m === 'PEX-14TC' ? '代替品は無い' : '代替品は PEY シリーズ');
  });
  check(`北陽の生産終了品 ${HOKUYO.length} 件は、代替の PEY をシリーズ名で note に書き、型式の後継を持たない`, HOKUYO.length > 0 && bad.length === 0, bad.join('・'));
  const none = HOKUYO.filter((m) => !('sensingDistanceMM' in (hokuyo(m)?.specs ?? {})));
  check(`北陽の生産終了品で検出距離を持たないのは、公式の表が食い違う ${NO_DISTANCE.length} 件だけ`,
    JSON.stringify([...none].sort()) === JSON.stringify([...NO_DISTANCE].sort()), none.join('・'));
}

{
  // 生産終了品が、ほかの型式の候補を埋めないこと（パナソニックの旧形と同じ方針）
  const olds = [...pairs.map(([f]) => takex(f)), ...HOKUYO.map(hokuyo), hokuyo('PEY-102A')].filter(Boolean);
  const ids = new Set(olds.map((d) => d.id));
  const leaks = CATEGORIES.flatMap((c) => devicesOf(c)).flatMap((m) => candidates(m).filter((x) => ids.has(x.id)).map((x) => `${m.model} ← ${x.model}`));
  check(`生産終了品 ${olds.length} 件は、どの型式の候補にも出ない`, olds.length > 0 && leaks.length === 0, leaks.slice(0, 5).join('・'));
  const wrong = pairs.filter(([f, to]) => {
    const got = takex(f) ? candidates(takex(f)).map((c) => c.model) : null;
    return !got || JSON.stringify(got) !== JSON.stringify(takex(to) ? [to] : []);
  });
  check('竹中の旧形の候補は、登録済みの代替だけ（出力極性・配線本数で後継が落ちていない）', wrong.length === 0, wrong.map(([f]) => f).join('・'));
}

console.log(failures.length
  ? `\n竹中・北陽の生産終了品の検査に失敗: ${failures.length} / ${n} 項目\n  ${failures.join('\n  ')}`
  : `\n竹中・北陽の生産終了品の検査成功: ${n} / ${n} 項目すべて PASS`);
if (failures.length) process.exit(1);
