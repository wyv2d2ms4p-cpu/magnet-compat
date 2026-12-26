/** センサー4カテゴリで共有する判定要素。 */
import { logRatio, preferTrue, ascending } from '../core/compat.mjs';
import { numericStanding } from '../core/registry.mjs';
import { evidenceRank } from '../core/evidence.mjs';
import { num } from '../core/util.mjs';

/** 限定反射形と距離設定形は相互に置換しうる */
const METHOD_EQUIV = { '限定反射形': ['距離設定形'], '距離設定形': ['限定反射形'] };

export function methodOK(a, b) {
  if (!a || !b) return true;
  return a === b || (METHOD_EQUIV[b] || []).includes(a);
}

/** 2線式 / 3線式。配線本数が違うものは物理的に置換できない。 */
export function wireCount(d) {
  const s = `${d.specs?.outputSpec || ''} ${d.specs?.voltage || ''}`;
  if (s.includes('3線')) return 3;
  if (s.includes('2線')) return 2;
  return null;
}

/**
 * 出力極性の集合を返す。
 *
 * `NPN/PNP(3線式)` のような選択可能品があるため、単一値ではなく集合として扱う。
 * 極性を持たない表記（`N.O.`、`2線式`、`リレー接点` など）は null を返し、判定に使わない。
 */
export function polarities(d) {
  const s = d.specs?.outputSpec || '';
  const set = [];
  if (/NPN/.test(s)) set.push('NPN');
  if (/PNP/.test(s)) set.push('PNP');
  return set.length ? set : null;
}

/**
 * 出力極性の適合。
 *
 * 移行元では NPN/PNP の不一致が第7位のタイブレークでしかなく、検出距離が近ければ
 * PNP品がNPN品より上位に出た。シンク入力PLCに対して動作しない置換が候補No.1に
 * なりうるため、ここでは候補段階で除外する。
 * 集合が交わればよい（NPN/PNP選択可能品は NPN機の代替になる）。
 */
export function polarityOK(a, m) {
  const pa = polarities(a);
  const pm = polarities(m);
  if (!pa || !pm) return true; // どちらかが極性を持たない表記なら判定しない
  return pa.some((p) => pm.includes(p));
}

/** 接点形式（NO/NC）。論理が反転するのでバッジと順位で明示する。 */
export function contactForms(d) {
  const s = d.specs?.outputSpec || '';
  const set = [];
  if (/N\.?O\.?/i.test(s) || /\bNO\b/.test(s)) set.push('NO');
  if (/N\.?C\.?/i.test(s) || /\bNC\b/.test(s)) set.push('NC');
  return set.length ? set : null;
}

export function contactFormOK(a, m) {
  const ca = contactForms(a);
  const cm = contactForms(m);
  if (!ca || !cm) return true;
  return ca.some((x) => cm.includes(x));
}

export const distanceSpec = {
  key: 'sensingDistanceMM', label: '検出距離', unit: 'mm', primary: true,
  format: (v) => (v >= 1000 ? `${num(v / 1000)}m` : `${num(v)}mm`),
  // 検出距離は 2mm〜100m と4桁半に広がるため、線形差ではなく対数比で見る
  distance: logRatio,
};

/**
 * 検出距離の大小。小さい＝ワークまで届かない、という一方向の意味を持つので判定する。
 *
 * 接触器の定格電流と違い、こちらは「実際にはもっと近い位置に付いている」という
 * 逃げ道が無いわけではない（取付位置ごと詰められる場合がある）。そのため返すのは
 * ここでも大小の事実だけで、置換の可否は断定しない。
 * 距離キーを持たない機種（熱間金属検出など）との組は 'unknown' になる。
 */
export const distanceStanding = (a, m) => numericStanding(a, m, 'sensingDistanceMM');

/**
 * 大小の表示に添える1文。判定と同じ場所に置く。
 *
 * 検出距離には「定格に対する実負荷」にあたるものが無い。決めるのは設置条件
 * （ワークまでの距離・取付位置・反射面）なので、そちらを見に行かせる。
 */
export const DISTANCE_STANDING_NOTE = '実際に必要な検出距離は設置条件で決まるので、現場で確認してください。';

/** 検出距離の近さ。片方でも値が無ければ最下位（旧 dr:99 相当）。 */
export function distanceGap(a, m) {
  const r = logRatio(a.specs?.sensingDistanceMM, m.specs?.sensingDistanceMM);
  return r == null ? Infinity : r;
}

export function sensorGate(a, m) {
  if (!polarityOK(a, m)) return false; // 電気的に成立しない置換は出さない
  const wm = wireCount(m);
  const wa = wireCount(a);
  if (wm && wa && wm !== wa) return false;
  if (a.id === m.successorId) return true;
  if (a.compatKey && a.compatKey === m.compatKey) return true;
  if (a.specs?.compatGroup && a.specs.compatGroup === m.specs?.compatGroup) {
    if (m.category === 'proximity') return a.specs?.threadSize === m.specs?.threadSize;
    return methodOK(a.specs?.detectMethod, m.specs?.detectMethod);
  }
  return false;
}

