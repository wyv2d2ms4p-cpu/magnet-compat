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

/* ---------- ファイバアンプ（設計 D123。`docs/design-common-alternates.md` 12章。D120 追記39） ---------- */

/**
 * ファイバアンプを見分ける互換系列の名前。
 *
 * 専用のキーにせず互換系列（`compatGroup`）で見分けるのは、0件パネル（`sensorEmptyNote`）の
 * 「同じ互換系列として登録された型式」と `tools/test-sensor-empty.mjs` の系列の経路を真のまま保つため（設計 12-2）。
 * 別のキーで通すと、後継でも互換系列でもない経路で候補が出て、0件パネルの必要条件が偽になる。
 */
export const FIBER_GROUP = 'ファイバアンプ';
/** 値の閉じた一覧。綴りの一致で比べるので、一覧の外の綴りは `verify-data` が落とす（割れると同じ値どうしが黙って候補から消える） */
export const FIBER_LIGHT_COLORS = ['赤色', '赤外'];
export const FIBER_CONNECTIONS = ['コード式', 'コネクタ式'];
export const FIBER_AMP_TYPES = ['単独型', '連結型の親機', '連結型の子機'];

export const isFiberAmp = (d) => d?.specs?.compatGroup === FIBER_GROUP;

/**
 * 電源電圧 `DC12-24V` の下限・上限。読めない綴りは null を返し、「値が無い」と同じに扱う。
 * 読めないものを「一致」に倒さないため（CLAUDE.md「解析できないから一致とみなす経路を作らない」）。
 */
export function fiberVoltageRange(v) {
  const r = /^DC(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)V$/.exec(v ?? '');
  // 逆順（DC30-12V）は書き間違いで、範囲として読むと包含の比べ方が黙って偽になる。読めないものとして落とす
  return r && Number(r[1]) <= Number(r[2]) ? { min: Number(r[1]), max: Number(r[2]) } : null;
}

const polarityText = (set) => (set.length === 2 ? 'NPN/PNP 切替' : `${set[0]} だけ`);

/**
 * 比べる項目の定義（設計 12-3・12-4・12-6）。並びはカードの枠の並び。
 *
 * `read` は値（無ければ null）、`compare(av, mv)` は両方にあるときの結果。結果の `level`：
 * - `same`    … 条件を満たす。比べる経路の候補はすべての項目がこれ
 * - `differ`  … 満たさない。後継の組だけがカードに出る（比べる経路では候補にならない）
 * - `unknown` … 片方に無い。公式の値が無いのに「同じ」とみなさない（D122 と同じ考え）
 * - `none`    … 両方に無い。D122 と違い枠を出す。ファイバアンプの枠はこの章で初めて出るので守る画面が無く、
 *               黙ると「比べて差が無かった」と読めるため（設計 12-6）
 * `tone` は `same` でも橙にしたいとき（波長の違い・切替品から片方の極性だけの品）に付ける。
 */
