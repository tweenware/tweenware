// Sound: every song or effect is a timeline clip. Preview and export share the same scheduler.
const audioCache = {};    // asset id -> AudioBuffer, or null when the file has no sound

async function decodeAsset(ctx, id) {
  if (id in audioCache) return audioCache[id];
  try { audioCache[id] = await ctx.decodeAudioData(await (await assetBlob(id)).arrayBuffer()); }
  catch { audioCache[id] = null; }
  return audioCache[id];
}

const newSound = () => ({ gain: { v: 100, keys: [] }, fadeIn: 0, fadeOut: 0, bass: 0, drive: 0, reverb: 0 });

function newAudioLayer(asset, name, adur, extra) {
  return newLayer('audio', { asset, name, adur, trim: 0, speed: 1, loop: false, ...newSound(), ...extra });
}

// Projects from earlier versions had one fixed music track and a plain volume number on videos.
function upgradeSound(p) {
  for (const l of p.layers) {
    if (l.type === 'video' && !l.gain) {
      Object.assign(l, newSound());
      l.gain.v = l.volume ?? 100;
      delete l.volume;
    }
  }
  if (p.audio) {
    const a = p.audio;
    const l = newAudioLayer(a.asset, a.name, 600, { trim: a.start || 0, end: p.dur, beat: true });
    l.gain.v = a.volume;
    p.layers.unshift(l);
  }
  delete p.audio;
  p.master ??= 100;
}

const soundingLayers = p => p.layers.filter(l => (l.type === 'audio' || l.type === 'video') && l.visible && audioCache[l.asset]);
const hasSound = p => p.master > 0 && soundingLayers(p).length > 0;

// Loudness of a clip at project time t: its volume (maybe keyframed) times the fades.
function gainAt(l, t) {
  let g = Math.max(0, evalProp(l.gain, t)) / 100;
  if (l.fadeIn > 0) g *= clamp((t - l.start) / l.fadeIn, 0, 1);
  if (l.fadeOut > 0) g *= clamp((l.end - t) / l.fadeOut, 0, 1);
  return g;
}

const impulses = new WeakMap();
function impulse(ctx) {
  if (!impulses.has(ctx)) {
    const len = Math.floor(ctx.sampleRate * 2.2), buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = noise(i + c * 7919) * Math.pow(1 - i / len, 3);
    }
    impulses.set(ctx, buf);
  }
  return impulses.get(ctx);
}

// Distortion shape: more drive pushes the sound harder into clipping, and past 30% it also
// crushes it into fewer and fewer steps for the "deep fried" sound.
function driveCurve(drive) {
  const k = clamp(drive / 100, 0, 1), push = 1 + 45 * k * k, mix = Math.min(1, k * 3);
  const steps = k > .3 ? Math.pow(2, 9 - (k - .3) / .7 * 7.5) : 0;
  return Float32Array.from({ length: 8193 }, (_, i) => {
    const x = i / 4096 - 1;
    let y = x * (1 - mix) + Math.tanh(x * push) * mix;
    if (steps) y = Math.round(y * steps) / steps;
    return y * (1 - .55 * mix);    // distorted sound is much louder, so turn it down to match
  });
}

// Queue everything audible from project time `from`. Returns a function that silences it.
function scheduleAudio(ctx, p, from) {
  const sources = [];
  const master = ctx.createGain();
  master.gain.value = p.master / 100;
  const layers = soundingLayers(p);
  if (layers.some(l => l.bass > 0 || l.drive > 0 || l.reverb > 0)) {
    // Effects can push the mix past full volume; a limiter keeps it from crackling.
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -3; limit.knee.value = 0; limit.ratio.value = 20;
    limit.attack.value = .003; limit.release.value = .15;
    master.connect(limit).connect(ctx.destination);
  } else master.connect(ctx.destination);
  const t0 = ctx.currentTime;
  for (const l of layers) {
    if (l.end <= from) continue;
    const buf = audioCache[l.asset], begin = Math.max(from, l.start);
    let offset = (begin - l.start) * l.speed + l.trim;
    if (!l.loop && offset >= buf.duration) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = l.speed;
    src.loop = l.loop;
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = 160;
    bass.gain.value = l.bass;
    const gain = ctx.createGain();
    const length = l.end - begin, steps = Math.max(2, Math.ceil(length * 100));
    const curve = Float32Array.from({ length: steps }, (_, i) => gainAt(l, begin + length * i / (steps - 1)));
    gain.gain.setValueCurveAtTime(curve, t0 + begin - from, length);
    let tone = src.connect(bass);
    if (l.drive > 0) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = driveCurve(l.drive);
      tone = tone.connect(shaper);
    }
    tone.connect(gain).connect(master);
    if (l.reverb > 0) {
      const room = ctx.createConvolver(), wet = ctx.createGain();
      room.buffer = impulse(ctx);
      wet.gain.value = l.reverb / 100;
      gain.connect(room).connect(wet).connect(master);
    }
    src.start(t0 + begin - from, offset % buf.duration);
    src.stop(t0 + l.end - from);
    sources.push(src);
  }
  const stop = () => {
    for (const s of sources) try { s.stop(); } catch { }
    master.disconnect();
  };
  stop.count = sources.length;
  return stop;
}

