// Right-hand panel: properties of the selected layer, or project settings.
let syncers = [];

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k in e) e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}

// Every edit: one undo step per gesture, then redraw.
let editing = false;
function edit(fn, done) {
  if (!editing) { commit(); editing = true; }
  fn();
  if (done) { editing = false; scheduleSave(); }
  draw();
}

function row(label, control, extra) {
  return el('div', { className: 'row' }, el('span', { textContent: label }), control, extra || el('span'));
}

function input(type, value, on, attrs = {}) {
  const i = el('input', { type, ...attrs });
  i.value = value;
  i.oninput = () => edit(() => on(type === 'number' || type === 'range' ? +i.value : i.value));
  i.onchange = () => { editing = false; scheduleSave(); };
  return i;
}

function select(options, value, on) {
  const s = el('select');
  for (const [v, label] of options) s.append(el('option', { value: v, textContent: label }));
  s.value = value;
  s.onchange = () => { edit(() => on(s.value), true); refresh(); };
  return s;
}

function setProp(l, k, v) { setValue(l.props[k], v); }

function setValue(p, v) {
  if (!p.keys.length) { p.v = v; return; }
  const t = snapT(app.t);
  let key = p.keys.find(x => Math.abs(x.t - t) < .5 / app.p.fps);
  if (key) key.v = v;
  else {
    p.keys.push({ t, v, e: 'smooth' });
    p.keys.sort((a, b) => a.t - b.t);
  }
}

function propRow(l, [k, label, , step], p = l.props[k]) {
  const num = input('number', 0, v => setValue(p, v), { step: 1 });
  const kf = el('button', { className: 'kf', title: 'Add / remove keyframe here' });
  const sync = () => {
    if (document.activeElement !== num) num.value = Math.round(evalProp(p, app.t) * 10) / 10;
    const on = p.keys.some(x => Math.abs(x.t - app.t) < .5 / app.p.fps);
    kf.textContent = on ? '◆' : '◇';
    kf.className = 'kf' + (on ? ' on' : p.keys.length ? ' has' : '');
  };
  kf.onclick = () => {
    commit();
    const t = snapT(app.t);
    const i = p.keys.findIndex(x => Math.abs(x.t - t) < .5 / app.p.fps);
    if (i >= 0) {
      const [gone] = p.keys.splice(i, 1);
      if (!p.keys.length) p.v = gone.v;
    } else {
      p.keys.push({ t, v: evalProp(p, t), e: 'smooth' });
      p.keys.sort((a, b) => a.t - b.t);
      app.key = { layer: l.id, t };
    }
    refresh();
    scheduleSave();
  };
  syncers.push(sync);
  const r = row(label, num, kf);
  // Drag the label sideways to scrub the value.
  const name = r.firstChild;
  name.className = 'scrub';
  name.onpointerdown = e => {
    const x0 = e.clientX, v0 = evalProp(p, app.t);
    drag(e, ev => { edit(() => setValue(p, Math.round((v0 + (ev.clientX - x0) * step) * 10) / 10)); sync(); },
      () => { editing = false; if (app.playing) restartAudio(); refresh(); scheduleSave(); });
  };
  return r;
}

const openCards = new Set();     // effect cards the user has expanded, kept across redraws

// Controls shared by every beat-driven effect (and joint motion): feel and which beats it hits.
function feelControls(b) {
  const out = el('div', {});
  const feels = [...Object.keys(FEELS), 'Custom'];
  out.append(row('Feel', select(feels.map(f => [f, f]), b.feel || 'Classic', v => {
    if (v === 'Custom' && !b.feel?.startsWith) { /* start from sensible values */ }
    b.feel = v;
    if (v === 'Custom') { const q = FEELS[b.feel] || {}; b.snap ??= .1; b.decay ??= 4; b.bounce ??= 0; }
  })));
  if (b.feel === 'Custom') {
    for (const [k, label, min, max, step] of [['snap', 'Snap', .02, .6, .01], ['decay', 'Fall speed', .5, 12, .1], ['bounce', 'Bounce', 0, 5, .1]]) {
      const out2 = el('output', { textContent: b[k] });
      out.append(row(label, input('range', b[k] ?? 0, v => { b[k] = v; out2.textContent = v; }, { min, max, step }), out2));
    }
  }
  out.append(row('Hits on', select(PATTERNS, b.pattern || 'every', v => { b.pattern = v; })));
  return out;
}

