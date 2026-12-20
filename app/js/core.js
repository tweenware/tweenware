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

const RATES = [[4, 'every 4 beats'], [2, 'every 2 beats'], [1, 'every beat'], [.5, 'twice a beat'], [.25, '4x a beat']];

const noise = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };

function newProject() {
  return { name: 'Untitled', w: 1080, h: 1920, fps: 30, dur: 6, bg: '#101014', bpm: 128, offset: 0, blur: false, camera: [], layers: [], master: 100 };
}

function newLayer(type, extra) {
  const props = {};
  for (const [k, , def] of PROPS) props[k] = { v: def, keys: [] };
  return Object.assign({ id: uid(), type, name: type, visible: true, start: 0, end: 6, px: .5, py: .5, props, behaviors: [] }, extra);
}
