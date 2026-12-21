// Effect engine: every effect is a small recipe with its own parameters.
// behaviorState() adds them up into one transform, filter list, warp list and screen-look list.
const R = (k, label, min, max, def, step = 1) => ({ k, label, min, max, def, step });
const S = (k, label, options, def) => ({ k, label, options, def });
const C = (k, label, def) => ({ k, label, color: true, def });
const K = (k, label, def) => ({ k, label, check: true, def });

// How a hit behaves: how fast it peaks, how quickly it falls, how many times it overshoots.
const FEELS = {
  Classic: null,
  Snappy: { snap: .05, decay: 5, bounce: 0 },
  Bouncy: { snap: .08, decay: 3.5, bounce: 1.5 },
  Elastic: { snap: .06, decay: 2.4, bounce: 3 },
  Heavy: { snap: .12, decay: 6, bounce: 0 },
  Soft: { snap: .35, decay: 2, bounce: 0 },
};
const PATTERNS = [['every', 'Every time'], ['even', 'Even beats'], ['odd', 'Odd beats'], ['first', 'First of 4'], ['random', 'Random half']];

function envelope(f, b) {
  const feel = b.feel || 'Classic';
  if (feel === 'Classic') return f < .18 ? EASES.out(f / .18) : 1 - EASES.smooth((f - .18) / .82);
  const q = feel === 'Custom' ? { snap: b.snap ?? .1, decay: b.decay ?? 4, bounce: b.bounce ?? 0 } : FEELS[feel];
  if (f < q.snap) return EASES.out(f / q.snap);
  const u = (f - q.snap) / (1 - q.snap);
  return Math.exp(-q.decay * u) * Math.cos(2 * Math.PI * q.bounce * u) * (1 - smoothstep((u - .7) / .3));
}
const hitEnv = f => envelope(f, {});

function patternOn(n, b) {
  switch (b.pattern) {
    case 'even': return n % 2 === 0;
    case 'odd': return n % 2 !== 0;
    case 'first': return ((n % 4) + 4) % 4 === 0;
    case 'random': return noise(n * 7.3 + (b.seed || 0)) > 0;
    default: return true;
  }
}

const vnoise = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return noise(i) * (1 - u) + noise(i + 1) * u; };

const EFFECTS = {};
function fx(type, group, where, params, run, o = {}) {
  EFFECTS[type] = { type, group, where, params, run, hit: false, amount: 60, ...o, defaults: Object.fromEntries(params.map(p => [p.k, p.def])) };
}
const DIR = S('dir', 'Direction', [['alternate', 'Alternate'], ['left', 'Always left'], ['right', 'Always right']], 'alternate');
const MODE = S('mode', 'When', [['beat', 'On the beat'], ['constant', 'All the time']], 'beat');
const px = (v, k) => v * k;

// ---- Motion ----
fx('headbop', 'Motion', 'both', [R('tilt', 'Tilt °', 0, 60, 16), R('drop', 'Drop px', 0, 300, 38), R('squash', 'Squash %', 0, 40, 8), R('widen', 'Widen %', 0, 40, 7), DIR],
  (s, c) => { const { a, P, env } = c, side = c.sideOf(); s.rot += side * P.tilt * a * env; s.dy += P.drop * a * env; s.sx *= 1 + P.widen / 100 * a * env; s.sy *= 1 - P.squash / 100 * a * env; }, { hit: true });
fx('nod', 'Motion', 'both', [R('drop', 'Drop px', 0, 300, 45), R('squash', 'Squash %', 0, 50, 16), R('widen', 'Widen %', 0, 40, 8)],
  (s, c) => { const { a, P, env } = c; s.dy += P.drop * a * env; s.sy *= 1 - P.squash / 100 * a * env; s.sx *= 1 + P.widen / 100 * a * env; }, { hit: true });
