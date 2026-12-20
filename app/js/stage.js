// Preview canvas with drag / resize / rotate / pivot handles, plus the cut-out tools.
const stage = $('stage');
const frameCanvas = document.createElement('canvas');
let view = { x: 0, y: 0, k: 1 };     // project -> CSS pixels

function layout() {
  const r = stage.getBoundingClientRect();
  const k = Math.min((r.width - 40) / app.p.w, (r.height - 40) / app.p.h);
  view = { k: Math.max(k, .01), x: (r.width - app.p.w * k) / 2, y: (r.height - app.p.h * k) / 2 };
  return r;
}

function matrixOf(l) {
  const st = layerState(app.p, l, app.t);
  const [w, h] = layerSize(l);
  return new DOMMatrix().translate(view.x, view.y).scale(view.k).translate(st.x, st.y).rotate(st.rot)
    .scale(st.sx || 1e-4, st.sy || 1e-4).translate(-l.px * w, -l.py * h);
}

function handles(l) {
  const m = matrixOf(l), [w, h] = layerSize(l);
  const pt = (x, y) => { const p = m.transformPoint({ x, y }); return [p.x, p.y]; };
  const corners = [pt(0, 0), pt(w, 0), pt(w, h), pt(0, h)];
  const top = pt(w / 2, 0), mid = pt(w / 2, h / 2);
  const len = Math.hypot(top[0] - mid[0], top[1] - mid[1]) || 1;
  const rotate = [top[0] + (top[0] - mid[0]) / len * 26, top[1] + (top[1] - mid[1]) / len * 26];
  return { corners, top, rotate, pivot: pt(l.px * w, l.py * h) };
}

function draw() {
  const r = layout(), dpr = devicePixelRatio || 1;
  if (stage.width !== Math.round(r.width * dpr) || stage.height !== Math.round(r.height * dpr)) {
    stage.width = Math.round(r.width * dpr); stage.height = Math.round(r.height * dpr);
  }
  const fw = Math.max(2, Math.round(app.p.w * view.k * dpr)), fh = Math.max(2, Math.round(app.p.h * view.k * dpr));
  if (frameCanvas.width !== fw || frameCanvas.height !== fh) { frameCanvas.width = fw; frameCanvas.height = fh; }
  syncVideos(app.p, app.t, app.playing);
  renderFrame(frameCanvas, app.p, app.t, app.p.blur ? (app.playing ? 4 : 8) : 1);
  const g = stage.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, r.width, r.height);
  g.shadowColor = '#000a'; g.shadowBlur = 30;
  g.drawImage(frameCanvas, view.x, view.y, app.p.w * view.k, app.p.h * view.k);
  g.shadowBlur = 0;
  const l = selected();
  if (!l || l.type === 'audio' || app.playing || !activeAt(l, app.t)) return;
  const hd = handles(l);
  g.strokeStyle = '#22d3ee'; g.lineWidth = 1.5;
  g.beginPath();
  hd.corners.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.closePath();
  g.moveTo(...hd.top); g.lineTo(...hd.rotate);
  g.stroke();
  g.fillStyle = '#fff';
  for (const [x, y] of hd.corners) { g.fillRect(x - 5, y - 5, 10, 10); g.strokeRect(x - 5, y - 5, 10, 10); }
  g.beginPath(); g.arc(...hd.rotate, 6, 0, 7); g.fill(); g.stroke();
  g.strokeStyle = '#ffd166'; g.lineWidth = 2;
  const [px, py] = hd.pivot;
  g.beginPath(); g.arc(px, py, 7, 0, 7); g.moveTo(px - 11, py); g.lineTo(px + 11, py); g.moveTo(px, py - 11); g.lineTo(px, py + 11); g.stroke();
  for (const h of boneHandles(l)) {
    g.strokeStyle = '#ff4d7d'; g.lineWidth = 3; g.beginPath(); g.moveTo(...h.a); g.lineTo(...h.b); g.stroke();
    g.fillStyle = '#ff4d7d'; g.beginPath(); g.arc(...h.a, 5, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(...h.b, 7, 0, 7); g.fill(); g.stroke();
  }
}

