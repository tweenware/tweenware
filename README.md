# Tweenware

A small motion editor for headbops and tween edits. Plain HTML/JS in an Edge or Chrome app window.

**Website:** https://tweenware.github.io/tweenware/

**Install (Windows):** download the zip, extract it, double-click `Install Tweenware.cmd`.

## Fastest headbop
1. **New**, then drop in a picture (or MP4) and a song.
2. Select the picture, press **Auto headbop**. It removes the background, finds the neck and starts bopping.
3. Neck in the wrong spot? Press **Joints** and drag the dots.
4. Hits off the beat? Click empty canvas: check BPM, use **Tap tempo** or **Beat is here**.
5. Pick **30** or **60 fps** next to the button, then **Export MP4**.

## Magic cut
- **Remove background** runs by itself. Paint green to keep, red to remove.
- **Grab a part**: scribble over a head, arm or object to get it as its own layer.
- Works best on plain or clearly different backgrounds. Busy photos need more painting, or use **Lasso**.

## Joints
- In **Joints**, drag from where it bends to where it ends (neck to top of head, shoulder to hand).
- Each joint has a beat motion: bop, nod, swing, wave, pump, stretch.
- To pose by hand: drag a white dot on the canvas, move the playhead, drag again.
- Arms bend cleanly when there is a gap between arm and body. If they overlap, grab the arm as its own layer first.

## Effects and timing
- Every effect has its own bar on the timeline: drag it to move it, drag its ends to set start and stop.
- Or type the times on the right, add ramp in / ramp out, or press **Start at playhead**.
- **One-click styles** (Phonk, Chill, Chaos, Drop hit) start at the playhead, so park it on the drop first.
- **Copy effects** and **Paste** move a setup from one layer to another.

## Sound
Every song or sound effect is its own clip on the timeline: drag, trim, split, duplicate or mute it.
Select one for volume (with keyframes), fade in and out, speed, loop, bass boost, distortion, reverb, and the
**Slowed + reverb**, **Sped up**, **Bass boosted** and **Deep fried** presets. Videos have the same controls, and you can
pull their sound onto its own track.

## Video
Drop in an MP4: it keeps its sound, and you can trim, split, change speed, loop, add joints,
or remove a single-color (green screen) background.

## Controls
| Key | Does |
| --- | --- |
| Space | play / pause |
| , and . | step one frame |
| Arrows (+Shift) | nudge layer |
| S | split layer |
| Ctrl+D / Del | duplicate / delete |
| Ctrl+Z / Ctrl+Y | undo / redo |
| Mouse wheel on canvas | resize layer |
| Ctrl+wheel on timeline | zoom |

◇ beside a value adds a keyframe. Click a keyframe on the timeline to change its easing.

## Not in yet
GIF import, masks, blend modes, AI background removal (especially for busy video backgrounds).

## Files
`index.html` and `site/` are the website. The app is in `app/`:
`js/core.js` easing and motions, `js/render.js` drawing, `js/mp4.js` export, `js/app.js` state and files,
`js/timeline.js`, `js/inspector.js`, `js/stage.js` canvas and cut-out, `js/start.js` demo and shortcuts,
`js/media.js` video, `js/audio.js` sound, `js/fx.js` effect timing and styles, `js/rig.js` joints, `js/segment.js` magic cut.

## Lasso cut and effects (update)
- Lasso cut leaves a blurred copy of the surroundings behind (or a hole, or nothing), with smooth-edge, soft-edge and fill-blur sliders and a live preview.
- 43 effects, each with its own settings, a feel (Snappy, Bouncy, Elastic, Heavy, Soft, Custom), beat patterns, on/off and reset. Save your own styles.

## AI link (MCP)
Connect any MCP-capable AI so it can edit your project and see the result. Nothing to install, it starts with the app. See `app/mcp/README.md`.

## Optional Local AI

After installing Tweenware, run `Install Local AI.cmd` to install Ollama if needed and download Qwen3 4B (about 2.5 GB). This setup needs an internet connection. Once installed, open Tweenware, choose **Connect AI**, and ask in **Local AI**. The assistant and model run on your computer. Existing Ollama users can select Qwen3 4B, Qwen3.5 4B, or Llama 3.1 8B. Start Ollama if it is not running.

Local AI uses the editor's existing tools and project information. It is prompted for Tweenware, not fine-tuned. Check the result and use Ctrl+Z to undo individual changes. The assistant does not currently inspect rendered frames. The browser-hosted editor does not offer Local AI.
