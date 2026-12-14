/**
 * リレー（`relay`）の候補の条件と段の振り分けの検査。
 *
 * 設計は `docs/design-photo-batch-2026-12-13.md` 7章（D110）。守っていること：
 * - 登録した型式は 7-1 の4件と MM2XP-JE の5件だけ（多くても少なくても落ちる。写真に無い構成の型式を作っていない）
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
import { sameMounting, sameCoil, contactsCover, eligible, contactsOf, formatContacts } from '../src/categories/relay.mjs';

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
const WANT_IDS = ['FUJI-SH4G-DC24-4A', 'FUJI-SH4G-DC24-2A2B', 'FUJI-SCH4XG', 'OMRON-MY4ZN-DC24', 'OMRON-MM2XP-JE'];
check(`登録は ${WANT_IDS.length} 件で、id は ${WANT_IDS.join('・')}（登録順）`,
  JSON.stringify(all.map((d) => d.id)) === JSON.stringify(WANT_IDS), `実際: ${all.map((d) => d.id).join('・')}`);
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
  // 例外は銘板の情報だけで登録した MM2XP-JE の1件だけで、名指しで外す（上の検査が、持たないことを確かめている）
  const single = all.filter((d) => !isSeriesScope(d) && d !== MM2XP);
  const bad = single.filter((d) => {
    const s = d.specs || {};
    const mounts = [Array.isArray(s.sockets) && s.sockets.length > 0, Array.isArray(s.mountHolePatterns) && s.mountHolePatterns.length > 0]
      .filter(Boolean).length;
    return !contactsOf(d) || typeof s.coilVoltage !== 'string' || !s.coilVoltage || mounts !== 1;
  });
  check(`型式単位の ${single.length} 件（MM2XP-JE を除く）はすべて、接点の数 a・b・c（整数）・コイルの表記・取付の形（適用ソケットか取付穴のどちらか一方）を持つ`,
    single.length === 3 && bad.length === 0, bad.map((d) => d.model).join('・'));
  const series = all.filter(isSeriesScope);
  check('シリーズ単位は SCH4XG の1件だけで、接点の構成・コイル電圧を持たない（注文の記号で選ぶため。D110 7-1）',
    series.length === 1 && series[0] === SCH4XG && !('contacts' in SCH4XG.specs) && !('coilVoltage' in SCH4XG.specs),
    series.map((d) => d.model).join('・'));
}

/** 全型式で段を作る。例外（`todoOrder` の抜けなど）はここで1回だけ拾う */
let tiersError = '';
const tiersById = new Map(all.map((m) => {
  try { return [m.id, computeTiers(m, cat, {})]; } catch (e) {
    tiersError ||= `${m.model}: ${e.message}`;
    return [m.id, { successor: [], exact: [], classMatch: [], rework: [] }];
  }
}));
check(`全 ${all.length} 型式で、段が例外で止まらずに作れる`, all.length === 5 && !tiersError, tiersError);
const edges = { successor: [], exact: [], classMatch: [], rework: [] };
for (const m of all) for (const t of Object.keys(edges)) for (const c of tiersById.get(m.id)[t]) edges[t].push(`${m.model}→${c.model}`);

/**
 * 段の本数（実データ）。全部 0 本になる理由：
 * - SH-4/G の 4a と 2a2b は、どちらも c 接点を持たず、互いの b・a をまかなえない（下の検査）
 * - MY4ZN DC24 はソケット形で、SH-4/G は取付穴形（取付の形が違う）
 * - SCH4XG はシリーズ単位で、コアが基準にも候補にもしない（`computeCompatibles`・`tiersOf`）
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

check('実データの段は、後継 0本・すべて一致 0本・分類一致 0本・配線変更 0本',
  Object.values(edges).every((e) => e.length === 0),
  Object.entries(edges).map(([k, v]) => `${k} ${v.length}（${v.join('・')}）`).join(' / '));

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
