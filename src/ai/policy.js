import { openingActive, evaluateCombat, getOutcome, isAttack, rulesFor, unseenCounts } from '../core/game.js';

export const AI_STYLES = Object.freeze({
  balanced: { name: '均衡型', description: '兼顾攻防，寻找稳定收益。' },
  aggressive: { name: '强攻型', description: '主动施压，优先打断你的蓄力。' },
  patient: { name: '蓄势型', description: '经营蓄力，等待突破防线的机会。' },
  trickster: { name: '诡诈型', description: '用公开牌制造威慑，出牌更难预测。' }
});

// Don't infer a pattern from a single attack. Five public plays are enough to
// recognize a rush and short enough to let the opponent switch plans.
function recentPressure(history, opponent) {
  const recent = history.slice(-5);
  if (recent.length < 2) return 0;
  const attacks = recent.filter(h => isAttack(h.cards[opponent])).length;
  return Math.max(0, (2 * attacks - recent.length) / recent.length);
}

function distribution(opponent, pressure) {
  const counts = unseenCounts(opponent);
  counts.attack *= 1 + 5 * pressure;
  counts.absoluteAttack *= 1 + 5 * pressure;
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  return Object.entries(counts).filter(([, n]) => n > 0).map(([type, n]) => ({ card: { type }, probability: n / total }));
}

function chargeValue(charge, remaining, difficulty, rulesVersion) {
  if (!remaining) return 0;
  const rules = rulesFor(rulesVersion);
  // The first layer is easier to replace under poise. Don't price it like
  // guaranteed damage when a guard, interrupt or reflection can still win.
  const curve = rules.poise ? [0, 0.64, 1.68, 3.30] : rules.chip ? [0, 0.85, 2.2, 3.45] : [0, 0.8, 1.85, 3.45];
  return (curve[Math.min(charge, 3)] + Math.max(0, charge - 3) * 0.55) *
    Math.min(1, remaining / 2) * (difficulty === 'hard' ? 1 : 0.85);
}

