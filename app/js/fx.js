// Effect timing, whole-screen looks, one-click styles and the effect bars on the timeline.

// An effect starts `from` seconds into its clip and lasts `dur` seconds (no dur = until the clip ends).
function fxWindow(b, base) {
  const start = base + (b.from || 0);
  return [start, b.dur == null ? Infinity : start + b.dur];
}

// 0 outside the window, otherwise 0..1 following the ramp in and ramp out.
function fxLevel(b, t, base, clipEnd) {
  const [start, end] = fxWindow(b, base);
  if (t < start - 1e-6 || t >= end - 1e-6) return 0;
  let k = 1;
  if (b.rampIn > 0) k *= clamp((t - start) / b.rampIn, 0, 1);
  if (b.rampOut > 0) k *= clamp((Math.min(end, clipEnd) - t) / b.rampOut, 0, 1);
  return k;
}

// Keeps effects on the same moments when a clip's left edge moves by `shift` seconds.
function shiftEffects(list, shift) {
  for (const b of list) {
    const from = (b.from || 0) - shift;
    if (from < 0 && b.dur != null) b.dur = Math.max(.05, b.dur + from);
    b.from = Math.max(0, from);
  }
}
const effectLists = l => [l.behaviors, (l.rig || []).filter(b => b.motion !== 'none')];

// ---------- screen looks ----------
const fxCanvas = document.createElement('canvas');
const tintCanvas = document.createElement('canvas');

function copyFrame(canvas) {
  fxCanvas.width = canvas.width;
  fxCanvas.height = canvas.height;
  fxCanvas.getContext('2d').drawImage(canvas, 0, 0);
}