// Where each joint currently is on screen.
function boneHandles(l) {
  if (!l.rig?.length) return [];
  const view = matrixOf(l), mats = boneMatrices(app.p, l, app.t);
  return l.rig.map(bone => {
    const m = view.multiply(mats[bone.id]);
    const pt = ([x, y]) => { const q = m.transformPoint({ x, y }); return [q.x, q.y]; };
    return { bone, a: pt(bone.a), b: pt(bone.b) };
  });
}

// Posing records keyframes, so pose, move the playhead, pose again is an animation.
function setPose(l, bone, v) {
  const p = bone.rot, t = snapT(app.t);
  if (!p.keys.length) {
    if (t <= l.start + .5 / app.p.fps) { p.v = v; return; }
    p.keys.push({ t: snapT(l.start), v: p.v, e: 'smooth' });
  }
  const key = p.keys.find(x => Math.abs(x.t - t) < .5 / app.p.fps);
  if (key) key.v = v;
  else { p.keys.push({ t, v, e: 'smooth' }); p.keys.sort((a, b) => a.t - b.t); }
}

function poseDrag(e, l, handle, start, at) {
  const bone = handle.bone, base = evalProp(bone.rot, app.t);
  const inverse = matrixOf(l).inverse();
  const pivot = inverse.transformPoint({ x: handle.a[0], y: handle.a[1] });
  const angleTo = ([x, y]) => { const q = inverse.transformPoint({ x, y }); return Math.atan2(q.y - pivot.y, q.x - pivot.x) * 180 / Math.PI; };
  const a0 = angleTo(start);
  let moved = false;
  drag(e, ev => {
    if (!moved) { commit(); moved = true; }
    let d = angleTo(at(ev)) - a0;
    d = ((d + 540) % 360) - 180;
    setPose(l, bone, Math.round((base + d) * 10) / 10);
    draw();
  }, () => { if (moved) { refresh(); scheduleSave(); } });
}

stage.onpointerdown = e => {
  togglePlay(false);
  document.activeElement?.blur();
  const r = stage.getBoundingClientRect();
  const at = ev => [ev.clientX - r.left, ev.clientY - r.top];
  const start = at(e);
  const near = p => Math.hypot(p[0] - start[0], p[1] - start[1]) < 10;
  let l = selected(), mode = null;
  if (l && l.type !== 'audio' && activeAt(l, app.t)) {
    const bone = boneHandles(l).reverse().find(h => near(h.b));
    if (bone) return poseDrag(e, l, bone, start, at);
    const hd = handles(l);
    if (near(hd.pivot)) mode = 'pivot';
    else if (near(hd.rotate)) mode = 'rotate';
    else if (hd.corners.some(near)) mode = 'scale';
  }
  if (!mode) {
    l = [...app.p.layers].reverse().find(x => {
      if (x.type === 'audio' || !activeAt(x, app.t)) return false;
      const q = matrixOf(x).inverse().transformPoint({ x: start[0], y: start[1] });
      const [w, h] = layerSize(x);
      return q.x >= 0 && q.y >= 0 && q.x <= w && q.y <= h;
    });
    app.sel = l?.id || null;
    app.key = null;
    refresh();
    if (!l) return;
    mode = 'move';
  }
  const x0 = evalProp(l.props.x, app.t), y0 = evalProp(l.props.y, app.t);
  const s0 = evalProp(l.props.scale, app.t), r0 = evalProp(l.props.rot, app.t);
  const piv = handles(l).pivot;
  const dist0 = Math.hypot(start[0] - piv[0], start[1] - piv[1]) || 1;
  const ang0 = Math.atan2(start[1] - piv[1], start[0] - piv[0]);
  let moved = false;
  drag(e, ev => {
    const p = at(ev);
    if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) < 3) return;
    if (!moved) { commit(); moved = true; }
    if (mode === 'move') {
      let nx = x0 + (p[0] - start[0]) / view.k, ny = y0 + (p[1] - start[1]) / view.k;
      if (!ev.altKey) {
        if (Math.abs(nx - app.p.w / 2) * view.k < 6) nx = app.p.w / 2;
        if (Math.abs(ny - app.p.h / 2) * view.k < 6) ny = app.p.h / 2;
      }
      setProp(l, 'x', Math.round(nx)); setProp(l, 'y', Math.round(ny));
    } else if (mode === 'scale') {
      setProp(l, 'scale', Math.max(1, Math.round(s0 * Math.hypot(p[0] - piv[0], p[1] - piv[1]) / dist0 * 10) / 10));
    } else if (mode === 'rotate') {
      let a = r0 + (Math.atan2(p[1] - piv[1], p[0] - piv[0]) - ang0) * 180 / Math.PI;
      if (ev.shiftKey) a = Math.round(a / 15) * 15;
      setProp(l, 'rot', Math.round(a * 10) / 10);
    } else {
      const q = matrixOf(l).inverse().transformPoint({ x: p[0], y: p[1] });
      const [w, h] = layerSize(l);
      setPivot(l, q.x / w, q.y / h);
    }
    draw(); syncInspector();
  }, () => { if (moved) { refresh(); scheduleSave(); } });
};

