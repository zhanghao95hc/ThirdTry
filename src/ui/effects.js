import { battleCues } from './presentation.js';
import { combatScene } from './combat-scene.js';
import { playSound } from './sound.js';

// Textured sprites supply material detail; motion supplies anticipation,
// contact, impact hold, recoil and gravity. Rules remain in core.
export function createBattleEffects({ root, summary, boardFor, face, motion, speed = () => 1, sound, onChange }) {
  let playing = false, run = 0, rate = 1;
  const timers = new Set(), animations = new Set();
  function later(fn, delay) {
    const current = run;
    const timer = setTimeout(() => { timers.delete(timer); if (current === run && playing) fn(); }, delay / rate);
    timers.add(timer);
  }
  function animate(element, frames, duration, delay = 0) {
    if (!element) return;
    const animation = element.animate(frames, { duration: duration / rate, delay: delay / rate, easing: 'ease-out', fill: 'both' });
    animations.add(animation); return animation;
  }
  function clear(notify = true) {
    const wasPlaying = playing; playing = false; run++;
    timers.forEach(clearTimeout); timers.clear();
    animations.forEach(animation => animation.cancel()); animations.clear();
    root.hidden = true; root.replaceChildren(); delete root.dataset.scene;
    if (wasPlaying && notify) onChange();
  }
  function show(result, players, localIndex) {
    clear();
    const cues = battleCues(result), scene = combatScene(result);
    summary.textContent = cues.length ? cues.map(cue => `${players[cue.player].name}：${cue.text}`).join(' · ') : '双方未造成伤害';
    if (!motion() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      playSound(cues[0]?.sound || 'resolve', sound()); return;
    }
    rate = speed() * scene.duration / scene.playbackMs;
    playing = true; onChange(); root.dataset.scene = scene.variant;
    root.innerHTML = '<div class="fx-heading"><span class="fx-scene-title"></span><span class="fx-caption">双方亮牌</span></div><div class="fx-stage"></div><div class="fx-outcome"></div><div class="fx-time"><i></i></div>';
    root.querySelector('.fx-scene-title').textContent = scene.title; root.hidden = false;
    const stage = root.querySelector('.fx-stage'), seats = [], cards = [], guards = [], weapons = [];
    const side = player => player === localIndex ? 1 : 0;
    const x = player => stage.clientWidth * (side(player) ? .78 : .22);
    const direction = player => side(player) ? -1 : 1;
    const caption = text => { root.querySelector('.fx-caption').textContent = text; };
    const pose = (dx = 0, dy = 0, angle = 0, scale = 1) => `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) rotate(${angle}deg) scale(${scale})`;
    animate(root, [{ opacity: 0 }, { opacity: 1 }], 220);
    animate(root.querySelector('.fx-time i'), [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], scene.duration);
    players.forEach((player, index) => {
      const seat = document.createElement('div'); seat.className = `fx-seat fx-side-${side(index)}`;
      const name = document.createElement('span'); name.className = 'fx-player-name'; name.textContent = player.name;
      const card = document.createElement('div'), art = face(result.cards[index]);
      card.className = `fx-card card ${art.className}`; card.innerHTML = art.markup;
      if (scene.variant === 'opening') {
        card.querySelector('.card-keyword').textContent = index === scene.actions[0].actor ? '破阵 1 点' : '受伤 1 点';
      } else if (scene.variant === 'poise') {
        card.querySelector('.card-keyword').textContent = index === scene.actions[0].actor ? '命中 1 点' : '起势 +1 蓄力';
      }
      seat.append(name, card); stage.append(seat); seats[index] = seat; cards[index] = card;
      animate(card, [{ opacity: 0, transform: `translateX(${-direction(index)*45}px) rotateY(75deg) scale(.75)` },
        { opacity: 1, transform: 'scale(1.04)', offset: .8 }, { opacity: 1, transform: 'scale(1)' }], 500);
    });
    function sprite(kind, position, extra = '') {
      const node = document.createElement('div'); node.className = `fx-sprite fx-material-${kind} ${extra}`;
      node.style.left = `${position}px`; stage.append(node); return node;
    }
    function cloud(position, cool = false, size = 1) {
      const dust = sprite('smoke', position, cool ? 'fx-cool-dust' : '');
      animate(dust, [{ opacity: 0, transform: pose(0,18,0,.3*size) },
        { opacity: .48, transform: pose(0,8,-8,.8*size), offset: .25 },
        { opacity: 0, transform: pose(-18,-25,12,1.35*size) }], 1100);
    }
    function sparks(position, cool = false, heavy = false) {
      const flash = sprite('impact', position, cool ? 'fx-cool-sparks' : '');
      animate(flash, [{ opacity: 0, transform: pose(0,0,-12,.18) },
        { opacity: 1, transform: pose(0,0,2,heavy ? 1.2 : .8), offset: .1 },
        { opacity: .65, transform: pose(0,0,4,heavy ? 1.3 : .9), offset: .3 },
        { opacity: 0, transform: pose(0,8,12,heavy ? 1.55 : 1.15) }], heavy ? 680 : 520);
      for (let i = 0; i < (heavy ? 8 : 5); i++) {
        const ember = sprite('impact', position, `fx-ember ${cool ? 'fx-cool-sparks' : ''}`);
        const dx = Math.cos(i*2.399) * (55 + i*9), dy = -35 - (i%3)*18;
        animate(ember, [{ opacity: 0, transform: pose(0,0,i*29,.2) },
          { opacity: .9, transform: pose(dx*.5,dy,i*63,.65), offset: .3 },
          { opacity: 0, transform: pose(dx,dy+90,i*107,.15) }], 650+i*35, i*12);
      }
    }
    function debris(position) {
      for (let i = 0; i < 6; i++) {
        const piece = sprite('fragments', position, 'fx-debris');
        const dx = (i%2 ? 1 : -1)*(24 + i*12), dy = -22-(i%3)*15;
        animate(piece, [{ opacity: 0, transform: pose(0,0,i*36,.15) },
          { opacity: .95, transform: pose(dx*.55,dy,i*64,.7), offset: .28 },
          { opacity: .55, transform: pose(dx,40,i*97,.55), offset: .7 },
          { opacity: 0, transform: pose(dx*1.2,95,i*131,.4) }], 800+i*40);
      }
    }
    function breakShield(player) {
      const position = x(player);
      for (const sign of [-1, 1]) {
        const half = sprite('shield', position, `fx-shield-half-${sign < 0 ? 'left' : 'right'} ${result.cards[player].type === 'absolute' ? 'fx-enchanted-shield' : ''}`);
        animate(half, [{ opacity: 1, transform: pose() },
          { opacity: .95, transform: pose(sign*16,-7,sign*12,.98), offset: .2 },
          { opacity: .65, transform: pose(sign*34,28,sign*28,.85), offset: .55 },
          { opacity: 0, transform: pose(sign*50,95,sign*52,.65) }], 780);
      }
    }
    function slash(position, cool = false, reverse = false) {
      const trail = sprite('slash', position, cool ? 'fx-cool-sparks' : '');
      animate(trail, [{ opacity: 0, transform: pose(0,-12,reverse ? 140 : -40,.35) },
        { opacity: .95, transform: pose(0,0,reverse ? 175 : 0,1), offset: .22 },
        { opacity: 0, transform: pose(0,16,reverse ? 195 : 20,1.15) }], 540);
    }
    function recoil(player, heavy = false) {
      const d = direction(player);
      animate(seats[player], [{ transform: pose() }, { transform: pose(-d*(heavy ? 16 : 9),3,-d*4), offset: .2 },
        { transform: pose(d*3,0,d*2), offset: .65 }, { transform: pose() }], 550);
    }
    function shake() {
      animate(stage, [{ transform: 'translate(0,0)' }, { transform: 'translate(-4px,2px)', offset: .2 },
        { transform: 'translate(3px,-1px)', offset: .4 }, { transform: 'translate(-2px,0)', offset: .65 },
        { transform: 'translate(0,0)' }], 230);
    }
    function attack(action, targetPosition = x(action.target), reflected = false) {
      const d = direction(action.actor), start = x(action.actor), weapon = weapons[action.actor];
      if (weapon) {
        const angle = d > 0 ? 0 : 180, travel = targetPosition-start-d*42;
        animate(weapon, [{ opacity: 1, transform: pose(-d*20,-12,angle-d*38,.95) },
          { opacity: 1, transform: pose(travel,0,angle+d*18,1.08), offset: .54 },
          { opacity: 1, transform: pose(travel,0,angle+d*18,1.08), offset: .68 },
          { opacity: .85, transform: pose(travel-d*22,12,angle+d*28,.95), offset: .83 },
          { opacity: 0, transform: pose(travel-d*45,22,angle+d*32,.85) }], 650);
      }
      const travel = sprite('slash', start, reflected ? 'fx-return-trail fx-cool-sparks' : 'fx-attack-trail');
      const distance = targetPosition-start;
      animate(travel, [{ opacity: 0, transform: pose(0,0,d > 0 ? -35 : 145,.25) },
        { opacity: .8, transform: pose(distance*.55,0,d > 0 ? -10 : 170,.8), offset: .4 },
        { opacity: 0, transform: pose(distance,0,d > 0 ? 10 : 190,1) }], 420);
    }
    later(() => {
      caption('蓄势 · 技能发动');
      result.cards.forEach((card, player) => {
        animate(cards[player], [{ opacity: 1, transform: 'scale(1)' }, { opacity: .28, transform: 'scale(.9)' }], 380);
        const position = x(player), d = direction(player);
        if (['attack','absoluteAttack'].includes(card.type)) {
          const weapon = sprite('sword', position, card.type === 'absoluteAttack' ? 'fx-enchanted-weapon' : '');
          weapons[player] = weapon;
          animate(weapon, [{ opacity: 0, transform: pose(-d*25,15,d > 0 ? -70 : 250,.65) },
            { opacity: 1, transform: pose(-d*20,-12,d > 0 ? -38 : 218,.95) }], 500);
        }
        if (['defense','absolute','reflect'].includes(card.type)) {
          const guard = sprite(card.type === 'reflect' ? 'mirror' : 'shield', position, card.type === 'absolute' ? 'fx-enchanted-shield' : '');
          guards[player] = guard;
          animate(guard, [{ opacity: 0, transform: pose(0,25,-d*15,.55) },
            { opacity: 1, transform: pose(0,0,0,1), offset: .4 },
            { opacity: 1, transform: pose(0,-3,d*3,1.02) }], 900);
        }
        if (card.type === 'charge') {
          const failed = result.events.some(e => e.actor === player && e.type === 'chargeFailed');
          const flame = sprite('energy', position, 'fx-charge-flame');
          animate(flame, [{ opacity: 0, transform: pose(0,15,-20,.2) },
            { opacity: .9, transform: pose(0,0,0,.9), offset: .45 },
            { opacity: 1, transform: pose(0,-8,10,1.05), offset: .7 },
            { opacity: 0, transform: pose(0,failed ? 5 : -28,failed ? 25 : 18,failed ? .05 : 1.4) }], failed ? 1000 : 1700);
          for (let i = 0; i < 5; i++) {
            const wisp = sprite('energy', position, 'fx-energy-wisp');
            const dx = Math.cos(i*2.399)*70, dy = Math.sin(i*2.399)*60;
            animate(wisp, [{ opacity: 0, transform: pose(dx,dy,i*55,.35) },
              { opacity: .7, transform: pose(dx*.5,dy*.5,i*75,.65), offset: .4 },
              { opacity: 0, transform: pose(0,0,i*90,.15) }], 1000, i*55);
          }
        }
      });
      playSound(scene.variant === 'standoff' ? 'block' : scene.actions.length ? 'windup' : 'charge', sound());
    }, 520);
    later(() => {
      caption(scene.actions.length ? '交锋中' : '双方行动');
      const clash = scene.variant === 'clash', center = stage.clientWidth/2;
      scene.actions.forEach(action => attack(action, clash ? center : x(action.target)));
      later(() => {
        const contactText = { clash: '钢刃碰撞 · 火花飞溅', block: '盾面接招 · 攻击被挡',
          pierce: '盾牌破裂 · 攻击贯穿', chip: '盾面擦过 · 少量伤害', opening: '破阵 · 普防仍受 1 点伤害',
          poise: '受击起势 · 生命 −1，蓄力 +1', interrupt: '命中 · 聚能溃散', reflect: '镜面接招 · 伤害折返' }[scene.variant];
        if (contactText) later(() => caption(contactText), 90);
        if (clash) {
          sparks(center, false, true); cloud(center); shake();
          players.forEach((_, player) => recoil(player)); playSound('clash', sound());
        } else scene.actions.forEach(action => {
          const target = action.target, position = x(target), guard = guards[target], d = direction(target);
          if (action.kind === 'reflect') {
            sparks(position, true); slash(position, true);
            animate(guard, [{ transform: pose(), filter: 'brightness(1)' },
              { transform: pose(-d*8,0,-d*9), filter: 'brightness(1.8)', offset: .25 },
              { transform: pose(0,0,d*6), filter: 'brightness(1.15)' }], 650);
            later(() => {
              attack({actor:target,target:action.actor}, x(action.actor), true); playSound('reflect', sound());
              later(() => { sparks(x(action.actor), true); cloud(x(action.actor),true,.8); recoil(action.actor); }, 330);
            }, 250);
          } else if (action.kind === 'block') {
            sparks(position); cloud(position,true,.7);
            animate(guard, [{ transform: pose() }, { transform: pose(-d*10,5,-d*12,.97), offset: .2 },
              { transform: pose(d*3,0,d*3), offset: .55 }, { transform: pose() }], 580);
            playSound('block', sound());
          } else {
            const pierced = action.kind === 'pierce';
            sparks(position, false, pierced); slash(position, false, d > 0); cloud(position,false,pierced ? 1.2 : .8);
            recoil(target, pierced);
            if (scene.variant === 'poise') {
              // Keep the golden pulse visible after the red hit flash.
              const pulse = sprite('energy', position, 'fx-charge-flame');
              animate(pulse, [{ opacity: 0, transform: pose(0, 16, -10, .35) },
                { opacity: 1, transform: pose(0, -6, 8, 1.14), offset: .4 },
                { opacity: 0, transform: pose(0, -26, 24, 1.32) }], 780, 110);
            }
            if (pierced) {
              breakShield(target); debris(position); shake();
              animate(guard, [{ opacity: 1 }, { opacity: 0 }], 100);
            } else if (action.kind === 'opening') {
              // The shield still holds back excess charge. Never shatter it.
              animate(guard, [{ transform: pose() }, { transform: pose(-d*12,5,-d*17,.94),
                filter: 'brightness(2) sepia(.6)', offset: .25 }, { transform: pose() }], 540);
            }
            playSound(pierced ? 'pierce' : 'damage', sound());
          }
        });
        if (scene.variant === 'standoff') {
          guards.forEach(guard => animate(guard, [{ filter: 'brightness(1)' },
            { filter: 'brightness(1.4)', offset: .4 }, { filter: 'brightness(1)' }], 800));
          caption('双方守势 · 无人受伤');
        }
      }, 330);
    }, scene.impactAt);
    later(() => {
      caption('交锋结果');
      const outcomes = root.querySelector('.fx-outcome');
      cues.forEach(cue => {
        const label = document.createElement('span'); label.className = `fx-result-label fx-${cue.kind}`;
        label.textContent = `${players[cue.player].name}：${cue.text}`; outcomes.append(label);
        animate(label, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(0)' }], 260);
        animate(boardFor(cue.player)?.querySelector('.player-header'), [{ filter: 'brightness(1)' },
          { filter: 'brightness(1.6)', offset: .3 }, { filter: 'brightness(1)' }], 700);
      });
      if (!cues.length) outcomes.textContent = '双方保持防御 · 无生命损失';
      cards.forEach(card => animate(card, [{ opacity: .28, transform: 'scale(.9)' }, { opacity: 1, transform: 'scale(1)' }], 500));
      guards.forEach((guard, player) => {
        if (!scene.actions.some(action => action.kind === 'pierce' && action.target === player))
          animate(guard, [{ opacity: 1 }, { opacity: 0 }], 550);
      });
    }, scene.feedbackAt);
    later(() => animate(root, [{ opacity: 1 }, { opacity: 0 }], 300), scene.duration - 300);
    later(clear, scene.duration);
  }
  return { show, clear, get playing() { return playing; } };
}
