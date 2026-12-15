// App state, undo, playback, files and project-level actions.
const $ = id => document.getElementById(id);

const app = {
  p: newProject(),
  sel: null,          // layer id
  key: null,          // { layer, t } of the selected keyframe column
  t: 0,
  playing: false,
  pxPerSec: 120,
  undo: [], redo: [],
  audioBuffer: null,
  peaks: null,
};

const selected = () => app.p.layers.find(l => l.id === app.sel) || null;
const snapT = t => Math.round(t * app.p.fps) / app.p.fps;

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 3200);
}

// ---------- undo ----------
const snapshot = () => JSON.stringify(app.p);
function commit() {
  const s = snapshot();
  if (app.undo[app.undo.length - 1] !== s) app.undo.push(s);
  if (app.undo.length > 200) app.undo.shift();
  app.redo.length = 0;
  scheduleSave();
}
function step(from, to) {
  const now = snapshot();
  let s = from.pop();
  while (s === now) s = from.pop();
  if (!s) return;
  to.push(now);
  app.p = JSON.parse(s);
  ensureAudio();
  refresh();
  scheduleSave();
}

// ---------- refresh ----------
function refresh() {
  if (!selected()) app.sel = null;
  $('projName').value = app.p.name;
  buildTimeline();
  buildInspector();
  draw();
}

function setTime(t) {
  app.t = clamp(t, 0, app.p.dur);
  if (app.playing) restartAudio();
  updatePlayhead();
  syncInspector();
  draw();
}

// ---------- playback ----------
let audioCtx = null, audioNodes = [], playFrom = 0, playClock = 0;

function stopAudio() {
  for (const n of audioNodes) try { n.stop(); } catch { }
  audioNodes = [];
}
function restartAudio() {
  stopAudio();
  playFrom = app.t;
  playClock = performance.now();
  if (hasSound(app.p)) {
    audioCtx ||= new AudioContext();
    audioCtx.resume();
    audioNodes = scheduleAudio(audioCtx, app.p, app.t);
  }
}
function togglePlay(force) {
  const want = force ?? !app.playing;
  if (want === app.playing) return;
  app.playing = want;
  $('bPlay').textContent = want ? '❚❚' : '▶';
  if (want) {
    if (app.t >= app.p.dur - 1 / app.p.fps) app.t = 0;
    restartAudio();
    requestAnimationFrame(tick);
  } else {
    stopAudio();
    app.t = snapT(app.t);
    updatePlayhead();
    syncInspector();
    draw();
  }
}
function tick(now) {
  if (!app.playing) return;
  let t = playFrom + Math.max(0, now - playClock) / 1000;
  if (t >= app.p.dur) {
    if (!$('loop').checked) { app.t = app.p.dur; togglePlay(false); return; }
    app.t = 0;
    restartAudio();
    t = 0;
  }
  app.t = t;
  updatePlayhead();
  draw();
  requestAnimationFrame(tick);
}

// ---------- audio ----------
async function ensureAudio() {
  audioCtx ||= new AudioContext();
  await Promise.all(app.p.layers.filter(l => l.type === 'video').map(l => decodeAsset(audioCtx, l.asset)));
  const a = app.p.audio;
  app.audioBuffer = a ? await decodeAsset(audioCtx, a.asset) : null;
  app.peaks = null;
  if (app.audioBuffer) {
    const data = app.audioBuffer.getChannelData(0), per = Math.floor(app.audioBuffer.sampleRate / 100);
    app.peaks = new Float32Array(Math.ceil(data.length / per));
    for (let i = 0; i < data.length; i++) {
      const j = (i / per) | 0, v = Math.abs(data[i]);
      if (v > app.peaks[j]) app.peaks[j] = v;
    }
  }
  drawRuler();
}

// Tempo guess: autocorrelate the rises in loudness.
function detectBpm(buffer) {
  const data = buffer.getChannelData(0), hop = 512, fr = buffer.sampleRate / hop;
  const n = Math.min(Math.floor(data.length / hop), Math.floor(fr * 60));
  const onset = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) e += data[j] * data[j];
    e = Math.sqrt(e / hop);
    onset[i] = Math.max(0, e - prev);
    prev = e;
  }
  const at = lag => {
    const a = Math.floor(lag), f = lag - a;
    let s = 0;
    for (let i = 0; i + a + 1 < n; i++) s += onset[i] * (onset[i + a] * (1 - f) + onset[i + a + 1] * f);
    return s / Math.max(1, n - a - 1);
  };
  let best = 0, bpm = app.p.bpm;
  for (let c = 70; c <= 190; c += .5) {
    const lag = fr * 60 / c;
    const score = (at(lag) + .5 * at(lag * 2) + .25 * at(lag * 4)) * (1 - Math.abs(Math.log2(c / 128)) * .25);
    if (score > best) { best = score; bpm = c; }
  }
  return Math.round(bpm);
}

