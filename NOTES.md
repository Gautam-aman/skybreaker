# NOTES

## Phase 0 decisions
- GitHub repo created as `skybreaker` under the authenticated account; Vite `base: './'` so Pages works from any sub-path.
- No external binary assets: everything procedural (see CREDITS.md). HDRI replaced by a procedural gradient environment + fog for the <15 MB budget; PMREM from a generated scene.
- `gh` was available and authenticated, so repo creation proceeded non-interactively.

## Known issues / deviations (v1.0.0)
- **Pages custom domain:** the account's `systemschool.me` domain (a Vercel user site) shadows this repo's Pages URL (`gautam-aman.github.io/skybreaker/` 301s to it). The repo-level CNAME API returned 404 and could not be cleared non-interactively; the standard github.io URL works once the domain is unassigned from this repo in Settings → Pages. Game itself is unaffected (relative base).
- **Procedural environment** replaces a Poly Haven HDRI download (keeps the <15 MB budget and zero-binary-asset guarantee); visuals use fog, emissive windows, and bloom for the cinematic grade.
- **Sovereign in M6** is defeated as a duelist, then Leviathan phase 3 activates automatically — both objectives tracked in the finale completion check.
- **Replay Cam** replays recorded transforms with an orbit camera; enemy VFX state isn't re-simulated.
- Photo Mode DoF uses the postprocessing DepthOfFieldEffect via blend opacity (focus distance updated from the player distance).
- Touch devices default to Low quality tier with aim assist; gamepad fully supported except Photo/Replay keys.

## Playtest notes (Phase 14)
- Balance targets: M1 clearable first try (30 swarmers, generous shield regen); M2 teaches Priority kills with Gunships/Lancers; S-rank on M6 requires near-flawless play.
- Audit pass found and fixed a post-processing convolution merge crash, HUD pointer-event swallowing, Focus fire-edge tracking, stale spatial hash, rotated-building colliders, and spawn-inside-building cases.
