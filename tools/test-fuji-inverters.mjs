/**
 * 富士電機インバータの生産終了品と代替の検査（D120 追記29）。
 *
 * 表の書き写しは `tools/fuji-inverter-tables.mjs`。旧形 → 代替・代替の定格を、表 → data と data → 表の両向きで照合する。
 * 片向きだけだと、登録漏れか、表に無い型式の紛れ込みのどちらかを見落とす。
 *
 * 旧形の定格出力電流は `note` にだけ書く。`specs` に持たせると窓の判定に入り、生産終了品が発売中の型式の候補に割り込む
 * （インバータの並び順には「発売中を先に」の決まりが無い）。持たせていないことと、割り込んでいないことの両方を見る。
 *
 *   node tools/test-fuji-inverters.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, devicesOf, store } from '../src/core/store.mjs';
import { getCategory } from '../src/core/registry.mjs';
import { computeCompatibles } from '../src/core/compat.mjs';
import { normLoose } from '../src/core/util.mjs';
import '../src/categories/drive.mjs';
import * as T from './fuji-inverter-tables.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
let n = 0;
function check(name, bad) {
  n++;
  if (bad.length === 0) console.log(`  ${String(n).padStart(2)}. OK  ${name}`);
  else {
    failures.push(name);
    console.log(`  ${String(n).padStart(2)}. NG  ${name} — ${bad.length} 件: ${bad.slice(0, 5).join(' / ')}`);
  }
}

loadDevices(JSON.parse(readFileSync(join(ROOT, 'data', 'inverter.json'), 'utf8')));
const cat = getCategory('inverter');
const all = devicesOf('inverter');
const fuji = all.filter((d) => d.maker === '富士電機');
const find = (m) => fuji.filter((d) => d.model === m);
const get = (m) => find(m)[0];
const cands = new Map(all.map((d) => [d.id, computeCompatibles(d, cat)]));
/** 形名の容量の数字。FRN・FVR の直後にある */
const kwOf = (m) => Number(/^F(?:RN|VR)(\d+(?:\.\d+)?)/.exec(m)?.[1]);
/** 形名の電圧の記号。4 = 3相400V、7 = 単相200V、6 = 単相100V（置き換え形式一覧の見出しの系列） */
const SUPPLY = { 2: ['3相', 200], 4: ['3相', 400], 7: ['単相', 200], 6: ['単相', 100] };
const supplyOf = (m) => SUPPLY[/-(\d)/.exec(m)?.[1]];
const diff = (have, want, label) => [...want.filter((m) => !have.includes(m)).map((m) => `${m}: ${label}に無い`),
  ...have.filter((m) => !want.includes(m)).map((m) => `${m}: 表に無い`)];
const RATINGS = T.FUJI_RATINGS.map(([m, kw, a, kva, v]) => [m, Number(kw), Number(a), Number(kva), v]);
const G2P = T.FUJI_G2P.map(([m, kw]) => [m, Number(kw)]);
const olds = T.FUJI_OLD.map((r) => r[0]);
const discontinued = fuji.filter((d) => d.discontinued);
const current = fuji.filter((d) => !d.discontinued);

