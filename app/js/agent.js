// AI link: lets an MCP server (app/mcp/server.js) drive the editor. Off until you switch it on.
const AI_PORT = 7777;
const aiState = { on: false, es: null, connected: false };
const aiFail = m => { throw new Error(m); };

function layerById(id) {
  const l = app.p.layers.find(x => x.id === id || x.name === id);
  return l || aiFail(`No layer "${id}". Layers: ${app.p.layers.map(x => `${x.id} (${x.name})`).join(', ') || 'none'}.`);
}
const effectList = target => target === 'screen' || target == null ? app.p.camera : layerById(target).behaviors;
const num = (v, d) => (v == null || isNaN(+v) ? d : +v);

function describeEffect(b, i) {
  const def = EFFECTS[b.type];
  return { index: i, type: b.type, amount: b.amount, speed: b.rate, from: b.from || 0, dur: b.dur ?? null, rampIn: b.rampIn || 0, rampOut: b.rampOut || 0,
    feel: b.feel || 'Classic', pattern: b.pattern || 'every', off: !!b.off, params: Object.assign({}, def?.defaults, b.p) };
}
function describeLayer(l) {
  const v = {};
  for (const [k] of PROPS) v[k] = l.props[k].v;
  const out = { id: l.id, name: l.name, type: l.type, visible: l.visible, start: l.start, end: l.end, ...v,
    keyframes: Object.fromEntries(PROPS.filter(([k]) => l.props[k].keys.length).map(([k]) => [k, l.props[k].keys.map(x => ({ t: x.t, v: x.v, ease: x.e }))])),
    effects: l.behaviors.map(describeEffect) };
  if (l.type === 'text') Object.assign(out, { text: l.text, size: l.size, font: l.font, color: l.color, stroke: l.stroke, strokeW: l.strokeW });
  if (l.type === 'shape') Object.assign(out, { shape: l.shape, w: l.w, h: l.h, radius: l.radius, color: l.color });
  if (l.rig?.length) out.joints = l.rig.map(b => ({ name: b.name, motion: b.motion }));
  return out;
}

function applyEffectArgs(b, a) {
  const def = EFFECTS[b.type];
  if (a.amount != null) b.amount = clamp(+a.amount, 0, 300);
  if (a.speed != null) b.rate = [4, 2, 1, .5, .25].includes(+a.speed) ? +a.speed : aiFail('speed must be 4, 2, 1, 0.5 or 0.25 (beats per cycle).');
  if (a.offset != null) b.phase = clamp(+a.offset, -50, 50);
  if (a.from != null) b.from = Math.max(0, +a.from);
  if (a.dur !== undefined) b.dur = a.dur == null ? null : Math.max(.05, +a.dur);
  if (a.rampIn != null) b.rampIn = Math.max(0, +a.rampIn);
  if (a.rampOut != null) b.rampOut = Math.max(0, +a.rampOut);
  if (a.feel != null) { if (a.feel !== 'Custom' && !(a.feel in FEELS)) aiFail(`feel must be one of ${[...Object.keys(FEELS), 'Custom']}`); b.feel = a.feel; }
  for (const k of ['snap', 'decay', 'bounce']) if (a[k] != null) { b[k] = +a[k]; b.feel = 'Custom'; }
  if (a.pattern != null) { if (!PATTERNS.some(p => p[0] === a.pattern)) aiFail(`pattern must be one of ${PATTERNS.map(p => p[0])}`); b.pattern = a.pattern; }
  if (a.off != null) b.off = !!a.off;
  if (a.params) {
    b.p ||= {};
    for (const [k, v] of Object.entries(a.params)) {
      const prm = def.params.find(x => x.k === k);
      if (!prm) aiFail(`${b.type} has no setting "${k}". Settings: ${def.params.map(x => x.k).join(', ') || 'none'}.`);
      if (prm.options) { if (!prm.options.some(o => o[0] === v)) aiFail(`${k} must be one of ${prm.options.map(o => o[0])}`); b.p[k] = v; }
      else if (prm.color) b.p[k] = String(v);
      else if (prm.check) b.p[k] = !!v;
      else b.p[k] = clamp(+v, prm.min, prm.max);
    }
  }
}

