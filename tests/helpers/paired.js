import { openingActive } from '../../src/core/game.js';

// Keep a low-cost second card instead of burning two high priorities at once.
// "counter" keys off the same public no-damage signal in both versions.
export const conserve = plan => (view, actor, difficulty, rng) => {
  if (view.phase === 'reveal') return { type: 'reveal', slot: rng() < .5 ? 0 : 1 };
  if (view.phase === 'choose') return { type: 'play', slot: 0 };
  const hand = view.players[actor].hand.slice();
  function take(order) {
    const type = order.find(t => hand.some(c => c.type === t));
    return hand.splice(hand.findIndex(c => c.type === type), 1)[0].id;
  }
  const spare = ['defense', 'charge', 'attack', 'absolute', 'reflect', 'absoluteAttack'];
  if (view.phase === 'discard') return { type: 'discard', cardIds: [take(spare), take(spare)] };
  const pressure = openingActive('opening', view.lastDuelResult);
  const attack = plan === 'rush' || (plan === 'build' && view.players[actor].charge > 0) || (plan === 'counter' && (pressure || view.players[actor].charge >= 3));
  const primary = attack
    ? ['attack', 'absoluteAttack', 'reflect', 'charge', 'defense', 'absolute']
    : plan === 'build' ? ['charge', 'reflect', 'attack', 'absoluteAttack', 'defense', 'absolute']
    : pressure ? ['reflect', 'absolute', 'defense', 'charge', 'absoluteAttack', 'attack']
      : ['defense', 'charge', 'reflect', 'absolute', 'absoluteAttack', 'attack'];
  return { type: 'layout', cardIds: [take(primary), take(spare)] };
};

const mean = xs => xs.reduce((sum, x) => sum + x, 0) / xs.length;
export function pairedChange(old, current, key) {
  // Cluster by seed. For per-duel rates, adjust for the varying duel counts
  // caused by early KOs via the linearization of a ratio of means.
  const proportion = key === 'unchanged' || key === 'noDamage' || key === 'gapChanges';
  const estimate = rows => {
    const divisor = proportion ? mean(rows.map(r => r.duels)) : 1;
    const value = mean(rows.map(r => r[key])) / divisor;
    const influence = rows.map(r => (r[key] - value * (proportion ? r.duels : 1)) / divisor);
    return { value, influence };
  };
  const a = estimate(old), b = estimate(current), delta = b.value - a.value;
  const diffs = a.influence.map((v, i) => b.influence[i] - v);
  const margin = 1.96 * Math.sqrt(mean(diffs.map(d => d*d)) / (old.length - 1));
  return { delta, interval95: [delta - margin, delta + margin] };
}
