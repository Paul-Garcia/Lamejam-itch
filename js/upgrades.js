/**
 * Vampire-Survivor-style upgrades. Picked one at a time when your wave goes up.
 * After `chaos.crackedAfterSec`, cracked cards enter the pool (stronger, sillier).
 * @typedef {{ id: string, title: string, hint: string, maxStacks: number, cracked?: boolean, apply: (scene: object) => void }} UpgradeDef
 * `maxStacks < 0` (e.g. `-1`) = no stack cap for picks / grants / debug.
 */

/**
 * @param {UpgradeDef | null | undefined} def
 * @param {number} n
 */
export function upgradeAtMaxStacks(def, n) {
  if (!def || def.maxStacks < 0) return false;
  return n >= def.maxStacks;
}

/** @type {UpgradeDef[]} */
export const UPGRADE_DEFS = [
  {
    id: "steady_hands",
    title: "STEADY HANDS",
    hint: "All words move 8% slower (also current ones).",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.wordMoveMul *= 0.92;
      scene.wordRows.forEach((w) => {
        w.speed *= 0.92;
      });
    },
  },
  {
    id: "breathing_room",
    title: "BREATHING ROOM",
    hint: "10% longer gap between new words.",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.spawnIntervalMul *= 1.1;
    },
  },
  {
    id: "iron_padding",
    title: "IRON PADDING",
    hint: "Words must get closer to hurt you (smaller hit radius).",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.hitRadiusBonus += 6;
      scene.drawDangerZone();
    },
  },
  {
    id: "soft_typo",
    title: "SOFT TYPO",
    hint: "Wrong-key speed spike hurts less.",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.wrongKeySoft *= 0.88;
    },
  },
  {
    id: "vitality",
    title: "VITALITY",
    hint: "+1 max HP and heal 1 (if not full).",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.maxLivesBonus += 1;
      scene.lives = Math.min(
        scene.lives + 1,
        scene.getEffectiveMaxLives()
      );
    },
  },
  {
    id: "suffix_slayer",
    title: "SUFFIX SLAYER",
    hint: "Clearing a word also clears others sharing its ending (longer suffix per stack).",
    maxStacks: -1,
    apply() {},
  },
  {
    id: "backshield",
    title: "BACKSPACE SHIELD",
    hint: "+1 shield charge & cap. Shields block hits & typos. Combo refills.",
    maxStacks: -1,
    apply(scene) {
      scene.maxShield = (scene.maxShield || 0) + 1;
      scene.shieldCharges = Math.min(
        (scene.shieldCharges || 0) + 1,
        scene.maxShield
      );
    },
  },
  {
    id: "burn_word",
    title: "BURN WORD",
    hint: "Finishing a word slows the closest words (fire splash, any range).",
    maxStacks: -1,
    apply() {},
  },
  {
    id: "orbit_shards",
    title: "ORBIT SHARDS",
    hint: "Crystals orbit you and pop words on contact (more stacks = more shards, faster spin).",
    maxStacks: -1,
    apply() {},
  },
  {
    id: "orbit_wisps",
    title: "ORBIT WISPS",
    hint: "Wisps orbit farther; words they touch are slowed for a short time (stacks = more wisps, stronger slow).",
    maxStacks: -1,
    apply() {},
  },
];