const readDataUrl = file => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = rej;
  r.readAsDataURL(file);
});

async function importMusic(file) {
  const id = uid();
  assets[id] = file.slice(0, file.size, file.type || 'audio/mpeg');
  audioCtx ||= new AudioContext();
  const buffer = await decodeAsset(audioCtx, id);
  if (!buffer) { delete assets[id]; return toast('Could not read the sound in that file.'); }
  commit();
  app.p.audio = { asset: id, name: file.name, start: 0, volume: 100 };
  app.p.bpm = detectBpm(buffer);
  app.sel = null;
  await ensureAudio();
  refresh();
  scheduleSave();
  toast(`Music added. Guessed ${app.p.bpm} BPM, adjust it on the right if the hits feel off.`);
}

// ---------- layers ----------
function addLayer(l) {
  commit();
  l.end = app.p.dur;
  app.p.layers.push(l);
  app.sel = l.id;
  app.key = null;
  refresh();
  scheduleSave();
  return l;
}

const centered = l => { l.props.x.v = app.p.w / 2; l.props.y.v = app.p.h / 2; return l; };

async function importImage(file) {
  const asset = await addAsset(await readDataUrl(file));
  const l = centered(newLayer('image', { asset, name: (file.name || 'pasted').replace(/\.\w+$/, '') }));
  const [w, h] = layerSize(l);
  l.props.scale.v = Math.round(Math.min(app.p.w * .8 / w, app.p.h * .7 / h) * 100);
  addLayer(l);
}

function importFiles(files) {
  for (const f of files) {
    if (f.type.startsWith('image/')) importImage(f);
    else if (f.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(f.name)) importVideo(f);
    else if (f.type.startsWith('audio/')) importMusic(f);
    else if (/\.(tween|json)$/i.test(f.name)) openProject(f);
  }
}

function deleteSelection() {
  const l = selected();
  if (app.key && l && app.key.layer === l.id) {
    commit();
    for (const p of animProps(l)) p.keys = p.keys.filter(x => Math.abs(x.t - app.key.t) > 1e-4);
    app.key = null;
  } else if (l) {
    commit();
    app.p.layers = app.p.layers.filter(x => x !== l);
    app.sel = null;
  } else return;
  refresh();
  scheduleSave();
}

function duplicate() {
  const l = selected();
  if (!l) return;
  const c = JSON.parse(JSON.stringify(l));
  c.id = uid();
  c.name = l.name + ' copy';
  commit();
  app.p.layers.splice(app.p.layers.indexOf(l) + 1, 0, c);
  app.sel = c.id;
  refresh();
  scheduleSave();
}

function splitLayer() {
  const l = selected(), t = snapT(app.t);
  if (!l || t <= l.start || t >= l.end) return toast('Put the playhead inside the selected layer first.');
  commit();
  const c = JSON.parse(JSON.stringify(l));
  c.id = uid();
  c.start = l.end = t;
  if (l.type === 'video') c.trim = l.trim + (t - l.start) * l.speed;
  app.p.layers.splice(app.p.layers.indexOf(l) + 1, 0, c);
  app.sel = c.id;
  refresh();
  scheduleSave();
}

function setDuration(d) {
  d = clamp(d || 1, .5, 180);
  for (const l of app.p.layers) {
    if (l.end >= app.p.dur - 1e-3) l.end = d;
    l.end = Math.min(l.end, d);
    l.start = Math.min(l.start, d - .1);
  }
  app.p.dur = d;
  app.t = Math.min(app.t, d);
}

// ---------- project files ----------
const usedAssets = p => [...new Set([...p.layers.map(l => l.asset), p.audio?.asset].filter(Boolean))];

async function serialize() {
  const used = {};
  for (const id of usedAssets(app.p)) used[id] = typeof assets[id] === 'string' ? assets[id] : await readDataUrl(assets[id]);
  return JSON.stringify({ app: 'tweenware', version: 2, project: app.p, assets: used });
}

