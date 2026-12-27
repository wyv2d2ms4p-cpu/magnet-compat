/**
 * data/legacy/*.tsv を検証する。
 *
 * legacy の TSV は「カタログから読み取った生の対応表」を人手で置く場所で、
 * data/*.json のようにスキーマで守られていない。どこからも読まれないまま
 * 内容が壊れていくのを防ぐため、規約だけを独立に検査する（検査1〜7）。
 *
 * さらに、同じ情報が TSV と data/inverter.json の旧機種（後継を持つ三菱・富士電機の型式）の2箇所にある。
 * 片方だけ更新されても画面は動いてしまうので、TSV を単一の情報源として
 * JSON 側を機械照合する（検査8〜15）。TSV の綴りが資料どおりであることは
 * 人が資料と見比べて担保し、そこから先の写し崩れはこの検査が止める。
 *
 * 1項目でも落ちたら非ゼロ終了。data/legacy と data/*.json は読み取りのみで変更しない。
 *
 *   node tools/verify-legacy.mjs
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './read-sources.mjs';

const DATA = join(REPO_ROOT, 'data');
const LEGACY = join(DATA, 'legacy');

/** ヘッダー行はこの13列と順序まで完全一致であること */
const HEADER = [
  'model', 'series', 'phaseIn', 'voltageIn', 'phaseOut', 'voltageOut',
  'motorKW', 'ratedCurrentA', 'capacityKVA', 'successors',
  'srcModel', 'srcSpec', 'note',
];

/**
 * 未取得は空文字で表す規約なので、埋め草として入りがちな値を単独セルとして禁止する。
 * 数値として意味のある 0 が入る列は現時点で存在しないため "0" もまとめて弾く。
 */
const PLACEHOLDERS = ['0', '-', '--', '不明', 'N/A', 'なし'];

const failures = [];
let checkNo = 0;

function check(name, fn) {
  checkNo++;
  const errs = [];
  try {
    fn((msg) => errs.push(msg));
  } catch (e) {
    errs.push(`例外: ${e.message}`);
  }
  if (errs.length) {
    failures.push({ name, errs });
    console.log(`  ${String(checkNo).padStart(2)}. NG  ${name}`);
    for (const e of errs.slice(0, 8)) console.log(`        - ${e}`);
    if (errs.length > 8) console.log(`        - ... 他 ${errs.length - 8} 件`);
  } else {
    console.log(`  ${String(checkNo).padStart(2)}. OK  ${name}`);
  }
}

// ---- 読み込み ------------------------------------------------------------

console.log('data/legacy 検証中...\n');

/**
 * TSV を行番号つきで読む。行番号はヘッダーを1行目とする実ファイル上の番号
 * （エラーが出たらそのままエディタで開ける番号にする）。
 * 末尾改行による空行だけは落とし、途中の空行は列数不足として検出させる。
 */
function readTsv(file) {
  const text = readFileSync(join(LEGACY, file), 'utf8');
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line, i) => ({ lineNo: i + 1, cols: line.split('\t') }));
}

const tsvFiles = existsSync(LEGACY)
  ? readdirSync(LEGACY).filter((f) => f.endsWith('.tsv')).sort()
  : [];

/** { file, lineNo, cols } のリスト。ヘッダー行は含めない */
const rows = [];
const parsed = new Map();
for (const f of tsvFiles) {
  const all = readTsv(f);
  parsed.set(f, all);
  for (const r of all.slice(1)) rows.push({ file: f, ...r });
}

/** 列数が正しい行だけ、列名でひけるようにする（列数不明の行は検査2で報告済み） */
const wellFormed = rows.filter((r) => r.cols.length === HEADER.length)
  .map((r) => ({ ...r, get: (key) => r.cols[HEADER.indexOf(key)].trim() }));

/** data/ 直下の JSON に載っている全型式 */
const jsonFiles = readdirSync(DATA).filter((f) => f.endsWith('.json')).sort();
const knownModels = new Set();
for (const f of jsonFiles) {
  const records = JSON.parse(readFileSync(join(DATA, f), 'utf8'));
  for (const r of records) if (r.model) knownModels.add(r.model);
}

/**
 * 突合相手。TSV は資料 BCN-C21002-214C p.2 の対応表を写した原文台帳で、
 * data/inverter.json の旧機種はそこから起こした表示用データ。同じ情報が2箇所にある。
 * TSV を単一の情報源として、JSON 側が写し崩れていないことを以下の検査8〜14で見る。
 */