function paramControl(b, prm) {
  b.p ||= {};
  const cur = b.p[prm.k] ?? prm.def, set = v => { b.p[prm.k] = v; };
  let control, extra;
  if (prm.options) control = select(prm.options, cur, set);
  else if (prm.color) control = input('color', cur, set);
  else if (prm.check) control = el('input', { type: 'checkbox', checked: cur, style: 'width:auto', onchange: e => edit(() => set(e.target.checked), true) });
  else {
    extra = el('output', { textContent: cur });
    control = input('range', cur, v => { set(v); extra.textContent = v; }, { min: prm.min, max: prm.max, step: prm.step });
  }
  const r = row(prm.label, control, extra);
  r.firstChild.title = 'Double-click to reset';
  r.firstChild.ondblclick = () => { commit(); delete b.p[prm.k]; refresh(); scheduleSave(); };
  return r;
}

function effectCard(b, list, l) {
  const def = EFFECTS[b.type];
  const card = el('div', { className: 'card' + (b.off ? ' off' : '') });
  const off = el('input', { type: 'checkbox', checked: !b.off, title: 'Turn on or off', style: 'width:auto', onchange: e => { commit(); b.off = !e.target.checked; refresh(); scheduleSave(); } });
  card.append(el('header', {}, el('b', { textContent: b.type }), el('span', { className: 'cardtools' }, off,
    el('button', { textContent: '↺', title: 'Reset this effect to its defaults', onclick: () => { commit(); b.p = {}; delete b.feel; delete b.pattern; b.amount = def.amount; b.rate = def.rate || 1; b.phase = 0; refresh(); scheduleSave(); } }),
    el('button', { textContent: '✕', title: 'Remove', onclick: () => { commit(); list.splice(list.indexOf(b), 1); refresh(); scheduleSave(); } }))));
  const out = el('output', { textContent: b.amount });
  card.append(row('Strength', input('range', b.amount, v => { b.amount = v; out.textContent = v; }, { min: 0, max: 300 }), out));
  for (const prm of def.params) card.append(paramControl(b, prm));
  const more = el('details', { open: openCards.has(b.id || b.type) });
  more.ontoggle = () => { const key = b.id || b.type; more.open ? openCards.add(key) : openCards.delete(key); };
  more.append(el('summary', { textContent: 'Timing, feel and beat' }));
  if (!def.entrance) more.append(row('Speed', select(RATES, b.rate || 1, v => { b.rate = +v; })), row('Offset', input('range', b.phase || 0, v => { b.phase = v; }, { min: -50, max: 50 })));
  if (def.hit) more.append(feelControls(b));
  more.append(...timingRows(b, l ? l.start : 0, l ? l.end : app.p.dur));
  card.append(more);
  return card;
}

