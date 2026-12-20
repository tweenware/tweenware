// Joints: a picture is drawn as a bendy mesh (WebGL) and each joint moves the area around its bone.
const MOTIONS = ['none', 'bop', 'nod', 'swing', 'wave', 'pump', 'stretch'];
const PART_MOTION = { Head: 'bop', Arm: 'swing', Forearm: 'wave', Leg: 'none', Tail: 'wave', Part: 'swing' };

function newBone(name, a, b, r, parent = null) {
  return { id: uid(), name, a, b, r, parent, rot: { v: 0, keys: [] }, motion: PART_MOTION[name] || 'none', amount: 60, rate: 1 };
}

// Every animatable property of a layer: transform plus joint angles.
const animProps = l => [...PROPS.map(([k]) => l.props[k]), ...(l.rig || []).map(b => b.rot), ...(l.gain ? [l.gain] : [])];

function orderedBones(rig) {
  const depth = b => { let n = 0; for (let c = b; c && c.parent && n < 20; n++) c = rig.find(x => x.id === c.parent); return n; };
  return [...rig].sort((x, y) => depth(x) - depth(y));
}

function boneMotion(p, bone, t, layer) {
  let angle = evalProp(bone.rot, t), stretch = 1;
  const a = bone.amount / 100 * fxLevel(bone, t, layer.start, layer.end);
  const beat = (t - p.offset) * p.bpm / 60 / bone.rate, n = Math.floor(beat), f = beat - n;
  const env = patternOn(n, bone) ? envelope(f, bone) : 0, side = ((n % 2) + 2) % 2 ? -1 : 1, mirror = bone.b[0] < bone.a[0] ? 1 : -1;
  switch (bone.motion) {
    case 'bop': angle += side * 16 * a * env; stretch -= .1 * a * env; break;
    case 'nod': stretch -= .22 * a * env; break;
    case 'swing': angle += 28 * a * Math.sin(Math.PI * beat) * mirror; break;
    case 'wave': angle += 35 * a * Math.sin(2 * Math.PI * beat) * mirror; break;
    case 'pump': angle += 55 * a * env * mirror; break;
    case 'stretch': stretch += .35 * a * env; break;
  }
  return { angle, stretch: Math.max(.2, stretch) };
}

// Image-space matrix per bone, children following their parents.
function boneMatrices(p, l, t) {
  const out = {};
  for (const b of orderedBones(l.rig)) {
    const { angle, stretch } = boneMotion(p, b, t, l);
    const dir = Math.atan2(b.b[1] - b.a[1], b.b[0] - b.a[0]) * 180 / Math.PI;
    const base = b.parent && out[b.parent] ? DOMMatrix.fromMatrix(out[b.parent]) : new DOMMatrix();
    out[b.id] = base.translate(b.a[0], b.a[1]).rotate(angle).rotate(dir)
      .scale(stretch, 1 + (1 - stretch) * .6).rotate(-dir).translate(-b.a[0], -b.a[1]);
  }
  return out;
}

const smoothstep = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// How strongly a bone grabs image point (x, y): beyond its joint and within its thickness.
function boneWeight(b, x, y) {
  const dx = b.b[0] - b.a[0], dy = b.b[1] - b.a[1], len = Math.hypot(dx, dy) || 1;
  const px = x - b.a[0], py = y - b.a[1];
  const s = (px * dx + py * dy) / len, perp = Math.abs(px * dy - py * dx) / len;
  const dist = s > len ? Math.hypot(s - len, perp) : perp;
  const soft = Math.max(2, b.r * .35);
  return smoothstep((s + soft) / (2 * soft)) * (1 - smoothstep((dist - b.r) / (b.r * .45)));
}

