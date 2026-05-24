import {
  ALL_WORDS,
  pickRandomWordForWave,
  pickHealCandidateText,
} from "./words.js";
import { mergeGameConfig } from "./gameConfig.js";
import {
  ALL_UPGRADE_DEFS,
  countOwnedUpgradeTypes,
  formatOwnedUpgradesForHud,
  formatUpgradeCardTitle,
  getUpgradeDefById,
  isCrackedUpgrade,
  rollUpgradeOffers,
  upgradeAtMaxStacks,
  upgradeSlotCap,
} from "./upgrades.js";

/* global Phaser */
if (typeof Phaser === "undefined") {
  throw new Error("Phaser is missing — include phaser.min.js before main.js.");
}

/** Pixel font (Google Fonts, linked in index.html) */
const FONT = '"Press Start 2P", monospace';

/**
 * Font sizes (px) for main menu, upgrade pick, pause, game over — not in-run HUD,
 * word labels, combo line, or upgrade progress bar.
 */
const SCREEN_UI = {
  menuTitle: 14,
  menuHint: 9,
  pickTitle: 11,
  pickSub: 7,
  pickKey: 8,
  pickName: 8,
  pickHint: 6,
  pickStack: 6,
  pauseTitle: 18,
  pauseSub: 11,
  pauseCell: 11,
  pauseTooltip: 11,
  gameOverTitle: 19,
  gameOverSub: 11,
};

/** Target for debug panel MAX button when maxStacks is negative (aligned with grantedUpgrades, 99). */
const DEBUG_UPGRADE_PANEL_FILL_CAP = 99;

class MainScene extends Phaser.Scene {
  constructor() {
    super({ key: "Main" });
  }

  preload() {
    this.load.json("gameCfg", "data/gameConfig.json");
  }

  hitDist() {
    const core =
      this.cfg.player.size * 0.5 + this.cfg.player.hitRadiusExtra;
    const grace = this.runMods?.hitRadiusBonus ?? 0;
    // Upgrades add to `grace` → subtract from collision radius (easier, not bigger hurtbox).
    return Math.max(this.cfg.player.size * 0.5 + 10, core - grace);
  }

  get cx() {
    return this.scale.width * 0.5;
  }

  get cy() {
    return this.scale.height * 0.5;
  }

  spawnRadius() {
    return (
      Math.hypot(this.scale.width, this.scale.height) *
        this.cfg.spawnRing.diagonalFactor +
      this.cfg.spawnRing.extraPadding
    );
  }

  /**
   * Debug + freeze: ring fully inside the viewport (not off-screen at the far spawn band).
   */
  debugFrozenVisibleSpawnRadius() {
    const pad = 80;
    const halfW = Math.max(48, this.scale.width * 0.5 - pad);
    const halfH = Math.max(48, this.scale.height * 0.5 - pad);
    const lim = Math.min(halfW, halfH);
    const minR = this.hitDist() + 48;
    const r = lim * (0.3 + Math.random() * 0.42);
    return Phaser.Math.Clamp(r, minR, lim - 16);
  }

  /** Spawn distance for a new word (normal ring vs visible ring when frozen debug + spawn manuel). */
  spawnRadiusForNewWord() {
    if (
      this.cfg.debug?.enabled &&
      this.cfg.debug.freezeWords &&
      this.debugManualSpawnOnly()
    ) {
      return this.debugFrozenVisibleSpawnRadius();
    }
    return this.spawnRadius();
  }

  isDebugMode() {
    return !!this.cfg.debug?.enabled;
  }

  /** Real run time + optional `debug.fakeRunTimeSec` when debug is on. */
  effectiveDebugRunTimeSec() {
    const base = this.runTimeSec || 0;
    if (!this.isDebugMode()) return base;
    const add =
      typeof this.cfg.debug.fakeRunTimeSec === "number"
        ? this.cfg.debug.fakeRunTimeSec
        : 0;
    return base + add;
  }

  debugManualSpawnOnly() {
    const d = this.cfg.debug;
    return !!(d?.enabled && d.manualSpawn !== false);
  }

  /**
   * Per-word freeze: explicit true/false from debug spawner, otherwise `freezeWords` from JSON
   * **only** when manual spawn is active (normal / auto mode → words still move).
   * @param {typeof this.wordRows[0]} w
   */
  wordRowFrozen(w) {
    if (w.spawnFrozen === true) return true;
    if (w.spawnFrozen === false) return false;
    return !!(
      this.cfg.debug?.enabled &&
      this.cfg.debug.freezeWords &&
      this.debugManualSpawnOnly()
    );
  }

  create() {
    const raw = this.cache.json.get("gameCfg");
    this.cfg = mergeGameConfig(
      raw && typeof raw === "object" ? raw : {}
    );

    /** @type {{ id: number, text: string, progress: number, speed: number, dirX: number, dirY: number, container: Phaser.GameObjects.Container, typedText: Phaser.GameObjects.Text, restText: Phaser.GameObjects.Text, bg: Phaser.GameObjects.Rectangle, burnUntil: number, burnSlow: number, orbitSlowUntil?: number, orbitSlowMul?: number, isHealWord?: boolean, roughVisual?: boolean, spawnFrozen?: boolean }[]} */
    this.wordRows = [];
    this.spawnAcc = 0;
    this.nextId = 1;
    this.wave = this.cfg.starting.wave;
    this.lives = this.cfg.starting.lives;
    this.score = 0;
    this.running = false;
    this.gameOverShown = false;
    /** Correct letters in a row (reset on miss or word reaching you) */
    this.letterCombo = 0;
    /** Clicked word id: that word gets keys first if its next letter matches */
    this.focusId = /** @type {number | null} */ (null);

    this.upgradeStacks = /** @type {Record<string, number>} */ ({});
    this.pendingUpgradePicks = 0;
    this.upgradePickOpen = false;
    this.currentOffers = [];
    this.upgradePickLayer = /** @type {Phaser.GameObjects.Container | null} */ (
      null
    );
    this.wordsClearedStreak = 0;
    this.shieldCharges = 0;
    this.maxShield = 0;
    this.runTimeSec = 0;
    this.chaosPickAcc = 0;
    this.chaosUnlockGiven = false;
    this.resetProgressionMods();

    /** @type {{ gfx: Phaser.GameObjects.Arc, angle: number, cd: number }[]} */
    this.orbitShards = [];
    /** @type {{ gfx: Phaser.GameObjects.Arc, angle: number, cd: number }[]} */
    this.orbitWisps = [];

    this.dangerGfx = this.add.graphics();
    this.dangerGfx.setDepth(1);

    this.offscreenAlertGfx = this.add.graphics();
    this.offscreenAlertGfx.setDepth(42);
    this.offscreenAlertGfx.setScrollFactor(0);

    this.player = this.add.container(this.cx, this.cy);
    this.player.setDepth(50);
    /** Isosceles tip at +X; drawn so centroid is (0,0) for stable rotation. */
    /** @type {Phaser.GameObjects.Graphics} */
    this.playerArrow = this.add.graphics();
    this.player.add(this.playerArrow);
    this.drawPlayerArrow(0x8df0c2);

    this.hud = this.add
      .text(12, 10, "", {
        fontFamily: FONT,
        fontSize: this.cfg.ui.hudFontSize,
        color: "#7a8a9a",
        lineSpacing: 4,
        wordWrap: {
          width: Math.min(320, Math.max(160, this.scale.width * 0.38)),
        },
      })
      .setScrollFactor(0)
      .setDepth(2000);

    this.menuLayer = this.add.container(0, 0);
    this.menuLayer.setDepth(3000);
    this.menuLayer.setScrollFactor(0);

    const w = this.scale.width;
    const h = this.scale.height;
    const block = this.add
      .rectangle(w * 0.5, h * 0.5, w, h, 0x060608, 0.88)
      .setScrollFactor(0);
    const title = this.add
      .text(
        w * 0.5,
        h * 0.34,
        "CENSOR TYPE GAME\n\nSPACE OR CLICK\nTO PLAY",
        { 
          fontFamily: FONT,
          fontSize: SCREEN_UI.menuTitle,
          color: "#e8e6e3",
          align: "center",
          lineSpacing: 8,
        }
      )
      .setOrigin(0.5)
      .setScrollFactor(0);
    const hint = this.add
      .text(
        w * 0.5,
        h * 0.52,
        [
          "Type words before they reach the center.",
          "Green words heal HP.",
          "Click a word to focus when letters clash.",
          "ESC = pause.",
          "",
          "Small edge markers show where",
          "off-screen words are coming from.",
        ].join("\n"),
        {
          fontFamily: FONT,
          fontSize: SCREEN_UI.menuHint,
          color: "#7a8c9a",
          align: "center",
          lineSpacing: 5,
          wordWrap: { width: Math.min(420, w * 0.88) },
        }
      )
      .setOrigin(0.5)
      .setScrollFactor(0);
    this.menuLayer.add([block, title, hint]);
    this.menuTitle = title;
    this.menuHint = hint;
    this.menuBlock = block;

    this.debugSpawnPanelEl = /** @type {HTMLDivElement | null} */ (null);
    this.debugUpgradesPanelEl = /** @type {HTMLDivElement | null} */ (null);
    this._debugSpawnListener = null;
    this._debugPanelRemoveListeners = /** @type {(() => void)[]} */ ([]);
    this.debugEraserOn = false;
    this.debugAwaitingSpawnClick = false;
    this.debugFixedSpawnWorld = /** @type {{ x: number, y: number } | null} */ (null);

    const barW = Math.min(560, this.scale.width * 0.72);
    const barY = this.scale.height - 16;
    const barX = (this.scale.width - barW) * 0.5;
    this.upgradeBarBg = this.add
      .rectangle(barX + barW * 0.5, barY, barW, 10, 0x101218, 0.92)
      .setStrokeStyle(1, 0x3a4a5a, 0.95)
      .setScrollFactor(0)
      .setDepth(2500)
      .setVisible(false);
    this.upgradeBarFill = this.add
      .rectangle(barX + 1, barY, 2, 8, 0x55ccaa, 1)
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(2501)
      .setVisible(false);
    this.upgradeBarLabel = this.add
      .text(this.scale.width * 0.5, barY - 8, "", {
        fontFamily: FONT,
        fontSize: 6,
        color: "#5a6a78",
      })
      .setOrigin(0.5, 1)
      .setScrollFactor(0)
      .setDepth(2502)
      .setVisible(false);

    this.comboScoreHud = this.add
      .text(this.scale.width * 0.5, this.scale.height - 44, "", {
        fontFamily: FONT,
        fontSize: 6,
        color: "#6a8a9a",
        align: "center",
        lineSpacing: 2,
      })
      .setOrigin(0.5, 1)
      .setScrollFactor(0)
      .setDepth(2498)
      .setVisible(false);

    this.runPaused = false;
    /** @type {Phaser.GameObjects.Container | null} */
    this.pauseRunLayer = null;
    /** @type {Phaser.GameObjects.Rectangle | null} */
    this.pauseRunBg = null;
    /** @type {Phaser.GameObjects.Text | null} */
    this.pauseRunTitleText = null;
    /** @type {Phaser.GameObjects.Text | null} */
    this.pauseRunHelpText = null;
    /** @type {{ text: Phaser.GameObjects.Text, def: (typeof ALL_UPGRADE_DEFS)[number] }[] | null} */
    this.pauseRunUpgradeCells = null;
    /** @type {Phaser.GameObjects.Rectangle | null} */
    this.pauseRunTooltipBg = null;
    /** @type {Phaser.GameObjects.Text | null} */
    this.pauseRunTooltipText = null;
    /** @type {(typeof ALL_UPGRADE_DEFS)[number] | null} */
    this._pauseTooltipCurrentDef = null;
    /** @type {Phaser.Time.TimerEvent | null} */
    this._pauseUpgradeTipTimer = null;

    this.input.keyboard?.on("keydown", this.onGlobalKey, this);
    this.input.on("pointerdown", (pointer) => this.onPointerDown(pointer));

    this.scale.on("resize", this.onResize, this);
    this.initDebugSpawnUi();
    this.syncLayout();
    this.drawDangerZone();
    this.refreshHud();
  }

  onResize() {
    this.syncLayout();
    this.drawDangerZone();
    this.hud.setStyle({
      wordWrap: {
        width: Math.min(320, Math.max(160, this.scale.width * 0.38)),
      },
    });
    this.refreshHud();
    if (this.upgradePickOpen && this.currentOffers.length > 0) {
      this.buildUpgradePickUi(this.currentOffers);
    }
    if (this.menuLayer?.visible) {
      const w = this.scale.width;
      const h = this.scale.height;
      this.menuBlock.setPosition(w * 0.5, h * 0.5);
      this.menuBlock.setSize(w, h);
      this.menuTitle.setPosition(w * 0.5, h * 0.34);
      this.menuHint.setPosition(w * 0.5, h * 0.52);
      this.menuHint.setStyle({
        wordWrap: { width: Math.min(420, w * 0.88) },
      });
    }
    if (this.gameOverLayer?.visible) {
      this.positionGameOverLayer();
    }
    if (this.pauseRunLayer) {
      this.repositionPauseRunOverlay();
    }
  }

  syncLayout() {
    this.player.setPosition(this.cx, this.cy);
  }

