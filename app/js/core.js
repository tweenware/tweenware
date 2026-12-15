// Data model, easing, keyframes and the looping "behaviors" (headbop etc).
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const uid = () => Math.random().toString(36).slice(2, 9);

const EASES = {
  linear: t => t,
  smooth: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  in: t => t * t * t,
  out: t => 1 - Math.pow(1 - t, 3),
  overshoot: t => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  elastic: t => t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - .75) * 2.0944) + 1,
  bounce: t => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + .75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + .9375;
    return n * (t -= 2.625 / d) * t + .984375;
  },
  hold: () => 0,
  custom: null,
};

function bezierEase(x1, y1, x2, y2, t) {
  const at = (a, b, u) => 3 * a * u * (1 - u) * (1 - u) + 3 * b * u * u * (1 - u) + u * u * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 24; i++) {
    u = (lo + hi) / 2;
    if (at(x1, x2, u) < t) lo = u; else hi = u;
  }
  return at(y1, y2, u);
}

function evalProp(p, t) {
  const k = p.keys;
  if (!k.length) return p.v;
  if (t <= k[0].t) return k[0].v;
  if (t >= k[k.length - 1].t) return k[k.length - 1].v;
  let i = 0;
  while (k[i + 1].t <= t) i++;
  const a = k[i], b = k[i + 1];
  const u = (t - a.t) / (b.t - a.t);
  const e = a.e === 'custom' ? bezierEase(...(a.bez || [.4, 0, .2, 1]), u) : (EASES[a.e] || EASES.linear)(u);
  return a.v + (b.v - a.v) * e;
}

const PROPS = [
  ['x', 'X', 0, 1], ['y', 'Y', 0, 1], ['scale', 'Size %', 100, 1], ['sx', 'Stretch X %', 100, 1],
  ['sy', 'Stretch Y %', 100, 1], ['rot', 'Rotation', 0, .5], ['opacity', 'Opacity %', 100, .5],
];

const BEHAVIORS = ['headbop', 'nod', 'sway', 'bounce', 'squash', 'heartbeat', 'orbit', 'zoom punch', 'zoom in', 'shake', 'jitter', 'spin', 'flip', 'pop in', 'slide in', 'flash', 'rainbow', 'echo', 'invert', 'blur',
  'glitch', 'rgb split', 'deep fry', 'black & white', 'vignette'];
const SCREEN_ONLY = ['glitch', 'rgb split', 'deep fry', 'black & white', 'vignette'];
const LAYER_ONLY = ['pop in', 'slide in', 'rainbow', 'flip', 'spin', 'echo'];
const RATES = [[4, 'every 4 beats'], [2, 'every 2 beats'], [1, 'every beat'], [.5, 'twice a beat'], [.25, '4x a beat']];

const noise = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };

// Quick hit on the beat, smooth recovery until the next one.
const hitEnv = f => f < .18 ? EASES.out(f / .18) : 1 - EASES.smooth((f - .18) / .82);

