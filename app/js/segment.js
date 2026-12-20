// "Magic cut": automatic background removal and part grabbing, computed locally from colors and edges.
// Box blur with running sums, the building block of the guided filter.
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / (2 * r + 1);
      s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / (2 * r + 1);
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

// Smooths probabilities but keeps them snapped to edges in the picture.
function guidedFilter(guide, p, w, h, r, eps) {
  const n = w * h, ip = new Float32Array(n), ii = new Float32Array(n);
  for (let i = 0; i < n; i++) { ip[i] = guide[i] * p[i]; ii[i] = guide[i] * guide[i]; }
  const mI = boxBlur(guide, w, h, r), mP = boxBlur(p, w, h, r), mIP = boxBlur(ip, w, h, r), mII = boxBlur(ii, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + eps);
    b[i] = mP[i] - a[i] * mI[i];
  }
  const mA = boxBlur(a, w, h, r), mB = boxBlur(b, w, h, r), q = new Float32Array(n);
  for (let i = 0; i < n; i++) q[i] = clamp(mA[i] * guide[i] + mB[i], 0, 1);
  return q;
}

function blobs(mask, w, h, value) {
  const label = new Int32Array(w * h), list = [];
  for (let i = 0; i < w * h; i++) {
    if (mask[i] !== value || label[i]) continue;
    const id = list.length + 1, cells = [i];
    let border = false;
    label[i] = id;
    for (let c = 0; c < cells.length; c++) {
      const j = cells[c], x = j % w, y = (j / w) | 0;
      if (!x || !y || x === w - 1 || y === h - 1) border = true;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) {
        if (k >= 0 && mask[k] === value && !label[k]) { label[k] = id; cells.push(k); }
      }
    }
    list.push({ cells, border });
  }
  return list;
}

// Mixture-of-colors model: k-means clusters with their own spread and share.
function colorModel(rgba, pick, weightOf, k) {
  const data = [];
  for (let i = 0; i < pick.length; i++) if (pick[i]) for (let r = weightOf(i); r > 0; r--) data.push(i * 4);
  if (!data.length) return [];
  let centers = Array.from({ length: k }, (_, c) => { const i = data[Math.floor((c + .5) / k * data.length)]; return [rgba[i], rgba[i + 1], rgba[i + 2]]; });
  // Start from well separated colors.
  const step = Math.max(1, Math.floor(data.length / 600));
  centers = [centers[0]];
  while (centers.length < k) {
    let far = data[0], best = -1;
    for (let j = 0; j < data.length; j += step) {
      const i = data[j];
      const d = Math.min(...centers.map(c => (rgba[i] - c[0]) ** 2 + (rgba[i + 1] - c[1]) ** 2 + (rgba[i + 2] - c[2]) ** 2));
      if (d > best) { best = d; far = i; }
    }
    centers.push([rgba[far], rgba[far + 1], rgba[far + 2]]);
  }
  let stats;
  for (let pass = 0; pass < 4; pass++) {
    stats = centers.map(() => [0, 0, 0, 0, 0]);
    for (let j = 0; j < data.length; j++) {
      const i = data[j], r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      let best = 1e9, at = 0;
      for (let c = 0; c < centers.length; c++) {
        const d = (r - centers[c][0]) ** 2 + (g - centers[c][1]) ** 2 + (b - centers[c][2]) ** 2;
        if (d < best) { best = d; at = c; }
      }
      const s = stats[at];
      s[0] += r; s[1] += g; s[2] += b; s[3]++; s[4] += best;
    }
    centers = stats.map((s, c) => s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : centers[c]);
  }
  return centers.map((c, i) => {
    const count = stats[i][3], spread = Math.max(90, stats[i][4] / Math.max(1, count) / 3);
    return count ? [c[0], c[1], c[2], 1 / (2 * spread), 1.5 * Math.log(spread) - Math.log(count / data.length)] : null;
  }).filter(Boolean);
}
function colorCost(model, r, g, b) {
  let best = 60;
  for (let c = 0; c < model.length; c++) {
    const m = model[c], d = (r - m[0]) ** 2 + (g - m[1]) ** 2 + (b - m[2]) ** 2, v = d * m[3] + m[4];
    if (v < best) best = v;
  }
  return best;
}