// Use the authority's terminal ordering, including unequal double KOs.
export function scoreCombat(view, actor, card, opponentCard, difficulty = 'hard', style = 'balanced', policyVersion = view.rulesVersion) {
  const own = view.players[actor], opponent = view.players[1 - actor];
  const result = evaluateCombat([own, opponent], [card, opponentCard], view.rulesVersion || 'classic', view.lastDuelResult).players;
  const outcome = getOutcome({ players: result, round: view.round, duel: view.duel });
  if (outcome) return outcome.winnerIndex === null ? 0 : outcome.winnerIndex === 0 ? 100 : -100;
  const remaining = (3 - view.round) * 4 + (4 - view.duel);
  const value = q => chargeValue(q, remaining, difficulty, policyVersion);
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

function responses(view, actor, hidden, pressure, adaptive, policyVersion) {
  const opponent = view.players[1 - actor];
  const shown = opponent.staged.find(c => c?.revealed && c.type !== 'back');
  if (!shown) return hidden;
  let weight = shownWeight(view, actor);
  const exposed = view.players[actor].staged.find(c => c?.revealed);
  if (adaptive && exposed) {
    // Model what our face-up card invites. Retain half the public prior:
    // neither the opponent's real alternative nor their decision is visible.
    const tendency = isAttack(shown) ? 0.9 : 0.15;
    weight += (tendency - weight) * pressure * 0.65;
    const counter = c => scoreCombat(view, 1 - actor, c, exposed, 'hard', 'balanced', policyVersion);
    const visible = counter(shown);
    const gaps = hidden.map(item => counter(item.card) - visible);
    const cap = n => Math.max(-3, Math.min(3, n));
    const preferShown = hidden.reduce((sum, item, i) =>
      sum + item.probability / (1 + Math.exp(cap(gaps[i] * 1.25))), 0);
    weight += (preferShown - weight) * 0.35;
    const scaled = hidden.map((item, i) => item.probability * Math.exp(cap(gaps[i] * 1.2) / 2));
    const total = scaled.reduce((a, b) => a + b, 0);
    hidden = hidden.map((item, i) => ({ card: item.card, probability: (item.probability + scaled[i] / total) / 2 }));
  }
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
function continuation(view, actor, card, opponentCard, belief, difficulty, style, policyVersion) {
  const remaining = (3 - view.round) * 4 + (4 - view.duel);
  if (!remaining) return 0;
  const combat = evaluateCombat([view.players[actor], view.players[1 - actor]], [card, opponentCard], view.rulesVersion || 'classic', view.lastDuelResult);
  if (combat.players.some(p => p.hp <= 0)) return 0;
  const pool = distinct(view.players[actor].hand);
  if (!pool.length) return 0;
  const next = { ...view, lastDuelResult: combat, round: view.duel === 4 ? view.round + 1 : view.round, duel: view.duel === 4 ? 1 : view.duel + 1,
    players: actor === 0 ? combat.players : [...combat.players].reverse() };
  if (view.duel === 4) next.players = next.players.map(p => ({ ...p, charge: Math.max(0, p.charge - rulesFor(view.rulesVersion).decay) }));
  return Math.max(...pool.map(c => belief.reduce((sum, item) => sum + item.probability * scoreCombat(next, actor, c, item.card, difficulty, style, policyVersion), 0)));
}

// Both staged cards are consumed. Save a scarce attack for a later exchange,
// and avoid spending a special on a slot we are unlikely to play.
function reserveValue(view, actor, cards, rest, values, opening) {
  const left = 4 - view.duel;
  if (!left && view.round === 3) return 0;
  const attacks = rest.filter(isAttack).length;
  let score = 0;
  if (left) {
    score += 0.11 * Math.min(left, attacks);
    if (cards.every(isAttack) && attacks < left) score -= 0.38;
    if (!attacks) score -= 0.2;
  }
  const lessUseful = values[0] > values[1] ? cards[1] : cards[0];
  const gap = Math.min(1, Math.abs(values[0] - values[1]) * 3);
  // With no way to charge, try to keep a real counter for an opening.
  // A regular guard already covers most threats outside that window.
  const own = view.players[actor];
  if (!own.hand.some(c => c.type === 'charge') && own.hand.some(c => c.type === 'defense')) {
    if (!opening && !view.players[1 - actor].charge) {
      if (cards.some(c => c.type === 'reflect')) score -= 0.34;
      if (cards.some(c => c.type === 'absolute')) score -= 0.1;
    }
    if (opening && cards.some(c => c.type === 'reflect')) score += 0.12;
    if (opening && !own.charge && cards.some(c => c.type === 'absoluteAttack')) score -= 0.22;
  }
  return score - 0.25 * (rareValue(cards[0]) + rareValue(cards[1])) - 0.5 * gap * rareValue(lessUseful);
}

// Saves use their original policy. Paired simulations can change the policy
// independently without changing the actual combat rules in the view.
export function chooseAction(view, actor, difficulty = 'normal', rng = Math.random, { style = 'balanced', policyVersion = view.rulesVersion } = {}) {
  if (!Object.hasOwn(AI_STYLES, style)) style = 'balanced';
  const own = view.players[actor];
  const opening = openingActive(view.rulesVersion, view.lastDuelResult);
  const reserves = rulesFor(policyVersion).poise;
  const adaptive = reserves && difficulty === 'hard';
  const pressure = adaptive ? recentPressure(view.history, 1 - actor) : 0;
  const hidden = difficulty === 'easy' ? [] : distribution(view.players[1 - actor], pressure);
  const belief = difficulty === 'easy' ? [] : responses(view, actor, hidden, pressure, adaptive, policyVersion);
  const table = new Map();
  const utility = (a, b) => {
    const key = `${a.type}/${b.type}`;
    if (!table.has(key)) table.set(key, scoreCombat(view, actor, a, b, difficulty, style, policyVersion));
    return table.get(key);
  };
  // Copies of a type share the same expectation within this decision only.
  const valuesByType = new Map();
  const expected = c => {
    if (!valuesByType.has(c.type)) valuesByType.set(c.type,
      belief.reduce((sum, item) => sum + item.probability * utility(c, item.card), 0));
    return valuesByType.get(c.type);
  };
  // Keep the trickster's noisy reveal. Spending both cards at random is far
  // more costly than bluffing, especially when attacks are scarce.
  let temperature = difficulty === 'hard' ? 0.16 : 0.4;
  if (difficulty === 'hard' && style === 'trickster') {
    temperature = !rulesFor(view.rulesVersion).opening ? 0.32 : view.phase === 'choose' ? 0.20 : 0.17;
  }
  const pick = (items, score) => sample(items, items.map(score), rng, temperature);
  if (view.phase === 'layout') {
    const pairs = own.hand.flatMap((a, i) => own.hand.slice(i + 1).map(b => [a, b]));
    if (difficulty === 'easy') {
      // Occasionally show the new tactic, with no inference about a hidden card.
      const options = opening ? pairs.filter(cards => cards.filter(isAttack).length === 1) : [];
      const pool = options.length && rng() < 0.45 ? options : pairs;
      return { type: 'layout', cardIds: pool[Math.floor(rng() * pool.length)].map(c => c.id) };
    }
    const unique = [...new Map(pairs.map(p => [[...p.map(c => c.type)].sort().join('/'), p])).values()];
    const pair = pick(unique, cards => {
      const values = cards.map(expected);
      const flexibility = hidden.reduce((sum, item) => sum + item.probability * Math.max(...cards.map(c => utility(c, item.card))), 0);
      const unplayedCost = Math.min(...cards.map(rareValue)) * 0.55;
      const rest = own.hand.filter(c => !cards.includes(c));
      const coverage = (rest.some(isAttack) ? 0.08 : 0) + (rest.some(c => c.type === 'charge') && own.charge < 3 ? 0.08 : 0);
      const counterplay = opening && difficulty === 'normal' && cards.filter(isAttack).length === 1 ? 0.22 : 0;
      const reserve = reserves ? reserveValue(view, actor, cards, rest, values, opening) : 0;
      return counterplay + reserve + Math.max(...values) * 0.75 + flexibility * 0.25 - unplayedCost + coverage + (cards[0].type !== cards[1].type ? 0.12 : 0);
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
      const shortage = reserves ? Math.max(0, 4 - rest.filter(isAttack).length) * 0.5 : 0;
      return coverage - shortage - cards.reduce((sum, c) => sum + expected(c) + rareValue(c), 0);
    });
    return { type: 'discard', cardIds: discard.map(c => c.id) };
  }
  if (view.phase === 'reveal') {
    if (difficulty === 'easy') return { type: 'reveal', slot: rng() < 0.5 ? 0 : 1 };
    const counters = own.staged.map(c => hidden.map(item => scoreCombat(view, 1 - actor, item.card, c, difficulty, 'balanced', policyVersion)));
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
    if (difficulty === 'easy') {
      const attack = opening && own.staged.filter(isAttack).length === 1 && rng() < 0.60;
      return { type: 'play', slot: attack ? own.staged.findIndex(isAttack) : Math.floor(rng() * 2) };
    }
    const slot = pick([0, 1], i => {
      const card = own.staged[i];
      let score = expected(card);
      if (difficulty === 'hard') score += 0.35 * belief.reduce((sum, item) => sum + item.probability * continuation(view, actor, card, item.card, hidden, difficulty, style, policyVersion), 0);
      return score;
    });
    return { type: 'play', slot };
  }
  throw new Error('AI 当前无法行动。');
}
