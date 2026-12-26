import { deckCounts, evaluateCombat, getOutcome, isAttack, rulesFor } from '../core/game.js';

export const AI_STYLES = Object.freeze({
  balanced: { name: '均衡型', description: '兼顾攻防，寻找稳定收益。' },
  aggressive: { name: '强攻型', description: '主动施压，优先打断你的蓄力。' },
  patient: { name: '蓄势型', description: '经营蓄力，等待突破防线的机会。' },
  trickster: { name: '诡诈型', description: '用公开牌制造威慑，出牌更难预测。' }
});

function distribution(opponent) {
  const counts = deckCounts(opponent.config);
  for (const c of [...opponent.publicCards, ...opponent.staged.filter(c => c && c.type !== 'back' && c.revealed)]) counts[c.type] = Math.max(0, counts[c.type] - 1);
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  return Object.entries(counts).filter(([, n]) => n > 0).map(([type, n]) => ({ card: { type }, probability: n / total }));
}

function chargeValue(charge, remaining, difficulty, rulesVersion) {
  if (!remaining) return 0;
  const curve = rulesFor(rulesVersion).chip ? [0, 0.85, 2.2, 3.45] : [0, 0.8, 1.85, 3.45];
  return (curve[Math.min(charge, 3)] + Math.max(0, charge - 3) * 0.55) *
    Math.min(1, remaining / 2) * (difficulty === 'hard' ? 1 : 0.85);
}

// Use the authority's terminal ordering, including unequal double KOs.
export function scoreCombat(view, actor, card, opponentCard, difficulty = 'hard', style = 'balanced') {
  const own = view.players[actor], opponent = view.players[1 - actor];
  const result = evaluateCombat([own, opponent], [card, opponentCard], view.rulesVersion || 'classic').players;
  const outcome = getOutcome({ players: result, round: view.round, duel: view.duel });
  if (outcome) return outcome.winnerIndex === null ? 0 : outcome.winnerIndex === 0 ? 100 : -100;
  const remaining = (3 - view.round) * 4 + (4 - view.duel);
  const value = q => chargeValue(q, remaining, difficulty, view.rulesVersion);
  let score = opponent.hp - result[1].hp - (own.hp - result[0].hp) * (own.hp <= 3 ? 1.15 : 1);
  score += (value(result[0].charge) - value(own.charge)) * (style === 'patient' ? 1.2 : 1);
  score -= (value(result[1].charge) - value(opponent.charge)) * 0.95;
  if (style === 'aggressive' && isAttack(card)) score += 0.22;
  if (style === 'trickster' && card.type === 'reflect') score += 0.12;
  return score;
}

function shownWeight(view, actor) {
  const history = view.history.filter(h => h.revealedCards?.[1 - actor]);
  const used = history.filter(h => h.revealedCards[1 - actor].type === h.cards[1 - actor].type).length;
  // Smoothed type-level signal; identical types cannot identify a physical slot.
  return Math.max(0.3, Math.min(0.75, (used + 3) / (history.length + 6)));
}

function responses(view, actor, hidden) {
  const opponent = view.players[1 - actor];
  const shown = opponent.staged.find(c => c && c.type !== 'back' && c.revealed);
  if (!shown) return hidden;
  const weight = shownWeight(view, actor);
  return [{ card: shown, probability: weight },
    ...hidden.map(item => ({ ...item, probability: item.probability * (1 - weight) }))];
}

const distinct = cards => [...new Map(cards.map(c => [c.type, c])).values()];
const rareValue = c => ({ absolute: 0.2, absoluteAttack: 0.35, reflect: 0.35 })[c.type] || 0;

function sample(items, scores, rng, temperature) {
  const max = Math.max(...scores), weights = scores.map(s => Math.exp((s - max) / temperature));
  let cursor = rng() * weights.reduce((a, b) => a + b, 0);
  return items[weights.findIndex(w => (cursor -= w) <= 0)] ?? items.at(-1);
}

// One additional duel uses only a public belief and the actor's remaining hand.
function continuation(view, actor, card, opponentCard, belief, difficulty, style) {
  const remaining = (3 - view.round) * 4 + (4 - view.duel);
  if (!remaining) return 0;
  const combat = evaluateCombat([view.players[actor], view.players[1 - actor]], [card, opponentCard], view.rulesVersion || 'classic');
  if (combat.players.some(p => p.hp <= 0)) return 0;
  const pool = distinct(view.players[actor].hand);
  if (!pool.length) return 0;
  const next = { ...view, round: view.duel === 4 ? view.round + 1 : view.round, duel: view.duel === 4 ? 1 : view.duel + 1,
    players: actor === 0 ? combat.players : [...combat.players].reverse() };
  if (view.duel === 4) next.players = next.players.map(p => ({ ...p, charge: Math.max(0, p.charge - rulesFor(view.rulesVersion).decay) }));
  return Math.max(...pool.map(c => belief.reduce((sum, item) => sum + item.probability * scoreCombat(next, actor, c, item.card, difficulty, style), 0)));
}