const meshCache = {};
function meshFor(l, w, h) {
  const dense = !!(l.rig?.length || hasWarp(l));
  const key = JSON.stringify([w, h, l.asset, dense, l.rig?.map(b => [b.id, b.a, b.b, b.r, b.parent])]);
  if (meshCache[l.id]?.key === key) return meshCache[l.id];
  const cells = dense ? 72 : 1;
  const nx = Math.max(1, Math.round(cells * w / Math.max(w, h))), ny = Math.max(1, Math.round(cells * h / Math.max(w, h)));
  const bones = orderedBones(l.rig || []);
  const rest = new Float32Array((nx + 1) * (ny + 1) * 2), uv = new Float32Array(rest.length);
  const weights = new Float32Array((nx + 1) * (ny + 1) * bones.length), total = new Float32Array((nx + 1) * (ny + 1));
  const kids = bones.map(b => bones.map((c, j) => {
    for (let q = c, n = 0; q && q.parent && n < 20; n++) { if (q.parent === b.id) return j; q = bones.find(x => x.id === q.parent); }
    return -1;
  }).filter(j => j >= 0));
  for (let j = 0, v = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++, v++) {
      const x = i / nx * w, y = j / ny * h;
      rest.set([x, y], v * 2);
      uv.set([i / nx, j / ny], v * 2);
      const raw = bones.map(b => boneWeight(b, x, y));
      // A child takes its share away from the bones above it.
      const eff = raw.map((r, k) => kids[k].reduce((acc, c) => acc * (1 - raw[c]), r));
      const sum = eff.reduce((a, b) => a + b, 0);
      const norm = sum > 1 ? 1 / sum : 1;
      eff.forEach((e, k) => { weights[v * bones.length + k] = e * norm; });
      total[v] = Math.min(1, sum);
    }
  }
  // Skip empty cells, and draw moving parts over the still body.
  const mask = l.type === 'image' && dense ? alphaMask(images[l.asset]) : null;
  const tris = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (mask && !maskHas(mask, i / nx, j / ny, (i + 1) / nx, (j + 1) / ny)) continue;
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      for (const t of [[a, b, c], [b, d, c]]) tris.push({ t, z: total[t[0]] + total[t[1]] + total[t[2]] });
    }
  }
  tris.sort((x, y) => x.z - y.z);
  return meshCache[l.id] = { key, bones, rest, uv, weights, indices: new Uint16Array(tris.flatMap(x => x.t)) };
}

// Small copy of a picture's transparency, used to fit joints and skip empty mesh cells.
const maskCache = new WeakMap();
function alphaMask(img) {
  if (maskCache.has(img)) return maskCache.get(img);
  const k = Math.min(1, 240 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const on = new Uint8Array(w * h);
  let count = 0;
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] > 40) { on[i] = 1; count++; }
  const m = { w, h, on, k, fill: count / (w * h) };
  maskCache.set(img, m);
  return m;
}
function maskHas(m, x0, y0, x1, y1) {
  const xa = Math.max(0, Math.floor(x0 * m.w) - 1), xb = Math.min(m.w - 1, Math.ceil(x1 * m.w) + 1);
  const ya = Math.max(0, Math.floor(y0 * m.h) - 1), yb = Math.min(m.h - 1, Math.ceil(y1 * m.h) + 1);
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) if (m.on[y * m.w + x]) return true;
  return false;
}

// ---------- auto placement ----------
function silhouette(img) {
  const m = alphaMask(img);
  const rows = [];
  let top = -1, bottom = 0, left = m.w, right = 0;
  for (let y = 0; y < m.h; y++) {
    let a = -1, b = -1, sum = 0, n = 0;
    for (let x = 0; x < m.w; x++) if (m.on[y * m.w + x]) { if (a < 0) a = x; b = x; sum += x; n++; }
    rows.push({ n, a, b, cx: n ? sum / n : m.w / 2 });
    if (n) { if (top < 0) top = y; bottom = y; left = Math.min(left, a); right = Math.max(right, b); }
  }
  top = Math.max(0, top);
  return { m, rows, top, bottom, left, right };
}