// Returns offsets that stack on top of the keyframed transform.
function behaviorState(list, t, bpm, offset, layerStart = 0, layerEnd = Infinity) {
  const s = { dx: 0, dy: 0, rot: 0, s: 1, sx: 1, sy: 1, bright: 1, hue: 0, alpha: 1, echo: 0, invert: 0, blur: 0, gray: 0, fry: 0, rgb: 0, glitch: 0, vignette: 0 };
  for (const b of list) {
    const start = layerStart + (b.from || 0);
    // Entrances keep the layer hidden until they begin.
    if (t < start - 1e-6 && (b.type === 'pop in' || b.type === 'slide in')) { s.alpha = 0; continue; }
    const level = fxLevel(b, t, layerStart, layerEnd);
    const entrance = b.type === 'pop in' || b.type === 'slide in';
    if (!level && !(entrance && t >= start)) continue;
    const a = b.amount / 100 * (entrance ? 1 : level);
    const beat = (t - offset) * bpm / 60 / b.rate + (b.phase || 0) / 100;
    const n = Math.floor(beat), f = beat - n, env = hitEnv(f), side = ((n % 2) + 2) % 2 ? -1 : 1;
    switch (b.type) {
      case 'headbop': s.rot += side * 16 * a * env; s.dy += 38 * a * env; s.sx *= 1 + .07 * a * env; s.sy *= 1 - .08 * a * env; break;
      case 'nod': s.dy += 45 * a * env; s.sy *= 1 - .16 * a * env; s.sx *= 1 + .08 * a * env; break;
      case 'sway': s.rot += 14 * a * Math.sin(Math.PI * beat); s.dx += 30 * a * Math.sin(Math.PI * beat); break;
      case 'bounce': {
        const h = Math.sin(Math.PI * f), land = Math.pow(1 - h, 4);
        s.dy -= 160 * a * h; s.sy *= 1 - .18 * a * land; s.sx *= 1 + .14 * a * land; break;
      }
      case 'squash': s.sx *= 1 + .28 * a * env; s.sy *= 1 - .25 * a * env; break;
      case 'zoom punch': s.s *= 1 + .22 * a * env; break;
      case 'shake': {
        const d = Math.exp(-f * 5), k = Math.floor(t * 30);
        s.dx += 45 * a * d * noise(k); s.dy += 45 * a * d * noise(k + 57); s.rot += 4 * a * d * noise(k + 99); break;
      }
      case 'jitter': { const k = Math.floor(t * 24); s.dx += 12 * a * noise(k + 3); s.dy += 12 * a * noise(k + 71); s.rot += 2 * a * noise(k + 13); break; }
      case 'spin': s.rot += 360 * (beat - (start - offset) * bpm / 60 / b.rate) * level; break;
      case 'flip': if (side < 0) s.sx *= -1; break;
      case 'heartbeat': s.s *= 1 + .18 * a * (env + (f > .25 ? hitEnv((f - .25) / .75) * .7 : 0)); break;
      case 'orbit': s.dx += 90 * a * Math.cos(Math.PI * beat); s.dy += 90 * a * Math.sin(Math.PI * beat); break;
      case 'zoom in': s.s *= 1 + .6 * a * EASES.smooth(clamp((t - start) / (b.dur || 4), 0, 1)); break;
      case 'slide in': s.dx -= (1 - EASES.out(clamp((t - start) / (.15 + .6 * a), 0, 1))) * 1400; break;
      case 'echo': s.echo = Math.max(s.echo, a); break;
      case 'invert': if (side < 0) s.invert = Math.min(1, a * 1.7); break;
      case 'blur': s.blur += 30 * a * Math.exp(-f * 5); break;
      case 'glitch': s.glitch += a * (f < .35 ? 1 : .15); break;
      case 'rgb split': s.rgb += 28 * a * (.3 + Math.exp(-f * 4)); break;
      case 'deep fry': s.fry = Math.max(s.fry, a); break;
      case 'black & white': s.gray = Math.min(1, a * 1.7); break;
      case 'vignette': s.vignette = a; break;
      case 'pop in': s.s *= Math.max(0, EASES.overshoot(clamp((t - start) / (.15 + .3 * a), 0, 1))); break;
      case 'flash': s.bright *= 1 + 1.6 * a * Math.exp(-f * 7); break;
      case 'rainbow': s.hue += 360 * beat * a; break;
    }
  }
  return s;
}

function newProject() {
  return { name: 'Untitled', w: 1080, h: 1920, fps: 30, dur: 6, bg: '#101014', bpm: 128, offset: 0, blur: false, camera: [], layers: [], master: 100 };
}

function newLayer(type, extra) {
  const props = {};
  for (const [k, , def] of PROPS) props[k] = { v: def, keys: [] };
  return Object.assign({ id: uid(), type, name: type, visible: true, start: 0, end: 6, px: .5, py: .5, props, behaviors: [] }, extra);
}
