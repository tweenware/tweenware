// Draws a project at time t. Preview and export both go through here.
const assets = {};            // id -> data URL (immutable, shared by undo snapshots)
const images = {};            // id -> HTMLImageElement

function loadImage(id) {
  if (images[id]) return images[id].ready;
  const img = new Image();
  images[id] = img;
  img.ready = new Promise(res => { img.onload = img.onerror = () => res(img); });
  img.src = assets[id];
  return img.ready;
}

function addAsset(dataUrl) {
  const id = uid();
  assets[id] = dataUrl;
  return loadImage(id).then(() => id);
}

const measureCtx = document.createElement('canvas').getContext('2d');

function fontOf(l) { return `${l.weight || 900} ${l.size}px ${l.font || 'Impact'}, sans-serif`; }

function layerSize(l) {
  if (l.type === 'image') {
    const img = images[l.asset];
    return img && img.naturalWidth ? [img.naturalWidth, img.naturalHeight] : [1, 1];
  }
  if (l.type === 'video') return [l.vw, l.vh];
  if (l.type === 'text') {
    measureCtx.font = fontOf(l);
    const lines = l.text.split('\n');
    const w = Math.max(1, ...lines.map(s => measureCtx.measureText(s).width));
    return [w + l.strokeW * 2, lines.length * l.size * 1.15 + l.strokeW * 2];
  }
  return [l.w, l.h];
}

// Project-space transform of a layer at time t (x/y is where the pivot lands).
function layerState(p, l, t) {
  const v = {};
  for (const [k] of PROPS) v[k] = evalProp(l.props[k], t);
  const b = behaviorState(l.behaviors, t, p.bpm, p.offset, l.start, l.end);
  const s = v.scale / 100 * b.s;
  return {
    x: v.x + b.dx, y: v.y + b.dy, rot: v.rot + b.rot,
    sx: s * v.sx / 100 * b.sx, sy: s * v.sy / 100 * b.sy,
    alpha: clamp(v.opacity / 100, 0, 1) * b.alpha, bright: b.bright, hue: b.hue, echo: b.echo, invert: b.invert, blur: b.blur,
  };
}

// The picture behind an image or video layer, or null while it is still loading.
function layerSource(l) {
  if (l.type === 'video') { const v = videoFor(l); return v.readyState >= 2 ? v : null; }
  const img = images[l.asset];
  return img && img.naturalWidth ? img : null;
}

const activeAt = (l, t) => l.visible && t >= l.start - 1e-6 && t < l.end - 1e-6;

function drawLayer(ctx, p, l, t, ghost = 1) {
  const st = layerState(p, l, t);
  // Echo: faded copies of where the layer was a moment ago, drawn underneath.
  if (ghost === 1 && st.echo > 0) for (let i = 4; i > 0; i--) drawLayer(ctx, p, l, Math.max(l.start, t - i * .07), st.echo * (.55 - i * .1));
  const [w, h] = layerSize(l);
  ctx.save();
  ctx.translate(st.x, st.y);
  ctx.rotate(st.rot * Math.PI / 180);
  ctx.scale(st.sx, st.sy);
  ctx.translate(-l.px * w, -l.py * h);
  ctx.globalAlpha = clamp(st.alpha * ghost, 0, 1);
  if (st.bright !== 1 || st.hue || st.invert || st.blur > .3) ctx.filter = `brightness(${st.bright}) hue-rotate(${st.hue}deg) invert(${st.invert}) blur(${st.blur * ctx.canvas.width / p.w}px)`;
  if (l.type === 'image' || l.type === 'video') {
    const src = layerSource(l);
    if (src && (l.rig?.length || l.key)) {
      const { canvas, pad } = warpLayer(p, l, t, src, w, h);
      ctx.drawImage(canvas, -pad, -pad, w + pad * 2, h + pad * 2);
    } else if (src) ctx.drawImage(src, 0, 0, w, h);
  } else if (l.type === 'text') {
    ctx.font = fontOf(l);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    l.text.split('\n').forEach((line, i) => {
      const y = l.strokeW + l.size * 1.15 * (i + .5);
      if (l.strokeW > 0) { ctx.strokeStyle = l.stroke; ctx.lineWidth = l.strokeW * 2; ctx.strokeText(line, w / 2, y); }
      ctx.fillStyle = l.color;
      ctx.fillText(line, w / 2, y);
    });
  } else {
    ctx.fillStyle = l.color;
    ctx.beginPath();
    if (l.shape === 'ellipse') ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else ctx.roundRect(0, 0, w, h, Math.min(l.radius || 0, w / 2, h / 2));
    ctx.fill();
  }
  ctx.restore();
}

// One sharp frame into a canvas that is `k` times project size.
function drawSharp(ctx, p, t, k) {
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, p.w, p.h);
  const cam = behaviorState(p.camera, t, p.bpm, p.offset, 0, p.dur);
  ctx.save();
  ctx.translate(p.w / 2 + cam.dx, p.h / 2 + cam.dy);
  ctx.rotate(cam.rot * Math.PI / 180);
  ctx.scale(cam.s * cam.sx, cam.s * cam.sy);
  ctx.translate(-p.w / 2, -p.h / 2);
  for (const l of p.layers) if (l.type !== 'audio' && activeAt(l, t)) drawLayer(ctx, p, l, t);
  ctx.restore();
  screenEffects(ctx, cam, t);
  if (cam.bright > 1.01) {
    ctx.fillStyle = `rgba(255,255,255,${clamp((cam.bright - 1) * .5, 0, .85)})`;
    ctx.fillRect(0, 0, p.w, p.h);
  }
}

const blurCanvas = document.createElement('canvas');

// Frame with optional motion blur (average of sub-frames over a 180 degree shutter).
function renderFrame(canvas, p, t, samples = p.blur ? 8 : 1) {
  const ctx = canvas.getContext('2d');
  const k = canvas.width / p.w;
  if (samples <= 1) return drawSharp(ctx, p, t, k);
  blurCanvas.width = canvas.width;
  blurCanvas.height = canvas.height;
  const sub = blurCanvas.getContext('2d');
  for (let i = 0; i < samples; i++) {
    drawSharp(sub, p, t + (i / samples) * .5 / p.fps, k);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1 / (i + 1);
    ctx.drawImage(blurCanvas, 0, 0);
  }
  ctx.globalAlpha = 1;
}