/** Stronger / joke upgrades — only roll after run time threshold (see chaos config). */
/** @type {UpgradeDef[]} */
export const CRACKED_DEFS = [
  {
    id: "cracked_glutton",
    cracked: true,
    title: "CRACKED · GLUTTON",
    hint: "Score per kill ×1.14 (stacks). You are the economy.",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.scoreMul *= 1.14;
    },
  },
  {
    id: "cracked_sloth_world",
    cracked: true,
    title: "CRACKED · SLOTH WORLD",
    hint: "Words 12% slower right now + forever (also current).",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.wordMoveMul *= 0.88;
      scene.wordRows.forEach((w) => {
        w.speed *= 0.88;
      });
    },
  },
  {
    id: "cracked_extra_pull",
    cracked: true,
    title: "CRACKED · ONE MORE ROLL",
    hint: "Immediately +1 extra upgrade pick (stacks = more picks now).",
    maxStacks: -1,
    apply(scene) {
      scene.pendingUpgradePicks = (scene.pendingUpgradePicks || 0) + 1;
    },
  },
  {
    id: "cracked_wide_boi",
    cracked: true,
    title: "CRACKED · WIDE BOI",
    hint: "Huge comfort: words must get much closer to hurt you.",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.hitRadiusBonus += 14;
      scene.drawDangerZone();
    },
  },
  {
    id: "cracked_espresso",
    cracked: true,
    title: "CRACKED · ESPRESSO",
    hint: "Spawn gap +20%. More time between new words.",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.spawnIntervalMul *= 1.2;
    },
  },
  {
    id: "cracked_typo_void",
    cracked: true,
    title: "CRACKED · TYPO VOID",
    hint: "Typos hurt 25% less (multiplicative).",
    maxStacks: -1,
    apply(scene) {
      scene.runMods.wrongKeySoft *= 0.75;
    },
  },
  {
    id: "combo_blast",
    cracked: true,
    title: "CRACKED · COMBO BLAST",
    hint: "3 words cleared in a row = explosion (clears closest words, any range).",
    maxStacks: -1,
    apply() {},
  },
  {
    id: "chain_lightning",
    cracked: true,
    title: "CRACKED · CHAIN LIGHTNING",
    hint: "Each correct letter zaps fewer nearby words and strips at most 2 letters from their end (weaker per stack).",
    maxStacks: -1,
    apply() {},
  },
];

export const ALL_UPGRADE_DEFS = [...UPGRADE_DEFS, ...CRACKED_DEFS];

/** @param {string} id */
export function getUpgradeDefById(id) {
  const fromNormal = UPGRADE_DEFS.find((d) => d.id === id);
  if (fromNormal) return fromNormal;
  return CRACKED_DEFS.find((d) => d.id === id) ?? null;
}

/**
 * Readable card title (Press Start 2P handles middot · poorly).
 * @param {UpgradeDef} def
 */