const inverterRecords = JSON.parse(readFileSync(join(DATA, 'inverter.json'), 'utf8'));
const inverterById = new Map(inverterRecords.map((r) => [r.id, r]));
const legacyRecords = inverterRecords.filter((r) => r.discontinued === true);
const legacyByModel = new Map(legacyRecords.map((r) => [r.model, r]));

/** TSV の note 列から置換えに必要な型式を取り出す。data/inverter.json への分離時と同じ書式 */
const REPLACEMENT_NOTE_RE = /^置換えに\s+(\S+)\s+が必要$/;

/** 行と JSON レコードが両方そろった組だけ。片方しか無いものは検査9が報告する */
const paired = wellFormed
  .map((r) => ({ row: r, rec: legacyByModel.get(r.get('model')) }))
  .filter((p) => p.rec);

// ---- 1. 検査対象が存在すること -------------------------------------------

/**
 * 対象が0件でも「全項目PASS」と出てしまうと、この検査を足した意味が消える。
 * 空振りしていないことを最初に固定する。
 */
check('data/legacy に .tsv が1つ以上ある', (fail) => {
  if (!existsSync(LEGACY)) fail('data/legacy ディレクトリが無い');
  else if (tsvFiles.length === 0) fail('data/legacy に .tsv が1つも無い');
});

// ---- 2. ヘッダー ---------------------------------------------------------

check(`ヘッダー行が規定の${HEADER.length}列と順序まで一致する`, (fail) => {
  for (const f of tsvFiles) {
    const header = parsed.get(f)[0];
    if (!header) { fail(`${f}: ファイルが空`); continue; }
    if (header.cols.join('\t') === HEADER.join('\t')) continue;
    fail(`${f}:1: ヘッダー不一致`);
    fail(`${f}:1:   期待 ${HEADER.join(', ')}`);
    fail(`${f}:1:   実際 ${header.cols.join(', ')}`);
  }
});

// ---- 3. 列数 -------------------------------------------------------------

check(`全行のフィールド数が${HEADER.length}である`, (fail) => {
  for (const f of tsvFiles) {
    for (const { lineNo, cols } of parsed.get(f)) {
      if (cols.length !== HEADER.length) {
        fail(`${f}:${lineNo}: フィールド数 ${cols.length}（期待 ${HEADER.length}）`);
      }
    }
  }
});

// ---- 4. model の重複 -----------------------------------------------------

/** legacy 全体で型式は一意。同じ型式が2箇所にあると、どちらが正か決められない */
check('model 列に重複が無い', (fail) => {
  const seen = new Map();
  for (const r of wellFormed) {
    const model = r.get('model');
    if (!model) continue; // 空は検査5で報告する
    const where = `${r.file}:${r.lineNo}`;
    if (seen.has(model)) fail(`${where}: model "${model}" が ${seen.get(model)} と重複`);
    else seen.set(model, where);
  }
});

// ---- 5. 必須列 -----------------------------------------------------------

check('model / series / srcModel が空でない', (fail) => {
  for (const r of wellFormed) {
    for (const key of ['model', 'series', 'srcModel']) {
      if (r.get(key) === '') fail(`${r.file}:${r.lineNo}: ${key} が空`);
    }
  }
});

// ---- 6. successors の実在 ------------------------------------------------

/**
 * 後継型式は data/*.json に実在する型式でなければ、アプリ側で辿れない
 * 行き止まりになる。空（＝後継未取得）は許す。
 */
check('successors が data/ 直下の JSON に実在する型式である', (fail) => {
  for (const r of wellFormed) {
    const raw = r.get('successors');
    if (raw === '') continue;
    for (const model of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (!knownModels.has(model)) {
        fail(`${r.file}:${r.lineNo}: successors "${model}" が data/*.json に存在しない`
          + `（model=${r.get('model')}）`);
      }
    }
  }
});

// ---- 7. 埋め草の禁止 -----------------------------------------------------

check(`未取得を表す埋め草（${PLACEHOLDERS.join(' / ')}）がどの列にも入っていない`, (fail) => {
  for (const r of wellFormed) {
    for (const key of HEADER) {
      const v = r.get(key);
      if (PLACEHOLDERS.includes(v)) {
        fail(`${r.file}:${r.lineNo}: ${key} が "${v}"（未取得は空文字で表す規約）`);
      }
    }
  }
});

// ---- 8. 件数 -------------------------------------------------------------

/**
 * TSV の行数と、JSON 側の旧機種（discontinued）件数が合っていること。
 *
 * 片方だけ追加・削除されたときに真っ先に出るのがこの検査。以降の 9〜13 は
 * 「同じ型式どうしの中身」を見るので、件数のずれはここでしか捕まらない。
 */
