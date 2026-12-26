export const CARD_TYPES = {
  attack: { name: '进攻', mark: '攻', className: 'type-attack', desc: '命中造成 1 + 蓄力伤害；打出即清空蓄力。' },
  absoluteAttack: { name: '绝对进攻', mark: '破', className: 'type-absolute-attack', desc: '击穿普防；至少 3 层蓄力时击穿绝防。打出即清空蓄力。' },
  defense: { name: '普通防御', mark: '防', className: 'type-defense', desc: '挡住普通进攻；会被绝对进攻或至少 3 层蓄力突破。' },
  absolute: { name: '绝对防御', mark: '绝', className: 'type-absolute', desc: '可挡普通进攻；只会被至少 3 层蓄力的绝对进攻突破。' },
  charge: { name: '蓄力', mark: '蓄', className: 'type-charge', desc: '未撞上进攻时蓄力 +1；跨回合保留，进攻时清空。' },
  reflect: { name: '反弹', mark: '反', className: 'type-reflect', desc: '免受本次进攻伤害，并反弹最多 2 点给攻击方。' }
};
export const FIXED_COUNTS = { attack: 9, absoluteAttack: 1, absolute: 1, reflect: 2 };
export const FLEX_CARD_COUNT = 17;
// Missing versions belong to old saves; replay them with their original rules.
export const RULESETS = Object.freeze({
  classic: Object.freeze({ chip: 0, decay: 1, label: '经典规则' }),
  chip: Object.freeze({ chip: 1, decay: 1, label: '2 层蓄力擦伤' }),
  persistent: Object.freeze({ chip: 0, decay: 0, label: '跨回合保留蓄力' }),
  opening: Object.freeze({ chip: 0, decay: 0, opening: true, label: '破阵 · 跨回合保留蓄力' }),
  poise: Object.freeze({ chip: 0, decay: 0, opening: true, poise: true, label: '起势 · 破阵 · 跨回合保留蓄力' })
});
export const DEFAULT_RULESET = 'poise';
export const rulesFor = version => RULESETS[version || 'classic'];
// A shared opportunity comes only from the last resolved public exchange.
// It survives the discard step, and cannot accumulate or diverge between seats.
export function openingActive(version, previous) {
  return !!(rulesFor(version)?.opening && Array.isArray(previous?.events) &&
    !previous.events.some(e => e.type === 'damage' || e.type === 'reflect'));
}
// Check the simultaneous starting snapshot. The attack will have already
// spent its charge by the time the defender's gain is applied.
export function canPoise(version, players) {
  return !!rulesFor(version)?.poise && players.every(p => p.charge === 0);
}
export function cardDescription(card, version = DEFAULT_RULESET) {
  const rules = rulesFor(version);
  if (rules.poise && card.type === 'charge') return '未受攻击时蓄力 +1。双方都是 0 层时，遇普攻仍能起势，受 1 点伤害并蓄力 +1。绝攻始终打断蓄力。跨回合保留，进攻时清空。';
  if (rules.poise && card.type === 'attack') return '命中造成 1 + 蓄力伤害，打出清空蓄力。双方 0 层时无法打断蓄力。上次双方无伤后，0–2 层对普防造成 1 点。3 层起全额击穿普防。';
  if (rules.opening && card.type === 'attack') return '命中造成 1 + 蓄力伤害。上次双方无伤时触发破阵，遇普防也能造成 1 点。3 层起照常击穿。打出清空蓄力。';
  if (rules.opening && card.type === 'defense') return '抵挡普通进攻。上次双方无伤时，0–2 层普攻可破阵，仍受 1 点伤害。绝对进攻或 3 层以上普攻造成全额伤害。';
  if (card.type === 'charge' && rules.decay) return '未撞上进攻时蓄力 +1；本局沿用跨回合减少 1 层的经典规则。';
  if (rules.chip && card.type === 'attack') return '命中造成 1 + 蓄力伤害；2 层对普防造成 1 点擦伤，3 层完整击穿。打出即清空蓄力。';
  if (rules.chip && card.type === 'defense') return '抵挡普通进攻；2 层蓄力攻击造成 1 点擦伤，3 层完整击穿。';
  return CARD_TYPES[card.type].desc;
}
export const PHASES = ['layout', 'reveal', 'choose', 'discard', 'gameover'];
export const cardLabel = card => CARD_TYPES[card.type].name;
export const isAttack = card => card?.type === 'attack' || card?.type === 'absoluteAttack';
export const isDefense = card => card?.type === 'defense' || card?.type === 'absolute';
export const isReflect = card => card?.type === 'reflect';
export const phaseKey = game => `${game.gameId}:${game.round}:${game.duel}:${game.phase}`;
// getRandomValues also works on LAN HTTP pages where randomUUID is unavailable.
export function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function validateConfig(config = { defense: 10 }) {
  if (!config || !Number.isInteger(config.defense) || config.defense < 0 || config.defense > FLEX_CARD_COUNT) {
    throw new Error('普通防御必须是 0–17 之间的整数。');
  }
  return { defense: config.defense };
}
export function createRng(seed) {
  let value = seed >>> 0;
  const rng = () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
  rng.getState = () => value;
  return rng;
}
export function deckCounts(config) {
  const { defense } = validateConfig(config);
  return { ...FIXED_COUNTS, defense, charge: FLEX_CARD_COUNT - defense };
}
// Upper bounds only. Facedown discards are still unaccounted for. Check the
// public flag before reading the type, including when passed an unredacted slot.
export function unseenCounts({ config, publicCards, staged }) {
  const counts = deckCounts(config);
  for (const c of publicCards) counts[c.type] = Math.max(0, counts[c.type] - 1);
  for (const c of staged) {
    if (c?.revealed && Object.hasOwn(counts, c.type)) counts[c.type] = Math.max(0, counts[c.type] - 1);
  }
  return counts;
}
export function buildDeck(config, rng = Math.random, makeId = newId) {
  const deck = Object.entries(deckCounts(config)).flatMap(([type, count]) =>
    Array.from({ length: count }, () => ({ id: makeId(), type, revealed: false, public: false })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
export function createGame(configs = [{ defense: 10 }, { defense: 9 }], options = {}) {
  if (!Array.isArray(configs) || configs.length !== 2) throw new Error('需要双方牌组。');
  const rng = options.rng || Math.random;
  const rulesVersion = options.rulesVersion || DEFAULT_RULESET;
  if (!Object.hasOwn(RULESETS, rulesVersion)) throw new Error('不支持此规则版本。');
  const players = configs.map((config, index) => {
    const deck = buildDeck(validateConfig(config), rng, options.makeId);
    return { name: options.names?.[index] || `玩家${index === 0 ? '一' : '二'}`, hp: 10, charge: 0,
      deck, hand: deck.splice(0, 10), discard: [], staged: [null, null],
      revealChoice: null, playChoice: null, submitted: false, config: validateConfig(config) };
  });
  return { gameId: options.gameId || newId(), rulesVersion, revision: 0, phase: 'layout', round: 1, duel: 1,
    players, outcome: null, winnerMessage: '', lastDuelResult: null, history: [],
    log: ['双方洗牌，各抽 10 张，第一回合开始。'] };
}
export function attackBlocked(attackCard, charge, defenseCard) {
  if (!isDefense(defenseCard)) return false;
  if (attackCard.type === 'absoluteAttack') return defenseCard.type === 'absolute' && charge < 3;
  return defenseCard.type === 'absolute' || charge < 3;
}

// Evaluates both attacks from the same starting snapshot, including simultaneous KOs.
export function evaluateCombat(players, cards, rulesVersion = DEFAULT_RULESET, previous = null) {
  const rules = rulesFor(rulesVersion);
  if (!rules) throw new Error('不支持此规则版本。');
  const opening = openingActive(rulesVersion, previous);
  const next = players.map(p => ({ hp: p.hp, charge: p.charge }));
  const events = [];
  cards.forEach((card, actor) => {
    const target = 1 - actor;
    if (!isAttack(card)) return;
    const damage = 1 + players[actor].charge;
    if (isReflect(cards[target])) {
      next[actor].hp -= Math.min(damage, 2);
      events.push({ type: 'reflect', actor: target, target: actor, amount: Math.min(damage, 2) });
    } else if (opening && card.type === 'attack' && cards[target].type === 'defense' && players[actor].charge < 3) {
      next[target].hp--;
      events.push({ type: 'damage', actor, target, amount: 1, opening: true });
    } else if (rules.chip && card.type === 'attack' && players[actor].charge === 2 && cards[target].type === 'defense') {
      next[target].hp -= rules.chip;
      events.push({ type: 'damage', actor, target, amount: rules.chip, chip: true });
    } else if (attackBlocked(card, players[actor].charge, cards[target])) {
      events.push({ type: 'block', actor: target, target: actor, amount: 0 });
    } else {
      next[target].hp -= damage;
      events.push({ type: 'damage', actor, target, amount: damage });
    }
    next[actor].charge = 0;
  });
  cards.forEach((card, actor) => {
    if (card.type !== 'charge') return;
    const incoming = cards[1 - actor];
    const poise = incoming.type === 'attack' && canPoise(rulesVersion, players);
    const success = poise || !isAttack(incoming);
    if (success) next[actor].charge++;
    events.push({ type: success ? 'charge' : 'chargeFailed', actor, amount: success ? 1 : 0, ...(poise ? { poise: true } : {}) });
  });
  return { players: next, events };
}
export function getOutcome(game) {
  const hp = game.players.map(p => p.hp);
  if (hp.some(value => value <= 0)) {
    const both = hp.every(value => value <= 0);
    return { winnerIndex: both ? (hp[0] === hp[1] ? null : hp[0] > hp[1] ? 0 : 1) : hp[0] > 0 ? 0 : 1,
      reason: both ? 'doubleKo' : 'ko', finalHp: hp };
  }
  if (game.round === 3 && game.duel === 4) {
    return { winnerIndex: hp[0] === hp[1] ? null : hp[0] > hp[1] ? 0 : 1, reason: 'rounds', finalHp: hp };
  }
  return null;
}
export function outcomeMessage(outcome, names) {
  if (!outcome) return '';
  const { winnerIndex, reason, finalHp } = outcome;
  if (reason === 'forfeit') return `${names[1 - winnerIndex]}退出或重连超时，${names[winnerIndex]}获胜。`;
  if (winnerIndex === null) return reason === 'rounds' ? '三个回合结束，生命值相同，平局。' : '双方同时倒下，平局。';
  if (reason === 'doubleKo') return `双方同时倒下，按结算生命（${finalHp.join(' / ')}）比较，${names[winnerIndex]}获胜。`;
  return reason === 'rounds' ? `三个回合结束，${names[winnerIndex]}生命值更高，获胜。` : `${names[1 - winnerIndex]}生命归零，${names[winnerIndex]}获胜。`;
}
function describeEvent(event, players) {
  const name = players[event.actor].name;
  if (event.poise) return `双方原本都没有蓄力，${name}受击起势，蓄力 +1。`;
  if (event.type === 'charge') return `${name}蓄力成功，当前蓄力 ${players[event.actor].charge}。`;
  if (event.type === 'chargeFailed') return `${name}蓄力撞上进攻，本次蓄力无效。`;
  if (event.type === 'block') return `${name}挡住了本次进攻。`;
  if (event.opening) return `${name}破阵，普通防御未能完全挡住进攻。${players[event.target].name}失去 1 点生命。`;
  return `${name}${event.type === 'reflect' ? '反弹' : event.chip ? '蓄力擦伤护盾' : '进攻命中'}，造成 ${event.amount} 点伤害。${players[event.target].name}当前 HP ${Math.max(0, players[event.target].hp)}。`;
}
function resetChoices(game) {
  game.players.forEach(p => { p.staged = [null, null]; p.revealChoice = null; p.playChoice = null; p.submitted = false; });
}
function resolveDuel(game) {
  const cards = game.players.map(p => p.staged[p.playChoice]);
  const result = evaluateCombat(game.players, cards, game.rulesVersion || 'classic', game.lastDuelResult);
  const revealedCards = game.players.map(p => ({ type: p.staged[p.revealChoice].type }));
  game.players.forEach((p, i) => {
    Object.assign(p, result.players[i]);
    p.staged[p.playChoice].public = true;
    p.discard.push(...p.staged.map(c => ({ ...c, revealed: false })));
  });
  const upcoming = openingActive(game.rulesVersion, result) && !getOutcome(game);
  const body = [`${game.players[0].name}打出${cardLabel(cards[0])}，${game.players[1].name}打出${cardLabel(cards[1])}。`,
    ...result.events.map(e => describeEvent(e, game.players)),
    ...(upcoming ? ['双方无伤，下次交锋可破阵。'] : [])].join(' ');
  game.lastDuelResult = { title: `第 ${game.round} 回合 · 第 ${game.duel} 对局`, body,
    cards: cards.map(c => ({ type: c.type })), events: result.events };
  game.history.push({ round: game.round, duel: game.duel, ...game.lastDuelResult,
    hp: game.players.map(p => p.hp), charge: game.players.map(p => p.charge),
    ...(game.rulesVersion ? { revealedCards } : {}) });
  game.log.unshift(`${game.lastDuelResult.title}：${body}`);
  resetChoices(game);
  game.outcome = getOutcome(game);
  if (game.outcome) {
    game.phase = 'gameover';
    game.winnerMessage = outcomeMessage(game.outcome, game.players.map(p => p.name));
    game.log.unshift(game.winnerMessage);
  } else if (game.duel < 4) { game.duel++; game.phase = 'layout'; }
  else {
    game.phase = 'discard';
    game.players.forEach(p => p.hand.push(...p.deck.splice(0, 10)));
    game.log.unshift(`第 ${game.round} 回合结束，双方各抽 10 张，请各弃 2 张。`);
  }
}

export function applyAction(current, actor, action) {
  if (![0, 1].includes(actor)) throw new Error('无效玩家。');
  if (!action || typeof action !== 'object') throw new Error('无效动作。');
  const player = current.players[actor];
  const expected = current.phase === 'choose' ? 'play' : current.phase;
  if (current.phase === 'gameover' || action.type !== expected) throw new Error('该操作不属于当前阶段。');
  if (player.submitted) throw new Error('本阶段已经确认，请等待对手。');
  if (action.type === 'layout' || action.type === 'discard') {
    if (!Array.isArray(action.cardIds) || action.cardIds.length !== 2 || new Set(action.cardIds).size !== 2 ||
      action.cardIds.some(id => !player.hand.some(c => c.id === id))) throw new Error('请选择本人手牌中不同的 2 张牌。');
  } else if (![0, 1].includes(action.slot) || !player.staged[action.slot]) throw new Error('请选择有效的出牌区卡牌。');
  const game = structuredClone(current);
  const p = game.players[actor];
  if (action.type === 'layout' || action.type === 'discard') {
    const chosen = action.cardIds.map(id => p.hand.find(c => c.id === id));
    p.hand = p.hand.filter(c => !action.cardIds.includes(c.id));
    if (action.type === 'layout') p.staged = chosen;
    else p.discard.push(...chosen);
  } else if (action.type === 'reveal') p.revealChoice = action.slot;
  else p.playChoice = action.slot;
  p.submitted = true;
  game.revision++;
  if (game.players.every(p => p.submitted)) {
    if (game.phase === 'layout') { game.phase = 'reveal'; game.players.forEach(p => p.submitted = false); }
    else if (game.phase === 'reveal') {
      game.players.forEach(p => { p.staged[p.revealChoice].revealed = true; p.staged[p.revealChoice].public = true; p.submitted = false; });
      game.phase = 'choose';
      game.log.unshift(`双方翻牌：${game.players.map(p => `${p.name}翻开${cardLabel(p.staged[p.revealChoice])}`).join('，')}。`);
    } else if (game.phase === 'choose') resolveDuel(game);
    else {
      game.round++; game.duel = 1; game.phase = 'layout';
      const decay = rulesFor(game.rulesVersion).decay;
      game.players.forEach(p => p.charge = Math.max(0, p.charge - decay));
      resetChoices(game);
      game.log.unshift(`第 ${game.round} 回合开始，${decay ? '剩余蓄力各减少 1 层' : '剩余蓄力保留'}。`);
    }
  }
  assertGame(game);
  return game;
}

export function playerView(game, viewerIndex) {
  return { gameId: game.gameId, rulesVersion: game.rulesVersion || 'classic', revision: game.revision, phase: game.phase, round: game.round, duel: game.duel,
    outcome: structuredClone(game.outcome), winnerMessage: game.winnerMessage,
    lastDuelResult: structuredClone(game.lastDuelResult), log: [...game.log], history: structuredClone(game.history),
    players: game.players.map((p, i) => ({ name: p.name, hp: p.hp, charge: p.charge, config: { ...p.config }, submitted: p.submitted,
      deckCount: p.deck.length, discardCount: p.discard.length, handCount: p.hand.length,
      hand: i === viewerIndex ? structuredClone(p.hand) : [],
      staged: p.staged.map(c => !c ? null : i === viewerIndex || c.revealed ? { ...c } : { type: 'back', revealed: false }),
      revealChoice: i === viewerIndex ? p.revealChoice : null, playChoice: i === viewerIndex ? p.playChoice : null,
      publicCards: p.discard.filter(c => c.public).map(c => ({ type: c.type })) })) };
}

export function assertGame(game) {
  if (game?.rulesVersion !== undefined && (typeof game.rulesVersion !== 'string' || !Object.hasOwn(RULESETS, game.rulesVersion))) throw new Error('不支持此规则版本。');
  if (!game || typeof game.gameId !== 'string' || !game.gameId.trim() || game.gameId.length > 100 || !Number.isInteger(game.revision) || game.revision < 0 ||
    !PHASES.includes(game.phase) || !Number.isInteger(game.round) || game.round < 1 || game.round > 3 ||
    !Number.isInteger(game.duel) || game.duel < 1 || game.duel > 4 || !Array.isArray(game.players) || game.players.length !== 2 ||
    !Array.isArray(game.log) || game.log.length > 100 || game.log.some(x => typeof x !== 'string') || !Array.isArray(game.history) || game.history.length > 12 || typeof game.winnerMessage !== 'string') throw new Error('对局结构不可用。');
  const validResult = item => item && typeof item.title === 'string' && typeof item.body === 'string' &&
    Array.isArray(item.cards) && item.cards.length === 2 && item.cards.every(c => c && Object.hasOwn(CARD_TYPES,c.type)) &&
    (!item.revealedCards || (Array.isArray(item.revealedCards) && item.revealedCards.length === 2 && item.revealedCards.every(c => c && Object.hasOwn(CARD_TYPES,c.type)))) &&
    Array.isArray(item.events) && item.events.every(e => e && ['damage','reflect','block','charge','chargeFailed'].includes(e.type) && [0,1].includes(e.actor) && Number.isInteger(e.amount) && e.amount >= 0 && e.amount <= 13 &&
      (e.chip === undefined || (e.chip === true && e.type === 'damage' && e.amount === 1)) &&
      (e.poise === undefined || (rulesFor(game.rulesVersion).poise && e.poise === true && e.type === 'charge' &&
        e.amount === 1 && item.cards[e.actor].type === 'charge' && item.cards[1 - e.actor].type === 'attack' &&
        item.events.some(d => d?.type === 'damage' && d.amount === 1 && d.target === e.actor))) &&
      (e.opening === undefined || (rulesFor(game.rulesVersion).opening && e.opening === true && !e.chip &&
        e.type === 'damage' && e.amount === 1 && e.target === 1 - e.actor &&
        item.cards[e.actor].type === 'attack' && item.cards[e.target].type === 'defense')));
  if ((game.lastDuelResult !== null && !validResult(game.lastDuelResult)) || game.history.some(item => !validResult(item) ||
    !Number.isInteger(item.round) || item.round < 1 || item.round > 3 || !Number.isInteger(item.duel) || item.duel < 1 || item.duel > 4 ||
    !Array.isArray(item.hp) || item.hp.length !== 2 || item.hp.some(hp=>!Number.isInteger(hp) || hp < -100 || hp > 10) ||
    !Array.isArray(item.charge) || item.charge.length !== 2 || item.charge.some(c=>!Number.isInteger(c) || c < 0 || c > 12))) throw new Error('交锋记录不可用。');
  const allIds = new Set();
  game.players.forEach(p => {
    validateConfig(p.config);
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60 || !Number.isInteger(p.hp) || p.hp < -100 || p.hp > 10 ||
      !Number.isInteger(p.charge) || p.charge < 0 || p.charge > 12 || typeof p.submitted !== 'boolean' ||
      ![null, 0, 1].includes(p.revealChoice) || ![null, 0, 1].includes(p.playChoice) ||
      !Array.isArray(p.deck) || !Array.isArray(p.hand) || !Array.isArray(p.discard) || !Array.isArray(p.staged) || p.staged.length !== 2) throw new Error('玩家数据不可用。');
    const cards = [...p.deck, ...p.hand, ...p.discard, ...p.staged.filter(Boolean)];
    const counts = {};
    if (cards.length !== 30) throw new Error('牌组总数必须为 30。');
    cards.forEach(c => {
      if (!c || typeof c.id !== 'string' || !c.id || c.id.length > 100 || allIds.has(c.id) || typeof c.type !== 'string' || !Object.hasOwn(CARD_TYPES, c.type) || typeof c.revealed !== 'boolean' || typeof c.public !== 'boolean') throw new Error('牌区存在重复或非法卡牌。');
      allIds.add(c.id); counts[c.type] = (counts[c.type] || 0) + 1;
    });
    if (Object.entries(deckCounts(p.config)).some(([type, count]) => (counts[type] || 0) !== count)) throw new Error('牌型数量与构筑不符。');
    const staged = p.staged.filter(Boolean).length;
    if ((game.phase === 'layout' && staged !== (p.submitted ? 2 : 0)) ||
      (['reveal', 'choose'].includes(game.phase) && staged !== 2) ||
      (['discard', 'gameover'].includes(game.phase) && staged !== 0)) throw new Error('出牌区与阶段不符。');
    if (game.phase === 'choose' && (p.revealChoice === null || !p.staged[p.revealChoice]?.revealed)) throw new Error('翻牌状态不可用。');
    if ((game.phase === 'reveal' && p.submitted && p.revealChoice === null) ||
      (game.phase === 'choose' && p.submitted && p.playChoice === null)) throw new Error('提交状态不可用。');
    if (game.phase !== 'gameover') {
      const consumed = (game.duel - 1) * 2;
      const expectedHand = game.phase === 'discard' ? (p.submitted ? 10 : 12) : 10 - consumed - staged;
      if (p.hand.length !== expectedHand || p.deck.length !== (game.phase === 'discard' ? (2 - game.round) * 10 : (3 - game.round) * 10)) throw new Error('手牌或牌库数量与阶段不符。');
    }
  });
  if (game.phase === 'gameover') {
    const expected = getOutcome(game);
    if (game.outcome?.reason === 'forfeit') {
      if (![0,1].includes(game.outcome.winnerIndex) || JSON.stringify(game.outcome.finalHp) !== JSON.stringify(game.players.map(p=>p.hp))) throw new Error('退出结算不可用。');
    } else if (!expected || !game.outcome || JSON.stringify(expected) !== JSON.stringify(game.outcome)) throw new Error('终局结果不可用。');
  } else if (game.outcome || game.players.some(p => p.hp <= 0)) throw new Error('进行中对局包含终局数据。');
  return game;
}