/**
 * 候補0件のときの説明。センサー4カテゴリで共有する。
 *
 * この文面は元コアの既定文（`src/core/app.mjs`）だった。しかし名指ししている2条件
 * ——出力極性（`polarityOK`）と配線本数（`wireCount`）——は `sensorGate` にしか無く、
 * インバータ・接触器・電磁開閉器・サーマルの gate は参照していない。
 * コアに置いたままだと、それらのカテゴリの0件画面が「実際には使っていない除外理由」を
 * 名乗ることになる（インバータの0件20件で実際にそうなっていた）。
 * **除外理由を語れるのは、その条件を持っている側だけ**なので、判定と同じ場所に置く。
 *
 * 語るのは「その画面で何が落ちたか」ではなく「候補の必要条件」。
 *
 * `emptyNote(m)` は基準機しか受け取らないので、**アプリはその画面で何が落ちたかを
 * 実行時に知らない**。移設直後の文面は「（出力極性・配線本数の相違）は候補から
 * 除外しています」と、知らないことを画面ごとの事実として語っていた。
 * 実測すると（`docs/sensor-empty-note-audit.md`）、候補0件16件のうち
 *   ・GX-4M は候補を失った理由がねじ径で、名指しの2条件は結果を1件も動かしていない
 *   ・5件は互換系列を共有する相手が0件で、2条件は何も説明していない
 * だった。「候補に出すのは〜だけ」という必要条件の言い方にすると、その画面でどれが
 * 効いたかを主張しないので16件すべてで真になる。最後の1文で、画面ごとの理由を
 * 出せないことを明示する（段4で「容量不足」と書かないのと同じ原則）。
 *
 * 見出しで「登録されていません」と断定しないのは、0件が登録の欠落とは限らないため。
 * 16件中11件は互換系列を共有する型式が登録済みで、判定で外れただけ。この語は
 * 検索画面が「実在確認済みのデータが未登録です」の意味で使っている（`core/app.mjs`）。
 *
 * 後継品の経路（`a.id === m.successorId`）を書き落とさないこと。互換系列を共有しない
 * まま後継指定だけで通るペアが実在する（I-215.95HTF → PR-219.A3HTF）。
 * gate を変えたらこの文面も追随させること。名指ししている条件が `sensorGate` の
 * 必要条件のままであることは `tools/test-sensor-empty.mjs` が検算する。
 */
export function sensorEmptyNote() {
  return `<b class="amber">互換品候補は見つかりませんでした。</b>
     <div>このカテゴリが候補に出すのは、メーカー指定の後継品か、同じ互換系列として登録された
     型式のうち、出力極性・配線本数が食い違わない（電気的に成立する）ものだけです。
     この型式では、それを満たす登録型式がありませんでした。
     どの条件で外れたかはこの画面では判別できません。</div>`;
}

export function sensorEnrich(a, m) {
  return {
    methodMatch: methodOK(a.specs?.detectMethod, m.specs?.detectMethod),
    threadMatch: !m.specs?.threadSize || a.specs?.threadSize === m.specs?.threadSize,
    contactMatch: contactFormOK(a, m),
    outputMatch: a.specs?.outputSpec === m.specs?.outputSpec,
    tempDown: !!(m.specs?.tempMaxC && a.specs?.tempMaxC && a.specs.tempMaxC < m.specs.tempMaxC),
    distGap: distanceGap(a, m),
  };
}

export function sensorRank(a, b) {
  return (
    preferTrue(a.isSuccessor, b.isSuccessor) ||
    // 発売中を生産終了より先に（D120 追記35。サーボの追記25・接触器の追記28 と同じ）。生産終了品は検出距離が
    // 同じでも新規には買えないので、検出方式・接点形式・距離の近さより前に見る。隠さずに後ろへ回すのは、現場に
    // 在庫や取り外し品が残っていることがあるため。前に出た発売中の型式の方式や接点が違うことは、カードの印が言う。
    // 印の無い型式は発売中の側に並ぶ
    preferTrue(!a.discontinued, !b.discontinued) ||
    preferTrue(a.methodMatch, b.methodMatch) ||
    preferTrue(a.threadMatch, b.threadMatch) ||
    preferTrue(a.contactMatch, b.contactMatch) ||
    // 対数比 0.01 ≒ 距離差 2.3% 以内は同等とみなす
    (Math.abs(a.distGap - b.distGap) > 0.01 ? a.distGap - b.distGap : 0) ||
    preferTrue(!a.tempDown, !b.tempDown) ||
    preferTrue(a.mountingMatch, b.mountingMatch) ||
    preferTrue(a.outputMatch, b.outputMatch) ||
    evidenceRank(a) - evidenceRank(b) ||
    ascending(a.diff, b.diff)
  );
}

export function sensorSummary(d) {
  return [
    { label: '検出方式', value: d.specs?.detectMethod || '―' },
    { label: 'サイズ/ねじ径', value: d.specs?.threadSize || '―' },
    { label: '電源電圧', value: d.specs?.voltage || '―' },
    { label: '出力方式', value: d.specs?.outputSpec || '―' },
    { label: '使用温度(最高)', value: d.specs?.tempMaxC ? `〜${d.specs.tempMaxC}℃` : '―' },
  ];
}

/** 電線の被覆色の比較。既設との差異を明示する。 */
export function wiringPanel(m, c) {
  const a = m.specs?.cableColors;
  const b = c.specs?.cableColors;
  if (!a || !b) return null;
  const rows = [['+ (茶)', 'plus'], ['- (青)', 'minus'], ['出力 (黒)', 'out']];
  const diff = rows.filter(([, k]) => a[k] !== b[k]).length;
  return {
    tone: diff ? 'warn' : 'ok',
    title: '電線の被覆色',
    body: diff
      ? `既設と ${diff} 箇所で異なります（${rows.filter(([, k]) => a[k] !== b[k]).map(([, k]) => `${a[k]}→${b[k]}`).join(' / ')}）。結線時に注意してください。`
      : '既設品と同一です。',
  };
}