function setKeys(l, prop, keys) {
  const p = l.props[prop] || aiFail(`Unknown property "${prop}". Use: ${PROPS.map(x => x[0]).join(', ')}.`);
  p.keys = keys.map(k => ({ t: Math.max(0, +k.t), v: +k.v, e: k.ease || 'smooth' })).sort((a, b) => a.t - b.t);
  if (p.keys.length) p.v = p.keys[0].v;
}

function shot(t, width) {
  const c = document.createElement('canvas');
  c.width = Math.round(clamp(width, 120, 1080));
  c.height = Math.round(c.width * app.p.h / app.p.w);
  renderFrame(c, app.p, clamp(t, 0, app.p.dur), 1);
  return c.toDataURL('image/png');
}

const AI_TOOLS = {
  async get_project() {
    return { name: app.p.name, width: app.p.w, height: app.p.h, fps: app.p.fps, duration: app.p.dur, background: app.p.bg, bpm: app.p.bpm, beatOffset: app.p.offset,
      playhead: app.t, layers: app.p.layers.map(describeLayer), screenEffects: app.p.camera.map(describeEffect), note: 'Layer y grows downward; x/y is where the layer pivot sits, in project pixels.' };
  },
  async list_effects() {
    return {
      effects: BEHAVIORS.map(t => { const d = EFFECTS[t]; return { type: t, group: d.group, appliesTo: d.where === 'both' ? 'layer or screen' : d.where, beatDriven: !!d.hit, defaultStrength: d.amount,
        settings: d.params.map(p => ({ key: p.k, label: p.label, ...(p.options ? { options: p.options.map(o => o[0]) } : p.color ? { type: 'color' } : p.check ? { type: 'boolean' } : { min: p.min, max: p.max }), default: p.def })) }; }),
      feels: [...Object.keys(FEELS), 'Custom'], patterns: PATTERNS.map(p => p[0]), speeds: 'beats per cycle: 4, 2, 1, 0.5, 0.25',
      styles: Object.keys(allStyles()), easings: Object.keys(EASES),
    };
  },
  async set_project(a) {
    commit();
    if (a.name != null) app.p.name = String(a.name);
    if (a.bpm != null) app.p.bpm = clamp(+a.bpm, 30, 300);
    if (a.beatOffset != null) app.p.offset = +a.beatOffset;
    if (a.fps != null) app.p.fps = +a.fps === 60 ? 60 : 30;
    if (a.duration != null) app.p.dur = clamp(+a.duration, 1, 300);
    if (a.background != null) app.p.bg = String(a.background);
    if (a.motionBlur != null) app.p.blur = !!a.motionBlur;
    if (a.width && a.height) { app.p.w = clamp(+a.width, 200, 4096); app.p.h = clamp(+a.height, 200, 4096); }
    refresh(); return { ok: true };
  },
  async add_layer(a) {
    let l;
    if (a.type === 'text') l = newLayer('text', { name: a.name || 'text', text: a.text ?? 'text', size: num(a.size, 120), font: a.font || 'Impact', color: a.color || '#ffffff', stroke: a.stroke || '#000000', strokeW: num(a.strokeW, 9) });
    else if (a.type === 'shape') l = newLayer('shape', { name: a.name || 'shape', shape: a.shape === 'ellipse' ? 'ellipse' : 'rect', w: num(a.w, 400), h: num(a.h, 300), radius: num(a.radius, 0), color: a.color || '#7c5cff' });
    else if (a.type === 'image') {
      let url = a.dataUrl || a.url || aiFail('image needs dataUrl or url');
      if (!url.startsWith('data:')) {
        const r = await fetch(url).catch(() => aiFail('Could not download that image (the site may block it). Send it as dataUrl instead.'));
        if (!r.ok) aiFail('Could not download that image.');
        url = await readDataUrl(await r.blob());
      }
      l = newLayer('image', { name: a.name || 'image', asset: await addAsset(url) });
      const [w, h] = layerSize(l);
      l.props.scale.v = Math.round(Math.min(app.p.w * .8 / w, app.p.h * .7 / h) * 100);
    } else aiFail('type must be text, shape or image.');
    centered(l);
    if (a.start != null) l.start = Math.max(0, +a.start);
    addLayer(l);
    if (a.end != null) l.end = Math.min(app.p.dur, +a.end);
    return describeLayer(l);
  },
  async update_layer(a) {
    const l = layerById(a.id);
    commit();
    for (const k of ['name', 'text', 'size', 'font', 'color', 'stroke', 'strokeW', 'w', 'h', 'radius', 'shape', 'start', 'end', 'visible']) if (a[k] != null) l[k] = ['size', 'strokeW', 'w', 'h', 'radius', 'start', 'end'].includes(k) ? +a[k] : a[k];
    if (a.pivotX != null) l.px = clamp(+a.pivotX, 0, 1);
    if (a.pivotY != null) l.py = clamp(+a.pivotY, 0, 1);
    for (const [k] of PROPS) if (a[k] != null) setProp(l, k, +a[k]);
    if (a.index != null) { app.p.layers.splice(app.p.layers.indexOf(l), 1); app.p.layers.splice(clamp(+a.index, 0, app.p.layers.length), 0, l); }
    refresh(); return describeLayer(l);
  },
  async delete_layer(a) { const l = layerById(a.id); commit(); app.p.layers = app.p.layers.filter(x => x !== l); refresh(); return { ok: true }; },
  async set_keyframes(a) {
    const l = layerById(a.id); commit();
    setKeys(l, a.property, a.keys || []);
    refresh(); return describeLayer(l);
  },
  async add_effect(a) {
    if (!EFFECTS[a.type]) aiFail(`Unknown effect "${a.type}". Call list_effects. Types: ${BEHAVIORS.join(', ')}.`);
    const def = EFFECTS[a.type], toScreen = a.layer == null || a.layer === 'screen';
    if (toScreen && def.where === 'layer') aiFail(`${a.type} only works on a layer.`);
    if (!toScreen && def.where === 'screen') aiFail(`${a.type} only works on the whole screen (layer: "screen").`);
    const list = effectList(a.layer);
    commit();
    const b = newEffect(a.type, 0);
    applyEffectArgs(b, a);
    list.push(b);
    refresh(); return describeEffect(b, list.length - 1);
  },
  async update_effect(a) {
    const list = effectList(a.layer), b = list[a.index] || aiFail(`No effect at index ${a.index}.`);
    commit(); applyEffectArgs(b, a); refresh(); return describeEffect(b, a.index);
  },
  async remove_effect(a) {
    const list = effectList(a.layer);
    if (!list[a.index]) aiFail(`No effect at index ${a.index}.`);
    commit(); list.splice(a.index, 1); refresh(); return { ok: true };
  },
  async apply_style(a) {
    if (!allStyles()[a.name]) aiFail(`Unknown style. Styles: ${Object.keys(allStyles()).join(', ')}.`);
    const l = layerById(a.layer);
    if (a.at != null) app.t = clamp(+a.at, 0, app.p.dur);
    applyStyle(l, a.name); return { ok: true, layer: describeLayer(l), screenEffects: app.p.camera.map(describeEffect) };
  },
  async screenshot(a) {
    const times = a.times?.length ? a.times.slice(0, 6) : [a.t ?? app.t];
    return { images: times.map(t => ({ t, dataUrl: shot(+t, num(a.width, 480)) })) };
  },
  async seek(a) { setTime(+a.t); return { playhead: app.t }; },
  async play(a) { togglePlay(a.play !== false); return { playing: app.playing }; },
  async undo() { step(app.undo, app.redo); return { ok: true }; },
  async redo() { step(app.redo, app.undo); return { ok: true }; },
};