check(`TSV の行数と data/inverter.json の旧機種件数が一致する（TSV ${wellFormed.length} 行）`, (fail) => {
  if (wellFormed.length !== legacyRecords.length) {
    fail(`TSV ${wellFormed.length} 行 ≠ data/inverter.json の discontinued ${legacyRecords.length} 件`);
  }
});

// ---- 9. model の1対1 -----------------------------------------------------

check('TSV の型式と JSON の旧機種が過不足なく1対1で対応する', (fail) => {
  const tsvModels = new Set(wellFormed.map((r) => r.get('model')));
  for (const r of wellFormed) {
    if (!legacyByModel.has(r.get('model'))) {
      fail(`${r.file}:${r.lineNo}: "${r.get('model')}" が data/inverter.json に無い`
        + '（または discontinued が付いていない）');
    }
  }
  for (const rec of legacyRecords) {
    if (!tsvModels.has(rec.model)) {
      fail(`data/inverter.json ${rec.id} "${rec.model}" が data/legacy の TSV に無い`);
    }
  }
});

// ---- 10. 適用モータ容量 --------------------------------------------------

/**
 * 適用モータ容量の欄が無い置換え資料（D107）。この資料から起こした行だけは motorKW を空にしてよく、
 * そのときは JSON も `ratedPowerKW` をキーごと持たないことを求める。
 * FREQROL-A024/A044 → E800 の置換え資料 BCN-C21002-225 の対応表は、電源電圧・既設・置換え・
 * アタッチメントの欄だけで、容量の欄が無い。形名の「0.4K」から容量を読むのは推測になる
 * （引き継ぎ書 §2 ルール4）。FR-Z024（同 226）・FR-U100（同 209）の表にも容量の欄が無い。
 * 形名から容量を取る依頼者の決定（D120 追記5・11・30）は系列を名指ししていて、この3つは入っていない
 * （決定のある資料は検査14）。
 * FR-F500(L)（同 173D）は p.38、FR-F500J（同 107C）は p.16、FR-V500（同 165H）は p.4 の表に「容量」の欄があるので、ここには入れない
 * （TSV の srcSpec にそのページを書く）。FR-E700-NF・-NC（セールスとサービス No.853・856）は、カタログ L(名)06050-T p.10 の容量の欄を使う。
 * 資料の名前で限るのは、容量の欄がある資料（BCN-C21002-214C など）の行で motorKW を書き忘れたときに、
 * 今までどおり落とすため。
 */
const SOURCES_WITHOUT_KW = ['BCN-C21002-225', 'BCN-C21002-226', 'BCN-C21002-209'];

check(`motorKW と specs.ratedPowerKW が一致する（容量の欄が無い資料 ${SOURCES_WITHOUT_KW.join('・')} の行は、両方とも無い）`, (fail) => {
  for (const { row, rec } of paired) {
    const tsv = row.get('motorKW');
    const json = rec.specs?.ratedPowerKW;
    if (tsv === '' && SOURCES_WITHOUT_KW.includes(row.get('srcModel'))) {
      if ('ratedPowerKW' in (rec.specs ?? {})) fail(`${rec.model}: 資料に容量の欄が無いのに specs.ratedPowerKW=${JSON.stringify(json)} がある`);
      continue;
    }
    if (tsv === '') { fail(`${row.file}:${row.lineNo}: ${rec.model}: motorKW が空`); continue; }
    if (Number(tsv) !== json) {
      fail(`${rec.model}: motorKW=${tsv} ≠ specs.ratedPowerKW=${JSON.stringify(json)}`);
    }
  }
});

// ---- 11. 電源相数・電圧 --------------------------------------------------

/**
 * TSV は相数と電圧を数値2列で持ち、JSON は表示用の文字列（"3相200V"）と
 * 判定用の数値（voltClass）に分けて持つ。綴り方が違うだけで出所は同じ列なので、
 * TSV 側から JSON の表記を組み立てて突き合わせる。
 */
check('phaseIn / voltageIn と specs.voltage / specs.voltClass が一致する', (fail) => {
  const PHASE = { '1': '単相', '3': '3相' };
  for (const { row, rec } of paired) {
    const phaseIn = row.get('phaseIn');
    const voltageIn = row.get('voltageIn');
    const phase = PHASE[phaseIn];
    if (!phase) {
      fail(`${row.file}:${row.lineNo}: ${rec.model}: phaseIn="${phaseIn}" は 1 か 3 のいずれかであること`);
      continue;
    }
    const want = `${phase}${voltageIn}V`;
    if (rec.specs?.voltage !== want) {
      fail(`${rec.model}: phaseIn=${phaseIn} voltageIn=${voltageIn} → "${want}"`
        + ` ≠ specs.voltage=${JSON.stringify(rec.specs?.voltage)}`);
    }
    if (rec.specs?.voltClass !== Number(voltageIn)) {
      fail(`${rec.model}: voltageIn=${voltageIn} ≠ specs.voltClass=${JSON.stringify(rec.specs?.voltClass)}`);
    }
  }
});