/** 系列ごとの行数。表の書き写しから行が黙って抜けると、両向きの照合は data も一緒に減ったときに通る */
const SERIES_ROWS = {
  'FVR-C9S': [T.FUJI_C, 10], 'FVR-C11S': [T.FUJI_C, 17], 'FRENIC-Mini C1': [T.FUJI_C, 51],
  'FRENIC-Multi': [T.FUJI_MULTI, 102],
  'FRENIC5000G9S': [T.FUJI_G, 40], 'FRENIC5000G11S': [T.FUJI_G, 46], 'FRENIC-MEGA G1': [T.FUJI_G, 45],
  'FRENIC5000P9S': [T.FUJI_P, 31], 'FRENIC5000P11S': [T.FUJI_P, 37], 'FRENIC-Eco': [T.FUJI_P, 45],
};
/** 形名の容量と電圧の間の記号 → 系列 */
const MARK = { C9S: 'FVR-C9S', C11S: 'FVR-C11S', C1S: 'FRENIC-Mini C1', C1E: 'FRENIC-Mini C1', E1S: 'FRENIC-Multi', E1E: 'FRENIC-Multi',
  G9S: 'FRENIC5000G9S', G11S: 'FRENIC5000G11S', G1S: 'FRENIC-MEGA G1', P9S: 'FRENIC5000P9S', P11S: 'FRENIC5000P11S', F1S: 'FRENIC-Eco',
  C2S: 'FRENIC-Mini C2', C2E: 'FRENIC-Mini C2', E3S: 'FRENIC-Ace E3', E3E: 'FRENIC-Ace E3', G2S: 'FRENIC-MEGA G2', G2P: 'FRENIC-MEGA G2P' };
const seriesOf = (m) => MARK[/^F(?:RN|VR)[\d.]+?([A-Z]\d+[A-Z])-/.exec(m)?.[1]];

console.log(`富士電機のインバータ ${fuji.length} 件（生産終了 ${discontinued.length}・発売中 ${current.length}）を検査\n`);

/** 表が空だと、その表を回す検査は1件も見ずに通る。どの表も1件以上あることを先に固定する */
const TABLES = Object.entries(T).filter(([, v]) => Array.isArray(v));
check(`表の書き写し ${TABLES.length} 本がどれも空でない`, [
  ...(TABLES.length === 12 ? [] : [`表が ${TABLES.length} 本（期待 12 本）`]),
  ...TABLES.filter(([, v]) => v.length === 0).map(([k]) => `${k}: 0件`)]);

check(`置き換え形式一覧の旧形 ${olds.length} 件と data の富士電機の生産終了品が両向きで一致し、系列ごとの行数も表どおり（${Object.entries(SERIES_ROWS).map(([s, [, c]]) => `${s} ${c}`).join('・')}）`,
  [...diff(discontinued.map((d) => d.model), olds, 'data'),
    ...(new Set(olds).size === olds.length ? [] : ['表の書き写しに同じ旧形が2度ある']),
    ...Object.entries(SERIES_ROWS).flatMap(([s, [rows, count]]) => {
      const t = rows.filter((r) => seriesOf(r[0]) === s).length;
      const d = discontinued.filter((x) => x.series === s).length;
      return t === count && d === count ? [] : [`${s}: 表 ${t}・data ${d}（期待 ${count}）`];
    }),
    ...(Object.values(SERIES_ROWS).reduce((a, [, c]) => a + c, 0) === olds.length ? [] : ['系列ごとの行数の合計が表の行数と違う'])]);

check(`旧形 ${olds.length} 件の後継は表の代替で、候補はその1件だけ`, T.FUJI_OLD.flatMap(([from, to]) => {
  const d = get(from);
  const got = d ? cands.get(d.id).map((c) => c.model) : [];
  return d?.successorId && store.byId.get(d.successorId)?.model === to && got.join(' ') === to ? [] : [`${from}: 候補=${got.join(' ') || '(0件)'} 期待 ${to}`];
}));

check('旧形と代替は、電源の相数と電圧の系列が同じ（置き換えで単相・三相や電圧が変わる行が無い）', T.FUJI_OLD.flatMap(([from, to]) => {
  const bad = [from, to].filter((m) => {
    const [p, v] = supplyOf(m) ?? [];
    const s = get(m)?.specs;
    return !s || !s.voltage.startsWith(p) || s.voltClass !== v;
  });
  return supplyOf(from) === supplyOf(to) && bad.length === 0 ? [] : [`${from} → ${to}`];
}));