// The neck is the narrowest row that has something wider both above and below it.
function findNeck(s) {
  const bh = s.bottom - s.top;
  const width = y => s.rows[y]?.n || 0;
  let best = null, score = 1.12;
  for (let y = Math.round(s.top + bh * .2); y < s.top + bh * .75; y++) {
    let above = 0, below = 0;
    for (let k = s.top; k < y; k++) above = Math.max(above, width(k));
    for (let k = y + 1; k < Math.min(s.bottom, y + bh * .3); k++) below = Math.max(below, width(k));
    const q = Math.min(above, below) / Math.max(1, width(y));
    if (q > score) { score = q; best = y; }
  }
  return best ?? Math.round(s.top + bh * .55);
}

function autoHead(img) {
  const s = silhouette(img), neck = findNeck(s), k = s.m.k;
  const cx = s.rows[neck].cx;
  let half = 0;
  for (let y = s.top; y < neck; y++) half = Math.max(half, (s.rows[y].b - s.rows[y].a) / 2);
  half = Math.max(half, 4);
  return newBone('Head', [cx / k, neck / k], [cx / k, (s.top + (neck - s.top) * .12) / k], half * 1.12 / k);
}

function autoPerson(img) {
  const s = silhouette(img), neck = findNeck(s), k = s.m.k, bh = s.bottom - s.top;
  const sy = Math.round(Math.min(s.bottom, neck + bh * .09));
  const cx = s.rows[neck].cx, row = s.rows[sy];
  const half = row.n ? (row.b - row.a) / 2 : (s.right - s.left) / 3;
  const arm = dir => newBone('Arm', [(cx + dir * half * .6) / k, sy / k],
    [(cx + dir * half * 1.05) / k, Math.min(s.bottom, sy + bh * .3) / k], Math.max(5, bh * .055) / k);
  return [autoHead(img), arm(-1), arm(1)];
}

// ---------- WebGL ----------
const glCanvas = document.createElement('canvas');
const gl = glCanvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true });
let glProg = null;
const textures = new WeakMap();