stage.onwheel = e => {
  const l = selected();
  if (!l || l.type === 'audio') return;
  e.preventDefault();
  if (!stage.wheeling) commit();
  clearTimeout(stage.wheeling);
  stage.wheeling = setTimeout(() => { stage.wheeling = 0; refresh(); scheduleSave(); }, 300);
  setProp(l, 'scale', Math.max(1, Math.round(evalProp(l.props.scale, app.t) * (e.deltaY < 0 ? 1.05 : 1 / 1.05) * 10) / 10));
  draw(); syncInspector();
};

// ---------- cut out ----------
const cut = { layer: null, pts: [], k: 1 };
const cutCanvas = $('cutCanvas'), cutAfter = $('cutAfter');

// Slider values are relative to a 600px picture so they feel the same on any size.
function cutOptions(W, H) {
  const ref = Math.max(W, H), u = ref / 600;
  return { smooth: +$('cutSmooth').value, feather: +$('cutFeather').value * u, blur: +$('cutBlur').value * u, mode: $('cutLeave').value, ref };
}

function paintCut() {
  const g = cutCanvas.getContext('2d');
  g.clearRect(0, 0, cutCanvas.width, cutCanvas.height);
  g.drawImage(images[cut.layer.asset], 0, 0, cutCanvas.width, cutCanvas.height);
  if (cut.pts.length) {
    const [W, H] = layerSize(cut.layer);
    g.beginPath();
    smoothPath(cut.pts, +$('cutSmooth').value, Math.max(W, H)).forEach(([x, y], i) => i ? g.lineTo(x * cut.k, y * cut.k) : g.moveTo(x * cut.k, y * cut.k));
    g.closePath();
    g.fillStyle = '#7c5cff44'; g.fill();
    g.strokeStyle = '#22d3ee'; g.lineWidth = 2; g.setLineDash([6, 4]); g.stroke(); g.setLineDash([]);
  }
  paintAfter();
}