const FIBER_ITEMS = [
  {
    key: 'lightColor', title: '光源の色', label: '光源の色',
    read: (d) => d.specs?.lightColor ?? null,
    show: (v) => v,
    compare(av, mv, a, m) {
      if (av !== mv) return { level: 'differ', text: `${mv}→${av}。検出するワークと、組み合わせるファイバユニットで見え方が変わるので確かめる。` };
      // 追記39 の言葉は「光源の色」なので波長は条件にしない。違えば色の見分けの結果が変わりうるので、橙で確かめさせる
      const aw = a.specs?.lightWavelengthNM;
      const mw = m.specs?.lightWavelengthNM;
      if (aw != null && mw != null && aw !== mw) {
        return { level: 'same', tone: 'warn', text: `${av} 同一。波長は ${mw}nm→${aw}nm と違う。色の違いを見分ける使い方なら確かめる。` };
      }
      return { level: 'same', text: `${av} 同一${aw != null && aw === mw ? `（${aw}nm）` : ''}` };
    },
  },
  {
    // 多い側を少ない側の代わりにするかは決まっていない（設計 12-10 の2）。決まるまで同じ数だけを候補にする
    key: 'controlOutputCount', title: '出力の数', label: '出力の数',
    read: (d) => d.specs?.controlOutputCount ?? null,
    show: (v) => `${v}出力`,
    compare: (av, mv) => (av === mv
      ? { level: 'same', text: `${av}出力 同一` }
      : { level: 'differ', text: `${mv}出力→${av}出力。配線の芯数と、PLC の入力の割り当てを確かめる。` }),
  },
  {
    // 極性の比べ方は既存の `polarityOK`（集合が交われば候補）に合わせる。切替品の基準を片方の極性だけの品に替えると、
    // 今どちらに設定して使っているかで動く・動かないが分かれるので、合っていても橙にする
    key: 'polarity', title: '出力の形式', label: '出力の形式',
    read: (d) => polarities(d),
    show: polarityText,
    compare(av, mv) {
      if (!av.some((p) => mv.includes(p))) return { level: 'differ', text: `${polarityText(mv)}→${polarityText(av)}` };
      if (mv.length === 2 && av.length === 1) {
        return { level: 'same', tone: 'warn', text: `基準は NPN/PNP 切替、候補は ${av[0]} だけ。今の設定（NPN か PNP か）を確かめる。` };
      }
      return { level: 'same', text: av.length === mv.length ? `${polarityText(av)} 同一` : `${polarityText(mv)}→${polarityText(av)}（${mv[0]} に設定して使う）` };
    },
  },
  {
    key: 'connectionType', title: '接続', label: '接続（コード式・コネクタ式）',
    read: (d) => d.specs?.connectionType ?? null,
    show: (v) => v,
    compare: (av, mv) => (av === mv
      ? { level: 'same', text: `${av} 同一` }
      : { level: 'differ', text: `${mv}→${av}。コネクタケーブルが要るか、配線の引き回しを確かめる。` }),
  },
  {
    // 追記39 の4項目には無いが、子機は親機から電源を受けるので、種類が違う組は安全側に候補にしない（設計 12-4 の6・12-10 の3）
    key: 'amplifierType', title: '種類', label: '種類（単独型・連結型の親機・子機）',
    read: (d) => d.specs?.amplifierType ?? null,
    show: (v) => v,
    compare: (av, mv) => (av === mv
      ? { level: 'same', text: `${av} 同一` }
      : { level: 'differ', text: `${mv}→${av}。電源の取り方と、隣に連結している機器への影響を確かめる。` }),
  },
  {
    // 候補の範囲が基準の範囲を含むこと（D111 の電源の入力電圧と同じ）。狭い候補は、今の盤の電源が入るかがデータから分からない
    key: 'voltage', title: '電源電圧', label: '電源電圧',
    read: (d) => fiberVoltageRange(d.specs?.voltage),
    show: (v) => `DC${num(v.min)}-${num(v.max)}V`,
    compare(av, mv) {
      const s = (v) => `DC${num(v.min)}-${num(v.max)}V`;
      if (av.min <= mv.min && av.max >= mv.max) {
        return { level: 'same', text: av.min === mv.min && av.max === mv.max ? `${s(av)} 同一` : `${s(mv)}→${s(av)}。今の範囲を含む。` };
      }
      return { level: 'differ', text: `${s(mv)}→${s(av)}。盤の電源電圧が候補の範囲（${s(av)}）に入るか確かめる。` };
    },
  },
];

/**
 * ファイバアンプどうしの組の項目ごとの結果。片方でもファイバアンプでなければ null。
 * 値が無い項目の文は登録値から作り、項目名・値を文面に直書きしない（D122 11-3 と同じ）。
 */
export function fiberItems(a, m) {
  if (!isFiberAmp(a) || !isFiberAmp(m)) return null;
  return FIBER_ITEMS.map((it) => {
    const av = it.read(a);
    const mv = it.read(m);
    // 綴りが読めない電源電圧は、値はあっても読めない。「登録がありません」と言うと嘘になるので分けて言う
    const unreadable = (d) => it.key === 'voltage' && d.specs?.voltage != null;
    const side = (d, v) => (v != null ? it.show(v) : unreadable(d) ? `電源電圧「${d.specs.voltage}」を読めません` : `${it.label}の登録がありません`);
    if (av == null && mv == null) {
      return { key: it.key, title: it.title, level: 'none', text: `基準も候補も${it.label}の登録がありません。カタログ・銘板で確かめる。` };
    }
    if (av == null || mv == null) {
      return {
        key: it.key, title: it.title, level: 'unknown',
        text: `基準は${side(m, mv)}、候補は${side(a, av)}。登録が無いので同じとはみなしていません。カタログ・銘板で確かめる。`,
      };
    }
    return { key: it.key, title: it.title, ...it.compare(av, mv, a, m) };
  });
}

/**
 * 比べる経路で候補にしてよいか（設計 12-4 の1〜8）。メーカーが同じで、すべての項目が両方にあって `same`。
 *
 * メーカー違いを出さないのは、他社のファイバユニットが差せるかが公式の資料に無いため（D112 と同じ。設計 12-10 の1）。
 * 値が片方に無い組を出さないのは D111・D112 と同じ。ここで「確かめる」付きで出すと、比べる値そのものが無いのに
 * 「同じ」とみなしたことになる（D122 のクラスは主の条件〔整定範囲〕を満たした組への追加の注意で、事情が違う）。
 */
