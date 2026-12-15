// Frame-exact export: WebCodecs does the encoding, this file writes the MP4 container.
function box(type, ...parts) {
  const size = 8 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let o = 8;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u8 = (...a) => new Uint8Array(a);
const u16 = (...a) => new Uint8Array(a.flatMap(v => [v >>> 8 & 255, v & 255]));
const u32 = (...a) => new Uint8Array(a.flatMap(v => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]));
const str = s => new Uint8Array([...s].map(c => c.charCodeAt(0)));
const full = (type, version, flags, ...parts) => box(type, u8(version, flags >> 16 & 255, flags >> 8 & 255, flags & 255), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

// MPEG-4 descriptor used by esds.
const desc = (tag, ...parts) => {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(2 + len);
  out[0] = tag; out[1] = len;
  let o = 2;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

function sampleEntry(t) {
  if (t.video) {
    return box('avc1', u8(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(16), u16(t.w, t.h),
      u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff), box('avcC', t.config));
  }
  const esds = full('esds', 0, 0, desc(3, u16(0), u8(0),
    desc(4, u8(0x40, 0x15, 0, 0, 0), u32(t.bitrate, t.bitrate), desc(5, t.config)),
    desc(6, u8(2))));
  return box('mp4a', u8(0, 0, 0, 0, 0, 0), u16(1), u32(0, 0), u16(t.channels, 16, 0, 0), u32(t.rate * 65536), esds);
}

function trak(t, id, offset) {
  const n = t.samples.length;
  const total = t.samples.reduce((s, x) => s + x.dur, 0);
  const movieDur = Math.round(total / t.timescale * 1000);
  const stts = [];
  for (const s of t.samples) {
    if (stts.length && stts[stts.length - 1][1] === s.dur) stts[stts.length - 1][0]++;
    else stts.push([1, s.dur]);
  }
  const tables = [
    full('stsd', 0, 0, u32(1), sampleEntry(t)),
    full('stts', 0, 0, u32(stts.length, ...stts.flat())),
  ];
  if (t.video) {
    if (t.samples.some(s => s.cts)) tables.push(full('ctts', 1, 0, u32(n, ...t.samples.flatMap(s => [1, s.cts >>> 0]))));
    const sync = t.samples.flatMap((s, i) => s.key ? [i + 1] : []);
    tables.push(full('stss', 0, 0, u32(sync.length, ...sync)));
  }
  tables.push(
    full('stsc', 0, 0, u32(1, 1, n, 1)),
    full('stsz', 0, 0, u32(0, n, ...t.samples.map(s => s.data.length))),
    full('stco', 0, 0, u32(1, offset)),
  );
  return box('trak',
    full('tkhd', 0, 3, u32(0, 0, id, 0, movieDur, 0, 0), u16(0, 0, t.video ? 0 : 0x100, 0), MATRIX,
      u32((t.w || 0) * 65536, (t.h || 0) * 65536)),
    box('mdia',
      full('mdhd', 0, 0, u32(0, 0, t.timescale, total), u16(0x55c4, 0)),
      full('hdlr', 0, 0, u32(0), str(t.video ? 'vide' : 'soun'), u32(0, 0, 0), u8(0)),
      box('minf',
        t.video ? full('vmhd', 0, 1, u16(0, 0, 0, 0)) : full('smhd', 0, 0, u16(0, 0)),
        box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box('stbl', ...tables))));
}

function buildMp4(tracks) {
  const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
  const moovFor = offsets => {
    const dur = Math.max(...tracks.map(t => t.samples.reduce((s, x) => s + x.dur, 0) / t.timescale * 1000));
    return box('moov',
      full('mvhd', 0, 0, u32(0, 0, 1000, Math.round(dur), 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0), u32(tracks.length + 1)),
      ...tracks.map((t, i) => trak(t, i + 1, offsets[i])));
  };
  // moov goes first so the file starts playing right away; its size does not depend on the offsets.
  const moovLen = moovFor(tracks.map(() => 0)).length;
  let pos = ftyp.length + moovLen + 8;
  const offsets = tracks.map(t => { const o = pos; pos += t.samples.reduce((s, x) => s + x.data.length, 0); return o; });
  const mdatSize = pos - ftyp.length - moovLen;
  const parts = [ftyp, moovFor(offsets), u32(mdatSize), str('mdat')];
  for (const t of tracks) for (const s of t.samples) parts.push(s.data);
  return new Blob(parts, { type: 'video/mp4' });
}

async function mixAudio(p) {
  const rate = 48000;
  const off = new OfflineAudioContext(2, Math.ceil(p.dur * rate), rate);
  scheduleAudio(off, p, 0);
  return off.startRendering();
}

function copyChunk(chunk) {
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  return data;
}

async function exportMp4(p, onProgress, signal) {
  if (!window.VideoEncoder) throw new Error('This browser cannot encode video. Open Tweenware with Edge or Chrome.');
  const canvas = document.createElement('canvas');
  canvas.width = p.w; canvas.height = p.h;
  const frames = Math.max(1, Math.round(p.dur * p.fps));
  const video = { video: true, w: p.w, h: p.h, timescale: p.fps * 1000, samples: [], config: null };
  let error = null;

  const venc = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description) video.config = new Uint8Array(meta.decoderConfig.description.slice(0));
      const pts = Math.round(chunk.timestamp * video.timescale / 1e6 / 1000) * 1000;
      video.samples.push({ data: copyChunk(chunk), dur: 1000, key: chunk.type === 'key', cts: pts - video.samples.length * 1000 });
    },
    error: e => { error = e; },
  });
  const vcfg = { width: p.w, height: p.h, framerate: p.fps, bitrate: p.fps > 30 ? 14e6 : 10e6, avc: { format: 'avc' } };
  let ok = null;
  for (const codec of ['avc1.640033', 'avc1.4d0033', 'avc1.42003e']) {
    if ((await VideoEncoder.isConfigSupported({ ...vcfg, codec })).supported) { ok = codec; break; }
  }
  if (!ok) throw new Error('No H.264 encoder found for this size.');
  venc.configure({ ...vcfg, codec: ok });

  for (let i = 0; i < frames; i++) {
    if (signal?.aborted) { venc.close(); return null; }
    if (error) throw error;
    await prepareVideos(p, i / p.fps);
    renderFrame(canvas, p, i / p.fps);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / p.fps), duration: Math.round(1e6 / p.fps) });
    venc.encode(frame, { keyFrame: i % (p.fps * 2) === 0 });
    frame.close();
    while (venc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 4));
    if (i % 3 === 0) { onProgress(i / frames * .9, `Frame ${i + 1} of ${frames}`); await new Promise(r => setTimeout(r)); }
  }
  await venc.flush();
  venc.close();
  if (error) throw error;

  const tracks = [video];
  let audioSkipped = false;
  if (hasSound(p)) {
    onProgress(.92, 'Adding sound');
    const acfg = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
    if (window.AudioEncoder && (await AudioEncoder.isConfigSupported(acfg)).supported) {
      const audio = { timescale: 48000, rate: 48000, channels: 2, bitrate: 192000, samples: [], config: null };
      const aenc = new AudioEncoder({
        output: (chunk, meta) => {
          if (meta?.decoderConfig?.description) audio.config = new Uint8Array(meta.decoderConfig.description.slice(0));
          audio.samples.push({ data: copyChunk(chunk), dur: 1024 });
        },
        error: e => { error = e; },
      });
      aenc.configure(acfg);
      const mix = await mixAudio(p);
      for (let o = 0; o < mix.length; o += 4800) {
        const n = Math.min(4800, mix.length - o);
        const planar = new Float32Array(n * 2);
        planar.set(mix.getChannelData(0).subarray(o, o + n), 0);
        planar.set(mix.getChannelData(1).subarray(o, o + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(o / 48000 * 1e6), data: planar });
        aenc.encode(ad);
        ad.close();
      }
      await aenc.flush();
      aenc.close();
      if (error) throw error;
      if (audio.samples.length) tracks.push(audio);
    } else audioSkipped = true;
  }
  onProgress(.98, 'Writing file');
  const blob = buildMp4(tracks);
  blob.audioSkipped = audioSkipped;
  return blob;
}
