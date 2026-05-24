# Censor Type — jam base

**Phaser 3** fullscreen prototype for **Lame Jam 62** (**censorship** theme): words drift toward the center; you **censor** them by typing in time; **Press Start 2P**, player arrow, hit/kill/miss VFX, letter **combo**, **click-to-focus**, **Vampire Survivors**-style upgrades on wave-ups.

**Focus:** Click a word so keys go to it when several words want the same letter. If the letter matches a *different* word but not your focused one, it counts as a **miss** and focus stays (no silent switch). Click empty space to clear focus. **Escape** toggles **pause** during a run (not while choosing an upgrade); the pause overlay lists **all upgrades** — hover or tap a name for its description and your stack count on this run. **Edge markers:** small triangles on the border point toward words that are still fully off-screen (orange = normal, green = heal); capped so the HUD stays readable.

## Run locally

ES modules do not load from `file://`. Serve the folder:

```bash
cd /home/paul/Documents/alemjam
npx --yes serve .
```

Open the printed URL (often `http://localhost:3000`).

## Balance (`data/gameConfig.json`)

Edit this file and refresh the page (Phaser loads it in `preload`). Omitted keys fall back to `js/gameConfig.js` (`GAME_CONFIG_DEFAULTS`).

| Block | What it does |
|--------|----------------|
| `starting` | Initial `lives`, `wave`, and optional **`grantedUpgrades`**: array of upgrade ids (each applied once at run start, like picking them) or object `{ "id": stackCount }` for testing |
| `progression` | `scoreBracketPerWave` (score needed to bump wave), `livesOnWaveClear`, `maxLives` |
| `wordSpeed` | `base` + `(wave-1)*perWave` pixels/s; `jitterMin` / `jitterSpread` random multiplier per word |
| `spawn` | Seconds between spawns: starts at `intervalStartSec`, shrinks by `intervalShrinkPerWaveSec`, floor `intervalMinSec` |
| `wrongKey` | `speedMultiplier` applied on typo to the word you were typing (focus or partial word) |
| `player` | `size` (half used for core hit), `hitRadiusExtra` (base distance before a word counts as a hit); upgrade **grace** subtracts from that distance |
| `spawnRing` | Word spawn distance: `hypot(screen)*diagonalFactor + extraPadding` |
| `combo` | Kill bonus: every `killBonusDivisor` combo letters → `killBonusStepPoints` pts; combo popups |
| `scoring` | `killBasePoints` + word length on clear |
| `time` | `maxFrameDeltaSec` cap for stability |
| `ui` | `wordFontSize`, `hudFontSize`, `padX`, `padY` for word boxes |
| `upgrades` | `offerCount` (cards per choice), **`maxUniqueTypes`** (VS-style: max **distinct** upgrades you can own; after that only **levels** of those types appear; extra picks when everything is maxed become **score** via `BUILD MAX`) — set `0` for unlimited types |
| `pickups` | **`healWordChance`** (0–1, per spawn roll for a green heal word), **`healAmount`** (HP restored when you finish typing it), **`maxHealWordsOnScreen`** — VS-style green “chicken” |
| `debug` | **Power testing** — nothing applies until **`enabled`** is `true`. See README § Debug. |

## Debug (`debug` in `gameConfig.json`)

Turn on with **`"enabled": true`**. All other fields are optional.

During a **run**, the HUD also lists owned upgrades under **BUILD**. With **`debug.enabled`**, a **--- DBG STATS ---** block shows effective **runMods** (speeds, hit radius, typo, score…), **synergy bonuses** (FRENZY, +k blast/burn/chain, multipliers), and derived parameters for active upgrades (orbits, combo blast `k`, chain, burn, suffix, shield). The **`words MANUAL panel`** vs **`words AUTO`** line tells you whether words come from the **HTML panel** (manual spawn) or **automatic spawn**. In-game, the debug panel on the right also lets you toggle **normal mode** (auto spawn), **skip upgrade screen**, etc., without editing JSON.