fx('bounce', 'Motion', 'both', [R('height', 'Height px', 0, 600, 160), R('squash', 'Squash %', 0, 50, 18), R('widen', 'Widen %', 0, 50, 14), R('hang', 'Hang time', .5, 3, 1, .1)],
  (s, c) => {
    const { a, P, f } = c, h = Math.pow(Math.sin(Math.PI * f), 1 / P.hang), land = Math.pow(1 - h, 4);
    s.dy -= P.height * a * h; s.sy *= 1 - P.squash / 100 * a * land; s.sx *= 1 + P.widen / 100 * a * land;
  });
fx('squash', 'Motion', 'both', [R('squash', 'Squash %', 0, 60, 25), R('stretch', 'Stretch %', 0, 60, 28)],
  (s, c) => { const { a, P, env } = c; s.sx *= 1 + P.stretch / 100 * a * env; s.sy *= 1 - P.squash / 100 * a * env; }, { hit: true });
fx('zoom punch', 'Motion', 'both', [R('size', 'Size %', 0, 100, 22)], (s, c) => { s.s *= 1 + c.P.size / 100 * c.a * c.env; }, { hit: true });
fx('heartbeat', 'Motion', 'both', [R('size', 'Size %', 0, 60, 18), R('second', 'Second beat %', 0, 150, 70)],
  (s, c) => { const { a, P, env, f } = c; s.s *= 1 + P.size / 100 * a * (env + (f > .25 ? hitEnv((f - .25) / .75) * P.second / 100 : 0)); }, { hit: true });
fx('shake', 'Motion', 'both', [R('distance', 'Distance px', 0, 200, 45), R('twist', 'Twist °', 0, 20, 4), R('speed', 'Speed Hz', 2, 60, 30), MODE, K('smooth', 'Smooth wobble', false)],
  (s, c) => {
    const { a, P, t, env } = c, d = a * (P.mode === 'beat' ? Math.exp(-c.f * 5) * (c.on ? 1 : 0) : 1), k = t * P.speed;
    const n = i => P.smooth ? vnoise(k + i * 91) : noise(Math.floor(k) + i);
    s.dx += P.distance * d * n(0); s.dy += P.distance * d * n(57); s.rot += P.twist * d * n(99);
  }, { hit: true, quiet: true });
fx('jitter', 'Motion', 'both', [R('distance', 'Distance px', 0, 80, 12), R('twist', 'Twist °', 0, 15, 2), R('fps', 'Steps per second', 4, 60, 24)],
  (s, c) => { const { a, P, t } = c, k = Math.floor(t * P.fps); s.dx += P.distance * a * noise(k + 3); s.dy += P.distance * a * noise(k + 71); s.rot += P.twist * a * noise(k + 13); });
fx('wiggle', 'Motion', 'both', [R('distance', 'Distance px', 0, 200, 30), R('twist', 'Twist °', 0, 30, 5), R('speed', 'Speed Hz', .1, 8, 1.5, .1)],
  (s, c) => { const { a, P, t } = c; s.dx += P.distance * a * vnoise(t * P.speed); s.dy += P.distance * a * vnoise(t * P.speed + 40); s.rot += P.twist * a * vnoise(t * P.speed + 80); }, { amount: 100 });
fx('float', 'Motion', 'both', [R('height', 'Height px', 0, 200, 24), R('sway', 'Sway °', 0, 20, 6)],
  (s, c) => { const { a, P, beat } = c; s.dy += P.height * a * Math.sin(2 * Math.PI * beat); s.rot += P.sway * a * Math.sin(2 * Math.PI * beat + 1.2); }, { amount: 100, rate: 2 });
fx('sway', 'Motion', 'both', [R('angle', 'Angle °', 0, 60, 14), R('slide', 'Slide px', 0, 200, 30)],
  (s, c) => { const w = Math.sin(Math.PI * c.beat); s.rot += c.P.angle * c.a * w; s.dx += c.P.slide * c.a * w; });
fx('orbit', 'Motion', 'both', [R('radius', 'Radius px', 0, 400, 90)],
  (s, c) => { s.dx += c.P.radius * c.a * Math.cos(Math.PI * c.beat); s.dy += c.P.radius * c.a * Math.sin(Math.PI * c.beat); });
