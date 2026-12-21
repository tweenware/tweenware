// Effect timing, whole-screen looks, one-click styles (built in and your own) and the effect bars on the timeline.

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
const grainTile = (() => {
  const c = mkCanvas(256, 256), g = c.getContext('2d'), d = g.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) { const v = 128 + noise(i * 1.7) * 127; d.data.set([v, v, v, 255], i * 4); }
  g.putImageData(d, 0, 0);
  return c;
})();

function copyFrame(canvas) {
  fxCanvas.width = canvas.width;
  fxCanvas.height = canvas.height;
  fxCanvas.getContext('2d').drawImage(canvas, 0, 0);
}

// Fisheye, colour fringing and soft edges in one GPU pass.
let lensCache;
function lensGL() {
  if (lensCache !== undefined) return lensCache;
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
  if (!gl) return lensCache = null;
  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x, -p.y) * .5 + .5; gl_Position = vec4(p, 0., 1.); }'));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `precision mediump float; varying vec2 v; uniform sampler2D tex; uniform float bulge, fringe, edge, zoom;
    vec3 tap(vec2 c, float s) { vec2 q = c * s + .5; return texture2D(tex, q).rgb * step(0., q.x) * step(q.x, 1.) * step(0., q.y) * step(q.y, 1.); }
    void main(){
      vec2 c = (v - .5) / zoom;
      float r = dot(c, c) * 2.;
      float s = (1. + bulge * 2. * r) / (1. + max(bulge, 0.) * .5);
      vec3 sum = vec3(0.);
      for (int i = 0; i < 6; i++) {
        float j = s * (1. + (float(i) / 5. - .5) * edge * r);
        sum += vec3(tap(c, j * (1. + fringe * (.4 + r))).r, tap(c, j).g, tap(c, j * (1. - fringe * (.4 + r))).b);
      }
      gl_FragColor = vec4(sum / 6., 1.);
    }`));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
  return lensCache = { canvas, gl, u: n => gl.getUniformLocation(prog, n) };
}

const POST = {
  flash(ctx, it, W, H) { ctx.fillStyle = it.color; ctx.globalAlpha = it.alpha; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; },
  glitch(ctx, it, W, H, k, t) {
    const { P, amt } = it;
    if (amt < .02) return;
    copyFrame(ctx.canvas);
    const tick = Math.floor(t * P.speed);
    for (let i = 0; i < P.blocks; i++) {
      const y = Math.floor(Math.abs(noise(tick * 13 + i)) * H), h = Math.max(2, Math.floor(Math.abs(noise(tick * 7 + i * 3)) * H * P.size / 100));
      const x = noise(tick * 3 + i * 11) * Math.min(1, amt) * W * P.shift / 100;
      ctx.drawImage(fxCanvas, 0, y, W, h, x, y, W, h);
      if (P.bars && i % 3 === 0) { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = .35 * Math.min(1, amt); ctx.fillStyle = i % 2 ? '#f0f' : '#0ff'; ctx.fillRect(x > 0 ? 0 : W / 2, y, W / 2, Math.max(2, h / 3)); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
    }
  },
  rgb(ctx, it, W, H, k) {
    const { P, amt } = it, d = P.distance * amt * k;
    if (d < .5) return;
    copyFrame(ctx.canvas);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    tintCanvas.width = W; tintCanvas.height = H;
    const g = tintCanvas.getContext('2d'), a = P.angle * Math.PI / 180;
    for (const [color, dir] of [['#f00', -1], ['#0f0', 0], ['#00f', 1]]) {
      g.globalCompositeOperation = 'copy'; g.drawImage(fxCanvas, 0, 0);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, W, H);
      if (P.radial) { const s = 1 + dir * d / W * 2; ctx.drawImage(tintCanvas, W / 2 - W / 2 * s, H / 2 - H / 2 * s, W * s, H * s); }
      else ctx.drawImage(tintCanvas, Math.cos(a) * d * dir, Math.sin(a) * d * dir);
    }
    ctx.globalCompositeOperation = 'source-over';
  },
  bloom(ctx, it, W, H, k) {
    const { P, amt } = it;
    copyFrame(ctx.canvas);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(P.strength / 100 * amt, 0, 1);
    ctx.filter = `brightness(${1 - P.threshold / 160}) contrast(${1 + P.threshold / 25}) blur(${P.size * k}px)`;
    ctx.drawImage(fxCanvas, 0, 0);
    ctx.filter = 'none'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  },
  vignette(ctx, it, W, H) {
    const { P, amt } = it, g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * (1 - P.size / 100) * .55, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, P.color + '00');
    g.addColorStop(1, P.color);
    ctx.globalAlpha = clamp(amt, 0, 1);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  },
  grain(ctx, it, W, H, k, t) {
    const { P, amt } = it, size = P.size * 256 * k, tick = Math.floor(t * 24);
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = clamp(P.amount / 100 * amt, 0, 1);
    for (let y = -size + Math.abs(noise(tick)) * size; y < H; y += size) for (let x = -size + Math.abs(noise(tick + 5)) * size; x < W; x += size) ctx.drawImage(grainTile, x, y, size, size);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  },
  scan(ctx, it, W, H, k, t) {
    const { P, amt } = it, gap = P.gap * k * 1.5, shift = P.scroll ? (t * 40 * k) % gap : 0;
    ctx.fillStyle = `rgba(0,0,0,${clamp(P.amount / 100 * amt, 0, 1)})`;
    for (let y = shift; y < H; y += gap) ctx.fillRect(0, y, W, gap / 2);
  },
  pixel(ctx, it, W, H, k) {
    const s = Math.max(1, it.size * k), w = Math.ceil(W / s), h = Math.ceil(H / s);
    copyFrame(ctx.canvas);
    tintCanvas.width = w; tintCanvas.height = h;
    tintCanvas.getContext('2d').drawImage(fxCanvas, 0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tintCanvas, 0, 0, w, h, 0, 0, w * s, h * s);
    ctx.imageSmoothingEnabled = true;
  },
  zoomblur(ctx, it, W, H) {
    if (it.amt < .02) return;
    copyFrame(ctx.canvas);
    const N = 8, max = 1 + it.amt * .15;
    for (let i = 1; i <= N; i++) {
      const s = 1 + (max - 1) * i / N;
      ctx.globalAlpha = 1 / (i + 1);
      ctx.drawImage(fxCanvas, W / 2 - W / 2 * s, H / 2 - H / 2 * s, W * s, H * s);
    }
    ctx.globalAlpha = 1;
  },
  tint(ctx, it, W, H) {
    ctx.globalCompositeOperation = it.P.blend;
    ctx.globalAlpha = clamp(it.P.amount / 100 * it.amt, 0, 1);
    ctx.fillStyle = it.P.color;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  },
  mirror(ctx, it, W, H) {
    const m = it.P.mode, half = (flipX, flipY, sx, sy, sw, sh) => {
      copyFrame(ctx.canvas);
      ctx.save();
      ctx.translate(flipX ? W : 0, flipY ? H : 0);
      ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      ctx.drawImage(fxCanvas, sx, sy, sw, sh, sx, sy, sw, sh);
      ctx.restore();
    };
    if (m === 'left' || m === 'quad') half(true, false, 0, 0, W / 2, H);
    if (m === 'right') half(true, false, W / 2, 0, W / 2, H);
    if (m === 'top' || m === 'quad') half(false, true, 0, 0, W, H / 2);
    if (m === 'bottom') half(false, true, 0, H / 2, W, H / 2);
  },
  lens(ctx, it, W, H) {
    const L = lensGL();
    if (!L) return;
    const { gl, canvas, u } = L, { P, amt } = it;
    canvas.width = W; canvas.height = H;
    gl.viewport(0, 0, W, H);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
    gl.uniform1f(u('bulge'), P.bulge / 100 * amt);
    gl.uniform1f(u('fringe'), P.fringe / 100 * .03 * amt);
    gl.uniform1f(u('edge'), P.edge / 100 * .06 * amt);
    gl.uniform1f(u('zoom'), P.zoom / 100);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.drawImage(canvas, 0, 0);
  },
  border(ctx, it, W, H) {
    const { P, amt } = it, k = 1 - (1 - P.size / 100) * amt;
    copyFrame(ctx.canvas);
    ctx.filter = `blur(${P.blur * W / 1080}px) brightness(${1 - P.dim / 100})`;
    ctx.drawImage(fxCanvas, -W * .1, -H * .1, W * 1.2, H * 1.2);
    ctx.filter = 'none';
    ctx.drawImage(fxCanvas, W * (1 - k) / 2, H * (1 - k) / 2, W * k, H * k);
  },
  letterbox(ctx, it, W, H) {
    const bar = H * it.P.height / 100 * it.amt;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, bar);
    ctx.fillRect(0, H - bar, W, bar);
  },
};

function screenEffects(ctx, fx, t, k) {
  const canvas = ctx.canvas, W = canvas.width, H = canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const css = fx.filters.map(f => f(k));
  if (fx.hue) css.push(`hue-rotate(${fx.hue}deg)`);
  if (css.length) {
    copyFrame(canvas);
    ctx.filter = css.join(' ');
    ctx.drawImage(fxCanvas, 0, 0);
    ctx.filter = 'none';
  }
  for (const it of fx.post) POST[it.type](ctx, it, W, H, k, t);
  ctx.restore();
}

// ---------- styles ----------
const mk = (type, amount, rate = 1, extra = {}) => ({ type, amount, rate, phase: 0, ...extra });
const STYLES = {
  'Phonk': {
    layer: [mk('headbop', 100, 1, { feel: 'Snappy' }), mk('echo', 60), mk('glow', 100, 1, { p: { color: '#ff3d81', size: 24 } })],
    screen: [mk('shake', 55), mk('zoom punch', 45, 1, { feel: 'Snappy' }), mk('rgb split', 55), mk('vignette', 70), mk('grain', 60)],
  },
  'Chill': {
    layer: [mk('sway', 55, 2), mk('float', 100, 2)],
    screen: [mk('zoom in', 40, 1, { dur: 8 }), mk('vignette', 60), mk('bloom', 70), mk('tint', 60, 1, { p: { color: '#7aa2ff', amount: 25, blend: 'soft-light' } })],
  },
  'Chaos': {
    layer: [mk('bounce', 80), mk('flip', 60, 2), mk('rainbow', 50, 4), mk('wobble', 100)],
    screen: [mk('glitch', 70, 1, { p: { bars: true } }), mk('deep fry', 45), mk('shake', 70, .5), mk('flash', 30, 4), mk('zoom blur', 100, 1, { feel: 'Snappy' })],
  },
  'Drop hit': {
    layer: [mk('nod', 100, 1, { feel: 'Heavy' })],
    screen: [mk('flash', 80, 4, { dur: .6 }), mk('zoom punch', 100, 1, { feel: 'Bouncy' }), mk('shake', 90, 1, { rampOut: 1.5, dur: 3 }), mk('rgb split', 70, 1, { dur: 1.5 })],
  },
  '3D cards': {
    layer: [mk('3d tilt', 100, 4), mk('curve', 100), mk('float', 70, 4), mk('glow', 70, 1, { p: { color: '#5a7dff', size: 30, pulse: false } })],
    screen: [mk('lens', 100, 1, { p: { fringe: 55 } }), mk('bloom', 70, 1, { p: { strength: 50, threshold: 70 } }), mk('vignette', 90), mk('color', 100, 1, { p: { sat: 135, contrast: 115 } })],
  },
  'Retro VHS': {
    layer: [mk('jitter', 40)],
    screen: [mk('scanlines', 100), mk('rgb split', 40, 1, { p: { mode: 'constant', distance: 10 } }), mk('grain', 70), mk('glitch', 35, 1), mk('tint', 70, 1, { p: { color: '#3b5bff', amount: 18, blend: 'overlay' } })],
  },
};
const USER_STYLES_KEY = 'tweenware.styles';
const userStyles = () => { try { return JSON.parse(localStorage.getItem(USER_STYLES_KEY)) || {}; } catch { return {}; } };
const allStyles = () => ({ ...STYLES, ...userStyles() });

// Replaces the layer's and screen's effects, starting at the playhead so it can land on a drop.
function applyStyle(l, name) {
  commit();
  const style = JSON.parse(JSON.stringify(allStyles()[name]));
  const at = app.t > l.start && app.t < l.end ? snapT(app.t) : l.start;
  const prep = (b, base) => ({ ...newEffect(b.type), ...b, id: uid(), from: at - base });
  l.behaviors = style.layer.map(b => prep(b, l.start));
  app.p.camera = style.screen.map(b => prep(b, 0));
  refresh();
  scheduleSave();
  toast(at > 0 ? `${name} starts at ${at.toFixed(2)}s.` : `${name} added. Put the playhead on the drop first to start it there.`);
}

function saveStyle(l) {
  const name = (prompt('Name this style:') || '').trim();
  if (!name) return;
  const strip = b => { const { id, from, ...rest } = JSON.parse(JSON.stringify(b)); return { ...rest, from: 0 }; };
  const styles = userStyles();
  styles[name] = { layer: l.behaviors.map(strip), screen: app.p.camera.map(strip) };
  localStorage.setItem(USER_STYLES_KEY, JSON.stringify(styles));
  buildInspector();
  toast(`Saved "${name}". It shows up under your styles.`);
}

function deleteStyle(name) {
  const styles = userStyles();
  delete styles[name];
  localStorage.setItem(USER_STYLES_KEY, JSON.stringify(styles));
  buildInspector();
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
function effectRow(label, b, base, clipEnd, onSelect, group = 'Motion') {
  const name = el('div', { className: 'name fxname' }, el('span', { textContent: '↳ ' + label }));
  name.onclick = onSelect;
  const bar = el('div', { className: `fxbar g-${group}` + (b.off ? ' off' : ''), title: 'Drag to move, drag the ends to set when it starts and stops' });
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
  const list = l ? [...l.behaviors.map(b => [b.type, b, EFFECTS[b.type]?.group]), ...(l.rig || []).filter(b => b.motion !== 'none').map(b => [`${b.name}: ${b.motion}`, b, 'Motion'])]
    : app.p.camera.map(b => ['screen ' + b.type, b, 'Screen']);
  return list.map(([label, b, group]) => effectRow(label, b, l ? l.start : 0, l ? l.end : app.p.dur, select, group));
}