async function openData(project, found) {
  for (const [id, a] of Object.entries(found)) {
    // Sound and video are kept as binary; pictures stay as data URLs.
    assets[id] = typeof a === 'string' && !a.startsWith('data:image') ? await (await fetch(a)).blob() : a;
  }
  app.p = Object.assign(newProject(), project);
  await Promise.all(app.p.layers.filter(l => l.type === 'image').map(l => loadImage(l.asset)));
  app.sel = app.key = null;
  app.undo.length = app.redo.length = 0;
  app.t = 0;
  await ensureAudio();
  refresh();
}

async function loadData(text) {
  const d = JSON.parse(text);
  if (d.app !== 'tweenware') throw new Error('not a Tweenware project');
  await openData(d.project, d.assets);
}

async function openProject(file) {
  togglePlay(false);
  try { await loadData(await file.text()); scheduleSave(); }
  catch { toast('That file is not a Tweenware project.'); }
}

// Ask where to save; falls back to a normal download.
async function pickSave(name, description, accept) {
  if (window.showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({ suggestedName: name, types: [{ description, accept }] });
      return async blob => { const w = await handle.createWritable(); await w.write(blob); await w.close(); };
    } catch (e) {
      if (e.name === 'AbortError') return null;
    }
  }
  return async blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };
}

const fileName = ext => (app.p.name.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'tweenware') + ext;

async function saveProject() {
  const write = await pickSave(fileName('.tween'), 'Tweenware project', { 'application/json': ['.tween'] });
  if (!write) return;
  await write(new Blob([await serialize()], { type: 'application/json' }));
  toast('Project saved.');
}

async function savePng() {
  const write = await pickSave(fileName('.png'), 'PNG image', { 'image/png': ['.png'] });
  if (!write) return;
  const c = document.createElement('canvas');
  c.width = app.p.w; c.height = app.p.h;
  await prepareVideos(app.p, app.t);
  renderFrame(c, app.p, app.t);
  await write(await new Promise(r => c.toBlob(r, 'image/png')));
  toast('Frame saved.');
}

async function doExport() {
  togglePlay(false);
  const write = await pickSave(fileName('.mp4'), 'MP4 video', { 'video/mp4': ['.mp4'] });
  if (!write) return;
  const abort = new AbortController();
  const dlg = $('expDlg');
  $('expCancel').onclick = () => abort.abort();
  dlg.oncancel = () => abort.abort();
  $('expBar').value = 0;
  dlg.showModal();
  exporting = true;
  try {
    const blob = await exportMp4(app.p, (v, msg) => { $('expBar').value = v; $('expText').textContent = msg; }, abort.signal);
    if (blob) {
      await write(blob);
      toast(blob.audioSkipped ? 'Video saved, but this browser could not encode the sound.' : 'Video saved.');
    }
  } catch (e) {
    console.error(e);
    toast('Export failed: ' + e.message);
  }
  exporting = false;
  dlg.close();
  draw();
}

// ---------- autosave ----------
const idb = new Promise(res => {
  const r = indexedDB.open('tweenware', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('s');
  r.onsuccess = () => res(r.result);
  r.onerror = () => res(null);
});
const request = r => new Promise(res => { r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); });
const stored = new Set();     // asset ids already written, so big videos are only saved once
let saveTimer = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const db = await idb;
    if (!db) return;
    const store = db.transaction('s', 'readwrite').objectStore('s');
    for (const id of usedAssets(app.p)) if (!stored.has(id)) { store.put(assets[id], 'a:' + id); stored.add(id); }
    store.put(JSON.stringify(app.p), 'project');
  }, 700);
}
async function loadAutosave() {
  const db = await idb;
  if (!db) return false;
  const get = key => request(db.transaction('s').objectStore('s').get(key));
  try {
    const text = await get('project');
    if (!text) {
      const old = await get('autosave');      // saved by the first version
      if (!old) return false;
      await loadData(old);
      return true;
    }
    const project = JSON.parse(text), found = {};
    for (const id of usedAssets(project)) { found[id] = await get('a:' + id); if (!found[id]) return false; stored.add(id); }
    // Forget files no layer uses any more.
    const keys = await request(db.transaction('s').objectStore('s').getAllKeys());
    const store = db.transaction('s', 'readwrite').objectStore('s');
    for (const k of keys) if (k.startsWith('a:') && !found[k.slice(2)]) store.delete(k);
    await openData(project, found);
    return true;
  } catch (e) { console.error(e); return false; }
}
