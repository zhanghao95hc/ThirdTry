import { CARD_TYPES, deckCounts, evaluateCombat, getOutcome, isAttack, openingActive, rulesFor, unseenCounts } from '../core/game.js';
import { exchangeText, icon } from './presentation.js';

export const CARD_ORDER = ['attack', 'absoluteAttack', 'defense', 'absolute', 'reflect', 'charge'];
const SHORT_NAMES = { absoluteAttack: '绝攻', defense: '普防', absolute: '绝防' };
export const KEYS = '1234567890-=';
// Draw ten without replacement. Count hands with zero or one success exactly.
export function startingOdds(config) {
  const counts = deckCounts(config);
  const n = Object.values(counts).reduce((a, b) => a + b, 0);
  function combinations(total, count) {
    if (total < count) return 0;
    let value = 1;
    for (let i = 1; i <= count; i++) value = value * (total - i + 1) / i;
    return value;
  }
  const atLeastTwo = k => 1 - (combinations(n - k, 10) + k * combinations(n - k, 9)) / combinations(n, 10);
  const percent = p => p === 0 ? '0%' : p === 1 ? '100%' : p > .9995 ? '>99.9%' : `${(p * 100).toFixed(1)}%`;
  return { guard: percent(atLeastTwo(counts.defense + counts.absolute + counts.reflect)), charge: percent(atLeastTwo(counts.charge)) };
}

export function deckStrip(config) {
  const counts = deckCounts(config);
  return CARD_ORDER.map(type => {
    const card = CARD_TYPES[type];
    return `<div class="deck-entry" title="${card.name}"><span class="card ${card.className}" aria-hidden="true"></span>
      <span class="deck-name">${card.name}</span><span class="deck-short">${SHORT_NAMES[type] || card.name}</span><b>×${counts[type]}</b></div>`;
  }).join('');
}

// The player's draft has already removed both staged cards from its display
// hand. Discard selections, by contrast, remain there until confirmation.
export function reserveHint(view, actor, discardIds, quick) {
  const own = view.players[actor];
  if (own.submitted) return '';
  const attacks = own.hand.filter(isAttack);
  if (view.phase === 'discard' && discardIds.length === 2 && attacks.length && attacks.every(c => discardIds.includes(c.id))) {
    return '这样弃牌，下回合将没有进攻牌。';
  }
  if (view.phase !== 'layout' || view.duel === 4 || !own.staged.every(Boolean) || !own.staged.some(isAttack)) return '';
  if (!attacks.length) return `${quick ? '快出打左牌。' : ''}两张用掉后，本回合将没有进攻牌。`;
  if (own.staged.every(isAttack) && attacks.length < 4 - view.duel) {
    return `${quick ? '快出打左牌。' : ''}两张进攻都会消耗，手中还剩 ${attacks.length} 张进攻。`;
  }
  return '';
}

// This is a conditional comparison, never a prediction. Deliberately avoid all
// opponent fields except HP, charge and the card already turned face up.
export function compareRevealed(view, actor) {
  if (view.phase !== 'choose') return null;
  const other = view.players[1 - actor];
  const shown = other.staged.find(card => card?.revealed);
  if (!shown || !Object.hasOwn(CARD_TYPES, shown.type)) return null;
  return { shown: shown.type, rows: compareAgainst(view, actor, shown.type) };
}

function compareAgainst(view, actor, against) {
  const own = view.players[actor], other = view.players[1 - actor];
  const initial = [own, other].map(({ hp, charge }) => ({ hp, charge }));
  return own.staged.map(({ type }) => {
    const cards = [{ type }, { type: against }];
    const result = evaluateCombat(initial, cards, view.rulesVersion, view.lastDuelResult);
    const outcome = getOutcome({ ...result, round: view.round, duel: view.duel });
    return { type, players: result.players, outcome,
      opening: !outcome && openingActive(view.rulesVersion, result),
      text: exchangeText({ ...result, cards }, 0), finish: !outcome ? '' : outcome.winnerIndex === null ? '平局' : outcome.winnerIndex === 0 ? '我方胜' : '对手胜' };
  });
}

// Each entry is a hypothetical type, never a probability or an actual card ID.
export function compareAlternatives(view, actor) {
  const face = compareRevealed(view, actor);
  if (!face) return null;
  const opponent = view.players[1 - actor];
  const initial = deckCounts(opponent.config), left = unseenCounts(opponent);
  return CARD_ORDER.map(type => ({
    type, shown: face.shown === type, total: initial[type], unseen: left[type],
    rows: face.shown === type ? face.rows : left[type] ? compareAgainst(view, actor, type) : []
  }));
}

export function publicTrail(history, actor) {
  const foe = 1 - actor;
  return history.slice(-5).map(item => ({
    shown: item.revealedCards?.[foe]?.type, played: item.cards[foe].type
  }));
}