async function importMusic(file) {
  const id = uid();
  assets[id] = file.slice(0, file.size, file.type || 'audio/mpeg');
  audioCtx ||= new AudioContext();
  const buffer = await decodeAsset(audioCtx, id);
  if (!buffer) { delete assets[id]; return toast('Could not read the sound in that file.'); }
  const first = !app.p.layers.some(l => l.type === 'audio');
  // The first song starts at the beginning and sets the beat; later sounds land on the playhead.
  const start = first ? 0 : Math.min(snapT(app.t), app.p.dur - .1);
  const l = newAudioLayer(id, file.name.replace(/\.\w+$/, ''), buffer.duration, { start, beat: first });
  l.end = Math.min(app.p.dur, start + buffer.duration);
  commit();
  app.p.layers.unshift(l);
  if (first) app.p.bpm = detectBpm(buffer);
  app.sel = l.id;
  app.key = null;
  refresh();
  scheduleSave();
  toast(first ? `Music added. Guessed ${app.p.bpm} BPM.` : 'Sound added at the playhead. Drag it on the timeline to move it.');
}

// ---------- waveforms ----------
const peakCache = {};     // asset id -> loudest sample per 1/100 s
function peaksOf(id) {
  if (peakCache[id] || !audioCache[id]) return peakCache[id];
  const data = audioCache[id].getChannelData(0), per = Math.floor(audioCache[id].sampleRate / 100);
  const peaks = new Float32Array(Math.ceil(data.length / per));
  for (let i = 0; i < data.length; i++) {
    const j = (i / per) | 0, v = Math.abs(data[i]);
    if (v > peaks[j]) peaks[j] = v;
  }
  return peakCache[id] = peaks;
}

// Draws the part of the sound a clip plays, shaped by its volume and fades.
function drawWave(canvas, l, width) {
  const peaks = peaksOf(l.asset);
  canvas.width = clamp(Math.round(width), 1, 8000);
  canvas.height = 20;
  if (!peaks) return;
  const g = canvas.getContext('2d'), dur = audioCache[l.asset].duration;
  g.fillStyle = '#ffffffaa';
  for (let x = 0; x < canvas.width; x++) {
    const t = l.start + x / canvas.width * (l.end - l.start);
    let at = (t - l.start) * l.speed + l.trim;
    if (l.loop) at %= dur;
    const h = Math.min(1, (peaks[Math.floor(at * 100)] || 0) * Math.min(1.5, gainAt(l, t))) * 18;
    g.fillRect(x, 10 - h / 2, 1, h);
  }
}

// ---------- inspector ----------
// A new speed changes where the beats fall, so the BPM follows the song that sets it.
function setSpeed(l, speed) {
  speed = clamp(speed || 1, .25, 4);
  if (l.beat) {
    app.p.bpm = Math.round(app.p.bpm * speed / l.speed * 10) / 10;
    app.p.offset = l.start + (app.p.offset - l.start) * l.speed / speed;
  }
  if (l.type === 'audio') l.end = Math.min(app.p.dur, l.start + (l.end - l.start) * l.speed / speed);
  l.speed = speed;
}

const soundChanged = () => { if (app.playing) restartAudio(); buildTimeline(); scheduleSave(); };

function soundControls(l) {
  const change = fn => { commit(); fn(); buildInspector(); soundChanged(); draw(); };
  const num = (label, value, on, attrs) => {
    const i = el('input', { type: 'number', value: Math.round(value * 100) / 100, ...attrs });
    i.onchange = () => change(() => on(+i.value || 0));
    return row(label, i);
  };
  const slider = (label, key, max) => {
    const out = el('output', { textContent: l[key] || 0 });
    const i = input('range', l[key] || 0, v => { l[key] = v; out.textContent = v; }, { min: 0, max });
    i.onchange = () => { editing = false; soundChanged(); };
    return row(label, i, out);
  };
  // Volume has a keyframe diamond, so it can dip and swell over time.
  const volume = propRow(l, ['gain', 'Volume %', 100, .5], l.gain);
  volume.addEventListener('change', soundChanged);
  volume.addEventListener('click', e => { if (e.target.tagName === 'BUTTON') soundChanged(); });
  const preset = (label, speed, reverb, bass, drive = 0) => el('button', {
    textContent: label,
    onclick: () => change(() => { setSpeed(l, speed); l.reverb = reverb; l.bass = bass; l.drive = drive; }),
  });
  return [
    el('h4', { textContent: 'Sound' }),
    volume,
    num('Fade in (s)', l.fadeIn, v => { l.fadeIn = Math.max(0, v); }, { min: 0, step: .1 }),
    num('Fade out (s)', l.fadeOut, v => { l.fadeOut = Math.max(0, v); }, { min: 0, step: .1 }),
    num('Speed', l.speed, v => setSpeed(l, v), { min: .25, max: 4, step: .05 }),
    num('Start at (s)', l.trim, v => { l.trim = Math.max(0, v); }, { min: 0, step: .1 }),
    row('Loop', el('input', { type: 'checkbox', checked: l.loop, style: 'width:auto', onchange: e => change(() => { l.loop = e.target.checked; }) })),
    slider('Bass boost', 'bass', 24),
    slider('Distortion', 'drive', 100),
    slider('Reverb', 'reverb', 100),
    el('div', { className: 'chips' },
      preset('Normal', 1, 0, 0), preset('Slowed + reverb', .85, 45, 3), preset('Sped up', 1.25, 0, 0), preset('Bass boosted', 1, 0, 15), preset('Deep fried', 1, 0, 20, 70)),
    el('div', { className: 'note', textContent: 'Speed also changes the pitch.' }),
  ];
}