function screenEffects(ctx, fx, t) {
  const canvas = ctx.canvas, W = canvas.width, H = canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const filters = [];
  if (fx.invert) filters.push(`invert(${fx.invert})`);
  if (fx.gray) filters.push(`grayscale(${fx.gray})`);
  if (fx.fry) filters.push(`contrast(${1 + fx.fry}) saturate(${1 + fx.fry * 2.5})`);
  if (fx.blur) filters.push(`blur(${fx.blur * W / 1080}px)`);
  if (filters.length) {
    copyFrame(canvas);
    ctx.filter = filters.join(' ');
    ctx.drawImage(fxCanvas, 0, 0);
    ctx.filter = 'none';
  }
  if (fx.rgb > .5) {
    // Red, green and blue are redrawn slightly apart and added back together.
    copyFrame(canvas);
    const d = fx.rgb * W / 1080;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    tintCanvas.width = W;
    tintCanvas.height = H;
    const g = tintCanvas.getContext('2d');
    for (const [color, x] of [['#f00', -d], ['#0f0', 0], ['#00f', d]]) {
      g.globalCompositeOperation = 'copy';
      g.drawImage(fxCanvas, 0, 0);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = color;
      g.fillRect(0, 0, W, H);
      ctx.drawImage(tintCanvas, x, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  if (fx.glitch > .02) {
    copyFrame(canvas);
    const tick = Math.floor(t * 18);
    for (let i = 0; i < 9; i++) {
      const y = Math.floor(Math.abs(noise(tick * 13 + i)) * H), h = Math.max(2, Math.floor(Math.abs(noise(tick * 7 + i * 3)) * H * .07));
      const x = noise(tick * 3 + i * 11) * fx.glitch * W * .14;
      ctx.drawImage(fxCanvas, 0, y, W, h, x, y, W, h);
    }
  }
  if (fx.vignette) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .3, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, '#0000');
    g.addColorStop(1, `rgba(0,0,0,${clamp(fx.vignette, 0, .95)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ---------- styles ----------
const fx = (type, amount, rate = 1, extra = {}) => ({ type, amount, rate, phase: 0, ...extra });
const STYLES = {
  'Phonk': {
    layer: [fx('headbop', 100), fx('echo', 60)],
    screen: [fx('shake', 55), fx('zoom punch', 45), fx('rgb split', 55), fx('vignette', 70)],
  },
  'Chill': {
    layer: [fx('sway', 55, 2)],
    screen: [fx('zoom in', 40, 1, { dur: 8 }), fx('vignette', 60)],
  },
  'Chaos': {
    layer: [fx('bounce', 80), fx('flip', 60, 2), fx('rainbow', 50, 4)],
    screen: [fx('glitch', 70), fx('deep fry', 45), fx('shake', 70, .5), fx('flash', 30, 4)],
  },
  'Drop hit': {
    layer: [fx('nod', 100)],
    screen: [fx('flash', 80, 4, { dur: .6 }), fx('zoom punch', 100), fx('shake', 90, 1, { rampOut: 1.5, dur: 3 })],
  },
};

// Replaces the layer's and screen's effects, starting at the playhead so it can land on a drop.
function applyStyle(l, name) {
  commit();
  const style = JSON.parse(JSON.stringify(STYLES[name]));
  const at = app.t > l.start && app.t < l.end ? snapT(app.t) : l.start;
  l.behaviors = style.layer.map(b => ({ ...b, from: at - l.start }));
  app.p.camera = style.screen.map(b => ({ ...b, from: at }));
  refresh();
  scheduleSave();
  toast(at > 0 ? `${name} starts at ${at.toFixed(2)}s.` : `${name} added. Put the playhead on the drop first to start it there.`);
}

let effectClipboard = null;

// ---------- timing controls ----------
function timingRows(b, base, clipEnd) {
  const change = fn => { commit(); fn(); refresh(); scheduleSave(); };
  const [start, end] = fxWindow(b, base);
  const num = (label, value, on, attrs = {}) => {
    const i = el('input', { type: 'number', step: .1, min: 0, value, ...attrs });
    i.onchange = () => change(() => on(i.value === '' ? null : Math.max(0, +i.value)));
    return row(label, i);
  };
  const round = v => Math.round(v * 100) / 100;
  const setStart = at => {
    const stop = fxWindow(b, base)[1];
    b.from = clamp(at - base, 0, clipEnd - base - .05);
    if (b.dur != null) b.dur = Math.max(.05, stop - base - b.from);
  };
  const setEnd = at => { b.dur = at == null || at >= clipEnd - 1e-3 ? null : Math.max(.05, at - base - (b.from || 0)); };
  return [
    num('Starts (s)', round(start), v => setStart(v ?? base)),
    num('Ends (s)', end === Infinity ? '' : round(end), setEnd, { placeholder: 'clip end' }),
    num('Ramp in (s)', b.rampIn || 0, v => { b.rampIn = v || 0; }),
    num('Ramp out (s)', b.rampOut || 0, v => { b.rampOut = v || 0; }),
    el('div', { className: 'chips' },
      el('button', { textContent: 'Start at playhead', onclick: () => change(() => setStart(snapT(app.t))) }),
      el('button', { textContent: 'End at playhead', onclick: () => change(() => setEnd(snapT(app.t))) })),
  ];
}

// ---------- timeline bars ----------
function effectRow(label, b, base, clipEnd, onSelect) {
  const name = el('div', { className: 'name fxname' }, el('span', { textContent: '↳ ' + label }));
  name.onclick = onSelect;
  const bar = el('div', { className: 'fxbar', title: 'Drag to move, drag the ends to set when it starts and stops' });
  const left = el('i'), right = el('i');
  bar.append(el('span', { textContent: label }), left, right);
  const place = () => {
    const [start, end] = fxWindow(b, base);
    bar.style.left = xOf(start) + 'px';
    bar.style.width = Math.max(10, (Math.min(end, clipEnd) - start) * app.pxPerSec) + 'px';
  };
  place();
  bar.onpointerdown = e => {
    const mode = e.target === left ? 'start' : e.target === right ? 'end' : 'move';
    const x0 = e.clientX, [start0, end0] = fxWindow(b, base);
    const stop0 = Math.min(end0, clipEnd), length = stop0 - start0;
    let moved = false;
    drag(e, ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      if (!moved) { commit(); moved = true; }
      const d = (ev.clientX - x0) / app.pxPerSec;
      if (mode === 'start') {
        const at = clamp(magnet(start0 + d), base, stop0 - .05);
        b.from = at - base;
        if (b.dur != null) b.dur = stop0 - at;
      } else if (mode === 'end') {
        const at = clamp(magnet(stop0 + d), start0 + .05, clipEnd);
        b.dur = at >= clipEnd - 1e-3 ? null : at - start0;
      } else {
        const at = clamp(magnet(start0 + d), base, Math.max(base, clipEnd - (b.dur == null ? .05 : length)));
        b.from = at - base;
      }
      place(); draw();
    }, () => { if (moved) { refresh(); scheduleSave(); } else onSelect(); });
  };
  return [name, el('div', { className: 'track fxtrack' }, bar)];
}

function effectRows(l) {
  const select = () => { app.sel = l?.id || null; app.key = null; refresh(); };
  const list = l ? [...l.behaviors.map(b => [b.type, b]), ...(l.rig || []).filter(b => b.motion !== 'none').map(b => [`${b.name}: ${b.motion}`, b])]
    : app.p.camera.map(b => ['screen ' + b.type, b]);
  return list.map(([label, b]) => effectRow(label, b, l ? l.start : 0, l ? l.end : app.p.dur, select));
}