async function aiRun(name, args) {
  const fn = AI_TOOLS[name] || aiFail(`Unknown tool ${name}`);
  return fn(args || {});
}

// ---------- connection ----------
function aiStatus() {
  const b = $('bAI');
  b.classList.toggle('on', aiState.connected);
  b.textContent = aiState.connected ? 'AI linked' : aiState.on ? 'AI connecting…' : 'Connect AI';
  if ($('aiStatus')) $('aiStatus').textContent = aiState.connected ? 'Connected. Your AI can edit this project.' : aiState.on ? 'Looking for the AI link… Open Tweenware from its shortcut so it starts.' : 'Off.';
}

function aiConnect() {
  aiState.es?.close();
  const es = aiState.es = new EventSource(`http://127.0.0.1:${AI_PORT}/bridge/events`);
  es.onopen = () => { aiState.connected = true; aiStatus(); };
  es.onerror = () => { aiState.connected = false; aiStatus(); es.close(); if (aiState.on) { aiState.on = false; aiProbe(); } };
  es.addEventListener('cmd', async e => {
    const { id, tool, args } = JSON.parse(e.data);
    let body;
    try { body = { ok: true, result: await aiRun(tool, args) }; } catch (err) { body = { ok: false, error: String(err.message || err) }; }
    if (body.ok) toast(`AI: ${tool.replace(/_/g, ' ')}`);
    fetch(`http://127.0.0.1:${AI_PORT}/bridge/result/${id}`, { method: 'POST', body: JSON.stringify(body) }).catch(() => {});
  });
}