fx('wobble', 'Motion', 'both', [R('amount', 'Jelly %', 0, 50, 15), R('twist', 'Twist °', 0, 20, 0)],
  (s, c) => { const w = Math.sin(2 * Math.PI * c.beat) * c.a; s.sx *= 1 + c.P.amount / 100 * w; s.sy *= 1 - c.P.amount / 100 * w; s.rot += c.P.twist * w; }, { amount: 100 });
fx('spin', 'Motion', 'layer', [R('turns', 'Turns per cycle', .25, 8, 1, .25), S('dir', 'Direction', [['cw', 'Clockwise'], ['ccw', 'Counter-clockwise']], 'cw')],
  (s, c) => { s.rot += 360 * c.P.turns * (c.P.dir === 'ccw' ? -1 : 1) * (c.beat - c.beat0) * c.level; }, { rate: 4 });
fx('flip', 'Motion', 'layer', [S('axis', 'Flip', [['x', 'Left-right'], ['y', 'Up-down']], 'x')],
  (s, c) => { if (c.side < 0) { if (c.P.axis === 'y') s.sy *= -1; else s.sx *= -1; } });
fx('blink', 'Motion', 'layer', [R('low', 'Dim to %', 0, 100, 20)], (s, c) => { s.alpha *= 1 - (1 - c.P.low / 100) * c.a * c.env; }, { hit: true, amount: 100 });

// ---- Entrances ----
const back = (u, o) => { u = clamp(u, 0, 1); return 1 + (o + 1) * Math.pow(u - 1, 3) + o * Math.pow(u - 1, 2); };
fx('pop in', 'Entrance', 'layer', [R('time', 'Duration s', .05, 2, .35, .05), R('overshoot', 'Overshoot', 0, 5, 1.7, .1)],
  (s, c) => { s.s *= Math.max(0, back((c.t - c.start) / c.P.time, c.P.overshoot)); }, { entrance: true });