function behaviorSection(list, title, l) {
  const wrap = el('div', {}, el('h4', { textContent: title }));
  const screen = list === app.p.camera;
  for (const group of EFFECT_GROUPS) {
    const types = BEHAVIORS.filter(t => EFFECTS[t].group === group && (screen ? EFFECTS[t].where !== 'layer' : EFFECTS[t].where !== 'screen'));
    if (!types.length) continue;
    wrap.append(el('div', { className: 'note groupname', textContent: group }));
    const chips = el('div', { className: 'chips' });
    for (const type of types) {
      const has = list.some(b => b.type === type);
      chips.append(el('button', {
        textContent: type, className: has ? 'on' : '',
        onclick: () => {
          commit();
          const i = list.findIndex(b => b.type === type);
          if (i >= 0) list.splice(i, 1);
          else {
            // New effects begin at the playhead when it is inside the clip.
            const base = l ? l.start : 0, end = l ? l.end : app.p.dur;
            list.push(newEffect(type, app.t > base && app.t < end - .1 ? snapT(app.t) - base : 0));
          }
          refresh(); scheduleSave();
        },
      }));
    }
    wrap.append(chips);
  }
  const copy = el('button', { textContent: 'Copy effects', disabled: !list.length, onclick: () => { effectClipboard = JSON.stringify(list); buildInspector(); toast('Effects copied.'); } });
  const paste = el('button', { textContent: 'Paste', disabled: !effectClipboard, onclick: () => {
    commit();
    const wanted = JSON.parse(effectClipboard).filter(b => EFFECTS[b.type] && (screen ? EFFECTS[b.type].where !== 'layer' : EFFECTS[b.type].where !== 'screen')).map(b => ({ ...b, id: uid() }));
    list.splice(0, list.length, ...wanted);
    refresh(); scheduleSave();
  } });
  wrap.append(el('div', { className: 'chips spaced' }, copy, paste));
  for (const b of list) if (EFFECTS[b.type]) wrap.append(effectCard(b, list, l));
  return wrap;
}

function bezierEditor(keys) {
  const c = el('canvas', { id: 'bezier', width: 520, height: 300 });
  const g = c.getContext('2d');
  const bez = keys[0].bez || (keys[0].bez = [.4, 0, .2, 1]);
  const X = v => 30 + v * 460, Y = v => 220 - v * 140;
  const paint = () => {
    g.clearRect(0, 0, 520, 300);
    g.strokeStyle = '#282c38'; g.lineWidth = 2; g.strokeRect(X(0), Y(1), 460, 140);
    g.strokeStyle = '#7c5cff'; g.lineWidth = 5; g.beginPath(); g.moveTo(X(0), Y(0));
    g.bezierCurveTo(X(bez[0]), Y(bez[1]), X(bez[2]), Y(bez[3]), X(1), Y(1)); g.stroke();
    for (const [i, ax] of [[0, 0], [2, 1]]) {
      g.strokeStyle = '#8a90a3'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(ax), Y(ax)); g.lineTo(X(bez[i]), Y(bez[i + 1])); g.stroke();
      g.fillStyle = '#22d3ee'; g.beginPath(); g.arc(X(bez[i]), Y(bez[i + 1]), 11, 0, 7); g.fill();
    }
  };
  c.onpointerdown = e => {
    const r = c.getBoundingClientRect();
    const pos = ev => [((ev.clientX - r.left) / r.width * 520 - 30) / 460, (220 - (ev.clientY - r.top) / r.height * 300) / 140];
    const [x, y] = pos(e);
    const i = Math.hypot(x - bez[0], y - bez[1]) < Math.hypot(x - bez[2], y - bez[3]) ? 0 : 2;
    const apply = ev => {
      const [nx, ny] = pos(ev);
      edit(() => {
        bez[i] = clamp(nx, 0, 1); bez[i + 1] = clamp(ny, -.5, 1.5);
        keys.forEach(k => { k.bez = [...bez]; });
      });
      paint();
    };
    apply(e);
    drag(e, apply, () => { editing = false; scheduleSave(); });
  };
  paint();
  return c;
}

function keyframeSection(l) {
  if (!app.key || app.key.layer !== l.id) return el('div');
  const keys = animProps(l).flatMap(p => p.keys.filter(x => Math.abs(x.t - app.key.t) < 1e-4));
  if (!keys.length) return el('div');
  const wrap = el('div', {}, el('h4', { textContent: `Easing after keyframe at ${app.key.t.toFixed(2)}s` }));
  const chips = el('div', { className: 'chips' });
  for (const name of Object.keys(EASES)) {
    chips.append(el('button', {
      textContent: name, className: keys[0].e === name ? 'on' : '',
      onclick: () => { edit(() => keys.forEach(k => { k.e = name; }), true); refresh(); },
    }));
  }
  wrap.append(chips);
  if (keys[0].e === 'custom') wrap.append(bezierEditor(keys));
  return wrap;
}