// What stays behind, computed on a small copy so the sliders respond right away.
let afterTimer = 0;
function paintAfter() {
  cancelAnimationFrame(afterTimer);
  afterTimer = requestAnimationFrame(() => {
    const [W, H] = layerSize(cut.layer), k = Math.min(1, 320 / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k);
    cutAfter.width = cutCanvas.width; cutAfter.height = cutCanvas.height;
    const g = cutAfter.getContext('2d'), small = mkCanvas(w, h);
    small.getContext('2d').drawImage(images[cut.layer.asset], 0, 0, w, h);
    let shown = small;
    if (cut.pts.length > 2) {
      const o = cutOptions(w, h), pts = smoothPath(cut.pts.map(p => [p[0] * k, p[1] * k]), o.smooth, o.ref);
      shown = leaveBehind(small, lassoMask(w, h, pts, o.feather), o.mode, o.blur);
    }
    g.clearRect(0, 0, cutAfter.width, cutAfter.height);
    g.drawImage(shown, 0, 0, cutAfter.width, cutAfter.height);
  });
}

function openCutout() {
  const l = selected();
  if (!l || l.type !== 'image') return toast('Select an image layer first, then cut out a part of it.');
  togglePlay(false);
  cut.layer = l;
  cut.pts = [];
  const [w, h] = layerSize(l);
  cut.k = Math.min(innerWidth * .4 / w, innerHeight * .5 / h, 3);
  cutCanvas.width = Math.round(w * cut.k);
  cutCanvas.height = Math.round(h * cut.k);
  $('cutDlg').showModal();
  paintCut();
}

cutCanvas.onpointerdown = e => {
  const r = cutCanvas.getBoundingClientRect();
  const at = ev => [
    clamp((ev.clientX - r.left) / r.width * cutCanvas.width, 0, cutCanvas.width) / cut.k,
    clamp((ev.clientY - r.top) / r.height * cutCanvas.height, 0, cutCanvas.height) / cut.k,
  ];
  cut.pts = [at(e)];
  drag(e, ev => { cut.pts.push(at(ev)); paintCut(); });
};
for (const id of ['cutSmooth', 'cutFeather', 'cutBlur', 'cutLeave']) $(id).oninput = () => paintCut();

async function applyCut() {
  const l = cut.layer;
  if (cut.pts.length < 3) return toast('Draw around the part first.');
  const img = images[l.asset], [W, H] = layerSize(l), o = cutOptions(W, H);
  const pts = smoothPath(cut.pts, o.smooth, o.ref), mask = lassoMask(W, H, pts, o.feather);
  const piece = takePiece(img, mask, pts, o.feather);
  if (piece.w < 4 || piece.h < 4) return toast('That area is too small.');
  const partId = await addAsset(piece.canvas.toDataURL());
  const restId = o.mode === 'keep' ? null : await addAsset(leaveBehind(img, mask, o.mode, o.blur).toDataURL());
  commit();
  const added = addPiece(l, partId, piece.x, piece.y, piece.w, piece.h);
  if ($('cutBop').checked) added.behaviors = [newEffect('headbop')];
  if (restId) l.asset = restId;
  $('cutDlg').close();
  refresh();
  scheduleSave();
}

// New layer for a piece cut from (x, y, w, h) of `l`, lined up where it was, pivot at its bottom.
function addPiece(l, asset, x, y, w, h) {
  const piece = JSON.parse(JSON.stringify(l));
  piece.id = uid();
  piece.name = l.name + ' part';
  piece.asset = asset;
  delete piece.rig;
  const [W, H] = layerSize(l);
  const px = (x + w / 2) / W, py = (y + h) / H;
  const s = evalProp(l.props.scale, app.t) / 100;
  const dx = (px - l.px) * W * s * evalProp(l.props.sx, app.t) / 100;
  const dy = (py - l.py) * H * s * evalProp(l.props.sy, app.t) / 100;
  const a = evalProp(l.props.rot, app.t) * Math.PI / 180;
  for (const [k, d] of [['x', dx * Math.cos(a) - dy * Math.sin(a)], ['y', dx * Math.sin(a) + dy * Math.cos(a)]]) {
    piece.props[k].v += d;
    piece.props[k].keys.forEach(key => { key.v += d; });
  }
  piece.px = .5; piece.py = 1;
  app.p.layers.splice(app.p.layers.indexOf(l) + 1, 0, piece);
  app.sel = piece.id;
  return piece;
}
