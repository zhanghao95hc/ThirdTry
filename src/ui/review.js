import { CARD_TYPES, openingActive, outcomeMessage, rulesFor } from '../core/game.js';
import { combatMetrics, beforeDuel } from '../core/metrics.js';
import { AI_STYLES } from '../ai/policy.js';
import { REPLAY_MAX_BYTES, encodeReplay, replayFromView } from '../storage/replays.js';
import { icon, CARD_KEYWORDS, openingKeyword } from './presentation.js';
import { createBattleEffects } from './effects.js';
import { REPLAY_LESSONS, replayLabel } from './replay-lessons.js';

export function setupReview({ getView, getOptions, library, effects }) {
  const $ = id => document.getElementById(id);
  let selection = 'current', step = 0, active = null, lesson = null;
  let playing = false, timer;
  const playback = createBattleEffects({
    ...effects, root: $('replayFx'), summary: document.createElement('span'),
    boardFor: () => null, onChange: () => {
      if (playing && !playback.playing) scheduleNext(1150);
    }
  });
  function stop() {
    playing = false;
    clearTimeout(timer);
    playback.clear(false);
    $('replayPlay').textContent = '连续回放';
    $('replayPlay').setAttribute('aria-pressed', 'false');
  }
  function scheduleNext(delay) {
    timer = setTimeout(() => {
      if (!playing || step + 1 >= active.history.length) { stop(); return; }
      step++;
      playStep();
    }, delay);
  }
  function playStep() {
    renderStep();
    // Only the public event at this position is used. Replays never dispatch actions.
    playback.show(active.history[step], active.names.map(name => ({ name })), 1);
    if (!playback.playing) scheduleNext(2500);
  }
  $('replayPlay').addEventListener('click', () => {
    if (playing) { stop(); return; }
    if (!active) return;
    if (step === active.history.length - 1) step = 0;
    playing = true;
    $('replayPlay').textContent = '暂停回放';
    $('replayPlay').setAttribute('aria-pressed', 'true');
    playStep();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  const examples = document.createElement('optgroup');
  examples.label = '教学示例 · AI 对局';
  for (const { key, title, replay } of REPLAY_LESSONS) {
    const decks = replay.configs.map(c => c.defense + ' 防').join(' 对 ');
    examples.append(new Option('示例 · ' + title + ' · ' + decks, key));
  }
  function renderLesson() {
    $('replayLesson').hidden = !lesson;
    if (!lesson) return;
    const setup = step === lesson.start;
    $('lessonCopy').textContent = setup ? lesson.setup : step === lesson.start + 1 ? lesson.result :
      '这是双方均由 AI 操作的公开对局。可自由回看，或跳回关键交锋。';
    $('lessonJump').textContent = setup ? '看下一手' : '回到转折';
  }
  $('lessonJump').addEventListener('click', () => {
    if (!lesson) return;
    stop();
    step = step === lesson.start ? step + 1 : lesson.start;
    renderStep();
  });
  function renderStep() {
    const history = active?.history || [];
    step = Math.min(Math.max(0, step), Math.max(0, history.length - 1));
    const item = history[step];
    renderLesson();
    const opening = item && openingActive(active.rulesVersion, history[step - 1]);
    $('replayStep').textContent = item ? `${item.title} · ${opening ? '破阵可用 · ' : ''}${item.body}` : '暂无公开交锋。完成一次交锋后即可复盘，也可导入复盘文件。';
    $('replayPlay').disabled = !item;
    const before = item && beforeDuel(history, step, active.rulesVersion);
    $('replayPrevious').disabled = !item || step === 0;
    $('replayNext').disabled = !item || step === history.length - 1;
    $('replayTimeline').disabled = !item;
    $('replayTimeline').max = String(Math.max(0, history.length - 1));
    $('replayTimeline').value = String(step);
    $('replayTimeline').setAttribute('aria-valuetext', item ? `${step + 1} / ${history.length}，${item.title}` : '暂无交锋');
    $('replayPosition').textContent = item ? `${step + 1} / ${history.length}` : '0 / 0';
    $('replayCards').replaceChildren(...(item ? item.cards.map((card, i) => {
      const panel = document.createElement('article'); panel.className = 'replay-seat';
      const heading = document.createElement('h4'); heading.textContent = active.names[i];
      const face = document.createElement('div'); face.className = `card replay-card ${CARD_TYPES[card.type].className}`;
      const attacker = card.type === 'attack' ? i : 1 - i;
      const keyword = item.events.some(e => e.poise && e.actor === i) ? '起势 +1 蓄力'
        : opening ? openingKeyword(card.type, before.charge[attacker]) : CARD_KEYWORDS[card.type];
      face.innerHTML = `<span class="card-corner">${icon(card.type)}</span><span class="card-title">${CARD_TYPES[card.type].name}</span><span class="card-keyword">${keyword}</span>`;
      const change = key => {
        const start = before[key]?.[i], end = item[key][i];
        return start == null || start === end ? String(end) : `${start} → ${end}`;
      };
      const values = document.createElement('p'); values.textContent = `生命 ${change('hp')} · 蓄力 ${change('charge')}`;
      const shown = document.createElement('p'); shown.className = 'reveal-note';
      shown.textContent = item.revealedCards ? '此前翻开 ' + CARD_TYPES[item.revealedCards[i].type].name : '未记录翻牌';
      panel.append(heading, face, values, shown); return panel;
    }) : []));
    $('replayList').replaceChildren(...history.map((entry, i) => {
      const li = document.createElement('li'), button = document.createElement('button');
      button.className = 'ghost-action'; button.textContent = `${entry.round}–${entry.duel}`;
      button.title = entry.title; button.setAttribute('aria-label', entry.title);
      const poise = entry.events.some(e => e.poise);
      if (poise || entry.events.some(e => e.opening)) {
        button.classList.add(poise ? 'poise-gain' : 'opening-hit');
        button.title += poise ? ' · 受击起势' : ' · 破阵命中';
        button.setAttribute('aria-label', button.title);
      }
      if (step === i) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => { stop(); step = i; renderStep(); $('replayList').children[i].querySelector('button').focus(); });
      li.append(button); return li;
    }));
    $('exportReplay').disabled = !active;
  }
  function render() {
    stop();
    $('replayExportPreview').hidden = true;
    $('replayExportText').value = '';
    $('replayImportStatus').textContent = '';
    const view = getView(), current = view?.history?.length ? replayFromView(view, getOptions()) : null;
    const entries = library.entries;
    const previous = lesson;
    lesson = REPLAY_LESSONS.find(item => item.key === selection);
    if (!lesson && selection !== 'current' && !entries.some(e => e.id === selection)) selection = 'current';
    const option = new Option('当前对局', 'current');
    option.disabled = !current;
    $('replaySource').replaceChildren(option, ...entries.map(entry => new Option(replayLabel(entry), entry.id)), examples);
    // Never let an automatic demo replace the first real game on a later visit.
    if (!current && selection === 'current') {
      if (entries.length) selection = entries[0].id;
      else lesson = REPLAY_LESSONS[0];
    }
    if (lesson !== previous) step = lesson?.start ?? 0;
    $('replaySource').value = lesson?.key || selection;
    active = lesson?.replay || (selection === 'current' ? current : entries.find(e => e.id === selection));
    $('replaySummary').textContent = lesson ? '教学示例 · 双方均由 AI 操作，不占用本机复盘名额。' : active
      ? `${active.names.join(' / ')} · ${active.history.length} 次公开交锋。${active.outcome ? outcomeMessage(active.outcome, active.names) : '记录尚未结束，可回看已发生的交锋。'}`
      : '暂无公开交锋。';
    $('replayMetrics').hidden = !!lesson;
    if (active) {
      const m = combatMetrics(active.history, active.rulesVersion);
      const config = active.configs ? active.configs.map(c => `普防 ${c.defense}／蓄力 ${17 - c.defense}`).join(' 对 ') : '旧记录未保存构筑';
      const rule = active.rulesVersion ? rulesFor(active.rulesVersion).label : '旧记录未标注规则';
      const openings = rulesFor(active.rulesVersion)?.opening
        ? `有 ${m.openingDuels} 次交锋可破阵，${m.openingHits} 次命中。` : '';
      $('replayMetrics').textContent = `${rule} · ${config}${active.aiStyle ? ` · ${AI_STYLES[active.aiStyle].name}` : ''}。无伤 ${m.noDamage}/${m.duels}，最长连续 ${m.longestDry} 次。生命与蓄力均不变 ${m.unchanged}/${m.comparable}，至少 3 层蓄力攻击 ${m.chargedAttacks}/${m.attacks}。${openings}`;
      if (rulesFor(active.rulesVersion)?.poise) $('replayMetrics').textContent += `受击起势 ${m.poiseGains} 次。`;
      if (m.comparable < m.duels) $('replayMetrics').textContent += ' 部分旧记录缺少初始或回合间信息，状态变化与攻击蓄力仅统计可还原的交锋。';
    } else $('replayMetrics').textContent = '';
    $('replayStorageStatus').textContent = library.warning || '本版保存最近 20 局，也能查看旧版复盘。导出文件只含公开交锋。导入记录未经服务端认证。';
    renderStep();
  }
  $('replaySource').addEventListener('change', () => { selection = $('replaySource').value; step = REPLAY_LESSONS.find(l => l.key === selection)?.start ?? 0; render(); });
  $('replayPrevious').addEventListener('click', () => { stop(); step--; renderStep(); });
  $('replayNext').addEventListener('click', () => { stop(); step++; renderStep(); });
  $('replayTimeline').addEventListener('input', () => { stop(); step = Number($('replayTimeline').value); renderStep(); });
  $('exportReplay').addEventListener('click', () => {
    if (!active) return;
    const content = encodeReplay(active);
    $('replayExportText').value = content;
    $('replayExportPreview').hidden = false;
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `card-duel-${active.updatedAt.slice(0, 10)}-${active.history.length}duels.json`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('replayImportStatus').textContent = '已生成公开复盘 JSON 并发起下载；若未下载，可展开导出内容复制保存。';
  });
  $('importReplay').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      if (file.size > REPLAY_MAX_BYTES) throw new Error('请选择不超过 100 KB 的复盘 JSON 文件。');
      const imported = library.import(await file.text()); selection = imported.id; step = 0; render();
      $('replayImportStatus').textContent = `已导入 ${imported.history.length} 次公开交锋。`;
    } catch (error) { $('replayImportStatus').textContent = `导入失败：${error.message}`; }
    finally { event.target.value = ''; }
  });
  return { render, stop, showCurrent() { selection = 'current'; step = 0; } };
}