/** 1.5kW と 15kW の取り違えを止める。旧形・代替とも、形名の数字と data の容量が同じであること */
check(`富士電機 ${fuji.length} 件の適用モータ容量は形名の容量の数字と同じで、旧形は出典の欄にその由来を書いている（D120 追記29）`, [
  ...fuji.filter((d) => !(kwOf(d.model) > 0) || d.specs.ratedPowerKW !== kwOf(d.model)).map((d) => `${d.model}: ${d.specs.ratedPowerKW}kW`),
  ...discontinued.filter((d) => !d.evidence.specs.srcNote?.includes('容量は形名の容量の数字から')).map((d) => `${d.model}: 由来の記載が無い`)]);

/**
 * 小数点を落とすと同じ綴りになる行の片方だけを登録すると、もう片方を打ったときに容量が10倍違う型式へ黙って進む。
 * D120 追記34 で、小数点の位置が入力と違う型式は確定させずに一覧で選ばせる決まりになり、FUJI_DECIMAL_TWINS の2件はそれで登録した。
 * 名指しの2件だけを外し、名指しした組が本当に「保留の行と同じ綴り」であることも見る（宣言だけが残って、何も外していないのに通るのを防ぐ）。
 */
const heldByLoose = new Map(T.FUJI_HELD.map(([m]) => [normLoose(m), m]));
const twins = Object.entries(T.FUJI_DECIMAL_TWINS);
check(`登録していない ${T.FUJI_HELD.length} 行は data に無く、小数点を落とすと同じ綴りになる型式も、追記34 で登録した ${twins.length} 件（${twins.map(([m]) => m).join('・')}）のほかは登録していない。同じ綴りになる代替 ${T.FUJI_SIBLINGS.length} 件は両方そろっている`, [
  ...T.FUJI_HELD.filter(([m, , why]) => !why || all.some((d) => d.model === m) || olds.includes(m)).map(([m]) => `${m}: 登録があるか、理由が無い`),
  ...all.filter((d) => heldByLoose.has(normLoose(d.model)) && T.FUJI_DECIMAL_TWINS[d.model] !== heldByLoose.get(normLoose(d.model)))
    .map((d) => `${d.model}: 登録していない ${heldByLoose.get(normLoose(d.model))} と同じ綴りになる`),
  ...twins.filter(([m, held]) => !olds.includes(m) || !get(m) || heldByLoose.get(normLoose(m)) !== held || m === held || !get(m).note.includes(`小数点の位置だけが違う ${held}`))
    .map(([m, held]) => `${m}: 表に無い・登録が無い・${held} と同じ綴りにならない、または note が ${held} を案内しない`),
  ...T.FUJI_SIBLINGS.filter((m) => all.filter((d) => normLoose(d.model) === normLoose(m)).length !== 2).map((m) => `${m}: 組になる型式がそろっていない`)]);

/** 置き換え形式一覧の綴りが誤記の行（D120 追記37）。誤記の綴りでは登録せず、note と出典が一覧の綴りと、登録の根拠にした生産終了品ページを言う */
const misspelt = Object.entries(T.FUJI_MISSPELT);
check(`置き換え形式一覧の綴りが誤記の ${misspelt.length} 件（${misspelt.map(([m, s]) => `${s} → ${m}`).join('・')}）は、生産終了品ページの綴りで登録し、誤記の綴りの登録は無く、note と出典が一覧の綴りを言う`, [
  ...(misspelt.length ? [] : ['対象が0件']),
  ...misspelt.filter(([m, s]) => !olds.includes(m) || !get(m) || all.some((d) => d.model === s) || T.FUJI_HELD.some((r) => r[0] === s)
    || !get(m).note.includes(`「${s}」`) || !get(m).evidence.model.srcNote.includes(s) || !get(m).evidence.model.srcNote.includes('frenic-megag1.html'))
    .map(([m, s]) => `${m}: 表・data・note・出典のどれかが ${s} の扱いと合わない`)]);