function trailTable(trail) {
  if (!trail.length) return '';
  const name = type => type ? SHORT_NAMES[type] || CARD_TYPES[type].name : '—';
  const row = (label, field) => `<tr><th scope="row">${label}</th>${trail.map(t =>
    `<td class="${field === 'played' && t.shown && t.shown !== t.played ? 'switched' : ''}">${name(t[field])}</td>`).join('')}</tr>`;
  return `<table class="forecast-trail"><caption>对手最近 ${trail.length} 次交锋 · 从早到晚</caption>
    <tbody>${row('翻开','shown')}${row('打出','played')}</tbody></table>`;
}

export function showForecast(dialog, view, actor) {
  const options = compareAlternatives(view, actor);
  if (!options || dialog.open) return;
  const types = dialog.querySelector('.forecast-types');
  const outcomes = dialog.querySelector('.forecast-outcomes');
  dialog.querySelector('.forecast-history').innerHTML = trailTable(publicTrail(view.history, actor));
  const cardArt = type => `<span aria-hidden="true" class="card ${CARD_TYPES[type].className}"></span>`;
  types.innerHTML = options.map(({ type, shown, unseen, rows, total }) => {
    const count = shown ? '已翻开' : !total ? '未编入' : unseen ? `未公开 ${unseen}` : '已公开完';
    return `<button type="button" data-against="${type}" ${rows.length ? '' : 'disabled'}>
      ${cardArt(type)}<b>${CARD_TYPES[type].name}</b><small>${count}</small></button>`;
  }).join('');
  function select(option) {
    for (const button of types.children) button.setAttribute('aria-pressed', String(button.dataset.against === option.type));
    const same = option.rows[0].type === option.rows[1].type;
    outcomes.innerHTML = `<h3>若对手打出${CARD_TYPES[option.type].name} <small>${option.shown ? '明牌' : '假设暗牌'}</small></h3>
      <div>${option.rows.slice(0, same ? 1 : 2).map((row, index) => {
        const status = row.finish || (row.opening ? '下次可破阵' : '');
        return `<article>
          <strong>${icon(row.type)} ${same ? '两张相同' : index + 1} · ${CARD_TYPES[row.type].name}</strong>
          <p>${row.text}</p>
          ${row.players.map((p, i) => `<div class="forecast-stat"><span>${i ? '对手' : '我方'}</span>
            <span>生命 <b>${p.hp}</b></span><span>蓄力 <b>${p.charge}</b></span></div>`).join('')}
          ${status ? `<b class="forecast-verdict">${status}</b>` : ''}
        </article>`;
      }).join('')}</div>`;
  }
  types.onclick = event => {
    const type = event.target.closest('button:enabled')?.dataset.against;
    if (type) select(options.find(o => o.type === type));
  };
  select(options.find(o => o.shown));
  dialog.showModal();
  dialog.scrollTop = 0;
}

export function renderIntel(root, view, actor, forecast) {
  const compare = forecast && compareRevealed(view, actor);
  const own = view.players[actor], other = view.players[1 - actor];
  root.classList.toggle('forecast', !!compare);
  if (compare) {
    const same = compare.rows[0].type === compare.rows[1].type;
    root.innerHTML = `<h3>${icon('eye')} 若对手打出${CARD_TYPES[compare.shown].name}</h3>
      <div class="intel-rows">${compare.rows.slice(0, same ? 1 : 2).map((row, index) =>
        `<div class="forecast-row${(same ? own.playChoice !== null : own.playChoice === index) ? ' chosen' : ''}"><strong>${same ? '两张相同' : index + 1} · ${CARD_TYPES[row.type].name}</strong>
          <p>${row.text}${row.finish ? ' · ' + row.finish : ''}</p></div>`).join('')}</div>
      <button type="button" class="forecast-open" aria-haspopup="dialog" aria-controls="forecastDialog" aria-keyshortcuts="F" title="假设对方改打暗牌（F）">试算暗牌 ${icon('chevron')}</button>`;
    return;
  }
  const last = view.lastDuelResult;
  const line = (name, card) => `<div class="intel-line">${name}<b>${icon(card.type)} ${CARD_TYPES[card.type].name}</b></div>`;
  const rule = rulesFor(view.rulesVersion);
  const left = unseenCounts(other), initial = deckCounts(other.config);
  const memory = ['absoluteAttack', 'absolute', 'reflect'].map(type => {
    const seen = initial[type] - left[type];
    return `<span title="${CARD_TYPES[type].name}已公开 ${seen} 张">${icon(type)} ${SHORT_NAMES[type] || '反弹'} ${seen}/${initial[type]}</span>`;
  }).join('');
  root.innerHTML = `<div class="intel-previous">${last
    ? `<h3>上次交锋</h3>${line('对手', last.cards[1 - actor])}${line('我方', last.cards[actor])}`
    : `<h3>交锋规则</h3><p>进攻命中造成 1 + 蓄力伤害。蓄力达到 3 层可击穿普防。${rule.opening ? '双方无伤后可破阵。' : ''}</p><small>${rule.decay ? '跨回合蓄力减少 1 层' : '跨回合保留蓄力'}</small>`}</div>
    <div class="intel-memory"><h3>对手已公开的特殊牌</h3><div>${memory}</div>
      <small>已公开数量 / 初始牌数</small></div>`;
}