function aiToggle(on) {
  aiState.on = on;
  if (on) aiConnect(); else { aiState.es?.close(); aiState.connected = false; clearTimeout(aiState.retry); }
  aiStatus();
}

// Looks for the AI link; if it is not running yet, tries again every few seconds.
async function aiProbe(once) {
  clearTimeout(aiState.retry);
  if (aiState.connected || localStorage.getItem('tweenware.ai') === 'off') return;
  try {
    await fetch(`http://127.0.0.1:${AI_PORT}/status`, { signal: AbortSignal.timeout(1500) });
    localStorage.setItem('tweenware.ai', 'on');
    if (!aiState.on) aiToggle(true);
  } catch {
    if (!once) aiState.retry = setTimeout(aiProbe, 5000);
  }
}

// ---------- copy and paste mode: works with any chatbot, no connection at all ----------
function aiPrompt() {
  const effects = BEHAVIORS.map(t => { const d = EFFECTS[t]; return `${t} [${d.where === 'both' ? 'layer/screen' : d.where}] ` + d.params.map(p => p.k + (p.options ? '=' + p.options.map(o => o[0]).join('|') : p.color ? '=color' : p.check ? '=bool' : `=${p.min}..${p.max}`)).join(', '); }).join('\n');
  return `You are editing a video in Tweenware (a TikTok headbop / tweenslop editor). Reply with ONLY a JSON array of commands, in a \`\`\`json block, which I will paste back. No other text unless I ask.
Command format: {"tool": "<name>", "args": {...}}
Tools:
- set_project {name,bpm,beatOffset,fps(30|60),duration,background,motionBlur,width,height}
- add_layer {type:"text"|"shape", name,text,size,font,color,stroke,strokeW,shape:"rect"|"ellipse",w,h,radius,start,end}
- update_layer {id, x,y,scale,sx,sy,rot,opacity, text,size,color, start,end, visible, pivotX,pivotY, index}   (id = layer id or exact name)
- set_keyframes {id, property:"x|y|scale|sx|sy|rot|opacity", keys:[{t,v,ease}]}   (ease: ${Object.keys(EASES).join(', ')})
- delete_layer {id}
- add_effect {layer:<id|name|"screen">, type, amount(0-300), speed(4|2|1|0.5|0.25), from, dur, rampIn, rampOut, feel(${[...Object.keys(FEELS), 'Custom']}), pattern(${PATTERNS.map(p => p[0])}), params:{...}}
- update_effect {layer, index, ...same}   - remove_effect {layer, index}
- apply_style {name:${JSON.stringify(Object.keys(allStyles()))}, layer, at}
Note: new layers get the name you give them, so refer to them by that name. Canvas is ${app.p.w}x${app.p.h}, y grows downward, x/y is the layer's pivot in pixels.
Effects (type [where] settings):
${effects}
Keep it tasteful: few strong effects, big short text.

Current project:
${JSON.stringify({ project: { w: app.p.w, h: app.p.h, bpm: app.p.bpm, duration: app.p.dur, background: app.p.bg }, layers: app.p.layers.map(describeLayer), screenEffects: app.p.camera.map(describeEffect) })}

What I want: `;
}

