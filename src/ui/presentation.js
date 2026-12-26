// Shared visual vocabulary. Rules and private card data stay in the session layer.
const paths = {
  attack: '<path d="m5 3 16 16M19 3 3 19M4 3l4 1-4 4-1-4m17-1-4 1 4 4 1-4M2 17l5 5m10 0 5-5"/>',
  absoluteAttack: '<path d="m5 21 13-15m-7 1 10-5-4 10-1-5-5 0M3 14l7 6M2 21l4-1"/>',
  defense: '<path d="M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6l-9-4Z"/><path d="M12 6v11"/>',
  absolute: '<path d="M3 15a9 9 0 0 1 18 0v5H3v-5Z"/><path d="M7 15a5 5 0 0 1 10 0M12 1v3M1 8l3 2m19-2-3 2M2 23h20"/>',
  charge: '<path d="m14 2-10 12h7l-1 8 10-13h-7l1-7Z"/>',
  reflect: '<ellipse cx="12" cy="11" rx="6" ry="9"/><path d="m9 14 6-6M8 22h8M3 5 1 9l4 1m16 4 2-4-4-1"/>',
  lock: '<rect x="5" y="10" width="14" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v3"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  private: '<path d="m3 3 18 18M10 5h2c6 0 10 7 10 7a21 21 0 0 1-4 4M6 6a22 22 0 0 0-4 6s4 7 10 7h2"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>'
};
export function icon(name, className = '') {
  return `<svg class="ui-icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.attack}</svg>`;
}
export const CARD_KEYWORDS = {
  attack: '伤害 1 + 蓄力', absoluteAttack: '击穿普通防御', defense: '抵挡普通进攻',
  absolute: '高阶防御', charge: '成功时蓄力 +1', reflect: '反弹至多 2 点'
};

// For ordinary attack versus guard, the attacker's charge is public on both seats.
export function openingKeyword(type, charge) {
  if (type === 'attack') return charge < 3 ? '对普防 1 点' : '击穿普防';
  if (type === 'defense') return charge < 3 ? '受普攻 1 点' : '普攻将击穿';
  return CARD_KEYWORDS[type];
}

// Use the authority's events, never infer a hidden card or recompute combat rules.
export function battleCues(result) {
  return result.events.map(event => {
    if (event.type === 'damage') {
      if (event.opening) return { kind: 'opening', player: event.target, text: '被破阵 −1 生命', sound: 'damage' };
      if (event.chip) return { kind: 'chip', player: event.target, text: `护盾擦伤 −${event.amount} 生命`, sound: 'damage' };
      const pierced = ['defense','absolute'].includes(result.cards[event.target].type);
      return { kind: pierced ? 'pierce' : 'damage', player: event.target, text: `${pierced ? '击穿 ' : ''}−${event.amount} 生命`, sound: 'damage' };
    }
    if (event.type === 'reflect') return { kind: 'reflect', player: event.target, text: `遭反弹 −${event.amount} 生命`, sound: 'reflect' };
    if (event.type === 'block') return { kind: 'block', player: event.actor, text: '格挡成功', sound: 'block' };
    if (event.type === 'charge') return { kind: 'charge', player: event.actor, text: event.poise ? '起势 +1 蓄力' : `蓄力 +${event.amount}`, sound: 'charge' };
    return { kind: 'chargeFailed', player: event.actor, text: '蓄力被打断', sound: 'block' };
  });
}

// A single hit can both hurt and grant a charge. Keep those two facts
// together, including when motion is disabled or the player skips the scene.
export function exchangeText(result, me) {
  const side = i => i === me ? '我方' : '对手';
  const gain = result.events.find(e => e.poise);
  if (gain) return `${side(gain.actor)}起势，生命 −1，蓄力 +1`;
  return battleCues(result).map(c => `${side(c.player)} ${c.text}`).join(' · ') || '双方无伤';
}
