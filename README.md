# SKYBREAKER — Defend Neon City

> **VANTA vs. The Sovereign.** Pilot an experimental flight-armor suit over a burning
> neon megacity, master the **Threat Lock** system, chain Priority Threats, and bring
> down **LEVIATHAN**, a 150-meter machine titan.

**▶ Play now:** https://gautam-aman.github.io/skybreaker/

An original browser action game — Three.js + WebGL post-processing, zero asset
downloads (everything is generated procedurally in code). No install. Works on
desktop, gamepad, and touch.

### 🖥️ Desktop app

Native builds for **macOS** (DMG), **Windows** (installer), and **Linux**
(.deb/AppImage) are on the [Releases page](https://github.com/Gautam-aman/skybreaker/releases) —
same game, ~10 MB, runs offline. Or build locally: `npm run desktop:build` · dev: `npm run desktop:dev`.

![SKYBREAKER](public/og.svg)

### 🎬 Trailer

<video src="docs/media/skybreaker-trailer-web.mp4" controls muted loop playsinline width="854">
  Your browser does not support embedded video — watch the
  <a href="docs/media/skybreaker-trailer.mp4">720p trailer</a> instead.
</video>

Full 720p version for X/social: [`docs/media/skybreaker-trailer.mp4`](docs/media/skybreaker-trailer.mp4)

## The game in 10 seconds

- **Fly** a third-person chase camera through ruined skyscrapers — boost, strafe, barrel-roll with i-frames.
- **Threat Lock:** enemies about to deal heavy damage glow red/gold as **Priority Threats**. Kill them first: double score, +1 combo tier, Focus refilled. Spraying normals while a Threat lives decays your combo faster — attention wins.
- **Focus (hold RMB):** time slows to 30%, the world desaturates (threats stay in color), click up to 4 targets, release to fire homing micro-missiles. *The clip button.*
- **SKYBREAKER Beam (Q):** charges from kills; a 3-second sweeping ultimate with massive bloom, shake, and slow-mo.
- **6 missions** (60–150 s each) with briefings, 2 star objectives, and C→S+ ranks — plus **Endless Last Stand** and a seeded **Daily Challenge** (same seed worldwide, UTC date).

Enemies: Swarmers, Gunships, Shieldbearers (dome-projectors — always Priority), Lancers (telegraphed charge laser), Bombers (racing civilian zones), the LEVIATHAN multi-phase boss, and The Sovereign duelist in the finale.

## Controls

| Input | Desktop | Gamepad | Touch |
|------|---------|---------|-------|
| Steer | Mouse (pointer lock) | Right stick | Right-side swipe |
| Thrust / strafe | WASD | Left stick | Left stick |
| Rise / fall | Space / Ctrl | A / B | Stick |
| Boost | Shift | RB | BOOST button |
| Fire | LMB | RT | FIRE button |
| Focus lock + missiles | Hold RMB, click targets, release | LT, tap RT, release LT | Hold FOCUS, tap FIRE |
| SKYBREAKER Beam | Q | Y | — |
| Dodge roll (i-frames) | E | LB | DODGE button |
| Pause · Photo · Replay · Debug | Esc · P · R · F3 | Start · — · — · — | — |

Press **P** for Photo Mode (paused free camera + depth of field — HUD hides).
After a good moment, press **R** for Replay Cam: the last 10 s replays with a
cinematic orbit camera and slow-mo — built for capturing your X clip.

## Share

Results screens auto-generate a 1200×675 share card (mission, rank, score, max
combo, best-moment screenshot). Copy the image or post straight to X with one click.

## Progression

Stars unlock suit skins (5), tracer colors, Endless (clear Mission 2), and Hard
difficulty (12 stars). Ranks C/B/A/S/S+ per mission. Everything saves locally
(versioned schema, no accounts).

## Tech

- **Stack:** Vite + TypeScript (strict), Three.js, postprocessing (pmndrs),
  Howler.js (UI layer), Vitest, ESLint.
- **Rendering:** ACES tone mapping, procedural PMREM night environment, bloom /
  SMAA / vignette / grain / chromatic-aberration pulses, Focus-mode
  desaturation, Photo-Mode DoF. Instanced procedural city (~600 towers, few
  draw calls), height fog, embers, smoke, lightning. Quality tiers
  Low→Ultra with a first-load GPU benchmark + dynamic resolution that holds
  60 FPS. F3 toggles the FPS/draw-call overlay.
- **Audio:** fully synthesized Web Audio — layered SFX (explosion = crack +
  boom + debris tail) and a generative adaptive soundtrack whose layers come
  in with your combo tier.
- **Perf budget:** <300 draw calls, 870 kB bundle (260 kB gzip), zero binary assets.

```bash
npm install
npm run dev        # local dev server
npm run build      # production build (typecheck + vite)
npm run test       # Vitest unit tests (combo, threat lock, save, objectives)
npm run typecheck
npm run lint
```

## Development journey

Built in phased, conventional commits — scaffold → core logic → renderer →
city → player → combat/VFX → enemies → Threat Lock/Focus → missions → bosses →
UI → audio/share → game assembly → audit fixes. See `git log` for the full trail.

## Credits & license

All names, designs, models, textures, and audio are original and generated in
code. Fonts: Orbitron / Rajdhani (OFL). Libraries: Three.js, postprocessing,
Howler.js (MIT). Full details in [CREDITS.md](CREDITS.md). Code MIT — see
[LICENSE](LICENSE).

No franchise names, characters, logos, or likenesses are used anywhere.