// rgba: pixels of a small copy. marks: 0 none, 1 keep, 2 remove. mode: 'bg' or 'part'.
function segment(rgba, w, h, marks, mode) {
  const n = w * h;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    gray[i] = (.299 * r + .587 * g + .114 * b) / 255;
  }
  // Starting guess for what is background and what is subject.
  let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
  if (mode === 'part') {
    x0 = w; y0 = h; x1 = 0; y1 = 0;
    for (let i = 0; i < n; i++) if (marks[i] === 1) { const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < x0) return new Float32Array(n);
    const gx = Math.round((x1 - x0) * .45 + w * .05), gy = Math.round((y1 - y0) * .45 + h * .05);
    x0 = Math.max(0, x0 - gx); x1 = Math.min(w - 1, x1 + gx); y0 = Math.max(0, y0 - gy); y1 = Math.min(h - 1, y1 + gy);
  }
  const outside = i => { const x = i % w, y = (i / w) | 0; return x < x0 || x > x1 || y < y0 || y > y1; };
  const edge = Math.max(2, Math.round(Math.min(w, h) * .04));
  let fg = new Uint8Array(n), bg = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i / w) | 0;
    const clear = rgba[i * 4 + 3] < 20;
    if (mode === 'part') {
      fg[i] = marks[i] === 1 ? 1 : 0;
      bg[i] = marks[i] === 2 || outside(i) || clear ? 1 : 0;
    } else {
      // Bottom edge is left out: people usually run off the bottom of a photo.
      bg[i] = marks[i] === 2 || clear || x < edge || x >= w - edge || y < edge ? 1 : 0;
      fg[i] = marks[i] === 1 || (!bg[i] && Math.hypot((x - w / 2) / (w * .2), (y - h * .55) / (h * .3)) < 1) ? 1 : 0;
    }
  }
  // Only let colors that do not also show up around the edges teach the subject model at first,
  // otherwise background caught inside the starting oval keeps itself alive.
  if (mode === 'bg') {
    const border = colorModel(rgba, bg, () => 1, 12);
    const cost = i => colorCost(border, rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    const seen = [];
    for (let i = 0; i < n; i += 3) if (bg[i]) seen.push(cost(i));
    seen.sort((a, b) => a - b);
    const limit = (seen[Math.floor(seen.length * .97)] ?? 0) + 2;
    const distinct = new Uint8Array(n);
    let count = 0, oval = 0;
    for (let i = 0; i < n; i++) if (fg[i]) { oval++; if (marks[i] === 1 || cost(i) > limit) { distinct[i] = 1; count++; } }
    if (count > oval * .08) fg = distinct;
  }
  let q = null;
  for (let pass = 0; pass < 5; pass++) {
    const front = colorModel(rgba, fg, i => marks[i] === 1 ? 4 : 1, 7);
    const back = colorModel(rgba, bg, i => marks[i] === 2 ? 4 : 1, 12);
    const p = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      let v = 1 / (1 + Math.exp(clamp((colorCost(front, r, g, b) - colorCost(back, r, g, b)) * .8, -30, 30)));
      if (mode === 'bg') {
        const x = i % w, y = (i / w) | 0;
        const centre = Math.exp(-(((x - w / 2) / (w * .5)) ** 2 + ((y - h * .55) / (h * .6)) ** 2));
        v = v * (.55 + .45 * centre) / (v * (.55 + .45 * centre) + (1 - v) * (1 - .45 * centre) + 1e-6);
      }
      if (marks[i] === 1) v = 1;
      if (marks[i] === 2 || rgba[i * 4 + 3] < 20 || (mode === 'part' && outside(i))) v = 0;
      p[i] = v;
    }
    q = guidedFilter(gray, p, w, h, Math.max(2, Math.round(Math.max(w, h) / 90)), .002);
    for (let i = 0; i < n; i++) {
      fg[i] = q[i] > .55 || marks[i] === 1 ? 1 : 0;
      bg[i] = q[i] < .45 || marks[i] === 2 ? 1 : 0;
    }
  }
  // Tidy up: drop specks, fill pinholes.
  const hard = new Uint8Array(n);
  for (let i = 0; i < n; i++) hard[i] = q[i] > .5 ? 1 : 0;
  const parts = blobs(hard, w, h, 1);
  const biggest = Math.max(1, ...parts.map(c => c.cells.length));
  for (const c of parts) {
    const keep = mode === 'part' ? c.cells.some(i => marks[i] === 1) : c.cells.length > biggest * .08 || c.cells.some(i => marks[i] === 1);
    if (!keep) c.cells.forEach(i => { q[i] = 0; });
  }
  for (const c of blobs(hard, w, h, 0)) {
    if (!c.border && c.cells.length < n * .004 && !c.cells.some(i => marks[i] === 2)) c.cells.forEach(i => { q[i] = 1; });
  }
  for (let i = 0; i < n; i++) { if (marks[i] === 1) q[i] = 1; if (marks[i] === 2) q[i] = 0; }
  return q;
}