function videoControls(l) {
  const out = [
    el('div', { className: 'chips' },
      el('button', { textContent: l.key ? 'Keep background' : 'Remove background color', onclick: () => { commit(); l.key = l.key ? null : { color: sampleCorner(l), tol: 14 }; refresh(); scheduleSave(); } }),
      el('button', { textContent: 'Joints', onclick: openJoints })),
  ];
  out.push(...soundControls(l), el('div', { className: 'chips' }, el('button', {
    textContent: 'Pull sound onto its own track',
    onclick: () => {
      const buf = audioCache[l.asset];
      if (!buf) return toast('This video has no sound.');
      commit();
      const a = newAudioLayer(l.asset, l.name + ' sound', buf.duration, {
        start: l.start, end: l.end, trim: l.trim, speed: l.speed, loop: l.loop,
        fadeIn: l.fadeIn, fadeOut: l.fadeOut, bass: l.bass, drive: l.drive, reverb: l.reverb, gain: JSON.parse(JSON.stringify(l.gain)),
      });
      app.p.layers.unshift(a);
      l.gain = { v: 0, keys: [] };
      app.sel = a.id; app.key = null;
      refresh(); soundChanged();
    },
  })));
  if (l.key) {
    out.push(row('Color', input('color', l.key.color, v => { l.key.color = v; })),
      row('Range', input('range', l.key.tol, v => { l.key.tol = v; }, { min: 1, max: 60 })),
      el('div', { className: 'note', textContent: 'Works on green screens and other single-color backgrounds.' }));
  }
  return out;
}

// Background color guess: the top left corner of the current frame.
function sampleCorner(l) {
  const c = el('canvas', { width: 8, height: 8 }), g = c.getContext('2d', { willReadFrequently: true });
  const src = layerSource(l);
  if (!src) return '#00ff00';
  g.drawImage(src, 0, 0, l.vw * .06, l.vh * .06, 0, 0, 8, 8);
  const d = g.getImageData(3, 3, 1, 1).data;
  return '#' + [0, 1, 2].map(i => d[i].toString(16).padStart(2, '0')).join('');
}

function jointSection(l) {
  const wrap = el('div', {}, el('h4', { textContent: 'Joints' }),
    el('div', { className: 'note', textContent: 'Drag a white dot on the canvas to pose. Move the playhead and pose again to animate.' }));
  for (const b of l.rig) {
    const card = el('div', { className: 'card' }, el('b', { textContent: b.name }));
    const out = el('output', { textContent: b.amount });
    card.append(
      row('Motion', select(MOTIONS.map(m => [m, m]), b.motion, v => { b.motion = v; })),
      row('Strength', input('range', b.amount, v => { b.amount = v; out.textContent = v; }, { min: 0, max: 200 }), out),
      row('Speed', select(RATES, b.rate, v => { b.rate = +v; })), feelControls(b));
    if (b.motion !== 'none') card.append(...timingRows(b, l.start, l.end));
    if (b.rot.keys.length) card.append(el('div', { className: 'chips' }, el('button', { textContent: 'Clear poses', onclick: () => { commit(); b.rot = { v: 0, keys: [] }; app.key = null; refresh(); scheduleSave(); } })));
    wrap.append(card);
  }
  return wrap;
}

// Moving the pivot keeps the picture where it is.
function setPivot(l, px, py) {
  const [w, h] = layerSize(l);
  const s = evalProp(l.props.scale, app.t) / 100;
  const dx = (px - l.px) * w * s * evalProp(l.props.sx, app.t) / 100;
  const dy = (py - l.py) * h * s * evalProp(l.props.sy, app.t) / 100;
  const a = evalProp(l.props.rot, app.t) * Math.PI / 180;
  const move = (p, d) => { p.v += d; p.keys.forEach(k => { k.v += d; }); };
  move(l.props.x, dx * Math.cos(a) - dy * Math.sin(a));
  move(l.props.y, dx * Math.sin(a) + dy * Math.cos(a));
  l.px = px; l.py = py;
}