fx('slide in', 'Entrance', 'layer', [R('distance', 'Distance px', 100, 3000, 1400, 50), S('from', 'From', [['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['bottom', 'Bottom']], 'left'), R('time', 'Duration s', .05, 2, .5, .05)],
  (s, c) => {
    const left = (1 - EASES.out(clamp((c.t - c.start) / c.P.time, 0, 1))) * c.P.distance;
    if (c.P.from === 'left') s.dx -= left; else if (c.P.from === 'right') s.dx += left; else if (c.P.from === 'top') s.dy -= left; else s.dy += left;
  }, { entrance: true });
fx('zoom in', 'Entrance', 'both', [R('size', 'Size %', 0, 300, 60), R('time', 'Over seconds', .5, 30, 4, .5)],
  (s, c) => { s.s *= 1 + c.P.size / 100 * c.a * EASES.smooth(clamp((c.t - c.start) / c.P.time, 0, 1)); });

// ---- Looks (layer, most also work on the whole screen) ----
fx('flash', 'Look', 'both', [R('power', 'Brightness %', 0, 400, 160), R('decay', 'Fade speed', 1, 20, 7), C('color', 'Screen color', '#ffffff')],
  (s, c) => {
    const v = c.P.power / 100 * c.a * Math.exp(-c.f * c.P.decay);
    if (c.screen) s.post.push({ type: 'flash', color: c.P.color, alpha: clamp(v * .5, 0, .85) }); else s.bright *= 1 + v;
  }, { hit: true });
fx('rainbow', 'Look', 'both', [R('speed', 'Degrees per cycle', 30, 1080, 360, 10)], (s, c) => { s.hue += c.P.speed * c.beat * c.a; });
fx('color', 'Look', 'both', [R('hue', 'Hue °', -180, 180, 0), R('sat', 'Saturation %', 0, 400, 100), R('bright', 'Brightness %', 0, 300, 100), R('contrast', 'Contrast %', 0, 400, 100), R('invert', 'Invert %', 0, 100, 0), R('gray', 'Gray %', 0, 100, 0), R('sepia', 'Sepia %', 0, 100, 0), K('pulse', 'Pulse on the beat', false)],
  (s, c) => {
    const { P } = c, m = P.pulse ? c.env * c.a : c.a;
    const mix = (v, base) => base + (v - base) * m;
    s.filters.push(() => `hue-rotate(${P.hue * m}deg) saturate(${mix(P.sat, 100) / 100}) brightness(${mix(P.bright, 100) / 100}) contrast(${mix(P.contrast, 100) / 100}) invert(${P.invert * m / 100}) grayscale(${P.gray * m / 100}) sepia(${P.sepia * m / 100})`);
  }, { amount: 100 });
fx('invert', 'Look', 'both', [S('mode', 'Flip', [['alternate', 'Every other beat'], ['always', 'Always']], 'alternate')],
  (s, c) => { if (c.P.mode === 'always' || c.side < 0) s.filters.push(() => `invert(${Math.min(1, c.a * 1.7)})`); });
fx('black & white', 'Look', 'both', [], (s, c) => { s.filters.push(() => `grayscale(${Math.min(1, c.a * 1.7)})`); });
fx('deep fry', 'Look', 'both', [R('contrast', 'Contrast %', 0, 400, 100), R('sat', 'Color boost %', 0, 600, 250)],
  (s, c) => { const { P, a } = c; s.filters.push(() => `contrast(${1 + P.contrast / 100 * a}) saturate(${1 + P.sat / 100 * a})`); });
fx('blur', 'Look', 'both', [R('amount', 'Blur px', 0, 120, 30), MODE],
  (s, c) => { const v = c.P.amount * c.a * (c.P.mode === 'beat' ? Math.exp(-c.f * 5) : 1); if (v > .2) s.filters.push(k => `blur(${v * k}px)`); }, { hit: true });
fx('glow', 'Look', 'layer', [C('color', 'Color', '#7c5cff'), R('size', 'Size px', 0, 150, 30), R('strength', 'Strength', 0, 4, 2, .5), K('pulse', 'Pulse on the beat', true)],
  (s, c) => {
    const { P } = c, v = c.a * (P.pulse ? .35 + .65 * c.env : 1);
    for (let i = 0; i < Math.round(P.strength); i++) s.filters.push(k => `drop-shadow(0 0 ${P.size * v * k}px ${P.color})`);
  }, { amount: 100, hit: true });
fx('shadow', 'Look', 'layer', [C('color', 'Color', '#000000'), R('x', 'Across px', -200, 200, 0), R('y', 'Down px', -200, 200, 30), R('blur', 'Blur px', 0, 120, 20)],
  (s, c) => { const { P } = c; s.filters.push(k => `drop-shadow(${P.x * k}px ${P.y * k}px ${P.blur * k}px ${P.color})`); }, { amount: 100 });
fx('outline', 'Look', 'layer', [C('color', 'Color', '#ffffff'), R('thickness', 'Thickness px', 1, 40, 6)],
  (s, c) => { const { P } = c; for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) s.filters.push(k => `drop-shadow(${x * P.thickness * k}px ${y * P.thickness * k}px 0 ${P.color})`); }, { amount: 100 });
fx('echo', 'Look', 'layer', [R('copies', 'Copies', 1, 10, 4), R('delay', 'Gap ms', 10, 400, 70, 5), R('fade', 'Fade %', 10, 100, 55)],
  (s, c) => { s.echo = { n: Math.round(c.P.copies), delay: c.P.delay, fade: c.P.fade / 100 * c.a }; });

// ---- Warps (bend the picture itself) ----
fx('wave', 'Warp', 'layer', [R('amp', 'Height %', 0, 30, 6, .5), R('length', 'Wave length %', 5, 100, 25), R('speed', 'Speed', 0, 4, 1, .1), S('axis', 'Waves run', [['h', 'Sideways'], ['v', 'Up and down']], 'h')],
  (s, c) => {
    const { P, a, beat } = c;
    s.warps.push((x, y, w, h) => P.axis === 'v'
      ? [0, P.amp / 100 * h * a * Math.sin(2 * Math.PI * x / (P.length / 100 * w) + beat * P.speed * 2 * Math.PI)]
      : [P.amp / 100 * w * a * Math.sin(2 * Math.PI * y / (P.length / 100 * h) + beat * P.speed * 2 * Math.PI), 0]);
  }, { amount: 100, warp: true });
fx('bulge', 'Warp', 'layer', [R('strength', 'Strength %', -100, 100, 40), R('radius', 'Size %', 20, 150, 80), K('pulse', 'Pulse on the beat', true)],
  (s, c) => {
    const { P, a } = c, k = P.strength / 100 * a * (P.pulse ? c.env : 1), r = P.radius / 100;
    s.warps.push((x, y, w, h) => {
      const dx = x - w / 2, dy = y - h / 2, rn = Math.hypot(dx / (w / 2), dy / (h / 2)) / r, g = k * (1 - smoothstep(rn));
      return [dx * g, dy * g];
    });
  }, { amount: 100, warp: true, hit: true });

// ---- 3D and shape ----
fx('stretch', 'Warp', 'both', [R('x', 'Wide %', 20, 300, 130), R('y', 'Tall %', 20, 300, 100), K('pulse', 'Pulse on the beat', false)],
  (s, c) => { const m = c.a * (c.P.pulse ? c.env : 1); s.sx *= 1 + (c.P.x / 100 - 1) * m; s.sy *= 1 + (c.P.y / 100 - 1) * m; }, { amount: 100, hit: true });
fx('3d tilt', 'Warp', 'layer', [R('turn', 'Turn left/right °', -75, 75, 25), R('lean', 'Lean up/down °', -75, 75, 8), R('swing', 'Swing °', 0, 60, 8), R('speed', 'Swing speed', 0, 3, .5, .1), R('depth', 'Depth', 1, 6, 2, .1)],
  (s, c) => {
    const { P, a, beat } = c, sw = P.swing * Math.sin(beat * P.speed * Math.PI);
    const ry = (P.turn + sw) * a * Math.PI / 180, rx = (P.lean + sw * .4) * a * Math.PI / 180;
    s.warps.push((x, y, w, h) => {
      const X = x - w / 2, Y = y - h / 2, D = P.depth * Math.max(w, h), z = X * Math.sin(ry);
      const f = D / Math.max(D * .25, D + Y * Math.sin(rx) + z * Math.cos(rx));
      return [X * Math.cos(ry) * f - X, (Y * Math.cos(rx) - z * Math.sin(rx)) * f - Y];
    });
  }, { amount: 100, warp: true });
fx('curve', 'Warp', 'layer', [R('bend', 'Bend %', -60, 60, 14), S('axis', 'Curve', [['h', 'Across'], ['v', 'Up and down'], ['both', 'Both (bubble)']], 'both')],
  (s, c) => {
    const k = c.P.bend / 100 * c.a, axis = c.P.axis;
    s.warps.push((x, y, w, h) => {
      const u = x / w * 2 - 1, v = y / h * 2 - 1;
      return [axis !== 'h' ? u * k * (1 - v * v) * w / 2 : 0, axis !== 'v' ? v * k * (1 - u * u) * h / 2 : 0];
    });
  }, { amount: 100, warp: true });
fx('skew', 'Warp', 'layer', [R('x', 'Slant sideways %', -100, 100, 25), R('y', 'Slant up/down %', -100, 100, 0), K('pulse', 'Pulse on the beat', false)],
  (s, c) => { const m = c.a * (c.P.pulse ? c.env : 1) / 100; s.warps.push((x, y, w, h) => [(h / 2 - y) * c.P.x * m, (x - w / 2) * c.P.y * m]); }, { amount: 100, warp: true, hit: true });
fx('twirl', 'Warp', 'layer', [R('angle', 'Twist °', -360, 360, 90), K('pulse', 'Pulse on the beat', true)],
  (s, c) => {
    const k = c.P.angle * c.a * (c.P.pulse ? c.env : 1) * Math.PI / 180;
    s.warps.push((x, y, w, h) => {
      const X = x - w / 2, Y = y - h / 2, t = k * (1 - smoothstep(Math.hypot(X / w, Y / h) * 2));
      return [X * Math.cos(t) - Y * Math.sin(t) - X, X * Math.sin(t) + Y * Math.cos(t) - Y];
    });
  }, { amount: 100, warp: true, hit: true });

// ---- Whole-screen looks ----
fx('lens', 'Screen', 'screen', [R('bulge', 'Fisheye %', -50, 50, 12), R('fringe', 'Color fringe', 0, 100, 35), R('edge', 'Blurry edges', 0, 100, 30), R('zoom', 'Zoom %', 80, 150, 100), K('pulse', 'Pulse on the beat', false)],
  (s, c) => { s.post.push({ type: 'lens', P: c.P, amt: c.a * (c.P.pulse ? .4 + .6 * c.env : 1) }); }, { amount: 100, hit: true });
fx('blur border', 'Screen', 'screen', [R('size', 'Picture size %', 40, 98, 86), R('blur', 'Blur px', 0, 100, 30), R('dim', 'Darken %', 0, 90, 30)],
  (s, c) => { s.post.push({ type: 'border', P: c.P, amt: Math.min(1, c.a) }); }, { amount: 100 });

// ---- Whole-screen looks (classic) ----
fx('glitch', 'Screen', 'screen', [R('blocks', 'Slices', 2, 30, 9), R('size', 'Slice height %', 1, 25, 7), R('shift', 'Shift %', 0, 50, 14), R('speed', 'Changes per second', 2, 40, 18), MODE, K('bars', 'Color bars', false)],
  (s, c) => { s.post.push({ type: 'glitch', P: c.P, amt: c.a * (c.P.mode === 'beat' ? (c.f < .35 ? 1 : .15) : 1) }); }, { hit: true });
fx('rgb split', 'Screen', 'screen', [R('distance', 'Distance px', 0, 100, 28), R('angle', 'Angle °', 0, 360, 0), K('radial', 'From the center', false), MODE],
  (s, c) => { s.post.push({ type: 'rgb', P: c.P, amt: c.a * (c.P.mode === 'beat' ? .3 + Math.exp(-c.f * 4) : 1) }); }, { hit: true });
fx('bloom', 'Screen', 'screen', [R('threshold', 'Only brights', 0, 100, 40), R('size', 'Spread px', 2, 100, 24), R('strength', 'Strength %', 0, 200, 80), K('pulse', 'Pulse on the beat', false)],
  (s, c) => { s.post.push({ type: 'bloom', P: c.P, amt: c.a * (c.P.pulse ? .3 + .7 * c.env : 1) }); }, { amount: 100, hit: true });
fx('vignette', 'Screen', 'screen', [R('size', 'Size %', 0, 90, 30), C('color', 'Color', '#000000')], (s, c) => { s.post.push({ type: 'vignette', P: c.P, amt: c.a }); });
fx('grain', 'Screen', 'screen', [R('amount', 'Amount %', 0, 100, 40), R('size', 'Grain size', 1, 6, 1.5, .5)], (s, c) => { s.post.push({ type: 'grain', P: c.P, amt: c.a, t: c.t }); }, { amount: 100 });
fx('scanlines', 'Screen', 'screen', [R('amount', 'Darkness %', 0, 100, 30), R('gap', 'Gap px', 2, 16, 4), K('scroll', 'Scrolling', true)], (s, c) => { s.post.push({ type: 'scan', P: c.P, amt: c.a, t: c.t }); }, { amount: 100 });
fx('pixelate', 'Screen', 'screen', [R('size', 'Block px', 2, 80, 14), K('pulse', 'Only on the beat', false)],
  (s, c) => { const v = c.P.pulse ? c.env : 1; if (v > .05) s.post.push({ type: 'pixel', size: 1 + (c.P.size - 1) * v * Math.min(1, c.a) }); }, { amount: 100, hit: true });
fx('zoom blur', 'Screen', 'screen', [R('strength', 'Strength %', 0, 100, 40), MODE],
  (s, c) => { s.post.push({ type: 'zoomblur', amt: c.P.strength / 100 * c.a * (c.P.mode === 'beat' ? c.env : 1) }); }, { amount: 100, hit: true });
fx('tint', 'Screen', 'screen', [C('color', 'Color', '#ff3d81'), R('amount', 'Amount %', 0, 100, 35), S('blend', 'Blend', [['color', 'Color'], ['overlay', 'Overlay'], ['soft-light', 'Soft light'], ['multiply', 'Multiply'], ['screen', 'Screen']], 'color'), K('pulse', 'Pulse on the beat', false)],
  (s, c) => { s.post.push({ type: 'tint', P: c.P, amt: c.a * (c.P.pulse ? c.env : 1) }); }, { amount: 100, hit: true });
fx('mirror', 'Screen', 'screen', [S('mode', 'Mirror', [['left', 'Left onto right'], ['right', 'Right onto left'], ['top', 'Top onto bottom'], ['bottom', 'Bottom onto top'], ['quad', 'Four ways']], 'left')], (s, c) => { s.post.push({ type: 'mirror', P: c.P }); }, { amount: 100 });
fx('letterbox', 'Screen', 'screen', [R('height', 'Bar height %', 0, 40, 12)], (s, c) => { s.post.push({ type: 'letterbox', P: c.P, amt: Math.min(1, c.level) }); }, { amount: 100 });

const BEHAVIORS = Object.keys(EFFECTS);
const SCREEN_ONLY = BEHAVIORS.filter(t => EFFECTS[t].where === 'screen');
const LAYER_ONLY = BEHAVIORS.filter(t => EFFECTS[t].where === 'layer');
const EFFECT_GROUPS = ['Motion', 'Entrance', 'Look', 'Warp', 'Screen'];
const hasWarp = l => l.behaviors.some(b => EFFECTS[b.type]?.warp && !b.off);

// Returns offsets that stack on top of the keyframed transform.
function behaviorState(list, t, bpm, offset, layerStart = 0, layerEnd = Infinity, screen = false) {
  const s = { dx: 0, dy: 0, rot: 0, s: 1, sx: 1, sy: 1, bright: 1, hue: 0, alpha: 1, echo: null, filters: [], warps: [], post: [] };
  for (const b of list) {
    const def = EFFECTS[b.type];
    if (!def || b.off) continue;
    const start = layerStart + (b.from || 0);
    // Entrances keep the layer hidden until they begin.
    if (t < start - 1e-6 && def.entrance) { s.alpha = 0; continue; }
    const level = fxLevel(b, t, layerStart, layerEnd);
    if (!level && !(def.entrance && t >= start)) continue;
    const rate = b.rate || 1, beat = (t - offset) * bpm / 60 / rate + (b.phase || 0) / 100;
    const n = Math.floor(beat), f = beat - n, on = !def.hit || patternOn(n, b), P = Object.assign({}, def.defaults, b.p);
    const c = {
      a: b.amount / 100 * (def.entrance ? 1 : level), P, t, start, beat, n, f, on, level, screen, b,
      env: on ? envelope(f, b) : 0, side: ((n % 2) + 2) % 2 ? -1 : 1,
      beat0: (start - offset) * bpm / 60 / rate,
      sideOf() { return P.dir === 'left' ? 1 : P.dir === 'right' ? -1 : c.side; },
    };
    def.run(s, c);
  }
  return s;
}

function newEffect(type, from = 0) {
  const def = EFFECTS[type];
  return { id: uid(), type, amount: def.amount, rate: def.rate || 1, phase: 0, from, p: {} };
}