function setupGl() {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 p,t;varying vec2 v;void main(){v=t;gl_Position=vec4(p,0.,1.);}'));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision mediump float;varying vec2 v;uniform sampler2D s;uniform vec3 key;uniform float tol;
    void main(){vec4 c=texture2D(s,v);
      if(tol>=0.){vec3 r=c.rgb/max(c.a,.001);
        vec2 a=vec2(dot(r,vec3(-.169,-.331,.5)),dot(r,vec3(.5,-.419,-.081))),b=vec2(dot(key,vec3(-.169,-.331,.5)),dot(key,vec3(.5,-.419,-.081)));
        float d=distance(a,b)*1.6+abs(dot(r-key,vec3(.299,.587,.114)))*mix(1.,.25,clamp(length(b)*4.,0.,1.));
        c*=smoothstep(tol,tol+.08,d);}
      gl_FragColor=c;}`));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  glProg = {
    p: gl.getAttribLocation(prog, 'p'), t: gl.getAttribLocation(prog, 't'),
    key: gl.getUniformLocation(prog, 'key'), tol: gl.getUniformLocation(prog, 'tol'),
    pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer(),
  };
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

function textureFor(source) {
  let tex = textures.get(source);
  const fresh = !tex;
  if (fresh) {
    tex = gl.createTexture();
    textures.set(source, tex);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  } else gl.bindTexture(gl.TEXTURE_2D, tex);
  if (fresh || source instanceof HTMLVideoElement) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  return tex;
}

const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

// Bent and/or colour-keyed copy of a layer's picture. Returns the canvas plus its padding in image pixels.
function warpLayer(p, l, t, source, w, h, warps = []) {
  if (!glProg) setupGl();
  const mesh = meshFor(l, w, h);
  const pad = l.rig?.length || warps.length ? Math.round(Math.max(w, h) * .35) : 0;
  const k = Math.min(1, 1800 / Math.max(w + pad * 2, h + pad * 2));
  const cw = Math.max(1, Math.round((w + pad * 2) * k)), ch = Math.max(1, Math.round((h + pad * 2) * k));
  if (glCanvas.width !== cw || glCanvas.height !== ch) { glCanvas.width = cw; glCanvas.height = ch; }
  const mats = mesh.bones.length ? mesh.bones.map(b => boneMatrices(p, l, t)[b.id]) : [];
  const pos = new Float32Array(mesh.rest.length), n = mats.length;
  for (let v = 0; v < mesh.rest.length / 2; v++) {
    const x = mesh.rest[v * 2], y = mesh.rest[v * 2 + 1];
    let ox = x, oy = y;
    for (let b = 0; b < n; b++) {
      const wt = mesh.weights[v * n + b];
      if (!wt) continue;
      const m = mats[b];
      ox += wt * (m.a * x + m.c * y + m.e - x);
      oy += wt * (m.b * x + m.d * y + m.f - y);
    }
    for (const wf of warps) { const [wx, wy] = wf(x, y, w, h); ox += wx; oy += wy; }
    pos[v * 2] = (ox + pad) / (w + pad * 2) * 2 - 1;
    pos[v * 2 + 1] = 1 - (oy + pad) / (h + pad * 2) * 2;
  }
  gl.viewport(0, 0, cw, ch);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  textureFor(source);
  gl.uniform1f(glProg.tol, l.key ? l.key.tol / 100 : -1);
  if (l.key) gl.uniform3fv(glProg.key, hexRgb(l.key.color));
  for (const [attr, buf, data] of [[glProg.p, glProg.pos, pos], [glProg.t, glProg.uv, mesh.uv]]) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glProg.idx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);
  gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
  return { canvas: glCanvas, pad };
}

// ---------- joint editor ----------
const jt = { layer: null, rig: [], sel: null, k: 1 };
const jointCanvas = $j('jointCanvas');
function $j(id) { return document.getElementById(id); }

function openJoints() {
  const l = selected();
  if (!l || (l.type !== 'image' && l.type !== 'video')) return toast('Select a picture or video first, then add joints to it.');
  togglePlay(false);
  jt.layer = l;
  jt.rig = JSON.parse(JSON.stringify(l.rig || []));
  jt.sel = jt.rig[0]?.id || null;
  const [w, h] = layerSize(l);
  jt.k = Math.min(innerWidth * .7 / w, innerHeight * .58 / h, 3);
  jointCanvas.width = Math.round(w * jt.k);
  jointCanvas.height = Math.round(h * jt.k);
  $j('jointDlg').showModal();
  paintJoints();
}

const jointBone = () => jt.rig.find(b => b.id === jt.sel);

function paintJoints() {
  const g = jointCanvas.getContext('2d'), k = jt.k;
  g.clearRect(0, 0, jointCanvas.width, jointCanvas.height);
  const src = layerSource(jt.layer);
  if (src) g.drawImage(src, 0, 0, jointCanvas.width, jointCanvas.height);
  for (const b of jt.rig) {
    const on = b.id === jt.sel;
    const [ax, ay, bx, by] = [b.a[0] * k, b.a[1] * k, b.b[0] * k, b.b[1] * k];
    g.lineCap = 'round';
    if (on) { g.strokeStyle = '#7c5cff55'; g.lineWidth = b.r * 2 * k; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
    g.strokeStyle = on ? '#ffd166' : '#22d3ee'; g.lineWidth = 5; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
    g.fillStyle = '#ff4d7d'; g.beginPath(); g.arc(ax, ay, 8, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(bx, by, 6, 0, 7); g.fill();
    g.font = '600 12px Segoe UI'; g.lineWidth = 3; g.strokeStyle = '#000';
    g.strokeText(b.name, ax + 11, ay + 4); g.fillText(b.name, ax + 11, ay + 4);
  }
  const b = jointBone();
  $j('jointName').value = b?.name || 'Part';
  $j('jointThick').value = b ? Math.round(b.r * jt.k) : 40;
  $j('jointName').disabled = $j('jointThick').disabled = $j('jointDelete').disabled = !b;
}

// Thickness of the picture across a new bone, so the user rarely has to set it.
function guessThickness(a, b) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  if (jt.layer.type !== 'image') return len * .45;
  const m = alphaMask(images[jt.layer.asset]);
  if (m.fill > .97) return len * .45;
  const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
  const hits = [];
  for (const u of [.35, .55, .75]) {
    let reach = 0;
    for (const dir of [1, -1]) {
      let d = 0;
      while (d < len * 1.5) {
        const x = Math.round((a[0] + (b[0] - a[0]) * u + nx * dir * d) * m.k), y = Math.round((a[1] + (b[1] - a[1]) * u + ny * dir * d) * m.k);
        if (x < 0 || y < 0 || x >= m.w || y >= m.h || !m.on[y * m.w + x]) break;
        d += 2 / m.k;
      }
      reach += d;
    }
    hits.push(reach / 2);
  }
  hits.sort((p, q) => p - q);
  return clamp(hits[1] * 1.15, len * .15, len * .9);
}

jointCanvas.onpointerdown = e => {
  const r = jointCanvas.getBoundingClientRect();
  const at = ev => [(ev.clientX - r.left) / r.width * jointCanvas.width / jt.k, (ev.clientY - r.top) / r.height * jointCanvas.height / jt.k];
  const start = at(e);
  const near = p => Math.hypot(p[0] - start[0], p[1] - start[1]) * jt.k < 12;
  for (const b of [...jt.rig].reverse()) {
    const end = near(b.b) ? 'b' : near(b.a) ? 'a' : null;
    if (!end) continue;
    jt.sel = b.id;
    paintJoints();
    drag(e, ev => { b[end] = at(ev); paintJoints(); });
    return;
  }
  let made = null;
  drag(e, ev => {
    const p = at(ev);
    if (!made) {
      if (Math.hypot(p[0] - start[0], p[1] - start[1]) * jt.k < 14) return;
      const name = jt.rig.some(b => b.name === 'Head') ? 'Arm' : 'Head';
      made = newBone(name, start, p, 1);
      // Hang it off whichever bone's end or body it starts on.
      const host = jt.rig.find(b => Math.hypot(b.b[0] - start[0], b.b[1] - start[1]) < b.r * 1.3);
      if (host) { made.parent = host.id; if (host.name === 'Arm') { made.name = 'Forearm'; made.motion = 'wave'; } }
      jt.rig.push(made);
      jt.sel = made.id;
    }
    made.b = p;
    made.r = guessThickness(made.a, made.b);
    paintJoints();
  }, () => {
    if (!made) { jt.sel = jt.rig.find(b => boneWeight(b, ...start) > .5)?.id || null; paintJoints(); }
  });
};

$j('jointName').onchange = () => {
  const b = jointBone();
  if (b) { b.name = $j('jointName').value; b.motion = PART_MOTION[b.name]; paintJoints(); }
};
$j('jointThick').oninput = () => { const b = jointBone(); if (b) { b.r = Math.max(3, +$j('jointThick').value / jt.k); paintJoints(); } };
$j('jointDelete').onclick = () => {
  jt.rig = jt.rig.filter(b => b.id !== jt.sel);
  jt.rig.forEach(b => { if (b.parent === jt.sel) b.parent = null; });
  jt.sel = null;
  paintJoints();
};
$j('jointClear').onclick = () => { jt.rig = []; jt.sel = null; paintJoints(); };
for (const [id, make] of [['jointHead', img => [autoHead(img)]], ['jointPerson', autoPerson]]) {
  $j(id).onclick = () => {
    if (jt.layer.type !== 'image') return toast('Auto joints need a picture. On video, drag the joints yourself.');
    const img = images[jt.layer.asset];
    jt.rig = make(img);
    jt.sel = jt.rig[0].id;
    paintJoints();
    if (alphaMask(img).fill > .97) toast('Auto placement works much better after Magic cut removes the background.');
  };
}
$j('jointCancel').onclick = () => $j('jointDlg').close();
$j('jointDone').onclick = () => {
  commit();
  jt.layer.rig = jt.rig;
  $j('jointDlg').close();
  app.sel = jt.layer.id;
  app.key = null;
  refresh();
  scheduleSave();
  if (jt.rig.length) toast('Joints added. Drag a white dot on the canvas to pose it, move the playhead, pose again.');
};
