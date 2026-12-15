// Imported video/audio files, video layers and the one audio scheduler used by preview and export.
const objectUrls = {};
function assetUrl(id) {
  const a = assets[id];
  if (typeof a === 'string') return a;
  return objectUrls[id] ||= URL.createObjectURL(a);
}
const assetBlob = id => typeof assets[id] === 'string' ? fetch(assets[id]).then(r => r.blob()) : Promise.resolve(assets[id]);

const videoEls = {};      // layer id -> <video> (each layer needs its own playhead)
let exporting = false;

function videoFor(l) {
  let v = videoEls[l.id];
  if (v && v.assetId === l.asset) return v;
  v = document.createElement('video');
  v.assetId = l.asset;
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  v.onseeked = v.onloadeddata = () => { if (!exporting && !app.playing) draw(); };
  v.src = assetUrl(l.asset);
  return videoEls[l.id] = v;
}

// Where inside the file the layer is at project time t.
function videoTime(l, t) {
  const local = (t - l.start) * l.speed + l.trim;
  if (l.loop) return ((local % l.vdur) + l.vdur) % l.vdur;
  return clamp(local, 0, Math.max(0, l.vdur - .001));
}

function syncVideos(p, t, playing) {
  for (const l of p.layers) {
    if (l.type !== 'video') continue;
    const v = videoFor(l);
    if (!activeAt(l, t)) { v.pause(); continue; }
    const want = videoTime(l, t);
    if (playing && (l.loop || (t - l.start) * l.speed + l.trim < l.vdur)) {
      v.playbackRate = l.speed;
      if (Math.abs(v.currentTime - want) > .2) v.currentTime = want;
      if (v.paused) v.play().catch(() => { });
    } else {
      v.pause();
      if (Math.abs(v.currentTime - want) > .015 && !v.seeking) v.currentTime = want + .001;
    }
  }
}

// Export: land every video exactly on the frame before drawing it.
async function prepareVideos(p, t) {
  await Promise.all(p.layers.filter(l => l.type === 'video' && activeAt(l, t)).map(async l => {
    const v = videoFor(l);
    v.pause();
    if (v.readyState < 2) await new Promise((res, rej) => { v.addEventListener('loadeddata', res, { once: true }); v.addEventListener('error', rej, { once: true }); });
    const want = videoTime(l, t) + .001;
    if (Math.abs(v.currentTime - want) < .002 && !v.seeking) return;
    await new Promise(res => {
      const done = () => { clearTimeout(timer); v.removeEventListener('seeked', done); res(); };
      const timer = setTimeout(done, 3000);
      v.addEventListener('seeked', done);
      v.currentTime = want;
    });
  }));
}

// ---------- sound ----------
const audioCache = {};    // asset id -> AudioBuffer, or null when the file has no sound

async function decodeAsset(ctx, id) {
  if (id in audioCache) return audioCache[id];
  try { audioCache[id] = await ctx.decodeAudioData(await (await assetBlob(id)).arrayBuffer()); }
  catch { audioCache[id] = null; }
  return audioCache[id];
}

const soundingLayers = p => p.layers.filter(l => l.type === 'video' && l.visible && l.volume > 0 && audioCache[l.asset]);

function hasSound(p) { return (p.audio && audioCache[p.audio.asset]) || soundingLayers(p).length > 0; }

// Queue everything audible from project time `from` into an audio context.
function scheduleAudio(ctx, p, from) {
  const nodes = [];
  const make = (buffer, volume) => {
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = buffer;
    gain.gain.value = volume / 100;
    src.connect(gain).connect(ctx.destination);
    nodes.push(src);
    return src;
  };
  const t0 = ctx.currentTime;
  if (p.audio && audioCache[p.audio.asset]) {
    const buf = audioCache[p.audio.asset], at = from + (p.audio.start || 0);
    if (at < buf.duration) make(buf, p.audio.volume).start(t0, at);
  }
  for (const l of soundingLayers(p)) {
    if (l.end <= from) continue;
    const buf = audioCache[l.asset], begin = Math.max(from, l.start);
    let offset = (begin - l.start) * l.speed + l.trim;
    if (!l.loop && offset >= buf.duration) continue;
    const src = make(buf, l.volume);
    src.playbackRate.value = l.speed;
    src.loop = l.loop;
    src.start(t0 + begin - from, offset % buf.duration);
    src.stop(t0 + l.end - from);
  }
  return nodes;
}

async function importVideo(file) {
  const asset = uid();
  assets[asset] = file.slice(0, file.size, file.type || 'video/mp4');
  const probe = document.createElement('video');
  probe.muted = true;
  probe.src = assetUrl(asset);
  const ok = await new Promise(res => { probe.onloadedmetadata = () => res(true); probe.onerror = () => res(false); });
  if (!ok || !probe.videoWidth) { delete assets[asset]; return toast('Could not play that video. MP4 (H.264) and WebM work best.'); }
  audioCtx ||= new AudioContext();
  await decodeAsset(audioCtx, asset);
  const vdur = isFinite(probe.duration) ? probe.duration : app.p.dur;
  const l = centered(newLayer('video', {
    asset, name: (file.name || 'video').replace(/\.\w+$/, ''),
    vw: probe.videoWidth, vh: probe.videoHeight, vdur, trim: 0, speed: 1, loop: false, volume: 100,
  }));
  l.props.scale.v = Math.round(Math.min(app.p.w / l.vw, app.p.h / l.vh) * 100);
  const first = !app.p.layers.length && !app.p.audio;
  commit();
  if (first) setDuration(Math.min(60, Math.round(vdur * 10) / 10));
  l.end = first ? app.p.dur : Math.min(app.p.dur, vdur);
  app.p.layers.push(l);
  app.sel = l.id;
  app.key = null;
  refresh();
  scheduleSave();
  toast(vdur > app.p.dur + .1 ? 'Video added. Make the project longer to see all of it.' : 'Video added.');
}
