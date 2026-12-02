<p align="center">
  <a href="https://chomp.wrongfloor.studio/"><img src="docs/art/banner.svg" alt="Chomp: game-ready sound files in one drop. A green critter next to one recording of five footsteps, cut into five separate sounds." width="100%"></a>
</p>

<p align="center">
  <a href="https://chomp.wrongfloor.studio/"><b>✂️ Try the tool</b></a> &nbsp;·&nbsp;
  <a href="#-chomp-studio"><b>🎛️ Studio</b></a> &nbsp;·&nbsp;
  <a href="#-in-your-engine"><b>🎮 Godot and web</b></a> &nbsp;·&nbsp;
  <a href="#-sound-types"><b>🔊 Loudness</b></a> &nbsp;·&nbsp;
  <a href="https://wrongfloor.itch.io/chomp"><b>🕹️ itch.io</b></a> &nbsp;·&nbsp;
  <a href="#-license"><b>📜 MIT</b></a>
</p>

<p align="center"><a href="https://github.com/wrongfloor-dev/chomp/actions/workflows/test.yml"><img src="https://github.com/wrongfloor-dev/chomp/actions/workflows/test.yml/badge.svg" alt="Tests: audio core and build checks"></a></p>

You recorded ten footsteps in one take. Now you need ten files, without the silence, all equally loud. **Chomp** does that in one drop: it bites off the silence, splits the recording at its pauses and sets every sound to the same loudness, as WAV files for your game.

🚫 No upload &nbsp; 🚫 No account &nbsp; 🚫 No settings to learn &nbsp; ✅ Free, also for commercial games

## ✂️ Chomp Trim

