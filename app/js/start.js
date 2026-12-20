// Demo project, wiring of buttons and shortcuts, startup.
function drawAsset(w, h, paint) {
  const c = el('canvas', { width: w, height: h });
  paint(c.getContext('2d'));
  return addAsset(c.toDataURL());
}

// A small drum loop so the demo has something to bop to.
function demoBeat(bpm, seconds) {
  const rate = 22050, n = Math.floor(rate * seconds), beat = 60 / bpm;
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate, k = t % beat, hat = (t + beat / 2) % beat, num = Math.floor(t / beat);
    let v = Math.sin(2 * Math.PI * (48 * k + 4 * (1 - Math.exp(-k * 30)))) * Math.exp(-k * 9) * .8;
    v += noise(i) * Math.exp(-hat * 60) * .18;
    if (num % 2) v += noise(i + 9) * Math.exp(-k * 22) * .3;
    v += Math.sin(2 * Math.PI * [55, 55, 65.4, 49][Math.floor(num / 2) % 4] * t) * .22 * Math.min(1, k * 6);
    view.setInt16(44 + i * 2, clamp(v, -1, 1) * 30000, true);
  }
  const bytes = new Uint8Array(view.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return 'data:audio/wav;base64,' + btoa(bin);
}

async function loadDemo() {
  togglePlay(false);
  const head = await drawAsset(520, 470, g => {
    g.fillStyle = '#ffb347'; g.strokeStyle = '#2b1a12'; g.lineWidth = 14; g.lineJoin = 'round';
    for (const [a, b, c] of [[[70, 190], [80, 20], [220, 90]], [[450, 190], [440, 20], [300, 90]]]) {
      g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.lineTo(...c); g.closePath(); g.fill(); g.stroke();
    }
    g.beginPath(); g.ellipse(260, 265, 235, 195, 0, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#fff3e0'; g.beginPath(); g.ellipse(260, 340, 110, 80, 0, 0, 7); g.fill();
    g.strokeStyle = '#2b1a12'; g.lineCap = 'round'; g.lineWidth = 18;
    for (const x of [165, 355]) { g.beginPath(); g.arc(x, 250, 42, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); }
    g.fillStyle = '#2b1a12'; g.beginPath(); g.ellipse(260, 310, 26, 17, 0, 0, 7); g.fill();
    g.lineWidth = 11; g.beginPath(); g.arc(232, 345, 28, 0, Math.PI); g.arc(288, 345, 28, Math.PI, 0, true); g.stroke();
  });
  const body = await drawAsset(600, 520, g => {
    g.fillStyle = '#7c5cff'; g.strokeStyle = '#1c1240'; g.lineWidth = 14;
    g.beginPath(); g.roundRect(70, 20, 460, 600, [200, 200, 0, 0]); g.fill(); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 12; g.lineCap = 'round';
    for (const x of [250, 350]) { g.beginPath(); g.moveTo(x, 60); g.lineTo(x, 220); g.stroke(); }
  });
  const song = uid();
  assets[song] = demoBeat(128, 7.5);

  const p = Object.assign(newProject(), { name: 'headbop demo', dur: 7.5, bg: '#14121f' });
  const beatTrack = newAudioLayer(song, 'demo beat', 7.5, { end: p.dur, beat: true });
  beatTrack.gain.v = 80;
  p.layers.push(beatTrack);
  const layer = (type, extra, x, y, behaviors = []) => {
    const l = newLayer(type, { ...extra, end: p.dur, behaviors });
    l.props.x.v = x; l.props.y.v = y;
    p.layers.push(l);
    return l;
  };
  const b = (type, amount, rate = 1) => ({ type, amount, rate, phase: 0 });
  layer('shape', { name: 'glow', shape: 'ellipse', w: 860, h: 860, color: '#2a2350', radius: 0 }, 540, 1000, [b('zoom punch', 80)]);
  layer('image', { name: 'body', asset: body, px: .5, py: 1 }, 540, 1930, [b('squash', 30)]);
  layer('image', { name: 'head', asset: head, px: .5, py: .9 }, 540, 1450, [b('headbop', 80)]).props.scale.v = 125;
  const title = layer('text', { name: 'caption', text: 'me when the\nbeat drops', size: 130, font: 'Impact', color: '#ffffff', stroke: '#000000', strokeW: 10 }, 540, 380, [b('pop in', 60)]);
  title.props.rot.keys = [{ t: 0, v: -6, e: 'elastic' }, { t: 1.875, v: 4, e: 'elastic' }, { t: 3.75, v: -4, e: 'elastic' }, { t: 5.625, v: 0, e: 'linear' }];
  p.camera = [b('flash', 15, 4)];

  app.p = p;
  app.sel = p.layers.find(l => l.name === 'head').id;
  app.key = null;
  app.t = 0;
  app.undo.length = app.redo.length = 0;
  await ensureAudio();
  refresh();
  scheduleSave();
}

function confirmReplace() {
  return !app.p.layers.length || confirm('Replace the current project? Save it first if you want to keep it.');
}

$('bNew').onclick = () => {
  if (!confirmReplace()) return;
  togglePlay(false);
  commit();
  app.p = newProject();
  app.sel = app.key = null;
  app.t = 0;
  ensureAudio();
  refresh();
  scheduleSave();
};
$('bDemo').onclick = () => { if (confirmReplace()) loadDemo(); };
$('bOpen').onclick = () => $('fProject').click();
$('bSave').onclick = saveProject;
$('bUndo').onclick = () => step(app.undo, app.redo);
$('bRedo').onclick = () => step(app.redo, app.undo);
$('bPng').onclick = savePng;
$('bExport').onclick = doExport;
$('fps').onchange = () => { commit(); app.p.fps = +$('fps').value; app.t = snapT(app.t); refresh(); scheduleSave(); };
$('projName').onchange = () => { commit(); app.p.name = $('projName').value; scheduleSave(); };

$('aImage').onclick = () => $('fImage').click();
$('aMusic').onclick = () => $('fMusic').click();
$('aCut').onclick = openCutout;
$('aMagic').onclick = openMagic;
$('aJoints').onclick = openJoints;
$('aText').onclick = () => addLayer(centered(newLayer('text', { name: 'text', text: 'your text', size: 120, font: 'Impact', color: '#ffffff', stroke: '#000000', strokeW: 9 })));
$('aRect').onclick = () => addLayer(centered(newLayer('shape', { name: 'box', shape: 'rect', w: 500, h: 300, radius: 40, color: '#7c5cff' })));
$('aEllipse').onclick = () => addLayer(centered(newLayer('shape', { name: 'circle', shape: 'ellipse', w: 400, h: 400, radius: 0, color: '#22d3ee' })));

for (const [id, fn] of [['fImage', importFiles], ['fMusic', f => importMusic(f[0])], ['fProject', f => openProject(f[0])]]) {
  $(id).onchange = e => { if (e.target.files.length) fn([...e.target.files]); e.target.value = ''; };
}

$('cutOk').onclick = applyCut;
$('cutCancel').onclick = () => $('cutDlg').close();
$('cutReset').onclick = () => { cut.pts = []; paintCut(); };

$('bPlay').onclick = () => togglePlay();
$('bStart').onclick = () => setTime(0);
$('bSplit').onclick = splitLayer;
$('showFx').onchange = buildTimeline;
$('bDup').onclick = duplicate;
$('bDel').onclick = deleteSelection;
$('zoom').oninput = () => { app.pxPerSec = +$('zoom').value; buildTimeline(); };
$('tracks').onscroll = () => { $('names').scrollTop = $('tracks').scrollTop; };
$('tracks').addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  app.pxPerSec = clamp(app.pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 30, 400);
  $('zoom').value = app.pxPerSec;
  buildTimeline();
}, { passive: false });
$('ruler').onpointerdown = e => {
  const seek = ev => setTime(snapT(tOf(ev.clientX - $('ruler').getBoundingClientRect().left)));
  seek(e);
  drag(e, seek);
};

