// Presentation only: choose a choreography from already-public authoritative events.
export function combatScene(result) {
  const attacks = result.cards.map(card => ['attack', 'absoluteAttack'].includes(card.type));
  const actions = result.events.filter(event => ['damage', 'block', 'reflect'].includes(event.type)).map(event => {
    const kind = event.type === 'damage'
      ? event.chip ? 'chip' : ['defense', 'absolute'].includes(result.cards[event.target].type) ? 'pierce' : 'strike'
      : event.type;
    return { kind, actor: event.type === 'damage' ? event.actor : event.target,
      target: event.type === 'damage' ? event.target : event.actor, amount: event.amount };
  });
  const variant = attacks.every(Boolean) ? 'clash'
    : actions.some(a => a.kind === 'reflect') ? 'reflect'
    : actions.some(a => a.kind === 'pierce') ? 'pierce'
    : actions.some(a => a.kind === 'chip') ? 'chip'
    : actions.some(a => a.kind === 'block') ? 'block'
    : result.events.some(e => e.type === 'chargeFailed') ? 'interrupt'
    : actions.length ? 'strike'
    : result.events.filter(e => e.type === 'charge').length === 2 ? 'dualCharge'
    : result.events.some(e => e.type === 'charge') ? 'charge' : 'standoff';
  const definitions = {
    clash: ['双攻交锋', 3100], reflect: ['镜面反弹', 3500], pierce: ['护盾击穿', 3300],
    block: ['护盾格挡', 3000], interrupt: ['蓄力打断', 3100], strike: ['进攻命中', 3000],
    chip: ['护盾擦伤', 3000],
    dualCharge: ['双向聚能', 2900], charge: ['蓄力聚能', 2900], standoff: ['防御对峙', 2500]
  };
  const [title, duration] = definitions[variant];
  return { variant, title, duration, impactAt: 1100, feedbackAt: variant === 'reflect' ? 2250 : 1800, actions };
}
