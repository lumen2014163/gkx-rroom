// PROTOTYPE - NOT FOR PRODUCTION
// Question: 把这套 36 位选手、连串触发与固定结算顺序的桌游规则做成电子版后，掷骰竞速与能力混战是否依然胡闹好玩，而且规则能自动算清楚？
// Date: 2026-12-15
// Every tuning value lives here, each with value, min, max and step. The game reads them live
// through tune.<name> (index.html); the tweak panel, an add-on, writes them back here.
window.CONFIG = {
  seed: 1, // every gameplay random call reads rng(), seeded from this (or ?seed= in the address)
  volume: { value: 1.5, min: 0, max: 3, step: 0.05 }, // master volume; 1.5 = three times the previous default (0.5)
  // Match structure
  raceCount: { value: 4, min: 1, max: 4, step: 1 },        // races per match
  trackLength: { value: 30, min: 20, max: 40, step: 1 },    // spaces from Start to the finish line
  diceSides: { value: 6, min: 4, max: 8, step: 1 },         // faces on a die
  // Medal values per race (race 1..4)
  gold1: { value: 3, min: 0, max: 10, step: 1 },
  silver1: { value: 1, min: 0, max: 10, step: 1 },
  gold2: { value: 4, min: 0, max: 10, step: 1 },
  silver2: { value: 2, min: 0, max: 10, step: 1 },
  gold3: { value: 4, min: 0, max: 10, step: 1 },
  silver3: { value: 2, min: 0, max: 10, step: 1 },
  gold4: { value: 5, min: 0, max: 10, step: 1 },
  silver4: { value: 3, min: 0, max: 10, step: 1 },
  // Ability values
  starPoints: { value: 1, min: 0, max: 3, step: 1 },        // points for stopping on a wild-track star
  sisyphusChips: { value: 4, min: 0, max: 8, step: 1 },     // pre-race points for Sisyphus
  maxAbilityEvents: { value: 300, min: 60, max: 900, step: 10 }, // loop guard: ability/move events per race
  // AI habits (the "认真型" bot)
  aiRerollMax: { value: 2, min: 1, max: 6, step: 1 },        // reroll when the die is at most this (dicemonger window)
  aiMagicianRerollMax: { value: 3, min: 1, max: 6, step: 1 },// reroll when the die is at most this (magician)
  // Presentation
  diceRollSec: { value: 1.1, min: 0.1, max: 2.5, step: 0.05 }, // seconds the die tumbles before settling
  diceResultHoldSec: { value: 2.0, min: 0.2, max: 5, step: 0.1 }, // seconds the settled die result stays shown before play continues
  moveAnimSec: { value: 0.22, min: 0.05, max: 0.6, step: 0.01 }, // seconds a piece slides to its new space
  stepAnimSec: { value: 0.24, min: 0.04, max: 0.6, step: 0.01 }, // seconds a piece takes per board space while walking step by step
  handoverBannerSec: { value: 1.8, min: 0.8, max: 4, step: 0.1 }, // seconds the hot-seat handover banner stays visible
  aiDraftThinkSec: { value: 0.6, min: 0.1, max: 2, step: 0.05 }, // seconds an AI player pauses before picking a character / race athlete
  aiDraftRevealSec: { value: 0.8, min: 0.1, max: 2, step: 0.05 }, // seconds the AI's picked card stays highlighted
  cardTextSize: { value: 16, min: 14, max: 18, step: 1 },   // px for ability text on cards
};
