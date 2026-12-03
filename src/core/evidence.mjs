/**
 * 検証状態（evidence）の解決と表示。
 *
 * 移行元は unverified / dimVerified / specVerified / rangeVerified / verified /
 * anchor の6フラグに分かれ、しかも極性が逆のものが混在していた。ここでは
 * 側面（model/dims/specs）ごとの3値に統一し、既定は unverified（安全側）とする。
 */
import { esc } from './util.mjs';
import { getCategory } from './registry.mjs';

export const ASPECTS = ['model', 'dims', 'specs'];

const LABEL = {
  verified: { text: '確認済', cls: 'ev-ok' },
  estimated: { text: '代表値', cls: 'ev-warn' },
  unverified: { text: '未確認', cls: 'ev-dim' },
};

const ASPECT_LABEL = { model: '型式', dims: '寸法', specs: '仕様' };

/** キー欠落は unverified 扱い（安全側に倒す） */
export function stateOf(device, aspect) {
  const s = device?.evidence?.[aspect]?.state;
  return LABEL[s] ? s : 'unverified';
}

export function isVerified(device, aspect) {
  return stateOf(device, aspect) === 'verified';
}

/** そのレコードで最も弱い側面。カード上の総合表示に使う。 */
export function weakestState(device) {
  const order = ['unverified', 'estimated', 'verified'];
  return ASPECTS.map((a) => stateOf(device, a)).sort((x, y) => order.indexOf(x) - order.indexOf(y))[0];
}

/** 並び替え用: verified を先に */
export function evidenceRank(device) {
  return { verified: 0, estimated: 1, unverified: 2 }[weakestState(device)];
}

/** 側面ごとのバッジ列（確認画面用）。出典があればリンクにする。 */
export function evidenceRow(device) {
  return ASPECTS.map((aspect) => {
    const state = stateOf(device, aspect);
    const src = device?.evidence?.[aspect] || {};
    const label = `${ASPECT_LABEL[aspect]} ${LABEL[state].text}`;
    const inner = src.srcUrl
      ? `<a href="${esc(src.srcUrl)}" target="_blank" rel="noopener">${esc(label)}</a>`
      : esc(label);
    const note = src.srcNote ? `<span class="ev-note">${esc(src.srcNote)}</span>` : '';
    const at = src.checkedAt ? `<span class="ev-note">${esc(src.checkedAt)}</span>` : '';
    return `<span class="badge ${LABEL[state].cls}">${inner}${note}${at}</span>`;
  }).join('');
}

/**
 * そのレコードのカテゴリが、外形寸法を持たず取付穴を仕様で比べると宣言しているか
 * （`registerCategory` の `mountHolesInSpecs`。docs/design-limit-switch.md 2-5 の D100）。
 *
 * 宣言しているカテゴリでは、外形寸法の状態は「確かめていない」ではなく「持たない」の意味になる。
 * そこで「外形寸法が未確認」を理由に警告や「要確認」を出すと、取付穴を資料で比べている型式まで
 * 確かめていないように読ませる（リミットスイッチの34型式すべてに出ていた）。
 *
 * カテゴリは呼び出し側から受け取らず、レコードの `category` から引く。`statusBadges` は①の一覧・
 * ②・③の見出しと候補カードの4か所から呼ばれ、引数で渡させると1か所の渡し忘れで、その画面だけ
 * 印が残る（逆に、宣言の無いカテゴリでは今までどおりなので、渡し忘れが検査で見えにくい）。
 */
export function holdsNoDims(device) {
  return getCategory(device?.category)?.mountHolesInSpecs === true;
}

/**
 * 発注前の注意書き。状態に応じて出し分ける。
 * 仕様（`specs`）の文は全カテゴリで出す。外形寸法の文は `holdsNoDims` のカテゴリでは出さない
 * （D100。仕様が代表値・未確認の警告は、取付穴の値そのものの確からしさの話なので残す）。
 */
export function warningFor(device) {
  const specs = stateOf(device, 'specs');
  const dims = stateOf(device, 'dims');
  const out = [];
  if (specs === 'estimated') {
    out.push('この型式の仕様値は<b class="amber">代表値</b>です。発注前にメーカー仕様書で確定してください。');
  } else if (specs === 'unverified') {
    out.push('この型式の仕様は<b class="amber">未確認</b>です。発注前にメーカー仕様書で確認してください。');
  }
  if (dims !== 'verified' && !holdsNoDims(device)) {
    out.push('外形寸法・取付穴ピッチが<b class="amber">未確認</b>のため、寸法比較は行いません。');
  }
  return out;
}