async function aiRunPasted(text) {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  let cmds;
  try { cmds = JSON.parse((m ? m[1] : text).trim()); } catch { return 'I could not read that as JSON. Paste the whole reply, including the [ ... ] list.'; }
  if (!Array.isArray(cmds)) cmds = [cmds];
  const report = [];
  commit();
  for (const [i, c] of cmds.entries()) {
    try { await aiRun(c.tool, c.args); report.push(`${i + 1}. ${c.tool}: ok`); }
    catch (e) { report.push(`${i + 1}. ${c.tool}: ${e.message}`); }
  }
  return report.join('\n');
}


// Local assistant tool definitions match the editor AI tools.
const LOCAL_AI_TOOLS = [{"type":"function","function":{"name":"get_project","description":"Read the whole project: size, bpm, every layer with its position, keyframes and effects, and the screen effects. Call this first.","parameters":{"type":"object","properties":{},"required":[]}}},{"type":"function","function":{"name":"list_effects","description":"List all effects with their settings (ranges, options, defaults), feels, patterns, built-in and saved styles, and easing names.","parameters":{"type":"object","properties":{},"required":[]}}},{"type":"function","function":{"name":"set_project","description":"Change project settings.","parameters":{"type":"object","properties":{"name":{"type":"string","description":"Name"},"bpm":{"type":"number","description":"Beats per minute"},"beatOffset":{"type":"number","description":"Seconds before the first beat"},"fps":{"type":"number","description":"30 or 60"},"duration":{"type":"number","description":"Seconds"},"background":{"type":"string","description":"Hex color"},"motionBlur":{"type":"boolean"},"width":{"type":"number","description":"Pixels (set with height)"},"height":{"type":"number","description":"Pixels"}},"required":[]}}},{"type":"function","function":{"name":"add_layer","description":"Add a text, shape or image layer, centered. Use update_layer to place it.","parameters":{"type":"object","properties":{"type":{"type":"string","description":"text, shape or image","enum":["text","shape","image"]},"name":{"type":"string","description":"Name"},"text":{"type":"string","description":"Text"},"size":{"type":"number","description":"Font size"},"font":{"type":"string","description":"Font family, e.g. Impact"},"color":{"type":"string","description":"Hex color"},"stroke":{"type":"string","description":"Outline color"},"strokeW":{"type":"number","description":"Outline width"},"shape":{"type":"string","description":"rect or ellipse"},"w":{"type":"number","description":"Width"},"h":{"type":"number","description":"Height"},"radius":{"type":"number","description":"Corner radius"},"url":{"type":"string","description":"Image URL (image only)"},"dataUrl":{"type":"string","description":"Image as a data: URL (image only)"},"start":{"type":"number","description":"Start second"},"end":{"type":"number","description":"End second"}},"required":["type"]}}},{"type":"function","function":{"name":"update_layer","description":"Change a layer: text/shape fields, timing, visibility, pivot (0-1), position x/y, scale (percent), sx/sy (stretch percent), rot (degrees), opacity (percent), or index (stacking order, 0 = bottom). Sets the base value; use set_keyframes to animate.","parameters":{"type":"object","properties":{"id":{"type":"string","description":"Layer id or exact name from get_project."},"name":{"type":"string","description":"Name"},"text":{"type":"string","description":"Text"},"size":{"type":"number","description":"Font size"},"font":{"type":"string","description":"Font"},"color":{"type":"string","description":"Color"},"stroke":{"type":"string","description":"Outline"},"strokeW":{"type":"number","description":"Outline width"},"w":{"type":"number","description":"Width"},"h":{"type":"number","description":"Height"},"radius":{"type":"number","description":"Corner radius"},"start":{"type":"number","description":"Start second"},"end":{"type":"number","description":"End second"},"visible":{"type":"boolean"},"pivotX":{"type":"number","description":"0-1"},"pivotY":{"type":"number","description":"0-1"},"x":{"type":"number","description":"Project x"},"y":{"type":"number","description":"Project y"},"scale":{"type":"number","description":"Percent"},"sx":{"type":"number","description":"Percent"},"sy":{"type":"number","description":"Percent"},"rot":{"type":"number","description":"Degrees"},"opacity":{"type":"number","description":"Percent"},"index":{"type":"number","description":"Stack position"}},"required":["id"]}}},{"type":"function","function":{"name":"delete_layer","description":"Delete a layer.","parameters":{"type":"object","properties":{"id":{"type":"string","description":"Layer id or exact name from get_project."}},"required":["id"]}}},{"type":"function","function":{"name":"set_keyframes","description":"Replace the keyframes of one property of a layer (x, y, scale, sx, sy, rot, opacity). Times are project seconds. Empty keys clears them.","parameters":{"type":"object","properties":{"id":{"type":"string","description":"Layer id or exact name from get_project."},"property":{"type":"string","description":"x, y, scale, sx, sy, rot or opacity"},"keys":{"type":"array","items":{"type":"object","properties":{"t":{"type":"number","description":"Seconds"},"v":{"type":"number","description":"Value"},"ease":{"type":"string","description":"linear, in, out, smooth, overshoot... see list_effects.easings"}},"required":["t","v"]}}},"required":["id","property","keys"]}}},{"type":"function","function":{"name":"add_effect","description":"Add an effect to a layer, or to the whole screen (layer: \"screen\"). Look at list_effects for types and their settings.","parameters":{"type":"object","properties":{"layer":{"type":"string","description":"Layer id/name, or \"screen\" for the whole frame."},"type":{"type":"string","description":"Effect type"},"amount":{"type":"number","description":"Strength 0-300 (default 60-100)."},"speed":{"type":"number","description":"Beats per cycle: 4, 2, 1, 0.5 or 0.25."},"offset":{"type":"number","description":"Beat offset -50..50."},"from":{"type":"number","description":"Seconds into the clip (layer) or project (screen) where the effect starts."},"dur":{"type":["number","null"],"description":"How long it lasts in seconds; null = until the end."},"rampIn":{"type":"number","description":"Seconds to fade in."},"rampOut":{"type":"number","description":"Seconds to fade out."},"feel":{"type":"string","description":"Hit shape for beat effects: Classic, Snappy, Bouncy, Elastic, Heavy, Soft or Custom."},"pattern":{"type":"string","description":"Which beats hit: every, even, odd, first, random."},"off":{"type":"boolean","description":"Turn the effect off without removing it."},"params":{"type":"object","description":"Effect-specific settings by key. See list_effects."}},"required":["layer","type"]}}},{"type":"function","function":{"name":"update_effect","description":"Change an existing effect (index as shown in get_project).","parameters":{"type":"object","properties":{"layer":{"type":"string","description":"Layer id/name or \"screen\""},"index":{"type":"number","description":"Effect index"},"amount":{"type":"number","description":"Strength 0-300 (default 60-100)."},"speed":{"type":"number","description":"Beats per cycle: 4, 2, 1, 0.5 or 0.25."},"offset":{"type":"number","description":"Beat offset -50..50."},"from":{"type":"number","description":"Seconds into the clip (layer) or project (screen) where the effect starts."},"dur":{"type":["number","null"],"description":"How long it lasts in seconds; null = until the end."},"rampIn":{"type":"number","description":"Seconds to fade in."},"rampOut":{"type":"number","description":"Seconds to fade out."},"feel":{"type":"string","description":"Hit shape for beat effects: Classic, Snappy, Bouncy, Elastic, Heavy, Soft or Custom."},"pattern":{"type":"string","description":"Which beats hit: every, even, odd, first, random."},"off":{"type":"boolean","description":"Turn the effect off without removing it."},"params":{"type":"object","description":"Effect-specific settings by key. See list_effects."}},"required":["layer","index"]}}},{"type":"function","function":{"name":"remove_effect","description":"Remove an effect by index.","parameters":{"type":"object","properties":{"layer":{"type":"string","description":"Layer id/name or \"screen\""},"index":{"type":"number","description":"Effect index"}},"required":["layer","index"]}}},{"type":"function","function":{"name":"apply_style","description":"Replace a layer's and the screen's effects with a one-click style (Phonk, Chill, Chaos, Drop hit, Retro VHS, or the user's own). It starts at \"at\" seconds (default: playhead).","parameters":{"type":"object","properties":{"name":{"type":"string","description":"Style name"},"layer":{"type":"string","description":"Layer id or exact name from get_project."},"at":{"type":"number","description":"Start second, e.g. the drop"}},"required":["name","layer"]}}},{"type":"function","function":{"name":"seek","description":"Move the playhead.","parameters":{"type":"object","properties":{"t":{"type":"number","description":"Second"}},"required":["t"]}}},{"type":"function","function":{"name":"play","description":"Play or pause the preview in the editor.","parameters":{"type":"object","properties":{"play":{"type":"boolean"}},"required":[]}}},{"type":"function","function":{"name":"undo","description":"Undo the last change.","parameters":{"type":"object","properties":{},"required":[]}}},{"type":"function","function":{"name":"redo","description":"Redo.","parameters":{"type":"object","properties":{},"required":[]}}}];

