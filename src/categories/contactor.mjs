/** 電磁接触器 / 電磁開閉器。容量帯（定格使用電流）で候補を絞る。 */
import { registerCategory, numericStanding } from '../core/registry.mjs';
import { withinWindow, preferTrue, ascending } from '../core/compat.mjs';
import { evidenceRank } from '../core/evidence.mjs';
import { num } from '../core/util.mjs';

/** メーカーごとに容量の刻みが違う（日立HC10=13A / 三菱S-N10=11A）ため窓で見る */
export const CURRENT_WINDOW = 0.3;

const currentSpec = {
  key: 'ratedCurrentA', label: '定格使用電流', unit: 'A', primary: true,
  format: (v) => `${num(v)}A`,
  distance: (a, b) => Math.abs(a - b),
};

const powerSpec = { key: 'ratedPowerKW', label: '適用モータ容量', unit: 'kW', format: (v) => `${num(v)}kW` };

/**
 * 比べる量を決める（D106）。定格使用電流が両方にあれば電流で、どちらかに無ければ
 * 適用モータ容量が両方にあるときだけ容量で比べる。どちらも無ければ比べない（null）。
 *
 * 銘板だけで登録した型式（D105）には、銘板に AC3 の定格使用電流が書かれていないものがある
 * （富士 SC-6N、安川 HI-10-2ETTU）。電流だけで比べると、この型式は候補が0件のままになり、
 * ほかの型式の候補にも出ない。容量（kW）も銘板の表記で、メーカーの選定はもともと容量で
 * 行うので、電流が無い組に限って容量で比べる。
 * 片方にだけ電流があっても容量に落とすのは、A→B と B→A で同じ量を比べるため
 * （窓の対称。`tools/test-compat.mjs` 7章）。値の無い側を 0 で補う経路は作らない。
 */
export function comparedQuantity(a, m) {
  const has = (d, k) => typeof d.specs?.[k] === 'number';
  if (has(a, 'ratedCurrentA') && has(m, 'ratedCurrentA')) return 'ratedCurrentA';
  if (has(a, 'ratedPowerKW') && has(m, 'ratedPowerKW')) return 'ratedPowerKW';
  return null;
}

function baseGate(a, m) {
  if (a.id === m.successorId) return true; // メーカー公表の後継品は無条件で候補
  const key = comparedQuantity(a, m);
  if (!key) return false;
  return withinWindow(a.specs[key], m.specs[key], CURRENT_WINDOW);
}

/**
 * 容量で比べた候補（D106）に出す注意。電流で比べた候補と同じ顔で並ぶと、
 * 定格使用電流を確かめた候補に見えるので、カードの中で比べた量を言う。
 */
function basePanels(m, c) {
  if (c.isSuccessor || comparedQuantity(c, m) !== 'ratedPowerKW') return [];
  return [{
    tone: 'warn',
    title: '適用モータ容量で比べた候補',
    body: '定格使用電流がどちらかに登録されていないので、適用モータ容量（kW）で比べています。'
      + '交換する前に、候補の定格使用電流が負荷の電流に足りるかをカタログ・銘板で確認してください。',
  }];
}

function auxLabel(aux) {
  return aux ? `${aux.a}a${aux.b}b` : '―';
}

/** 2機種の同じ量の差。どちらかに値が無ければ null（比べていない）。 */
function absDiff(a, m, key) {
  const x = a.specs?.[key];
  const y = m.specs?.[key];
  return typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) : null;
}

function baseEnrich(a, m) {
  return {
    auxMatch: !!a.specs?.aux && !!m.specs?.aux && a.specs.aux.a === m.specs.aux.a && a.specs.aux.b === m.specs.aux.b,
    // 差は、比べた量が両方にあるときだけ持つ（D106）。無い側を 0 で補うと、容量で比べた組の
    // 並びが「候補の電流が小さい順」になり、カードが言う「適用モータ容量で比べた」と食い違う。
    // 電流で比べた候補は電流の差で、容量で比べた候補はその後ろに容量の差で並ぶ（null は後ろ）。
    currentDiff: absDiff(a, m, 'ratedCurrentA'),
    powerDiff: comparedQuantity(a, m) === 'ratedPowerKW' ? absDiff(a, m, 'ratedPowerKW') : null,
  };
}

/** 電磁接触器と電磁開閉器の候補の並び順。使うのはこの2カテゴリだけ。 */
function baseRank(a, b) {
  return (
    preferTrue(a.isSuccessor, b.isSuccessor) ||
    // 発売中を生産終了より先に（D120 追記28。サーボの追記25 と同じ）。生産終了品は電流が同じでも新規には
    // 買えないので、電流・容量の近さより前に見る。隠さずに後ろへ回すのは、現場に在庫や取り外し品が
    // 残っていることがあるため。印の無い型式は発売中の側に並ぶ
    preferTrue(!a.discontinued, !b.discontinued) ||
    ascending(a.currentDiff, b.currentDiff) ||
    ascending(a.powerDiff, b.powerDiff) ||
    preferTrue(a.mountingMatch, b.mountingMatch) ||
    preferTrue(a.auxMatch, b.auxMatch) ||
    evidenceRank(a) - evidenceRank(b) ||
    preferTrue(a.holeMatch === true, b.holeMatch === true) ||
    ascending(a.diff, b.diff)
  );
}

