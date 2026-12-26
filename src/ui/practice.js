import { CARD_TYPES, DEFAULT_RULESET, evaluateCombat, openingActive } from '../core/game.js';
import { TACTICAL_SCENARIOS, startPractice, playPractice } from '../core/practice.js';
export function setupPractice() {
  const $ = id => document.getElementById(id);
  const cases = [
    {
      prompt: '上次双方无伤。你用 2 层蓄力的普通进攻打普防，能造成多少伤害？',
      cards: ['attack', 'defense'], charge: 2, previous: { events: [] },
      lesson: '破阵时，0–2 层普攻对普防固定造成 1 点，蓄力清零。'
    },
    {
      prompt: '双方都是 0 层。你蓄力，对方打普通进攻，结算后你有几层蓄力？',
      cards: ['charge', 'attack'], target: 0, measure: 'charge',
      lesson: '受 1 点伤害后起势，蓄力 +1。若对手打绝对进攻，蓄力就会被打断。'
    },
    {
      prompt: '3 层蓄力的普通进攻对普通防御，对手受多少伤害？',
      cards: ['attack', 'defense'], charge: 3,
      lesson: '至少 3 层蓄力击穿普通防御，造成 4 点伤害。'
    },
    {
      prompt: '2 层蓄力的绝对进攻对绝对防御，对手受多少伤害？',
      cards: ['absoluteAttack', 'absolute'], charge: 2,
      lesson: '绝对防御挡住攻击，攻击方蓄力仍然清零。'
    },
    {
      prompt: '3 层蓄力进攻撞上反弹，攻击方受多少伤害？',
      cards: ['attack', 'reflect'], charge: 3, target: 0,
      lesson: '反弹免除本次伤害，并反弹最多 2 点。攻击方蓄力清零。'
    },
    {
      prompt: '双方都打出蓄力，对手受多少伤害？',
      cards: ['charge', 'charge'],
      lesson: '双方不受伤，蓄力各增加 1 层。'
    }
  ];
  let question = 0;
  function showQuestion() {
    const { prompt, cards, charge = 0, target = 1, measure, previous, lesson } = cases[question];
    const unit = measure === 'charge' ? '层' : '点';
    const result = evaluateCombat([{ hp: 10, charge }, { hp: 10, charge: 0 }],
      cards.map(type => ({ type })), DEFAULT_RULESET, previous);
    const player = result.players[target];
    const answer = measure === 'charge' ? player.charge : 10 - player.hp;
    $('practiceQuestion').textContent = prompt;
    $('practiceFeedback').textContent = '';
    $('practiceAnswers').replaceChildren(...[0, 1, 2, 3, 4].map(n => {
      const button = document.createElement('button');
      button.className = 'ghost-action';
      button.textContent = `${n} ${unit}`;
      button.addEventListener('click', () => {
        const feedback = n === answer ? '回答正确。' : `正确答案为 ${answer} ${unit}。`;
        $('practiceFeedback').textContent = feedback + lesson;
      });
      return button;
    }));
  }
  $('nextChallenge').addEventListener('click', () => {
    question = (question + 1) % cases.length;
    showQuestion();
  });
  showQuestion();
  const select = $('tacticalScenario');
  select.replaceChildren(...TACTICAL_SCENARIOS.map(s => { const option = document.createElement('option'); option.value = s.id; option.textContent = s.name; return option; }));
  let state = startPractice(select.value);
  function renderTactical() {
    const scenario = TACTICAL_SCENARIOS.find(s => s.id === state.id), turn = scenario.turns[state.turn];
    const next = TACTICAL_SCENARIOS[select.selectedIndex + 1];
    $('tacticalNext').hidden = !state.success || !next;
    $('tacticalFinish').hidden = !state.success || !!next;
    if (next) $('tacticalNext').textContent = '下一关 · ' + next.name;
    $('tacticalGoal').textContent = scenario.goal;
    $('tacticalState').textContent = `你：生命 ${state.players[0].hp}／蓄力 ${state.players[0].charge}；对手：生命 ${state.players[1].hp}／蓄力 ${state.players[1].charge}。${turn && !state.done ? `第 ${state.turn + 1}/${scenario.turns.length} 次交锋，对手公开 ${CARD_TYPES[turn.shown].name}。` : ''}`;
    $('tacticalChoices').replaceChildren(...(!state.done ? turn.options.map(type => {
      const button = document.createElement('button'); button.className = 'ghost-action'; button.textContent = `打出${CARD_TYPES[type].name}`;
      const art = document.createElement('span');
      art.className = 'card ' + CARD_TYPES[type].className; art.setAttribute('aria-hidden', 'true');
      button.prepend(art);
      button.addEventListener('click', () => {
        state = playPractice(state, type); renderTactical();
        if (state.done) $('tacticalFeedback').dataset.success = String(state.success);
        $('tacticalFeedback').textContent = state.done ? `${state.success ? '挑战成功。' : '挑战未达成，可以重新尝试。'}${scenario.lesson}`
          : state.events.some(e => e.poise) ? '受击起势。你损失 1 点生命，蓄力 +1。下一击命中可造成 2 点伤害。'
          : openingActive(DEFAULT_RULESET, state) ? '双方无伤，下一次可破阵。0–2 层普攻遇普防也能造成 1 点。' : '交锋已结算，继续规划下一步。';
        if (!state.done) $('tacticalChoices').querySelector('button').focus();
        else if (!state.success) $('tacticalRestart').focus();
        else $(next ? 'tacticalNext' : 'tacticalFinish').focus();
      }); return button;
    }) : []));
  }
  function resetTactical() {
    state = startPractice(select.value);
    $('tacticalFeedback').textContent = '';
    delete $('tacticalFeedback').dataset.success;
    renderTactical();
  }
  select.addEventListener('change', resetTactical); $('tacticalRestart').addEventListener('click', resetTactical);
  function selectScenario(id) {
    select.value = id;
    resetTactical();
    select.focus({ preventScroll: true });
    $('tacticalHeading').scrollIntoView({ block: 'nearest' });
    $('tacticalChoices').scrollIntoView({ block: 'nearest' });
  }
  $('tacticalNext').addEventListener('click', () => selectScenario(TACTICAL_SCENARIOS[select.selectedIndex + 1].id));
  renderTactical();
  return { selectScenario };
}