/**
 * 定格容量は √3×220V（400V 級は 440V）×定格電流（仕様ページの注2）。1列ずれて読むと隣の容量の値になる。
 * ±10% は、表の定格容量が2桁に丸めてあるぶん（0.1kW の 1.0A・0.4kVA は計算値 0.38）。
 */
check(`発売中の ${current.length} 件は仕様ページの表と両向きで一致し、定格電流・定格容量・主電源も表どおりで、電流と定格容量の組が計算と合う`, [
  ...diff(current.map((d) => d.model), [...RATINGS, ...G2P].map((r) => r[0]), 'data'),
  ...RATINGS.flatMap(([m, kw, a, kva, v]) => {
    const s = get(m)?.specs ?? {};
    const calc = (Math.sqrt(3) * (supplyOf(m)[1] === 400 ? 440 : 220) * a) / 1000;
    const ok = s.ratedPowerKW === kw && s.ratedCurrentA === a && s.ratedCapacityKVA === kva && s.voltage === v
      && !('loadClass' in s) && Math.abs(calc - kva) / calc < 0.1;
    return ok ? [] : [`${m}: ${JSON.stringify(s)} 期待 ${kw}kW ${a}A ${kva}kVA ${v}`];
  })]);

/** 隣の定格（HND 仕様・低減した値）が混ざると、値が表の1つ隣になる。代表を名指しで見る */
check('Ace E3・MEGA G2 は HHD 仕様、Mini C2 は（ ）の外の値で、HND 仕様や低減した値が混ざっていない', [
  ['FRN3.7C2S-2J', 17], ['FRN0.1C2S-7J', 0.8], ['FRN3.7E3S-2J', 17.5], ['FRN5.5E3S-4J', 14.8], ['FRN55G2S-4J', 112], ['FRN90G2S-2J', 346],
].filter(([m, a]) => RATINGS.some((r) => r[0] === m) && get(m)?.specs.ratedCurrentA !== a).map(([m, a]) => `${m}: ${get(m)?.specs.ratedCurrentA}A 期待 ${a}A`));

check('取付互換アタッチメントの形名は replacementNote が表どおり。形名の無い「必要」「図面」「無し」は note が言い、「有り・不要」の旧形はどちらも持たない', T.FUJI_OLD.flatMap(([from, , fit, att]) => {
  const d = get(from);
  if (!d) return [`${from}: 登録が無い`];
  const part = /^MA-[EF]\d-[\d.]+/.exec(att)?.[0];
  const rn = d.replacementNote?.partModel;
  const warns = /取付けの互換性は無|取付穴を現物で確かめる/.test(d.note);
  const ok = part ? rn === part && fit === '無し' && warns : !d.replacementNote && warns === !(fit === '有り' && att === '不要');
  return ok ? [] : [`${from}: 表 ${fit}・${att} / data ${rn ?? 'なし'}`];
}));

/** シリーズの生産終了・修理用部品の供給の時期（discontinued_compatible.html「新旧機種対応表」の書き写し） */
const ENDS = {
  'FVR-C9S': ['1999年11月', '2006年11月'], 'FVR-C11S': ['2003年12月', '2010年12月'], 'FRENIC-Mini C1': ['2015年12月', '2022年12月'],
  'FRENIC-Multi': ['2016年9月', '2023年9月'], 'FRENIC5000G9S': ['2000年5月', '2007年5月'], 'FRENIC5000G11S': ['2010年3月', '2017年3月'],
  'FRENIC-MEGA G1': ['2023年9月', '2030年9月'], 'FRENIC5000P9S': ['2000年5月', '2007年5月'], 'FRENIC5000P11S': ['2010年3月', '2017年3月'],
  'FRENIC-Eco': ['2024年3月', '2031年3月'],
};
check('旧形の note に、新旧機種対応表の生産終了と修理用部品の供給の時期がある', discontinued.filter((d) => {
  const [end, parts] = ENDS[d.series] ?? [];
  return !end || !d.note.includes(`生産終了は ${end}、修理・補用部品の供給は ${parts}まで`);
}).map((d) => d.model));

