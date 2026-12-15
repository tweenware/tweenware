// Timeline: ruler with beats, one row per layer, draggable clips and keyframes.
const PAD = 8;
const xOf = t => PAD + t * app.pxPerSec;
const tOf = x => (x - PAD) / app.pxPerSec;

function keyTimes(l) {
  const set = new Map();
  for (const p of animProps(l)) for (const key of p.keys) set.set(key.t.toFixed(4), key.t);
  return [...set.values()];
}

// Snap to beats and layer edges when close, otherwise to the frame grid.
function magnet(t) {
  const beat = 60 / app.p.bpm;
  const targets = [app.p.offset + Math.round((t - app.p.offset) / beat) * beat, 0, app.p.dur, app.t];
  for (const c of targets) if (Math.abs(c - t) * app.pxPerSec < 6) return c;
  return snapT(t);
}

function drag(e, onMove, onUp) {
  e.preventDefault();
  const move = ev => onMove(ev);
  const up = ev => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    onUp?.(ev);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

function buildTimeline() {
  const names = $('names'), rows = $('rows');
  names.textContent = rows.textContent = '';
  const inner = $('tracksInner');
  inner.style.width = xOf(app.p.dur) + 60 + 'px';

  [...app.p.layers].reverse().forEach(l => {
    const name = document.createElement('div');
    name.className = 'name' + (l.id === app.sel ? ' sel' : '');
    const label = document.createElement('span');
    label.textContent = l.name;
    const mk = (text, title, fn) => {
      const b = document.createElement('button');
      b.textContent = text; b.title = title;
      b.onclick = e => { e.stopPropagation(); commit(); fn(); refresh(); scheduleSave(); };
      return b;
    };
    const move = d => {
      const a = app.p.layers, i = a.indexOf(l), j = clamp(i + d, 0, a.length - 1);
      [a[i], a[j]] = [a[j], a[i]];
    };
    const sound = l.type === 'audio';
    name.append(mk(sound ? (l.visible ? '🔊' : '🔇') : (l.visible ? '◉' : '○'), sound ? 'Mute / unmute' : 'Show / hide', () => { l.visible = !l.visible; if (app.playing) restartAudio(); }), label,
      mk('▲', 'Bring forward', () => move(1)), mk('▼', 'Send back', () => move(-1)));
    name.onclick = () => { app.sel = l.id; app.key = null; refresh(); };
    names.append(name);

    const track = document.createElement('div');
    track.className = 'track';
    const clip = document.createElement('div');
    clip.className = `clip ${l.type}` + (l.id === app.sel ? ' sel' : '');
    const left = document.createElement('i'), right = document.createElement('i');
    const wave = l.type === 'audio' ? document.createElement('canvas') : null;
    if (wave) { drawWave(wave, l, (l.end - l.start) * app.pxPerSec); clip.append(wave); }
    clip.append(left, right);
    const place = () => { clip.style.left = xOf(l.start) + 'px'; clip.style.width = Math.max(8, (l.end - l.start) * app.pxPerSec) + 'px'; };
    place();
    clip.onpointerdown = e => {
      app.sel = l.id; app.key = null;
      const mode = e.target === left ? 'start' : e.target === right ? 'end' : 'move';
      const x0 = e.clientX, s0 = l.start, e0 = l.end;
      const keys0 = animProps(l).map(p => p.keys.map(x => x.t)), trim0 = l.trim || 0;
      const fx0 = JSON.stringify(effectLists(l));
      const timed = l.type === 'video' || l.type === 'audio';
      let moved = false;
      drag(e, ev => {
        const d = (ev.clientX - x0) / app.pxPerSec;
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        if (!moved) { commit(); moved = true; }
        const min = 1 / app.p.fps;
        if (mode === 'start') {
          l.start = clamp(magnet(s0 + d), timed ? Math.max(0, s0 - trim0 / l.speed) : 0, l.end - min);
          // Effects keep their moment when the clip's front is trimmed.
          effectLists(l).forEach((list, i) => list.forEach((b, j) => { const was = JSON.parse(fx0)[i][j]; b.from = was.from; b.dur = was.dur; }));
          for (const list of effectLists(l)) shiftEffects(list, l.start - s0);
          if (timed) l.trim = Math.max(0, trim0 + (l.start - s0) * l.speed);
        }
        else if (mode === 'end') {
          // A sound that does not loop cannot be stretched past where it runs out.
          const most = l.type === 'audio' && !l.loop ? l.start + Math.max(min, (l.adur - l.trim) / l.speed) : app.p.dur;
          l.end = clamp(magnet(e0 + d), l.start + min, Math.min(app.p.dur, most));
        }
        else {
          l.start = clamp(magnet(s0 + d), 0, app.p.dur - (e0 - s0));
          l.end = l.start + (e0 - s0);
          const shift = l.start - s0;
          animProps(l).forEach((p, i) => p.keys.forEach((key, j) => { key.t = keys0[i][j] + shift; }));
        }
        place(); draw();
      }, () => { refresh(); if (moved) { if (app.playing) restartAudio(); scheduleSave(); } });
    };
    track.append(clip);

    for (const kt of keyTimes(l)) {
      const d = document.createElement('div');
      const isSel = app.key && app.key.layer === l.id && Math.abs(app.key.t - kt) < 1e-4;
      d.className = 'key' + (isSel ? ' sel' : '');
      d.style.left = xOf(kt) + 'px';
      d.title = 'Keyframe: drag to move, click to edit easing';
      d.onpointerdown = e => {
        e.stopPropagation();
        app.sel = l.id;
        app.key = { layer: l.id, t: kt };
        const group = animProps(l).flatMap(p => p.keys.filter(x => Math.abs(x.t - kt) < 1e-4).map(x => [p, x]));
        const x0 = e.clientX;
        let moved = false, nt = kt;
        drag(e, ev => {
          if (!moved && Math.abs(ev.clientX - x0) < 3) return;
          if (!moved) { commit(); moved = true; }
          nt = clamp(magnet(kt + (ev.clientX - x0) / app.pxPerSec), 0, app.p.dur);
          d.style.left = xOf(nt) + 'px';
        }, () => {
          if (moved) {
            for (const [prop, key] of group) {
              prop.keys = prop.keys.filter(x => x === key || Math.abs(x.t - nt) > 1e-4);
              key.t = nt;
              prop.keys.sort((a, b) => a.t - b.t);
            }
            app.key.t = nt;
            scheduleSave();
          }
          app.t = app.key.t;
          refresh(); updatePlayhead();
        });
      };
      track.append(d);
    }
    rows.append(track);
    if ($('showFx').checked) for (const [n, r] of effectRows(l)) { names.append(n); rows.append(r); }
  });
  if ($('showFx').checked) for (const [n, r] of effectRows(null)) { names.append(n); rows.append(r); }
  drawRuler();
  updatePlayhead();
}

function drawRuler() {
  const c = $('ruler'), dpr = devicePixelRatio || 1;
  const w = Math.max($('tracks').clientWidth, xOf(app.p.dur) + 60), h = 36;
  c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px';
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = '#1a1d26'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffffff10'; g.fillRect(xOf(0), 0, app.p.dur * app.pxPerSec, h);
  const beat = 60 / app.p.bpm;
  g.fillStyle = '#22d3ee';
  for (let i = Math.ceil(-app.p.offset / beat); app.p.offset + i * beat <= app.p.dur; i++) {
    g.globalAlpha = i % 4 === 0 ? .9 : .4;
    g.fillRect(xOf(app.p.offset + i * beat), 16, 1, i % 4 === 0 ? 20 : 8);
  }
  g.globalAlpha = 1;
  g.fillStyle = '#8a90a3'; g.font = '10px Segoe UI';
  const every = app.pxPerSec < 60 ? 5 : 1;
  for (let s = 0; s <= app.p.dur; s += every) {
    g.fillText(s + 's', xOf(s) + 2, 10);
    g.fillRect(xOf(s), 0, 1, 12);
  }
}

function updatePlayhead() {
  const x = xOf(app.t);
  $('playhead').style.left = x + 'px';
  $('clock').textContent = `${app.t.toFixed(2)} / ${app.p.dur.toFixed(2)}s`;
  const sc = $('tracks');
  if (app.playing && (x > sc.scrollLeft + sc.clientWidth - 30 || x < sc.scrollLeft)) sc.scrollLeft = x - 30;
}
