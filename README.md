# Blast Grid

A modern browser reinterpretation of the 1983 maze-bombing arcade formula
(think classic Bomber Man), with original art, sound and name.
TypeScript + Vite + Canvas 2D + Web Audio. No assets, no paid services.

## Run
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # static site in dist/
npm run build:single # one self-contained HTML file in dist-single/
```

## Modes
- **1 Player, Story**: 30 stages against enemies, classic rules below.
- **2 Players, Online**: Host a game to get a 4-letter room code (and a join link), your friend enters it on their computer or phone. Uses WebRTC via the free public PeerJS server; game data flows directly between the two browsers. The host's browser runs the match.
- **2 Players, Same computer**: same keyboard or two game controllers. Last one standing wins the round; first to 3 rounds wins. After 90 s the arena closes in from the edges (sudden death).

## Online notes
- Works from the GitHub Pages site or `npm run dev`. It does not work inside the Claude preview page, which blocks network connections.
- It first tries a direct browser-to-browser connection (WebRTC). If that can't be made within ~6 s (strict NAT, blocked UDP, mixed browsers), it automatically switches to a relay through free public MQTT brokers (shiftr.io public broker on port 443, then EMQX and HiveMQ). The badge bottom-left shows `direct` or `relay` and the delay.
- If both fail, a network is blocking it (very strict office/school Wi-Fi); try another network or a phone hotspot.
- Online controls for each player: Arrows/WASD (or touch, or a gamepad), Space bomb, X detonate, Esc leaves.

## Deploy (GitHub Pages)
Pushing to `main` builds and publishes the site via `.github/workflows/deploy.yml`.
In the repo: Settings → Pages → Source: **GitHub Actions** (once).

## Controls
Story:
- Arrows / WASD: move, Space / Z: bomb, X / Shift: detonate (Remote power-up)
- P / Esc: pause, M: sound
- Touch: on-screen pad, BOMB and DET buttons. Best held sideways (pad left, buttons right); upright shows a "turn your phone" screen, with a fullscreen-landscape button where the browser supports it (Android). Adding it to the home screen opens it in landscape on Android.
- Gamepad: stick or d-pad, A bomb, B detonate, Start pause

Battle:
- P1: WASD, Space or F bomb, G or Q detonate (gamepad 1)
- P2: Arrows, Enter or / bomb, . or Right Shift detonate (gamepad 2)

## Rules (classic)
- Bombs explode in a cross; flames stop at walls and break brick blocks.
- Bombs set each other off (chain reactions). Multiple kills in one chain double the points each time.
- The exit is hidden under one brick block; it only opens when every enemy is gone.
- Hitting the revealed exit with a blast releases extra enemies. Blasting a revealed power-up destroys it.
- Breaking blocks uncovers power-ups: every stage hides 5–8 of them (extra bombs, longer blast, sometimes speed) plus one special (kick, remote, wall pass, bomb pass, flameproof or 1-up).
- Kick: walk into a bomb to send it sliding until it hits a block, bomb, player or enemy. A sliding bomb that crosses a flame goes off.
- 200 seconds per stage; when time runs out, fast enemies swarm in.
- Losing a life drops special powers (remote, passes, flameproof) but keeps bombs, flame and speed.
- 30 stages; enemies: Drip, Moth, Hound (chases), Wisp (passes bricks), Spark (fast).

## Code
- `src/game.ts` – rules, AI, stage generation
- `src/render.ts` – procedural Canvas art, HUD, overlays
- `src/audio.ts` – synthesized SFX and chiptune loop
- `src/input.ts` – keyboard + touch
- `src/main.ts` – fixed-step loop