  /**
   * Word the arrow should point at: focus, or unique partial type, or most-advanced partial, else closest.
   * @returns {typeof this.wordRows[0] | null}
   */
  getAimWordRow() {
    if (this.focusId != null) {
      const r = this.wordRows.find((w) => w.id === this.focusId);
      if (r) return r;
    }
    const partial = this.wordRows.filter((w) => w.progress > 0);
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) {
      return partial.reduce((a, b) =>
        b.progress / b.text.length > a.progress / a.text.length ? b : a
      );
    }
    let best = null;
    let bestD = Infinity;
    for (const w of this.wordRows) {
      const d = this.distToPlayer(w);
      if (d < bestD) {
        bestD = d;
        best = w;
      }
    }
    return best;
  }

  /**
   * Word that should take the typo speed hit: focus, or word(s) already being typed — never a random idle word.
   * @returns {typeof this.wordRows[0] | null}
   */
  getWrongKeyVictimRow() {
    if (this.focusId != null) {
      const r = this.wordRows.find((w) => w.id === this.focusId);
      if (r) return r;
    }
    const partial = this.wordRows.filter((w) => w.progress > 0);
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) {
      return partial.reduce((a, b) =>
        b.progress / b.text.length > a.progress / a.text.length ? b : a
      );
    }
    return null;
  }

  /**
   * @param {number} dt
   */
  refreshPlayerAim(dt) {
    const row = this.getAimWordRow();
    if (!row) return;
    const tx = row.container.x;
    const ty = row.container.y;
    const target = Math.atan2(
      ty - this.player.y,
      tx - this.player.x
    );
    let diff = target - this.player.rotation;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const maxStep = 7 * dt;
    this.player.rotation += Phaser.Math.Clamp(diff, -maxStep, maxStep);
  }

  drawDangerZone() {
    this.dangerGfx.clear();
    this.dangerGfx.lineStyle(2, 0xff3355, 0.22);
    this.dangerGfx.strokeCircle(this.cx, this.cy, this.hitDist());
  }

  resetProgressionMods() {
    this.runMods = {
      wordMoveMul: 1,
      spawnIntervalMul: 1,
      /** Subtracted in hitDist() — larger = smaller hurt radius (easier). */
      hitRadiusBonus: 0,
      wrongKeySoft: 1,
      scoreMul: 1,
      maxLivesBonus: 0,
      comboBonusAdd: 0,
    };
  }

  /** Apply `starting.grantedUpgrades` from config (dev / balance testing). */
  applyGrantedUpgradesFromConfig() {
    const g = this.cfg.starting?.grantedUpgrades;
    if (g == null) return;
    /** @type {string[]} */
    const ids = [];
    if (Array.isArray(g)) {
      for (const x of g) {
        if (typeof x === "string" && x) ids.push(x);
      }
    } else if (typeof g === "object") {
      for (const [k, v] of Object.entries(g)) {
        if (!k) continue;
        const n =
          typeof v === "number" && v > 0 ? Math.min(99, Math.floor(v)) : 1;
        for (let i = 0; i < n; i++) ids.push(k);
      }
    }
    for (const id of ids) {
      const def = getUpgradeDefById(id);
      if (!def) {
        console.warn("[gameConfig] unknown grantedUpgrade id:", id);
        continue;
      }
      const cur = this.upgradeStacks[id] || 0;
      if (upgradeAtMaxStacks(def, cur)) continue;
      def.apply(this);
      this.upgradeStacks[id] = cur + 1;
    }
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
  }

  getEffectiveMaxLives() {
    return (
      this.cfg.progression.maxLives + (this.runMods?.maxLivesBonus ?? 0)
    );
  }

  /**
   * Extra power when certain upgrades are combined (+ late-run frenzy).
   */
  synergyBonuses() {
    const s = this.upgradeStacks;
    const blast = s.combo_blast || 0;
    const burn = s.burn_word || 0;
    const chain = s.chain_lightning || 0;
    const sfx = s.suffix_slayer || 0;
    const frenzy =
      this.effectiveDebugRunTimeSec() >=
      (this.cfg.chaos?.frenzyAfterSec ?? 150);
    const fz = frenzy ? 1 : 0;

    let blastExtraK = fz * 2;
    let burnExtraK = fz * 2;
    let chainExtraK = fz;
    let chainMulBoost = frenzy ? 0.92 : 1;
    let killScoreMul = 1;
    let suffixExtraLen = 0;

    if (blast > 0 && burn > 0) {
      const m = Math.min(blast, burn);
      blastExtraK += 2 + m;
      burnExtraK += 1 + m;
    }
    if (chain > 0 && burn > 0) {
      chainExtraK += 1;
      burnExtraK += 1;
    }
    if (sfx > 0 && blast > 0) {
      blastExtraK += 2;
    }
    if (sfx > 0 && burn > 0) {
      suffixExtraLen += 1;
    }
    return {
      blastExtraK,
      burnExtraK,
      chainExtraK,
      chainMulBoost,
      killScoreMul,
      suffixExtraLen,
    };
  }

  /**
   * When `debug.enabled`: numeric recap of runMods + synergies + key proc params.
   */
  formatDebugUpgradeStatsBlock() {
    if (!this.cfg.debug?.enabled) return "";
    const rm = this.runMods || {};
    const syn = this.synergyBonuses();
    const nz = (v, dec = 2) =>
      typeof v === "number" && Number.isFinite(v) ? v.toFixed(dec) : String(v);
    const frenzy =
      this.effectiveDebugRunTimeSec() >=
      (this.cfg.chaos?.frenzyAfterSec ?? 150);
    const baseSpd =
      this.cfg.wordSpeed.base +
      (this.wave - 1) * this.cfg.wordSpeed.perWave;
    const minJ = this.cfg.wordSpeed.jitterMin;
    const maxJ = minJ + this.cfg.wordSpeed.jitterSpread;
    const wm = rm.wordMoveMul ?? 1;
    const typoMult =
      1 +
      (this.cfg.wrongKey.speedMultiplier - 1) * (rm.wrongKeySoft ?? 1);

    const lines = [
      "--- DBG STATS ---",
      this.debugManualSpawnOnly() ? "words MANUAL panel" : "words AUTO",
      `mods word×${nz(wm)} spawn×${nz(rm.spawnIntervalMul ?? 1)}`,
      `hitBonus ${rm.hitRadiusBonus | 0} hitR ${nz(this.hitDist(), 0)}px`,
      `typoSoft×${nz(rm.wrongKeySoft ?? 1)} missSpd×${nz(typoMult)}`,
      `score×${nz(rm.scoreMul ?? 1)} maxHP+${rm.maxLivesBonus | 0} combo+${rm.comboBonusAdd | 0}`,
      `spawn ${nz(this.spawnInterval(), 2)}s effMaxHP ${this.getEffectiveMaxLives()}`,
      `newSpd ${nz(baseSpd * minJ * wm, 0)}-${nz(baseSpd * maxJ * wm, 0)}`,
      `syn FRENZY ${frenzy ? "ON" : "off"} +blastK${syn.blastExtraK} +burnK${syn.burnExtraK} +chainK${syn.chainExtraK}`,
      `syn kill×${nz(syn.killScoreMul)} chainM×${nz(syn.chainMulBoost)} sfx+${syn.suffixExtraLen}`,
    ];

    const os = this.upgradeStacks.orbit_shards || 0;
    if (os > 0) {
      const want = Math.min(10, os);
      lines.push(
        `shards ${this.orbitShards.length}/${want} R${70 + os * 10} ω${nz(1.1 + os * 0.16, 2)}`
      );
    }
    const ow = this.upgradeStacks.orbit_wisps || 0;
    if (ow > 0) {
      const wantw = Math.min(8, ow);
      lines.push(
        `wisps ${this.orbitWisps.length}/${wantw} R${96 + ow * 11} slow^${nz(0.9 - Math.min(0.06, ow * 0.01), 3)}`
      );
    }

    const cb = this.upgradeStacks.combo_blast || 0;
    if (cb > 0) {
      const k = 3 + cb * 2 + syn.blastExtraK;
      lines.push(`comboBlast k=${k} (need streak≥2)`);
    }

    const cl = this.upgradeStacks.chain_lightning || 0;
    if (cl > 0) {
      const strip = Math.min(2, Math.max(1, 1 + Math.floor((cl - 1) / 3)));
      const kmax =
        1 + Math.floor(cl * 0.5) + Math.floor(syn.chainExtraK * 0.5);
      lines.push(`chain max${kmax} tgt −${strip} tail (nerfed)`);
    }

    const bw = this.upgradeStacks.burn_word || 0;
    if (bw > 0) {
      const k = 2 + bw * 2 + syn.burnExtraK;
      const slow = Math.pow(0.88, bw);
      lines.push(`burn k=${k} slow×${nz(slow, 3)} 2800ms`);
    }

    const sfx = this.upgradeStacks.suffix_slayer || 0;
    if (sfx > 0) {
      const cap = 6 + syn.suffixExtraLen;
      const sl = Math.min(cap, 2 + sfx + syn.suffixExtraLen);
      lines.push(`suffix len ${sl} (cap ${cap})`);
    }

    const bs = this.upgradeStacks.backshield || 0;
    if (bs > 0) {
      lines.push(`shield ${this.shieldCharges ?? 0}/${this.maxShield ?? 0}`);
    }

    return `\n${lines.join("\n")}`;
  }

  destroyUpgradePickUi() {
    if (this.upgradePickLayer) {
      this.upgradePickLayer.destroy(true);
      this.upgradePickLayer = null;
    }
  }

  /**
   * @param {object[]} offers
   */
  buildUpgradePickUi(offers) {
    this.destroyUpgradePickUi();
    const w = this.scale.width;
    const h = this.scale.height;
    const layer = this.add.container(0, 0);
    layer.setDepth(4500);
    layer.setScrollFactor(0);
    this.upgradePickLayer = layer;

    const dim = this.add
      .rectangle(w * 0.5, h * 0.5, w, h, 0x040408, 0.92)
      .setScrollFactor(0);
    layer.add(dim);

    const hasCracked = offers.some((d) => isCrackedUpgrade(d));
    const title = this.add
      .text(
        w * 0.5,
        h * 0.12,
        hasCracked
          ? "LEAK PATCH - PICK ONE"
          : "FILTER UP - PICK ONE",
        {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pickTitle,
          color: hasCracked ? "#ffcc66" : "#ffdd88",
          align: "center",
        }
      )
      .setOrigin(0.5)
      .setScrollFactor(0);
    layer.add(title);

    const sub = this.add
      .text(
        w * 0.5,
        h * 0.18,
        hasCracked
          ? "GOLD = BROKEN FILTER CARDS"
          : "CLICK A CARD  OR  Q / W / E",
        {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pickSub,
          color: "#6a7080",
          align: "center",
          wordWrap: { width: w - 40 },
        }
      )
      .setOrigin(0.5)
      .setScrollFactor(0);
    layer.add(sub);

    const n = offers.length;
    const cardW = Math.min(200, (w - 48) / Math.max(n, 1) - 12);
    const gap = 12;
    const totalW = n * cardW + (n - 1) * gap;
    const x0 = w * 0.5 - totalW * 0.5 + cardW * 0.5;
    const keys = ["Q", "W", "E"];

    offers.forEach((def, i) => {
      const cx = x0 + i * (cardW + gap);
      const cy = h * 0.52;
      const cracked = isCrackedUpgrade(def);
      const card = this.add
        .rectangle(cx, cy, cardW, 140, cracked ? 0x2a1810 : 0x161622, 0.98)
        .setStrokeStyle(2, cracked ? 0xffcc44 : 0x554466, 1)
        .setScrollFactor(0)
        .setInteractive({ useHandCursor: true });
      const keyLab = this.add
        .text(cx, cy - 54, `[${keys[i]}]`, {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pickKey,
          color: "#8899aa",
        })
        .setOrigin(0.5)
        .setScrollFactor(0);
      const t1 = this.add
        .text(cx, cy - 28, formatUpgradeCardTitle(def), {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pickName,
          color: cracked ? "#ffdd99" : "#e8e6e3",
          align: "center",
          wordWrap: { width: cardW - 12 },
        })
        .setOrigin(0.5)
        .setScrollFactor(0);
      const t2 = this.add
        .text(cx, cy + 18, def.hint, {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pickHint,
          color: "#7a8090",
          align: "center",
          wordWrap: { width: cardW - 12 },
        })
        .setOrigin(0.5)
        .setScrollFactor(0);
      const stack = this.upgradeStacks[def.id] || 0;
      const st = this.add
        .text(cx, cy + 58, stack > 0 ? `LV ${stack + 1}` : "NEW", {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pickStack,
          color: "#5a8a6a",
        })
        .setOrigin(0.5)
        .setScrollFactor(0);
      card.on("pointerdown", () => this.selectUpgradeOffer(i));
      layer.add([card, keyLab, t1, t2, st]);
    });
  }

  openUpgradePick() {
    if (this.pendingUpgradePicks <= 0) return;
    if (this.cfg.debug?.enabled && this.cfg.debug.skipUpgradePick) {
      let total = 0;
      while (this.pendingUpgradePicks > 0) {
        this.pendingUpgradePicks -= 1;
        total += 35 + this.wave * 12;
      }
      if (total > 0) {
        this.score += total;
        this.floatPop(
          this.cx,
          this.cy - 88,
          `SKIP UP +${total}`,
          "#8a9a88",
          -44,
          9
        );
      }
      this.refreshHud();
      return;
    }
    const count = this.cfg.upgrades.offerCount;
    const offers = rollUpgradeOffers(this, count);
    if (offers.length === 0) {
      this.pendingUpgradePicks -= 1;
      const pts = 35 + this.wave * 12;
      this.score += pts;
      this.floatPop(
        this.cx,
        this.cy - 88,
        `BUILD MAX +${pts}`,
        "#ccb060",
        -36,
        9
      );
      this.refreshHud();
      if (this.pendingUpgradePicks > 0) {
        this.time.delayedCall(80, () => this.openUpgradePick());
      }
      return;
    }
    this.upgradePickOpen = true;
    this.currentOffers = offers;
    this.buildUpgradePickUi(offers);
  }

  selectUpgradeOffer(index) {
    if (!this.upgradePickOpen) return;
    if (index < 0 || index >= this.currentOffers.length) return;
    const def = this.currentOffers[index];
    def.apply(this);
    this.upgradeStacks[def.id] = (this.upgradeStacks[def.id] || 0) + 1;
    this.destroyUpgradePickUi();
    this.upgradePickOpen = false;
    this.currentOffers = [];
    this.pendingUpgradePicks -= 1;
    if (this.pendingUpgradePicks > 0) {
      this.time.delayedCall(80, () => this.openUpgradePick());
    }
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
    this.drawDangerZone();
    this.refreshHud();
  }

  rowBurning(row) {
    return !!(this.time && row.burnUntil && this.time.now < row.burnUntil);
  }

  rowOrbitSlowed(row) {
    return !!(this.time && row.orbitSlowUntil && this.time.now < row.orbitSlowUntil);
  }

  /**
   * @param {{ id: number, container: Phaser.GameObjects.Container }} row
   * @param {number} [bonusScore]
   */
  removeWordRow(row, bonusScore = 0) {
    if (bonusScore) {
      this.score += bonusScore;
    }
    row.container.destroy();
    this.wordRows = this.wordRows.filter((r) => r.id !== row.id);
    if (this.focusId === row.id) {
      this.focusId = null;
    }
  }

  clearOrbitProjectiles() {
    for (const o of this.orbitShards) {
      o.gfx.destroy();
    }
    this.orbitShards = [];
    for (const o of this.orbitWisps) {
      o.gfx.destroy();
    }
    this.orbitWisps = [];
  }

  /**
   * Burn / suffix / combo-blast chain after any word disappears at (wx,wy).
   * @param {number} wx
   * @param {number} wy
   * @param {string} clearedText
   */
  wordCascadeAfterRemoval(wx, wy, clearedText) {
    this.applyBurnSplash(wx, wy);
    this.applySuffixSlayer(clearedText, wx, wy);
    const blastStacks = this.upgradeStacks.combo_blast || 0;
    if (blastStacks > 0 && this.wordsClearedStreak >= 3) {
      this.applyComboBlast(wx, wy, blastStacks);
      this.wordsClearedStreak = 0;
    }
    this.wordRows.forEach((r) => this.layoutRow(r));
    this.maybeShieldRechargeFromCombo();
  }

  /**
   * @param {typeof this.wordRows[0]} w
   * @param {number} px
   * @param {number} py
   * @param {number} pad
   */
  wordOverlapsPoint(w, px, py, pad) {
    const hw = w.bg.width * 0.5 + pad;
    const hh = w.bg.height * 0.5 + pad;
    return (
      Math.abs(px - w.container.x) <= hw &&
      Math.abs(py - w.container.y) <= hh
    );
  }

  syncOrbitShardSlots() {
    const stacks = this.upgradeStacks.orbit_shards || 0;
    const want = stacks > 0 ? Math.min(10, stacks) : 0;
    const lenBefore = this.orbitShards.length;
    while (this.orbitShards.length < want) {
      const gfx = this.add.circle(0, 0, 8, 0x88ddff, 1);
      gfx.setStrokeStyle(2, 0xffffff, 0.85);
      gfx.setDepth(48);
      this.orbitShards.push({ gfx, angle: 0, cd: 0 });
    }
    while (this.orbitShards.length > want) {
      const o = this.orbitShards.pop();
      o.gfx.destroy();
    }
    if (this.orbitShards.length !== lenBefore) {
      const n = this.orbitShards.length;
      for (let i = 0; i < n; i++) {
        this.orbitShards[i].angle = (Math.PI * 2 * i) / Math.max(n, 1);
      }
    }
  }

  syncOrbitWispSlots() {
    const stacks = this.upgradeStacks.orbit_wisps || 0;
    const want = stacks > 0 ? Math.min(8, stacks) : 0;
    const lenBefore = this.orbitWisps.length;
    while (this.orbitWisps.length < want) {
      const gfx = this.add.circle(0, 0, 9, 0xaa66ee, 0.92);
      gfx.setStrokeStyle(2, 0xeeccff, 0.9);
      gfx.setDepth(47);
      this.orbitWisps.push({ gfx, angle: 0.4, cd: 0 });
    }
    while (this.orbitWisps.length > want) {
      const o = this.orbitWisps.pop();
      o.gfx.destroy();
    }
    if (this.orbitWisps.length !== lenBefore) {
      const n = this.orbitWisps.length;
      for (let i = 0; i < n; i++) {
        this.orbitWisps[i].angle =
          (Math.PI * 2 * i) / Math.max(n, 1) + 0.15 * i;
      }
    }
  }

  /**
   * @param {typeof this.wordRows[0]} w
   * @param {number} sx
   * @param {number} sy
   */
  orbitShardKillWord(w, sx, sy) {
    const wx = w.container.x;
    const wy = w.container.y;
    const clearedText = w.text;
    const len = w.text.length;
    const comboBonus =
      Math.floor(this.letterCombo / this.cfg.combo.killBonusDivisor) *
      this.cfg.combo.killBonusStepPoints;
    const raw =
      this.cfg.scoring.killBasePoints +
      len +
      comboBonus +
      (this.runMods?.comboBonusAdd ?? 0);
    const gained = Math.floor(
      raw * (this.runMods?.scoreMul ?? 1) * this.synergyBonuses().killScoreMul
    );
    this.score += gained;
    this.burstDots(wx, wy, {
      count: 18,
      radius: 64,
      size: 3,
      colors: [0xaaccff, 0x66ccff, 0xffffff],
      duration: 300,
    });
    this.floatPop(wx, wy, `+${gained}`, "#aaeeff", -42, 8);
    const tid = w.id;
    w.container.destroy();
    this.wordRows = this.wordRows.filter((r) => r.id !== tid);
    if (this.focusId === tid) {
      this.focusId = null;
    }
    this.wordsClearedStreak += 1;
    this.wordCascadeAfterRemoval(wx, wy, clearedText);
  }

  updateOrbitProjectiles(dt) {
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();

    const stacks = this.upgradeStacks.orbit_shards || 0;
    if (stacks > 0 && this.orbitShards.length > 0) {
      const R = 70 + stacks * 10;
      const spd = 1.1 + stacks * 0.16;
      for (let i = 0; i < this.orbitShards.length; i++) {
        const o = this.orbitShards[i];
        if (o.cd > 0) o.cd -= dt;
        o.angle += spd * dt;
        const x = this.cx + Math.cos(o.angle) * R;
        const y = this.cy + Math.sin(o.angle) * R;
        o.gfx.setPosition(x, y);
        if (o.cd > 0) continue;
        for (const w of this.wordRows) {
          if (w.isHealWord) continue;
          if (this.wordOverlapsPoint(w, x, y, 10)) {
            this.orbitShardKillWord(w, x, y);
            o.cd = 0.28;
            break;
          }
        }
      }
    }

    const wst = this.upgradeStacks.orbit_wisps || 0;
    if (wst > 0 && this.orbitWisps.length > 0) {
      const R2 = 96 + wst * 11;
      const spd2 = 0.55 + wst * 0.08;
      const slowPow = 0.9 - Math.min(0.06, wst * 0.01);
      for (let i = 0; i < this.orbitWisps.length; i++) {
        const o = this.orbitWisps[i];
        if (o.cd > 0) o.cd -= dt;
        o.angle -= spd2 * dt;
        const x = this.cx + Math.cos(o.angle) * R2;
        const y = this.cy + Math.sin(o.angle) * R2;
        o.gfx.setPosition(x, y);
        if (o.cd > 0) continue;
        for (const w of this.wordRows) {
          if (w.isHealWord) continue;
          if (this.wordOverlapsPoint(w, x, y, 12)) {
            w.orbitSlowUntil = this.time.now + 2000 + wst * 220;
            w.orbitSlowMul = Math.max(
              0.36,
              (w.orbitSlowMul || 1) * slowPow
            );
            o.cd = 0.35;
            break;
          }
        }
      }
    }
  }

  /**
   * Nearest words to (cx,cy), any distance — not a radius cutoff.
   * @param {number} cx
   * @param {number} cy
   * @param {typeof this.wordRows} rows
   * @param {number} k
   */
  pickNearestWordRows(cx, cy, rows, k) {
    if (k <= 0 || rows.length === 0) return [];
    const scored = rows.map((w) => ({
      w,
      d: Math.hypot(w.container.x - cx, w.container.y - cy),
    }));
    scored.sort((a, b) => a.d - b.d);
    const n = Math.min(k, scored.length);
    return scored.slice(0, n).map((x) => x.w);
  }

  applySuffixSlayer(clearedText, ox, oy) {
    const stacks = this.upgradeStacks.suffix_slayer || 0;
    if (!stacks || !clearedText) return;
    const syn = this.synergyBonuses();
    const cap = 6 + syn.suffixExtraLen;
    const sl = Math.min(cap, 2 + stacks + syn.suffixExtraLen);
    if (clearedText.length < sl) return;
    const suf = clearedText.slice(-sl).toUpperCase();
    const victims = this.wordRows.filter(
      (w) =>
        !w.isHealWord &&
        w.text.length >= sl &&
        w.text.slice(-sl).toUpperCase() === suf
    );
    const haveOrigin =
      typeof ox === "number" &&
      typeof oy === "number" &&
      Number.isFinite(ox) &&
      Number.isFinite(oy);
    const pts = victims.map((v) => ({
      x: v.container.x,
      y: v.container.y,
    }));
    if (haveOrigin && pts.length > 0) {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        this.time.delayedCall(i * 28, () => {
          this.fxLightningBolt(ox, oy, p.x, p.y, {
            color: 0xeebbff,
            glow: 0x7722aa,
            jitter: 26,
            segments: 10,
            duration: 165,
            depth: 117,
          });
        });
      }
    }
    for (const v of victims) {
      this.removeWordRow(v, 8 + v.text.length);
    }
  }

  applyBurnSplash(cx, cy) {
    const stacks = this.upgradeStacks.burn_word || 0;
    if (!stacks) return;
    const syn = this.synergyBonuses();
    const k = 2 + stacks * 2 + syn.burnExtraK;
    const slow = Math.pow(0.88, stacks);
    const dur = 2800;
    const hit = this.pickNearestWordRows(
      cx,
      cy,
      this.wordRows.filter((w) => !w.isHealWord),
      k
    );
    let maxD = 0;
    for (const w of hit) {
      const d = Math.hypot(w.container.x - cx, w.container.y - cy);
      maxD = Math.max(maxD, d);
      w.burnUntil = this.time.now + dur;
      w.burnSlow = slow;
    }
    const vizR = Math.max(72, maxD * 0.55 + 48);
    this.fxBurnRing(cx, cy, vizR);
    this.burstDots(cx, cy, {
      count: 26,
      radius: vizR * 1.02,
      size: 3,
      colors: [0xff4422, 0xff8844, 0xffaa66, 0xff2200],
      duration: 380,
    });
  }

  applyComboBlast(cx, cy, stacks) {
    const syn = this.synergyBonuses();
    const k = 3 + stacks * 2 + syn.blastExtraK;
    const victims = this.pickNearestWordRows(
      cx,
      cy,
      this.wordRows.filter((w) => !w.isHealWord),
      k
    );
    const victimPts = victims.map((w) => ({
      x: w.container.x,
      y: w.container.y,
    }));
    let maxD = 0;
    for (const w of victims) {
      const d = Math.hypot(w.container.x - cx, w.container.y - cy);
      maxD = Math.max(maxD, d);
      this.removeWordRow(w, 6 + Math.floor(w.text.length * 0.5));
    }
    const vizR = Math.max(96, maxD * 0.75 + 56);
    this.fxExplosionBurst(cx, cy, vizR, victimPts);
    this.burstDots(cx, cy, {
      count: 58,
      radius: vizR * 1.05,
      size: 5,
      colors: [0xffcc66, 0xff9933, 0xffeeaa, 0xffffff, 0xff6622],
      duration: 480,
    });
    this.floatPop(cx, cy - 24, "BLAST!", "#ffee88", -48, 11);
  }

  applyChainLightning(target, _letter, tx, ty) {
    const stacks = this.upgradeStacks.chain_lightning || 0;
    if (!stacks) return;
    const syn = this.synergyBonuses();
    /** Stripped letters per zapped word (capped; slower growth per stack). */
    const stripCount = Math.min(
      2,
      Math.max(1, 1 + Math.floor((stacks - 1) / 3))
    );
    const pool = this.wordRows.filter(
      (w) =>
        !w.isHealWord &&
        w.id !== target.id &&
        w.text.length - w.progress >= 2
    );
    const kCap =
      1 + Math.floor(stacks * 0.5) + Math.floor(syn.chainExtraK * 0.5);
    const k = Math.min(pool.length, Math.max(1, kCap));
    const zapped = this.pickNearestWordRows(tx, ty, pool, k);
    if (zapped.length === 0) return;
    const path = [{ x: tx, y: ty }];
    for (const w of zapped) {
      path.push({ x: w.container.x, y: w.container.y });
    }
    this.fxLightningChainSegments(path, {
      color: 0xd8f8ff,
      glow: 0x3399ff,
      segmentDelay: 20,
      duration: 115,
      depth: 119,
    });
    for (const w of zapped) {
      const maxTake = w.text.length - (w.progress + 1);
      const take = Math.min(stripCount, maxTake);
      if (take < 1) continue;
      w.text = w.text.slice(0, w.text.length - take);
      this.layoutRow(w);
      this.burstDots(w.container.x, w.container.y, {
        count: 6,
        radius: 28,
        size: 2,
        colors: [0x66ccff, 0xaaeeff, 0x4488ff],
        duration: 220,
      });
    }
  }

  maybeShieldRechargeFromCombo() {
    const st = this.upgradeStacks.backshield || 0;
    if (!st || !this.maxShield) return;
    const every = 10;
    if (
      this.letterCombo > 0 &&
      this.letterCombo % every === 0 &&
      this.shieldCharges < this.maxShield
    ) {
      this.shieldCharges++;
      this.floatPop(this.cx, this.cy - 52, "+SHIELD", "#88ccff", -28, 7);
    }
  }

  finishWordKill(target, wx, wy) {
    const len = target.text.length;
    const clearedText = target.text;
    const isHeal = !!target.isHealWord;
    const comboBonus =
      Math.floor(this.letterCombo / this.cfg.combo.killBonusDivisor) *
      this.cfg.combo.killBonusStepPoints;
    const raw =
      this.cfg.scoring.killBasePoints +
      len +
      comboBonus +
      (this.runMods?.comboBonusAdd ?? 0);
    const gained = Math.floor(
      raw * (this.runMods?.scoreMul ?? 1) * this.synergyBonuses().killScoreMul
    );
    this.score += gained;
    if (isHeal) {
      const amtRaw = this.cfg.pickups?.healAmount;
      const amt =
        typeof amtRaw === "number" && amtRaw > 0 ? Math.floor(amtRaw) : 1;
      this.lives = Math.min(
        this.lives + amt,
        this.getEffectiveMaxLives()
      );
      this.fxHealWord(wx, wy, gained, amt);
    } else {
      this.fxKillWord(wx, wy, gained, this.letterCombo);
    }
    const tid = target.id;
    target.container.destroy();
    this.wordRows = this.wordRows.filter((r) => r.id !== tid);
    if (this.focusId === tid) {
      this.focusId = null;
    }
    this.wordsClearedStreak += 1;
    if (isHeal) {
      this.wordRows.forEach((r) => this.layoutRow(r));
    } else {
      this.wordCascadeAfterRemoval(wx, wy, clearedText);
    }
  }

  /**
   * Green heal word touches the player (Vampire Survivors-style pickup).
   * @param {typeof this.wordRows[0]} w
   */
  collectHealWordByTouch(w) {
    const wx = w.container.x;
    const wy = w.container.y;
    const amtRaw = this.cfg.pickups?.healAmount;
    const amt =
      typeof amtRaw === "number" && amtRaw > 0 ? Math.floor(amtRaw) : 1;
    this.lives = Math.min(
      this.lives + amt,
      this.getEffectiveMaxLives()
    );
    this.fxHealWord(wx, wy, 0, amt);
    const tid = w.id;
    w.container.destroy();
    this.wordRows = this.wordRows.filter((r) => r.id !== tid);
    if (this.focusId === tid) {
      this.focusId = null;
    }
    this.wordRows.forEach((r) => this.layoutRow(r));
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {{ count?: number, radius?: number, size?: number, colors?: number[], duration?: number }} [opts]
   */
  burstDots(x, y, opts = {}) {
    const count = opts.count ?? 12;
    const radius = opts.radius ?? 72;
    const size = opts.size ?? 3;
    const colors = opts.colors ?? [0x66ffcc, 0x44ddaa];
    const duration = opts.duration ?? 340;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = radius * (0.25 + Math.random() * 0.75);
      const col = colors[(Math.random() * colors.length) | 0];
      const c = this.add.circle(x, y, size, col, 1);
      c.setDepth(120);
      this.tweens.add({
        targets: c,
        x: x + Math.cos(a) * r,
        y: y + Math.sin(a) * r,
        alpha: { from: 1, to: 0 },
        scale: { from: 1, to: 0.1 },
        duration,
        ease: "Cubic.easeOut",
        onComplete: () => c.destroy(),
      });
    }
  }

  /**
   * Points for a jagged segment (lightning).
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {number} segments
   * @param {number} jitter
   */
  buildJaggedLightningPoints(x0, y0, x1, y1, segments, jitter) {
    const out = [{ x: x0, y: y0 }];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1) {
      out.push({ x: x1, y: y1 });
      return out;
    }
    const px = -dy / len;
    const py = dx / len;
    const n = Math.max(2, segments | 0);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const envelope = Math.sin(Math.PI * t);
      const j = (Math.random() * 2 - 1) * jitter * (0.28 + 0.72 * envelope);
      out.push({
        x: x0 + dx * t + px * j,
        y: y0 + dy * t + py * j,
      });
    }
    out.push({ x: x1, y: y1 });
    return out;
  }

  /**
   * One crooked lightning stroke between two points (fades out).
   * @param {{ color?: number, glow?: number, segments?: number, jitter?: number, duration?: number, depth?: number }} [opts]
   */
  fxLightningBolt(x0, y0, x1, y1, opts = {}) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    const baseSeg =
      opts.segments ??
      Phaser.Math.Clamp(Math.floor(dist / 40), 6, 16);
    const segs = Math.max(2, baseSeg);
    const jitter = opts.jitter ?? Math.min(40, 14 + dist * 0.055);
    const points = this.buildJaggedLightningPoints(
      x0,
      y0,
      x1,
      y1,
      segs,
      jitter
    );
    const g = this.add.graphics();
    g.setDepth(opts.depth ?? 118);
    const dur = opts.duration ?? 145;
    const glowC = opts.glow ?? 0x4488ff;
    const coreC = opts.color ?? 0xe8ffff;

    const paint = (alpha, glowW, coreW) => {
      g.clear();
      if (alpha <= 0.02) return;
      g.lineStyle(glowW, glowC, alpha * 0.52);
      g.beginPath();
      g.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        g.lineTo(points[i].x, points[i].y);
      }
      g.strokePath();
      g.lineStyle(coreW, coreC, Math.min(1, alpha * 1.08));
      g.beginPath();
      g.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        g.lineTo(points[i].x, points[i].y);
      }
      g.strokePath();
    };

    paint(1, 12, 3);
    const state = { a: 1 };
    this.tweens.add({
      targets: state,
      a: 0,
      duration: dur,
      ease: "Cubic.easeOut",
      onUpdate: () => {
        paint(state.a, 9 + 8 * state.a, 2 + 2.5 * state.a);
      },
      onComplete: () => g.destroy(),
    });
  }

  /** Tight cyan “laser” from player to typed letter (good key). */
  fxTypingLaser(x0, y0, x1, y1) {
    const base = {
      jitter: 4 + Math.random() * 5,
      segments: 8,
      duration: 95,
      color: 0xe8ffff,
      glow: 0x55ccff,
      depth: 117,
    };
    this.fxLightningBolt(x0, y0, x1, y1, base);
    this.time.delayedCall(18, () => {
      const ox = (Math.random() - 0.5) * 10;
      const oy = (Math.random() - 0.5) * 10;
      this.fxLightningBolt(x0 + ox, y0 + oy, x1, y1, {
        ...base,
        duration: 78,
        jitter: 3,
      });
    });
  }

  /**
   * Chain lightning along consecutive points (staggered).
   * @param {{ x: number, y: number }[]} pts
   * @param {{ color?: number, glow?: number, segmentDelay?: number, duration?: number, depth?: number, segments?: number, jitter?: number }} [opts]
   */
  fxLightningChainSegments(pts, opts = {}) {
    if (pts.length < 2) return;
    const delay = opts.segmentDelay ?? 15;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      this.time.delayedCall(i * delay, () => {
        this.fxLightningBolt(a.x, a.y, b.x, b.y, opts);
      });
    }
  }

  /**
   * Big explosion: shock rings, radial rays, orange bolts toward victims.
   * @param {{ x: number, y: number }[]} [victimPts]
   */
  fxExplosionBurst(cx, cy, maxR, victimPts = []) {
    const R = Math.min(560, maxR * 1.1);
    for (let wave = 0; wave < 3; wave++) {
      this.time.delayedCall(wave * 50, () => {
        const g = this.add.graphics();
        g.setDepth(116);
        const st = { r: 14 + wave * 10, a: 0.93 };
        const rEnd = R * (0.4 + wave * 0.27);
        this.tweens.add({
          targets: st,
          r: rEnd,
          a: 0,
          duration: 250 + wave * 50,
          ease: "Quad.easeOut",
          onUpdate: () => {
            g.clear();
            g.lineStyle(5 - wave, 0xff9922, st.a * 0.9);
            g.strokeCircle(cx, cy, st.r);
            g.lineStyle(2, 0xffffcc, st.a);
            g.strokeCircle(cx, cy, st.r * 0.94);
          },
          onComplete: () => g.destroy(),
        });
      });
    }

    const nRay = 24;
    for (let i = 0; i < nRay; i++) {
      const ang = (i / nRay) * Math.PI * 2 + (Math.random() - 0.5) * 0.12;
      const g2 = this.add.graphics();
      g2.setDepth(114);
      const len = R * (0.46 + Math.random() * 0.4);
      const st2 = { t: 0 };
      this.tweens.add({
        targets: st2,
        t: 1,
        duration: 200 + (i % 4) * 18,
        ease: "Cubic.easeOut",
        onUpdate: () => {
          g2.clear();
          const L = len * st2.t;
          const al = 1 - st2.t * 0.92;
          g2.lineStyle(3, 0xffcc55, al);
          g2.lineBetween(
            cx,
            cy,
            cx + Math.cos(ang) * L,
            cy + Math.sin(ang) * L
          );
        },
        onComplete: () => g2.destroy(),
      });
    }

    this.time.delayedCall(24, () => {
      for (const p of victimPts) {
        this.fxLightningBolt(cx, cy, p.x, p.y, {
          color: 0xffeeaa,
          glow: 0xff5500,
          jitter: 34,
          segments: 12,
          duration: 200,
          depth: 117,
        });
      }
    });
  }

  /** Expanding fire ring at burn splash origin. */
  fxBurnRing(cx, cy, maxR) {
    const g = this.add.graphics();
    g.setDepth(112);
    const st = { r: 16, a: 0.78 };
    const rEnd = maxR * 0.75;
    this.tweens.add({
      targets: st,
      r: rEnd,
      a: 0,
      duration: 360,
      ease: "Quad.easeOut",
      onUpdate: () => {
        g.clear();
        g.lineStyle(4, 0xff4411, st.a * 0.88);
        g.strokeCircle(cx, cy, st.r);
        g.lineStyle(2, 0xffaa55, st.a * 0.65);
        g.strokeCircle(cx, cy, st.r * 0.9);
      },
      onComplete: () => g.destroy(),
    });
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {string} msg
   * @param {string} [color]
   * @param {number} [dy]
   * @param {number} [size]
   */
  floatPop(x, y, msg, color = "#ffffff", dy = -48, size = 9) {
    const t = this.add
      .text(x, y, msg, {
        fontFamily: FONT,
        fontSize: size,
        color,
      })
      .setOrigin(0.5)
      .setDepth(500);
    this.tweens.add({
      targets: t,
      y: y + dy,
      alpha: 0,
      duration: 560,
      ease: "Cubic.easeOut",
      onComplete: () => t.destroy(),
    });
  }

  /** @param {number} strokeHex */
  drawPlayerArrow(strokeHex) {
    const s = this.cfg.player.size;
    const g = this.playerArrow;
    g.clear();
    g.fillStyle(0x3d5a6b, 1);
    g.lineStyle(3, strokeHex, 1);
    const R = s * 0.36;
    const r = s * 0.18;
    const H = s * 0.28;
    g.fillTriangle(R, 0, -r, H, -r, -H);
    g.strokeTriangle(R, 0, -r, H, -r, -H);
  }

  punchPlayer(good) {
    const base = 0x8df0c2;
    const flashStroke = good ? 0xccffff : 0xff3355;
    this.drawPlayerArrow(flashStroke);
    this.tweens.add({
      targets: this.player,
      scaleX: 1.14,
      scaleY: 1.14,
      duration: 70,
      yoyo: true,
      onComplete: () => {
        this.player.setScale(1);
        this.drawPlayerArrow(base);
      },
    });
  }

  /** Correct letter */
  fxGoodLetter(x, y, letter, combo) {
    this.burstDots(x, y, {
      count: 7,
      radius: 36,
      size: 2,
      colors: [0x66ffee, 0x44ccaa, 0xaaffdd],
      duration: 260,
    });
    this.floatPop(x, y - 6, letter, "#ccffee", -32, 11);
    this.punchPlayer(true);
    if (combo >= this.cfg.combo.letterPopupEvery && combo % this.cfg.combo.letterPopupEvery === 0) {
      this.floatPop(x, y - 28, `COMBO ${combo}`, "#ffdd66", -40, 8);
    }
  }

  /** Word destroyed */
  fxKillWord(x, y, gained, combo) {
    this.burstDots(x, y, {
      count: 26,
      radius: 100,
      size: 4,
      colors: [0xffcc66, 0xff9933, 0xffeeaa, 0xff6644],
      duration: 420,
    });
    this.floatPop(x, y, `+${gained}`, "#ffdd88", -52, 10);
    this.floatPop(x, y - 18, "CENSORED", "#99aa99", -68, 6);
    if (combo >= this.cfg.combo.killExtraPopupMinCombo) {
      this.floatPop(x, y + 10, `HIT ${combo}`, "#ffaa44", -62, 7);
    }
    this.cameras.main.flash(90, 40, 90, 60, false);
    this.punchPlayer(true);
  }

  /** Green heal word finished (Vampire Survivors-style chicken). */
  fxHealWord(x, y, gainedPts, hpAmt) {
    this.burstDots(x, y, {
      count: 28,
      radius: 88,
      size: 4,
      colors: [0x66ff99, 0x44dd88, 0xaaffcc, 0xffffff],
      duration: 380,
    });
    this.floatPop(x, y - 22, `+${hpAmt} HP`, "#66ffbb", -50, 10);
    if (gainedPts > 0) {
      this.floatPop(x, y + 8, `+${gainedPts}`, "#aaeecc", -62, 7);
    }
    this.cameras.main.flash(75, 40, 200, 70, false);
    this.punchPlayer(true);
  }

  /** Wrong key */
  fxWrongKey() {
    this.burstDots(this.cx, this.cy, {
      count: 9,
      radius: 28,
      size: 2,
      colors: [0xff3355, 0xaa1122, 0xff6666],
      duration: 280,
    });
    this.floatPop(this.cx, this.cy + 28, "MISS", "#ff5566", -36, 8);
    this.cameras.main.shake(110, 0.0065);
    this.cameras.main.flash(120, 120, 20, 30, false);
    this.punchPlayer(false);
  }

  /** Word reached the player */
  fxPlayerHit() {
    this.burstDots(this.cx, this.cy, {
      count: 22,
      radius: 90,
      size: 5,
      colors: [0xff2222, 0xff0000, 0xaa0000, 0xff8800],
      duration: 380,
    });
    this.floatPop(this.cx, this.cy - 40, "OUCH", "#ff4444", -56, 10);
    this.cameras.main.shake(220, 0.012);
    this.cameras.main.flash(160, 200, 30, 30, false);
    this.punchPlayer(false);
  }

  onPointerDown(pointer) {
    if (this.upgradePickOpen) return;
    if (this.running && this.runPaused) return;
    if (!this.running) {
      if (this.menuLayer.visible || this.gameOverShown) {
        this.beginRound();
      }
      return;
    }
    const wx = pointer.worldX;
    const wy = pointer.worldY;

    if (
      this.isDebugMode() &&
      this.debugEraserOn
    ) {
      for (let i = this.wordRows.length - 1; i >= 0; i--) {
        const row = this.wordRows[i];
        const hw = row.bg.width * 0.5;
        const hh = row.bg.height * 0.5;
        if (
          Math.abs(wx - row.container.x) <= hw &&
          Math.abs(wy - row.container.y) <= hh
        ) {
          this.removeWordRow(row, 0);
          this.wordRows.forEach((r) => this.layoutRow(r));
          return;
        }
      }
    }

    if (this.isDebugMode() && this.debugAwaitingSpawnClick) {
      this.debugFixedSpawnWorld = { x: wx, y: wy };
      this.debugAwaitingSpawnClick = false;
      this.floatPop(wx, wy, "POS", "#88aaff", -22, 8);
      this.refreshDebugPosLabel();
      return;
    }

    for (let i = this.wordRows.length - 1; i >= 0; i--) {
      const row = this.wordRows[i];
      const hw = row.bg.width * 0.5;
      const hh = row.bg.height * 0.5;
      if (
        Math.abs(wx - row.container.x) <= hw &&
        Math.abs(wy - row.container.y) <= hh
      ) {
        this.focusId = row.id;
        this.wordRows.forEach((r) => this.layoutRow(r));
        return;
      }
    }
    this.focusId = null;
    this.wordRows.forEach((r) => this.layoutRow(r));
  }

  onGlobalKey(event) {
    const ae = document.activeElement;
    if (ae && ae.id === "dbg-spawn-text") {
      if (event.key.length === 1 && /[a-zA-Z]/i.test(event.key)) return;
    }
    if (this.upgradePickOpen) {
      const k = event.key.toLowerCase();
      if (k === "q" || k === "1") {
        event.preventDefault();
        this.selectUpgradeOffer(0);
      } else if (k === "w" || k === "2") {
        event.preventDefault();
        this.selectUpgradeOffer(1);
      } else if (k === "e" || k === "3") {
        event.preventDefault();
        this.selectUpgradeOffer(2);
      }
      return;
    }
    if (event.code === "Escape") {
      event.preventDefault();
      if (this.running && !this.upgradePickOpen && !this.gameOverShown) {
        this.runPaused = !this.runPaused;
        if (this.runPaused) {
          this.showRunPauseOverlay();
        } else {
          this.hideRunPauseOverlay();
        }
        this.refreshHud();
      }
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (!this.running && (this.menuLayer.visible || this.gameOverShown)) {
        this.beginRound();
      }
      return;
    }
    this.onKeyDown(event);
  }

  beginRound() {
    this.offscreenAlertGfx?.clear();
    this.clearOrbitProjectiles();
    for (const w of this.wordRows) {
      w.container.destroy();
    }
    this.wordRows = [];
    this.spawnAcc = 0;
    this.nextId = 1;
    this.wave = this.cfg.starting.wave;
    this.lives = this.cfg.starting.lives;
    this.score = 0;
    this.letterCombo = 0;
    this.focusId = null;
    this.debugEraserOn = false;
    this.debugAwaitingSpawnClick = false;
    this.debugFixedSpawnWorld = null;
    this.runPaused = false;
    this.hideRunPauseOverlay();
    this.destroyUpgradePickUi();
    this.upgradePickOpen = false;
    // Same picks as if wave had risen from 1 to starting.wave (one per crossed wave).
    this.pendingUpgradePicks = Math.max(0, this.cfg.starting.wave - 1);
    this.currentOffers = [];
    this.upgradeStacks = {};
    this.wordsClearedStreak = 0;
    this.shieldCharges = 0;
    this.maxShield = 0;
    this.runTimeSec = 0;
    this.chaosPickAcc = 0;
    this.chaosUnlockGiven = false;
    this.resetProgressionMods();
    this.applyGrantedUpgradesFromConfig();
    this.running = true;
    this.gameOverShown = false;
    this.menuLayer.setVisible(false);
    if (this.gameOverLayer) {
      this.gameOverLayer.destroy(true);
      this.gameOverLayer = null;
    }
    this.scene.resume();
    this.syncLayout();
    this.drawDangerZone();
    this.refreshHud();
    this.syncDebugPanelWidgets();
  }

  refreshHud() {
    if (this.gameOverShown) {
      this.hud.setText("");
      this.syncUpgradeProgressBar();
      this.syncComboScoreHud();
      this.updateDebugSpawnPanelVisibility();
      return;
    }
    if (!this.running && !this.gameOverShown) {
      let txt = "";
      if (this.cfg.debug?.enabled) {
        const d = this.cfg.debug;
        const bits = [];
        if (d.freezeWords && d.manualSpawn !== false) bits.push("FREEZE");
        if (d.noWordDamage) bits.push("NO DMG");
        if (d.noWrongKeySpeed) bits.push("NO TYPO SPD");
        if (d.spawnIntervalMul && d.spawnIntervalMul !== 1) {
          bits.push(`SPAWN×${d.spawnIntervalMul}`);
        }
        if (d.fakeRunTimeSec) bits.push(`+${d.fakeRunTimeSec}s`);
        if (d.crackedShopUnlocked) bits.push("CRACKED");
        if (d.skipUpgradePick) bits.push("NO UP PICK");
        txt = `DBG ${bits.length ? bits.join(" · ") : "ON"}`;
      }
      this.hud.setText(`${txt}${this.formatDebugUpgradeStatsBlock()}`);
      this.syncUpgradeProgressBar();
      this.syncComboScoreHud();
      this.updateDebugSpawnPanelVisibility();
      return;
    }
    const sh =
      (this.upgradeStacks?.backshield || 0) > 0
        ? `\nSHIELD ${this.shieldCharges}/${this.maxShield}`
        : "";
    const cap = upgradeSlotCap(this);
    const slotLine =
      cap > 0 ? `\nUP ${countOwnedUpgradeTypes(this)}/${cap}` : "";
    const buildLine = formatOwnedUpgradesForHud(this.upgradeStacks);
    const dbgRun = this.formatDebugUpgradeStatsBlock();
    this.hud.setText(
      `WAVE ${this.wave}  HP${this.lives}\n${this.score}${sh}${slotLine}${buildLine}${dbgRun}`
    );
    this.syncUpgradeProgressBar();
    this.syncComboScoreHud();
    this.updateDebugSpawnPanelVisibility();
  }

  /**
   * Score segment toward the next wave bump (each bump queues upgrade picks).
   * @returns {{ prev: number, next: number, frac: number }}
   */
  getUpgradeBarProgress() {
    const b = this.cfg.progression.scoreBracketPerWave;
    const wave = Math.max(1, this.wave);
    const prev = (wave - 1) * b;
    const next = wave * b;
    const span = Math.max(1, next - prev);
    const frac = Phaser.Math.Clamp((this.score - prev) / span, 0, 1);
    return { prev, next, frac };
  }

  /** Bottom HUD bar: fill until score reaches next wave threshold (upgrade pick). */
  syncUpgradeProgressBar() {
    if (!this.upgradeBarBg || !this.upgradeBarFill || !this.upgradeBarLabel) {
      return;
    }
    const hide =
      !this.running ||
      this.upgradePickOpen ||
      this.gameOverShown ||
      this.runPaused;
    if (hide) {
      this.upgradeBarBg.setVisible(false);
      this.upgradeBarFill.setVisible(false);
      this.upgradeBarLabel.setVisible(false);
      return;
    }
    const { next, frac } = this.getUpgradeBarProgress();
    const W = Math.min(560, this.scale.width * 0.72);
    const H = 10;
    const innerH = 8;
    const x0 = (this.scale.width - W) * 0.5;
    const y = this.scale.height - 16;
    this.upgradeBarBg.setVisible(true);
    this.upgradeBarBg.setPosition(x0 + W * 0.5, y);
    this.upgradeBarBg.setSize(W, H);
    const fillW = Math.max(0, (W - 2) * frac);
    this.upgradeBarFill.setVisible(true);
    this.upgradeBarFill.setPosition(x0 + 1, y);
    this.upgradeBarFill.setOrigin(0, 0.5);
    this.upgradeBarFill.setSize(Math.max(0.5, fillW), innerH);
    this.upgradeBarLabel.setVisible(true);
    this.upgradeBarLabel.setPosition(this.scale.width * 0.5, y - 8);
    this.upgradeBarLabel.setText(`NEXT LV  ${this.score} / ${next}`);
  }

  /** Bottom: letter combo + kill score multiplier (runMods × synergy). */
  syncComboScoreHud() {
    if (!this.comboScoreHud) return;
    const hide =
      !this.running ||
      this.upgradePickOpen ||
      this.gameOverShown ||
      this.runPaused;
    if (hide) {
      this.comboScoreHud.setVisible(false);
      return;
    }
    const syn = this.synergyBonuses();
    const sc = this.runMods?.scoreMul ?? 1;
    const km = syn.killScoreMul;
    const mult = sc * km;
    const div = this.cfg.combo.killBonusDivisor;
    const step = this.cfg.combo.killBonusStepPoints;
    const bonusPts = Math.floor(this.letterCombo / div) * step;
    const add = this.runMods?.comboBonusAdd ?? 0;
    this.comboScoreHud.setVisible(true);
    this.comboScoreHud.setPosition(this.scale.width * 0.5, this.scale.height - 44);
    this.comboScoreHud.setText(
      `COMBO ${this.letterCombo}  KILL +${bonusPts}${add ? ` +${add}` : ""}\nSCORE x${mult.toFixed(2)}`
    );
  }

  pauseUpgradeCellLabel(def) {
    const shortTitle = formatUpgradeCardTitle(def);
    const maxLen = this.scale.width < 700 ? 36 : 30;
    const display =
      shortTitle.length > maxLen
        ? `${shortTitle.slice(0, maxLen - 1)}…`
        : shortTitle;
    const stacks = this.upgradeStacks[def.id] || 0;
    return stacks > 0 ? `${display}\n×${stacks}` : display;
  }

  pauseUpgradeCellColor(def) {
    const stacks = this.upgradeStacks[def.id] || 0;
    if (stacks > 0) return "#9ecf9c";
    if (def.cracked) return "#c9a7e8";
    return "#8a9aaa";
  }

  cancelPauseUpgradeTooltipHide() {
    if (this._pauseUpgradeTipTimer) {
      this._pauseUpgradeTipTimer.remove();
      this._pauseUpgradeTipTimer = null;
    }
  }

  schedulePauseUpgradeTooltipHide() {
    this.cancelPauseUpgradeTooltipHide();
    this._pauseUpgradeTipTimer = this.time.delayedCall(100, () => {
      this._pauseUpgradeTipTimer = null;
      const ptr = this.input.activePointer;
      const px = ptr.x;
      const py = ptr.y;
      const overAny =
        this.pauseRunUpgradeCells?.some(({ text }) => {
          if (!text.active) return false;
          const b = text.getBounds();
          return Phaser.Geom.Rectangle.Contains(b, px, py);
        }) ?? false;
      if (!overAny) {
        this.clearPauseUpgradeTooltip();
      }
    });
  }

  clearPauseUpgradeTooltip() {
    this._pauseTooltipCurrentDef = null;
    if (this.pauseRunTooltipText) {
      this.pauseRunTooltipText.setVisible(false);
      this.pauseRunTooltipText.setText("");
    }
    if (this.pauseRunTooltipBg) {
      this.pauseRunTooltipBg.setVisible(false);
    }
  }

  getPauseUpgradeOverlayLayout() {
    const w = this.scale.width;
    const h = this.scale.height;
    const cols = w < 700 ? 2 : 3;
    const marginX = Math.max(20, w * 0.055);
    const gridTop = h * 0.15;
    const gridBottom = h * 0.67;
    return { w, h, cols, marginX, gridTop, gridBottom };
  }

  /** @param {(typeof ALL_UPGRADE_DEFS)[number]} def */
  showPauseUpgradeTooltip(def) {
    if (!this.pauseRunTooltipText || !this.pauseRunTooltipBg) return;
    this._pauseTooltipCurrentDef = def;
    const n = this.upgradeStacks[def.id] || 0;
    const maxLabel =
      def.maxStacks < 0 ? "no stack cap" : `max ${def.maxStacks} stack(s)`;
    const owned =
      n > 0
        ? `This run: ×${n}  (${maxLabel})`
        : `This run: not taken  (${maxLabel})`;
    const body = `${formatUpgradeCardTitle(def)}\n\n${def.hint}\n\n${owned}`;
    this.pauseRunTooltipText.setText(body);
    this.pauseRunTooltipText.setStyle({
      wordWrap: { width: Math.min(560, this.scale.width * 0.88) },
      color: "#b8c4d4",
      fontSize: SCREEN_UI.pauseTooltip,
      lineSpacing: 8,
    });
    this.pauseRunTooltipText.setVisible(true);
    const pad = 24;
    const tw = Math.min(this.scale.width * 0.94, 620);
    const th = Math.min(
      this.scale.height * 0.44,
      Math.max(56, this.pauseRunTooltipText.height + pad * 2)
    );
    this.pauseRunTooltipBg.setSize(tw, th);
    const w = this.scale.width;
    const h = this.scale.height;
    const { gridBottom } = this.getPauseUpgradeOverlayLayout();
    const gridBottomPx = gridBottom;
    const by = Phaser.Math.Clamp(
      gridBottomPx + 32 + th * 0.5,
      h * 0.56,
      h - 12 - th * 0.5
    );
    this.pauseRunTooltipBg.setPosition(w * 0.5, by);
    this.pauseRunTooltipText.setPosition(w * 0.5, by);
    this.pauseRunTooltipBg.setVisible(true);
  }

  repositionPauseRunOverlay() {
    if (!this.pauseRunLayer || !this.pauseRunBg) return;
    const { w, h, cols, marginX, gridTop, gridBottom } =
      this.getPauseUpgradeOverlayLayout();
    this.pauseRunBg.setPosition(w * 0.5, h * 0.5);
    this.pauseRunBg.setSize(w, h);
    if (this.pauseRunTitleText) {
      this.pauseRunTitleText.setPosition(w * 0.5, h * 0.04);
    }
    if (this.pauseRunHelpText) {
      this.pauseRunHelpText.setPosition(w * 0.5, h * 0.125);
    }
    const defs = ALL_UPGRADE_DEFS;
    const count = defs.length;
    const rows = Math.ceil(count / cols);
    const cellW = (w - marginX * 2) / cols;
    const cellH = (gridBottom - gridTop) / Math.max(rows, 1);
    this.pauseRunUpgradeCells?.forEach((cell, i) => {
      const col = i % cols;
      const row = (i / cols) | 0;
      const cx = marginX + col * cellW + cellW * 0.5;
      const cy = gridTop + row * cellH + cellH * 0.5;
      cell.text.setPosition(cx, cy);
      cell.text.setText(this.pauseUpgradeCellLabel(cell.def));
      cell.text.setStyle({
        fontSize: SCREEN_UI.pauseCell,
        lineSpacing: 5,
        wordWrap: { width: Math.max(56, cellW - 14) },
        color: this.pauseUpgradeCellColor(cell.def),
      });
    });
    if (this._pauseTooltipCurrentDef) {
      this.showPauseUpgradeTooltip(this._pauseTooltipCurrentDef);
    }
  }

  showRunPauseOverlay() {
    if (this.pauseRunLayer) return;
    const w = this.scale.width;
    const h = this.scale.height;
    const c = this.add.container(0, 0);
    c.setDepth(3400);
    c.setScrollFactor(0);

    const r = this.add
      .rectangle(w * 0.5, h * 0.5, w, h, 0x040608, 0.52)
      .setScrollFactor(0);
    r.setInteractive();
    r.on("pointerdown", () => {
      this.clearPauseUpgradeTooltip();
    });

    const t = this.add
      .text(w * 0.5, h * 0.04, "PAUSED\nESC to resume", {
        fontFamily: FONT,
        fontSize: SCREEN_UI.pauseTitle,
        color: "#c8ccd8",
        align: "center",
        lineSpacing: 10,
      })
      .setOrigin(0.5, 0)
      .setScrollFactor(0);

    const subtitle = this.add
      .text(w * 0.5, h * 0.125, "ALL UPGRADES — hover or tap a name", {
        fontFamily: FONT,
        fontSize: SCREEN_UI.pauseSub,
        color: "#8a9aaf",
        align: "center",
      })
      .setOrigin(0.5, 0)
      .setScrollFactor(0);

    const tipBg = this.add
      .rectangle(w * 0.5, h * 0.78, w * 0.9, 80, 0x0a1018, 0.94)
      .setStrokeStyle(2, 0x4a5c70, 0.9)
      .setScrollFactor(0)
      .setVisible(false);

    const tipText = this.add
      .text(w * 0.5, h * 0.78, "", {
        fontFamily: FONT,
        fontSize: SCREEN_UI.pauseTooltip,
        color: "#c8d4e4",
        align: "center",
        lineSpacing: 8,
        wordWrap: { width: Math.min(560, w * 0.88) },
      })
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setVisible(false);

    c.add([r, t, subtitle, tipBg, tipText]);

    const { cols, marginX, gridTop, gridBottom } =
      this.getPauseUpgradeOverlayLayout();
    const defs = ALL_UPGRADE_DEFS;
    const count = defs.length;
    const rows = Math.ceil(count / cols);
    const cellW = (w - marginX * 2) / cols;
    const cellH = (gridBottom - gridTop) / Math.max(rows, 1);

    /** @type {{ text: Phaser.GameObjects.Text, def: (typeof ALL_UPGRADE_DEFS)[number] }[]} */
    const cells = [];

    const bindTip = (def) => {
      this.cancelPauseUpgradeTooltipHide();
      this.showPauseUpgradeTooltip(def);
    };

    for (let i = 0; i < count; i++) {
      const def = defs[i];
      const col = i % cols;
      const row = (i / cols) | 0;
      const cx = marginX + col * cellW + cellW * 0.5;
      const cy = gridTop + row * cellH + cellH * 0.5;
      const txt = this.add
        .text(cx, cy, this.pauseUpgradeCellLabel(def), {
          fontFamily: FONT,
          fontSize: SCREEN_UI.pauseCell,
          lineSpacing: 5,
          color: this.pauseUpgradeCellColor(def),
          align: "center",
          wordWrap: { width: Math.max(56, cellW - 14) },
        })
        .setOrigin(0.5, 0.5)
        .setScrollFactor(0);
      txt.setInteractive({ useHandCursor: true });
      txt.on("pointerover", () => bindTip(def));
      txt.on("pointerdown", () => bindTip(def));
      txt.on("pointerout", () => this.schedulePauseUpgradeTooltipHide());
      cells.push({ text: txt, def });
      c.add(txt);
    }

    this.pauseRunLayer = c;
    this.pauseRunBg = r;
    this.pauseRunTitleText = t;
    this.pauseRunHelpText = subtitle;
    this.pauseRunUpgradeCells = cells;
    this.pauseRunTooltipBg = tipBg;
    this.pauseRunTooltipText = tipText;
  }

  hideRunPauseOverlay() {
    this.cancelPauseUpgradeTooltipHide();
    this.clearPauseUpgradeTooltip();
    if (this.pauseRunLayer) {
      this.pauseRunLayer.destroy(true);
      this.pauseRunLayer = null;
    }
    this.pauseRunBg = null;
    this.pauseRunTitleText = null;
    this.pauseRunHelpText = null;
    this.pauseRunUpgradeCells = null;
    this.pauseRunTooltipBg = null;
    this.pauseRunTooltipText = null;
  }

  strokeColor() {
    return 0x2a5c44;
  }

  typedColor() {
    return "#8df0c2";
  }

  /**
   * World position of the next letter to type (center of first glyph in `rest`).
   * @param {{ text: string, progress: number, container: Phaser.GameObjects.Container, typedText: Phaser.GameObjects.Text, restText: Phaser.GameObjects.Text }} row
   */
  getNextTargetLetterWorldXY(row) {
    const tw = row.typedText.width + row.restText.width;
    const typedW = row.typedText.width;
    const restLen = Math.max(1, row.text.length - row.progress);
    const restW = row.restText.width;
    const letterW = restW / restLen;
    const lx = -tw / 2 + typedW + letterW * 0.5;
    return {
      x: row.container.x + lx,
      y: row.container.y,
    };
  }

  /**
   * @param {{ text: string, progress: number, typedText: Phaser.GameObjects.Text, restText: Phaser.GameObjects.Text, bg: Phaser.GameObjects.Rectangle }} row
   */
  layoutRow(row) {
    const heal = !!row.isHealWord;
    const roughLook = !heal && !!row.roughVisual;
    const typed = row.text.slice(0, row.progress);
    const rest = row.text.slice(row.progress);
    row.typedText.setText(typed);
    row.restText.setText(rest);
    const typedCol = heal ? "#c8ffdd" : roughLook ? "#ff8899" : this.typedColor();
    const restCol = heal ? "#66dd99" : "#c8c4d0";
    row.typedText.setStyle({
      fontFamily: FONT,
      fontSize: this.cfg.ui.wordFontSize,
      color: typedCol,
    });
    row.restText.setStyle({
      fontFamily: FONT,
      fontSize: this.cfg.ui.wordFontSize,
      color: restCol,
    });
    row.typedText.setOrigin(0, 0.5);
    row.restText.setOrigin(0, 0.5);
    const tw = row.typedText.width + row.restText.width;
    const th =
      Math.max(row.typedText.height, row.restText.height) +
      this.cfg.ui.padY * 2;
    const bw = tw + this.cfg.ui.padX * 2;
    row.bg.setSize(bw, th);
    if (heal) {
      row.bg.setFillStyle(0x102818, 0.94);
    } else {
      row.bg.setFillStyle(0x12121e, 0.92);
    }
    const stroke =
      this.focusId === row.id
        ? 0xffcc44
        : this.rowBurning(row)
          ? 0xff5522
          : this.rowOrbitSlowed(row)
            ? 0xaa66ee
            : heal
              ? 0x44dd77
              : roughLook
                ? 0x5c2a35
                : this.strokeColor();
    row.bg.setStrokeStyle(2, stroke, 1);
    row.typedText.setPosition(-tw / 2, 0);
    row.restText.setPosition(-tw / 2 + row.typedText.width, 0);
  }

  distToPlayer(row) {
    const x = row.container.x;
    const y = row.container.y;
    return Math.hypot(x - this.cx, y - this.cy);
  }

  refreshDebugUpgradesGrid() {
    const grid = this.debugUpgradesPanelEl?.querySelector("#dbg-upg-grid");
    if (!grid) return;
    grid.querySelectorAll("[data-upg-id]").forEach((node) => {
      const el = /** @type {HTMLElement} */ (node);
      const id = el.getAttribute("data-upg-id");
      if (!id) return;
      const n = this.upgradeStacks[id] || 0;
      const lab = el.querySelector(".dbg-upg-n");
      if (lab) lab.textContent = String(n);
      el.style.opacity = n > 0 ? "1" : "0.55";
      el.style.outline = n > 0 ? "1px solid #4a6a5a" : "1px solid transparent";
    });
  }

  refreshDebugWaveLabel() {
    const lab = this.debugSpawnPanelEl?.querySelector("#dbg-wave-val");
    if (lab) lab.textContent = String(this.wave);
  }

  refreshDebugPosLabel() {
    const lab = this.debugSpawnPanelEl?.querySelector("#dbg-pos-label");
    if (!lab) return;
    if (this.debugAwaitingSpawnClick) {
      lab.textContent = "Click in the game…";
    } else if (this.debugFixedSpawnWorld) {
      lab.textContent = `Fixed: ${Math.round(this.debugFixedSpawnWorld.x)}, ${Math.round(this.debugFixedSpawnWorld.y)}`;
    } else {
      lab.textContent = "Random ring";
    }
  }

  syncDebugPanelWidgets() {
    const el = this.debugSpawnPanelEl;
    if (!el) return;
    const er = el.querySelector("#dbg-eraser");
    if (er) /** @type {HTMLInputElement} */ (er).checked = !!this.debugEraserOn;
    const auto = el.querySelector("#dbg-spawn-auto");
    if (auto) {
      /** @type {HTMLInputElement} */ (auto).checked =
        this.cfg.debug?.manualSpawn === false;
    }
    const sk = el.querySelector("#dbg-skip-upg");
    if (sk) {
      /** @type {HTMLInputElement} */ (sk).checked =
        !!this.cfg.debug?.skipUpgradePick;
    }
    this.refreshDebugPosLabel();
    this.refreshDebugWaveLabel();
  }

  /**
   * Undo one stack of an upgrade (debug panel −1). Best-effort inverse of `apply`.
   * @param {string} id
   */
  debugUnapplyOneStack(id) {
    const rm = this.runMods;
    switch (id) {
      case "steady_hands":
        rm.wordMoveMul /= 0.92;
        this.wordRows.forEach((w) => {
          w.speed /= 0.92;
        });
        break;
      case "breathing_room":
        rm.spawnIntervalMul /= 1.1;
        break;
      case "iron_padding":
        rm.hitRadiusBonus = Math.max(0, rm.hitRadiusBonus - 6);
        break;
      case "soft_typo":
        rm.wrongKeySoft /= 0.88;
        break;
      case "vitality":
        rm.maxLivesBonus = Math.max(0, rm.maxLivesBonus - 1);
        this.lives = Math.min(this.lives, this.getEffectiveMaxLives());
        break;
      case "backshield":
        this.maxShield = Math.max(0, (this.maxShield || 0) - 1);
        this.shieldCharges = Math.min(
          this.shieldCharges || 0,
          this.maxShield
        );
        break;
      case "cracked_glutton":
        rm.scoreMul /= 1.14;
        break;
      case "cracked_sloth_world":
        rm.wordMoveMul /= 0.88;
        this.wordRows.forEach((w) => {
          w.speed /= 0.88;
        });
        break;
      case "cracked_extra_pull":
        this.pendingUpgradePicks = Math.max(
          0,
          (this.pendingUpgradePicks || 0) - 1
        );
        break;
      case "cracked_wide_boi":
        rm.hitRadiusBonus = Math.max(0, rm.hitRadiusBonus - 14);
        break;
      case "cracked_espresso":
        rm.spawnIntervalMul /= 1.2;
        break;
      case "cracked_typo_void":
        rm.wrongKeySoft /= 0.75;
        break;
      default:
        break;
    }
  }

  debugAddUpgradeStack(id) {
    const def = getUpgradeDefById(id);
    if (!def || !this.running) return;
    const cur = this.upgradeStacks[id] || 0;
    if (upgradeAtMaxStacks(def, cur)) return;
    def.apply(this);
    this.upgradeStacks[id] = cur + 1;
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
    this.drawDangerZone();
    this.refreshHud();
    this.refreshDebugUpgradesGrid();
  }

  debugRemoveUpgradeStack(id) {
    const def = getUpgradeDefById(id);
    const cur = this.upgradeStacks[id] || 0;
    if (!def || cur <= 0 || !this.running) return;
    this.debugUnapplyOneStack(id);
    if (cur <= 1) {
      delete this.upgradeStacks[id];
    } else {
      this.upgradeStacks[id] = cur - 1;
    }
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
    this.drawDangerZone();
    this.refreshHud();
    this.refreshDebugUpgradesGrid();
  }

  /**
   * @param {string} id
   * @param {number} count
   */
  debugBulkAddStacks(id, count) {
    const n = Math.max(0, count | 0);
    if (!n || !this.running) return;
    for (let i = 0; i < n; i++) {
      const def = getUpgradeDefById(id);
      if (!def) break;
      const cur = this.upgradeStacks[id] || 0;
      if (upgradeAtMaxStacks(def, cur)) break;
      def.apply(this);
      this.upgradeStacks[id] = cur + 1;
    }
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
    this.drawDangerZone();
    this.refreshHud();
    this.refreshDebugUpgradesGrid();
  }

  /**
   * Raise stacks to the def cap, or `DEBUG_UPGRADE_PANEL_FILL_CAP` if unlimited.
   * @param {string} id
   */
  debugFillStacksToCap(id) {
    const def = getUpgradeDefById(id);
    if (!def || !this.running) return;
    const cap =
      def.maxStacks >= 0 ? def.maxStacks : DEBUG_UPGRADE_PANEL_FILL_CAP;
    for (;;) {
      const cur = this.upgradeStacks[id] || 0;
      if (cur >= cap) break;
      if (upgradeAtMaxStacks(def, cur)) break;
      def.apply(this);
      this.upgradeStacks[id] = cur + 1;
    }
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
    this.drawDangerZone();
    this.refreshHud();
    this.refreshDebugUpgradesGrid();
  }

  /**
   * @param {string} id
   * @param {number} count
   */
  debugBulkRemoveStacks(id, count) {
    const n = Math.max(0, count | 0);
    if (!n || !this.running) return;
    const def = getUpgradeDefById(id);
    if (!def) return;
    for (let i = 0; i < n; i++) {
      const cur = this.upgradeStacks[id] || 0;
      if (cur <= 0) break;
      this.debugUnapplyOneStack(id);
      if (cur <= 1) {
        delete this.upgradeStacks[id];
      } else {
        this.upgradeStacks[id] = cur - 1;
      }
    }
    this.syncOrbitShardSlots();
    this.syncOrbitWispSlots();
    this.drawDangerZone();
    this.refreshHud();
    this.refreshDebugUpgradesGrid();
  }

  /** Remove all stacks of one upgrade (debug). */
  debugClearUpgradeStacks(id) {
    const cur = this.upgradeStacks[id] || 0;
    if (!cur || !this.running) return;
    this.debugBulkRemoveStacks(id, cur);
  }

  initDebugSpawnUi() {
    if (this.debugSpawnPanelEl) return;
    this._debugPanelRemoveListeners = [];

    const pushRm = (fn) => {
      this._debugPanelRemoveListeners.push(fn);
    };

    this._debugSpawnListener = (/** @type {CustomEvent} */ ev) => {
      this.spawnWordManualFromPanel(ev.detail || {});
    };
    document.addEventListener("dbg-spawn-word", this._debugSpawnListener);
    pushRm(() =>
      document.removeEventListener(
        "dbg-spawn-word",
        /** @type {EventListener} */ (this._debugSpawnListener)
      )
    );

    this.events.once("shutdown", () => {
      for (const rm of this._debugPanelRemoveListeners) rm();
      this._debugPanelRemoveListeners = [];
      this._debugSpawnListener = null;
      if (this.debugUpgradesPanelEl) {
        this.debugUpgradesPanelEl.remove();
        this.debugUpgradesPanelEl = null;
      }
      if (this.debugSpawnPanelEl) {
        this.debugSpawnPanelEl.remove();
        this.debugSpawnPanelEl = null;
      }
    });

    const on = (node, ev, fn) => {
      if (!node) return;
      node.addEventListener(ev, fn);
      pushRm(() => node.removeEventListener(ev, fn));
    };

    const el = document.createElement("div");
    el.id = "debug-spawn-panel";
    el.style.cssText = [
      "display:none",
      "position:fixed",
      "right:8px",
      "top:52px",
      "width:min(42vw,300px)",
      "max-height:80vh",
      "overflow:auto",
      "box-sizing:border-box",
      "padding:10px 10px 12px",
      "background:rgba(10,10,14,0.94)",
      "border:1px solid #445",
      "border-radius:6px",
      "color:#c8ccd8",
      "font:14px/1.35 system-ui,sans-serif",
      "z-index:4100",
      "box-shadow:0 4px 20px rgba(0,0,0,.45)",
    ].join(";");
    el.innerHTML = [
      '<b style="color:#8ab4ff;">DEBUG SPAWNER</b>',
      '<p style="margin:8px 0 4px;font-size:13px;color:#778;">Check <b>normal mode</b> for auto spawn (like non-debug). Otherwise use the Spawn button below only.</p>',
      '<label style="display:flex;align-items:center;gap:6px;margin:6px 0 6px;">',
      '<input type="checkbox" id="dbg-spawn-auto"> Normal mode (auto spawn)</label>',
      '<label style="display:flex;align-items:center;gap:6px;margin:0 0 10px;">',
      '<input type="checkbox" id="dbg-skip-upg"> Skip upgrade screen (level up)</label>',
      '<label style="display:block;margin:6px 0;">Text (A–Z)<br>',
      '<input id="dbg-spawn-text" type="text" maxlength="32" placeholder="HELLO" ',
      'style="width:100%;padding:6px;margin-top:4px;border-radius:4px;border:1px solid #556;',
      "background:#12141a;color:#e8e6e3;\"></label>",
      '<label style="display:flex;align-items:center;gap:6px;margin:6px 0;">',
      '<input type="checkbox" id="dbg-spawn-freeze"> Frozen (freeze)</label>',
      '<label style="display:flex;align-items:center;gap:6px;margin:6px 0;">',
      '<input type="checkbox" id="dbg-spawn-hard"> High-contrast style (pink)</label>',
      '<label style="display:flex;align-items:center;gap:6px;margin:6px 0;">',
      '<input type="checkbox" id="dbg-spawn-heal"> Green heal word</label>',
      '<button type="button" id="dbg-spawn-go" style="margin-top:10px;width:100%;padding:8px;',
      "border-radius:4px;border:1px solid #6a8;background:#1a3a2a;color:#cf8;",
      'cursor:pointer;font-weight:600;">Spawn</button>',
      '<hr style="border:0;border-top:1px solid #334;margin:12px 0;">',
      '<b style="color:#ccaa88;">Tools</b>',
      '<div style="display:flex;align-items:center;gap:8px;margin:8px 0;flex-wrap:wrap;">',
      '<span style="font-size:13px;color:#aab;">Wave</span>',
      '<button type="button" id="dbg-wave-min" style="padding:4px 10px;font-size:14px;border-radius:4px;border:1px solid #655;background:#2a1a1a;color:#faa;">−</button>',
      '<span id="dbg-wave-val" style="min-width:32px;text-align:center;font-size:15px;font-weight:600;color:#dde;">1</span>',
      '<button type="button" id="dbg-wave-plus" style="padding:4px 10px;font-size:14px;border-radius:4px;border:1px solid #565;background:#1a2a1a;color:#afa;">+</button>',
      "</div>",
      '<label style="display:flex;align-items:center;gap:6px;margin:8px 0;">',
      '<input type="checkbox" id="dbg-eraser"> Eraser (click a word)</label>',
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:4px 0;">',
      '<button type="button" id="dbg-pos-pick" style="flex:1;min-width:120px;padding:6px;font-size:13px;">Spawn pos: click game</button>',
      '<button type="button" id="dbg-pos-clear" style="padding:6px;font-size:13px;">Clear pos</button></div>',
      '<div id="dbg-pos-label" style="font-size:13px;color:#889;margin-bottom:8px;">Random ring</div>',
      '<div style="margin-top:12px;font-size:13px;color:#778;">Presets</div>',
      '<div id="dbg-spawn-chips" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;"></div>',
    ].join("");

    const chips = el.querySelector("#dbg-spawn-chips");
    const presets = ALL_WORDS.slice(0, 24);
    for (const wword of presets) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = wword;
      b.style.cssText =
        "padding:4px 6px;font-size:13px;border-radius:4px;border:1px solid #556;background:#1a1c24;color:#aab;cursor:pointer;";
      on(b, "click", () => {
        const inp = el.querySelector("#dbg-spawn-text");
        if (inp) inp.value = wword;
      });
      chips?.appendChild(b);
    }

    const fireSpawn = () => {
      const inp = el.querySelector("#dbg-spawn-text");
      const text = inp?.value || "";
      document.dispatchEvent(
        new CustomEvent("dbg-spawn-word", {
          detail: {
            text,
            freeze: !!el.querySelector("#dbg-spawn-freeze")?.checked,
            hard: !!el.querySelector("#dbg-spawn-hard")?.checked,
            heal: !!el.querySelector("#dbg-spawn-heal")?.checked,
          },
        })
      );
    };

    on(el.querySelector("#dbg-spawn-go"), "click", fireSpawn);
    on(el.querySelector("#dbg-spawn-text"), "keydown", (kev) => {
      if (kev.key === "Enter") {
        kev.preventDefault();
        fireSpawn();
      }
    });

    on(el.querySelector("#dbg-eraser"), "change", (e) => {
      this.debugEraserOn = /** @type {HTMLInputElement} */ (e.target).checked;
    });

    on(el.querySelector("#dbg-spawn-auto"), "change", (e) => {
      if (!this.cfg.debug) return;
      const chk = /** @type {HTMLInputElement} */ (e.target).checked;
      this.cfg.debug.manualSpawn = chk ? false : true;
      this.spawnAcc = 0;
      this.updateDebugSpawnPanelVisibility();
      this.refreshHud();
    });

    on(el.querySelector("#dbg-skip-upg"), "change", (e) => {
      if (!this.cfg.debug) return;
      this.cfg.debug.skipUpgradePick = !!/** @type {HTMLInputElement} */ (
        e.target
      ).checked;
      if (this.cfg.debug.skipUpgradePick && this.pendingUpgradePicks > 0) {
        this.openUpgradePick();
      }
      this.refreshHud();
    });

    on(el.querySelector("#dbg-wave-min"), "click", () => {
      if (!this.running) return;
      this.wave = Math.max(1, this.wave - 1);
      this.refreshDebugWaveLabel();
      this.refreshHud();
    });
    on(el.querySelector("#dbg-wave-plus"), "click", () => {
      if (!this.running) return;
      this.wave = Math.min(999, this.wave + 1);
      this.refreshDebugWaveLabel();
      this.refreshHud();
    });

    on(el.querySelector("#dbg-pos-pick"), "click", () => {
      this.debugAwaitingSpawnClick = true;
      this.refreshDebugPosLabel();
    });

    on(el.querySelector("#dbg-pos-clear"), "click", () => {
      this.debugFixedSpawnWorld = null;
      this.debugAwaitingSpawnClick = false;
      this.refreshDebugPosLabel();
    });

    document.body.appendChild(el);
    this.debugSpawnPanelEl = el;

    const up = document.createElement("div");
    up.id = "debug-upgrades-panel";
    up.style.cssText = [
      "display:none",
      "position:fixed",
      "right:8px",
      "bottom:8px",
      "left:auto",
      "top:auto",
      "width:min(92vw,320px)",
      "max-height:min(48vh,420px)",
      "overflow:auto",
      "box-sizing:border-box",
      "padding:10px 10px 12px",
      "background:rgba(10,10,14,0.94)",
      "border:1px solid #445",
      "border-radius:6px",
      "color:#c8ccd8",
      "font:14px/1.35 system-ui,sans-serif",
      "z-index:4100",
      "box-shadow:0 4px 20px rgba(0,0,0,.45)",
    ].join(";");
    up.innerHTML = [
      '<b style="color:#9ad88a;">DEBUG UPGRADES</b>',
      '<p style="margin:6px 0 8px;font-size:13px;color:#778;">Card: left +1 stack, right −1. Row: − removes 1; ×10/×50 left adds, right subtracts; MAX left fills to cap, right sets stacks to 0.</p>',
      '<div id="dbg-upg-grid" style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;"></div>',
    ].join("");
    const grid = /** @type {HTMLDivElement | null} */ (up.querySelector("#dbg-upg-grid"));
    if (grid) {
      const toolBtnStyle = [
        "flex:1",
        "min-width:0",
        "padding:3px 2px",
        "font-size:12px",
        "line-height:1.1",
        "border-radius:4px",
        "border:1px solid #556",
        "background:#1e222c",
        "color:#ccd",
        "cursor:pointer",
      ].join(";");
      for (const d of ALL_UPGRADE_DEFS) {
        const wrap = document.createElement("div");
        wrap.setAttribute("data-upg-id", d.id);
        wrap.className = "dbg-upg-wrap";
        wrap.style.cssText = [
          "display:flex",
          "flex-direction:column",
          "border-radius:6px",
          "border:1px solid #445",
          "background:#161a22",
          "overflow:hidden",
        ].join(";");
        const main = document.createElement("div");
        main.className = "dbg-upg-main";
        main.title = `${formatUpgradeCardTitle(d)}\nLeft click +1 · right click −1`;
        main.style.cssText = [
          "padding:6px 8px",
          "cursor:pointer",
          "flex:1",
          "min-height:36px",
        ].join(";");
        const lbl = document.createElement("span");
        lbl.className = "dbg-upg-lbl";
        lbl.style.cssText =
          "font-size:13px;line-height:1.25;color:#c8ccd8;word-break:break-word;display:block";
        lbl.textContent = formatUpgradeCardTitle(d);
        const num = document.createElement("span");
        num.className = "dbg-upg-n";
        num.style.cssText =
          "display:block;font-size:13px;color:#9ab;margin-top:4px;width:100%";
        num.textContent = "0";
        main.appendChild(lbl);
        main.appendChild(num);
        const tools = document.createElement("div");
        tools.style.cssText =
          "display:flex;flex-wrap:wrap;gap:3px;padding:4px 5px 5px;border-top:1px solid #2a3040;background:#10141c";
        const mk = (act, label) => {
          const b = document.createElement("button");
          b.type = "button";
          b.setAttribute("data-act", act);
          b.textContent = label;
          b.style.cssText = toolBtnStyle;
          b.title =
            act === "dec1"
              ? "Remove 1 stack"
              : act === "add10"
                ? "+10 on left click · −10 on right"
                : act === "add50"
                  ? "+50 on left click · −50 on right"
                  : `MAX left → cap (${d.maxStacks >= 0 ? d.maxStacks : DEBUG_UPGRADE_PANEL_FILL_CAP}) · right → 0 stacks`;
          return b;
        };
        tools.appendChild(mk("dec1", "−"));
        tools.appendChild(mk("add10", "×10"));
        tools.appendChild(mk("add50", "×50"));
        tools.appendChild(mk("max", "MAX"));
        wrap.appendChild(main);
        wrap.appendChild(tools);
        grid.appendChild(wrap);
      }
    }
    on(up, "contextmenu", (e) => e.preventDefault());
    on(grid, "mousedown", (e) => {
      const ab = /** @type {HTMLElement} */ (e.target).closest(
        "button[data-act]"
      );
      if (ab && grid.contains(ab)) {
        const wrap = ab.closest("[data-upg-id]");
        const id = wrap?.getAttribute("data-upg-id");
        const act = ab.getAttribute("data-act");
        if (!id || !act) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.button === 2) {
          switch (act) {
            case "add10":
              this.debugBulkRemoveStacks(id, 10);
              break;
            case "add50":
              this.debugBulkRemoveStacks(id, 50);
              break;
            case "max":
              this.debugClearUpgradeStacks(id);
              break;
            default:
              break;
          }
          return;
        }
        if (e.button === 0) {
          switch (act) {
            case "dec1":
              this.debugRemoveUpgradeStack(id);
              break;
            case "add10":
              this.debugBulkAddStacks(id, 10);
              break;
            case "add50":
              this.debugBulkAddStacks(id, 50);
              break;
            case "max":
              this.debugFillStacksToCap(id);
              break;
            default:
              break;
          }
        }
        return;
      }
      const main = /** @type {HTMLElement} */ (e.target).closest(
        ".dbg-upg-main"
      );
      if (!main || !grid.contains(main)) return;
      const wrap = main.closest("[data-upg-id]");
      const id = wrap?.getAttribute("data-upg-id");
      if (!id) return;
      if (e.button === 0) {
        e.preventDefault();
        this.debugAddUpgradeStack(id);
      } else if (e.button === 2) {
        e.preventDefault();
        this.debugRemoveUpgradeStack(id);
      }
    });

    document.body.appendChild(up);
    this.debugUpgradesPanelEl = up;

    this.refreshDebugUpgradesGrid();
    this.refreshDebugPosLabel();
  }

  updateDebugSpawnPanelVisibility() {
    const el = this.debugSpawnPanelEl;
    const up = this.debugUpgradesPanelEl;
    if (!el || !up) return;
    const show =
      this.cfg.debug?.enabled &&
      this.running &&
      !this.upgradePickOpen &&
      !this.gameOverShown;
    el.style.display = show ? "block" : "none";
    up.style.display = show ? "block" : "none";
    if (show) {
      this.refreshDebugUpgradesGrid();
      this.refreshDebugPosLabel();
      this.refreshDebugWaveLabel();
      this.syncDebugPanelWidgets();
    }
  }

  spawnWordManualFromPanel(detail) {
    if (!this.running || this.upgradePickOpen) return;
    const raw = detail && detail.text != null ? String(detail.text) : "";
    const text = raw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 32);
    if (!text) return;
    let heal = !!detail.heal;
    if (heal) {
      const p = this.cfg.pickups;
      const maxHeal =
        p && typeof p.maxHealWordsOnScreen === "number"
          ? p.maxHealWordsOnScreen
          : 1;
      if (this.wordRows.filter((w) => w.isHealWord).length >= maxHeal) {
        heal = false;
      }
    }
    this.spawnWordAtRing(text, heal, {
      roughVisual: !heal && !!detail.hard,
      spawnFrozen: !!detail.freeze,
    });
  }

  /**
   * @param {string} text
   * @param {boolean} isHealWord
   * @param {{ roughVisual?: boolean, spawnFrozen?: boolean }} [meta]
   */
  spawnWordAtRing(text, isHealWord, meta = {}) {
    let x;
    let y;
    let dirX;
    let dirY;
    if (
      this.debugFixedSpawnWorld &&
      this.isDebugMode() &&
      Number.isFinite(this.debugFixedSpawnWorld.x) &&
      Number.isFinite(this.debugFixedSpawnWorld.y)
    ) {
      x = this.debugFixedSpawnWorld.x;
      y = this.debugFixedSpawnWorld.y;
      const dx = this.cx - x;
      const dy = this.cy - y;
      const len = Math.hypot(dx, dy) || 1;
      dirX = dx / len;
      dirY = dy / len;
    } else {
      const angle = Math.random() * Math.PI * 2;
      const R = this.spawnRadiusForNewWord();
      x = this.cx + Math.cos(angle) * R;
      y = this.cy + Math.sin(angle) * R;
      const dx = this.cx - x;
      const dy = this.cy - y;
      const len = Math.hypot(dx, dy) || 1;
      dirX = dx / len;
      dirY = dy / len;
    }

    const base =
      this.cfg.wordSpeed.base + (this.wave - 1) * this.cfg.wordSpeed.perWave;
    const jitter =
      this.cfg.wordSpeed.jitterMin +
      Math.random() * this.cfg.wordSpeed.jitterSpread;
    const speed =
      base * jitter * (this.runMods?.wordMoveMul ?? 1);

    const container = this.add.container(x, y);
    container.setDepth(5);

    const roughLook = !isHealWord && !!meta.roughVisual;
    const bg = this.add.rectangle(
      0,
      0,
      120,
      44,
      isHealWord ? 0x102818 : 0x12121e,
      0.92
    );
    bg.setStrokeStyle(
      2,
      isHealWord ? 0x44dd77 : roughLook ? 0x5c2a35 : this.strokeColor(),
      1
    );

    const typedText = this.add.text(0, 0, "", {
      fontFamily: FONT,
      fontSize: this.cfg.ui.wordFontSize,
      color: isHealWord ? "#c8ffdd" : roughLook ? "#ff8899" : this.typedColor(),
    });
    const restText = this.add.text(0, 0, text, {
      fontFamily: FONT,
      fontSize: this.cfg.ui.wordFontSize,
      color: "#c8c4d0",
    });

    container.add([bg, typedText, restText]);

    const row = {
      id: this.nextId++,
      text,
      progress: 0,
      speed,
      dirX,
      dirY,
      container,
      typedText,
      restText,
      bg,
      burnUntil: 0,
      burnSlow: 1,
      orbitSlowUntil: 0,
      orbitSlowMul: 1,
      isHealWord,
      roughVisual: roughLook,
      spawnFrozen:
        typeof meta.spawnFrozen === "boolean" ? meta.spawnFrozen : undefined,
    };
    this.layoutRow(row);
    this.wordRows.push(row);
  }

  spawnWord() {
    let text = pickRandomWordForWave(this.wave);
    let isHealWord = false;
    const p = this.cfg.pickups;
    const healChance =
      p && typeof p.healWordChance === "number" ? p.healWordChance : 0;
    const maxHeal =
      p && typeof p.maxHealWordsOnScreen === "number"
        ? p.maxHealWordsOnScreen
        : 1;
    if (healChance > 0) {
      const nHeal = this.wordRows.filter((w) => w.isHealWord).length;
      const roll =
        healChance >= 1 ? true : Math.random() < healChance;
      if (nHeal < maxHeal && roll) {
        isHealWord = true;
        text = pickHealCandidateText(this.wave);
      }
    }
    this.spawnWordAtRing(text, isHealWord, { roughVisual: false });
  }

  spawnInterval() {
    const raw = Math.max(
      this.cfg.spawn.intervalMinSec,
      this.cfg.spawn.intervalStartSec -
        (this.wave - 1) * this.cfg.spawn.intervalShrinkPerWaveSec
    );
    let interval = raw * (this.runMods?.spawnIntervalMul ?? 1);
    const d = this.cfg.debug;
    if (
      d?.enabled &&
      typeof d.spawnIntervalMul === "number" &&
      d.spawnIntervalMul > 0
    ) {
      interval *= d.spawnIntervalMul;
    }
    return interval;
  }

  /**
   * @param {KeyboardEvent} event
   */
  onKeyDown(event) {
    if (!this.running || this.upgradePickOpen || this.runPaused) return;
    if (document.activeElement?.id === "dbg-spawn-text") return;
    if (event.key.length !== 1 || !/[a-zA-Z]/.test(event.key)) return;
    event.preventDefault();
    const letter = event.key.toUpperCase();

    const target = this.pickTargetForCorrectLetter(letter);
    if (target) {
      this.letterCombo += 1;
      const wx = target.container.x;
      const wy = target.container.y;
      const willFinish = target.progress + 1 >= target.text.length;
      const hit = this.getNextTargetLetterWorldXY(target);
      this.fxTypingLaser(this.cx, this.cy, hit.x, hit.y);
      if (!willFinish) {
        this.fxGoodLetter(hit.x, hit.y, letter, this.letterCombo);
      }

      target.progress += 1;
      this.layoutRow(target);
      this.applyChainLightning(target, letter, wx, wy);

      if (willFinish) {
        this.finishWordKill(target, wx, wy);
      } else {
        this.maybeShieldRechargeFromCombo();
      }
    } else {
      this.letterCombo = 0;
      this.wordsClearedStreak = 0;
      const absorbed =
        (this.upgradeStacks.backshield || 0) > 0 &&
        this.shieldCharges > 0;
      if (absorbed) {
        this.shieldCharges--;
        this.floatPop(this.cx, this.cy - 36, "BLOCK", "#88ccff", -30, 8);
      } else {
        this.fxWrongKey();
        this.wrongKeyPenalty();
      }
    }
  }

  pickTargetForCorrectLetter(letter) {
    const candidates = [];
    for (const w of this.wordRows) {
      if (w.text[w.progress]?.toUpperCase() === letter) {
        candidates.push(w);
      }
    }
    if (candidates.length === 0) return null;

    if (this.focusId != null) {
      const focusedRow = this.wordRows.find((w) => w.id === this.focusId);
      if (!focusedRow) {
        this.focusId = null;
        this.wordRows.forEach((r) => this.layoutRow(r));
        return candidates[0];
      }
      const focused = candidates.find((w) => w.id === this.focusId);
      if (focused) return focused;
      // Letter matches another word but not the focused one — miss, keep focus (no silent switch).
      return null;
    }
    return candidates[0];
  }

  wrongKeyPenalty() {
    if (this.cfg.debug?.enabled && this.cfg.debug.noWrongKeySpeed) return;
    const victim = this.getWrongKeyVictimRow();
    if (!victim) return;
    const mult =
      1 +
      (this.cfg.wrongKey.speedMultiplier - 1) * this.runMods.wrongKeySoft;
    victim.speed *= mult;
  }

  /** Word box fully outside the viewport (world = screen for this scene). */
  isWordRowFullyOffViewport(row) {
    const W = this.scale.width;
    const H = this.scale.height;
    const wx = row.container.x;
    const wy = row.container.y;
    const hw = row.bg.width * 0.5;
    const hh = row.bg.height * 0.5;
    return (
      wx + hw < 0 ||
      wx - hw > W ||
      wy + hh < 0 ||
      wy - hh > H
    );
  }

  /**
   * Ray from screen center toward (wx, wy): first hit on the viewport border.
   * @returns {{ ex: number, ey: number, ux: number, uy: number } | null}
   */
  offscreenIncomingEdgeFromCenter(wx, wy) {
    const W = this.scale.width;
    const H = this.scale.height;
    const cx = this.cx;
    const cy = this.cy;
    const dx = wx - cx;
    const dy = wy - cy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    const rdx = dx / len;
    const rdy = dy / len;
    let bestT = Infinity;
    const tryX = (xEdge) => {
      if (Math.abs(rdx) < 1e-9) return;
      const t = (xEdge - cx) / rdx;
      if (t < 0 || t >= bestT) return;
      const y = cy + t * rdy;
      if (y >= -1 && y <= H + 1) bestT = t;
    };
    const tryY = (yEdge) => {
      if (Math.abs(rdy) < 1e-9) return;
      const t = (yEdge - cy) / rdy;
      if (t < 0 || t >= bestT) return;
      const x = cx + t * rdx;
      if (x >= -1 && x <= W + 1) bestT = t;
    };
    tryX(0);
    tryX(W);
    tryY(0);
    tryY(H);
    if (!Number.isFinite(bestT)) return null;
    return {
      ex: cx + bestT * rdx,
      ey: cy + bestT * rdy,
      ux: rdx,
      uy: rdy,
    };
  }

  redrawOffscreenIncomingAlerts() {
    const g = this.offscreenAlertGfx;
    if (!g) return;
    g.clear();
    if (
      !this.running ||
      this.runPaused ||
      this.upgradePickOpen ||
      this.gameOverShown
    ) {
      return;
    }

    const rows = this.wordRows.filter((w) =>
      this.isWordRowFullyOffViewport(w)
    );
    if (!rows.length) return;

    rows.sort((a, b) => this.distToPlayer(a) - this.distToPlayer(b));

    const used = new Set();
    const maxMarkers = 8;
    const W = this.scale.width;
    const H = this.scale.height;

    for (const row of rows) {
      if (used.size >= maxMarkers) break;
      const edge = this.offscreenIncomingEdgeFromCenter(
        row.container.x,
        row.container.y
      );
      if (!edge) continue;
      const qx = Math.round(edge.ex / 28);
      const qy = Math.round(edge.ey / 28);
      const key = `${qx},${qy}`;
      if (used.has(key)) continue;
      used.add(key);

      const { ex, ey, ux, uy } = edge;
      const tipX = Phaser.Math.Clamp(ex - ux * 10, 6, W - 6);
      const tipY = Phaser.Math.Clamp(ey - uy * 10, 6, H - 6);
      const depth = 14;
      const baseX = tipX - ux * depth;
      const baseY = tipY - uy * depth;
      const px = -uy;
      const py = ux;
      const bw = 6;
      const c = row.isHealWord ? 0x66dd99 : 0xdd9955;
      g.fillStyle(c, 0.45);
      g.lineStyle(2, c, 0.55);
      g.fillTriangle(
        tipX,
        tipY,
        baseX + px * bw,
        baseY + py * bw,
        baseX - px * bw,
        baseY - py * bw
      );
      g.strokeTriangle(
        tipX,
        tipY,
        baseX + px * bw,
        baseY + py * bw,
        baseX - px * bw,
        baseY - py * bw
      );
    }
  }

  /** @param {number} deltaMs */
  update(_time, deltaMs) {
    if (!this.running) return;
    if (this.upgradePickOpen) {
      this.redrawOffscreenIncomingAlerts();
      this.refreshHud();
      return;
    }
    if (this.runPaused) {
      this.redrawOffscreenIncomingAlerts();
      return;
    }
    const dt = Math.min(
      this.cfg.time.maxFrameDeltaSec,
      deltaMs / 1000
    );

    if (!this.debugManualSpawnOnly()) {
      this.spawnAcc += dt;
      const interval = this.spawnInterval();
      while (this.spawnAcc >= interval) {
        this.spawnAcc -= interval;
        this.spawnWord();
      }
    }

    for (const w of this.wordRows) {
      if (w.orbitSlowUntil && this.time.now >= w.orbitSlowUntil) {
        w.orbitSlowUntil = 0;
        w.orbitSlowMul = 1;
      }
      const burnMul =
        w.burnUntil && this.time.now < w.burnUntil ? w.burnSlow ?? 0.82 : 1;
      const orbitMul =
        w.orbitSlowUntil && this.time.now < w.orbitSlowUntil
          ? w.orbitSlowMul
          : 1;
      const move =
        this.wordRowFrozen(w) ? 0 : w.speed * burnMul * orbitMul * dt;
      w.container.x += w.dirX * move;
      w.container.y += w.dirY * move;
    }

    this.updateOrbitProjectiles(dt);

    this.runTimeSec += dt;
    const chaosThr = this.cfg.chaos?.crackedAfterSec ?? 75;
    const effT = this.effectiveDebugRunTimeSec();
    if (
      !this.chaosUnlockGiven &&
      (this.cfg.chaos?.firstUnlockBonusPick ?? true) &&
      effT >= chaosThr
    ) {
      this.chaosUnlockGiven = true;
      this.pendingUpgradePicks += 1;
      this.floatPop(this.cx, this.cy - 82, "CRACKED SHOP", "#ffdd44", -28, 8);
    }
    const bonusEvery = this.cfg.chaos?.bonusPickEverySec ?? 0;
    if (bonusEvery > 0 && effT >= chaosThr) {
      this.chaosPickAcc += dt;
      while (this.chaosPickAcc >= bonusEvery) {
        this.chaosPickAcc -= bonusEvery;
        this.pendingUpgradePicks += 1;
      }
    }

    if (!this.upgradePickOpen) {
      this.refreshPlayerAim(dt);
    }

    const healPickup = this.wordRows.filter(
      (w) => w.isHealWord && this.distToPlayer(w) < this.hitDist()
    );
    for (const w of healPickup) {
      this.collectHealWordByTouch(w);
    }

    const hit = this.wordRows.filter(
      (w) => !w.isHealWord && this.distToPlayer(w) < this.hitDist()
    );
    if (hit.length) {
      const invuln =
        this.cfg.debug?.enabled && this.cfg.debug.noWordDamage;
      this.letterCombo = 0;
      this.wordsClearedStreak = 0;
      if (!invuln) {
        this.fxPlayerHit();
      }
      let dmg = hit.length;
      while (
        !invuln &&
        (this.upgradeStacks.backshield || 0) > 0 &&
        this.shieldCharges > 0 &&
        dmg > 0
      ) {
        this.shieldCharges--;
        dmg--;
      }
      if (!invuln) {
        this.lives -= dmg;
      }
      const hitIds = new Set(hit.map((w) => w.id));
      if (this.focusId != null && hitIds.has(this.focusId)) {
        this.focusId = null;
      }
      for (const w of hit) {
        w.container.destroy();
      }
      this.wordRows = this.wordRows.filter((w) => !hitIds.has(w.id));
      this.wordRows.forEach((r) => this.layoutRow(r));
      if (!invuln && this.lives <= 0) {
        this.failGame();
        return;
      }
    }

    const waveBefore = this.wave;
    while (
      this.score >=
      this.wave * this.cfg.progression.scoreBracketPerWave
    ) {
      this.wave += 1;
      this.lives = Math.min(
        this.lives + this.cfg.progression.livesOnWaveClear,
        this.getEffectiveMaxLives()
      );
    }
    const wavesGained = this.wave - waveBefore;
    if (wavesGained > 0) {
      this.pendingUpgradePicks += wavesGained;
    }

    this.redrawOffscreenIncomingAlerts();
    this.refreshHud();

    if (this.pendingUpgradePicks > 0 && !this.upgradePickOpen) {
      this.openUpgradePick();
    }
  }

  positionGameOverLayer() {
    if (!this.gameOverLayer) return;
    const w = this.scale.width;
    const h = this.scale.height;
    const block = this.gameOverLayer.getAt(0);
    const t1 = this.gameOverLayer.getAt(1);
    const t2 = this.gameOverLayer.getAt(2);
    block.setPosition(w * 0.5, h * 0.5);
    block.setSize(w, h);
    t1.setPosition(w * 0.5, h * 0.44);
    t2.setPosition(w * 0.5, h * 0.54);
  }

  failGame() {
    this.running = false;
    this.runPaused = false;
    this.hideRunPauseOverlay();
    this.clearOrbitProjectiles();
    this.destroyUpgradePickUi();
    this.upgradePickOpen = false;
    this.pendingUpgradePicks = 0;
    for (const w of this.wordRows) {
      w.container.destroy();
    }
    this.wordRows = [];
    this.gameOverShown = true;
    this.redrawOffscreenIncomingAlerts();

    const w = this.scale.width;
    const h = this.scale.height;
    this.gameOverLayer = this.add.container(0, 0);
    this.gameOverLayer.setDepth(4000);
    this.gameOverLayer.setScrollFactor(0);

    const block = this.add
      .rectangle(w * 0.5, h * 0.5, w, h, 0x060608, 0.9)
      .setScrollFactor(0);
    const t1 = this.add
      .text(w * 0.5, h * 0.44, "GAME OVER", {
        fontFamily: FONT,
        fontSize: SCREEN_UI.gameOverTitle,
        color: "#e8e6e3",
      })
      .setOrigin(0.5)
      .setScrollFactor(0);
    const t2 = this.add
      .text(
        w * 0.5,
        h * 0.54,
        `SCORE ${this.score}\nWAVE ${this.wave}\n\nSPACE / CLICK`,
        {
          fontFamily: FONT,
          fontSize: SCREEN_UI.gameOverSub,
          color: "#7a8090",
          align: "center",
        }
      )
      .setOrigin(0.5)
      .setScrollFactor(0);
    this.gameOverLayer.add([block, t1, t2]);
    this.refreshHud();
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  width: window.innerWidth,
  height: window.innerHeight,
  parent: "game",
  backgroundColor: "#0a0a0c",
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.NO_CENTER,
  },
  scene: [MainScene],
});
