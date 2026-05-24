/**
 * Default game balance (merged with `data/gameConfig.json` — JSON wins).
 * @typedef {ReturnType<typeof mergeGameConfig>} GameConfig
 */

export const GAME_CONFIG_DEFAULTS = {
  starting: {
    lives: 5,
    wave: 1,
    /**
     * Dev / test: upgrade ids applied at run start (same effect as picking each once).
     * Use a string[] or Record<id, stackCount>.
     */
    grantedUpgrades: /** @type {string[] | Record<string, number>} */ ([]),
  },
  progression: {
    scoreBracketPerWave: 260,
    livesOnWaveClear: 1,
    maxLives: 7,
  },
  wordSpeed: {
    base: 78,
    perWave: 10,
    jitterMin: 0.82,
    jitterSpread: 0.28,
  },
  spawn: {
    intervalStartSec: 2.25,
    intervalMinSec: 0.58,
    intervalShrinkPerWaveSec: 0.08,
  },
  wrongKey: {
    speedMultiplier: 1.12,
  },
  player: {
    size: 36,
    hitRadiusExtra: 48,
  },
  spawnRing: {
    diagonalFactor: 0.34,
    extraPadding: 48,
  },
  combo: {
    killBonusDivisor: 8,
    killBonusStepPoints: 5,
    letterPopupEvery: 5,
    killExtraPopupMinCombo: 10,
  },
  scoring: {
    killBasePoints: 10,
  },
  time: {
    maxFrameDeltaSec: 0.05,
  },
  ui: {
    wordFontSize: 13,
    hudFontSize: 10,
    padX: 10,
    padY: 6,
  },
  upgrades: {
    offerCount: 3,
    /** Vampire Survivors-style: max distinct upgrade types; after that only level-ups of owned types. 0 = unlimited. */
    maxUniqueTypes: 8,
  },
  chaos: {
    /** Run seconds before cracked cards appear in the shop */
    crackedAfterSec: 75,
    /** After cracked mode: extra free upgrade pick every N seconds */
    bonusPickEverySec: 58,
    /** One-time +1 pick when cracked mode first turns on */
    firstUnlockBonusPick: true,
    /** After this many seconds, synergy bonuses tick a bit harder (optional feel) */
    frenzyAfterSec: 150,
  },
  /** Green "chicken" words: heal when fully typed (Vampire Survivors-style). */
  pickups: {
    healWordChance: 0.042,
    healAmount: 1,
    maxHealWordsOnScreen: 2,
  },
  /**
   * Balance / VFX testing. Only applies when `enabled` is true.
   * @type {{
   *   enabled?: boolean,
   *   freezeWords?: boolean,
   *   noWordDamage?: boolean,
   *   noWrongKeySpeed?: boolean,
   *   spawnIntervalMul?: number,
   *   fakeRunTimeSec?: number,
   *   crackedShopUnlocked?: boolean,
   *   manualSpawn?: boolean,
   *   skipUpgradePick?: boolean,
   * }}
   */
  debug: {
    enabled: false,
    freezeWords: false,
    noWordDamage: false,
    noWrongKeySpeed: false,
    spawnIntervalMul: 1,
    fakeRunTimeSec: 0,
    crackedShopUnlocked: false,
    /** When `enabled`: if not `false`, no auto-spawn — use the right-hand debug spawner. */
    manualSpawn: true,
    /** When `enabled`: no upgrade card screen — pending picks become score (like BUILD MAX). */
    skipUpgradePick: false,
  },
};

/**
 * @param {Record<string, unknown>} [user]
 */
export function mergeGameConfig(user) {
  const u = user && typeof user === "object" ? user : {};
  const d = GAME_CONFIG_DEFAULTS;
  return {
    starting: { ...d.starting, ...(/** @type {object} */ (u.starting) || {}) },
    progression: {
      ...d.progression,
      ...(/** @type {object} */ (u.progression) || {}),
    },
    wordSpeed: { ...d.wordSpeed, ...(/** @type {object} */ (u.wordSpeed) || {}) },
    spawn: { ...d.spawn, ...(/** @type {object} */ (u.spawn) || {}) },
    wrongKey: { ...d.wrongKey, ...(/** @type {object} */ (u.wrongKey) || {}) },
    player: { ...d.player, ...(/** @type {object} */ (u.player) || {}) },
    spawnRing: { ...d.spawnRing, ...(/** @type {object} */ (u.spawnRing) || {}) },
    combo: { ...d.combo, ...(/** @type {object} */ (u.combo) || {}) },
    scoring: { ...d.scoring, ...(/** @type {object} */ (u.scoring) || {}) },
    time: { ...d.time, ...(/** @type {object} */ (u.time) || {}) },
    ui: { ...d.ui, ...(/** @type {object} */ (u.ui) || {}) },
    upgrades: {
      ...d.upgrades,
      ...(/** @type {object} */ (u.upgrades) || {}),
    },
    chaos: {
      ...d.chaos,
      ...(/** @type {object} */ (u.chaos) || {}),
    },
    pickups: {
      ...d.pickups,
      ...(/** @type {object} */ (u.pickups) || {}),
    },
    debug: {
      ...d.debug,
      ...(typeof u.debug === "object" && u.debug ? u.debug : {}),
    },
  };
}