$('splitter').onpointerdown = e => {
  const foot = document.querySelector('footer');
  const h0 = foot.offsetHeight, y0 = e.clientY;
  drag(e, ev => { foot.style.height = clamp(h0 + y0 - ev.clientY, 120, innerHeight - 250) + 'px'; draw(); });
};

addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  const typing = /^(TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.tagName === 'INPUT' && !['range', 'checkbox', 'color'].includes(e.target.type));
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 's') { e.preventDefault(); saveProject(); return; }
  if (typing) { if (k === 'enter' && e.target.tagName === 'INPUT') e.target.blur(); return; }
  const l = selected();
  if (e.ctrlKey && k === 'z') { e.preventDefault(); step(e.shiftKey ? app.redo : app.undo, e.shiftKey ? app.undo : app.redo); }
  else if (e.ctrlKey && k === 'y') { e.preventDefault(); step(app.redo, app.undo); }
  else if (e.ctrlKey && k === 'd') { e.preventDefault(); duplicate(); }
  else if (k === ' ') { e.preventDefault(); document.activeElement?.blur(); togglePlay(); }
  else if (k === 'delete' || k === 'backspace') deleteSelection();
  else if (k === 's') splitLayer();
  else if (k === 'home') setTime(0);
  else if (k === 'end') setTime(app.p.dur);
  else if (k === ',' || k === '.') setTime(snapT(app.t) + (k === '.' ? 1 : -1) / app.p.fps);
  else if (k.startsWith('arrow') && l && l.type !== 'audio') {
    e.preventDefault();
    const d = e.shiftKey ? 20 : 2;
    const [prop, sign] = { arrowleft: ['x', -1], arrowright: ['x', 1], arrowup: ['y', -1], arrowdown: ['y', 1] }[k];
    commit();
    setProp(l, prop, evalProp(l.props[prop], app.t) + sign * d);
    refresh(); scheduleSave();
  }
});