// ---- 12. 後継型式 --------------------------------------------------------

/**
 * TSV は後継を型式名で、JSON は successorId（レコードID）で持つ。
 * ID を解決して型式名に戻し、資料の対応表と同じ相手を指していることを見る。
 * 型式名が同じでも別レコードを指していれば、画面には違う機種が出る。
 */
check('successors と successorId が指すレコードの model が一致する', (fail) => {
  for (const { row, rec } of paired) {
    const tsv = row.get('successors');
    const succ = rec.successorId ? inverterById.get(rec.successorId) : null;
    if (tsv === '') {
      if (rec.successorId) fail(`${rec.model}: TSV の successors が空なのに successorId=${rec.successorId} がある`);
      continue;
    }
    if (!rec.successorId) { fail(`${rec.model}: TSV は successors="${tsv}" だが successorId が無い`); continue; }
    if (!succ) { fail(`${rec.model}: successorId=${rec.successorId} が data/inverter.json に無い`); continue; }
    if (succ.model !== tsv) {
      fail(`${rec.model}: successors="${tsv}" ≠ successorId=${rec.successorId} の model="${succ.model}"`);
    }
  }
});

// ---- 13. 置換えの条件 ----------------------------------------------------

/**
 * TSV は「置換えに FR-E8AT03 が必要」という1文、JSON は { partType, partModel } の構造。
 * 形式が違うので TSV 側を解析して型式を取り出し、partModel と突き合わせる。
 *
 * partType（"取付互換アタッチメント"）は TSV に無い値で、同資料 p.26「４．オプション」の
 * 名称欄から起こしたもの。TSV を情報源にできないため、ここでは突合しない
 * （partType の規約は tools/verify-data.mjs の replacementNote 検査が見る）。
 */
check('TSV の note 列と replacementNote が一致する', (fail) => {
  let tsvNotes = 0;
  for (const { row, rec } of paired) {
    const note = row.get('note');
    const rn = rec.replacementNote;
    if (note === '') {
      if (rn) fail(`${rec.model}: TSV の note が空なのに replacementNote=${JSON.stringify(rn)} がある`);
      continue;
    }
    tsvNotes++;
    const m = REPLACEMENT_NOTE_RE.exec(note);
    if (!m) {
      // 読み飛ばすと「解析できないから一致とみなす」になる。書式違いはここで落とす
      fail(`${row.file}:${row.lineNo}: ${rec.model}: note="${note}" が「置換えに ○○ が必要」の書式でない`);
      continue;
    }
    if (!rn) { fail(`${rec.model}: TSV は note="${note}" だが replacementNote が無い`); continue; }
    if (rn.partModel !== m[1]) {
      fail(`${rec.model}: note の型式 "${m[1]}" ≠ replacementNote.partModel="${rn.partModel}"`);
    }
  }
  // 片方だけ増減する事故は、対応する行が無いと上のループでは見えない
  const jsonNotes = legacyRecords.filter((r) => r.replacementNote).length;
  if (tsvNotes !== jsonNotes) {
    fail(`note 列が非空の TSV 行 ${tsvNotes} 件 ≠ replacementNote を持つレコード ${jsonNotes} 件`);
  }
});

// ---- 14. 形名から取った容量 --------------------------------------------

/**
 * 置換え資料に容量の欄が無く、依頼者の決定（D120 追記5・11・30・38）で容量を形名の容量記号から取った資料。
 * FR-A100(E)（BCN-C21002-125）は p.14・p.15 の端子サイズの表に「容量」の列があるが、中身は形名と同じ容量記号（0.75K など）で、
 * 容量の値を別に示した欄ではないので、追記38 のとおり形名から取る側に入れる。
 * 資料から読んだ値と混ざらないように、TSV は srcSpec に、JSON は evidence.specs.srcNote に由来を書く。
 * 形名から取ってよいのはこの資料の行だけ（D107 の BCN-C21002-225 などに広げない）。
 * 形名の書式が違って容量記号を読めない行は、読み飛ばさず NG にする。
 */