const amps = T.FUJI_OLD_AMPS.map(([m, a]) => [m, Number(a)]);
check(`旧形は定格出力電流・定格容量を specs に持たず、公式マニュアルに値のある ${amps.length} 件だけが note に書く。発売中の候補として比べる代替の定格出力電流は旧形以上`, [
  ...discontinued.filter((d) => 'ratedCurrentA' in d.specs || 'ratedCapacityKVA' in d.specs).map((d) => `${d.model}: specs に電流・容量がある`),
  ...discontinued.filter((d) => /定格出力電流は/.test(d.note) !== amps.some((r) => r[0] === d.model)).map((d) => `${d.model}: note の有無が表と違う`),
  ...amps.flatMap(([m, a]) => {
    const d = get(m);
    const next = store.byId.get(d?.successorId);
    // HND 仕様に切り替えて使う代替（P9S）は HHD 仕様の電流と比べられない。容量の検算は下の HND の表で見る
    const hnd = d?.specs.loadClass;
    return d?.note.includes(`定格出力電流は ${a}A`) && (hnd || next?.specs.ratedCurrentA >= a) ? [] : [`${m}: ${a}A → ${next?.model} ${next?.specs.ratedCurrentA}A`];
  })]);

/** 割り込みの有無。0件で通らないよう、発売中の富士電機どうしの候補が実際に出ていることも見る */
const dead = new Set(discontinued.map((d) => d.id));
check('富士電機の生産終了品は、どの型式の候補にも出ない（後継の指定も受けていない）', [
  ...all.flatMap((m) => cands.get(m.id).filter((c) => dead.has(c.id)).map((c) => `${m.model} ← ${c.model}`)),
  ...(current.some((m) => cands.get(m.id).some((c) => c.maker === '富士電機')) ? [] : ['発売中の富士電機どうしの候補が1件も出ない'])]);

const HND = new Map(T.FUJI_HND.map(([m, kw, a]) => [m, { kw: Number(kw), a: Number(a) }]));
const light = T.FUJI_P.map((r) => r[0]);
/**
 * ファン・ポンプ用の旧形（P9S・P11S・Eco）は過負荷 110〜120% の定格なので「軽負荷」（追記12・29）。
 * 代替の G2S は HND 仕様に切り替えて使い、形式の数字は旧形より小さい。
 */
check(`負荷区分「軽負荷」は P9S・P11S・Eco の ${light.length} 件と、HND 仕様しか無い G2P ${G2P.length} 件だけが持ち、G2P は定格出力電流・定格容量を持たない`, [
  ...diff(fuji.filter((d) => d.specs.loadClass === '軽負荷').map((d) => d.model), [...light, ...G2P.map((r) => r[0])], '軽負荷'),
  ...fuji.filter((d) => 'loadClass' in d.specs && d.specs.loadClass !== '軽負荷').map((d) => `${d.model}: ${d.specs.loadClass}`),
  ...G2P.filter(([m, kw]) => { const s = get(m)?.specs; return s?.ratedPowerKW !== kw || 'ratedCurrentA' in s || 'ratedCapacityKVA' in s; }).map(([m]) => `${m}: 値が表と違う`)]);
const smaller = T.FUJI_P.filter(([from, to]) => kwOf(to) < kwOf(from));
const domestic = new Map(amps);
const overseas = new Map(T.FUJI_OLD_AMPS_OVERSEAS.map(([m, a]) => [m, Number(a)]));
/**
 * 標準適用モータが足りていても、定格電流は旧形を下回ることがある（モータの極数・効率で電流が変わる）。
 * note の文は、旧形の定格電流が国内の形名で分かる・海外向けの資料だけにある・分からない、のどれかと、大小で決まる。
 * 「容量不足ではない」と言い切ってよいのは、国内の形名の電流が分かり、後継がそれ以上の行だけ。
 */