addEventListener('paste', e => {
  const files = [...e.clipboardData.files];
  if (files.length) { e.preventDefault(); importFiles(files); }
});
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  importFiles([...e.dataTransfer.files]);
});
addEventListener('resize', () => { drawRuler(); draw(); });
new ResizeObserver(() => draw()).observe($('stageWrap'));

(async () => {
  if (location.search.includes('selftest')) return;
  if (!await loadAutosave()) await loadDemo();
})();

// ---------- AI link ----------
{
  const here = decodeURIComponent(location.pathname.replace(/^\//, '')).replace(/\/index\.html$/, '').replace(/\//g, '\\');
  const cfg = JSON.stringify({ mcpServers: { tweenware: { command: 'powershell', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', here + '\\mcp\\server.ps1', '-Stdio'] } } }, null, 2);
  $('aiCfg').textContent = cfg;
  $('bAI').onclick = () => { $('aiOn').checked = aiState.on; aiStatus(); $('aiDlg').showModal(); if (!aiState.connected) aiProbe(true); if (location.protocol === 'file:' && !localStorage.getItem('tweenware.localModel')) localAiFindModel(); };
  $('aiOn').onchange = e => { localStorage.setItem('tweenware.ai', e.target.checked ? 'on' : 'off'); aiToggle(e.target.checked); };
  $('aiCopyPrompt').onclick = () => { navigator.clipboard.writeText(aiPrompt()); toast('Copied. Paste it into your AI chat.'); };
  $('aiRunReply').onclick = async () => { $('aiReport').textContent = await aiRunPasted($('aiReply').value); refresh(); scheduleSave(); };
  $('aiCopyFrame').onclick = async () => {
    const c = document.createElement('canvas'); c.width = 720; c.height = Math.round(720 * app.p.h / app.p.w);
    renderFrame(c, app.p, app.t, 1);
    c.toBlob(b => navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).then(() => toast('Picture copied. Paste it into the chat.'), () => toast('Could not copy the picture.')));
  };
  if (location.protocol !== 'file:') $('localAiPanel').hidden = true;
  $('localAiModel').value = localStorage.getItem('tweenware.localModel') || 'qwen3:4b';
  function localAiFindModel() {
    fetch(`http://127.0.0.1:${AI_PORT}/bridge/local-models`).then(r => r.json()).then(data => {
      const installed = (data.models || []).map(m => m.name);
      const match = ['qwen3.5:4b', 'qwen3:4b', 'llama3.1:8b'].find(m => installed.includes(m));
      if (match && !localStorage.getItem('tweenware.localModel')) $('localAiModel').value = match;
    }).catch(() => {});
  }
  if (!localStorage.getItem('tweenware.localModel') && location.protocol === 'file:') localAiFindModel();
  $('localAiSend').onclick = async () => {
    $('localAiSend').disabled = true;
    try { $('localAiStatus').textContent = await localAiAsk(); }
    catch (e) { $('localAiStatus').textContent = e.message || String(e); }
    finally { $('localAiSend').disabled = false; }
  };
  $('aiClose').onclick = () => $('aiDlg').close();
  $('aiCopy').onclick = () => { navigator.clipboard.writeText($('aiSay').textContent); toast('Copied. Paste it to your AI.'); };
  $('aiCopyCfg').onclick = () => { navigator.clipboard.writeText(cfg); toast('Setup copied.'); };
  // The desktop app links itself when the AI link is running. The website version waits until you press the button.
  if (location.protocol === 'file:' && localStorage.getItem('tweenware.ai') !== 'off') aiProbe();
  else if (localStorage.getItem('tweenware.ai') === 'on') aiProbe();
}