export function formatUpgradeCardTitle(def) {
  if (!def) return "";
  return def.title
    .replace(/\u00B7/g, "-")
    .replace(/\s*·\s*/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Short label for the HUD BUILD block (cracked = strip CRACKED · prefix).
 * @param {UpgradeDef} def
 */
export function formatUpgradeHudShort(def) {
  if (!def) return "";
  let t = def.title
    .replace(/\u00B7/g, " ")
    .replace(/\s*·\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (def.cracked) {
    t = t.replace(/^CRACKED\s+/i, "").trim();
    const rest = t.length > 12 ? `${t.slice(0, 11)}.` : t;
    return `★${rest}`;
  }
  const parts = t.split(" ").filter(Boolean);
  const j = parts.slice(0, 2).join(" ");
  return j.length > 15 ? `${j.slice(0, 14)}.` : j;
}

/**
 * HUD block: list owned upgrades (short labels + stack count).
 * @param {Record<string, number> | null | undefined} stacks
 */
export function formatOwnedUpgradesForHud(stacks) {
  const s = stacks && typeof stacks === "object" ? stacks : {};
  /** @type {{ id: string, n: number, label: string }[]} */
  const rows = [];
  for (const [id, raw] of Object.entries(s)) {
    const n = typeof raw === "number" ? raw : 0;
    if (n < 1) continue;
    const def = getUpgradeDefById(id);
    let label;
    if (def) {
      label = formatUpgradeHudShort(def);
    } else {
      label = id.replace(/_/g, " ").slice(0, 14);
    }
    rows.push({ id, n, label });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  if (rows.length === 0) return "";
  const maxLines = 16;
  const shown = rows.slice(0, maxLines);
  const lines = shown.map((r) => (r.n > 1 ? `${r.label} x${r.n}` : r.label));
  let block = `\nBUILD\n${lines.join("\n")}`;
  if (rows.length > maxLines) {
    block += `\n+${rows.length - maxLines}`;
  }
  return block;
}

/**
 * @param {UpgradeDef | null | undefined} def
 */
export function isCrackedUpgrade(def) {
  return !!(def && def.cracked);
}

/**
 * @param {{ upgradeStacks: Record<string, number>, runTimeSec?: number, cfg?: { chaos?: Record<string, number> } }}} scene
 */
export function crackedUnlocked(scene) {
  const dbg = scene.cfg?.debug;
  if (dbg?.enabled && dbg.crackedShopUnlocked) return true;
  const base = scene.runTimeSec ?? 0;
  const fake =
    dbg?.enabled && typeof dbg.fakeRunTimeSec === "number"
      ? dbg.fakeRunTimeSec
      : 0;
  const t = base + fake;
  const need = scene.cfg?.chaos?.crackedAfterSec ?? 75;
  return t >= need;
}

/** Count of distinct upgrades taken at least once (VS-style “slots used”). */
export function countOwnedUpgradeTypes(scene) {
  const s = scene.upgradeStacks || {};
  return Object.keys(s).filter((k) => (s[k] || 0) > 0).length;
}

/** @param {{ cfg?: { upgrades?: { maxUniqueTypes?: number } } }}} scene */
export function upgradeSlotCap(scene) {
  const v = scene.cfg?.upgrades?.maxUniqueTypes;
  return typeof v === "number" && v > 0 ? v : 0;
}

/**
 * After slot cap: only upgrades you already own can appear (level-ups).
 * @param {{ upgradeStacks: Record<string, number>, cfg?: object }} scene
 * @param {UpgradeDef[]} defs
 */
function slotCapFilter(scene, defs) {
  const cap = upgradeSlotCap(scene);
  if (!cap) return defs;
  if (countOwnedUpgradeTypes(scene) < cap) return defs;
  return defs.filter((d) => (scene.upgradeStacks[d.id] || 0) > 0);
}

/**
 * @param {{ upgradeStacks: Record<string, number> }} scene
 * @param {UpgradeDef[]} defs
 */
function availableFrom(scene, defs) {
  return defs.filter((d) => {
    const n = scene.upgradeStacks[d.id] || 0;
    return !upgradeAtMaxStacks(d, n);
  });
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

/**
 * @param {{ upgradeStacks: Record<string, number>, runTimeSec?: number, cfg?: object }} scene
 * @param {number} count
 * @returns {UpgradeDef[]}
 */
export function rollUpgradeOffers(scene, count) {
  const normal = slotCapFilter(scene, availableFrom(scene, UPGRADE_DEFS));
  const cracked = crackedUnlocked(scene)
    ? slotCapFilter(scene, availableFrom(scene, CRACKED_DEFS))
    : [];
  const n = Math.max(1, Math.min(6, count | 0));

  if (normal.length === 0 && cracked.length === 0) return [];

  const out = /** @type {UpgradeDef[]} */ ([]);
  const used = new Set();

  if (cracked.length > 0) {
    shuffleInPlace(cracked);
    const c = cracked[0];
    out.push(c);
    used.add(c.id);
  }

  const pool = normal.filter((d) => !used.has(d.id));
  shuffleInPlace(pool);
  for (const d of pool) {
    if (out.length >= n) break;
    out.push(d);
    used.add(d.id);
  }

  if (out.length < n && cracked.length > 1) {
    const more = cracked.filter((d) => !used.has(d.id));
    shuffleInPlace(more);
    for (const d of more) {
      if (out.length >= n) break;
      out.push(d);
      used.add(d.id);
    }
  }

  shuffleInPlace(out);
  return out.slice(0, n);
}
