import { CARD_TYPES, deckCounts, evaluateCombat, getOutcome, rulesFor } from '../core/game.js';
import { battleCues, icon } from './presentation.js';

export const CARD_ORDER = ['attack', 'absoluteAttack', 'defense', 'absolute', 'reflect', 'charge'];
const SHORT_NAMES = { absoluteAttack: '绝攻', defense: '普防', absolute: '绝防' };
export const KEYS = '1234567890-=';
export function deckStrip(config) {
  const counts = deckCounts(config);
  return CARD_ORDER.map(type => {
    const card = CARD_TYPES[type];
    return `<div class="deck-entry" title="${card.name}"><span class="card ${card.className}" aria-hidden="true"></span>
      <span class="deck-name">${card.name}</span><span class="deck-short">${SHORT_NAMES[type] || card.name}</span><b>×${counts[type]}</b></div>`;
  }).join('');
}

// This is a conditional comparison, never a prediction. Deliberately avoid all
// opponent fields except HP, charge and the card already turned face up.
export function compareRevealed(view, actor) {
  if (view.phase !== 'choose') return null;
  const own = view.players[actor], other = view.players[1 - actor];
  const shown = other.staged.find(card => card?.revealed);
  if (!shown || !Object.hasOwn(CARD_TYPES, shown.type)) return null;
  const initial = [own, other].map(({ hp, charge }) => ({ hp, charge }));
  return {
    shown: shown.type,
    rows: own.staged.map(({ type }) => {
      const cards = [{ type }, { type: shown.type }];
      const result = evaluateCombat(initial, cards, view.rulesVersion);
      const outcome = getOutcome({ ...result, round: view.round, duel: view.duel });
      const cues = battleCues({ ...result, cards }).map(c => (c.kind === 'chargeFailed' ? '' :
        c.player === 0 ? '我方 ' : '对手 ') + c.text);
      return { type, players: result.players, outcome,
        text: cues.join(' · ') || '双方无伤', finish: !outcome ? '' : outcome.winnerIndex === null ? '平局' : outcome.winnerIndex === 0 ? '我方胜' : '对手胜' };
    })
  };
}

export function renderIntel(root, view, actor, forecast) {
  const compare = forecast && compareRevealed(view, actor);
  const own = view.players[actor], other = view.players[1 - actor];
  root.classList.toggle('forecast', !!compare);
  if (compare) {
    root.innerHTML = `<h3>${icon('eye')} 若对手打出${CARD_TYPES[compare.shown].name}</h3>
      <div class="intel-rows">${compare.rows.map((row, index) =>
        `<div class="forecast-row${own.playChoice === index ? ' chosen' : ''}"><strong>${index + 1} · ${CARD_TYPES[row.type].name}</strong>
          <p>${row.text}${row.finish ? ' · ' + row.finish : ''}</p></div>`).join('')}</div>
      <small>对手也可以改打暗牌</small>`;
    return;
  }
  const last = view.lastDuelResult;
  const line = (name, card) => `<div class="intel-line">${name}<b>${icon(card.type)} ${CARD_TYPES[card.type].name}</b></div>`;
  const rule = rulesFor(view.rulesVersion);
  const memory = ['absoluteAttack', 'absolute', 'reflect'].map(type => {
    const seen = other.publicCards.filter(card => card.type === type).length +
      other.staged.filter(card => card?.revealed && card.type === type).length;
    return `<span title="${CARD_TYPES[type].name}已公开 ${seen} 张">${icon(type)} ${SHORT_NAMES[type] || '反弹'} ${seen}/${deckCounts(other.config)[type]}</span>`;
  }).join('');
  root.innerHTML = `<div class="intel-previous">${last
    ? `<h3>上次交锋</h3>${line('对手', last.cards[1 - actor])}${line('我方', last.cards[actor])}`
    : `<h3>交锋规则</h3><p>进攻命中造成 1 + 蓄力伤害。蓄力达到 3 层可击穿普防。</p><small>${rule.decay ? '跨回合蓄力减少 1 层' : '跨回合保留蓄力'}</small>`}</div>
    <div class="intel-memory"><h3>对手已公开的特殊牌</h3><div>${memory}</div>
      <small>已公开数量 / 初始牌数</small></div>`;
}