const ampText = (from, to) => {
  const z = HND.get(to).a;
  if (domestic.has(from)) {
    const y = domestic.get(from);
    return z >= y ? `定格電流も後継 ${z}A が旧形 ${y}A 以上なので、容量不足ではない。` : `ただし定格電流は旧形 ${y}A に対し後継 ${z}A なので、モータの電流を確かめる。`;
  }
  if (overseas.has(from)) {
    const y = overseas.get(from);
    return z >= y ? `定格電流は、海外向けの公式資料の旧形 ${y}A に対し後継 ${z}A。国内の形名の旧形の値は確かめていないので、モータの定格電流と比べる。`
      : `ただし定格電流は、海外向けの公式資料の旧形 ${y}A に対し後継 ${z}A なので、モータの電流を確かめる。`;
  }
  return '旧形の定格電流は資料で確かめていないので、モータの定格電流と比べる。';
};
const kinds = { 国内: smaller.filter(([m]) => domestic.has(m)), 海外: smaller.filter(([m]) => !domestic.has(m) && overseas.has(m)), 不明: smaller.filter(([m]) => !domestic.has(m) && !overseas.has(m)) };
check(`代替の形式の数字が旧形より小さい ${smaller.length} 件は、HND 仕様の標準適用モータが旧形の容量以上で、note が HND 仕様への切り替え（F80）と定格電流の比べた結果（国内の形名の値と ${kinds.国内.length} 件・海外向けの資料の値と ${kinds.海外.length} 件・旧形の値が不明 ${kinds.不明.length} 件）を表どおりに言う`, [
  ...Object.entries(kinds).filter(([, v]) => v.length === 0).map(([k]) => `${k}: 対象が0件`),
  ...smaller.filter(([from, to]) => {
    const note = get(from)?.note ?? '';
    const h = HND.get(to);
    return !h || !(h.kw >= kwOf(from)) || !note.includes('F80') || !note.includes(`HND 仕様の標準適用モータは ${h.kw}kW。${ampText(from, to)}`);
  }).map((r) => `${r[0]} → ${r[1]}`)]);
const assured = new Set(kinds.国内.filter(([from, to]) => HND.get(to).a >= domestic.get(from)).map((r) => r[0]));
check(`「容量不足ではない」と言い切るのは、国内の形名の定格電流が分かり後継がそれ以上の ${assured.size} 件だけ`, [
  ...(assured.size > 0 ? [] : ['対象が0件']),
  ...fuji.filter((d) => /容量不足ではない/.test(d.note) !== assured.has(d.model)).map((d) => d.model)]);
check('P9S・P11S・Eco 以外の旧形の代替は、形式の数字が旧形の容量以上',
  T.FUJI_OLD.filter((r) => !T.FUJI_P.includes(r) && kwOf(r[1]) < kwOf(r[0])).map((r) => `${r[0]} → ${r[1]}`));

check('出典は富士電機の公式サイト（日本・欧州）だけで、形名と後継の根拠は置き換え形式一覧のページを指す', fuji.flatMap((d) => {
  const urls = JSON.stringify(d.evidence).match(/https?:\/\/[^"\s）。]+/g) ?? [];
  const host = urls.every((u) => ['www.fujielectric.co.jp', 'www.fujielectric-europe.com'].includes(new URL(u).hostname));
  const page = !d.discontinued || /\/discontinued_frenic-[a-z-]+\.html$/.test(d.evidence.model.srcUrl ?? '');
  return urls.length && host && page && d.evidence.model.state === 'verified' ? [] : [d.model];
}));

console.log(failures.length
  ? `\n富士電機のインバータの検査に失敗: ${failures.length} / ${n} 項目\n  ${failures.join('\n  ')}`
  : `\n富士電機のインバータの検査成功: ${n} / ${n} 項目すべて PASS`);
if (failures.length) process.exit(1);