**[chomp.wrongfloor.studio](https://chomp.wrongfloor.studio/)** runs in your browser. Drop a sound file and download the result.

<p align="center"><img src="docs/art/trim.png" alt="Chomp Trim after dropping coin pickup.wav: six cards, one per sound, each with its waveform, length, a play and a remove button. The sixth card is labelled Recorded much quieter. At the top: the sound type Effects (−20 LUFS), Open in Studio and Download all 6 WAVs (.zip)." width="100%"></p>

- ✂️ **Trims** the silence before and after every sound. The quiet start and the fading tail stay
- 🪓 **Splits** a recording at every pause longer than 0.3 s. Drop several files at once and each file is one sound
- 🔊 **Same loudness** for every sound, by [sound type](#-sound-types), with peaks at or below −1 dBFS
- 🏷️ **Points things out**: a sound that clips, a tail that is cut off, a sound recorded much quieter or much longer than the rest, and the cleanest of several takes
- 🎙️ **Mono when it can**: a stereo file whose left and right are the same is saved as mono
- 💾 **Download**: one sound as `name.wav`, more as `name.zip` with `name_01.wav`, `name_02.wav` …
- 📱 **MP3**: in the ⋯ menu, and next to the tracks
- 🧠 **Remembers**: open the same file again and your cuts, names and options are back. Stored in your browser only

<p align="center"><img src="docs/art/chomp.svg" alt="One take of five footsteps: the silence between them is shaded grey (bitten off), the footsteps green (kept). Below, five cards footsteps_01.wav to footsteps_05.wav, each at −20.0 LUFS." width="100%"></p>

## 🎛️ Chomp Studio

When Chomp's cut is not quite what you want, open the Studio: Media on the left, the timeline in the middle, settings on the right, tracks below. It also opens without a file (Studio in the top bar). Import a file or drop it anywhere in the Studio to add it to Media; drop it on the tracks to place it there too.

<p align="center"><img src="docs/art/studio.png" alt="Chomp Studio with coin pickup.wav: Media on the left lists six sounds, 01 to 06. In the middle a timeline with six green blocks, the third one selected with round fade handles. On the right the name, start, end and fades. Below, Layers with two tracks: coin pickup_01 on track 1 and coin pickup_03 on track 2, a little later and at −6 dB." width="100%"></p>

- 🧱 **Drag** a block's edges to trim it, the block itself to move it, its round handles to fade it. Drag across an empty part to add a sound
- ✂️ **Split** at the playhead (S), **join** with the next sound (J), **remove** (Delete), **undo** (Ctrl+Z)
- 🎲 **Play as in game** (G): the set at random, never the same sound twice in a row, each with a small change in pitch. Hear whether five footsteps sound like five or like one
- 🔁 **Make it loop**: crossfades the end into the start and writes loop points into the WAV
- 🧹 **Remove low rumble**: turns down what is below 80 Hz, such as handling noise and traffic
- 📜 **Name from script**: paste your lines, one per sound, and each line becomes a file name. The zip gets a `lines.csv` with the full text
- 🥞 **Layers**: put sounds on tracks and download them as one WAV. On one track they play one after another, on different tracks at the same time. Press D to repeat a sound right after itself
- 🎤 **Record**: make the sound a few times with a pause in between, stop, and every take is a block. Nothing leaves your computer
- ⌨️ **Space** plays from the playhead, also while you are on a slider. It plays the timeline or the tracks, whichever you clicked last

<p align="center"><img src="docs/art/layers.png" alt="Layers: two tracks on a shared time axis, 0.365 s in total. Track 1 holds coin pickup_01 at 0 dB, track 2 holds coin pickup_03 from 0.06 s at −6 dB. Buttons: zoom, Duplicate, Remove, Play all tracks and Download tracks as one WAV." width="100%"></p>

## 🎮 In your engine

The ⋯ menu next to Download has more ways to save.

### Godot 4: a random set

Tick **Add a Godot random set** and the zip gets an `AudioStreamRandomizer` per recording, next to its WAVs. Put the folder in your project and play it:

```gdscript
$Footsteps.stream = load("res://sfx/footsteps.tres")
$Footsteps.play()  # a different footstep each time
```

Loop points from **Make it loop** are in the WAV's `smpl` chunk. Godot reads them on import (*Loop Mode*: *Detect From WAV*, the default), so the sound loops without further setup.

### Web games: an audio sprite

**Download as audio sprite** gives one WAV with every sound and a JSON map for [Howler.js](https://howlerjs.com/) and [Phaser](https://phaser.io/):

```js
const sfx = new Howl(await (await fetch('footsteps-sprite.json')).json());
sfx.play('footsteps_03');
```

### Straight into your project

**Save into a folder** writes the files into a folder of your game, such as `assets/sfx`, so your engine picks them up. Chrome and Edge only; your browser asks for permission once.

## 🔊 Sound types

<p align="center"><img src="docs/art/types.svg" alt="Five cards: Effects −20 LUFS (UI clicks, footsteps, hits; measured over the loudest 400 ms), Voice −16, Music −20, Ambience −24 (measured over the whole sound) and Custom, from −40 to −6 LUFS." width="100%"></p>

One choice per set sets the loudness. Choose **Original level** in the Studio to keep a sound as it is.

| Type | Target | Measured over |
|---|---|---|
| Effects (default) | −20 LUFS | the loudest 400 ms ([EBU Tech 3341](https://tech.ebu.ch/docs/tech/tech3341.pdf) momentary). A sound shorter than 400 ms counts as padded with silence |
| Voice | −16 LUFS | the whole sound (integrated, ITU-R BS.1770) |
| Music | −20 LUFS | the whole sound |
| Ambience | −24 LUFS | the whole sound |
| Custom | −40 to −6 LUFS | the whole sound |

Sample peaks stay at or below −1 dBFS, so a sharp, punchy sound may end up below its target. There is no published loudness standard for single game assets; these targets are our choice, based on the [IESD mix recommendation](https://www.audiogang.org/wp-content/uploads/2015/04/IESD-Mix-Ref-Levels-v03.02.pdf) for whole games (−24 LUFS on console, −16 on mobile) with dialogue a few dB above the rest.

## 🛠️ Repository

- `site/`: the tool as published on chomp.wrongfloor.studio. Plain HTML, CSS and JavaScript, no build step, nothing to install
  - `site/src/core.js`: the audio work (find the sounds, split, fades, loudness, loops, WAV, zip). No DOM, so it runs in Node too
  - `site/src/app.js`: Chomp Trim and what both screens share (loading, playback, saving)
  - `site/src/studio.js`: Chomp Studio (timeline, panel, editing, keys, script names, recording)
  - `site/src/layers.js`: Layers in the Studio (stack sounds into one)
  - `site/src/strings.js`: every piece of interface text
  - `site/_headers`: security headers, including a CSP with `connect-src 'self'`, so the page can send only to its own address
- `worker/index.js`: the download counter. Each download sends one line such as `zip fx 6` (how it was saved, the sound type, the number of sounds) to `/count`; the Worker checks it against fixed words and stores it in Cloudflare Workers Analytics Engine. No file names, no cookie, no IP address kept
- `tests/`: `npm test` (build checks, audio tests and Worker tests, Node 22+) and `npm run test:browser` (real Chrome over the DevTools protocol: both screens, downloads, keyboard, 360 px, no requests). `npm run serve` serves `site/` with the production headers
- `docs/art/`: the pictures in this README. `node docs/art/make-art.cjs` draws the SVGs with Chomp's own core, `node docs/art/make-shots.mjs` takes the screenshots

Deploy: Cloudflare Workers with static assets (`wrangler.jsonc` publishes `./site` as files; only `/count` runs the Worker). The envelope, loudness, WAV and zip code come from [Babble Engine](https://github.com/wrongfloor-dev/babble-engine) (MIT, same maker).

## 📜 License

Code: **MIT**, see [`LICENSE`](LICENSE). The fonts (Figtree, Bagel Fat One) are under the SIL Open Font License 1.1, see `site/fonts/`. MP3s are made with [LAME](https://lame.sourceforge.io) through [lamejs](https://github.com/zhuker/lamejs) (LGPL 3.0), unchanged in `site/src/vendor/` and only loaded when you download an MP3. Sounds you process with Chomp stay **yours to use, also commercially**. No credit needed, but a mention is always welcome 💛

<p align="center">Made with 🦷 by <a href="https://wrongfloor.studio"><b>Wrong Floor</b></a> · also by us: <a href="https://babble.wrongfloor.studio/"><b>Babble Engine</b></a>, gibberish voices for your game characters</p>