const SOURCES_KW_FROM_NAME = ['BCN-C21002-229B', 'BCN-C21002-162H', 'BCN-C21002-230B', 'セールスとサービス No.832',
  'BCN-C21002-163F', 'BCN-C21002-218B', 'BCN-C21002-232A', 'BCN-C21002-171M', 'BCN-C21002-164C', 'BCN-C21002-193', 'BCN-C21002-125'];
const KW_FROM_NAME = '形名の容量記号';

check(`容量を形名から取った行（資料 ${SOURCES_KW_FROM_NAME.join('・')}）は motorKW が形名の容量記号と同じで、TSV と JSON の両方にその由来が書いてある`, (fail) => {
  let seen = 0;
  for (const { row, rec } of paired) {
    const fromName = SOURCES_KW_FROM_NAME.includes(row.get('srcModel'));
    if ((row.get('srcSpec') === KW_FROM_NAME) !== fromName) {
      fail(`${row.file}:${row.lineNo}: ${rec.model}: srcSpec="${row.get('srcSpec')}" が資料 ${row.get('srcModel')} と合わない`);
    }
    if (!fromName) continue;
    seen++;
    // 末尾の F は FR-F700PJ のフィルタパック付の記号で、容量記号はその手前まで（No.832「４．後継機種」の FR-F720PJ-□KF）
    // ほかのシリーズの形名に F が紛れ込んだら読めないまま落とすため、F を許すのは FR-F700PJ だけにする
    const m = (rec.series === 'FREQROL-F700PJ' ? /-(\d+(?:\.\d+)?)KF?$/ : /-(\d+(?:\.\d+)?)K$/).exec(rec.model);
    if (!m) { fail(`${rec.model}: 形名から容量記号を読めない`); continue; }
    if (row.get('motorKW') !== m[1]) fail(`${rec.model}: motorKW=${row.get('motorKW')} ≠ 形名の容量記号 ${m[1]}`);
    if (!rec.evidence?.specs?.srcNote?.includes('容量は形名の容量記号から')) fail(`${rec.model}: evidence.specs.srcNote に「容量は形名の容量記号から」が無い`);
  }
  if (seen === 0) fail('対象の行が0件');
});

// ---- 15. 富士電機の形名から取った容量 ------------------------------------

/**
 * 富士電機の旧形（D120 追記29）。置き換え形式一覧に容量の欄が無く、容量は形名の頭（FRN・FVR の直後）の数字から取る。
 * 三菱の容量記号（末尾の「1.5K」）とは位置も書き方も違うので、検査14 の資料の一覧に混ぜず、別に見る。
 * 形名から数字を読めない行は、読み飛ばさず NG にする。
 */
const KW_FROM_FUJI_NAME = '形名の容量の数字';
check(`富士電機の行は motorKW が形名の頭の容量の数字と同じで、TSV の srcSpec と JSON の出典に「${KW_FROM_FUJI_NAME}」と書いてある（ほかのメーカーの行には書かない）`, (fail) => {
  let seen = 0;
  for (const { row, rec } of paired) {
    const fuji = rec.maker === '富士電機';
    if ((row.get('srcSpec') === KW_FROM_FUJI_NAME) !== fuji) fail(`${row.file}:${row.lineNo}: ${rec.model}: srcSpec="${row.get('srcSpec')}" がメーカー ${rec.maker} と合わない`);
    if (!fuji) continue;
    seen++;
    const m = /^F(?:RN|VR)(\d+(?:\.\d+)?)[A-Z]/.exec(rec.model);
    if (!m) { fail(`${rec.model}: 形名から容量の数字を読めない`); continue; }
    if (row.get('motorKW') !== m[1]) fail(`${rec.model}: motorKW=${row.get('motorKW')} ≠ 形名の容量の数字 ${m[1]}`);
    if (!rec.evidence?.specs?.srcNote?.includes(`容量は${KW_FROM_FUJI_NAME}から`)) fail(`${rec.model}: evidence.specs.srcNote に「容量は${KW_FROM_FUJI_NAME}から」が無い`);
  }
  if (seen === 0) fail('対象の行が0件');
});

// ---- 結果 ----------------------------------------------------------------

console.log('');
if (failures.length) {
  console.error(`legacy 検証失敗: ${failures.length} / ${checkNo} 項目が NG`);
  process.exit(1);
}
console.log(`legacy 検証成功: ${checkNo} / ${checkNo} 項目すべて PASS`);
console.log(`  ${tsvFiles.length} ファイル / ${rows.length} 行 … ${tsvFiles.join(', ')}`);
console.log(`  照合先 data/*.json ${jsonFiles.length} ファイル ${knownModels.size} 型式`);