function buildInspector() {
  const root = $('inspector');
  const scroll = root.scrollTop;
  root.textContent = '';
  syncers = [];
  const l = selected(), p = app.p;
  if (l?.type === 'audio') {
    root.append(el('h4', { textContent: 'Layer' }), row('Name', input('text', l.name, v => { l.name = v; })),
      ...soundControls(l),
      el('div', { className: 'chips' },
        el('button', { textContent: 'Detect BPM from this', onclick: () => {
          const buf = audioCache[l.asset];
          if (!buf) return;
          commit();
          p.layers.forEach(x => { delete x.beat; });
          l.beat = true;
          p.bpm = Math.round(detectBpm(buf) * l.speed * 10) / 10;
          refresh(); scheduleSave(); toast(`Guessed ${p.bpm} BPM`);
        } })),
      keyframeSection(l));
  } else if (l) {
    root.append(el('h4', { textContent: 'Layer' }), row('Name', input('text', l.name, v => { l.name = v; })));
    if (l.type === 'text') {
      const ta = el('textarea', { rows: 2, value: l.text });
      ta.oninput = () => edit(() => { l.text = ta.value; });
      ta.onchange = () => { editing = false; scheduleSave(); };
      root.append(ta,
        row('Font', select(['Impact', 'Arial Black', 'Segoe UI', 'Comic Sans MS', 'Georgia', 'Consolas'].map(f => [f, f]), l.font, v => { l.font = v; })),
        row('Text size', input('number', l.size, v => { l.size = clamp(v, 4, 600); })),
        row('Color', input('color', l.color, v => { l.color = v; })),
        row('Outline', input('color', l.stroke, v => { l.stroke = v; })),
        row('Thickness', input('number', l.strokeW, v => { l.strokeW = clamp(v, 0, 80); })));
    }
    if (l.type === 'shape') {
      root.append(row('Color', input('color', l.color, v => { l.color = v; })),
        row('Width', input('number', l.w, v => { l.w = Math.max(1, v); })),
        row('Height', input('number', l.h, v => { l.h = Math.max(1, v); })));
      if (l.shape !== 'ellipse') root.append(row('Corners', input('number', l.radius, v => { l.radius = Math.max(0, v); })));
    }
    if (l.type === 'image') {
      root.append(el('button', { className: 'primary big', textContent: '✨ Auto headbop', onclick: autoHeadbop }),
        el('div', { className: 'chips' },
          el('button', { textContent: 'Remove background', onclick: openMagic }),
          el('button', { textContent: 'Grab a part', onclick: () => { openMagic(); setMagicMode('part'); } }),
          el('button', { textContent: 'Lasso cut', onclick: openCutout }),
          el('button', { textContent: 'Joints', onclick: openJoints })));
    }
    if (l.type === 'video') root.append(...videoControls(l));
    if (l.rig?.length) root.append(jointSection(l));
    root.append(el('h4', { textContent: 'Transform  (◇ = keyframe)' }));
    for (const spec of PROPS) root.append(propRow(l, spec));
    root.append(keyframeSection(l));
    root.append(el('h4', { textContent: 'Pivot (what it rotates around)' }));
    const chips = el('div', { className: 'chips' });
    for (const [name, px, py] of [['center', .5, .5], ['bottom', .5, 1], ['neck', .5, .85], ['top', .5, 0]]) {
      chips.append(el('button', {
        textContent: name, className: Math.abs(l.px - px) < .01 && Math.abs(l.py - py) < .01 ? 'on' : '',
        onclick: () => { commit(); setPivot(l, px, py); refresh(); scheduleSave(); },
      }));
    }
    root.append(chips,
      el('h4', { textContent: 'One-click styles (start at playhead)' }),
      el('div', { className: 'chips' }, ...Object.keys(STYLES).map(name => el('button', { textContent: name, onclick: () => applyStyle(l, name) })),
        el('button', { textContent: 'Clear all', onclick: () => { commit(); l.behaviors = []; app.p.camera = []; refresh(); scheduleSave(); } })),
      el('div', { className: 'chips spaced' }, ...Object.keys(userStyles()).map(name => el('span', { className: 'mystyle' },
          el('button', { textContent: '★ ' + name, onclick: () => applyStyle(l, name) }),
          el('button', { textContent: '✕', title: 'Delete this style', onclick: () => deleteStyle(name) }))),
        el('button', { textContent: '+ Save my effects as a style', onclick: () => saveStyle(l) })),
      behaviorSection(l.behaviors, 'Effects', l),
      behaviorSection(app.p.camera, 'Whole-video effects (lens, vignette, stretch…)'));
  } else {
    const size = `${p.w}x${p.h}`;
    root.append(el('h4', { textContent: 'Video' }),
      row('Format', select([['1080x1920', 'TikTok 9:16'], ['720x1280', '9:16 small'], ['1080x1080', 'Square 1:1'], ['1920x1080', 'YouTube 16:9']], size, v => {
        const [w, h] = v.split('x').map(Number);
        for (const layer of p.layers) {
          for (const [k, d] of [['x', (w - p.w) / 2], ['y', (h - p.h) / 2]]) {
            layer.props[k].v += d;
            layer.props[k].keys.forEach(key => { key.v += d; });
          }
        }
        p.w = w; p.h = h;
      })),
      row('Length (s)', (() => {
        const i = el('input', { type: 'number', value: p.dur, min: .5, step: .5 });
        i.onchange = () => { commit(); setDuration(+i.value); refresh(); scheduleSave(); };
        return i;
      })()),
      row('FPS', select([[30, '30'], [60, '60']], p.fps, v => { p.fps = +v; })),
      row('Background', input('color', p.bg, v => { p.bg = v; })),
      row('Motion blur', el('input', { type: 'checkbox', checked: p.blur, style: 'width:auto', onchange: e => { edit(() => { p.blur = e.target.checked; }, true); } })),
      el('h4', { textContent: 'Sound' }),
      row('All volume', (() => {
        const i = input('range', p.master, v => { p.master = v; }, { min: 0, max: 150 });
        i.onchange = () => { editing = false; soundChanged(); };
        return i;
      })()),
      el('div', { className: 'chips' }, el('button', { textContent: '+ Add a song or sound', onclick: () => $('fMusic').click() })),
      el('h4', { textContent: 'Beat' }));
    const bpm = el('input', { type: 'number', value: p.bpm, min: 30, max: 300 });
    bpm.onchange = () => { commit(); p.bpm = clamp(+bpm.value || 120, 30, 300); refresh(); scheduleSave(); };
    const off = el('input', { type: 'number', value: p.offset, step: .01 });
    off.onchange = () => { commit(); p.offset = +off.value || 0; refresh(); scheduleSave(); };
    root.append(row('BPM', bpm), row('First beat (s)', off),
      el('div', { className: 'chips' },
        el('button', { textContent: 'Tap tempo', onclick: tapTempo }),
        el('button', { textContent: 'Beat is here', title: 'Sets the first beat to the playhead', onclick: () => { commit(); p.offset = Math.round(app.t * 100) / 100; refresh(); scheduleSave(); } })));
    root.append(behaviorSection(p.camera, 'Whole-screen effects'));
  }
  syncInspector();
  root.scrollTop = scroll;
}

function syncInspector() { syncers.forEach(f => f()); }

let taps = [];
function tapTempo() {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  if (taps.length < 4) return toast(`Keep tapping to the beat (${4 - taps.length} more)`);
  commit();
  app.p.bpm = Math.round(60000 / ((now - taps[0]) / (taps.length - 1)));
  refresh(); scheduleSave();
  toast(`${app.p.bpm} BPM`);
}