// Turns the small probability map into a full size alpha mask with a crisp edge.
function maskCanvas(q, w, h, W, H) {
  const small = document.createElement('canvas');
  small.width = w; small.height = h;
  const data = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) data.data[i * 4 + 3] = q[i] * 255;
  small.getContext('2d').putImageData(data, 0, 0);
  const big = document.createElement('canvas');
  big.width = W; big.height = H;
  const g = big.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = smoothstep((d.data[i] / 255 - .34) / .32) * 255;
  g.putImageData(d, 0, 0);
  return big;
}

function smallCopy(img, max = 420) {
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(8, Math.round(img.naturalWidth * k)), h = Math.max(8, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  return { w, h, rgba: g.getImageData(0, 0, w, h).data };
}

function applyMask(img, mask, op = 'destination-in') {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = op;
  g.drawImage(mask, 0, 0);
  return c;
}

async function removeBackground(l) {
  const img = images[l.asset];
  const s = smallCopy(img);
  const q = segment(s.rgba, s.w, s.h, new Uint8Array(s.w * s.h), 'bg');
  const out = applyMask(img, maskCanvas(q, s.w, s.h, img.naturalWidth, img.naturalHeight));
  return addAsset(out.toDataURL());
}

// ---------- the dialog ----------
const mg = { layer: null, mode: 'bg', brush: 'keep', small: null, marks: null, q: null, k: 1, strokes: [] };
const magicCanvas = document.getElementById('magicCanvas');

function setMagicMode(mode) {
  mg.mode = mode;
  mg.marks.fill(0);
  mg.strokes = [];
  mg.brush = 'keep';
  document.getElementById('magicHelp').textContent = mode === 'bg'
    ? 'Background removed automatically. Paint green over anything that should stay, red over anything that should go.'
    : 'Scribble over the part you want (a head, an arm, a phone). It becomes its own layer.';
  runMagic();
}

function runMagic() {
  const { w, h, rgba } = mg.small;
  mg.q = mg.mode === 'bg' || mg.marks.includes(1) ? segment(rgba, w, h, mg.marks, mg.mode) : null;
  paintMagic();
}

function paintMagic() {
  const g = magicCanvas.getContext('2d'), W = magicCanvas.width, H = magicCanvas.height;
  const img = images[mg.layer.asset];
  g.clearRect(0, 0, W, H);
  g.drawImage(img, 0, 0, W, H);
  if (mg.q) {
    const mask = maskCanvas(mg.q, mg.small.w, mg.small.h, W, H);
    g.globalAlpha = .8;
    const dim = document.createElement('canvas');
    dim.width = W; dim.height = H;
    const d = dim.getContext('2d');
    d.fillStyle = '#0b0c10'; d.fillRect(0, 0, W, H);
    d.globalCompositeOperation = 'destination-out'; d.drawImage(mask, 0, 0);
    g.drawImage(dim, 0, 0);
    g.globalAlpha = 1;
  }
  g.lineCap = g.lineJoin = 'round';
  for (const s of mg.strokes) {
    g.strokeStyle = s.brush === 'keep' ? '#3ddc84aa' : '#ff4d7daa';
    g.lineWidth = s.size;
    g.beginPath();
    s.pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.lineTo(...s.pts[s.pts.length - 1]);
    g.stroke();
  }
  for (const b of ['keep', 'erase']) document.getElementById('magic-' + b).classList.toggle('on', mg.brush === b);
  for (const m of ['bg', 'part']) document.getElementById('magic-' + m).classList.toggle('on', mg.mode === m);
  document.getElementById('magicOk').disabled = !mg.q;
}

function openMagic() {
  const l = selected();
  if (!l || l.type !== 'image') return toast(l?.type === 'video' ? 'For video use "Remove background color" on the right.' : 'Select a picture first.');
  togglePlay(false);
  const img = images[l.asset];
  mg.layer = l;
  mg.small = smallCopy(img);
  mg.marks = new Uint8Array(mg.small.w * mg.small.h);
  mg.k = Math.min(innerWidth * .8 / img.naturalWidth, innerHeight * .56 / img.naturalHeight, 3);
  magicCanvas.width = Math.round(img.naturalWidth * mg.k);
  magicCanvas.height = Math.round(img.naturalHeight * mg.k);
  document.getElementById('magicDlg').showModal();
  setMagicMode('bg');
}

magicCanvas.onpointerdown = e => {
  const r = magicCanvas.getBoundingClientRect();
  const at = ev => [(ev.clientX - r.left) / r.width * magicCanvas.width, (ev.clientY - r.top) / r.height * magicCanvas.height];
  const size = +document.getElementById('magicSize').value;
  const stroke = { brush: e.button === 2 ? 'erase' : mg.brush, size, pts: [at(e)] };
  mg.strokes.push(stroke);
  paintMagic();
  drag(e, ev => { stroke.pts.push(at(ev)); paintMagic(); }, () => {
    const c = document.createElement('canvas');
    c.width = mg.small.w; c.height = mg.small.h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.scale(mg.small.w / magicCanvas.width, mg.small.h / magicCanvas.height);
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = size;
    g.beginPath();
    stroke.pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.lineTo(...stroke.pts[stroke.pts.length - 1]);
    g.stroke();
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < mg.marks.length; i++) if (d[i * 4 + 3] > 100) mg.marks[i] = stroke.brush === 'keep' ? 1 : 2;
    runMagic();
  });
};
magicCanvas.oncontextmenu = e => e.preventDefault();