/**
 * 定格使用電流は「小さいほうが注意」と言い切れる量なので大小を判定する。
 *
 * 窓（±30%）は対称なので、候補には基準より小さい機種が必ず混ざる。S-N35（34A）の
 * 候補16件は 26A が9件・32A が2件で、半数以上が基準より小さい。
 * ただしアプリが知っているのは**交換前の機器の定格**であって実際の負荷電流ではない。
 * 34A の機器が付いていても実負荷が 20A なら 26A 品で足りるので、
 * ここで返すのは大小という事実だけで、適合の可否はUI側でも断定しない。
 */
const currentStanding = (a, m) => numericStanding(a, m, 'ratedCurrentA');

/**
 * 大小の表示に添える1文。判定と同じ場所に置く。
 *
 * 定格使用電流の話なので「実負荷は定格とはかぎらない」が要点になる。
 * 電磁開閉器も同じ量で判定しているので同じ文を使う。
 */
const CURRENT_STANDING_NOTE = '実際の負荷電流は定格とはかぎらないので、現場で確認してください。';

function baseSummary(d) {
  return [
    { label: '定格使用電流', value: d.specs?.ratedCurrentA != null ? `${num(d.specs.ratedCurrentA)}A` : '―' },
    { label: '適用モータ容量', value: d.specs?.ratedPowerKW != null ? `${num(d.specs.ratedPowerKW)}kW` : '―' },
    { label: '操作コイル', value: d.specs?.coil || '―' },
    { label: '補助接点', value: auxLabel(d.specs?.aux) },
  ];
}

/**
 * ケースカバー・押しボタンの有無（D120 追記16）。`specs.enclosure` が同じどうしだけを比べる。
 *
 * ケースの付いた開閉器の候補に、ケースの無い開閉器が電流だけで並ぶと、充電部がむき出しの機器や
 * 手元で入り切りできない機器を勧めることになる。逆向き（ケースの無い盤内用の候補に、箱入りが並ぶ）も出さない。
 * 片方だけがこの項目を持つ組も出さない。項目の無い型式は「ケース無し」と登録されたのではなく、
 * 有無を確かめていないだけなので、無いことを「同じ」とみなさない。両方とも持たない組は今までどおり比べる。
 * 値は文字列の一致で比べるので、綴りが割れると候補が黙って消える。使ってよい値をここに宣言し、
 * `tools/verify-data.mjs` が照合する。
 */
export const ENCLOSURES = ['ケースカバー付', '押しボタン付'];
function enclosureMatches(a, m) {
  return (a.specs?.enclosure ?? null) === (m.specs?.enclosure ?? null);
}

/** ケース・押しボタンの行は、持つ型式にだけ出す。全型式に「―」を出すと、有無を確かめたように読める。 */
function starterSummary(d) {
  const rows = baseSummary(d);
  if (d.specs?.enclosure) rows.push({ label: 'ケース・押しボタン', value: d.specs.enclosure });
  return rows;
}

registerCategory({
  id: 'contactor',
  label: '電磁接触器',
  group: 'magnet',
  specDefs: [currentSpec, powerSpec],
  gate: baseGate,
  enrich: baseEnrich,
  rank: baseRank,
  summary: baseSummary,
  detailPanels: basePanels,
  primaryStanding: currentStanding,
  standingNote: CURRENT_STANDING_NOTE,
});

registerCategory({
  id: 'starter',
  label: '電磁開閉器',
  group: 'magnet',
  specDefs: [currentSpec, powerSpec],
  /**
   * 欠相保護付き（-KP）は欠相保護付きとしか置き換えられない。
   * 保護機能を落とす置換を候補に出さない。
   */
  gate(a, m) {
    const akp = /-KP$/.test(a.compatKey || '');
    const mkp = /-KP$/.test(m.compatKey || '');
    if (akp !== mkp) return false;
    // メーカー公表の後継品は、ケースの有無が違っても通す（どれに替えるかはメーカーが決めているため）
    if (a.id !== m.successorId && !enclosureMatches(a, m)) return false;
    return baseGate(a, m);
  },
  enrich: baseEnrich,
  rank: baseRank,
  summary: starterSummary,
  detailPanels: basePanels,
  primaryStanding: currentStanding,
  standingNote: CURRENT_STANDING_NOTE,
});