| Key | Effect |
|-----|--------|
| `manualSpawn` | If **`true`** (default with debug): **no auto-spawn**; the **Spawn** panel is used to spawn words. If **`false`**: auto spawn like a normal run (other debug options still apply). **In-game**, the **“Normal mode (auto spawn)”** checkbox in the debug panel changes this without reloading. The same panel has **Wave − / +** to raise or lower the wave number (difficulty / interval / speed of upcoming spawns). Custom word + **Frozen** / **High-contrast** / **Heal**, **Spawn**, shortcuts, **eraser**, **spawn position**; **upgrades** panel bottom-right (see previous column). |
| `freezeWords` | With **manual spawn**: words no longer move; they **spawn on a ring inside the visible area**. With **normal mode** (auto spawn), this flag **no longer freezes** words (you can keep `freezeWords: true` in JSON when switching back to manual). Orbits / shards unchanged. |
| `noWordDamage` | Center contact: no HP loss or game over (no hit VFX; shield not consumed; words are still removed). |
| `noWrongKeySpeed` | Wrong key: the targeted word no longer gets the speed multiplier. |
| `spawnIntervalMul` | Multiplies time between spawns (e.g. `3` = three times slower). |
| `fakeRunTimeSec` | Adds fake “run seconds” for **CHAOS** / **frenzy** / cracked cards (with `crackedShopUnlocked` or once the threshold is reached). |
| `crackedShopUnlocked` | **Cracked** upgrades can appear from the start (as if chaos time had already passed). |
| `skipUpgradePick` | If **`true`**: **no upgrade choice screen** (wave / chaos bonus) — each pending pick becomes **score** (same formula as **BUILD MAX**: `35 + wave×12` per pick). **In-game**, **“Skip upgrade screen (level up)”** in the debug panel. **Upgrades** in the **HTML panel** (bottom-right) remain available for testing. |

Example for testing chain / blast without pressure:

```json
"debug": {
  "enabled": true,
  "freezeWords": true,
  "noWordDamage": true,
  "spawnIntervalMul": 2
}
```

## Upgrades (Vampire Survivors–style)

When your **wave** goes up (score crosses `wave × scoreBracketPerWave`), the game **pauses** and you get **one pick** among random upgrades (`offerCount` in config). Click a card or press **Q / W / E** (also **1 / 2 / 3**). Stacks are shown as **LV** on the card. Same rules as VS: harder waves, but you get stronger over the run. In `js/upgrades.js`, a **negative `maxStacks`** (e.g. **`-1`**) means **no stack cap** for the shop pool, `starting.grantedUpgrades`, and the debug upgrade panel (some effects still have internal limits, e.g. orbit projectile counts).

**Green words** (chicken-style): some spawns are **heal pickups** — finish typing them to restore **HP** (`pickups.healAmount`, capped at max lives). They give **score** too but do **not** trigger burn / suffix / blast chains (no fake “kill” proc). Tune rate with **`pickups.healWordChance`** and **`maxHealWordsOnScreen`**.

**Cracked cards** (gold border) appear in the mix after **`chaos.crackedAfterSec`** seconds of active run time — stronger stat bumps and silly effects (e.g. **+1 extra pick now**). You also get **bonus level-up picks** on a timer once chaos is live. HUD shows **`CHAOS Ns`** when cracked mode is active.

**Synergies (no extra card — automatic):** **Blast + burn** — bigger blast and burn target counts. **Chain + burn** — more chain targets and burn targets. **Suffix + blast** — bigger blast. **Suffix + burn** — longer suffix cap. After **`chaos.frenzyAfterSec`**, synergy numbers tick up a bit again (Vampire Survivor “you’ve been here long enough” energy).

**Special powers (stack with LV):** **Combo blast** — 3 words typed in a row without a miss triggers an explosion on closest words. **Suffix slayer** — finishing a word also clears every other word sharing the same ending (suffix length grows with stacks). **Chain lightning** — each correct letter chains to **nearby** other words and **removes letters from the end** of their text (only the untyped tail; your typed prefix is unchanged), so it no longer competes for the “same next letter” as your focus target. **Backspace shield** — shield charges block wrong-key penalties and hits; combo milestones refill shields. **Burn word** — killing a word briefly slows closest words. **Orbit shards** — crystals spin around you and **destroy** words they touch (same burn/suffix/blast chain as a typed kill). **Orbit wisps** — wider orbit, **slows** brushed words (purple outline while slowed).

## Files

| File | Role |
|------|------|
| `index.html` | Fullscreen + **Phaser** (CDN) |
| `css/style.css` | `#game` fills the viewport |
| `js/main.js` | Phaser scene: spawn, collisions, keyboard, focus, FX |
| `js/words.js` | Main word pool (censorship theme) + separate **`HEAL_WORDS`** for green heal words; `pickRandomWordForWave` / `pickHealCandidateText` (length scales with wave) |
| `data/gameConfig.json` | **Difficulty & tuning** (speed, spawn, combo, lives…) — merged with defaults in `js/gameConfig.js` |
| `js/upgrades.js` | **Vampire Survivor-style upgrades** (definitions + roll) |
| `js/gameConfig.js` | Default values + `mergeGameConfig()` if JSON omits keys |

## Credits (pre-made assets)

- **[Phaser 3](https://phaser.io/)** — game framework (CDN build).
- **[Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P)** — Google Fonts.

## Ideas next

- Multiplayer (WebSocket + rooms)
- Dash + speed-up on miss (tweak `wrongKey` / `wordSpeed` in `data/gameConfig.json`)