export function fiberMatch(a, m) {
  const items = fiberItems(a, m);
  return !!items && a.maker === m.maker && items.every((x) => x.level === 'same');
}

/**
 * ファイバユニットの枠。検出距離は組み合わせるファイバユニットで決まり、ファイバユニットは登録が無いので、
 * どの組でも「比べていない」ことと確かめることを言う（追記39「検出距離は比べない」。設計 12-5・12-6）。
 */
export const FIBER_UNIT_NOTE = '検出距離は組み合わせるファイバユニットで決まるので比べていません。'
  + '今のファイバユニットがこの候補に付くか（メーカーの適合の表）と、必要な検出距離が出るかを確かめる。';

/** ファイバアンプどうしの組のカードの枠（設計 12-6）。片方でもファイバアンプでなければ空 */
export function fiberPanels(m, c) {
  const items = fiberItems(c, m);
  if (!items) return [];
  return [
    ...items.map((x) => ({ tone: x.tone ?? (x.level === 'same' ? 'ok' : 'warn'), title: x.title, body: x.text })),
    { tone: 'warn', title: 'ファイバユニット', body: FIBER_UNIT_NOTE },
  ];
}

export function sensorGate(a, m) {
  if (!polarityOK(a, m)) return false; // 電気的に成立しない置換は出さない
  const wm = wireCount(m);
  const wa = wireCount(a);
  if (wm && wa && wm !== wa) return false;
  if (a.id === m.successorId) return true;
  // ファイバアンプは仕様の表の値だけで比べる（設計 D123 12-2・12-4）。互換キーの経路より前に置くのは、互換キーの経路が
  // 値を見ずに通すため。後ろに置くと、互換キーが同じだけで光電センサとの組や値の無い組が通る。片方だけがファイバアンプの組もここで外す
  if (isFiberAmp(a) || isFiberAmp(m)) return isFiberAmp(a) && isFiberAmp(m) && fiberMatch(a, m);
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
export function sensorEmptyNote(m) {
  if (isFiberAmp(m)) return FIBER_EMPTY_NOTE;
  return `<b class="amber">互換品候補は見つかりませんでした。</b>
     <div>このカテゴリが候補に出すのは、メーカー指定の後継品か、同じ互換系列として登録された
     型式のうち、出力極性・配線本数が食い違わない（電気的に成立する）ものだけです。
     この型式では、それを満たす登録型式がありませんでした。
     どの条件で外れたかはこの画面では判別できません。</div>`;
}

/**
 * 基準がファイバアンプのときの0件パネル（設計 12-6）。上の文と同じく必要条件の宣言の形で、どの条件で外れたかは言わない。
 *
 * 分けるのは、上の文が名乗る「互換系列」の中身がファイバアンプでは仕様の表の値の一致だからで、
 * 上の文のままだと、比べる項目の値が合わずに0件になった画面で、利用者が何を見ればよいか分からない。
 * 名乗っている条件が `fiberMatch` の必要条件のままであることは `tools/test-fiber-amp.mjs` が検算する。
 * gate を変えたらこの文面も追随させること。
 */
export const FIBER_EMPTY_NOTE = `<b class="amber">互換品候補は見つかりませんでした。</b>
     <div>ファイバアンプの候補に出すのは、メーカー指定の後継品か、同じメーカーのファイバアンプのうち、
     光源の色・出力の数・接続（コード式・コネクタ式）・種類（単独型・連結型の親機・子機）が同じで、出力極性が食い違わず、
     電源電圧の範囲が今の機器の範囲を含むものだけです（値が登録されていない型式は、比べて候補にはしません）。
     光電センサとは比べません。検出距離は組み合わせるファイバユニットで決まるので比べていません。
     どの条件で外れたかはこの画面では判別できません。</div>`;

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
    // ファイバアンプの比べる値は、値を持つ型式だけに出す。持たない光電センサの確認画面を変えないため（設計 D123 12-6。D122 の tripClass と同じ）
    ...(d.specs?.lightColor ? [{ label: '光源', value: d.specs.lightWavelengthNM ? `${d.specs.lightColor}（${d.specs.lightWavelengthNM}nm）` : d.specs.lightColor }] : []),
    ...(d.specs?.controlOutputCount ? [{ label: '出力の数', value: `${d.specs.controlOutputCount}出力` }] : []),
    ...(d.specs?.connectionType ? [{ label: '接続', value: d.specs.connectionType }] : []),
    ...(d.specs?.amplifierType ? [{ label: '種類', value: d.specs.amplifierType }] : []),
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