async function applyMagic() {
  const l = mg.layer, img = images[l.asset];
  const mask = maskCanvas(mg.q, mg.small.w, mg.small.h, img.naturalWidth, img.naturalHeight);
  if (mg.mode === 'bg') {
    const id = await addAsset(applyMask(img, mask).toDataURL());
    commit();
    l.asset = id;
  } else {
    // Cut the grabbed part out to its own tightly cropped layer.
    const part = applyMask(img, mask);
    const d = part.getContext('2d').getImageData(0, 0, part.width, part.height).data;
    let x0 = part.width, y0 = part.height, x1 = 0, y1 = 0;
    for (let y = 0; y < part.height; y++) for (let x = 0; x < part.width; x++) {
      if (d[(y * part.width + x) * 4 + 3] < 20) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (x1 - x0 < 4 || y1 - y0 < 4) return toast('Nothing was picked up. Scribble over the part again.');
    const crop = document.createElement('canvas');
    crop.width = x1 - x0 + 1; crop.height = y1 - y0 + 1;
    crop.getContext('2d').drawImage(part, -x0, -y0);
    const leave = document.getElementById('magicLeave').value;
    const partId = await addAsset(crop.toDataURL());
    const restId = leave === 'keep' ? null : await addAsset(leaveBehind(img, mask, leave, 10 * Math.max(img.naturalWidth, img.naturalHeight) / 600).toDataURL());
    commit();
    addPiece(l, partId, x0, y0, crop.width, crop.height);
    if (restId) l.asset = restId;
  }
  document.getElementById('magicDlg').close();
  refresh();
  scheduleSave();
}

for (const mode of ['bg', 'part']) document.getElementById('magic-' + mode).onclick = () => setMagicMode(mode);
for (const b of ['keep', 'erase']) document.getElementById('magic-' + b).onclick = () => { mg.brush = b; paintMagic(); };
document.getElementById('magicReset').onclick = () => setMagicMode(mg.mode);
document.getElementById('magicCancel').onclick = () => document.getElementById('magicDlg').close();
document.getElementById('magicOk').onclick = applyMagic;

// ---------- one click ----------
async function autoHeadbop() {
  const l = selected();
  if (!l || l.type !== 'image') return toast('Select a picture first.');
  togglePlay(false);
  toast('Working...');
  await new Promise(r => setTimeout(r, 30));
  let asset = l.asset;
  if (alphaMask(images[asset]).fill > .97) {
    asset = await removeBackground(l);
    // If almost nothing survived, the guess was wrong: keep the original picture.
    if (alphaMask(images[asset]).fill < .03) asset = l.asset;
  }
  commit();
  l.asset = asset;
  l.rig = [autoHead(images[asset])];
  l.behaviors = l.behaviors.filter(b => b.type !== 'headbop');
  refresh();
  scheduleSave();
  togglePlay(true);
  toast('Done. If the neck is off, press Joints and drag the dots. Ctrl+Z undoes it.');
}