// Accept only a redacted view. Style and difficulty are independent.
export function chooseAction(view, actor, difficulty = 'normal', rng = Math.random, { style = 'balanced' } = {}) {
  if (!Object.hasOwn(AI_STYLES, style)) style = 'balanced';
  const own = view.players[actor];
  const hidden = difficulty === 'easy' ? [] : distribution(view.players[1 - actor]);
  const belief = difficulty === 'easy' ? [] : responses(view, actor, hidden);
  const table = new Map();
  const utility = (a, b) => {
    const key = `${a.type}/${b.type}`;
    if (!table.has(key)) table.set(key, scoreCombat(view, actor, a, b, difficulty, style));
    return table.get(key);
  };
  // Copies of a type share the same expectation within this decision only.
  const valuesByType = new Map();
  const expected = c => {
    if (!valuesByType.has(c.type)) valuesByType.set(c.type,
      belief.reduce((sum, item) => sum + item.probability * utility(c, item.card), 0));
    return valuesByType.get(c.type);
  };
  const pick = (items, score) => sample(items, items.map(score), rng, difficulty === 'hard' ? (style === 'trickster' ? 0.32 : 0.16) : 0.4);
  if (view.phase === 'layout') {
    const pairs = own.hand.flatMap((a, i) => own.hand.slice(i + 1).map(b => [a, b]));
    const unique = difficulty === 'easy' ? pairs : [...new Map(pairs.map(p => [[...p.map(c => c.type)].sort().join('/'), p])).values()];
    const pair = difficulty === 'easy' ? pairs[Math.floor(rng() * pairs.length)] : pick(unique, cards => {
      const values = cards.map(expected);
      const flexibility = hidden.reduce((sum, item) => sum + item.probability * Math.max(...cards.map(c => utility(c, item.card))), 0);
      const unplayedCost = Math.min(...cards.map(rareValue)) * 0.55;
      const rest = own.hand.filter(c => !cards.includes(c));
      const coverage = (rest.some(isAttack) ? 0.08 : 0) + (rest.some(c => c.type === 'charge') && own.charge < 3 ? 0.08 : 0);
      return Math.max(...values) * 0.75 + flexibility * 0.25 - unplayedCost + coverage + (cards[0].type !== cards[1].type ? 0.12 : 0);
    });
    return { type: 'layout', cardIds: pair.map(c => c.id) };
  }
  if (view.phase === 'discard') {
    if (difficulty === 'easy') {
      const cards = [...own.hand];
      for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
      return { type: 'discard', cardIds: cards.slice(0, 2).map(c => c.id) };
    }
    const candidates = own.hand.flatMap((a, i) => own.hand.slice(i + 1).map(b => [a, b]));
    const discard = pick(candidates, cards => {
      const rest = own.hand.filter(c => !cards.includes(c));
      const coverage = new Set(rest.map(c => c.type)).size * 0.18;
      return coverage - cards.reduce((sum, c) => sum + expected(c) + rareValue(c), 0);
    });
    return { type: 'discard', cardIds: discard.map(c => c.id) };
  }
  if (view.phase === 'reveal') {
    if (difficulty === 'easy') return { type: 'reveal', slot: rng() < 0.5 ? 0 : 1 };
    const counters = own.staged.map(c => hidden.map(item => scoreCombat(view, 1 - actor, item.card, c, difficulty)));
    const scores = [0, 1].map(slot => {
      const weights = hidden.map((item, index) => {
        const response = counters[slot][index], other = counters[1 - slot][index];
        return Math.exp(Math.max(-20, Math.min(20, (response * 0.65 + other * 0.35) / 0.8))) * item.probability;
      });
      const total = weights.reduce((a, b) => a + b, 0) || 1;
      return Math.max(...own.staged.map(c => hidden.reduce((sum, item, i) => sum + weights[i] / total * utility(c, item.card), 0)));
    });
    return { type: 'reveal', slot: sample([0, 1], scores, rng, style === 'trickster' ? 0.38 : 0.25) };
  }
  if (view.phase === 'choose') {
    if (difficulty === 'easy') return { type: 'play', slot: Math.floor(rng() * 2) };
    const slot = pick([0, 1], i => {
      const card = own.staged[i];
      let score = expected(card);
      if (difficulty === 'hard') score += 0.35 * belief.reduce((sum, item) => sum + item.probability * continuation(view, actor, card, item.card, hidden, difficulty, style), 0);
      return score;
    });
    return { type: 'play', slot };
  }
  throw new Error('AI 当前无法行动。');
}