async function localAiAsk() {
  if (location.protocol !== 'file:') throw Error('Local AI is available in the installed desktop app.');
  const request = $('localAiRequest').value.trim();
  if (!request) throw Error('Enter what you would like to do.');
  const model = $('localAiModel').value;
  localStorage.setItem('tweenware.localModel', model);
  const project = await aiRun('get_project', {});
  const effects = await aiRun('list_effects', {});
  const messages = [
    { role: 'system', content: 'You are Tweenware’s editing assistant for headbop and tween edits. Use the provided tools to make the requested changes. Use exact layer IDs and effect types from the project and effects data. Effects are beat-synced. Be conservative, keep text large and short. Ask for clarification if the target is ambiguous. Do not claim you can see the video. Never invent tool results. Explain what you changed briefly. Project: ' + JSON.stringify(project) + '\nAvailable effects: ' + JSON.stringify(effects) },
    { role: 'user', content: request }
  ];
  for (let round = 0; round < 12; round++) {
    $('localAiStatus').textContent = round ? 'Applying your request…' : 'Thinking… First use may take a while.';
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${AI_PORT}/bridge/local-chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages, tools: LOCAL_AI_TOOLS, stream: false, think: false }) });
    } catch (e) { throw Error('Could not reach the AI link. Open Tweenware from its shortcut and make sure Ollama is running.'); }
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Ollama returned an error.');
    const message = data.message;
    if (!message) throw Error('Ollama returned an empty response.');
    messages.push(message);
    if (!message.tool_calls?.length) return message.content || 'Finished.';
    for (const call of message.tool_calls) {
      const name = call.function?.name;
      let result;
      try {
        let args = call.function.arguments || {};
        if (typeof args === 'string') args = JSON.parse(args);
        result = await aiRun(name, args);
        scheduleSave();
      } catch (e) { result = { error: String(e.message || e) }; }
      messages.push({ role: 'tool', tool_name: name, content: JSON.stringify(result) });
    }
  }
  return 'Stopped after several steps. Check your project and ask again if needed.';
}
