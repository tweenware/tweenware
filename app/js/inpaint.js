// Lasso cutting: smooth outline, soft edges, and a blurred fill left where the piece used to be.
const mkCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const dims = s => [s.naturalWidth || s.width, s.naturalHeight || s.height];

// Thins out a shaky hand-drawn outline, then rounds its corners.
function smoothPath(pts, smooth, ref) {
  const gap = 1 + smooth * ref / 600 * .15;
  let out = [pts[0]];
  for (const p of pts) { const q = out[out.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= gap) out.push(p); }
  if (out.length < 4) return pts;
  for (let r = 0; r < Math.round(smooth / 25); r++) {
    const next = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i], b = out[(i + 1) % out.length];
      next.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    out = next;
  }
  return out;
}

function tracePath(g, pts) {
  g.beginPath();
  pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.closePath();
}

// Soft-edged mask of the outline: alpha is the mask.
function lassoMask(W, H, pts, feather) {
  const c = mkCanvas(W, H), g = c.getContext('2d');
  if (feather > .3) g.filter = `blur(${feather}px)`;
  g.fillStyle = '#000';
  tracePath(g, pts);
  g.fill();
  return c;
}

// Fills the masked area with a smooth blur of whatever surrounds it (push-pull diffusion).
function blurredFill(src, mask, blur) {
  const [W, H] = dims(src), k = Math.min(1, 256 / Math.max(W, H)), w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));
  const grab = s => { const c = mkCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(s, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
  const px = grab(src), mk = grab(mask);
  let level = { w, h, col: new Float32Array(w * h * 3), c: new Float32Array(w * h) };
  for (let i = 0; i < w * h; i++) {
    const known = mk[i * 4 + 3] > 8 ? 0 : px[i * 4 + 3] / 255;
    level.c[i] = known;
    for (let j = 0; j < 3; j++) level.col[i * 3 + j] = px[i * 4 + j] / 255 * known;
  }
  const levels = [level];
  while (level.w > 1 || level.h > 1) {
    const nw = Math.ceil(level.w / 2), nh = Math.ceil(level.h / 2), next = { w: nw, h: nh, col: new Float32Array(nw * nh * 3), c: new Float32Array(nw * nh) };
    for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) {
      const i = y * level.w + x, o = (y >> 1) * nw + (x >> 1);
      next.c[o] += level.c[i] / 4;
      for (let j = 0; j < 3; j++) next.col[o * 3 + j] += level.col[i * 3 + j] / 4;
    }
    levels.push(level = next);
  }
  // Coarse to fine: each level keeps what it knows and takes the rest from the level above.
  let result = null;
  for (let L = levels.length - 1; L >= 0; L--) {
    const lv = levels[L], out = new Float32Array(lv.w * lv.h * 3);
    for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) {
      const i = y * lv.w + x;
      for (let j = 0; j < 3; j++) {
        let up = .5;
        if (result) {
          const up_ = levels[L + 1], fx = clamp((x + .5) / 2 - .5, 0, up_.w - 1), fy = clamp((y + .5) / 2 - .5, 0, up_.h - 1);
          const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(up_.w - 1, x0 + 1), y1 = Math.min(up_.h - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
          const at = (xx, yy) => result[(yy * up_.w + xx) * 3 + j];
          up = (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
        } else if (lv.c[i] > 1e-6) up = lv.col[i * 3 + j] / lv.c[i];
        out[i * 3 + j] = lv.col[i * 3 + j] + (1 - lv.c[i]) * up;
      }
    }
    result = out;
  }
  const small = mkCanvas(w, h), sg = small.getContext('2d'), data = sg.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { for (let j = 0; j < 3; j++) data.data[i * 4 + j] = clamp(result[i * 3 + j], 0, 1) * 255; data.data[i * 4 + 3] = 255; }
  sg.putImageData(data, 0, 0);
  const out = mkCanvas(W, H), g = out.getContext('2d'), pad = blur * 2;
  g.imageSmoothingQuality = 'high';
  if (blur > .3) g.filter = `blur(${blur}px)`;
  g.drawImage(small, -pad, -pad, W + pad * 2, H + pad * 2);
  return out;
}

// The picture as it stays behind once a piece is taken: a hole, a blurred fill, or untouched.
function leaveBehind(src, mask, mode, blur) {
  const [W, H] = dims(src), out = mkCanvas(W, H), g = out.getContext('2d');
  g.drawImage(src, 0, 0);
  if (mode === 'keep') return out;
  if (mode === 'hole') { g.globalCompositeOperation = 'destination-out'; g.drawImage(mask, 0, 0); return out; }
  const fill = blurredFill(src, mask, blur), fg = fill.getContext('2d');
  // Only where the picture really had pixels, and only inside the cut.
  fg.globalCompositeOperation = 'destination-in';
  fg.drawImage(mask, 0, 0);
  fg.drawImage(src, 0, 0);
  g.drawImage(fill, 0, 0);
  return out;
}

// The cut piece itself, cropped tight. Returns the canvas and where it sat in the original.
function takePiece(src, mask, pts, feather) {
  const [W, H] = dims(src), m = feather * 2 + 2;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.max(0, Math.floor(Math.min(...xs) - m)), y = Math.max(0, Math.floor(Math.min(...ys) - m));
  const w = Math.min(W, Math.ceil(Math.max(...xs) + m)) - x, h = Math.min(H, Math.ceil(Math.max(...ys) + m)) - y;
  const c = mkCanvas(w, h), g = c.getContext('2d');
  g.drawImage(src, -x, -y);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(mask, -x, -y);
  return { canvas: c, x, y, w, h };
}
