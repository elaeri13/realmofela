// Which version is running (set at build time; see vite.config.js).
const BUILD_ID = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';
import { schoolDate, localDateFromYmd, effectiveReleaseDates, resolveCurrentSessions } from './lessonAutomation.js';
import { db, auth, ref, set, get, update, onValue, push, query, limitToLast, runTransaction, signInAnonymously } from './firebaseClient.js'
import { NAMES, EPITHETS } from './data/characterNames.js'
import { CHARACTER_ABILITIES, LEVEL10_FRAME_ID, XP_PER_LEVEL, rewardsForLevel, levelStatus, claimableLevels, trackLevels, nextRewardLevel, nextMilestoneLevel, abilityStatus, levelsToCelebrate, isMilestone, isAbilityLevel, isClaimablePart, partLabel, partIcon } from './levelRewards.js'
import { classIdForStudent, listSessionOptions, sessionLabel, resolveTodaysLesson, planMoveToToday, hasStartedSession, planAllPeriods, summarizeTodaysLessons } from './currentSession.js'
import { TIER_INFO, POTIONS, RETIRED_POTIONS, earnInto, openInto, armInto, migratePotionsInto, successfulAfterLaunch, isChestSession, chestKey } from './questChests.js'
import { releaseConfig, isManaged, isReleaseTile, releaseTiles, releaseFor, baseRelease, canWorkOn, planEnable, planDisable, previewEnable, planSetAll, planTogglePeriod, nextToRelease, applyPlan, summarize as summarizeRelease, CLASS_IDS } from './lessonRelease.js'
import { isCatchUpPilot, catchUpKey, catchUpView, applyCatchUp, sessionContent, gradePractice, practiceParts, passMinOf, reviewsOf, catchUpSessions } from './catchUp.js'

/* ═══════════════════════════════════════════════
   REALM OF ELA  —  Pure Vanilla JS
   No dependencies · Works offline · Chromebook safe
═══════════════════════════════════════════════ */

/* ─── EDIT STUDENTS HERE ───────────────────────
   Data is loaded from classData.json — edit that file to update students.
──────────────────────────────────────────────── */
let CLASS_DATA = null;
let BOSS_SCHEDULE = {};

/* ─── CONSTANTS ─── */
const CLS_COLOR = {
  warrior:"#7C3AED", archer:"#059669", elf:"#16A34A", wizard:"#0891B2",
  fairy:"#EC4899", // legacy fallback
  mage:"#0891B2", ranger:"#059669", healer:"#16A34A", rogue:"#7C3AED"
};
const CLS_LABEL = {
  warrior:"Warrior", archer:"Archer", elf:"Elf", wizard:"Wizard",
  fairy:"Elf", // legacy fallback
  mage:"Wizard", ranger:"Archer", healer:"Elf", rogue:"Warrior"
};
function clsKey(student, merged) {
  const raw = merged.avatarClass || merged.character || student.avatarClass || "warrior";
  return raw === "fairy" ? "elf" : raw; // migrate legacy "fairy" to "elf"
}
const ITEMS = {
  // Retired stat potions: upgraded once per student to the potions below (see questChests.js)
  health_potion:    { i:"🧪", img:"icon_potion_red.png",  n:"Health Potion",   desc:"Retired — upgrades to a Fortune Potion" },
  behavior_potion:  { i:"🔵", img:"icon_potion_blue.png",  n:"Mana Potion",     desc:"Retired — upgrades to an Insight Potion" },
  stamina_potion:   { i:"💚", img:"icon_potion_green.png", n:"Focus Potion",    desc:"Retired — upgrades to a Luck Potion" },
  potion_insight:   { i:"✨", img:"icon_potion_blue.png",  n:"Insight Potion",  desc:"2× base XP on your next completed lesson" },
  potion_fortune:   { i:"🪙", img:"icon_potion_red.png",   n:"Fortune Potion",  desc:"2× base Gold on your next completed lesson" },
  potion_luck:      { i:"🍀", img:"icon_potion_green.png", n:"Luck Potion",     desc:"Your next Quest Chest is Silver or better" },
  gold_pouch:       { i:"💰", img:"icon_gold.png",         n:"Gold Pouch",      desc:"Open for +25 Gold" },
  scroll:           { i:"📜", img:"icon_scroll.png",       n:"Scroll",          desc:"Hint during boss fight" },
  shield:           { i:"🛡️", img:"icon_shield.png",       n:"Shield",          desc:"Protect 1 missed assignment" },
  amulet:           { i:"🟣", img:"icon_star.png",         n:"Starlight Sigil", desc:"Preview boss questions" },
  phoenix:          { i:"🔥", img:"icon_feather.png",      n:"Phoenix Feather", desc:"Restore all stats" },
  sword:            { i:"⚔️", img:null,                    n:"Sword",           desc:"Mark of a true warrior" },
  badge:            { i:"🏅", img:null,                    n:"Honor Badge",     desc:"Awarded for excellence" },
  crown:            { i:"👑", img:null,                    n:"Crown",           desc:"Symbol of legendary status" },
};
const EQUIPPABLE = new Set(['sword', 'shield', 'amulet']);
const EQUIP_SLOTS = [
  { label: 'Weapon',    icon: '⚔️', key: 'weapon',    itemKey: 'sword'  },
  { label: 'Shield',    icon: '🛡️', key: 'shield',    itemKey: 'shield' },
  { label: 'Accessory', icon: '💎', key: 'accessory', itemKey: 'amulet' },
];
const EQUIP_TIER_COLOR  = { common:"#9CA3AF", rare:"#3B82F6", epic:"#8B5CF6", legendary:"#F59E0B" };
const EQUIP_TYPE_ICON   = { weapon:"⚔️", shield:"🛡️", accessory:"💎" };
const EQUIP_LINE_NAMES  = {
  valeblade:"Vale Blade", valefang:"Vale Fang",
  valeguard:"Vale Guard", valecharm:"Vale Charm",
};
const EQUIP_LEGENDARY_NAMES = {
  "accessory_valecharm_legendary": "Seraphine's Blessing",
};
const EQUIP_POOLS = {
  "The Verdant Vale": {
    accessory: { common:["accessory_valecharm_common"], rare:["accessory_valecharm_rare"], epic:["accessory_valecharm_epic"], legendary:"accessory_valecharm_legendary" },
  },
  "The Stone Kingdoms": {
    // No unique equipment art yet; includes Verdant Vale items so Land 2 students still see rewards
    accessory: { common:["accessory_valecharm_common"], rare:["accessory_valecharm_rare"], epic:["accessory_valecharm_epic"], legendary:"accessory_valecharm_legendary" },
  },
};
/* ─── SEASONAL COLLECTIBLES ─── */
const SEASONAL_SETS = [
  { id:"back_to_school",     label:"Back to School",        emoji:"✏️",  startDate:"2026-08-01", endDate:"2026-09-30",
    badges:[
      { id:"seasonal_bts_pencil",      name:"Pencil of Knowledge",   img:"back_to_school_pencil.png"      },
      { id:"seasonal_bts_backpack",    name:"Scholar's Backpack",    img:"back_to_school_backpack.png"    },
      { id:"seasonal_bts_apple",       name:"Teacher's Apple",       img:"back_to_school_apple.png"       },
      { id:"seasonal_bts_scissors",    name:"Scissors of Craft",     img:"back_to_school_scissors.png"    },
      { id:"seasonal_bts_sharpener",   name:"Sharpener's Edge",      img:"back_to_school_sharpener.png"   },
      { id:"seasonal_bts_glue",        name:"Glue of Creation",      img:"back_to_school_glue.png"        },
      { id:"seasonal_bts_tape",        name:"Tape of Unity",         img:"back_to_school_tape.png"        },
      { id:"seasonal_bts_calendar",    name:"Scholar's Calendar",    img:"back_to_school_calendar.png"    },
      { id:"seasonal_bts_exam",        name:"Champion's Exam",       img:"back_to_school_exam.png"        },
      { id:"seasonal_bts_calculator",  name:"Calculator of Logic",   img:"back_to_school_calculator.png"  },
    ]},
  { id:"fall_halloween",     label:"Fall & Halloween",      emoji:"🎃",  startDate:"2026-10-01", endDate:"2026-10-31",
    badges:[
      { id:"seasonal_fall_pumpkin",   name:"Lantern Pumpkin",      img:"seasonal_fall_pumpkin.png"   },
      { id:"seasonal_fall_leaf",      name:"Crimson Leaf",         img:"seasonal_fall_leaf.png"      },
      { id:"seasonal_fall_ghost",     name:"Wandering Spirit",     img:"seasonal_fall_ghost.png"     },
      { id:"seasonal_fall_witch",     name:"Witch's Hat",          img:"seasonal_fall_witch.png"     },
      { id:"seasonal_fall_bat",       name:"Shadow Bat",           img:"seasonal_fall_bat.png"       },
      { id:"seasonal_fall_cauldron",  name:"Bubbling Cauldron",    img:"seasonal_fall_cauldron.png"  },
    ]},
  { id:"winter_holiday",     label:"Winter Holiday",        emoji:"❄️",  startDate:"2026-11-01", endDate:"2026-12-31",
    badges:[
      { id:"seasonal_winter_snowflake", name:"Frost Snowflake",    img:"seasonal_winter_snowflake.png" },
      { id:"seasonal_winter_star",    name:"Winter Star",          img:"seasonal_winter_star.png"    },
      { id:"seasonal_winter_bell",    name:"Jingle Bell",          img:"seasonal_winter_bell.png"    },
      { id:"seasonal_winter_mitten",  name:"Cozy Mitten",          img:"seasonal_winter_mitten.png"  },
      { id:"seasonal_winter_pine",    name:"Pine Bough",           img:"seasonal_winter_pine.png"    },
      { id:"seasonal_winter_gift",    name:"Wrapped Gift",         img:"seasonal_winter_gift.png"    },
    ]},
  { id:"new_year_valentine", label:"New Year & Valentine's", emoji:"💝", startDate:"2027-01-01", endDate:"2027-02-28",
    badges:[
      { id:"seasonal_nyw_firework",   name:"Celebration Firework", img:"seasonal_nyw_firework.png"   },
      { id:"seasonal_nyw_heart",      name:"Crimson Heart",        img:"seasonal_nyw_heart.png"      },
      { id:"seasonal_nyw_confetti",   name:"Confetti Burst",       img:"seasonal_nyw_confetti.png"   },
      { id:"seasonal_nyw_rose",       name:"Rose of Valor",        img:"seasonal_nyw_rose.png"       },
      { id:"seasonal_nyw_crown",      name:"New Year Crown",       img:"seasonal_nyw_crown.png"      },
      { id:"seasonal_nyw_arrow",      name:"Cupid's Arrow",        img:"seasonal_nyw_arrow.png"      },
    ]},
  { id:"spring",             label:"Spring",                emoji:"🌸",  startDate:"2027-03-01", endDate:"2027-04-30",
    badges:[
      { id:"seasonal_spring_flower",  name:"Bloom Flower",         img:"seasonal_spring_flower.png"  },
      { id:"seasonal_spring_egg",     name:"Painted Egg",          img:"seasonal_spring_egg.png"     },
      { id:"seasonal_spring_butterfly",name:"Spring Butterfly",    img:"seasonal_spring_butterfly.png"},
      { id:"seasonal_spring_rain",    name:"April Rain Drop",      img:"seasonal_spring_rain.png"    },
      { id:"seasonal_spring_chick",   name:"Golden Chick",         img:"seasonal_spring_chick.png"   },
      { id:"seasonal_spring_rainbow", name:"Rainbow Arch",         img:"seasonal_spring_rainbow.png" },
    ]},
  { id:"end_of_year",        label:"End of Year",           emoji:"🎓",  startDate:"2027-05-01", endDate:"2027-06-30",
    badges:[
      { id:"seasonal_eoy_scroll",     name:"Scholar's Scroll",     img:"seasonal_eoy_scroll.png"     },
      { id:"seasonal_eoy_medal",      name:"Gold Medal",           img:"seasonal_eoy_medal.png"      },
      { id:"seasonal_eoy_mortarboard",name:"Graduation Cap",       img:"seasonal_eoy_mortarboard.png"},
      { id:"seasonal_eoy_trophy",     name:"Champion Trophy",      img:"seasonal_eoy_trophy.png"     },
      { id:"seasonal_eoy_book",       name:"Tome of Tales",        img:"seasonal_eoy_book.png"       },
      { id:"seasonal_eoy_star",       name:"Star of Excellence",   img:"seasonal_eoy_star.png"       },
    ]},
];
function getActiveSeasonalSet() {
  const today = new Date().toISOString().slice(0, 10);
  return SEASONAL_SETS.find(s => today >= s.startDate && today <= s.endDate) || null;
}

/* ─── COSMETICS MANIFEST ─── */
const COSMETICS_MANIFEST = [
  // ── Land frames (unlock on completing each land) ─────────────────────────
  { id:'frame_land_1', displayName:'Verdant Vale Frame',    category:'land', assetPath:'/cosmetics/frames/land/verdant-vale.png',    unlockType:'land_complete', unlockValue:1 },
  { id:'frame_land_2', displayName:'Stone Kingdoms Frame',  category:'land', assetPath:'/cosmetics/frames/land/stone-kingdoms.png',  unlockType:'land_complete', unlockValue:2 },
  { id:'frame_land_3', displayName:'Drowned Depths Frame',  category:'land', assetPath:'/cosmetics/frames/land/drowned-depths.png',  unlockType:'land_complete', unlockValue:3 },
  { id:'frame_land_4', displayName:'Thornwood Frame',       category:'land', assetPath:'/cosmetics/frames/land/thornwood.png',       unlockType:'land_complete', unlockValue:4 },
  { id:'frame_land_5', displayName:'Ashen Hollows Frame',   category:'land', assetPath:'/cosmetics/frames/land/ashen-hollows.png',   unlockType:'land_complete', unlockValue:5 },
  { id:'frame_land_6', displayName:'Stormspire Frame',      category:'land', assetPath:'/cosmetics/frames/land/stormspire.png',      unlockType:'land_complete', unlockValue:6 },
  // ── Guild frames (unlock on guild assignment) ─────────────────────────────
  { id:'frame_guild_ember', displayName:'Ember Guild Frame', category:'guild', assetPath:'/cosmetics/frames/guild/ember.png', unlockType:'guild', unlockValue:'ember' },
  { id:'frame_guild_tide',  displayName:'Tide Guild Frame',  category:'guild', assetPath:'/cosmetics/frames/guild/tide.png',  unlockType:'guild', unlockValue:'tide'  },
  { id:'frame_guild_thorn', displayName:'Thorn Guild Frame', category:'guild', assetPath:'/cosmetics/frames/guild/thorn.png', unlockType:'guild', unlockValue:'thorn' },
  { id:'frame_guild_storm', displayName:'Storm Guild Frame', category:'guild', assetPath:'/cosmetics/frames/guild/storm.png', unlockType:'guild', unlockValue:'storm' },
  // ── Rank frames (level threshold) ────────────────────────────────────────
  { id:'frame_rank_5',  displayName:'Bronze Adventurer Frame', category:'rank', assetPath:'/cosmetics/frames/rank/bronze.png', unlockType:'level', unlockValue:5  },
  { id:'frame_rank_10', displayName:'Silver Knight Frame',     category:'rank', assetPath:'/cosmetics/frames/rank/silver.png', unlockType:'level', unlockValue:10 },
  { id:'frame_rank_15', displayName:'Gold Champion Frame',     category:'rank', assetPath:'/cosmetics/frames/rank/gold.png',   unlockType:'level', unlockValue:15 },
  { id:'frame_rank_20', displayName:'Mythic Hero Frame',       category:'rank', assetPath:'/cosmetics/frames/rank/mythic.png', unlockType:'level', unlockValue:20 },
  // ── Level reward frames (Phase 3: unlocked by claiming the level reward in Hero's Journey) ──
  { id:'frame_level_10_starfall', displayName:'Starfall Legend Frame', category:'rank', assetPath:'/cosmetics/frames/legendary/starfall.png', unlockType:'level_reward', unlockValue:10 },
  // ── Seasonal frames ───────────────────────────────────────────────────────
  { id:'frame_seasonal_bts',          displayName:'Back to School Frame',  category:'seasonal', assetPath:'/cosmetics/frames/seasonal/back-to-school.png',   unlockType:'seasonal_window', unlockValue:{ start:'2026-08-01', end:'2026-09-30' } },
  { id:'frame_seasonal_halloween',    displayName:'Halloween Frame',       category:'seasonal', assetPath:'/cosmetics/frames/seasonal/halloween.png',         unlockType:'seasonal_window', unlockValue:{ start:'2026-10-01', end:'2026-10-31' } },
  { id:'frame_seasonal_thanksgiving', displayName:'Thanksgiving Frame',    category:'seasonal', assetPath:'/cosmetics/frames/seasonal/thanksgiving.png',      unlockType:'seasonal_window', unlockValue:{ start:'2026-11-01', end:'2026-11-30' } },
  { id:'frame_seasonal_christmas',    displayName:'Christmas Frame',       category:'seasonal', assetPath:'/cosmetics/frames/seasonal/christmas.png',         unlockType:'seasonal_window', unlockValue:{ start:'2026-12-01', end:'2026-12-31' } },
  { id:'frame_seasonal_nyw',          displayName:'New Year Frame',        category:'seasonal', assetPath:'/cosmetics/frames/seasonal/new-years.png',         unlockType:'seasonal_window', unlockValue:{ start:'2027-01-01', end:'2027-01-07' } },
  { id:'frame_seasonal_valentines',   displayName:"Valentine's Frame",     category:'seasonal', assetPath:'/cosmetics/frames/seasonal/valentines.png',        unlockType:'seasonal_window', unlockValue:{ start:'2027-01-08', end:'2027-02-14' } },
  { id:'frame_seasonal_stpat',        displayName:"St. Patrick's Frame",   category:'seasonal', assetPath:'/cosmetics/frames/seasonal/st-patricks-day.png',  unlockType:'seasonal_window', unlockValue:{ start:'2027-02-15', end:'2027-03-17' } },
  { id:'frame_seasonal_easter',       displayName:'Easter Frame',          category:'seasonal', assetPath:'/cosmetics/frames/seasonal/easter.png',            unlockType:'seasonal_window', unlockValue:{ start:'2027-03-18', end:'2027-04-30' } },
];
// Special avatar overrides — one per dungeon boss defeat
const COSMETIC_AVATARS = [
  { id:'avatar_special_warden',    displayName:'Warden Knight',          category:'special', assetPath:'/cosmetics/avatars/avatar_special_warden.png',    unlockType:'boss_defeat', unlockValue:'The Warden of the Vale'  },
  { id:'avatar_special_architect', displayName:'Eternal Architect',      category:'special', assetPath:'/cosmetics/avatars/avatar_special_architect.png', unlockType:'boss_defeat', unlockValue:'The Eternal Architect'   },
  { id:'avatar_special_sovereign', displayName:'Abyssal Sovereign',      category:'special', assetPath:'/cosmetics/avatars/avatar_special_sovereign.png', unlockType:'boss_defeat', unlockValue:'The Abyssal Sovereign'   },
  { id:'avatar_special_rootfather',displayName:'Rootborn Champion',      category:'special', assetPath:'/cosmetics/avatars/avatar_special_rootfather.png',unlockType:'boss_defeat', unlockValue:'The Rootfather'          },
  { id:'avatar_special_hollow',    displayName:'Hollow Knight',          category:'special', assetPath:'/cosmetics/avatars/avatar_special_hollow.png',    unlockType:'boss_defeat', unlockValue:'The Hollow King'         },
  { id:'avatar_special_voice',     displayName:'Voice of the Realm',     category:'special', assetPath:'/cosmetics/avatars/avatar_special_voice.png',     unlockType:'boss_defeat', unlockValue:'The Voice of the Realm'  },
];

/* ─── MYSTERY DROP POOL ─── */
// Add entries here to extend the pool — no code change needed.
// Contains only Companions (rare/legendary) and a Gold Pouch.
// Avatars, Frames, and Weapons are craft-only — never appear here.
const MYSTERY_POOL = [
  // ── Rare Companions ───────────────────────────────────────────────────────
  { id:'mys_cp_bat',         type:'companion', file:'051-bat.png',           displayName:'Bat',         assetPath:'/companions/051-bat.png',           flavorText:'A shadow breaks free from the cave wall and chooses you...' },
  { id:'mys_cp_chameleon',   type:'companion', file:'051-chameleon.png',     displayName:'Chameleon',   assetPath:'/companions/051-chameleon.png',     flavorText:'It was always there. You just had to look closely...' },
  { id:'mys_cp_octopus',     type:'companion', file:'051-octopus.png',       displayName:'Octopus',     assetPath:'/companions/051-octopus.png',       flavorText:'Eight arms, one steadfast ally...' },
  { id:'mys_cp_whale',       type:'companion', file:'051-whale.png',         displayName:'Whale',       assetPath:'/companions/051-whale.png',         flavorText:'A song from the deep answers your call...' },
  { id:'mys_cp_shark',       type:'companion', file:'051-shark.png',         displayName:'Shark',       assetPath:'/companions/051-shark.png',         flavorText:'A fearless hunter swims to your side...' },
  { id:'mys_cp_sloth',       type:'companion', file:'051-sloth.png',         displayName:'Sloth',       assetPath:'/companions/051-sloth.png',         flavorText:'Slow, steady, and completely unshakeable...' },
  { id:'mys_cp_cobra',       type:'companion', file:'051-cobra.png',         displayName:'Cobra',       assetPath:'/companions/051-cobra.png',         flavorText:'Ancient wisdom coils around your journey...' },
  { id:'mys_cp_crab',        type:'companion', file:'051-crab.png',          displayName:'Crab',        assetPath:'/companions/051-crab.png',          flavorText:'It scuttled sideways straight to you...' },
  { id:'mys_cp_macaw',       type:'companion', file:'051-macaw.png',         displayName:'Macaw',       assetPath:'/companions/051-macaw.png',         flavorText:'Brilliant feathers catch the Realm\'s light...' },
  { id:'mys_cp_crocodile',   type:'companion', file:'051-crocodile.png',     displayName:'Crocodile',   assetPath:'/companions/051-crocodile.png',     flavorText:'Ancient. Patient. Yours.' },
  { id:'mys_cp_hippo',       type:'companion', file:'051-hippopotamus.png',  displayName:'Hippo',       assetPath:'/companions/051-hippopotamus.png',  flavorText:'Deceptively fast, and now on your side...' },
  { id:'mys_cp_rhino',       type:'companion', file:'051-rhinoceros.png',    displayName:'Rhino',       assetPath:'/companions/051-rhinoceros.png',    flavorText:'Nothing stands between you and the path ahead...' },
  { id:'mys_cp_snake',       type:'companion', file:'051-snake.png',         displayName:'Snake',       assetPath:'/companions/051-snake.png',         flavorText:'It slithered across the Realm just to find you...' },
  // ── Legendary Companions ─────────────────────────────────────────────────
  { id:'mys_cp_husky',       type:'companion', file:'051-siberian-husky.png',displayName:'Husky',       assetPath:'/companions/051-siberian-husky.png',flavorText:'A howl echoes across the frozen tundra...' },
  { id:'mys_cp_tiger',       type:'companion', file:'051-tiger.png',         displayName:'Tiger',       assetPath:'/companions/051-tiger.png',         flavorText:'The great cat prowls toward you through the mist...' },
  { id:'mys_cp_toucan',      type:'companion', file:'051-toucan.png',        displayName:'Toucan',      assetPath:'/companions/051-toucan.png',        flavorText:'A splash of color in the grey — a legendary find...' },
  { id:'mys_cp_hummingbird', type:'companion', file:'051-humming-bird.png',  displayName:'Hummingbird', assetPath:'/companions/051-humming-bird.png',  flavorText:'Faster than thought, it appears at your shoulder...' },
  { id:'mys_cp_clownfish',   type:'companion', file:'051-clown-fish.png',    displayName:'Clownfish',   assetPath:'/companions/051-clown-fish.png',    flavorText:'Brave little wanderer, found in the vast deep...' },
  { id:'mys_cp_kangaroo',    type:'companion', file:'051-kangaroo.png',      displayName:'Kangaroo',    assetPath:'/companions/051-kangaroo.png',      flavorText:'It leapt from the horizon and chose you...' },
  { id:'mys_cp_lion',        type:'companion', file:'051-lion.png',          displayName:'Lion',        assetPath:'/companions/051-lion.png',          flavorText:'The mane. The gaze. The legend. All yours...' },
  // ── Gold Pouch ───────────────────────────────────────────────────────────
  { id:'gold_pouch', type:'gold', displayName:'Gold Pouch', flavorText:'A windfall from the Realm — 25 Gold!' },
];

// Per-event mystery drop rates — tune these without touching drop logic
const MYSTERY_DROP_RATES = {
  lesson:     0.02,  // routine Must Do / loot path tile
  boss:       0.05,  // boss or dungeon defeat
  side_quest: 0.02,  // side quest completion
  shop:       0.02,  // gold shop loot roll
};

const BOSS_ICON = {
  "Aldric the Unyielding":  "⚔️",
  "Seraphine of the Veil":  "🌙",
  "Duskmantle":             "🌑",
  "Gravox the Immovable":   "🪨",
  "Thornspire":             "🌿",
  "Abysmara the Endless":   "🌊",
  "Voranthis the Unseen":   "👁️",
};
const BOSS_STANDARD = {
  "Aldric the Unyielding":  "RL.5.1",
  "Seraphine of the Veil":  "RL.5.2",
  "Duskmantle":             "RL.5.3",
  "Gravox the Immovable":   "RI.5.1",
  "Thornspire":             "RI.5.2",
  "Abysmara the Endless":   "RL.5.4",
  "Voranthis the Unseen":   "RI.5.8",
};
const STANDARD_NAMES = {
  "RL.5.1": "Quote and Infer from Text",
  "RL.5.2": "Theme and Summary",
  "RL.5.3": "Compare and Contrast Characters",
  "RL.5.4": "Figurative Language in Context",
  "RL.5.5": "Story Structure",
  "RL.5.6": "Point of View",
  "RI.5.1": "Quote and Infer from Informational Text",
  "RI.5.2": "Main Idea and Summary",
  "RI.5.3": "Explain Relationships",
  "RI.5.4": "Vocabulary in Context",
  "RI.5.5": "Text Structure",
  "RI.5.8": "Reasoning and Evidence",
};
/* ─── SIDE QUESTS ─── */
const COLLAB_QUESTS = [
  { title:"House Scholars",     desc:"Discuss the main idea with a partner. Agree on one key point together.",         xp:15 },
  { title:"Peer Forge",         desc:"Share your written response with a partner and give each other one piece of feedback.", xp:15 },
  { title:"Alliance Quest",     desc:"Work with a partner to find 2 pieces of text evidence and compare them.",        xp:15 },
  { title:"Council of Two",     desc:"Compare your answers — what's the same? What's different? Discuss why.",          xp:15 },
  { title:"Twin Scribes",       desc:"Write a 2-sentence collaborative summary together with a partner.",               xp:15 },
  { title:"Debate Knights",     desc:"Each of you takes a different side of a question from the text. Discuss!",        xp:15 },
  { title:"Echo Chamber",       desc:"Read your answer aloud to a partner. They echo back what they heard. Switch.",    xp:15 },
];
const COLLAB_QUEST_TEMPLATES = [
  { title:"Debate Knights",       template:"With a partner, pick opposite sides of a question from [TEXT] and each defend your view with one piece of evidence.", xp:15 },
  { title:"Peer Forge",           template:"Trade your Must Do answer with a partner. Give one honest piece of feedback: what's strong, what's missing.", xp:15 },
  { title:"Evidence Hunter",      template:"With a partner, find two different quotes that could each support the main idea — compare which one is stronger and why.", xp:15 },
  { title:"Storyteller's Circle", template:"In a small group, retell [TEXT]'s key event in order — each person adds the next part.", xp:15 },
];
/* ─── LOOT TILE CHALLENGES ─── */
const LOOT_CHALLENGES = {
  28: {
    flavorText: "A weathered plaque clings to the cavern wall. The inscription reads: \"The bravest reader does not just decode — they question, connect, and create meaning from the unknown.\"",
    questions: [
      {
        q: "What does the word 'decode' most likely mean in this inscription?",
        choices: ["To hide a message", "To figure out the meaning of something", "To write in a secret code", "To memorize words"],
        answer: 1
      },
      {
        q: "According to the inscription, what makes a reader brave?",
        choices: [
          "Reading as fast as possible",
          "Only questioning the author",
          "Questioning, connecting, and creating meaning",
          "Memorizing every word"
        ],
        answer: 2
      },
      {
        q: "What does 'create meaning from the unknown' suggest a good reader does?",
        choices: [
          "Skips parts they don't understand",
          "Uses clues and thinking to understand new ideas",
          "Only reads books they already know",
          "Asks someone else to explain everything"
        ],
        answer: 1
      }
    ]
  }
};
LOOT_CHALLENGES[30] = {
  flavorText: "Tucked beside the frozen edge of a pond in the Vale, you find a single ice skate, long abandoned, its blade dulled by time. Someone left a note tucked inside it — half of it faded beyond reading.",
  questions: [
    {
      q: "\"A champion doesn't worry about ___. A champion is calm, ready, steady.\"",
      choices: [
        "what others say or all the things that might go wrong",
        "how cold the ice feels",
        "whether they land every jump",
        "what their coach thinks of them"
      ],
      answer: 0
    },
    {
      q: "If you had to choose ONE sentence to capture what the whole note is really about, which fits best?",
      choices: [
        "Ice skating is a dangerous sport",
        "Success requires putting your fears aside",
        "Champions never make mistakes",
        "Coaches are more important than skaters"
      ],
      answer: 1
    }
  ]
};

/* ─── LOOT ENCOUNTERS (story-only loot tiles) ───
   Keyed "landId_tileId" so a loot tile in one Land never picks up another Land's
   encounter. Encounter progress lives only in STATE.lootEnc (in memory, never
   written to Firebase). The final step renders the standard #loot-claim-btn, so
   completion + the normal loot reward run through the existing claim handler. */
const LOOT_ENCOUNTERS = {
  "2_31": {
    title: "The Forgotten Mine",
    npcKey: "gravenborn_lore",
    intro: [
      "Psst — over here, traveler. Below these halls lies an old mine. No Gravenborn has worked it in a hundred years.",
      "But lately I hear tapping down there. Tap. Tap. Tap. Like someone is still building.",
      "Will you go down and look around? Tell me what you find.",
    ],
    classNotes: {
      Warrior: "Your Warrior's grip tightens on your gear. The tunnel is narrow, but you have faced worse.",
      Archer:  "Your Archer's sharp eyes spot faint chisel marks on every wall. Someone was here.",
      Elf:     "Your Elf ears catch it first: a soft humming, deeper in the dark.",
      Wizard:  "Your Wizard's senses tingle. Old magic is sleeping somewhere in this mine.",
    },
    petLine: pet => `Your ${pet} sniffs the dusty floor, sneezes, then trots in a happy circle. It seems to like it down here.`,
    objects: [
      { id:"runes", icon:"✨", label:"Glowing Runes",
        desc: "Blue runes shimmer on a smooth stone wall. They pulse slowly, like a heartbeat.",
        actions: [
          { label:"Trace the runes with your finger", outcome:"The runes warm under your hand. Letters slide into place and spell a message." },
          { label:"Hold up a light and read them",   outcome:"Your light makes the runes glow brighter. Slowly, the carving becomes words." },
        ],
        clue: "The runes read: \"I build so that every reader will ask a question.\" The Eternal Architect left this message." },
      { id:"wall", icon:"🧱", label:"Cracked Wall",
        desc: "A long crack splits this wall. Cool air whistles through it from somewhere beyond.",
        actions: [
          { label:"Peek through the crack",     outcome:"You press one eye to the gap. On the other side is a hidden hall, lit by tiny lanterns." },
          { label:"Tap the stones and listen",  outcome:"Tap. Tap. Something taps back! Dust trickles down, and the crack opens just wide enough to see through." },
        ],
        clue: "Beyond the wall, a brand-new stone arch is half finished, and the tool marks are fresh. The Architect is still building down here." },
      { id:"chest", icon:"🧰", label:"Old Chest",
        desc: "An iron-bound chest sits in the corner, covered in a blanket of dust.",
        actions: [
          { label:"Lift the lid carefully",          outcome:"The hinges creak. Inside: a worn chisel and a folded page of Gravenborn writing." },
          { label:"Brush off the dust and look first", outcome:"Under the dust you find a carved star map on the lid. You open it slowly. Inside: a chisel and a folded page." },
        ],
        clue: "The page says: \"The Architect asked us one question before it began: What is worth the journey?\" It is the same question carved above the great gate." },
    ],
    outro: {
      1: "Hmm. Only one clue, but a real one. The Architect is still down there, and now we know it.",
      2: "Two clues! You have sharp eyes. The Architect leaves trails for readers who look closely.",
      3: "All three clues! You have uncovered more than any Gravenborn in a hundred years.",
      end: "Keep what you found in mind, traveler. When you finally face the Eternal Architect, it will ask what you believe. Take this for your trouble.",
    },
  },
};
function getLootEncounter(land, tile) {
  return (land && tile && LOOT_ENCOUNTERS[`${land.id}_${tile.id}`]) || null;
}
function renderLootEncounter(enc, ctx) {
  const { student, tile, land, isCompleted, isActionable, overlays } = ctx;
  const key = `${student ? student.id : "?"}:${land.id}_${tile.id}`;
  if (!STATE.lootEnc || STATE.lootEnc.key !== key) {
    STATE.lootEnc = { key, step:"intro", objId:null, actionIdx:null, found:{}, petShown:false };
  }
  const es  = STATE.lootEnc;
  const npc = (CLASS_DATA && CLASS_DATA.npcs && CLASS_DATA.npcs[enc.npcKey]) || {};
  const npcName = npc.name || "Guide";
  const merged  = student ? getMergedStudent(student) : {};
  const clsLabel = student ? (CLS_LABEL[clsKey(student, merged)] || "") : "";
  const petFile  = merged.activeCompanion || "";
  const petName  = petFile ? petFile.replace(/^\d+-/, "").replace(/\.png$/i, "").replace(/[^a-z]+/gi, " ").trim().replace(/\b\w/g, c => c.toUpperCase()) : "";
  const foundIds = enc.objects.filter(o => es.found[o.id]).map(o => o.id);

  const btn = (attrs, label, primary) =>
    `<button ${attrs} style="display:block;width:100%;min-height:48px;padding:12px 16px;margin-top:8px;border-radius:12px;font-family:var(--font-display);font-size:15px;font-weight:800;cursor:pointer;text-align:center;${primary
      ? "background:linear-gradient(135deg,#7C3AED,#5B21B6);color:#fff;border:2px solid #A78BFA"
      : "background:rgba(124,58,237,.06);color:var(--text-dark);border:2px solid rgba(124,58,237,.25)"}">${label}</button>`;
  const npcBubble = lines => `<div style="display:flex;gap:12px;align-items:flex-start">
      ${npc.image ? `<img src="${npc.image}" alt="${npcName}" style="width:72px;height:72px;flex-shrink:0;object-fit:contain;border-radius:12px;background:rgba(124,58,237,.12)" onerror="this.style.display='none'"/>` : ""}
      <div style="flex:1;background:rgba(124,58,237,.06);border:1.5px solid rgba(124,58,237,.2);border-radius:12px;padding:10px 14px">
        <div style="font-size:11px;font-weight:900;letter-spacing:1px;color:#7C3AED;text-transform:uppercase;margin-bottom:4px">${npcName}</div>
        ${lines.map(l => `<p style="margin:0 0 6px;font-size:14px;line-height:1.5;color:var(--text-dark)">${l}</p>`).join("")}
      </div>
    </div>`;
  const clueBox = text => `<div style="background:rgba(245,158,11,.08);border:1.5px solid rgba(245,158,11,.35);border-radius:10px;padding:10px 14px;font-size:13px;line-height:1.5;color:var(--text-mid)">🔍 <b>Clue:</b> ${text}</div>`;

  let body = "";
  if (!isCompleted && !isActionable) {
    body = `<div class="ls-done-state" style="text-align:center"><div class="ls-done-msg">🔒 Finish the session before this path to explore here.</div></div>`;
  } else if (es.step === "intro") {
    body = `${npcBubble(enc.intro)}
      ${isCompleted ? `<div style="font-size:12px;text-align:center;color:var(--text-mid)">✅ Loot already claimed — you can explore again just for the story.</div>` : ""}
      ${btn('data-enc-go="explore"', "🔦 Enter the Mine", true)}`;
  } else if (es.step === "explore") {
    const cards = enc.objects.map(o => `<button data-enc-obj="${o.id}" style="flex:1 1 130px;min-height:96px;padding:12px 8px;border-radius:14px;cursor:pointer;font-family:var(--font-display);font-weight:800;font-size:14px;color:var(--text-dark);background:${es.found[o.id] ? "rgba(5,150,105,.08)" : "rgba(124,58,237,.06)"};border:2px solid ${es.found[o.id] ? "#34D399" : "rgba(124,58,237,.25)"}">
        <div style="font-size:30px;line-height:1.2">${o.icon}</div>${o.label}${es.found[o.id] ? '<div style="font-size:11px;color:#059669;margin-top:2px">✓ Clue found</div>' : ""}
      </button>`).join("");
    body = `<p style="margin:0;font-size:14px;line-height:1.5;color:var(--text-mid)">The tunnel opens into a dusty cavern. Three things catch your eye. What will you investigate?</p>
      ${enc.classNotes[clsLabel] ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#5B21B6;font-style:italic">${enc.classNotes[clsLabel]}</p>` : ""}
      ${petName ? (es.petShown
        ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#065F46;font-style:italic">🐾 ${enc.petLine(petName)}</p>`
        : `<button data-enc-pet="1" style="align-self:flex-start;min-height:40px;padding:8px 14px;border-radius:20px;border:1.5px dashed #34D399;background:rgba(16,185,129,.06);color:#065F46;font-weight:800;font-size:13px;cursor:pointer">🐾 Let your ${petName} explore</button>`) : ""}
      <div style="display:flex;flex-wrap:wrap;gap:10px">${cards}</div>
      ${foundIds.length ? `<div style="font-size:12px;font-weight:800;color:var(--text-mid);text-align:center">Clues found: ${foundIds.length} / ${enc.objects.length}</div>` : ""}
      ${foundIds.length
        ? btn('data-enc-go="outro"', `↩ Return to ${npcName}`, true)
        : `<div style="font-size:12px;color:var(--text-mid);text-align:center">Find at least one clue, then return to ${npcName}.</div>`}`;
  } else if (es.step === "object") {
    const o = enc.objects.find(x => x.id === es.objId) || enc.objects[0];
    const act = es.actionIdx != null ? o.actions[es.actionIdx] : null;
    body = `<div style="text-align:center;font-size:44px;line-height:1">${o.icon}</div>
      <div style="text-align:center;font-family:var(--font-display);font-size:18px;font-weight:900;color:var(--text-dark)">${o.label}</div>
      <p style="margin:0;font-size:14px;line-height:1.5;color:var(--text-mid)">${o.desc}</p>
      ${act
        ? `<p style="margin:0;font-size:14px;line-height:1.5;color:var(--text-dark)">${act.outcome}</p>${clueBox(o.clue)}${btn('data-enc-go="explore"', "← Back to the cavern", true)}`
        : `${o.actions.map((a, i) => btn(`data-enc-act="${i}"`, a.label, false)).join("")}${btn('data-enc-go="explore"', "← Step back", false)}`}`;
  } else {
    const n = Math.max(1, Math.min(3, foundIds.length));
    body = `${npcBubble([enc.outro[n], enc.outro.end])}
      ${enc.objects.filter(o => es.found[o.id]).map(o => clueBox(o.clue)).join("")}
      ${isCompleted
        ? `<div class="ls-done-state"><div class="ls-done-msg">✅ Loot claimed! Treasure secured.</div></div>`
        : `<button class="ls-submit-btn enter" id="loot-claim-btn" style="margin-top:4px">💰 Claim Loot!</button>`}
      ${btn('data-enc-go="explore"', "← Keep exploring", false)}`;
  }

  return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${enc.title}</span>
      </div>
      <div style="text-align:center;font-family:var(--font-display);font-size:22px;font-weight:900;color:var(--text-dark)">⛏️ ${enc.title}</div>
      ${body}
      ${!isCompleted && isActionable ? `<div style="font-size:11px;color:var(--text-mid);text-align:center;opacity:.8">You can leave with ✕ and come back — your place is kept until you close or refresh the game.</div>` : ""}
    </div>
    ${overlays}
  </div>`;
}

function resolveCollabQuest(tileId, tile) {
  const idx = Math.abs(tileId * 17 + 31) % COLLAB_QUEST_TEMPLATES.length;
  const tmpl = COLLAB_QUEST_TEMPLATES[idx];
  const textRef = tile?.sessionTitle || tile?.name || "today's lesson";
  return { title: tmpl.title, desc: tmpl.template.replace(/\[TEXT\]/g, textRef), xp: tmpl.xp };
}
function pickQuestIdx(pool, tileId, salt) {
  return Math.abs((tileId * 17 + salt * 31)) % pool.length;
}
/* ─── SHOP ─── */
const SHOP_ITEMS = [
  { id:'jolly_rancher',  emoji:'🍬', label:'Jolly Rancher',                   cost:25,  type:'Physical',          desc:'A sweet reward for a brave adventurer.' },
  { id:'sit_stool',      emoji:'🪑', label:'Sit on a Stool',                  cost:50,  type:'Physical',          desc:'Trade your chair for a stool for the period.' },
  { id:'sit_anywhere',   emoji:'🗺️', label:'Sit Anywhere Day',                 cost:75,  type:'Physical',          desc:'Choose your throne for the day.' },
  { id:'mystery_prize',  emoji:'🎁', label:'Mystery Prize Box',                cost:100, type:'Physical',          desc:'What\'s inside? Only the Realm knows.' },
  { id:'free_game_time', emoji:'🎮', label:'10 Min Free Game Time',            cost:150, type:'Digital/in-class',  desc:'A moment of rest for a seasoned hero.' },
  { id:'edu_game_day',   emoji:'🎉', label:'Whole Class Educational Game Day', cost:200, type:'Digital, group',    desc:'Rally your classmates — a day of learning through play!' },
];
/* ─── COMPANIONS ─── */
const COMPANIONS = [
  // Common (grey border)
  {file:"051-cow.png",       name:"Cow",           rarity:"common"},
  {file:"051-frog.png",      name:"Frog",          rarity:"common"},
  {file:"051-pig.png",       name:"Pig",           rarity:"common"},
  {file:"051-chicken.png",   name:"Chicken",       rarity:"common"},
  {file:"051-duck.png",      name:"Duck",          rarity:"common"},
  {file:"051-sheep.png",     name:"Sheep",         rarity:"common"},
  {file:"051-rabbit.png",    name:"Rabbit",        rarity:"common"},
  {file:"051-mouse.png",     name:"Mouse",         rarity:"common"},
  {file:"051-bee.png",       name:"Bee",           rarity:"common"},
  {file:"051-bulldog.png",   name:"Bulldog",       rarity:"common"},
  {file:"051-beetle.png",    name:"Beetle",        rarity:"common"},
  {file:"051-ostrich.png",   name:"Ostrich",       rarity:"common"},
  {file:"051-pelican.png",   name:"Pelican",       rarity:"common"},
  {file:"051-squirrel.png",  name:"Squirrel",      rarity:"common"},
  // Uncommon (blue border)
  {file:"051-penguin.png",   name:"Penguin",       rarity:"uncommon"},
  {file:"051-panda.png",     name:"Panda",         rarity:"uncommon"},
  {file:"051-fox.png",       name:"Fox",           rarity:"uncommon"},
  {file:"051-racoon.png",    name:"Raccoon",       rarity:"uncommon"},
  {file:"051-turtle.png",    name:"Turtle",        rarity:"uncommon"},
  {file:"051-giraffe.png",   name:"Giraffe",       rarity:"uncommon"},
  {file:"051-elephant.png",  name:"Elephant",      rarity:"uncommon"},
  {file:"051-cat.png",       name:"Cat",           rarity:"uncommon"},
  {file:"051-canary.png",    name:"Canary",        rarity:"uncommon"},
  {file:"051-beaver.png",    name:"Beaver",        rarity:"uncommon"},
  {file:"051-camel.png",     name:"Camel",         rarity:"uncommon"},
  {file:"051-llama.png",     name:"Llama",         rarity:"uncommon"},
  {file:"051-monkey.png",    name:"Monkey",        rarity:"uncommon"},
  {file:"051-moose.png",     name:"Moose",         rarity:"uncommon"},
  {file:"051-owl.png",       name:"Owl",           rarity:"uncommon"},
  {file:"051-swan.png",      name:"Swan",          rarity:"uncommon"},
  // Rare (purple border)
  {file:"051-bat.png",       name:"Bat",           rarity:"rare"},
  {file:"051-chameleon.png", name:"Chameleon",     rarity:"rare"},
  {file:"051-octopus.png",   name:"Octopus",       rarity:"rare"},
  {file:"051-whale.png",     name:"Whale",         rarity:"rare"},
  {file:"051-shark.png",     name:"Shark",         rarity:"rare"},
  {file:"051-sloth.png",     name:"Sloth",         rarity:"rare"},
  {file:"051-cobra.png",     name:"Cobra",         rarity:"rare"},
  {file:"051-crab.png",      name:"Crab",          rarity:"rare"},
  {file:"051-macaw.png",     name:"Macaw",         rarity:"rare"},
  {file:"051-crocodile.png", name:"Crocodile",     rarity:"rare"},
  {file:"051-hippopotamus.png",name:"Hippo",       rarity:"rare"},
  {file:"051-rhinoceros.png",name:"Rhino",         rarity:"rare"},
  {file:"051-snake.png",     name:"Snake",         rarity:"rare"},
  // Legendary (gold border)
  {file:"051-siberian-husky.png", name:"Husky",   rarity:"legendary"},
  {file:"051-tiger.png",     name:"Tiger",         rarity:"legendary"},
  {file:"051-toucan.png",    name:"Toucan",        rarity:"legendary"},
  {file:"051-humming-bird.png", name:"Hummingbird",rarity:"legendary"},
  {file:"051-clown-fish.png",name:"Clownfish",     rarity:"legendary"},
  {file:"051-kangaroo.png",  name:"Kangaroo",      rarity:"legendary"},
  {file:"051-lion.png",      name:"Lion",          rarity:"legendary"},
];
const COMPANION_RARITY_BORDER = {common:"#9CA3AF", uncommon:"#3B82F6", rare:"#9333EA", legendary:"#F5C842"};
const COMPANION_RARITY_LABEL  = {common:"Common",  uncommon:"Uncommon", rare:"Rare",    legendary:"Legendary"};
function companionByFile(file) { return COMPANIONS.find(c=>c.file===file) || {file, name:file, rarity:"common"}; }
function companionsByRarity(r) { return COMPANIONS.filter(c=>c.rarity===r); }
function randFrom(arr) { return arr[Math.floor(Math.random()*arr.length)]; }
function landToRarity(landId) { return landId<=2?"common": landId<=4?"uncommon": landId<=6?"rare":"legendary"; }

/* ─── PET POOLS (mirrors EQUIP_POOLS structure, keyed by land name) ─── */
const PET_POOLS = {
  "The Verdant Vale": {
    common:    companionsByRarity('common').map(c => c.file),
    rare:      companionsByRarity('uncommon').map(c => c.file),
    epic:      companionsByRarity('rare').map(c => c.file),
    legendary: "051-lion.png",
  },
  "The Stone Kingdoms": {
    // Shares Verdant Vale companions so students who skipped Land 1 loot still see rewards
    common:    companionsByRarity('common').map(c => c.file),
    rare:      companionsByRarity('uncommon').map(c => c.file),
    epic:      companionsByRarity('rare').map(c => c.file),
    legendary: "051-lion.png",
  },
};
function pickPetItem(landName, tier) {
  const pool = PET_POOLS[landName];
  if (!pool) return null;
  if (tier === 'legendary') return pool.legendary || null;
  const arr = pool[tier] || [];
  return arr.length ? randFrom(arr) : null;
}
function awardFromPool(student, landName, tier, onComplete = null) {
  const done = () => { if (onComplete) onComplete(); };
  const ov = getOverrides().students[String(student.id)] || {};
  const ownedCompanions = new Set(ov.companions || []);

  if (tier === 'legendary') {
    const petFile = pickPetItem(landName, 'legendary');
    if (petFile && !ownedCompanions.has(petFile)) {
      awardCompanion(student, petFile);
      showCompanionReveal(petFile, done);
      return;
    }
    done();
    return;
  }

  const petPool = (PET_POOLS[landName]?.[tier] || []).filter(f => !ownedCompanions.has(f));
  if (!petPool.length) {
    const { levelsGained, newLevel } = awardXP(student, 5);
    logActivity(student.id, '🎒', 'All companions from here found! (+5 Bonus XP)');
    showXPCelebration(5, levelsGained, newLevel, done, "You've found every companion from here! +5 Bonus XP");
    return;
  }
  const file = randFrom(petPool);
  awardCompanion(student, file);
  showCompanionReveal(file, done);
}

function awardCompanion(student, file) {
  const ov = getOverrides().students[String(student.id)] || {};
  const companions = [...new Set([...(ov.companions||[]), file])];
  saveStudentOverride(student.id, {companions});
  return file;
}
function getEquipItemDef(id) {
  if (EQUIP_LEGENDARY_NAMES[id]) {
    const type = id.split('_')[0];
    return { id, type, tier:'legendary', tierColor:EQUIP_TIER_COLOR.legendary, icon:EQUIP_TYPE_ICON[type]||'📦', img:`/equipment/${id}.png`, n:EQUIP_LEGENDARY_NAMES[id], slotKey:type };
  }
  const parts = id.split('_'); // e.g. ["weapon","valeblade","common"]
  const type = parts[0];
  const tier = parts[parts.length - 1];
  const lineKey = parts.slice(1, -1).join('_');
  const lineName = EQUIP_LINE_NAMES[lineKey] || lineKey;
  const tierLabel = tier.charAt(0).toUpperCase() + tier.slice(1);
  return { id, type, tier, tierColor:EQUIP_TIER_COLOR[tier]||"#9CA3AF", icon:EQUIP_TYPE_ICON[type]||'📦', img:`/equipment/${id}.png`, n:`${lineName} (${tierLabel})`, slotKey:type };
}
function pickEquipItem(landName, slotKey, tier) {
  const pool = EQUIP_POOLS[landName];
  if (!pool || !pool[slotKey]) return null;
  const slotPool = pool[slotKey];
  if (tier === 'legendary') return slotPool.legendary || null;
  const arr = slotPool[tier] || [];
  return arr.length ? randFrom(arr) : null;
}
function awardEquipItem(student, itemId, doReveal = false, onRevealComplete = null) {
  if (!itemId) return;
  const ov = getOverrides().students[String(student.id)] || {};
  const inv = [...new Set([...(ov.equipInventory || []), itemId])];
  saveStudentOverride(student.id, { equipInventory: inv });
  const def = getEquipItemDef(itemId);
  logActivity(student.id, def.icon, `Found ${def.n}!`);
  if (doReveal) showEquipReveal(def, onRevealComplete);
}
function getEquipInventory(student) {
  return (_overrides[String(student.id)] || {}).equipInventory || [];
}
function getEquippedSlots(student) {
  return (_overrides[String(student.id)] || {}).equippedSlots || {};
}
function equipSlotItem(student, slotKey, itemId) {
  const slots = Object.assign({}, getEquippedSlots(student), { [slotKey]: itemId });
  saveStudentOverride(student.id, { equippedSlots: slots });
}
function unequipSlotItem(student, slotKey) {
  const slots = Object.assign({}, getEquippedSlots(student));
  delete slots[slotKey];
  saveStudentOverride(student.id, { equippedSlots: Object.keys(slots).length ? slots : null });
}
const SPECIAL_BADGES = [
  { id:"special_loot_1", name:"Vale Pathfinder",   desc:"Explored every loot path in The Verdant Vale",   landId:1, emoji:"🌿" },
  { id:"special_loot_2", name:"Kingdom Delver",    desc:"Explored every loot path in The Stone Kingdoms", landId:2, emoji:"⛏️" },
  { id:"special_loot_3", name:"Depth Diver",       desc:"Explored every loot path in The Drowned Depths", landId:3, emoji:"🌊" },
  { id:"special_loot_4", name:"Thorn Blazer",      desc:"Explored every loot path in The Thornwood",      landId:4, emoji:"🌿" },
  { id:"special_loot_5", name:"Hollow Wanderer",   desc:"Explored every loot path in The Ashen Hollows",  landId:5, emoji:"🕯️" },
  { id:"special_loot_6", name:"Storm Seeker",      desc:"Explored every loot path in The Stormspire",     landId:6, emoji:"⚡" },
];
const LOOT_TILE_IDS = [28,29,30,31,32,33,34,35];

function getSeasonalBadges(student) {
  return (_overrides[String(student.id)] || {}).seasonalBadges || [];
}
function getSpecialBadges(student) {
  return (_overrides[String(student.id)] || {}).specialBadges || [];
}
function checkAndAwardSpecialBadges(student) {
  const ov = getOverrides().students[String(student.id)] || {};
  const pos = getLandPos(student);
  if (!pos.land) return;
  const completedSet = new Set((ov.completedTiles || []).map(Number));
  const allLootDone = LOOT_TILE_IDS.every(id => completedSet.has(id));
  if (!allLootDone) return;
  const badgeId = `special_loot_${pos.land}`;
  const existing = ov.specialBadges || [];
  if (existing.includes(badgeId)) return;
  saveStudentOverride(student.id, { specialBadges: [...existing, badgeId] });
  const badge = SPECIAL_BADGES.find(b => b.id === badgeId);
  if (badge) {
    logActivity(student.id, '🏅', `Special Badge earned: ${badge.name}!`);
    showSpecialBadgeReveal(badge);
  }
}
function awardSeasonalBadge(student) {
  const season = getActiveSeasonalSet();
  if (!season) return;
  const ov = getOverrides().students[String(student.id)] || {};
  const owned = new Set(ov.seasonalBadges || []);
  const unowned = season.badges.filter(b => !owned.has(b.id));
  if (!unowned.length) return;
  const badge = randFrom(unowned);
  saveStudentOverride(student.id, { seasonalBadges: [...(ov.seasonalBadges || []), badge.id] });
  logActivity(student.id, '🏅', `Found seasonal badge: ${badge.name}!`);
}
function findLandByTileId(tileId) {
  return LANDS.find(l => l.tiles.some(t => t.id === tileId)) || null;
}
function hasCompletedAnyBoss(student) {
  const ov = getOverrides().students[String(student.id)] || {};
  const completed = ov.completedTiles || student.completedTiles || [];
  return LANDS.some(land => land.tiles.some(t => t.type==="boss" && completed.includes(t.id)));
}

/* ─── LOOT BRANCH GENERATOR ─── */
// Derives loot branch placements from a land's pathOrder automatically.
// Rule: starting from each gate/master boss, a loot branch attaches off every
// 2nd subsequent main-path tile until the next gate/master boss resets the count.
// Returns [{counter, branchOffOf: tileId}] — positions must be assigned manually.
function generateLootBranches(land) {
  const order    = land.pathOrder || [];
  const tileById = Object.fromEntries((land.tiles || []).map(t => [t.id, t]));
  const gateIds  = new Set(land.gateBosses ? Object.values(land.gateBosses).map(gb => gb.session) : []);
  const masterIds= new Set((land.tiles || []).filter(t => t.type === 'dungeon').map(t => t.id));
  const branches = [];
  let sinceGate  = null;
  let n = 0;
  order.forEach(tid => {
    const tile = tileById[tid];
    if (!tile) return;
    if (gateIds.has(tid) || masterIds.has(tid)) { sinceGate = 0; return; }
    if (sinceGate === null) return;
    sinceGate += 1;
    if (sinceGate % 2 === 0) branches.push({ counter: ++n, branchOffOf: tid });
  });
  return branches;
}

/* ─── QUEST BOARD DATA ─── */
const QB = { W:1050, H:430, TILE:80, DTILE:96, LTILE:66 };
const LW = { W:1050, H:560, TILE:88, BTILE:96, DTILE:132, ETILE:120, LTILE:72, NPTILE:120 };

const LANDS = [
  {
    id:1, name:"The Verdant Vale", subtitle:"Unit 1: Overcoming Obstacles", biome:1,
    trialName:"the Vale",
    lore:"The Vale has stood for an age uncounted, its roots drinking deep from rivers of story. Many have come to this forest broken and left it stronger. Every scar in its bark marks a reader who refused to quit.",
    W:1195, H:980,
    mainPaths:[
      "M 65 70 L 195 70 L 325 70 L 455 70 L 585 70 L 715 70 L 845 70",
      "M 845 70 L 845 350",
      "M 845 350 L 715 350 L 585 350 L 455 350 L 325 350 L 195 350 L 65 350",
      "M 65 350 L 65 630",
      "M 65 630 L 195 630 L 325 630 L 455 630 L 585 630 L 715 630 L 845 630",
      "M 845 630 L 845 910",
      "M 845 910 L 715 910 L 585 910 L 455 910 L 325 910 L 195 910",
    ],
    branchPaths:[
      // Loot branches (optional) — pathType:"loot"
      "M 585 350 L 585 490",         // id:28 off S9
      "M 455 350 L 455 210",         // id:30 off S10
      "M 325 630 L 325 490",         // id:31 off S15
      "M 715 630 L 715 490",         // id:32 off S18
      "M 845 630 L 975 630",         // id:33 off S19
      "M 455 910 L 455 750",         // id:34 off Warden
      "M 845 910 L 975 910",         // id:35 off S20
    ],
    decorations:[],
    tiles:[
      // ── Row 0 (y=70, L→R): S1 S2 S3 S4 S5 S6(Forge) S6b(StudyHall) ──
      {id: 1, type:"arrival", pathType:"main",  name:"The Vale's Welcome",    x:65,   y:70},
      {id: 2, type:"lesson", pathType:"main",   name:"S2",  x:195,  y:70,
        video:"https://app.nearpod.com/?pin=E8SWM",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id: 3, type:"lesson", pathType:"main",   name:"S3",  x:325,  y:70,
        video:"https://wayground.com/join?gc=13389177",
        sessionLore:"Two paths break from the ridge here, but they lead to the same clearing. Follow one traveler's footprints, then the other's — where they walk close together, where they pull apart, what calls each of them home. The Vale doesn't ask you to choose between them. It asks you to notice how two stories can walk side by side without ever becoming the same story.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id: 4, type:"lesson", pathType:"main",   name:"S4",  x:455,  y:70,
        video:"https://wayground.com/join?gc=33470713",
        sessionLore:"The wind in this stretch doesn't just blow — it whispers, it races, it forgets itself in the tall grass. Nothing here means only what it says. Sit still long enough, and the sky, the swing, the grass beneath you will tell you things plain words never could.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id: 5, type:"lesson", pathType:"main",   name:"S5",  x:585,  y:70,
        video:"https://wayground.com/join?gc=40764153",
        sessionLore:"She drifts between the trees like smoke that forgot how to fade. Her crown is still there, tilted, dull with dust. Villagers say she once ruled this whole Vale — that the rivers answered to her voice, that the Warden's stones didn't stand here until he did. Now she barely seems to remember her own name. Watch her carefully. Something took more from her than her throne.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id: 7, type:"lesson", pathType:"main",   name:"S7",  x:845,  y:350,
        sessionLore:"The road ahead is barred — not by claws or fire, but by something older and quieter, wrapped in dust and dust's silence. Abysmara doesn't fight like the others. She tests. Everything you've learned in this stretch of the Vale, she weighs at once, without blinking. Pass, and the way opens. Fail, and you'll stand before her again.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id: 9, type:"lesson", pathType:"main",   name:"S9",  x:585,  y:350,
        sessionLore:"The presence in the trees is close again. You've beaten it back once — the Vale wants to know if it was luck.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      // ── Row 1 (y=350, R→L): S7(Abysmara) S8(Camp) S9 S10 S11 S12(Forge) S12b(StudyHall) ──
      {id:10, type:"lesson", pathType:"main",   name:"S10", x:455,  y:350,
        sessionLore:"At the heart of the ruins stands a single stone, untouched by the rot spreading around it. Villagers whisper it holds the whole structure up — pull it loose, and everything built on top comes down with it. You haven't earned the right to touch it yet. But you've seen it now.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:11, type:"lesson", pathType:"main",   name:"S11", x:325,  y:350,
        sessionLore:"The stone hums under your palm — waiting to see if you understand what it's holding together, or if you'll bring the whole ruin down trying.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:13, type:"lesson", pathType:"main",   name:"S13", x:65,   y:630,
        sessionLore:"Feraxis doesn't ask what you remember. He asks what you can prove. Everything from this Module lies open before him, and he misses nothing. Show him you've earned the next chapter.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:15, type:"lesson", pathType:"main",   name:"S15", x:325,  y:630,
        sessionLore:"Somewhere past the tree line, a shape moves through the underbrush — story-shaped, but not finished yet. You catch only pieces of it: a beginning here, a middle there. It isn't ready to be fought. Neither, yet, are you.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:16, type:"lesson", pathType:"main",   name:"S16", x:455,  y:630,
        sessionLore:"She's harder to reach this time — more shadow than queen, her half-song sharper, almost a warning. Whatever's eating away at her is getting worse. You don't have much time left to reach who she used to be.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:17, type:"lesson", pathType:"main",   name:"S17", x:585,  y:630,
        sessionLore:"Two tales drift past each other on the wind here, neither quite landing. You'll need sharper eyes than this to hold them both at once. Not today — but the Vale is taking notes on how closely you're watching.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:18, type:"lesson", pathType:"main",   name:"S18", x:715,  y:630,
        sessionLore:"More faces in the water this time — more masks to sort through. You've learned the trick once. Prove it wasn't luck.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      // ── Row 2 (y=630, L→R): S13(Feraxis) S14(Camp) S15 S16 S17 S18 S19 ──
      {id:19, type:"lesson", pathType:"main",   name:"S19", x:845,  y:630,
        sessionLore:"Third time facing the water, and it still tries to trick you into seeing only one face instead of many. This is the last time it gets to try.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:20, type:"lesson", pathType:"main",   name:"S20", x:845,  y:910,
        sessionLore:"Barely a queen at all now — more hollow than not. Whatever crowned her is nearly gone. This might be the last chance to reach her before there's nothing left to save.",
        mustDo:["Completed Must Do activities in workbook"], shouldDo:["Completed Should Do activity"], aspireTo:["Completed optional Aspire To activity"]},
      {id:27, type:"dungeon", pathType:"main",  name:"The Warden of the Vale", x:455, y:910, portrait:"boss_warden.png",
        lore:"This is where he's ruled since he took the Vale — stone throne, stone crown, stone heart. The Warden doesn't ask if you're ready. He was never going to wait.",
        loreDefeated:"The stone cracks. Then it splits. Where the Warden stood, the air goes quiet — quiet enough to hear a song finally finish.",
        loreSeraphine:"The mist lifts off her like a held breath finally let go. The crown on her brow catches light for the first time in longer than she can say. 'You gave me back what he took,' she says. 'Now let me give you what you'll need next.' She leads you from the ruins toward a quiet room lit by candlelight, where a figure waits at a desk stacked high with unfinished pages."},
      {id:26, type:"event", pathType:"main",    name:"The Scribe's Calling",  x:195,  y:910},
      // ── Main path: Writer's Craft (forge), Study Hall, Camp ──
      // Module 1 (Row 0 slots 5-6): S6(forge)→S6b(studyHall)
      {id: 6, type:"forge", pathType:"main",     name:"S6",  x:715, y:70,
        sessionLore:"The Forge doesn't fight for you — it sharpens what you already carry. Every sentence you shape here is a blade for later."},
      {id:50, type:"studyHall", pathType:"main", name:"S6b", x:845, y:70,
        sessionLore:"Everything you've built in this module comes together here. Review, sharpen, and get ready — the Gate Boss is waiting."},
      {id: 8, type:"camp", pathType:"main",      name:"S8",  x:715, y:350,
        sessionLore:"A small shape flinches back into the underbrush when you sit down — golden eyes, too thin, watching you eat before it dares get close. It doesn't trust the Vale's visitors yet. Can't blame it."},
      // Module 2 (Row 1 slots 5-6): S12(forge)→S12b(studyHall)
      {id:12, type:"forge", pathType:"main",     name:"S12", x:195, y:350,
        sessionLore:"Back to the anvil. What you write here travels with you long after this session ends."},
      {id:51, type:"studyHall", pathType:"main", name:"S12b", x:65,  y:350,
        sessionLore:"This is the review session before Feraxis. Everything from Module 2 is fair game — take stock of what you know."},
      // Module 2 camp (Row 2 slot 1): S14(camp)
      {id:14, type:"camp", pathType:"main",      name:"S14", x:195, y:630,
        sessionLore:"Pip's closer tonight. Still jumpy at loud noises, but it's started stealing bites from your pack when it thinks you're not looking.",
        standardsMastery:{ standard:"RI.5.2", form:"A", enabled:true }},
      // Module 3 (Row 3 slots 1-2): S21(forge)→S21b(studyHall); Row 3 slot 4: S23(camp)
      {id:21, type:"forge", pathType:"main",     name:"S21", x:715, y:910,
        sessionLore:"Last stop at the anvil before the Vale's final test. Sharpen everything — you'll need it."},
      {id:52, type:"studyHall", pathType:"main", name:"S21b", x:585, y:910,
        sessionLore:"The Warden is close. Use this session to gather yourself — review everything the Vale has asked of you."},
      {id:40, type:"camp", pathType:"main",      name:"S23", x:325, y:910,
        sessionLore:"Pip curls up against the fire without flinching this time. Whatever's been chasing it feels farther away lately. So does the Warden."},
      // ── Loot branches (pathType:"loot") — placeholder; content TBD ──
      // After Abysmara gate (module 2)
      {id:28, type:"loot", pathType:"loot", name:"L1-Loot-1", x:585,  y:490, parentTileId:9},
      // After Feraxis gate (module 3)
      {id:30, type:"loot", pathType:"loot", name:"L1-Loot-3", x:455,  y:210, parentTileId:10},
      {id:31, type:"loot", pathType:"loot", name:"L1-Loot-4", x:325,  y:490, parentTileId:15},
      {id:32, type:"loot", pathType:"loot", name:"L1-Loot-5", x:715,  y:490, parentTileId:18},
      // After Warden (scribe area)
      {id:33, type:"loot", pathType:"loot", name:"L1-Loot-6", x:975,  y:630, parentTileId:19},
      {id:34, type:"loot", pathType:"loot", name:"L1-Loot-7", x:455,  y:750, parentTileId:27},
      {id:35, type:"loot", pathType:"loot", name:"L1-Loot-8", x:975,  y:910, parentTileId:20},
      // ── NPC tiles ──
      {id:36, type:"npc", npcKey:"thornkin_hint",          x:975,  y:350, landId:1},
      {id:37, type:"npc", npcKey:"thornkin_lore",          x:585,  y:210, landId:1},
      {id:38, type:"npc", npcKey:"thornkin_encouragement", x:195,  y:490, landId:1},
      {id:39, type:"npc", npcKey:"thornkin_easter",        x:715,  y:750, landId:1},
    ],
    pathOrder:[1,2,3,4,5,6,50,7,8,9,10,11,12,51,13,14,15,16,17,18,19,20,21,52,27,40,26],
    standardBosses:{
      duskmantle: { standard:"RL.5.1", portrait:"boss_duskmantle.png", sessions:[2,9]     },
      mirrorkin:  { standard:"RL.5.3", portrait:"boss_mirrowick.png",  sessions:[3,18,19] },
      seraphine:  { standard:"RL.5.2", portrait:"boss_seraphine.png",  sessions:[5,16,20] },
      keystone:   { standard:"RI.5.2", portrait:"boss_keystone.png",   sessions:[10,11]   },
    },
    gateBosses:{
      abysmara: { session:7,  assessment:"module1", portrait:"boss_abysmara.png" },
      feraxis:  { session:13, assessment:"module2", portrait:"boss_feraxis.png"  },
    },
  },
  // ── SHARED PATH CONSTANTS (all new lands use same serpentine grid as Land 1) ──
  // Row 0 (y=70)  L→R: x = 65,195,325,455,585,715,845,975,1105
  // Row 2 (y=350) R→L: x = 1105,975,845,715,585,455,325,195,65
  // Row 4 (y=630) L→R: x = 65,195,325,455,585,715,845,975  →  dungeon at 975,840
  // Branch row 1 (y=210): loot pairs at (455,210)↔(585,210) and (975,210)↔(1105,210)
  // Branch row 3 (y=490): loot pairs at (845,490)↔(715,490) and (195,490)↔(65,490)
  // 4-lesson lands use all 4 branch pairs.
  // 3-lesson lands omit the 4th branch pair (it falls inside the CI section).

  {
    id:2, name:"The Stone Kingdoms", subtitle:"Unit 2: From Earth to Mars", biome:2,
    trialName:"the Stone Kingdoms",
    bgImage:"/tiles/map_background_stone_kingdoms.png",
    // Kingdoms' Gate (arrival tile) story screen — shown instead of the generic arrival text
    gateIntro:{
      title:"Enter the Stone Kingdoms",
      guardian:{ img:"/npcs/npc_gravenborn_gate_guardian.webp", name:"Stone Guardian" },
      story:[
        { n:"The mountain path ends at an enormous stone gate. Carved across its surface are moons, stars, and a trail of footprints that disappears into the sky." },
        { n:"A stone guardian steps forward." },
        { say:"“Others have passed this way,” it says. “Explorers. Inventors. People who looked at something impossible and asked, ‘What if?’”" },
        { n:"The guardian brushes dust from a carving of a rocket." },
        { say:"“Their stories are kept within these kingdoms. Your task is to discover what they learned—and decide which ideas matter most.”" },
      ],
      expedition:{
        intro:"Inside the Stone Kingdoms, you’ll explore this question:",
        question:"What do we gain from exploring space?",
        lines:[
          "You’ll follow the race to the Moon, examine the challenges of space exploration, and gather evidence to explain your thinking.",
          "Along the way, you’ll practice finding important ideas and details, writing clear gist statements, and using language to communicate what you’ve learned.",
        ],
      },
      carvings:[
        { id:"moon",       icon:"🌙", label:"the Moon" },
        { id:"rocket",     icon:"🚀", label:"the rocket" },
        { id:"footprints", icon:"👣", label:"the footprints" },
      ],
      closing:[
        { n:"The guardian listens, then places one heavy hand against the gate." },
        { say:"“Curiosity will get you started,” it says. “Careful thinking will carry you further.”" },
        { n:"With a deep rumble, the gates begin to open." },
      ],
      button:"Begin today’s lesson",
    },
    lore:"The astronomers of these kingdoms carved every star they could not yet reach into the walls of the halls. One question is still chiseled above the great gate: What is the value in space exploration? Walk the halls, read the carvings, and decide for yourself.",
    arrivalIntro:[
      "You have arrived at the Stone Kingdoms, a land of great halls carved from rock, where every wall is covered in maps of the night sky and every doorway frames a star.",
      "The Gravenborn keep these halls. They speak little and remember everything, and they judge a stranger by the questions they ask.",
      "Above the great gate, one question is carved in letters taller than you: What is the value in space exploration? No one in the Kingdoms has ever agreed on the answer.",
      "Something else lives here too. The Eternal Architect built these halls before anyone can remember, and it has never stopped building. The Gravenborn say it watches how readers think. They do not say more than that.",
      "Your journey continues here. Read the carvings. Learn what the explorers learned. And when the time comes, decide whether the stars are worth the journey, and be ready to prove it."
    ],
    W:1195, H:980,
    mainPaths:[
      "M 65 70 L 195 70 L 325 70 L 455 70 L 585 70 L 715 70 L 845 70",
      "M 845 70 L 845 350",
      "M 845 350 L 715 350 L 585 350 L 455 350 L 325 350 L 195 350 L 65 350",
      "M 65 350 L 65 630",
      "M 65 630 L 195 630 L 325 630 L 455 630 L 585 630 L 715 630 L 845 630",
      "M 845 630 L 845 910",
      "M 845 910 L 715 910 L 585 910 L 455 910 L 325 910 L 195 910 L 65 910",
    ],
    branchPaths:[
      // Loot branches (optional) — same grid slots as Land 1
      "M 585 350 L 585 490",         // id:28 off S9
      "M 455 350 L 455 210",         // id:30 off S10
      "M 325 350 L 325 490",         // id:31 off S11
      "M 715 630 L 715 490",         // id:32 off S18
      "M 845 630 L 975 630",         // id:33 off S19
      "M 455 910 L 455 750",         // id:34 off Eternal Architect
      "M 845 910 L 975 910",         // id:35 off S20
    ],
    // ── UNIT 2 · FROM EARTH TO MARS · 29 sessions → 27 tiles ──
    // Module 1 = S1-S7 · Module 2 = S8-S15 · Module 3 = S16-S23 · Module 4 = S24-S29 (Scribe's Sanctum)
    // Gate bosses sit on the Module Assessment days (S6, S14). Unit Assessment (S22) = Eternal Architect (dungeon).
    tiles:[
      // ── Row 0 (y=70, L→R): S1 S2 S3 S4 S5(Forge) S5b(StudyHall) S6(Gate: Runevast) ──
      {id: 1, type:"arrival", pathType:"main", name:"The Kingdoms' Gate", x:65, y:70},
      // S2 · Race to the Moon . . . and Beyond + The Path to the Moon · Write a Gist Statement (RI.5.2)
      {id: 2, type:"lesson", pathType:"main", name:"S2", x:195, y:70,
        sessionLore:"Two rival kingdoms once raced each other to the sky. The carvings on this wall remember every launch, every setback, and the day someone finally touched the Moon.",
},
      // S3 · Packing for Mars, Part 1 · Explain Main Ideas (RI.5.2) — Chronicler sighted
      {id: 3, type:"lesson", pathType:"main", name:"S3", x:325, y:70,
        sessionLore:"Beyond this arch lie the strange rules of space: no up, no down, nothing to hold you in place. In the shadows, a hooded figure copies down everything you read. It has not looked up yet.",
},
      // S4 · Reread Space Exploration Texts · Compare Text Structures (RI.5.5) — Thornspire sighted
      {id: 4, type:"lesson", pathType:"main", name:"S4", x:455, y:70,
        sessionLore:"The same carvings look different the second time. Something tall and thorned grows through the cracks in the far wall, twisting every sentence into knots. Notice how each text is built.",
},
      // S5 · Writer's Craft · Write an Opinion Paragraph
      {id: 5, type:"forge", pathType:"main", name:"S5", x:585, y:70,
        sessionLore:"The Forge doesn't fight for you. It sharpens what you already carry. Every opinion you shape here is a blade for the trials ahead."},
      {id:50, type:"studyHall", pathType:"main", name:"S5b", x:715, y:70,
        sessionLore:"Everything you've built in this module comes together here. Review, sharpen, and get ready. The first Gatekeeper is waiting."},
      // S6 · Module 1 Assessment + Collaborative Discussion — GATE: Runevast
      {id: 6, type:"lesson", pathType:"main", name:"S6", x:845, y:70,
        sessionLore:"The first gate is sealed in runes no careless reader can crack. Runevast doesn't ask what you remember. It asks what you can prove. Show it what you learned about the road to the Moon.",
},
      // ── Row 1 (y=350, R→L): S7(Camp) S8 S9 S10 S11 S12 S13(Forge) ──
      // S7 · Support & Extend
      {id: 7, type:"camp", pathType:"main", name:"S7", x:845, y:350, pip:"npc_pip3.png",
        sessionLore:"Pip made it through the gates behind you, tail glowing a little brighter than before. It sits close and watches the stars come out over the Kingdoms."},
      // S8 · Hidden Figures, Part 1 · Summarize Text (RI.5.2) — Chronicler fight 2
      {id: 8, type:"lesson", pathType:"main", name:"S8", x:715, y:350,
        sessionLore:"A name history almost forgot is carved into this wall, small and half-worn. The figure with the ledger has stopped writing. It is waiting to hear what this story is mostly about.",
},
      // S9 · Hidden Figures, Part 2 · Determine Word Meaning (L.5.4 / RI.5.4) — no boss (RI.5.4 never fights)
      {id: 9, type:"lesson", pathType:"main", name:"S9", x:585, y:350,
        sessionLore:"The carving looks different with the dust brushed off. Some of the words here mean more than they first seem to. Read closely and the hall will explain itself.",
},
      // S10 · A Roadmap to Outer Space · Analyze Text Structure (RI.5.5) — Thornspire fight 2
      {id:10, type:"lesson", pathType:"main", name:"S10", x:455, y:350,
        sessionLore:"A boy once dreamed of the sky from a field far below it. The steps he took are laid out stone by stone down this hall. The thorns have grown thicker here, and they remember you.",
},
      // S11 · What Life in Space Is Really Like · Compare Text Structures (RI.5.5) — Thornspire fight 3
      {id:11, type:"lesson", pathType:"main", name:"S11", x:325, y:350,
        sessionLore:"The halls above grow quiet and strange: no weight, no walls, no sense of down. The thorns are back, tangled around everything. This is your last chance to cut through them before the gate.",
},
      // S12 · Packing for Mars, Part 3 · Explain Main Ideas (RI.5.2) — Chronicler fight 3
      {id:12, type:"lesson", pathType:"main", name:"S12", x:195, y:350,
        sessionLore:"The Chronicler's ledger lies open between you, one page still blank. It wants to know what you took from the explorers' record.",
},
      // S13 · Writer's Craft · Write an Opinion Paragraph
      {id:13, type:"forge", pathType:"main", name:"S13", x:65, y:350,
        sessionLore:"Back to the anvil. What you build here travels with you into the next gate."},
      // ── Row 2 (y=630, L→R): S13b(StudyHall) S14(Gate: Cinderhull) S15(Camp) S16 S17 S18 S19 ──
      {id:51, type:"studyHall", pathType:"main", name:"S13b", x:65, y:630,
        sessionLore:"This is the review session before Cinderhull. Everything from Module 2 is fair game. Take stock of what you know."},
      // S14 · Module 2 Assessment + Collaborative Discussion — GATE: Cinderhull
      {id:14, type:"lesson", pathType:"main", name:"S14", x:195, y:630,
        sessionLore:"Cinderhull's hull is scorched from a thousand reentries, and it has never let a careless reader pass. Everything from this module lies open before it. Prove you have earned the next chapter.",
},
      // S15 · Support & Extend
      {id:15, type:"camp", pathType:"main", name:"S15", x:325, y:630, pip:"npc_pip3.png",
        sessionLore:"Pip has started carrying small stones from the road and lining them up beside the fire, like a tiny map of the stars."},
      // S16 · Martian Metropolis · Explain Reasons and Evidence (RI.5.8) — Tidelurk sighted
      {id:16, type:"lesson", pathType:"main", name:"S16", x:455, y:630,
        sessionLore:"Someone has drawn a whole city on the red wall: domes, tunnels, a home on another world. Whoever drew it wants you to believe in it. A ripple moves in the dark pool below, waiting to see if you can tell which reasons hold up.",
},
      // S17 · The Moon Colony, Part 1 · Describe Point of View and Perspective (RL.5.6) — Hollowgaze sighted
      {id:17, type:"lesson", pathType:"main", name:"S17", x:585, y:630,
        sessionLore:"A boy's family has been chosen to leave Earth for good. He is excited and terrified, and these carvings are written in his voice. A single hollow eye watches from the dark. It only sees one side of everything.",
},
      // S18 · The Moon Colony, Part 2 · Describe Perspective (RL.5.6) — Hollowgaze fight 2
      {id:18, type:"lesson", pathType:"main", name:"S18", x:715, y:630,
        sessionLore:"The same boy, farther from home, and something in the way he sees everything has changed. The hollow eye is closer now. Show it that you can see through more than one pair of eyes.",
},
      // S19 · Ice Hockey on Mars · Summarize Science Fiction (RL.5.2) — no boss yet (Seraphine returns Land 4)
      {id:19, type:"lesson", pathType:"main", name:"S19", x:845, y:630,
        sessionLore:"A girl on a Mars colony misses her favorite game. The crater beyond this door might be the answer. Read closely, because a story is hiding a plan.",
},
      // ── Row 3 (y=910, R→L): S20 S21(Forge) S21b(StudyHall) Eternal Architect(S22) S23(Camp) Scribe's Calling ──
      // S20 · Packing for Mars, Part 4 · Explain Reasons and Evidence (RI.5.8) — Tidelurk fight 2
      {id:20, type:"lesson", pathType:"main", name:"S20", x:845, y:910,
        sessionLore:"The last chapter of the explorers' record. By now you have heard many reasons to go and many reasons to stay. The pool is rising. Which reasons hold up?",
},
      // S21 · Writer's Craft · Write Opinion Paragraphs
      {id:21, type:"forge", pathType:"main", name:"S21", x:715, y:910,
        sessionLore:"Last stop at the anvil before the Architect's hall. Sharpen everything. Your opinion is about to be put to the test."},
      {id:52, type:"studyHall", pathType:"main", name:"S21b", x:585, y:910,
        sessionLore:"The Eternal Architect is close. Use this session to gather yourself and review everything the Kingdoms have asked of you."},
      // S22 · Unit 2 Assessment + Collaborative Discussion — MASTER BOSS: The Eternal Architect (unlocks when all 4 standard bosses are defeated)
      {id:27, type:"dungeon", pathType:"main", name:"The Eternal Architect", x:455, y:910, portrait:"boss_eternal_architect.png",
        lore:"It has been building since before anyone can remember, stone upon stone, every arch a question put to the stars. The Eternal Architect does not ask if you are ready. It asks what you believe, and whether you can prove it.",
        loreDefeated:"The last arch holds, and then it opens. The Architect steps aside, and for the first time you can see the sky through the roof of the world."},
      // S23 · Support & Extend
      {id:40, type:"camp", pathType:"main", name:"S23", x:325, y:910, pip:"npc_pip3.png",
        sessionLore:"Pip is asleep before you finish eating, one paw twitching, dreaming of somewhere far above the clouds."},
      // S24-S28 · Process Writing (Analyze, Plan, Draft, Revise, Publish) → Scribe's Sanctum · Mentor: The Archivist of Worlds
      {id:26, type:"event", pathType:"main", name:"The Scribe's Calling", x:195, y:910},
      // S29 · Unit Research Poster (post-writing extension, normal tile)
      {id:29, type:"lesson", pathType:"main", name:"S29", x:65, y:910,
        sessionLore:"Every expedition leaves a record. Yours is almost finished. Gather your evidence, assemble your ideas, and create something worth keeping.",
},
      // ── Loot branches (pathType:"loot") — placeholder; content TBD ──
      {id:28, type:"loot", pathType:"loot", name:"L2-Loot-1", x:585, y:490, parentTileId:9},
      {id:30, type:"loot", pathType:"loot", name:"L2-Loot-3", x:455, y:210, parentTileId:10},
      {id:31, type:"loot", pathType:"loot", name:"L2-Loot-4", x:325, y:490, parentTileId:11},
      {id:32, type:"loot", pathType:"loot", name:"L2-Loot-5", x:715, y:490, parentTileId:18},
      {id:33, type:"loot", pathType:"loot", name:"L2-Loot-6", x:975, y:630, parentTileId:19},
      {id:34, type:"loot", pathType:"loot", name:"L2-Loot-7", x:455, y:750, parentTileId:27},
      {id:35, type:"loot", pathType:"loot", name:"L2-Loot-8", x:975, y:910, parentTileId:20},
      // ── NPC tiles ──
      {id:36, type:"npc", npcKey:"gravenborn_hint",          x:975, y:350, landId:2},
      {id:37, type:"npc", npcKey:"gravenborn_lore",          x:585, y:210, landId:2},
      {id:38, type:"npc", npcKey:"gravenborn_encouragement", x:195, y:490, landId:2},
      {id:39, type:"npc", npcKey:"gravenborn_easter",        x:715, y:750, landId:2},
    ],
    pathOrder:[1,2,3,4,5,50,6,7,8,9,10,11,12,13,51,14,15,16,17,18,19,20,21,52,27,40,26,29],
    // Standard bosses: sessions[0] = sighted (no fight), later sessions = fights. Last session = mastery available.
    standardBosses:{
      chronicler: { standard:"RI.5.2", portrait:"boss_chronicler.png", sessions:[3,8,12]  },
      thornspire: { standard:"RI.5.5", portrait:"boss_thornspire.png", sessions:[4,10,11] },
      tidelurk:   { standard:"RI.5.8", portrait:"boss_tidelurk.png",   sessions:[16,20]   },
      hollowgaze: { standard:"RL.5.6", portrait:"boss_hollowgaze.png", sessions:[17,18]   },
    },
    gateBosses:{
      runevast:   { session:6,  assessment:"module1", portrait:"boss_runevast.png"   },
      cinderhull: { session:14, assessment:"module2", portrait:"boss_cinderhull.png" },
    },
  },
  {
    id:3, name:"The Drowned Depths", subtitle:"Unit 3: Earth's Water", biome:3,
    lore:"Beneath the surface, currents carry secrets older than memory. The waters here do not forget — they hold every word ever spoken into the deep. To read the Depths is to listen to the world breathing.",
    bgImage:"/tiles/map_background_drowned_depths.png",
    W:1195, H:980,
    mainPaths:[
      "M 65 70 L 195 70 L 325 70 L 455 70 L 585 70 L 715 70 L 845 70 L 975 70 L 1105 70",
      "M 1105 70 C 1155 70 1155 350 1105 350",
      "M 1105 350 L 975 350 L 845 350 L 715 350 L 585 350 L 455 350 L 325 350 L 195 350 L 65 350",
      "M 65 350 C 15 350 15 630 65 630",
      "M 65 630 L 195 630 L 325 630 L 455 630 L 585 630 L 715 630 L 845 630 L 975 630 L 975 840",
    ],
    branchPaths:[
      "M 455 70 L 455 210 L 585 210 L 585 70",
      "M 975 70 L 975 210 L 1105 210 L 1105 70",
      "M 845 350 L 845 490 L 715 490 L 715 350",
    ],
    decorations:[],
    tiles:[
      // ── Row 0: main path L→R ──
      {id: 1, type:"arrival", name:"The Drowned Gates",            x:65,   y:70},
      {id: 2, type:"lesson",  name:"L9-S1",  sessionTitle:"Water and Humans",        x:195,  y:70},
      {id: 3, type:"lesson",  name:"L9-S2",                        x:325,  y:70},
      {id: 4, type:"lesson",  name:"L9-S3",                        x:455,  y:70},
      {id: 5, type:"lesson",  name:"L9-S6",                        x:585,  y:70},
      {id: 6, type:"boss",    name:"Abysmara the Endless",         x:715,  y:70,  skill:"RL.5.4",
        portrait:"boss_abysmara.png",
        lore:"Abysmara pulls readers into murky language where every word has two meanings. Determine what words and phrases mean as they are used in the text to surface the truth.",
        pearUrl:""},
      {id: 7, type:"lesson",  name:"L10-S1", sessionTitle:"Fresh Water",             x:845,  y:70},
      {id: 8, type:"lesson",  name:"L10-S2",                       x:975,  y:70},
      {id: 9, type:"lesson",  name:"L10-S3",                       x:1105, y:70},
      // ── Row 2: main path R→L ──
      {id:10, type:"lesson",  name:"L10-S6",                       x:1105, y:350},
      {id:11, type:"boss",    name:"Tidelurk",                     x:975,  y:350, skill:"RI.5.1",
        portrait:"boss_tidelurk.png",
        lore:"Tidelurk lurks beneath every unsupported claim. Only a quote pulled precisely from the text will drive this creature back into the depths.",
        pearUrl:""},
      {id:12, type:"lesson",  name:"L11-S1", sessionTitle:"Water Problems and Solutions", x:845, y:350},
      {id:13, type:"lesson",  name:"L11-S2",                       x:715,  y:350},
      {id:14, type:"lesson",  name:"L11-S3",                       x:585,  y:350},
      {id:15, type:"lesson",  name:"L11-S6",                       x:455,  y:350},
      {id:16, type:"boss",    name:"Coralspine",                   x:325,  y:350, skill:"RI.5.5",
        portrait:"boss_coralspine.png",
        lore:"Coralspine has fused two texts into a labyrinth of tangled structures. Compare and contrast how each text organizes its ideas to chart a way through.",
        pearUrl:""},
      {id:17, type:"lesson",  name:"CI-S1",  sessionTitle:"The Future of Water",    x:195,  y:350},
      {id:18, type:"lesson",  name:"CI-S2",                        x:65,   y:350},
      // ── Row 4: main path L→R (CI continues to fill grid) ──
      {id:19, type:"lesson",  name:"CI-S3",                        x:65,   y:630},
      {id:20, type:"lesson",  name:"CI-S4",                        x:195,  y:630},
      {id:26, type:"event",   name:"The Scribe's Calling",         x:975,  y:630},
      // ── Dungeon ──
      {id:27, type:"dungeon", name:"The Abyssal Sovereign",        x:975,  y:840, portrait:"boss_abyssal_sovereign.png"},
      // ── Branch tiles ──
      // pathOrder note: skips ids 21-25 (CI-S5–S9 removed)
      {id:28, type:"loot", name:"L9-S4",  x:455,  y:210, skill:"Should Do", nextTile:5,  parentTileId:4},
      {id:29, type:"loot", name:"L9-S5",  x:585,  y:210, skill:"Aspire To", nextTile:28, parentTileId:28},
      {id:30, type:"loot", name:"L10-S4", x:975,  y:210, skill:"Should Do", nextTile:9,  parentTileId:8},
      {id:31, type:"loot", name:"L10-S5", x:1105, y:210, skill:"Aspire To", nextTile:30, parentTileId:30},
      {id:32, type:"loot", name:"L11-S4", x:845,  y:490, skill:"Should Do", nextTile:13, parentTileId:12},
      {id:33, type:"loot", name:"L11-S5", x:715,  y:490, skill:"Aspire To", nextTile:32, parentTileId:32},
      // ── NPC tiles ──
      {id:36, type:"npc", npcKey:"tideweaver_encouragement", x:195,  y:210, landId:3},
      {id:37, type:"npc", npcKey:"tideweaver_easter",        x:715,  y:210, landId:3},
      {id:38, type:"npc", npcKey:"tideweaver_hint",          x:975,  y:490, landId:3},
      {id:39, type:"npc", npcKey:"tideweaver_lore",          x:325,  y:490, landId:3},
    ],
    pathOrder:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,26,27],
  },
  {
    id:4, name:"The Thornwood", subtitle:"Unit 4: Survival", biome:4,
    lore:"The Thornwood does not welcome the careless. It rewards only those willing to think carefully, adapt, and press through the dark. Every thorn here has a lesson, and every lesson has thorns.",
    bgImage:"/tiles/map_background_thornwood.png",
    W:1195, H:980,
    mainPaths:[
      "M 65 70 L 195 70 L 325 70 L 455 70 L 585 70 L 715 70 L 845 70 L 975 70 L 1105 70",
      "M 1105 70 C 1155 70 1155 350 1105 350",
      "M 1105 350 L 975 350 L 845 350 L 715 350 L 585 350 L 455 350 L 325 350 L 195 350 L 65 350",
      "M 65 350 C 15 350 15 630 65 630",
      "M 65 630 L 195 630 L 325 630 L 455 630 L 585 630 L 715 630 L 845 630 L 975 630 L 975 840",
    ],
    branchPaths:[
      "M 455 70 L 455 210 L 585 210 L 585 70",
      "M 975 70 L 975 210 L 1105 210 L 1105 70",
      "M 845 350 L 845 490 L 715 490 L 715 350",
    ],
    decorations:[],
    tiles:[
      // ── Row 0: main path L→R ──
      {id: 1, type:"arrival", name:"The Thornwood Gate",           x:65,   y:70},
      {id: 2, type:"lesson",  name:"L12-S1", sessionTitle:"I Will Survive",          x:195,  y:70},
      {id: 3, type:"lesson",  name:"L12-S2",                       x:325,  y:70},
      {id: 4, type:"lesson",  name:"L12-S3",                       x:455,  y:70},
      {id: 5, type:"lesson",  name:"L12-S6",                       x:585,  y:70},
      {id: 6, type:"boss",    name:"Bramblethorn",                 x:715,  y:70,  skill:"RI.5.5",
        portrait:"boss_bramblethorn.png",
        lore:"Bramblethorn tangles the structure of information until no connection survives. Explain how the author structures ideas and how each part relates to the whole.",
        pearUrl:""},
      {id: 7, type:"lesson",  name:"L13-S1", sessionTitle:"Danger on the Mountain",  x:845,  y:70},
      {id: 8, type:"lesson",  name:"L13-S2",                       x:975,  y:70},
      {id: 9, type:"lesson",  name:"L13-S3",                       x:1105, y:70},
      // ── Row 2: main path R→L ──
      {id:10, type:"lesson",  name:"L13-S6",                       x:1105, y:350},
      {id:11, type:"boss",    name:"Feraxis the Rootborn",         x:975,  y:350, skill:"RL.5.5",
        portrait:"boss_feraxis.png",
        lore:"Feraxis the Rootborn has twisted two characters into one shape. Compare and contrast how each character thinks, acts, and changes to unravel them.",
        pearUrl:""},
      {id:12, type:"lesson",  name:"L14-S1", sessionTitle:"Lost at Sea",             x:845,  y:350},
      {id:13, type:"lesson",  name:"L14-S2",                       x:715,  y:350},
      {id:14, type:"lesson",  name:"L14-S3",                       x:585,  y:350},
      {id:15, type:"lesson",  name:"L14-S6",                       x:455,  y:350},
      {id:16, type:"boss",    name:"Hollowgaze",                   x:325,  y:350, skill:"RL.5.6",
        portrait:"boss_hollowgaze.png",
        lore:"Hollowgaze sees every story through the narrator's single eye. Describe how the speaker's point of view influences how events are described to break its hold.",
        pearUrl:""},
      {id:17, type:"lesson",  name:"CI-S1",  sessionTitle:"Put to the Test",         x:195,  y:350},
      {id:18, type:"lesson",  name:"CI-S2",                        x:65,   y:350},
      // ── Row 4: main path L→R ──
      {id:19, type:"lesson",  name:"CI-S3",                        x:65,   y:630},
      {id:20, type:"lesson",  name:"CI-S4",                        x:195,  y:630},
      {id:26, type:"event",   name:"The Scribe's Calling",         x:975,  y:630},
      // ── Dungeon ──
      {id:27, type:"dungeon", name:"The Rootfather",               x:975,  y:840, portrait:"boss_rootfather.png"},
      // ── Branch tiles ──
      {id:28, type:"loot", name:"L12-S4", x:455,  y:210, skill:"Should Do", nextTile:5,  parentTileId:4},
      {id:29, type:"loot", name:"L12-S5", x:585,  y:210, skill:"Aspire To", nextTile:28, parentTileId:28},
      {id:30, type:"loot", name:"L13-S4", x:975,  y:210, skill:"Should Do", nextTile:9,  parentTileId:8},
      {id:31, type:"loot", name:"L13-S5", x:1105, y:210, skill:"Aspire To", nextTile:30, parentTileId:30},
      {id:32, type:"loot", name:"L14-S4", x:845,  y:490, skill:"Should Do", nextTile:13, parentTileId:12},
      {id:33, type:"loot", name:"L14-S5", x:715,  y:490, skill:"Aspire To", nextTile:32, parentTileId:32},
      // ── NPC tiles ──
      {id:36, type:"npc", npcKey:"briarfolk_easter",        x:195,  y:210, landId:4},
      {id:37, type:"npc", npcKey:"briarfolk_hint",          x:715,  y:210, landId:4},
      {id:38, type:"npc", npcKey:"briarfolk_lore",          x:975,  y:490, landId:4},
      {id:39, type:"npc", npcKey:"briarfolk_encouragement", x:325,  y:490, landId:4},
    ],
    pathOrder:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,26,27],
  },
  {
    id:5, name:"The Ashen Hollows", subtitle:"Unit 5: Underground Railroad", biome:5,
    lore:"The Hollows remember those who walked in silence and shadow toward something greater than themselves. These passages were carved by courage and lit by the fire of hope. To know this land is to carry their memory forward.",
    bgImage:"/tiles/map_background_ashen_hollows.png",
    W:1195, H:980,
    mainPaths:[
      "M 65 70 L 195 70 L 325 70 L 455 70 L 585 70 L 715 70 L 845 70 L 975 70 L 1105 70",
      "M 1105 70 C 1155 70 1155 350 1105 350",
      "M 1105 350 L 975 350 L 845 350 L 715 350 L 585 350 L 455 350 L 325 350 L 195 350 L 65 350",
      "M 65 350 C 15 350 15 630 65 630",
      "M 65 630 L 195 630 L 325 630 L 455 630 L 585 630 L 715 630 L 845 630 L 975 630 L 975 840",
    ],
    branchPaths:[
      "M 455 70 L 455 210 L 585 210 L 585 70",
      "M 975 70 L 975 210 L 1105 210 L 1105 70",
      "M 845 350 L 845 490 L 715 490 L 715 350",
    ],
    decorations:[],
    tiles:[
      // ── Row 0: main path L→R ──
      {id: 1, type:"arrival", name:"The Ashen Gate",               x:65,   y:70},
      {id: 2, type:"lesson",  name:"L15-S1", sessionTitle:"Slavery in the United States", x:195, y:70},
      {id: 3, type:"lesson",  name:"L15-S2",                       x:325,  y:70},
      {id: 4, type:"lesson",  name:"L15-S3",                       x:455,  y:70},
      {id: 5, type:"lesson",  name:"L15-S6",                       x:585,  y:70},
      {id: 6, type:"boss",    name:"Voranthis the Unseen",         x:715,  y:70,  skill:"RI.5.8",
        portrait:"boss_voranthis.png",
        lore:"Voranthis erases the evidence before your eyes, leaving only empty claims. Explain how the author uses reasons and evidence to support each key point.",
        pearUrl:""},
      {id: 7, type:"lesson",  name:"L16-S1", sessionTitle:"The Hard Path to Freedom", x:845, y:70},
      {id: 8, type:"lesson",  name:"L16-S2",                       x:975,  y:70},
      {id: 9, type:"lesson",  name:"L16-S3",                       x:1105, y:70},
      // ── Row 2: main path R→L ──
      {id:10, type:"lesson",  name:"L16-S6",                       x:1105, y:350},
      {id:11, type:"boss",    name:"Mirrowick",                    x:975,  y:350, skill:"RI.5.6",
        portrait:"boss_mirrowick.png",
        lore:"Mirrowick reflects the same event in twelve distorted mirrors. Analyze multiple accounts of the same event and determine how each point of view shapes what we see.",
        pearUrl:""},
      {id:12, type:"lesson",  name:"L17-S1", sessionTitle:"Stories of the Underground Railroad", x:845, y:350},
      {id:13, type:"lesson",  name:"L17-S2",                       x:715,  y:350},
      {id:14, type:"lesson",  name:"L17-S3",                       x:585,  y:350},
      {id:15, type:"lesson",  name:"L17-S6",                       x:455,  y:350},
      {id:16, type:"boss",    name:"Ashenveil",                    x:325,  y:350, skill:"RL.5.9",
        portrait:"boss_ashenveil.png",
        lore:"Ashenveil merges two stories until their differences vanish in the smoke. Compare and contrast stories in the same genre — theme, pattern, character — to lift the veil.",
        pearUrl:""},
      {id:17, type:"lesson",  name:"CI-S1",  sessionTitle:"The Fight for Freedom",   x:195,  y:350},
      {id:18, type:"lesson",  name:"CI-S2",                        x:65,   y:350},
      // ── Row 4: main path L→R ──
      {id:19, type:"lesson",  name:"CI-S3",                        x:65,   y:630},
      {id:20, type:"lesson",  name:"CI-S4",                        x:195,  y:630},
      {id:26, type:"event",   name:"The Scribe's Calling",         x:975,  y:630},
      // ── Dungeon ──
      {id:27, type:"dungeon", name:"The Hollow King",              x:975,  y:840, portrait:"boss_hollow_king.png"},
      // ── Branch tiles ──
      {id:28, type:"loot", name:"L15-S4", x:455,  y:210, skill:"Should Do", nextTile:5,  parentTileId:4},
      {id:29, type:"loot", name:"L15-S5", x:585,  y:210, skill:"Aspire To", nextTile:28, parentTileId:28},
      {id:30, type:"loot", name:"L16-S4", x:975,  y:210, skill:"Should Do", nextTile:9,  parentTileId:8},
      {id:31, type:"loot", name:"L16-S5", x:1105, y:210, skill:"Aspire To", nextTile:30, parentTileId:30},
      {id:32, type:"loot", name:"L17-S4", x:845,  y:490, skill:"Should Do", nextTile:13, parentTileId:12},
      {id:33, type:"loot", name:"L17-S5", x:715,  y:490, skill:"Aspire To", nextTile:32, parentTileId:32},
      // ── NPC tiles ──
      {id:36, type:"npc", npcKey:"embersoul_hint",          x:195,  y:210, landId:5},
      {id:37, type:"npc", npcKey:"embersoul_lore",          x:715,  y:210, landId:5},
      {id:38, type:"npc", npcKey:"embersoul_encouragement", x:975,  y:490, landId:5},
      {id:39, type:"npc", npcKey:"embersoul_easter",        x:325,  y:490, landId:5},
    ],
    pathOrder:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,26,27],
  },
  {
    id:6, name:"The Stormspire", subtitle:"Unit 6: Communication", biome:6,
    lore:"At the peak of the Stormspire, every word becomes lightning. The scholars who built it believed that the right message, sent at the right moment, could change everything. Choose your words well — they echo here for centuries.",
    bgImage:"/tiles/map_background_stormspire.png",
    W:1195, H:980,
    mainPaths:[
      "M 65 70 L 195 70 L 325 70 L 455 70 L 585 70 L 715 70 L 845 70 L 975 70 L 1105 70",
      "M 1105 70 C 1155 70 1155 350 1105 350",
      "M 1105 350 L 975 350 L 845 350 L 715 350 L 585 350 L 455 350 L 325 350 L 195 350 L 65 350",
      "M 65 350 C 15 350 15 630 65 630",
      "M 65 630 L 195 630 L 325 630 L 455 630 L 585 630 L 715 630 L 845 630 L 975 630 L 975 840",
    ],
    branchPaths:[
      "M 455 70 L 455 210 L 585 210 L 585 70",
      "M 975 70 L 975 210 L 1105 210 L 1105 70",
      "M 845 350 L 845 490 L 715 490 L 715 350",
    ],
    decorations:[],
    tiles:[
      // ── Row 0: main path L→R ──
      {id: 1, type:"arrival", name:"The Stormspire Gates",         x:65,   y:70},
      {id: 2, type:"lesson",  name:"L18-S1", sessionTitle:"Beyond Spoken Words",     x:195,  y:70},
      {id: 3, type:"lesson",  name:"L18-S2",                       x:325,  y:70},
      {id: 4, type:"lesson",  name:"L18-S3",                       x:455,  y:70},
      {id: 5, type:"lesson",  name:"L18-S6",                       x:585,  y:70},
      {id: 6, type:"boss",    name:"Omnivex the Eternal",          x:715,  y:70,  skill:"RL.5.7",
        portrait:"boss_omnivex.png",
        lore:"Omnivex the Eternal speaks in images, charts, diagrams, and words all at once. Analyze how visual and multimedia elements contribute to the meaning of the whole.",
        pearUrl:""},
      {id: 7, type:"lesson",  name:"L19-S1", sessionTitle:"From Here to There",      x:845,  y:70},
      {id: 8, type:"lesson",  name:"L19-S2",                       x:975,  y:70},
      {id: 9, type:"lesson",  name:"L19-S3",                       x:1105, y:70},
      // ── Row 2: main path R→L ──
      {id:10, type:"lesson",  name:"L19-S6",                       x:1105, y:350},
      {id:11, type:"boss",    name:"Echovast",                     x:975,  y:350, skill:"RI.5.7",
        portrait:"boss_echovast.png",
        lore:"Echovast is assembled from fragments of countless sources. Draw on information from multiple print and digital sources to reveal its true form.",
        pearUrl:""},
      {id:12, type:"lesson",  name:"L20-S1", sessionTitle:"How Do YOU Say It?",      x:845,  y:350},
      {id:13, type:"lesson",  name:"L20-S2",                       x:715,  y:350},
      {id:14, type:"lesson",  name:"L20-S3",                       x:585,  y:350},
      {id:15, type:"lesson",  name:"L20-S6",                       x:455,  y:350},
      {id:16, type:"boss",    name:"Solvanor the Last",            x:325,  y:350, skill:"RI.5.9",
        portrait:"boss_solvanor.png",
        lore:"Solvanor is the final guardian, born from all texts that came before. Integrate information from several texts on the same topic to claim final victory.",
        pearUrl:""},
      {id:17, type:"lesson",  name:"CI-S1",  sessionTitle:"Messages in Code",        x:195,  y:350},
      {id:18, type:"lesson",  name:"CI-S2",                        x:65,   y:350},
      // ── Row 4: main path L→R ──
      {id:19, type:"lesson",  name:"CI-S3",                        x:65,   y:630},
      {id:20, type:"lesson",  name:"CI-S4",                        x:195,  y:630},
      {id:26, type:"event",   name:"The Scribe's Calling",         x:975,  y:630},
      // ── Dungeon ──
      {id:27, type:"dungeon", name:"The Voice of the Realm",       x:975,  y:840, portrait:"boss_voice_realm.png"},
      // ── Branch tiles ──
      {id:28, type:"loot", name:"L18-S4", x:455,  y:210, skill:"Should Do", nextTile:5,  parentTileId:4},
      {id:29, type:"loot", name:"L18-S5", x:585,  y:210, skill:"Aspire To", nextTile:28, parentTileId:28},
      {id:30, type:"loot", name:"L19-S4", x:975,  y:210, skill:"Should Do", nextTile:9,  parentTileId:8},
      {id:31, type:"loot", name:"L19-S5", x:1105, y:210, skill:"Aspire To", nextTile:30, parentTileId:30},
      {id:32, type:"loot", name:"L20-S4", x:845,  y:490, skill:"Should Do", nextTile:13, parentTileId:12},
      {id:33, type:"loot", name:"L20-S5", x:715,  y:490, skill:"Aspire To", nextTile:32, parentTileId:32},
      // ── NPC tiles ──
      {id:36, type:"npc", npcKey:"voltari_lore",          x:195,  y:210, landId:6},
      {id:37, type:"npc", npcKey:"voltari_easter",        x:715,  y:210, landId:6},
      {id:38, type:"npc", npcKey:"voltari_hint",          x:975,  y:490, landId:6},
      {id:39, type:"npc", npcKey:"voltari_encouragement", x:325,  y:490, landId:6},
    ],
    pathOrder:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,26,27],
  },
];
/* ─── SCRIBE'S SANCTUM TILES ─── */
const SANCTUM_TILES = [
  { id:1, name:"Planning Table",  img:"/tiles/01-planning-table.png",  action:"Plan",
    lore:"Kaeltharion doesn't rush you here. 'A story worth telling,' he says, 'is a story worth planning first.'",
    checklist:[
      "I read the writing prompt carefully",
      "I know what type of writing this is asking for",
      "I identified my topic or main idea",
      "I thought about my audience and purpose",
      "I brainstormed ideas before I started writing",
    ]},
  { id:2, name:"Drafting Desk",   img:"/tiles/02-drafting-desk.png",   action:"Outline",
    lore:"The blank page is never as empty as it looks. Kaeltharion watches you fill it — not to judge the mess, but to see the shape underneath.",
    checklist:[
      "I created an outline for my writing",
      "My outline has an introduction, body, and conclusion",
      "I identified my main points or plot events",
      "I know what evidence or details I will use",
      "My outline follows the prompt requirements",
    ]},
  { id:3, name:"Revision Mirror", img:"/tiles/03-revision-mirror.png", action:"Write",
    lore:"Look again. Not at what you wrote — at what you meant. The Mirror only shows you the gap between the two.",
    checklist:[
      "I used my outline to write my draft",
      "I wrote a strong introduction",
      "Each paragraph has a main idea and supporting details",
      "I used transition words to connect my ideas",
      "I wrote a conclusion that wraps up my writing",
    ]},
  { id:4, name:"Editing Quill",   img:"/tiles/04-editing-quill.png",   action:"Edit",
    lore:"Small marks now, for a stronger piece later. Kaeltharion trims what doesn't serve the story, and shows you how to do it yourself.",
    checklist:[
      "I checked my spelling",
      "I checked my punctuation and capitalization",
      "I read my writing aloud to catch errors",
      "My sentences are complete and make sense",
      "I made corrections to my draft",
    ]},
  { id:5, name:"Scribe's Podium", img:"/tiles/05-scribes-podium.png",  action:"Revise",
    lore:"You read your work aloud, and for a moment, Kaeltharion is quiet. Then: 'The Scribe is pleased.' Seraphine, waiting at the door, only smiles. 'Land 2 is waiting for you both.'",
    checklist:[
      "I reread my entire piece from beginning to end",
      "My writing clearly answers the prompt",
      "I strengthened any weak sentences or ideas",
      "I am proud of this piece and ready to submit",
      "I clicked \"My Battle Is Complete\" to notify my teacher",
    ]},
];
/* ─── LAND 0: THE STARTING GROUNDS (Prologue) ─── */
const LAND0 = {
  id:0, name:"The Starting Grounds", subtitle:"Prologue", biome:0,
  bgImage:"/tiles/map_starting_grounds.png",
  W:1195, H:980,
  mainPaths:[
    "M 195 350 L 455 350 L 715 350",
    "M 715 350 C 820 350 820 630 715 630",
    "M 715 630 L 455 630 L 195 630",
  ],
  branchPaths:[],
  decorations:[],
  tiles:[
    { id:1, type:"sg", name:"The Notice Board",      x:455, y:350,
      flavor:"Adventurer! A fresh notice has appeared on the board. Your journey begins here! Read what awaits you in the Realm of ELA and take the first step toward legend.",
      flavorDramatic:"✦ The Hall of Heroes is already expecting you. ✦" },
    { id:2, type:"sg", name:"The Hall of Heroes",    x:195, y:350, sgModal:"avatar",
      flavor:"Every legend begins with a face and a name. Step into the Hall of Heroes to choose your class and forge the hero you will become. Your look, your story." },
    { id:3, type:"sg", name:"The House Hall",          x:455, y:630,
      flavor:"Every scholar-adventurer belongs to a School House. Enter and discover where your talents place you — your House will walk with you through every challenge that lies ahead." },
    { id:4, type:"sg", name:"The Armory",             x:715, y:630,
      flavor:"Know your power before the battle. The Armory holds the secrets of XP, levels, and the strength that grows within you with every tile you complete." },
    { id:5, type:"sg", name:"The Training Grounds",   x:715, y:350, sgModal:"lesson",
      flavor:"No hero charges into battle untrained. Walk through a practice run and learn how your quests will be tracked before the real lessons begin." },
    { id:6, type:"sg", name:"The Village Gate",       x:195, y:630, sgModal:"gate",
      flavor:"You've chosen your class. You've found your House. The Realm knows your name now.<br><br>Beyond this gate, the real trials begin — new lands, new challenges, and a legend still waiting to be written. Take a breath, hero. It's time." },
    { id:10, type:"npc", npcKey:"lumin_hint",          x:195,  y:210, landId:0 },
    { id:11, type:"npc", npcKey:"lumin_lore",          x:715,  y:210, landId:0 },
    { id:12, type:"npc", npcKey:"lumin_encouragement", x:975,  y:490, landId:0 },
    { id:13, type:"npc", npcKey:"lumin_easter",        x:325,  y:490, landId:0 },
  ],
  pathOrder:[2,1,5,4,3,6],
};

function getLandData(id) {
  if (id === 0) return LAND0;
  return LANDS[id-1] || LANDS[0];
}

function findTileById(tileId) {
  const allLands = [LAND0, ...LANDS];
  for (const land of allLands) {
    const tile = (land.tiles || []).find(t => t.id === tileId);
    if (tile) return { tile, land };
  }
  return null;
}

const LAND_EMOJIS = ["🌿","⛏️","🌊","🌿","🕯️","⚡"];
const LAND_TRAVEL_COPY = {
  2: "Every wall here asks one question: is the journey to the stars worth it?",
  3: "Something stirs beneath the waves.",
  4: "The forest does not welcome strangers.",
  5: "Not all shadows are empty.",
  6: "The final reckoning awaits.",
};
/* Grid: CW=140 RH=200 X0=70 Y0=70
   Fork1 TOP:   loops below boss1(490,70)  → rejoins tile5(630,70)
   Fork2 RIGHT: loops right of boss2(770,270) → rejoins tile15(630,470)
   Fork3 LEFT:  loops left of tile11(210,270) → rejoins boss3(210,470) */
const LAND_MAIN_PATHS = [
  "M 70 70 L 210 70 L 350 70 L 490 70 L 630 70 L 770 70",
  "M 770 70 C 870 70, 870 270, 770 270",
  "M 770 270 L 630 270 L 490 270 L 350 270 L 210 270",
  "M 210 270 C 110 270, 110 470, 210 470",
  "M 210 470 L 350 470 L 490 470 L 630 470 L 770 470",
];
const LAND_LOOT_PATHS = [
  "M 490 70 L 490 170 L 630 170 L 630 70",
  "M 770 270 L 910 270 L 910 470 L 630 470",
  "M 210 270 L 70 270 L 70 470 L 210 470",
];

const AVATAR = {
  warrior:{ body:"#7C3AED",armor:"#5B21B6",hair:"#92400E",skin:"#FBBF24",accent:"#F5C842",icon:"⚔️" },
  mage:   { body:"#0891B2",armor:"#0E7490",hair:"#1E40AF",skin:"#FDE68A",accent:"#7C3AED",icon:"🔮" },
  ranger: { body:"#059669",armor:"#047857",hair:"#78350F",skin:"#FCD34D",accent:"#34D399",icon:"🏹" },
  healer: { body:"#EC4899",armor:"#DB2777",hair:"#9D174D",skin:"#FDE68A",accent:"#F9A8D4",icon:"✨" },
  rogue:  { body:"#4C1D95",armor:"#3B0764",hair:"#1C1917",skin:"#FBBF24",accent:"#A78BFA",icon:"🗡️" },
};

/* ─── FIREBASE REALTIME DATABASE STORAGE ─── */
let _overrides = {};       // { studentNumber: { hp, xp, ... } } — keyed by 3-digit number
let _roster   = {};        // optional { "101": "Real Name" } from roster.local.json — never uploaded

const COHORT_SIZE = 30;

const STUDENT_DEFAULTS = {
  claimed: false,
  characterName: null,
  guild: null,
  house: null,
  avatarClass: null,
  title: null,
  level: 1, xp: 0, xpNext: 50,
  hp: 10, mp: 10, sp: 5,
  items: [], bosses: [],
  completedTiles: [], completedLand0: false,
  companions: [], activeCompanion: null,
};

function makeStudentBase(number) {
  const s = String(number);
  const pin = s[0] + '0' + s.slice(1); // 101→1001, 201→2001, 125→1025
  return { id: number, number, cohort: Math.floor(number / 100), pin };
}
function getStudentPin(studentOrId) {
  const sid = String(typeof studentOrId === 'object' ? studentOrId.id : studentOrId);
  return (_overrides[sid] || {}).customPin || (typeof studentOrId === 'object' ? studentOrId.pin : makeStudentBase(Number(sid)).pin);
}
function isPinSet(studentId) {
  return !!(_overrides[String(studentId)] || {}).pinSet;
}
function isValidStudentNumber(n) {
  const c = Math.floor(n / 100);
  const o = n % 100;
  return c >= 1 && c <= 4 && o >= 1 && o <= COHORT_SIZE;
}
function getPeriodStudents(cohortId) {
  const start = cohortId * 100 + 1;
  return Array.from({ length: COHORT_SIZE }, (_, i) => makeStudentBase(start + i));
}
function getAllStudents() {
  return [1, 2, 3, 4].flatMap(c => getPeriodStudents(c));
}
let _helpflags = {};       // { studentId: { flaggedAt, message } }
let _craftRequests = {};   // { studentId: { requestedAt } } — pending potion requests
let _settings = {};        // { pacing: { startDate, targetDate, targetCount } }
let _activityLog = {};     // { studentId: { pushKey: { type, message, icon, ts } } }
let _sqInvites = {};       // { studentId: { questKey: { fromStudentId, fromStudentName, questKey, questName, tileId, type, idx, timestamp, status } } }
let _shopPending = {};     // { key: { studentId, studentName, itemId, itemName, cost, timestamp } }

function getOverrides() {
  return { students: _overrides };
}
function saveStudentOverride(id, changes) {
  const sid = String(id);
  _overrides[sid] = Object.assign({}, _overrides[sid] || {}, changes);
  update(ref(db, `students/${sid}`), changes).catch(console.error);
}
function getBossStatus(student, bossKey) {
  return ((_overrides[String(student.id)] || {}).bossStatus || {})[bossKey] || 'not_attempted';
}
function setBossStatus(studentId, bossKey, status) {
  const sid = String(studentId);
  if (!_overrides[sid]) _overrides[sid] = {};
  if (!_overrides[sid].bossStatus) _overrides[sid].bossStatus = {};
  _overrides[sid].bossStatus[bossKey] = status;
  update(ref(db, `students/${sid}/bossStatus`), { [bossKey]: status }).catch(console.error);
}
function getStdBossState(studentId, bossKey) {
  return ((_overrides[String(studentId)] || {}).standardBossState || {})[bossKey]
    || { status:'not_started', encounterCount:0, lastAttemptSession:null, failedAt:null };
}
// Returns 'gold'|'silver'|'bronze'|null based on teacher-awarded demonstrationCount.
// NEVER auto-derives from encounter history — only teacher-set counts count.
function getMedalLevel(stdBossStateObj) {
  const n = stdBossStateObj && stdBossStateObj.demonstrationCount;
  if (typeof n !== 'number') return null;
  if (n >= 3) return 'gold';
  if (n >= 2) return 'silver';
  if (n >= 1) return 'bronze';
  return null;
}
const MEDAL_EMOJI = { gold:'🥇', silver:'🥈', bronze:'🥉' };
function setStdBossState(studentId, bossKey, stateObj) {
  const sid = String(studentId);
  if (!_overrides[sid]) _overrides[sid] = {};
  if (!_overrides[sid].standardBossState) _overrides[sid].standardBossState = {};
  _overrides[sid].standardBossState[bossKey] = stateObj;
  update(ref(db, `students/${sid}/standardBossState`), { [bossKey]: stateObj }).catch(console.error);
}
function getGateBossState(studentId, bossKey) {
  return ((_overrides[String(studentId)] || {}).gateBossState || {})[bossKey]
    || { status:'locked' };
}
function setGateBossState(studentId, bossKey, stateObj) {
  const sid = String(studentId);
  if (!_overrides[sid]) _overrides[sid] = {};
  if (!_overrides[sid].gateBossState) _overrides[sid].gateBossState = {};
  _overrides[sid].gateBossState[bossKey] = stateObj;
  update(ref(db, `students/${sid}/gateBossState`), { [bossKey]: stateObj }).catch(console.error);
}
// opts.awaitingReview: the tile was completed by a catch-up SUBMISSION. Encounter progress still
// counts, but the final-encounter Medal (and the Mastery Seal request it unlocks) waits for the
// teacher to Accept the catch-up work — see applyAcceptedCatchUpBoss.
function updateBossStateOnTileComplete(student, tileId, land, opts = {}) {
  const sid = String(student.id);
  if (!land) return;
  if (land.standardBosses) {
    Object.entries(land.standardBosses).forEach(([bk, boss]) => {
      const sessionIdx = boss.sessions.indexOf(tileId);
      if (sessionIdx < 0) return;
      const cur = getStdBossState(sid, bk);
      if (cur.status === 'defeated') return;
      if (sessionIdx === 0) {
        if (cur.status === 'not_started') {
          setStdBossState(sid, bk, { status:'sighted', encounterCount:1, lastAttemptSession:tileId, failedAt:null });
        }
      } else {
        const isLastSession = sessionIdx === boss.sessions.length - 1;
        if (isLastSession && opts.awaitingReview) {
          setStdBossState(sid, bk, {
            ...cur,
            status: cur.status === 'not_started' ? 'sighted' : cur.status,
            encounterCount: Math.max(cur.encounterCount || 0, sessionIdx + 1),
            lastAttemptSession:tileId, failedAt:null,
            medalAwaitingReview: tileId,
          });
        } else if (isLastSession) {
          // All encounters done — auto-award medal; teacher can later award Mastery Seal
          setStdBossState(sid, bk, {
            status:'mastery_available',
            encounterCount: Math.max(cur.encounterCount, sessionIdx + 1),
            lastAttemptSession:tileId, failedAt:null,
            medalAwarded: true, medalAt: new Date().toISOString(),
          });
        } else {
          // Intermediate encounter — track without blocking student
          setStdBossState(sid, bk, {
            status:'sighted',
            encounterCount: Math.max(cur.encounterCount, sessionIdx + 1),
            lastAttemptSession:tileId, failedAt:null,
          });
        }
      }
    });
  }
  if (land.gateBosses) {
    Object.entries(land.gateBosses).forEach(([bk, boss]) => {
      if (boss.session !== tileId) return;
      const cur = getGateBossState(sid, bk);
      if (cur.status === 'locked') {
        setGateBossState(sid, bk, { status:'active', attemptCount: 1 });
      }
    });
  }
}

function getWriteStatus(student, landId) {
  return getBossStatus(student, `event_${landId}`);
}
function setWriteStatus(studentId, landId, status) {
  setBossStatus(studentId, `event_${landId}`, status);
}
function savePreEventPosition(studentId, landId, tileId) {
  const sid = String(studentId);
  if (!_overrides[sid]) _overrides[sid] = {};
  _overrides[sid].preEventLandId = landId;
  _overrides[sid].preEventTileId = tileId;
  update(ref(db, `overrides/${sid}`), { preEventLandId: landId, preEventTileId: tileId }).catch(console.error);
}
function getPreEventPosition(student) {
  const ov = _overrides[String(student.id)] || {};
  return { landId: ov.preEventLandId || null, tileId: ov.preEventTileId || null };
}
function getSanctumProgress(student, landId) {
  const ov = _overrides[String(student.id)] || {};
  return (ov.sanctumProgress || {})[String(landId)] || 0;
}
function setSanctumProgress(studentId, landId, progress) {
  const sid = String(studentId);
  if (!_overrides[sid]) _overrides[sid] = {};
  if (!_overrides[sid].sanctumProgress) _overrides[sid].sanctumProgress = {};
  _overrides[sid].sanctumProgress[String(landId)] = progress;
  set(ref(db, `overrides/${sid}/sanctumProgress/${landId}`), progress).catch(console.error);
}
function getSanctumChecklist(student, landId, tileId) {
  const ov = _overrides[String(student.id)] || {};
  return ((ov.sanctumChecklist || {})[String(landId)] || {})[String(tileId)] || 0;
}
function setSanctumChecklist(studentId, landId, tileId, bits) {
  const sid = String(studentId);
  if (!_overrides[sid]) _overrides[sid] = {};
  if (!_overrides[sid].sanctumChecklist) _overrides[sid].sanctumChecklist = {};
  if (!_overrides[sid].sanctumChecklist[String(landId)]) _overrides[sid].sanctumChecklist[String(landId)] = {};
  _overrides[sid].sanctumChecklist[String(landId)][String(tileId)] = bits;
  set(ref(db, `overrides/${sid}/sanctumChecklist/${landId}/${tileId}`), bits).catch(console.error);
}
function isInSanctum(student) {
  const ov = _overrides[String(student.id)] || {};
  const preLand = ov.preEventLandId;
  if (!preLand) return null;
  const ws = (ov.bossStatus || {})[`event_${preLand}`] || 'not_attempted';
  return ws === 'confirmed' ? null : preLand;
}
function getHelpFlags() {
  return Object.assign({}, _helpflags);
}
function setHelpFlag(id, message) {
  const sid = String(id);
  _helpflags[sid] = { flaggedAt: new Date().toISOString(), message: message || '' };
  set(ref(db, `helpflags/${sid}`), _helpflags[sid]).catch(console.error);
}
function clearHelpFlag(id) {
  const sid = String(id);
  delete _helpflags[sid];
  set(ref(db, `helpflags/${sid}`), null).catch(console.error);
}
function saveLessonFail(studentId, tileId) {
  const sid = String(studentId);
  const existing = (_overrides[sid] || {}).lessonFails || {};
  saveStudentOverride(sid, { lessonFails: Object.assign({}, existing, { [String(tileId)]: { failedAt: new Date().toISOString() } }) });
}
function clearLessonFail(studentId, tileId) {
  const sid = String(studentId);
  const existing = (_overrides[sid] || {}).lessonFails || {};
  const updated = Object.assign({}, existing);
  delete updated[String(tileId)];
  saveStudentOverride(sid, { lessonFails: updated });
}
function saveBossReteachNeeded(studentId, tileId) {
  const sid = String(studentId);
  const existing = (_overrides[sid] || {}).needsReteach || {};
  saveStudentOverride(sid, { needsReteach: Object.assign({}, existing, { [String(tileId)]: { setAt: new Date().toISOString() } }) });
}
function saveReteachDirective(studentId, tileId, text, link) {
  const sid = String(studentId);
  const existing = (_overrides[sid] || {}).reteachDirectives || {};
  saveStudentOverride(sid, { reteachDirectives: Object.assign({}, existing, { [String(tileId)]: { text, link: link || '', setAt: new Date().toISOString(), studentDone: false } }) });
}
function markReteachComplete(studentId, tileId) {
  const sid = String(studentId);
  const existing = (_overrides[sid] || {}).reteachDirectives || {};
  const entry = existing[String(tileId)];
  if (!entry) return;
  saveStudentOverride(sid, { reteachDirectives: Object.assign({}, existing, { [String(tileId)]: Object.assign({}, entry, { studentDone: true, doneAt: new Date().toISOString() }) }) });
}
function clearReteachDirective(studentId, tileId) {
  const sid = String(studentId);
  const existing = (_overrides[sid] || {}).reteachDirectives || {};
  const updated = Object.assign({}, existing);
  delete updated[String(tileId)];
  saveStudentOverride(sid, { reteachDirectives: updated });
}
function clearStudentFlag(id, flagKey, context) {
  const sid = String(id);
  if (flagKey === 'help') { clearHelpFlag(sid); return; }
  if (flagKey === 'lesson_fail') { saveStudentOverride(sid, { lessonFails: {} }); logActivity(sid, '🗑️', 'Lesson fail flag cleared by teacher'); return; }
  const existing = (_overrides[sid] || {}).flagDismissals || {};
  let updated;
  if (flagKey === 'failed_boss' && context) {
    const perBoss = Object.assign({}, existing.failed_boss || {});
    context.split(',').forEach(bk => {
      perBoss[bk.trim()] = { clearedAt: new Date().toISOString(), clearedBy: 'teacher' };
    });
    updated = Object.assign({}, existing, { failed_boss: perBoss });
  } else {
    updated = Object.assign({}, existing, {
      [flagKey]: { clearedAt: new Date().toISOString(), clearedBy: 'teacher', context: context || null }
    });
  }
  saveStudentOverride(sid, { flagDismissals: updated });
  logActivity(sid, '🗑️', `Flag cleared by teacher: ${flagKey}${context ? ` (${context})` : ''}`);
}
function _countSchoolDays(fromIso, toDate) {
  if (!fromIso) return 0;
  const from = new Date(fromIso); from.setHours(0,0,0,0);
  const to = new Date(toDate); to.setHours(0,0,0,0);
  let count = 0;
  const cur = new Date(from); cur.setDate(cur.getDate() + 1);
  while (cur <= to) {
    const dow = cur.getDay();
    if (dow !== 0 && dow !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}
function getStudentFlags(student) {
  const flags = [];
  const sid = String(student.id);
  const ov = _overrides[sid] || {};
  const ts = ov.taskTimestamps || {};
  const completed = (ov.completedTiles || student.completedTiles || []).map(Number);
  const bossStatus = ov.bossStatus || {};
  const today = new Date();
  // 🤚 NEEDS HELP — most urgent, appears topmost
  if (_helpflags[sid]) {
    const msg = _helpflags[sid].message;
    flags.push({ key:'help', icon:'🤚', color:'#EA580C', label:'Needs Help', tip:`Needs help${msg ? ': ' + msg : ''}` });
  }
  // ❌ FAILED BOSS — any bossStatus === 'retake'
  if (Object.values(bossStatus).some(v => v === 'retake')) {
    flags.push({ key:'failed_boss', icon:'❌', color:'#991B1B', label:'Failed Boss', tip:'Failed a boss fight — needs to retake' });
  }
  // 📚 NEEDS PRACTICE — self-reported lesson fail
  const _lessonFails = (_overrides[sid] || {}).lessonFails || {};
  const _failCount = Object.keys(_lessonFails).length;
  if (_failCount > 0) {
    const _failTip = _failCount === 1
      ? 'Self-reported needs more practice on a lesson'
      : `Self-reported needs more practice on ${_failCount} lessons`;
    flags.push({ key:'lesson_fail', icon:'📚', color:'#D97706', label:'Needs Practice', tip:_failTip });
  }
  // 🚩 STUCK — 2+ main-path tiles behind Expected Tile
  if (calcHP(student) <= 6) {
    flags.push({ key:'stuck', icon:'🚩', color:'#DC2626', label:'Stuck', tip:'2 or more tiles behind Expected Tile' });
  }
  // ⏳ AWAITING JUDGMENT — any bossStatus === 'submitted'
  if (Object.values(bossStatus).some(v => v === 'submitted')) {
    flags.push({ key:'awaiting', icon:'⏳', color:'#7C3AED', label:'Awaiting Review', tip:'Submitted work awaiting teacher review' });
  }
  // ⚡ RUSHED — consecutive tile completions less than 5 minutes apart
  let _rushed = false;
  for (let _i = 1; _i < completed.length; _i++) {
    const _prev = ts[String(completed[_i - 1])];
    const _curr = ts[String(completed[_i])];
    if (!_prev?.completedAt || !_curr?.completedAt) continue;
    const _delta = (new Date(_curr.completedAt).getTime() - new Date(_prev.completedAt).getTime()) / 1000;
    if (_delta >= 0 && _delta < 300) { _rushed = true; break; }
  }
  if (_rushed) {
    flags.push({ key:'rushed', icon:'⚡', color:'#B45309', label:'Rushed', tip:'Completed tiles less than 5 minutes apart' });
  }
  return flags;
}
function gradeToHP(grade) {
  const g = Math.max(0, Math.min(100, Math.round(grade)));
  return Math.min(10, Math.floor(g / 10) + 1);
}
function saveGradeLog(studentId, lessonId, rawGrade, convertedHP) {
  const sid = String(studentId);
  const entry = { rawGrade, convertedHP, timestamp: new Date().toISOString() };
  set(ref(db, `gradeLog/${sid}/${lessonId}`), entry).catch(console.error);
}
function getCraftRequests() { return Object.assign({}, _craftRequests); }
function requestCraft(studentId, itemKey) {
  const sid = String(studentId);
  const recipe = CRAFT_RECIPES.find(r => r.id === itemKey);
  if (recipe) {
    const cost = RARITY_COST[recipe.rarity] || { materials: 0, gold: 0 };
    const student = { id: Number(sid) };
    spendMaterialSlots(student, cost.materials);
    spendGold(student, cost.gold);
  }
  _craftRequests[sid] = { itemRequested: itemKey, checkboxConfirmed: true, requestedAt: new Date().toISOString(), status: 'pending' };
  set(ref(db, `craftRequests/${sid}`), _craftRequests[sid]).catch(console.error);
}
function approveCraft(studentId) {
  const sid = String(studentId);
  const req = _craftRequests[sid] || {};
  const itemKey = req.itemRequested || '';
  delete _craftRequests[sid];
  set(ref(db, `craftRequests/${sid}`), null).catch(console.error);
  const recipe = CRAFT_RECIPES.find(r => r.id === itemKey);
  if (recipe && recipe.type === 'cosmetic') {
    const student = _overrides[sid] ? { id: Number(sid) } : { id: Number(sid) };
    unlockCosmetic(student, itemKey);
    logActivity(sid, '⚗️', `Crafted ${recipe.name}`);
  } else {
    const ov = _overrides[sid] || {};
    const items = [...(ov.items || []), itemKey];
    saveStudentOverride(studentId, { items });
    const itemDef = ITEMS[itemKey] || { i:'⚗️', n: itemKey };
    logActivity(sid, itemDef.i, `Crafted ${itemDef.n}`);
  }
}
function denyCraft(studentId) {
  const sid = String(studentId);
  delete _craftRequests[sid];
  set(ref(db, `craftRequests/${sid}`), null).catch(console.error);
}
function getPacingSettings() { return (_settings && _settings.pacing) || null; }
function getExpectedTile() { return (_settings && _settings.expectedTile) || null; }
// Land the expected tile belongs to (tile ids repeat across lands). Older saves have none.
function getExpectedTileLand() { return (_settings && _settings.expectedTileLand) || null; }
function saveExpectedTile(tileId, landId) {
  if (!_settings) _settings = {};
  _settings.expectedTile = tileId ? Number(tileId) : null;
  _settings.expectedTileLand = tileId && landId ? Number(landId) : null;
  set(ref(db, 'settings/expectedTile'), _settings.expectedTile).catch(console.error);
  set(ref(db, 'settings/expectedTileLand'), _settings.expectedTileLand).catch(console.error);
}
function calcHP(student) {
  const expectedTileId = getExpectedTile();
  if (!expectedTileId) return 10;
  const pos = getLandPos(student);
  // Tile ids repeat across lands: only compare students who are in the expected tile's land.
  const _etLand = getExpectedTileLand();
  if (_etLand && pos.land !== _etLand) return 10;
  const land = LANDS.find(l => l.id === pos.land) || LANDS[0];
  const pathOrder = (land && land.pathOrder) || [];
  const expectedIdx = pathOrder.indexOf(Number(expectedTileId));
  if (expectedIdx === -1) return 10;
  const allIdx = [pos.tile, ...(pos.completed || [])]
    .map(tid => pathOrder.indexOf(Number(tid)))
    .filter(idx => idx !== -1);
  const studentIdx = allIdx.length > 0 ? Math.max(...allIdx) : -1;
  const tilesBehind = studentIdx === -1 ? expectedIdx + 1 : Math.max(0, expectedIdx - studentIdx);
  return Math.max(0, 10 - 2 * tilesBehind);
}
function getBossOpenKeys() { return (_settings && _settings.bossOpenKeys) || []; }
function getCollabQuestsEnabled() { return !!(_settings && _settings.collabQuestsEnabled); }
function getMondayIso(date) {
  const d = new Date(date); d.setHours(0,0,0,0);
  const day = d.getDay();
  d.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
  return d.toISOString().slice(0, 10);
}
function getHomeworkQuest() {
  const hq = _settings && _settings.homeworkQuest;
  if (!hq || !hq.enabled) return null;
  if (hq.weekOf !== getMondayIso(new Date())) return null;
  return hq;
}
function saveHomeworkQuest(enabled, text) {
  if (!_settings) _settings = {};
  const weekOf = getMondayIso(new Date());
  _settings.homeworkQuest = enabled
    ? { enabled: true, text: text || '', weekOf }
    : { enabled: false, text: (_settings.homeworkQuest && _settings.homeworkQuest.text) || '', weekOf: '' };
  set(ref(db, 'settings/homeworkQuest'), _settings.homeworkQuest).catch(console.error);
}
function saveCollabQuestsEnabled(val) {
  if (!_settings) _settings = {};
  _settings.collabQuestsEnabled = !!val;
  set(ref(db, 'settings/collabQuestsEnabled'), !!val).catch(console.error);
}
// ── Today's lesson: teacher-designated current session per class ──
// settings/currentSession/{classId} = { landId, tileId, setAt }  (teacher dashboard only)
// Today's Lesson follows Release Dates unless the teacher picked a lesson on/after that date
// (rules in src/lessonAutomation.js). Each entry carries source: 'manual' | 'date'.
// Teacher dashboard catch-up sections (Work to Review, Catch-Up Sessions, Catch-Up Needed): expanded?
// Collapsed by default; the choice is remembered per device and survives live refreshes.
const CU_SECTIONS = { review: 'realm-cu-review-open', auto: 'realm-cu-auto-open', needed: 'realm-cu-needed-open' };
function cuSectionOpen(k) {
  STATE.cuOpen = STATE.cuOpen || {};
  if (typeof STATE.cuOpen[k] === 'boolean') return STATE.cuOpen[k];
  try { STATE.cuOpen[k] = localStorage.getItem(CU_SECTIONS[k]) === '1'; } catch (e) { STATE.cuOpen[k] = false; }
  return STATE.cuOpen[k];
}
function setCuSectionOpen(k, open) {
  STATE.cuOpen = STATE.cuOpen || {};
  STATE.cuOpen[k] = !!open;
  try { localStorage.setItem(CU_SECTIONS[k], open ? '1' : '0'); } catch (e) {}
}
// Tappable section header: title, plus a short count line while collapsed.
function cuToggleHdr(k, title, closedNote) {
  const open = cuSectionOpen(k);
  return `<button type="button" class="t-catchup-hdr t-catchup-toggle" id="t-cu-${k}-toggle" data-cu-toggle="${k}" aria-expanded="${open}" aria-controls="t-cu-${k}-list"
    style="display:flex;width:100%;align-items:center;gap:8px;background:none;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer;padding:0">
    <span>${title}${!open && closedNote ? ` <span style="font-weight:600;opacity:.85">· ${closedNote}</span>` : ''}</span>
    <span style="margin-left:auto;font-size:12px;opacity:.85;white-space:nowrap">${open ? '▾ Hide' : '▸ Show'}</span>
  </button>`;
}
function getCurrentSessionSettings() {
  return resolveCurrentSessions(_settings || {}, LANDS, CLASS_IDS);
}
function saveClassCurrentSession(classId, landId, tileId) {
  if (!_settings) _settings = {};
  if (!_settings.currentSession) _settings.currentSession = {};
  const cid = String(classId);
  const val = (landId && tileId) ? { landId: Number(landId), tileId: Number(tileId), setAt: new Date().toISOString() } : null;
  if (val) _settings.currentSession[cid] = val; else delete _settings.currentSession[cid];
  set(ref(db, `settings/currentSession/${cid}`), val).catch(console.error);
}
// One choice for every period: only settings/currentSession/{1..4} are written (one multi-path update).
function saveAllClassesCurrentSession(landId, tileId) {
  if (!_settings) _settings = {};
  const plan = planAllPeriods(CLASS_IDS, landId, tileId);
  _settings.currentSession = Object.assign({}, _settings.currentSession || {});
  Object.entries(plan).forEach(([cid, v]) => { if (v) _settings.currentSession[cid] = v; else delete _settings.currentSession[cid]; });
  update(ref(db, 'settings/currentSession'), plan).catch(console.error);
}
// Everything the hub button / map marker need for this student. Read-only — never writes.
function getTodaysLessonInfo(student) {
  if (!student) return { status: 'unset' };
  const pos = getLandPos(student);
  const r = resolveTodaysLesson({ studentId: student.id, settingsCurrentSession: getCurrentSessionSettings(), lands: LANDS, pos });
  if (r.status !== 'ok' && r.status !== 'other_land') return r;
  const info = Object.assign({}, r, { label: sessionLabel(r.tile) });
  if (r.status !== 'ok') return info;
  // Respect existing locks, using the same rules as the map:
  // release date not reached, past this class's progress cap, or a gate the teacher hasn't opened.
  if (!tileOpenFor(student, r.land.id, r.tile.id)) return Object.assign(info, { status: 'not_released' });
  if (r.relation !== 'done') {
    const asIfHere = r.relation === 'ahead' ? Object.assign({}, pos, { tile: r.tile.id }) : pos;
    const ts = tileState(r.tile, asIfHere, false, r.land);
    if (ts === 'capped') return Object.assign(info, { status: 'capped' });
    if (r.relation === 'behind') {
      // Marker already past it: reachable only through the existing missed-lesson catch-up.
      if (!tileReleasedFor(student, r.land.id, r.tile.id)) return Object.assign(info, { status: 'locked' });
    } else if (ts === 'locked') {
      return Object.assign(info, { status: 'locked' });
    }
  }
  const ov = _overrides[String(student.id)] || {};
  info.started = hasStartedSession({ completed: pos.completed, taskProgress: ov.taskProgress, tileId: r.tile.id });
  if (r.relation === 'ahead') {
    info.move = planMoveToToday({
      land: r.land, pos, targetTileId: r.tile.id,
      isReleasedPast: tid => tileReleasedFor(student, r.land.id, tid),
      isGateTile: tid => Object.values(r.land.gateBosses || {}).some(gb => gb.session === tid) && !(pos.completed || []).includes(tid),
    });
  }
  return info;
}

function getProgressCap(cohortId, landId) {
  return (((_settings && _settings.progressCap) || {})[String(cohortId)] || {})[String(landId)] ?? null;
}
function setProgressCap(cohortId, landId, capTileId) {
  if (!_settings) _settings = {};
  if (!_settings.progressCap) _settings.progressCap = {};
  const cid = String(cohortId);
  if (!_settings.progressCap[cid]) _settings.progressCap[cid] = {};
  if (capTileId === null) {
    delete _settings.progressCap[cid][String(landId)];
  } else {
    _settings.progressCap[cid][String(landId)] = capTileId;
  }
  set(ref(db, `settings/progressCap/${cid}/${landId}`), capTileId).catch(console.error);
}
function logActivity(studentId, icon, message) {
  const sid = String(studentId);
  const entry = { icon, message, ts: new Date().toISOString() };
  const logRef = push(ref(db, `activityLog/${sid}`));
  set(logRef, entry).catch(console.error);
  if (!_activityLog[sid]) _activityLog[sid] = {};
  _activityLog[sid][logRef.key] = entry;
  const keys = Object.keys(_activityLog[sid]).sort();
  if (keys.length > 20) keys.slice(0, keys.length - 20).forEach(k => delete _activityLog[sid][k]);
}
function getActivityLog(studentId) {
  const sid = String(studentId);
  const log = _activityLog[sid] || {};
  return Object.entries(log).sort(([a],[b]) => b.localeCompare(a)).slice(0, 20).map(([,v]) => v);
}
function getSQInvites(studentId) {
  return _sqInvites[String(studentId)] || {};
}
function sendQuestInvite(fromStudent, recipientId, questKey, questName, tileId, type, idx, landId = null) {
  const invite = {
    fromStudentId: fromStudent.id,
    fromStudentName: getCharName(fromStudent),
    questKey,
    questName,
    tileId,
    landId,
    type,
    idx,
    timestamp: new Date().toISOString(),
    status: 'pending'
  };
  const sid = String(recipientId);
  if (!_sqInvites[sid]) _sqInvites[sid] = {};
  _sqInvites[sid][questKey] = invite;
  set(ref(db, `sideQuestInvites/${sid}/${questKey}`), invite).catch(console.error);
}
function clearQuestInvite(studentId, questKey) {
  const sid = String(studentId);
  if (_sqInvites[sid]) delete _sqInvites[sid][questKey];
  set(ref(db, `sideQuestInvites/${sid}/${questKey}`), null).catch(console.error);
}
function setBossOpen(landId, tileId, open) {
  if (!_settings) _settings = {};
  const key = `${landId}-${tileId}`;
  const curr = getBossOpenKeys();
  const next = open ? (curr.includes(key) ? curr : [...curr, key]) : curr.filter(k => k !== key);
  _settings.bossOpenKeys = next;
  set(ref(db, 'settings/bossOpenKeys'), next.length ? next : null).catch(console.error);
}
function getExitTicketEnabled(tileId) {
  return !!((_settings.sessions || {})[String(tileId)] || {}).hasExitTicket;
}
function setExitTicket(tileId, enabled) {
  if (!_settings.sessions) _settings.sessions = {};
  if (!_settings.sessions[String(tileId)]) _settings.sessions[String(tileId)] = {};
  _settings.sessions[String(tileId)].hasExitTicket = enabled || null;
  set(ref(db, `settings/sessions/${tileId}/hasExitTicket`), enabled || null).catch(console.error);
}
function getLandContentTiles(land) {
  const CONTENT_TYPES = new Set(['lesson', 'dungeon', 'forge', 'studyHall', 'camp']);
  const tileById = Object.fromEntries((land.tiles || []).map(t => [t.id, t]));
  return (land.pathOrder || []).map(id => tileById[id]).filter(t => t && CONTENT_TYPES.has(t.type));
}
// Lesson link buttons render as real links (<a target="_blank">) when they have a URL and are
// unlocked. School-managed Chromebooks and some browsers block window.open() as a pop-up;
// an ordinary link is not blocked. Locked / missing-link buttons stay <button disabled>.
function linkBtnOpen(cls, id, url, disabled) {
  return (url && !disabled)
    ? `<a class="${cls}" id="${id}" href="${url}" target="_blank" rel="noopener noreferrer" data-url="${url}">`
    : `<button class="${cls}" id="${id}" ${disabled ? 'disabled' : ''} data-url="${url || ''}">`;
}
function linkBtnClose(url, disabled) { return (url && !disabled) ? '</a>' : '</button>'; }
// Pasted links sometimes lack "https://" (e.g. "wayground.com/join?gc=123"); browsers then
// treat them as a page on realmofela.com. Add the scheme when the text looks like a web address.
function normalizeLink(url) {
  const u = String(url == null ? '' : url).trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (/^\/\//.test(u)) return 'https:' + u;
  if (/^[\w-]+(\.[\w-]+)+([/?#:]|$)/.test(u) && !/\s/.test(u)) return 'https://' + u;
  return u;
}
function getStoredTileLinks(landId) {
  return ((_settings.tileLinks || {})[String(landId)] || {});
}
function saveTileLink(landId, tileId, field, url) {
  if (!_settings.tileLinks) _settings.tileLinks = {};
  const lid = String(landId), tid = String(tileId);
  if (!_settings.tileLinks[lid]) _settings.tileLinks[lid] = {};
  if (!_settings.tileLinks[lid][tid]) _settings.tileLinks[lid][tid] = {};
  url = normalizeLink(url);
  _settings.tileLinks[lid][tid][field] = url || null;
  set(ref(db, `settings/tileLinks/${lid}/${tid}/${field}`), url || null).catch(console.error);
}
function saveTileLinksBulk(landId, tiles, field, urls) {
  if (!_settings.tileLinks) _settings.tileLinks = {};
  const lid = String(landId);
  const current = Object.assign({}, _settings.tileLinks[lid] || {});
  tiles.forEach((tile, i) => {
    const tid = String(tile.id);
    if (!current[tid]) current[tid] = {};
    current[tid] = Object.assign({}, current[tid], { [field]: normalizeLink(urls[i]) || null });
  });
  _settings.tileLinks[lid] = current;
  set(ref(db, `settings/tileLinks/${lid}`), current).catch(console.error);
}
// Links can be entered on two teacher screens: Content Links (settings/tileLinks) and the
// Lesson Schedule table (settings/lessonSchedule). Students' buttons used to read only the
// first, so links typed into Lesson Schedule never reached them. Read both.
function getEffectiveWayground(land, tile) {
  const stored = (getStoredTileLinks(land.id)[String(tile.id)] || {}).wayground;
  const sched  = getLessonScheduleEntry(land.id, tile.id).wayground;
  return normalizeLink(stored || sched || tile.video || '');
}
function getEffectivePear(land, tile) {
  const stored = (getStoredTileLinks(land.id)[String(tile.id)] || {}).pear;
  const sched  = getLessonScheduleEntry(land.id, tile.id).pear;
  if (stored || sched) return normalizeLink(stored || sched);
  const bs = BOSS_SCHEDULE[String(tile.id)];
  return normalizeLink(tile.pearUrl || (bs && (bs.assessmentUrl || bs.pearUrl)) || '');
}
// ── Lesson Schedule ──────────────────────────────────────────────────────────
// Firebase path: settings/lessonSchedule/{landId}/{tileId}
// Fields: releaseDate (YYYY-MM-DD), skillVideo (url), audio (url), recapText (str)
// Wayground + Pear URLs live in tileLinks (existing) and are not duplicated here.
function getLessonScheduleEntry(landId, tileId) {
  return ((_settings.lessonSchedule || {})[String(landId)] || {})[String(tileId)] || {};
}
function saveLessonScheduleField(landId, tileId, field, value) {
  if (!_settings.lessonSchedule) _settings.lessonSchedule = {};
  const lid = String(landId), tid = String(tileId);
  if (!_settings.lessonSchedule[lid]) _settings.lessonSchedule[lid] = {};
  _settings.lessonSchedule[lid][tid] = { ...(_settings.lessonSchedule[lid][tid] || {}), [field]: value || null };
  set(ref(db, `settings/lessonSchedule/${lid}/${tid}/${field}`), value || null).catch(console.error);
}
function getModuleDates(landId) {
  return (_settings.moduleDates || {})[String(landId)] || {};
}
function saveModuleDate(landId, moduleKey, gateBy) {
  if (!_settings.moduleDates) _settings.moduleDates = {};
  const lid = String(landId);
  if (!_settings.moduleDates[lid]) _settings.moduleDates[lid] = {};
  _settings.moduleDates[lid][moduleKey] = gateBy || null;
  set(ref(db, `settings/moduleDates/${lid}/${moduleKey}`), gateBy || null).catch(console.error);
}
// Validate a URL is https before storing.
function isValidHttpsUrl(s) {
  try { const u = new URL(s); return u.protocol === 'https:'; } catch { return false; }
}
// Release-date gate: returns null (no gate), Date in future (locked), or Date in past/now (open).
function getReleaseDate(landId, tileId) {
  const entry = getLessonScheduleEntry(landId, tileId);
  if (!entry.releaseDate) return null;
  return localDateFromYmd(entry.releaseDate);   // local midnight (a bare 'YYYY-MM-DD' parses as UTC → a day early)
}
function isTileLocked(landId, tileId) {
  const date = getLessonScheduleEntry(landId, tileId).releaseDate;
  return !!date && date > schoolDate();
}
// ── Lesson release (teacher-controlled unlocking) — rules in src/lessonRelease.js ──
// settings/lessonRelease/{landId} = { enabled, all: { tileId: true }, classes: { classId: { tileId: bool } } }
function getReleaseCfg(landId) { return releaseConfig(_settings, landId); }
// Release mode on: has this session's Release Date (its own, or one it borrows) arrived?
// Dates are cached per Land and recomputed whenever that Land's saved dates change.
const _effDateCache = new Map();
function _effDates(landId) {
  const land = _landById(landId);
  if (!land) return {};
  const sched = ((_settings && _settings.lessonSchedule) || {})[String(landId)] || {};
  const sig = Object.keys(sched).map(k => `${k}=${(sched[k] || {}).releaseDate || ''}`).join(',');
  const hit = _effDateCache.get(land.id);
  if (hit && hit.sig === sig) return hit.dates;
  const dates = effectiveReleaseDates(land, sched);
  _effDateCache.set(land.id, { sig, dates });
  return dates;
}
function effectiveDateOf(landId, tileId) { return _effDates(landId)[String(tileId)] || ''; }
function dateReleasedFor(landId, tileId) { const d = effectiveDateOf(landId, tileId); return !!d && d <= schoolDate(); }
function saveReleasePlan(landId, plan) {
  if (!_settings) _settings = {};
  if (!_settings.lessonRelease) _settings.lessonRelease = {};
  const lid = String(landId);
  _settings.lessonRelease[lid] = applyPlan(_settings.lessonRelease[lid], plan);
  update(ref(db, `settings/lessonRelease/${lid}`), plan).catch(console.error);   // only the listed children change
}
const _landById = id => LANDS.find(l => l.id === Number(id));
// May this student work on (check off, submit, earn rewards for) the tile? Completed tiles always yes.
// Release mode off → the old release-date rule.
function tileOpenFor(student, landId, tileId) {
  const land = _landById(landId); const tile = land && land.tiles.find(t => t.id === Number(tileId));
  if (!tile) return !isTileLocked(landId, tileId);
  const completed = student ? (getLandPos(student).completed || []) : [];
  return canWorkOn({ cfg: getReleaseCfg(landId), classId: student ? classIdForStudent(student.id) : null, land, tile, completed, dateOpen: !isTileLocked(landId, tileId), dateReleased: dateReleasedFor(landId, tileId) });
}
// Has the session been released (for missed-lesson detection, schedule advance, "move to today")?
// Release mode on → the teacher's release; off → a release date that has passed (old rule).
function tileReleasedFor(student, landId, tileId) {
  const land = _landById(landId); const tile = land && land.tiles.find(t => t.id === Number(tileId));
  const cfg = getReleaseCfg(landId);
  if (isManaged(cfg) && tile && isReleaseTile(land, tile)) return releaseFor(cfg, student ? classIdForStudent(student.id) : null, tileId, dateReleasedFor(landId, tileId)).released;
  return !!getReleaseDate(landId, tileId) && !isTileLocked(landId, tileId);
}
// Called first in every lesson action handler: blocks saving/submitting/rewards on a locked lesson
// (also stops a teacher preview from writing anything).
function lessonActionBlocked(student = STATE.student, land = STATE.lessonLand || LANDS[0], tile = STATE.lessonTile) {
  if (STATE.lessonPreview) return true;
  if (!student || !tile || !land) return false;
  if (tileOpenFor(student, land.id, tile.id)) return false;
  mount();   // shows the locked card
  return true;
}
// Absence helpers ─────────────────────────────────────────────────────────────
// Store: students/${sid}/absences  = { "YYYY-MM-DD": true, ... }
function getStudentAbsences(studentId) {
  return (_overrides[String(studentId)] || {}).absences || {};
}
function setStudentAbsence(studentId, dateStr, present) {
  if (!_overrides[String(studentId)]) _overrides[String(studentId)] = {};
  if (!_overrides[String(studentId)].absences) _overrides[String(studentId)].absences = {};
  if (present) {
    delete _overrides[String(studentId)].absences[dateStr];
    set(ref(db, `students/${studentId}/absences/${dateStr}`), null).catch(console.error);
  } else {
    _overrides[String(studentId)].absences[dateStr] = true;
    set(ref(db, `students/${studentId}/absences/${dateStr}`), true).catch(console.error);
  }
}
// Is the student absent during the release date of this tile?
function isStudentAbsentForTile(studentId, landId, tileId) {
  const dateStr = getLessonScheduleEntry(landId, tileId).releaseDate;
  if (!dateStr) return false;
  return !!getStudentAbsences(studentId)[dateStr];
}
// Is student 2+ sessions behind expected pace?
function isStudentBehindPace(student) {
  const pacing = getPacingSettings();
  if (!pacing || !pacing.startDate || !pacing.targetDate || !pacing.targetCount) return false;
  const start = new Date(pacing.startDate).getTime();
  const target = new Date(pacing.targetDate).getTime();
  const totalMs = target - start;
  if (totalMs <= 0) return false;
  const fraction = Math.max(0, Math.min(1, (Date.now() - start) / totalMs));
  const expected = fraction * Number(pacing.targetCount);
  const actual = countCompletedSessions(student);
  return (expected - actual) >= 2;
}
// Should the catch-up path be offered for this tile?
function showCatchUp(student, landId, tileId) {
  if (!tileOpenFor(student, landId, tileId)) return false;
  const entry = getLessonScheduleEntry(landId, tileId);
  if (!entry.recapText && !entry.skillVideo) return false;
  return isStudentAbsentForTile(student.id, landId, tileId) || isStudentBehindPace(student);
}
// Returns the tileId of the latest released session per the schedule (or null).
// Never goes past the student's period's Today's Lesson (when it is set in this Land): sessions
// released or dated ahead of where the class actually is must not pull students forward.
function getScheduleBasedCurrentTile(land, student = null) {
  const pathOrder = land.pathOrder || [];
  const managed = isManaged(getReleaseCfg(land.id));
  const stopAt = todaysTileInLand(student, land);
  let latest = null;
  for (const tid of pathOrder) {
    const tile = land.tiles.find(t => t.id === tid);
    const released = tileReleasedFor(student, land.id, tid);
    // Release mode: stop at the first session not released for this class (a period hold is never skipped past).
    if (managed && tile && isReleaseTile(land, tile) && !released) break;
    if (released) latest = tid;   // release mode off: same as before (latest past release date)
    if (tid === stopAt) break;    // Today's Lesson is as far as the schedule moves anyone
  }
  return latest;
}
// The student's period's Today's Lesson tile, if it is in this Land's path (else null).
function todaysTileInLand(student, land) {
  if (!student || !land) return null;
  const cid = classIdForStudent(student.id);
  if (cid === null || cid === undefined) return null;
  const cur = getCurrentSessionSettings()[String(cid)];
  if (!cur || Number(cur.landId) !== land.id) return null;
  const tid = Number(cur.tileId);
  return (land.pathOrder || []).includes(tid) ? tid : null;
}
// Returns array of tile IDs that are released but not completed and the student has moved past.
function getMissedTiles(student, land) {
  const pos    = getLandPos(student);
  const order  = land.pathOrder || [];
  const posIdx = order.indexOf(pos.tile);
  const missed = [];
  for (const tid of order) {
    const tIdx = order.indexOf(tid);
    if (tIdx >= posIdx) break; // stop at current tile
    if ((pos.completed || []).includes(tid)) continue;
    if (tileReleasedFor(student, land.id, tid)) missed.push(tid);   // released (date passed, or teacher-released)
  }
  return missed;
}
function isTileMissed(student, land, tileId) {
  return getMissedTiles(student, land).includes(tileId);
}
/* ─── CATCH-UP PILOT: Recap → Example → Your Work → Submit (logic in src/catchUp.js) ─── */
const CU_XP = 3, CU_GOLD = 3; // the existing catch-up reward, granted once per tile
const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
function getAllCatchUpRecords(studentId) { return (_overrides[String(studentId)] || {}).catchUp || {}; }
function getCatchUpRecord(studentId, landId, tileId) { return getAllCatchUpRecords(studentId)[catchUpKey(landId, tileId)] || null; }
// Submitted / sent back / accepted work stays reachable from the map even though the tile is complete.
function hasCatchUpReview(studentId, landId, tileId) {
  const r = getCatchUpRecord(studentId, landId, tileId);
  return !!(r && ['submitted', 'returned', 'accepted'].includes(r.status));
}
function storeCatchUpRecord(studentId, landId, tileId, rec) {
  const sid = String(studentId), key = catchUpKey(landId, tileId);
  if (!_overrides[sid]) _overrides[sid] = {};
  const prev = (_overrides[sid].catchUp || {})[key] || {};
  _overrides[sid].catchUp = Object.assign({}, _overrides[sid].catchUp || {}, { [key]: { ...rec, rewardGrantedAt: prev.rewardGrantedAt || rec.rewardGrantedAt || null } });
  const out = {};
  for (const [k, v] of Object.entries(rec)) if (k !== 'rewardGrantedAt') out[k] = v === undefined ? null : v; // reward marker is written only by its transaction
  update(ref(db, `students/${sid}/catchUp/${key}`), out).catch(console.error);
}
// Same completion steps as the existing catch-up button, minus the reward (granted separately, once).
function completeCatchUpTile(student, land, tile) {
  const pos = getLandPos(student);
  recordCompletionMode(student.id, tile.id, 'catchUp');
  saveTaskCheck(student.id, tile.id, 'outcomeRecorded', 0, true);
  saveTaskCheck(student.id, tile.id, 'outcomeFail', 0, false);
  saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });
  saveTileCompletion(student.id, tile.id, STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null);
  updateBossStateOnTileComplete(student, tile.id, land, { awaitingReview: true });
}
// XP/Gold at most once per tile, even across tabs/devices: a transaction claims the reward marker first.
async function grantCatchUpRewardOnce(student, land, tile) {
  const sid = String(student.id), key = catchUpKey(land.id, tile.id), now = new Date().toISOString();
  try {
    const tx = await runTransaction(ref(db, `students/${sid}/catchUp/${key}/rewardGrantedAt`), cur => (cur ? undefined : now));
    if (!tx || !tx.committed) return false;
  } catch (e) { console.error(e); return false; }
  const rec = getCatchUpRecord(sid, land.id, tile.id);
  if (rec) rec.rewardGrantedAt = now;
  const lvl = awardXP(student, CU_XP);
  awardGold(student, CU_GOLD);
  logActivity(sid, '📚', `Catch-up reward: ${tile.name} (+${CU_XP} XP, +${CU_GOLD} 🪙)`);
  if (lvl.levelsGained > 0) logActivity(sid, '⬆️', `Reached Level ${lvl.newLevel}!`);
  showXPCelebration(CU_XP, lvl.levelsGained, lvl.newLevel, () => showGoldToast(CU_GOLD, () => mount()));
  return true;
}
// Teacher accepted (= completion confirmed): apply the held-back ENCOUNTER medal — the plain "🏅 Medal"
// every student gets for completing all of a boss's encounter sessions. It is NOT a mastery result:
// Bronze/Silver/Gold come only from the teacher's demonstration count and the Mastery Seal only from
// Judgment Hall; neither is read or written here. Never downgrades anything.
function applyAcceptedCatchUpBoss(student, land, tileId) {
  if (!land || !land.standardBosses) return;
  const sid = String(student.id);
  Object.entries(land.standardBosses).forEach(([bk, boss]) => {
    if (boss.sessions[boss.sessions.length - 1] !== tileId) return;
    const cur = getStdBossState(sid, bk);
    if (cur.medalAwaitingReview !== tileId) return;
    if (['mastery_available', 'mastery_requested', 'defeated'].includes(cur.status)) { setStdBossState(sid, bk, { ...cur, medalAwaitingReview: null }); return; }
    setStdBossState(sid, bk, { ...cur, status: 'mastery_available', medalAwarded: true, medalAt: new Date().toISOString(), medalAwaitingReview: null });
    logActivity(sid, '🏅', `Medal earned after teacher review: ${bk}`);
  });
}
// Practice answers live only in the page (STATE.cu3), never in the database.
// result = the last graded attempt in this visit, used to show feedback.
function cu3State(land, tile) {
  const key = catchUpKey(land.id, tile.id);
  if (!STATE.cu3 || STATE.cu3.key !== key || STATE.cu3.openedAt !== STATE.lessonOpenedAt) STATE.cu3 = { key, openedAt: STATE.lessonOpenedAt, answers: {}, result: null, step: null, q: 0, showResult: false };
  return STATE.cu3;
}
function runCatchUpAction(student, land, tile, action, opts = {}) {
  if (['grade', 'openPear', 'reportPear'].includes(action) && lessonActionBlocked(student, land, tile)) return { ok: false, reason: 'locked-by-release', effects: {} };
  const res = applyCatchUp(getCatchUpRecord(student.id, land.id, tile.id), action,
    { content: sessionContent(land.id, tile.id), legacy: getTaskProgress(student.id, tile.id), pearUrl: getEffectivePear(land, tile), ...opts });
  if (!res.ok) return res;
  storeCatchUpRecord(student.id, land.id, tile.id, res.rec);
  const fx = res.effects;
  if (fx.completeTile) completeCatchUpTile(student, land, tile);
  if (fx.grantReward) grantCatchUpRewardOnce(student, land, tile);
  if (fx.completeTile) queueChestEarned(earnQuestChest(student, land, tile, { source: 'catchUp', base: { xp: CU_XP, gold: CU_GOLD } }));
  if (fx.acceptedReview) applyAcceptedCatchUpBoss(student, land, tile.id);
  const label = sessionLabel(tile).split(' · ')[0];
  if (action === 'grade') logActivity(student.id, res.grade.passed ? '✅' : '📝',
    res.grade.passed ? `${label} catch-up practice passed: ${res.grade.correctCount} of ${res.grade.total} correct — Pear exit ticket next`
                     : `${label} catch-up practice: ${res.grade.correctCount} of ${res.grade.total} correct — not passed yet (needs ${res.grade.passMin})`);
  if (action === 'reportPear') logActivity(student.id, '📝', `${label} catch-up: reported submitting the Pear exit ticket (not verified yet)`);
  if (action === 'accept') logActivity(student.id, '✅', `${label} catch-up: Pear exit ticket verified by teacher`);
  if (action === 'sendBack') logActivity(student.id, '↩️', `Catch-up sent back: ${label} — ${res.rec.returnNote}`);
  return res;
}
// Re-render the lesson screen without losing the student's place: the .ls-screen overlay is the
// element that scrolls (not the window), and the card's fade-in should not replay.
function mountKeepingScroll() {
  const prev = document.querySelector('.ls-screen');
  const top = prev ? prev.scrollTop : 0;
  mount();
  const next = document.querySelector('.ls-screen');
  if (!next) return;
  next.querySelectorAll('.enter').forEach(e => e.classList.remove('enter'));
  next.scrollTop = top;
}
function renderCatchUpPilot(student, land, tile) {
  const c = sessionContent(land.id, tile.id);
  const rec = getCatchUpRecord(student.id, land.id, tile.id) || {};
  const st = cu3State(land, tile);
  const pearUrl = getEffectivePear(land, tile);
  const v = catchUpView(rec, { legacy: getTaskProgress(student.id, tile.id), pearUrl });
  const res = st.result;                               // the try graded in this visit, for feedback
  const answeredAll = gradePractice(c, st.answers).answeredAll;
  const passMin = passMinOf(c), total = practiceParts(c).length;
  const sess = sessionLabel(tile).split(' · ')[0];
  const teacher = getClassTeacherName(student);
  const chip = { verified:'cu2-chip-acc', reported:'cu2-chip-sub', pear:'cu2-chip-prog', practice: v.tries ? 'cu2-chip-prog' : 'cu2-chip-new' }[v.stage];
  const header = `<div class="cu2-hdr">
      <div class="cu2-title">📚 Catch up — ${escHtml(sess)}<span class="cu2-skill">${escHtml(c.skill)} · ${escHtml(c.standard)}</span></div>
      <span class="cu2-chip ${chip}">${escHtml(v.label)}</span>
    </div>`;
  const resultItems = r => `<ul class="cu3-results">${c.questions.flatMap(q => q.parts.map(p => {
      const g = r.items.find(i => i.id === p.id) || {};
      return `<li class="${g.correct ? 'cu3-ok' : 'cu3-no'}"><b>${g.correct ? '✓' : '✗'} ${escHtml(q.title)}${p.label ? ' ' + p.label : ''}:</b> ${escHtml(g.feedback)}</li>`;
    })).join('')}</ul>`;

  // Finished (reported or verified): one short card
  if (v.stage === 'reported' || v.stage === 'verified') {
    const score = v.passAttempt ? `Practice: ${v.passAttempt.correct} of ${v.passAttempt.total}. ` : '';
    return `<div class="cu2" id="cu2">${header}
      ${v.stage === 'verified'
        ? `<div class="cu2-status cu2-status-acc"><b>✅ All done!</b><p>${score}${teacher} checked your Pear exit ticket. Your ${escHtml(sess)} catch-up is complete.</p></div>`
        : `<div class="cu2-status cu2-status-sub"><b>✅ Catch-up complete — exit ticket reported</b><p>${score}Your tile is complete. ${teacher} will check your Pear exit ticket.</p></div>`}
    </div>`;
  }

  // ── Three steps, one at a time: 1 Review → 2 Practice (one question per screen) → 3 Pear exit ticket.
  // Which step shows is page-only (STATE.cu3.step); progress itself still comes from the saved record.
  const reviews = reviewsOf(c);
  const reviewHtml = r => { const e = r.example;
    return `<div class="cu5-review">
      ${r.title ? `<h4 class="cu5-review-h">${escHtml(r.title)}</h4>` : ''}
      ${r.explain.map(t => `<p class="cu2-recap">${escHtml(t)}</p>`).join('')}
      <ol class="cu3-steps">${r.steps.map(t => `<li>${escHtml(t)}</li>`).join('')}</ol>
      <div class="cu3-sub-h">Worked example: ${escHtml(e.label)}${e.source ? ` <span class="cu3-sub">${escHtml(e.source)}</span>` : ''}</div>
      <div class="cu3-read"><div class="cu3-read-h">Read</div><p>${escHtml(e.reading)}</p></div>
      ${e.walk.map((w, i) => `<div class="cu3-ex"><span class="cu3-exn">${i + 1}</span><div><b>${escHtml(w.h)}:</b>${w.list ? `<ul>${w.list.map(t => `<li>${escHtml(t)}</li>`).join('')}</ul>` : ` ${escHtml(w.text)}`}</div></div>`).join('')}
      <div class="cu3-ex"><span class="cu3-exn">${e.walk.length + 1}</span><div class="cu2-gist"><div class="cu2-gist-lbl">${escHtml(e.answer.label)}</div>${escHtml(e.answer.text)}</div></div>
      ${e.note ? `<p class="cu3-hint">${escHtml(e.note)}</p>` : ''}
    </div>`; };
  const step = st.step === 'review' ? 'review'
    : v.practicePassed ? 'pear'
    : (st.step === 'practice' || (st.step == null && v.tries > 0)) ? 'practice' : 'review';
  const stepper = (() => {
    const items = [['review', 'Review'], ['practice', 'Practice'], ['pear', 'Exit Ticket']];
    const done = { review: step !== 'review' || v.practicePassed || v.tries > 0, practice: v.practicePassed, pear: false };
    return `<ol class="cu6-steps" aria-label="Catch-up steps">${items.map(([k, lbl], i) => {
      // Only Step 3 is ever locked (until practice is passed); the student can always go back to Review/Practice.
      const cls = k === step ? 'cu6-now' : done[k] ? 'cu6-done' : (k === 'pear' && !v.practicePassed) ? 'cu6-locked' : '';
      const dot = cls === 'cu6-done' ? '✓' : cls === 'cu6-locked' ? '🔒' : String(i + 1);
      return `<li class="cu6-step ${cls}"${k === step ? ' aria-current="step"' : ''}><span class="cu6-dot">${dot}</span><span class="cu6-lbl">Step ${i + 1}<br><b>${lbl}</b></span></li>`;
    }).join('<li class="cu6-line" aria-hidden="true"></li>')}</ol>`;
  })();

  let body;
  if (step === 'review') {
    body = `<section class="cu6-card" id="cu6-review">
      <h3 class="cu6-h">${reviews.length > 1 ? 'Review the Skills' : 'Review the Skill'}</h3>
      ${reviews.map(reviewHtml).join('')}
      <button class="cu2-btn cu6-next" data-cu6-go="${v.practicePassed ? 'pear' : 'practice'}">${v.practicePassed ? 'Back to my exit ticket →' : 'I’m ready to practice →'}</button>
    </section>`;
  } else if (step === 'practice') {
    const qs = c.questions;
    const qi = Math.min(Math.max(0, st.q || 0), qs.length - 1);
    const wrongIds = new Set(res && !res.passed ? res.items.filter(i => !i.correct).map(i => i.id) : []);
    const qAnswered = q => q.parts.every(p => Number.isInteger(st.answers[p.id]));
    const qWrong = q => q.parts.some(p => wrongIds.has(p.id));
    const dots = `<div class="cu6-qnav" role="group" aria-label="Questions">${qs.map((q, i) =>
      `<button type="button" class="cu6-qdot${i === qi && !st.showResult ? ' cu6-qdot-now' : ''}${qAnswered(q) ? ' cu6-qdot-done' : ''}${qWrong(q) ? ' cu6-qdot-wrong' : ''}" data-cu6-q="${i}" aria-label="Question ${i + 1}${qAnswered(q) ? ', answered' : ''}">${i + 1}</button>`).join('')}</div>`;
    if (res && !res.passed && st.showResult) {
      const firstMissed = Math.max(0, qs.findIndex(qWrong));
      body = `<section class="cu6-card" id="cu6-result">
        <h3 class="cu6-h">Not yet — almost there!</h3>
        <div class="cu2-status cu2-status-ret" role="status"><b>You got ${res.correctCount} of ${res.total} correct. You need ${passMin} to pass.</b>
          <p>Read the hints, reread the short readings, change your answers, and submit again. There is no penalty for trying again.</p>
          <ul class="cu3-results">${res.items.filter(i => !i.correct).map(i => {
            const q = qs.find(q => q.parts.some(p => p.id === i.id)); const p = q.parts.find(p => p.id === i.id);
            return `<li class="cu3-no"><b>✗ ${escHtml(q.title)}${p.label ? ' ' + p.label : ''}:</b> ${escHtml(i.feedback)}</li>`;
          }).join('')}</ul></div>
        ${dots}
        <button class="cu2-btn cu6-next" data-cu6-q="${firstMissed}">Fix my answers →</button>
      </section>`;
    } else {
      const q = qs[qi];
      const part = p => {
        const pick = st.answers[p.id];
        return `<fieldset class="cu3-part${wrongIds.has(p.id) ? ' cu3-part-wrong' : ''}">
          <legend class="cu3-prompt">${p.label ? `<span class="cu3-partlbl">${p.label}</span> ` : ''}${escHtml(p.prompt)}</legend>
          <div class="cu2-opts">${p.choices.map((ch, i) => `<button type="button" class="cu2-opt${pick === i ? ' cu3-opt-picked' : ''}" data-cu3-part="${p.id}" data-cu3-choice="${i}" aria-pressed="${pick === i}">
              <span class="cu2-opt-letter">${'ABCD'[i]}</span><span>${escHtml(ch.text)}</span></button>`).join('')}</div>
        </fieldset>`;
      };
      const last = qi === qs.length - 1;
      body = `<section class="cu6-card" id="cu6-practice">
        <div class="cu6-prachead"><h3 class="cu6-h">Practice</h3><span class="cu6-goal">Get ${passMin} of ${total} right</span></div>
        ${res && res.passed ? `<div class="cu2-status cu2-status-acc" role="status"><b>Preview: ${res.correctCount} of ${res.total} correct — this would pass.</b></div>`
          : v.tries ? `<p class="cu2-resume">Last try: ${v.last.correct} of ${v.last.total}. You need ${passMin} of ${total} to pass.</p>` : ''}
        ${dots}
        <div class="cu3-q" data-cu6-qi="${qi}">
          <div class="cu3-qtitle">Question ${qi + 1} of ${qs.length}${q.partAB ? ' <span class="cu3-sub">(Part A and Part B)</span>' : ''}</div>
          <div class="cu3-read"><div class="cu3-read-h">Read: ${escHtml(q.readingTitle)}</div><p>${escHtml(q.reading)}</p></div>
          ${q.parts.map(part).join('')}
        </div>
        <div class="cu6-nav">
          ${qi > 0 ? `<button type="button" class="cu2-btn cu6-back" data-cu6-q="${qi - 1}">← Back</button>` : `<button type="button" class="cu2-btn cu6-back" data-cu6-go="review">← Review</button>`}
          ${last ? `<button class="cu2-btn cu2-submit" data-cu2="grade" ${answeredAll ? '' : 'disabled'}>📬 Submit my answers</button>`
                 : `<button type="button" class="cu2-btn cu6-next" data-cu6-q="${qi + 1}">Next →</button>`}
        </div>
        <p class="cu3-hint cu3-need-all" data-ready="All answered — press Submit when you’re ready." data-need="Answer all ${total} ${c.questions.length === total ? 'questions' : 'parts'} to submit.">${answeredAll ? 'All answered — press Submit when you’re ready.' : `Answer all ${total} ${c.questions.length === total ? 'questions' : 'parts'} to submit.`}</p>
      </section>`;
    }
  } else {
    // Step 3 · Pear exit ticket (same rules and buttons as before)
    let pearBody;
    if (!v.pear.available) {
      pearBody = `<div class="cu2-status cu2-status-ret"><b>Your Pear exit ticket link isn’t ready yet.</b>
        <p>Tell ${teacher} that the ${escHtml(sess)} exit ticket link is missing. Your practice score is saved.</p></div>`;
    } else {
      pearBody = `${v.status === 'returned' ? `<div class="cu2-status cu2-status-ret"><b>↩ ${teacher} sent this back</b><p class="cu2-note">“${escHtml(v.returnNote)}”</p></div>` : ''}
        <p class="cu4-must"><b>This exit ticket is required.</b> Even when you’re making up a missed day, you take the same Pear exit ticket as your class.</p>
        <a class="cu4-pear" href="${pearUrl}" target="_blank" rel="noopener noreferrer" data-cu4-open="pear">📝 Open my ${escHtml(sess)} Pear exit ticket</a>
        <p class="cu3-hint">${v.pear.opened ? 'Opened. Finish it in Pear and press Submit there, then come back here.' : 'It opens in a new tab. Finish it there, then come back here.'}</p>
        <button class="cu2-btn cu2-confirm" data-cu2="reportPear" ${v.canReport ? '' : 'disabled'}>✅ I've Submitted My Exit Ticket</button>
        <p class="cu3-hint">${v.pear.opened ? 'Press it only after you submit in Pear.' : 'Open your exit ticket first.'}</p>
        <p class="cu2-fine">The Realm can’t see Pear, so ${teacher} will check your exit ticket there.</p>`;
    }
    const passNote = res && res.passed
      ? `<div class="cu2-status cu2-status-acc cu6-win" role="status"><b>🎉 You got ${res.correctCount} of ${res.total} correct — you passed!</b><details class="cu6-details"><summary>See your answers</summary>${resultItems(res)}</details></div>`
      : `<p class="cu6-passed">✓ Practice passed${v.passAttempt ? `: ${v.passAttempt.correct} of ${v.passAttempt.total} correct` : ''}</p>`;
    body = `<section class="cu6-card cu4-active" id="cu6-pear">
      <h3 class="cu6-h">Complete Your Pear Exit Ticket</h3>
      ${passNote}
      ${pearBody}
      <button type="button" class="cu6-link" data-cu6-go="review">↺ Look back at the review</button>
    </section>`;
  }

  return `<div class="cu2 cu3 cu6" id="cu2">${header}${stepper}${body}</div>`;
}
// Auto-advance student to the schedule-based current tile (silently on map open).
// Only advances forward, never back. Writes to Firebase.
function autoAdvanceBySchedule(student, land) {
  const scheduleTile = getScheduleBasedCurrentTile(land, student);
  if (!scheduleTile) return false;
  const pos    = getLandPos(student);
  const order  = land.pathOrder || [];
  const schedIdx = order.indexOf(scheduleTile);
  const posIdx   = order.indexOf(pos.tile);
  if (schedIdx <= posIdx) return false; // already at or ahead of schedule
  // Jump student to the schedule tile without marking skipped tiles completed
  saveStudentOverride(student.id, { currentTile: scheduleTile });
  if (!_overrides[String(student.id)]) _overrides[String(student.id)] = {};
  _overrides[String(student.id)].currentTile = scheduleTile;
  logActivity(student.id, '📅', `Auto-advanced to ${land.tiles.find(t=>t.id===scheduleTile)?.name || scheduleTile} by schedule`);
  return true;
}
// Missed sessions count before a given gate tile (by pathOrder index)
function missedCountBeforeGate(student, land, gateTileId) {
  const order   = land.pathOrder || [];
  const gateIdx = order.indexOf(gateTileId);
  if (gateIdx < 0) return 0;
  const pos = getLandPos(student);
  return order.slice(0, gateIdx).filter(tid => !(pos.completed || []).includes(tid) && tileReleasedFor(student, land.id, tid)).length;
}
// Record how a session was completed ('full' | 'catchUp')
function recordCompletionMode(studentId, tileId, mode) {
  const tid = String(tileId);
  if (!_overrides[String(studentId)]) _overrides[String(studentId)] = {};
  if (!_overrides[String(studentId)].completionMode) _overrides[String(studentId)].completionMode = {};
  _overrides[String(studentId)].completionMode[tid] = mode;
  set(ref(db, `students/${studentId}/completionMode/${tid}`), mode).catch(console.error);
}
function savePacingSettings(startDate, targetDate, targetCount) {
  if (!_settings) _settings = {};
  _settings.pacing = { startDate, targetDate, targetCount: Number(targetCount) };
  set(ref(db, 'settings/pacing'), _settings.pacing).catch(console.error);
}
function countCompletedSessions(student) {
  const ov = _overrides[String(student.id)] || {};
  const ts = ov.taskTimestamps || {};
  const lessonIds = new Set();
  for (const land of LANDS) {
    for (const tile of land.tiles) {
      if (tile.type === 'lesson') lessonIds.add(String(tile.id));
    }
  }
  return Object.keys(ts).filter(tid => lessonIds.has(tid) && ts[tid] && ts[tid].completedAt).length;
}
function calcPacedSP(student) {
  const pacing = getPacingSettings();
  if (!pacing || !pacing.startDate || !pacing.targetDate || !pacing.targetCount) return null;
  const start = new Date(pacing.startDate).getTime();
  const target = new Date(pacing.targetDate).getTime();
  const now = Date.now();
  const totalMs = target - start;
  if (totalMs <= 0) return null;
  const fraction = Math.max(0, Math.min(1, (now - start) / totalMs));
  const expected = fraction * Number(pacing.targetCount);
  if (expected <= 0) return 10;
  const actual = countCompletedSessions(student);
  return Math.max(1, Math.min(10, Math.round((actual / expected) * 10)));
}
function getEffectiveSP(student) {
  const pacing = getPacingSettings();
  if (pacing) {
    const ov = _overrides[String(student.id)] || {};
    if (ov.spOverrideAt) {
      const age = Date.now() - new Date(ov.spOverrideAt).getTime();
      if (age < 24 * 60 * 60 * 1000) return getMergedStudent(student).sp;
    }
    const paced = calcPacedSP(student);
    if (paced !== null) return paced;
  }
  return getMergedStudent(student).sp;
}
function useHealthPotion(student) {
  return useStatPotion(student, 'health_potion', 'hp', 2);
}
function useStatPotion(student, itemKey, stat, amount) {
  const s = getMergedStudent(student);
  const items = [...(s.items || [])];
  const idx = items.indexOf(itemKey);
  if (idx === -1) return false;
  items.splice(idx, 1);
  const newVal = Math.min(10, (s[stat] || 0) + amount);
  saveStudentOverride(student.id, { items, [stat]: newVal });
  return true;
}
function getEquipped(student) {
  return (_overrides[String(student.id)] || {}).equipped || {};
}
function equipItem(student, itemKey) {
  const eq = Object.assign({}, getEquipped(student), { [itemKey]: true });
  saveStudentOverride(student.id, { equipped: eq });
}
function unequipItem(student, itemKey) {
  const eq = Object.assign({}, getEquipped(student));
  delete eq[itemKey];
  saveStudentOverride(student.id, { equipped: Object.keys(eq).length ? eq : null });
}
function getActiveSideQuests(student) {
  const ov = _overrides[String(student.id)] || {};
  return ov.sideQuests || {};
}
function acceptSideQuest(studentId, tileId, type, questIdx, landId = null) {
  const sid = String(studentId);
  const ov = _overrides[sid] || {};
  const sq = Object.assign({}, ov.sideQuests || {});
  sq[`${tileId}_${type}`] = { questIdx, tileId, landId, type, acceptedAt: new Date().toISOString() };
  saveStudentOverride(sid, { sideQuests: sq });
}
function completeSideQuest(student, key) {
  const sid = String(student.id);
  const ov = _overrides[sid] || {};
  const sq = Object.assign({}, ov.sideQuests || {});
  const entry = sq[key];
  if (!entry) return;
  const quest = entry.type === 'collab'
    ? resolveCollabQuest(entry.tileId, findTileById(entry.tileId))
    : entry.type === 'homework'
    ? { title: '📚 Weekly Homework', xp: 20 }
    : { title: 'Art Quest', xp: 10 };
  delete sq[key];
  const history = [...(ov.completedQuests || []), {
    key, title: quest.title, type: entry.type, xp: quest.xp, landId: entry.landId || null, completedAt: new Date().toISOString()
  }].slice(-20);
  saveStudentOverride(sid, { sideQuests: Object.keys(sq).length ? sq : null, completedQuests: history });
  logActivity(sid, '✨', `Completed quest: ${quest.title} (+${quest.xp} XP)`);
  const { levelsGained, newLevel } = awardXP(student, quest.xp);
  if (levelsGained > 0) logActivity(sid, '⬆️', `Reached Level ${newLevel}!`);
  // Rare drop for side quest completion (homework quests have no land — skip drop)
  const _sqLand = entry.type === 'homework' ? null
    : entry.landId ? LANDS.find(l => l.id === entry.landId) || findLandByTileId(entry.tileId)
    : findLandByTileId(entry.tileId);
  if (_sqLand) {
    const _doSQLoot = () => awardFromPool(student, _sqLand.name, 'rare');
    if (!tryMysteryDrop(student, 'side_quest', _doSQLoot)) _doSQLoot();
  }
  if (Math.random() < 0.5) awardSeasonalBadge(student);
  showXPCelebration(quest.xp, levelsGained, newLevel, () => mount());
}
// ── House system (replaces guild system) ──────────────────────────────────────
// Legacy guild keys map to new house keys; existing student `guild` field is
// preserved as-is — we only READ it here to derive a house on first transition.
const GUILD_TO_HOUSE = { ember:'altruismo', tide:'amistad', thorn:'rêveur', storm:'isibindi' };

function getStudentHouse(ov) {
  if (ov.house && ov.houseConfirmed) return ov.house;
  return null;
}
function getHouseData(houseKey) {
  const houses = CLASS_DATA && CLASS_DATA.houses;
  return (houses && houses[houseKey]) || null;
}

function getHouseCounts() {
  const houses = CLASS_DATA && CLASS_DATA.houses ? CLASS_DATA.houses : {};
  const counts = {};
  Object.keys(houses).forEach(k => { counts[k] = 0; });
  if (!CLASS_DATA) return counts;
  const ov = getOverrides();
  for (const period of CLASS_DATA.periods) {
    for (const student of period.students) {
      const sOv = ov.students[String(student.id)] || {};
      const h = getStudentHouse(sOv);
      if (h && counts[h] !== undefined) counts[h]++;
    }
  }
  return counts;
}
// Kept for backward-compat call sites; always returns house counts now
function getGuildCounts() { return getHouseCounts(); }

function assignHouse(studentId) {
  const counts = getHouseCounts();
  const keys = Object.keys(counts);
  if (!keys.length) return null;
  const min = Math.min(...keys.map(k => counts[k]));
  const tied = keys.filter(k => counts[k] === min);
  const chosen = tied[Math.floor(Math.random() * tied.length)];
  saveStudentOverride(studentId, { house: chosen });
  unlockCosmeticsForGuild(studentId, chosen);
  return chosen;
}
// Kept for backward-compat call sites
function assignGuild(studentId) { return assignHouse(studentId); }

const HOUSE_BLURBS = {
  altruismo: "Altruismo rises by lifting others. They are the first to offer a hand and the last to give up on a teammate. To wear their crest is to carry the belief that your strength belongs to everyone around you.",
  amistad:   "Amistad always comes back. They are the loyal ones — steady through every setback, true through every trial. To wear their crest is to carry the quiet certainty that friendship is the greatest power in the Realm.",
  'rêveur':  "Rêveur dares to imagine what isn't yet real. They are the disciplined dreamers — gritty enough to do the work, bold enough to believe in the vision. To wear their crest is to carry a dream that refuses to die.",
  isibindi:  "Isibindi means courage, and they carry that name into every room. They are the bold ones — adaptable, unafraid, always three steps ahead. To wear their crest is to carry the wind at your back and the daring to use it.",
};
// Backward compat
const GUILD_BLURBS = HOUSE_BLURBS;

// "Choose Your House" flow buttons — used on the Starting Grounds map (tile 3) and on the hub.
function bindHouseSelection() {
  const $ = id => document.getElementById(id);
  // House selection — intro → select
  $("guild-intro-btn") && $("guild-intro-btn").addEventListener("click", () => {
    STATE.sg0GuildReveal = "select";
    mount();
  });
  // House selection — pick a house card → confirm
  document.querySelectorAll("[data-house-pick]").forEach(card => {
    card.addEventListener("click", () => {
      STATE.sg0SelectedHouse = card.dataset.housePick;
      STATE.sg0GuildReveal = "confirm";
      mount();
    });
  });
  // House confirm — back → select
  $("guild-back-btn") && $("guild-back-btn").addEventListener("click", () => {
    STATE.sg0GuildReveal = "select";
    mount();
  });
  // House confirm — confirmed → save + celebration
  $("guild-confirm-btn") && $("guild-confirm-btn").addEventListener("click", () => {
    const chosen = STATE.sg0SelectedHouse;
    if (!chosen) return;
    saveStudentOverride(STATE.student.id, { house: chosen, houseConfirmed: true });
    unlockCosmeticsForGuild(STATE.student.id, chosen);
    STATE.sg0GuildReveal = "chosen";
    mount();
  });
  // House reveal — continue button advances tile 3
  $("guild-continue-btn") && $("guild-continue-btn").addEventListener("click", () => {
    const tile = STATE.sg0Tile;
    if (tile) advanceSg0Tile(STATE.student, tile.id);
    STATE.sg0GuildReveal = null;
    STATE.sg0SelectedHouse = null;
    STATE.sg0Tile = null;
    mount();
  });
}
// Students past the Starting Grounds who never confirmed a house (e.g. everyone who started
// before houses existed) can't reach tile 3 again, so the hub shows the same flow.
function needsHouseOnHub(student) {
  if (!student || !(CLASS_DATA && CLASS_DATA.houses)) return false;
  const ov = _overrides[String(student.id)] || {};
  return !ov.houseConfirmed && getLandPos(student).land >= 1;
}

function renderGuildReveal() {
  const step = STATE.sg0GuildReveal;
  const houses = CLASS_DATA && CLASS_DATA.houses;
  if (!houses) return "";

  if (step === "intro") {
    return `<div class="guild-reveal-overlay" id="guild-intro-overlay">
      <div class="guild-reveal-inner guild-intro-inner">
        <div class="guild-intro-modal">
          <div class="guild-intro-header">🏫 Choose Your House</div>
          <div class="guild-intro-body">
            <p>Your school has four Houses: Altruismo, Amistad, Rêveur, and Isibindi. In the Realm, your House is your team — the community that stands with you through every challenge.</p>
            <p>Select the House you've been placed in at school. Once you confirm, your choice is saved. If there's a mistake, ask your teacher to fix it.</p>
          </div>
          <div class="guild-intro-footer">
            <button class="btn btn-gold" id="guild-intro-btn">Choose My House →</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  if (step === "select") {
    const cards = Object.entries(houses).map(([k, h]) =>
      `<button class="house-select-card" data-house-pick="${k}" style="border-color:${h.color}44">
        <img class="house-select-crest" src="${h.crest}" alt="${h.name}" onerror="this.style.display='none'"/>
        <div class="house-select-name" style="color:${h.color}">${h.name}</div>
        <div class="house-select-motto">${h.motto}</div>
      </button>`
    ).join("");
    return `<div class="guild-reveal-overlay">
      <div class="guild-reveal-inner guild-intro-inner">
        <div class="guild-intro-modal">
          <div class="guild-intro-header" style="margin-bottom:16px">Which House are you in?</div>
          <div class="house-select-grid">${cards}</div>
        </div>
      </div>
    </div>`;
  }

  const selectedKey = STATE.sg0SelectedHouse;
  const selectedHouse = selectedKey && houses[selectedKey];

  if (step === "confirm" && selectedHouse) {
    const blurb = HOUSE_BLURBS[selectedHouse.name.toLowerCase()] || HOUSE_BLURBS[selectedKey] || "";
    return `<div class="guild-reveal-overlay">
      <div class="guild-reveal-inner guild-intro-inner">
        <div class="guild-intro-modal" style="max-width:420px">
          <div class="guild-intro-header" style="color:${selectedHouse.color};margin-bottom:8px">${selectedHouse.name}</div>
          <img src="${selectedHouse.crest}" alt="${selectedHouse.name}" width="80" height="80" style="display:block;margin:0 auto 10px;object-fit:contain" onerror="this.style.display='none'"/>
          <div style="font-size:13px;font-style:italic;color:rgba(0,0,0,.55);margin-bottom:10px;text-align:center">"${selectedHouse.motto}"</div>
          ${blurb ? `<div style="font-size:12px;color:rgba(0,0,0,.5);line-height:1.6;margin-bottom:16px;text-align:center">${blurb}</div>` : ''}
          <div style="font-size:13px;font-weight:700;color:rgba(0,0,0,.7);text-align:center;margin-bottom:16px">Is this your House?</div>
          <div class="guild-confirm-row">
            <button class="guild-back-btn" id="guild-back-btn" style="color:rgba(0,0,0,.55);border-color:rgba(0,0,0,.2)">← Change</button>
            <button class="btn btn-gold" id="guild-confirm-btn">Yes, I'm in ${selectedHouse.name} →</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  if (step === "chosen" && selectedHouse) {
    const blurb = HOUSE_BLURBS[selectedHouse.name.toLowerCase()] || HOUSE_BLURBS[selectedKey] || "";
    return `<div class="guild-reveal-overlay">
      <div class="guild-color-flash" style="background:${selectedHouse.color}"></div>
      <div class="guild-reveal-inner">
        <div class="guild-chosen-eyebrow">WELCOME TO</div>
        <img class="guild-chosen-crest" src="${selectedHouse.crest}" alt="${selectedHouse.name}" width="170" height="170"
          style="--gc:${selectedHouse.color}"
          onerror="this.style.fontSize='80px';this.style.lineHeight='1'"/>
        <div class="guild-chosen-name" style="color:${selectedHouse.color}">${selectedHouse.name.toUpperCase()}</div>
        <div class="guild-chosen-motto">"${selectedHouse.motto}"</div>
        ${blurb ? `<div class="guild-chosen-blurb">${blurb}</div>` : ''}
        <button class="guild-continue-btn" id="guild-continue-btn"
          style="background:${selectedHouse.color};color:#fff;animation-delay:.9s">Begin Your Journey →</button>
      </div>
    </div>`;
  }
  return "";
}

function resetStudentFull(studentId) {
  const sid = String(studentId);
  // Firebase strips null and [] when writing, so we rely on _isReset:true as a
  // sentinel that getMergedStudent and getLandPos use to restore those defaults.
  const resetData = {
    _isReset: true,
    _resetVersion: Date.now(),
    currentLand: null, completedTiles: [], completedLand0: false,
    hp: 10, mp: 10, sp: 10, xp: 0, xpNext: 50, level: 1,
    taskProgress: {}, taskTimestamps: {},
    bosses: [], items: [], companions: [],
    title: null, activeCompanion: null,
    guild: null,
  };
  _overrides[sid] = { ...resetData, claimed: true };
  delete _activityLog[sid];
  set(ref(db, `students/${sid}`), { ...resetData, claimed: true }).catch(console.error);
  set(ref(db, `activityLog/${sid}`), null).catch(console.error);
  clearHelpFlag(studentId);
}
function getMergedStudent(base) {
  const ov = _overrides[String(base.id)] || {};
  const merged = Object.assign({}, STUDENT_DEFAULTS, ov);
  if (ov._isReset) {
    if (!('currentLand' in ov))      merged.currentLand      = null;
    if (!('guild' in ov))            merged.guild            = null;
    if (!('house' in ov))            merged.house            = null;
    if (!('title' in ov))            merged.title            = null;
    if (!('activeCompanion' in ov))  merged.activeCompanion  = null;
    if (!('bosses' in ov))           merged.bosses           = [];
    if (!('items' in ov))            merged.items            = [];
    if (!('companions' in ov))       merged.companions       = [];
    if (!('completedTiles' in ov))   merged.completedTiles   = [];
  }
  merged.id      = base.id;
  merged.number  = base.id;
  merged.displayName = merged.characterName || `#${base.id}`;
  return merged;
}
function getCharName(student) {
  return (getMergedStudent(student).characterName) || student.displayName;
}
function getAllClaimedNames() {
  return new Set(Object.values(_overrides).map(ov => ov.characterName).filter(Boolean));
}
function randName()    { return NAMES[Math.floor(Math.random() * NAMES.length)]; }
function randEpithet() { return EPITHETS[Math.floor(Math.random() * EPITHETS.length)]; }
function uniqueFullName(namePart, epithetPart) {
  const claimed = getAllClaimedNames();
  let epithet = epithetPart;
  let tries = 0;
  while (claimed.has(`${namePart} ${epithet}`) && tries < 200) {
    epithet = randEpithet();
    tries++;
  }
  return { name: namePart, epithet };
}

function migrateCharacterNames() {
  if (!CLASS_DATA) return;
  const writes = {};
  for (const p of CLASS_DATA.periods) {
    for (const s of p.students) {
      const sid = String(s.id);
      const ov = _overrides[sid] || {};
      if (Object.keys(ov).length > 0 && !ov.characterName && s.displayName) {
        writes[`students/${sid}/characterName`] = s.displayName;
      }
    }
  }
  if (Object.keys(writes).length > 0) {
    update(ref(db), writes).catch(console.error);
  }
}
function getTaskProgress(studentId, tileId) {
  const ov = getOverrides().students[String(studentId)] || {};
  return (ov.taskProgress || {})[String(tileId)] || {};
}
function saveVideoOpened(studentId, tileId) {
  const ov = getOverrides();
  const st = ov.students[String(studentId)] || {};
  const tp = Object.assign({}, st.taskProgress || {});
  const td = Object.assign({}, tp[String(tileId)] || {});
  td.videoOpened = true;
  tp[String(tileId)] = td;
  saveStudentOverride(studentId, { taskProgress: tp });
}
function saveTaskCheck(studentId, tileId, tier, idx, checked) {
  const ov = getOverrides();
  const st = ov.students[String(studentId)] || {};
  const tp = Object.assign({}, st.taskProgress || {});
  const td = Object.assign({}, tp[String(tileId)] || {});
  const arr = (td[tier] || []).slice();
  arr[idx] = checked;
  td[tier] = arr;
  tp[String(tileId)] = td;
  saveStudentOverride(studentId, { taskProgress: tp });
}
function getTaskTimestamps(studentId, tileId) {
  const ov = getOverrides().students[String(studentId)] || {};
  return (ov.taskTimestamps || {})[String(tileId)] || {};
}
function saveTaskTimestamp(studentId, tileId, tier, idx) {
  const ov = getOverrides();
  const st = ov.students[String(studentId)] || {};
  const tt = Object.assign({}, st.taskTimestamps || {});
  const td = Object.assign({}, tt[String(tileId)] || {});
  const arr = (td[tier] || []).slice();
  arr[idx] = new Date().toISOString().slice(0, 19);
  td[tier] = arr;
  tt[String(tileId)] = td;
  saveStudentOverride(studentId, { taskTimestamps: tt });
}
function saveTileCompletion(studentId, tileId, timeOnPage) {
  const ov = getOverrides();
  const st = ov.students[String(studentId)] || {};
  const tt = Object.assign({}, st.taskTimestamps || {});
  const td = Object.assign({}, tt[String(tileId)] || {});
  td.completedAt = new Date().toISOString().slice(0, 19);
  td.timeOnPage = timeOnPage;
  tt[String(tileId)] = td;
  saveStudentOverride(studentId, { taskTimestamps: tt });
}
function advanceStudentTile(student, land) {
  const pos = getLandPos(student);
  const curTile = land.tiles.find(t => t.id === pos.tile);
  if (!curTile) return;
  let nextId;
  if (curTile.nextTile) {
    nextId = curTile.nextTile;
  } else {
    const order = land.pathOrder || [];
    const idx = order.indexOf(pos.tile);
    if (idx < 0 || idx >= order.length - 1) return;
    nextId = order[idx + 1];
  }
  const completed = (pos.completed || []).slice();
  if (!completed.includes(pos.tile)) completed.push(pos.tile);
  saveStudentOverride(student.id, { currentTile: nextId, completedTiles: completed });
}
// ── Land 2 fresh start ─────────────────────────────────────────────────────
// Per-tile maps are keyed by tile id only, so Land 1 data would collide with Land 2.
// Archive them under landArchive["1"] (kept for the action-research data), then clear.
const LAND2_BUMP_FIELDS = ["taskProgress","taskTimestamps","needsReteach","lessonFails","reteachDirectives","tileRewards","jumpFlags"];
function studentNeedsLand2Bump(student) {
  const ov = _overrides[String(student.id)] || {};
  if (ov.land2Entry) return false;
  if (ov.currentLand === undefined || ov.currentLand === null) return false; // still in Land 0 / reset
  return getLandPos(student).land === 1;
}
function bumpStudentToLand2(student) {
  const sid = String(student.id);
  const ov = _overrides[sid] || {};
  const l2 = LANDS.find(l => l.id === 2);
  const firstTile = (l2.pathOrder || [])[0] || 1;
  const archive = { archivedAt: new Date().toISOString(), currentTile: ov.currentTile || null, completedTiles: ov.completedTiles || [] };
  const changes = {};
  LAND2_BUMP_FIELDS.forEach(f => { if (ov[f] !== undefined) { archive[f] = ov[f]; changes[f] = null; } });
  changes.landArchive = Object.assign({}, ov.landArchive || {}, { "1": archive });
  changes.currentLand = 2;
  changes.currentTile = firstTile;
  changes.completedTiles = [];
  changes.preEventLandId = null;
  changes.preEventTileId = null;
  changes.land2Entry = { bumpedAt: new Date().toISOString(), seen: false };
  saveStudentOverride(sid, changes);
  LAND2_BUMP_FIELDS.forEach(f => { if (_overrides[sid]) delete _overrides[sid][f]; });
  try { logActivity(sid, "🗺️", "Fresh start: moved to The Stone Kingdoms (Land 2)"); } catch (e) {}
}
// Returns true when the "Now entering Land 2" splash should play once.
function ensureLand2Entry(student) {
  if (studentNeedsLand2Bump(student)) bumpStudentToLand2(student);
  const ov = _overrides[String(student.id)] || {};
  if (ov.land2Entry && !ov.land2Entry.seen) {
    saveStudentOverride(student.id, { land2Entry: Object.assign({}, ov.land2Entry, { seen: true, seenAt: new Date().toISOString() }) });
    return true;
  }
  return false;
}
function playLand2EntrySplash(proceed) {
  const l2 = LANDS.find(l => l.id === 2);
  STATE.travelDestName = l2.name;
  STATE.travelDestDesc = LAND_TRAVEL_COPY[2] || "";
  STATE.screen = "land-travel";
  mount();
  setTimeout(() => { STATE.screen = proceed(); mount(); }, 4800);
}

function triggerLandTravel(student, fromLand) {
  const nextIdx = LANDS.findIndex(l => l.id === fromLand.id) + 1;
  if (nextIdx >= LANDS.length) {
    // Land 6 complete — realm end screen
    STATE.screen = "realm-complete";
    mount();
    return;
  }
  const nextLand = LANDS[nextIdx];
  const firstTileId = (nextLand.pathOrder || [])[0] || 1;
  saveStudentOverride(student.id, {
    currentLand: nextLand.id,
    currentTile: firstTileId,
    completedTiles: [],
  });
  STATE.travelDestName = nextLand.name;
  STATE.travelDestDesc = LAND_TRAVEL_COPY[nextLand.id] || "";
  STATE.screen = "land-travel";
  mount();
  // Title card visible 1.0–3.8s; map fades in at 4.8s
  setTimeout(() => { STATE.screen = "quest-map"; mount(); }, 4800);
}
function completeBranchTile(student, tileId) {
  const pos = getLandPos(student);
  const completed = (pos.completed || []).slice();
  if (!completed.includes(tileId)) completed.push(tileId);
  saveStudentOverride(student.id, { completedTiles: completed });
}

function jumpStudentToTile(student, targetTileId, land) {
  const pos = getLandPos(student);
  const order = land.pathOrder || [];
  const currentIdx = order.indexOf(pos.tile);
  const targetIdx  = order.indexOf(targetTileId);
  if (currentIdx === -1 || targetIdx === -1) return;

  const isForward = targetIdx > currentIdx;
  const skippedIds = isForward
    ? order.slice(currentIdx + 1, targetIdx)
    : [];

  // For backward jumps: remove the range [target..current] from completedTiles
  // and reset task progress for each tile in that range (excluding tiles before target).
  const backRange = isForward ? [] : order.slice(targetIdx, currentIdx + 1);

  let completed = (pos.completed || []).slice();
  const flags     = {};
  const rewards   = {};
  skippedIds.forEach(tid => {
    if (!completed.includes(tid)) completed.push(tid);
    flags[String(tid)]   = { type:"Skipped", timestamp: new Date().toISOString() };
    rewards[String(tid)] = { goldForfeited: true };
  });

  if (backRange.length) {
    completed = completed.filter(id => !backRange.map(String).includes(String(id)));
    backRange.forEach(tid => resetTileProgress(student.id, tid));
  }

  saveStudentOverride(student.id, {
    currentTile: targetTileId,
    completedTiles: completed,
    jumpFlags: Object.assign({}, (_overrides[String(student.id)] || {}).jumpFlags || {}, flags),
    tileRewards: Object.assign({}, (_overrides[String(student.id)] || {}).tileRewards || {}, rewards),
  });
  const skipNote = skippedIds.length ? ` (skipped: ${skippedIds.join(', ')})` : '';
  logActivity(student.id, '🚀', `Jumped to tile ${targetTileId}${skipNote}`);
}
function resetTileProgress(studentId, tileId) {
  const sid = String(studentId);
  const tid = String(tileId);
  const ov  = (_overrides[sid] || {});
  const completedTiles = (ov.completedTiles || []).filter(id => Number(id) !== Number(tileId));
  const tp = Object.assign({}, ov.taskProgress || {});
  delete tp[tid];
  const needsReteach = Object.assign({}, ov.needsReteach || {});
  delete needsReteach[tid];
  const lessonFails = Object.assign({}, ov.lessonFails || {});
  delete lessonFails[tid];
  saveStudentOverride(sid, { completedTiles, taskProgress: tp, needsReteach, lessonFails });
  logActivity(sid, '🔄', `Progress reset for tile ${tileId}`);
}
function tileXP(tile) {
  if (!tile) return 0;
  if (tile.type === "loot") return tile.skill === "Aspire To" ? 20 : 15;
  return 10;
}
function awardXP(student, amount) {
  const m   = getMergedStudent(student);
  const threshold = m.xpNext || 1000;
  let xp    = (m.xp    || 0) + amount;
  let level = (m.level || 1);
  let levelsGained = 0;
  const startLevel = level;
  while (xp >= threshold) { xp -= threshold; level++; levelsGained++; }
  saveStudentOverride(student.id, { xp, level });
  // Unlock rank frames for each newly crossed level threshold
  if (levelsGained > 0) {
    for (let lvl = startLevel + 1; lvl <= level; lvl++) {
      unlockCosmeticsForLevel(student, lvl);
    }
  }
  return { levelsGained, newLevel: level };
}
function showXPCelebration(amount, levelsGained, newLevel, onComplete, message = null) {
  const el = document.createElement("div");
  el.className = "xp-celebrate";
  el.innerHTML = `<div class="xp-pop">
    ${message ? `<div class="xp-pop-msg">${message}</div>` : ""}
    <div class="xp-pop-amount">+${amount} XP!</div>
    ${levelsGained > 0
      ? `<div class="xp-pop-levelup">⬆️ Level Up!</div><div class="xp-pop-newlvl">Level ${newLevel}</div>`
      : ""}
  </div>`;
  document.body.appendChild(el);
  const dismiss = () => {
    el.classList.add("xp-celebrate-out");
    setTimeout(() => { el.remove(); if (onComplete) onComplete(); }, 380);
  };
  setTimeout(dismiss, levelsGained > 0 ? 1800 : 1200);
}
/* ─── PHASE 3: HERO'S JOURNEY — LEVEL REWARDS ───────────────────────────────
   Reward track/abilities live in src/levelRewards.js. A claim is recorded once per level at
   students/{id}/levelRewards/{level} via a Firebase transaction (only created if missing), and only
   after that commit is the reward handed out through the existing Gold / companion / equipment code.

   Reward claiming is ON (approved by the teacher). Students can claim every level they have reached,
   including levels earned before claiming opened, once per level. Note: until the Firebase security
   changes in docs/phase-3-level-up-plan.md are done, reward records can still be edited directly in
   the database (same as Gold/XP today). In the local dev server, tests can also turn claiming on with
   window.__REALM_TEST_CLAIMS = true.                                                                */
const LEVEL_REWARD_CLAIMS_LIVE = true;
function rewardClaimsEnabled() {
  return LEVEL_REWARD_CLAIMS_LIVE ||
    (import.meta.env.DEV && typeof window !== 'undefined' && window.__REALM_TEST_CLAIMS === true);
}
function getLevelRewardClaims(student) { return ((student && _overrides[String(student.id)]) || {}).levelRewards || {}; }
function getStudentLevel(student) { return (student && getMergedStudent(student).level) || 1; }
function getClaimedLevelTitles(student) {
  if (!student) return [];
  const claims = getLevelRewardClaims(student);
  const out = [];
  Object.keys(claims).map(Number).sort((a, b) => a - b)
    .forEach(L => rewardsForLevel(L).forEach(p => { if (p.type === 'title' && !out.includes(p.title)) out.push(p.title); }));
  return out;
}
// Loot pools are per land; Starting Grounds / unknown lands use the Vale's pools.
function rewardLandName(student) {
  const land = LANDS.find(x => x.id === getLandPos(student).land);
  return (land && (EQUIP_POOLS[land.name] || PET_POOLS[land.name])) ? land.name : 'The Verdant Vale';
}
// Common collectible = an item for the Collectibles bag (accessory equipment). Picks one the
// student doesn't own; if they own them all, the reward says up front it becomes Gold instead.
const COLLECTIBLE_OWNED_GOLD = 15;
function previewCollectible(student, tier) {
  const ov = _overrides[String(student.id)] || {};
  const pool = ((EQUIP_POOLS[rewardLandName(student)] || {}).accessory || {})[tier] || [];
  const unowned = (Array.isArray(pool) ? pool : [pool]).filter(id => !(ov.equipInventory || []).includes(id));
  return { unowned, allOwned: unowned.length === 0 };
}
function grantCollectible(student, tier) {
  const { unowned } = previewCollectible(student, tier);
  if (unowned.length) {
    const id = randFrom(unowned);
    awardEquipItem(student, id);
    return { type: 'collectible', id, label: getEquipItemDef(id).n };
  }
  awardGold(student, COLLECTIBLE_OWNED_GOLD);
  return { type: 'gold', amount: COLLECTIBLE_OWNED_GOLD, label: `${COLLECTIBLE_OWNED_GOLD} Gold (collectible already owned)` };
}
// Loot roll: an unowned companion from the land's pool, else an unowned equipment item, else Gold.
// Unlike awardFromPool it never gives XP (claims must not change XP).
function grantLoot(student, tier) {
  const land = rewardLandName(student);
  const ov = _overrides[String(student.id)] || {};
  const pets = ((PET_POOLS[land] || {})[tier] || []).filter(f => !(ov.companions || []).includes(f));
  if (pets.length) {
    const f = randFrom(pets);
    awardCompanion(student, f);
    return { type: 'companion', file: f, label: `Companion: ${companionByFile(f).name}` };
  }
  const eqPool = ((EQUIP_POOLS[land] || {}).accessory || {})[tier] || [];
  const eq = (Array.isArray(eqPool) ? eqPool : [eqPool]).filter(id => !(ov.equipInventory || []).includes(id));
  if (eq.length) {
    const id = randFrom(eq);
    awardEquipItem(student, id);
    return { type: 'collectible', id, label: getEquipItemDef(id).n };
  }
  const g = tier === 'rare' ? 30 : 15;
  awardGold(student, g);
  return { type: 'gold', amount: g, label: `${g} Gold (you already own everything in this loot pool)` };
}
const _claimInFlight = new Set();
async function claimLevelReward(student, level) {
  const sid = String(student.id), L = Number(level);
  if (!rewardClaimsEnabled()) return { ok: false, reason: 'closed' };
  if (getStudentLevel(student) < L) return { ok: false, reason: 'locked' };
  const parts = rewardsForLevel(L);
  if (!parts.some(isClaimablePart)) return { ok: false, reason: 'nothing' };
  const key = `${sid}:${L}`;
  if (_claimInFlight.has(key)) return { ok: false, reason: 'busy' };
  _claimInFlight.add(key);
  try {
    const recRef = ref(db, `students/${sid}/levelRewards/${L}`);
    const claimedAt = new Date().toISOString();
    // Atomic: only creates the record if no claim exists (also across devices/tabs).
    const tx = await runTransaction(recRef, cur => (cur ? undefined : { claimedAt, level: L }));
    if (!tx || !tx.committed) return { ok: false, reason: 'already' };
    if (!_overrides[sid]) _overrides[sid] = {};
    _overrides[sid].levelRewards = Object.assign({}, _overrides[sid].levelRewards || {}, { [L]: { claimedAt, level: L } });
    const results = [];
    for (const p of parts) {
      if (p.type === 'gold')             { awardGold(student, p.amount); results.push({ type: 'gold', amount: p.amount, label: `${p.amount} Gold` }); }
      else if (p.type === 'collectible') results.push(grantCollectible(student, p.tier));
      else if (p.type === 'loot')        results.push(grantLoot(student, p.tier));
      else if (p.type === 'title')       results.push({ type: 'title', title: p.title, label: `Title: “${p.title}”` });
      else if (p.type === 'frame')       results.push({ type: 'frame', id: p.cosmeticId, label: partLabel(p) });
    }
    _overrides[sid].levelRewards[L] = { claimedAt, level: L, results };
    update(recRef, { results }).catch(console.error);
    logActivity(sid, '🎁', `Claimed Level ${L} reward: ${results.map(r => r.label).join(', ')}`);
    return { ok: true, level: L, results };
  } catch (e) {
    console.error(e);
    return { ok: false, reason: 'error' };
  } finally {
    _claimInFlight.delete(key);
  }
}
// Existing characters get a celebration marker at their current level (old level-ups never replay).
function ensureCelebrationMarker(student) {
  if (!student) return;
  const ov = _overrides[String(student.id)] || {};
  if (ov.claimed && ov.levelCelebratedThrough == null) saveStudentOverride(student.id, { levelCelebratedThrough: getStudentLevel(student) });
}
function pendingCelebrationLevels(student) {
  if (!student) return [];
  const ov = _overrides[String(student.id)] || {};
  return levelsToCelebrate(getStudentLevel(student), ov.levelCelebratedThrough);
}

/* ─── GOLD HELPERS ─── */
function getGold(student) {
  return (_overrides[String(student.id)] || {}).gold || 0;
}
function awardGold(student, amount) {
  const current = getGold(student);
  saveStudentOverride(student.id, { gold: current + amount });
}
function spendGold(student, amount) {
  const current = getGold(student);
  saveStudentOverride(student.id, { gold: Math.max(0, current - amount) });
}
/* ─── MATERIALS HELPERS ─── */
const MATERIAL_VARIANTS = ['feather', 'gem', 'leaf', 'rune'];
function getMaterials(student) {
  return (_overrides[String(student.id)] || {}).materials || 0;
}
function getMaterialSlots(student) {
  return (_overrides[String(student.id)] || {}).materialSlots || {};
}
function awardMaterials(student, amount) {
  const current = getMaterials(student);
  saveStudentOverride(student.id, { materials: current + amount });
}
function awardMaterialDrop(student, amount) {
  const variant = MATERIAL_VARIANTS[Math.floor(Math.random() * MATERIAL_VARIANTS.length)];
  const slots = Object.assign({}, getMaterialSlots(student));
  slots[variant] = (slots[variant] || 0) + amount;
  saveStudentOverride(student.id, { materials: getMaterials(student) + amount, materialSlots: slots });
  logActivity(student.id, '🧪', `Found ${amount} Material (${variant[0].toUpperCase() + variant.slice(1)})`);
  return variant;
}
function spendMaterials(student, amount) {
  const current = getMaterials(student);
  saveStudentOverride(student.id, { materials: Math.max(0, current - amount) });
}
function spendMaterialSlots(student, cost) {
  let remaining = cost;
  const slots = Object.assign({}, getMaterialSlots(student));
  const sorted = Object.entries(slots).sort((a, b) => b[1] - a[1]);
  for (const [variant, count] of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(count, remaining);
    slots[variant] = count - take;
    remaining -= take;
    if (slots[variant] === 0) delete slots[variant];
  }
  saveStudentOverride(student.id, { materials: Math.max(0, getMaterials(student) - cost), materialSlots: slots });
}
function showGoldToast(amount, onComplete) {
  const el = document.createElement("div");
  el.className = "gold-toast";
  el.innerHTML = `<div class="gold-pop">🪙 +${amount} Gold!</div>`;
  document.body.appendChild(el);
  const dismiss = () => {
    el.classList.add("gold-toast-out");
    setTimeout(() => { el.remove(); if (onComplete) onComplete(); }, 380);
  };
  setTimeout(dismiss, 1000);
}
/* ─── QUEST CHESTS & POTIONS (rules in src/questChests.js) ─── */
const qcNow = () => new Date().toISOString().slice(0, 19);       // same format as taskTimestamps.completedAt
// Pools for a chest: the EXISTING companion / collectible / Mystery Drop / seasonal pools.
function qcPools(landName) {
  const ln = PET_POOLS[landName] ? landName : Object.keys(PET_POOLS)[0];
  const pet = PET_POOLS[ln] || {}, acc = ((EQUIP_POOLS[ln] || {}).accessory) || {};
  const list = v => (Array.isArray(v) ? v : v ? [v] : []);
  const season = getActiveSeasonalSet();
  return {
    companions: { common: list(pet.common), rare: list(pet.rare), epic: list(pet.epic) },
    collectibles: { common: list(acc.common), rare: list(acc.rare), epic: list(acc.epic), legendary: list(acc.legendary) },
    mystery: MYSTERY_POOL.filter(m => m.type === 'companion').map(m => m.file),
    seasonal: season ? season.badges.map(b => b.id) : null,
  };
}
// One transaction on the WHOLE student record: the reward and its "done" marker are saved together or
// not at all (a failed or interrupted write leaves nothing half-done). body(rec) → { rec, ... } | null.
async function studentTx(sid, body) {
  let out = null;
  const tx = await runTransaction(ref(db, `students/${sid}`), cur => {
    if (cur === null || cur === undefined) { out = null; return cur === null ? null : undefined; }
    out = body(cur);
    return out ? out.rec : undefined;                            // undefined = abort, nothing written
  });
  const val = tx && tx.snapshot && typeof tx.snapshot.val === 'function' ? tx.snapshot.val() : null;
  if (val && typeof val === 'object') _overrides[sid] = val;    // refresh the local copy (also when aborted)
  return { committed: !!(tx && tx.committed && out), out };
}
const qcDefaults = { xp: STUDENT_DEFAULTS.xp, level: STUDENT_DEFAULTS.level, xpNext: STUDENT_DEFAULTS.xpNext };
// Earn the chest for one session (or the welcome chest). Never throws; returns null if nothing new.
async function earnQuestChest(student, land, tile, { source = 'lesson', base = null, key = null, tier = null, useBoosts = true } = {}) {
  if (!student) return null;
  if (!key && !isChestSession(land, tile)) return null;
  const sid = String(student.id), k = key || chestKey(land.id, tile.id);
  const landName = (land && land.name) || (LANDS.find(l => l.id === getLandPos(student).land) || {}).name;
  try {
    const r = await studentTx(sid, rec => earnInto(rec, k, { pools: qcPools(landName), rng: Math.random, now: qcNow(), source, landName, base, tier, useBoosts, defaults: qcDefaults }));
    if (!r.committed) return null;
    const { chest, levelsGained, startLevel } = r.out;
    if (levelsGained > 0) for (let lvl = startLevel + 1; lvl <= startLevel + levelsGained; lvl++) unlockCosmeticsForLevel(student, lvl);
    const b = chest.boosts || {};
    logActivity(sid, '🎁', `Earned a ${TIER_INFO[chest.tier].name} Quest Chest${source === 'welcome' ? ' (Welcome Chest)' : tile ? ` — ${tile.name}` : ''}${b.xp ? ` · Insight +${b.xp} XP` : ''}${b.gold ? ` · Fortune +${b.gold} 🪙` : ''}${b.luck ? ' · Luck' : ''}`);
    return { key: k, chest, levelsGained };
  } catch (e) { console.error(e); return null; }               // a missed chest is added back by self-repair
}
async function openQuestChest(student, key) {
  const sid = String(student.id);
  try {
    const r = await studentTx(sid, rec => openInto(rec, key, qcNow()));
    if (r.committed) {
      logActivity(sid, '🎁', `Opened a Quest Chest: ${r.out.results.map(x => qcLabel(x).name).join(', ')}`);
      return { ok: true, results: r.out.results };
    }
    const ch = (((_overrides[sid] || {}).questChests) || {})[key];
    return ch && ch.openedAt ? { ok: false, already: true, results: ch.results || [] } : { ok: false };
  } catch (e) { console.error(e); return { ok: false, error: true }; }
}
async function armPotion(student, potionId) {
  try { const r = await studentTx(String(student.id), rec => armInto(rec, potionId)); return r.committed; }
  catch (e) { console.error(e); return false; }
}
// First hub visit after launch: launch time (once for the Realm), potion upgrade (once), Silver Welcome
// Chest (once), then self-repair for this Land. Each step is its own once-only transaction.
async function ensureQuestChestLaunch() {
  const now = qcNow();
  try {
    const tx = await runTransaction(ref(db, 'settings/questChests/launchAt'), cur => (cur ? undefined : now));
    const v = (tx && tx.snapshot && tx.snapshot.val()) || now;
    if (!_settings) _settings = {};
    _settings.questChests = Object.assign({}, _settings.questChests || {}, { launchAt: v });
    return v;
  } catch (e) { console.error(e); return ((_settings || {}).questChests || {}).launchAt || null; }
}
async function questChestStartup(student) {
  if (!student || STATE.qcInitFor === String(student.id)) return;
  STATE.qcInitFor = String(student.id);
  const sid = String(student.id);
  if (!(_overrides[sid] || {}).claimed) return;
  const launchAt = await ensureQuestChestLaunch();
  if (!launchAt) { STATE.qcInitFor = null; return; }
  try {
    const m = await studentTx(sid, rec => migratePotionsInto(rec, qcNow()));
    if (m.committed && m.out.converted > 0) {
      logActivity(sid, '🧪', `Potions upgraded: ${m.out.converted} old potion${m.out.converted === 1 ? '' : 's'} became new Quest potions`);
      qcEnqueue(done => showPotionUpgradeNotice(m.out.converted, done), sid);
    }
  } catch (e) { console.error(e); }
  const w = await earnQuestChest(student, null, null, { key: 'welcome', tier: 'silver', useBoosts: false, source: 'welcome' });
  if (w) qcEnqueue(done => showChestEarned(w, done), sid);
  await questChestSelfRepair(student, launchAt);
  if (STATE.screen === 'hub') mount();
}
// Adds a chest that is missing for a session whose SUCCESSFUL completion after launch is clearly recorded.
async function questChestSelfRepair(student, launchAt) {
  const sid = String(student.id), pos = getLandPos(student);
  const land = LANDS.find(l => l.id === pos.land);               // tile records are per tile id → current Land only
  if (!land || !land.id) return;
  const ov = _overrides[sid] || {}, chests = ov.questChests || {}, ts = ov.taskTimestamps || {};
  for (const tile of land.tiles) {
    if (!isChestSession(land, tile) || chests[chestKey(land.id, tile.id)]) continue;
    if (!successfulAfterLaunch({ tile, taskProgress: getTaskProgress(sid, tile.id), completedAt: (ts[String(tile.id)] || {}).completedAt, completed: pos.completed, launchAt })) continue;
    const r = await earnQuestChest(student, land, tile, { source: 'repair', useBoosts: false });
    if (r) logActivity(sid, '🛠️', `Quest Chest restored for ${tile.name}`);
  }
}
function unopenedChests(student) {
  const qc = ((_overrides[String(student.id)] || {}).questChests) || {};
  return Object.entries(qc).filter(([, c]) => c && !c.openedAt).sort((a, b) => String(a[1].earnedAt).localeCompare(String(b[1].earnedAt)));
}

// ── Chest UI: body-level overlays shown one at a time, after any XP/Gold/reveal pop-ups ──
let _qcQueue = Promise.resolve();
const QC_BUSY = '.xp-celebrate, .gold-toast, .companion-reveal-overlay, .mystery-reveal-overlay, .equip-reveal-overlay';
function qcEnqueue(show, sid = STATE.student ? String(STATE.student.id) : null) {
  _qcQueue = _qcQueue.then(() => new Promise(async res => {
    for (let i = 0; i < 60 && document.querySelector(QC_BUSY); i++) await new Promise(r => setTimeout(r, 200));
    if (sid && (!STATE.student || String(STATE.student.id) !== sid)) { res(); return; }   // a different student is signed in now
    let settled = false;
    const finish = () => { if (!settled) { settled = true; clearInterval(watch); res(); } };
    // Never block the line: if the card leaves the page any other way, its turn is over.
    const watch = setInterval(() => { if (!document.querySelector('.qc-overlay, .companion-reveal-overlay, .mystery-reveal-overlay')) finish(); }, 400);
    try { show(finish); } catch (e) { console.error(e); finish(); }
  }));
  return _qcQueue;
}
function queueChestEarned(p) { const sid = STATE.student ? String(STATE.student.id) : null; Promise.resolve(p).then(r => { if (r) qcEnqueue(done => showChestEarned(r, done), sid); }); }
function qcReduceMotion() {
  try { if (localStorage.getItem('realm-reduce-motion') === '1') return true; } catch (e) {}
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
const qcChestArt = tier => `<span class="qc-box qc-box-${tier}" aria-hidden="true"><span class="qc-lid"></span><span class="qc-base"><span class="qc-lock"></span></span></span>`;
function qcLabel(x) {
  if (x.kind === 'gold') return { icon: '🪙', name: `+${x.amount} Gold`, sub: 'Added to your Gold' };
  if (x.kind === 'potion') { const d = POTIONS[x.id] || {}; return { img: ITEMS[x.id] && `/icons/${ITEMS[x.id].img}`, icon: d.icon, name: d.name || x.id, sub: d.desc }; }
  if (x.kind === 'material') return { img: `/materials/material_${x.variant}.png`, icon: '🧪', name: `${x.n} × ${x.variant[0].toUpperCase() + x.variant.slice(1)}`, sub: 'Crafting material' };
  if (x.kind === 'companion') { const c = companionByFile(x.file); return { img: `/companions/${x.file}`, icon: '🐾', name: c.name, sub: `${x.rarity === 'mystery' ? 'Mystery' : (COMPANION_RARITY_LABEL[c.rarity] || 'New')} companion!` }; }
  if (x.kind === 'collectible') { const d = getEquipItemDef(x.id); return { img: d.img, icon: d.icon, name: d.n, sub: 'Collectible' }; }
  if (x.kind === 'seasonal') { const b = SEASONAL_SETS.flatMap(s => s.badges).find(b => b.id === x.id); return { icon: '🏅', name: b ? b.name : 'Seasonal badge', sub: 'Seasonal bonus!' }; }
  return { icon: '🎁', name: 'Treasure', sub: '' };
}
function qcOverlay(html) {
  const el = document.createElement('div');
  el.className = `qc-overlay${qcReduceMotion() ? ' qc-rm' : ''}`;
  el.dataset.sid = STATE.student ? String(STATE.student.id) : '';   // closed if someone else is signed in (see mount)
  el.innerHTML = html;
  document.body.appendChild(el);
  const btn = el.querySelector('[data-qc]'); btn && btn.focus();
  return el;
}
function showChestEarned({ key, chest }, done) {
  const t = TIER_INFO[chest.tier], b = chest.boosts || {};
  const boostTxt = [b.xp ? `✨ Insight: +${b.xp} bonus XP` : '', b.gold ? `🪙 Fortune: +${b.gold} bonus Gold` : '', b.luck ? '🍀 Luck made it Silver or better!' : ''].filter(Boolean).join(' · ');
  const el = qcOverlay(`<div class="qc-card qc-t-${chest.tier}" role="dialog" aria-modal="true" aria-label="Quest Chest earned" id="qc-earned">
      <div class="qc-eyebrow">${chest.source === 'welcome' ? '🎉 Welcome to Quest Chests!' : '⭐ Lesson complete!'}</div>
      <div class="qc-art qc-pop">${qcChestArt(chest.tier)}</div>
      <h2 class="qc-h">You earned a ${t.name} Quest Chest!</h2>
      ${boostTxt ? `<p class="qc-sub">${boostTxt}</p>` : ''}
      <div class="qc-btns"><button class="qc-btn qc-btn-main" data-qc="open">Open now</button><button class="qc-btn" data-qc="later">Save for later</button></div>
    </div>`);
  el.querySelector('[data-qc="open"]').addEventListener('click', () => { el.remove(); showChestOpener(key, done); });
  el.querySelector('[data-qc="later"]').addEventListener('click', () => { el.remove(); done(); if (STATE.screen === 'hub') mount(); });
}
// Opening: tap the chest 3 times (wiggle, wiggle, burst) or Quick Open. The chest is only marked opened
// together with its contents (one transaction); if that fails, nothing changes and the student retries.
function showChestOpener(key, done) {
  const student = STATE.student;
  const chest = student && (((_overrides[String(student.id)] || {}).questChests) || {})[key];
  if (!chest) { done(); return; }
  const t = TIER_INFO[chest.tier];
  const el = qcOverlay(`<div class="qc-card qc-t-${chest.tier}" role="dialog" aria-modal="true" aria-label="${t.name} Quest Chest" id="qc-opener">
      <div class="qc-eyebrow">${t.emoji} ${t.name} Quest Chest</div>
      <button class="qc-art qc-tap" id="qc-tap" aria-label="Tap the chest to open it">${qcChestArt(chest.tier)}</button>
      <p class="qc-hint" id="qc-hint" aria-live="polite">Tap the chest 3 times to open it!</p>
      <div class="qc-dots" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="qc-btns"><button class="qc-btn qc-btn-main" data-qc="quick">⚡ Quick Open</button><button class="qc-btn" data-qc="later">Save for later</button></div>
      <label class="qc-rmlbl"><input type="checkbox" id="qc-rm"${qcReduceMotion() ? ' checked' : ''}/> Reduce motion</label>
    </div>`);
  let taps = 0, busy = false;
  const hint = el.querySelector('#qc-hint'), art = el.querySelector('#qc-tap');
  const close = () => { el.remove(); done(); if (STATE.screen === 'hub') mount(); };
  el.querySelector('#qc-rm').addEventListener('change', e => {
    try { localStorage.setItem('realm-reduce-motion', e.target.checked ? '1' : '0'); } catch (err) {}
    el.classList.toggle('qc-rm', e.target.checked);
  });
  el.querySelector('[data-qc="later"]').addEventListener('click', () => { if (!busy) close(); });
  const finish = async quick => {
    if (busy) return; busy = true;
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    hint.textContent = 'Opening…';
    const res = await openQuestChest(student, key);
    if (!res.ok && !res.already) {
      busy = false; el.querySelectorAll('button').forEach(b => { b.disabled = false; });
      hint.textContent = "Couldn't open it — check your connection and try again. Your chest is safe.";
      return;
    }
    const results = res.results || [];
    const calm = quick || qcReduceMotion();
    const showList = () => {
      el.querySelector('.qc-card').innerHTML = `
        <div class="qc-eyebrow">${t.emoji} ${t.name} Quest Chest</div>
        <h2 class="qc-h">${res.already ? 'Already opened — here’s what was inside' : 'You found…'}</h2>
        <ul class="qc-prizes" id="qc-prizes">${results.map(x => { const L = qcLabel(x);
          return `<li class="qc-prize qc-prize-${x.kind}">${L.img ? `<img src="${L.img}" alt="" width="56" height="56" onerror="this.replaceWith(document.createTextNode('${L.icon || '🎁'}'))"/>` : `<span class="qc-prize-ico">${L.icon || '🎁'}</span>`}
            <span><b>${escHtml(L.name)}</b><small>${escHtml(L.sub || '')}</small></span></li>`; }).join('')}</ul>
        <p class="qc-sub">✓ Added to your Inventory</p>
        <div class="qc-btns"><button class="qc-btn qc-btn-main" data-qc="done">Awesome!</button></div>`;
      const d = el.querySelector('[data-qc="done"]'); d.addEventListener('click', close); d.focus();
    };
    if (calm || res.already) { showList(); return; }
    art.classList.add('qc-burst');
    await new Promise(r => setTimeout(r, 650));
    const pet = results.find(x => x.kind === 'companion');
    if (pet) {                                                   // special pet moment: the existing reveals
      el.style.visibility = 'hidden';
      const back = () => { el.style.visibility = ''; showList(); };
      const mys = pet.rarity === 'mystery' && MYSTERY_POOL.find(m => m.file === pet.file);
      if (mys) showMysteryReveal(mys, back); else showCompanionReveal(pet.file, back);
      return;
    }
    showList();
  };
  art.addEventListener('click', () => {
    if (busy) return;
    taps++;
    el.querySelectorAll('.qc-dots span').forEach((d, i) => d.classList.toggle('on', i < taps));
    if (taps >= 3) { finish(false); return; }
    hint.textContent = taps === 1 ? 'It’s wiggling… tap again!' : 'One more tap!';
    art.classList.remove('qc-wiggle'); void art.offsetWidth; art.classList.add('qc-wiggle');
  });
  el.querySelector('[data-qc="quick"]').addEventListener('click', () => finish(true));
}
function showPotionUpgradeNotice(n, done) {
  const el = qcOverlay(`<div class="qc-card" role="dialog" aria-modal="true" aria-label="Potions upgraded" id="qc-upgrade">
      <div class="qc-eyebrow">🧪 Potion upgrade!</div>
      <h2 class="qc-h">Your ${n} old potion${n === 1 ? ' was' : 's were'} upgraded!</h2>
      <ul class="qc-upg"><li>❤️ Health → 🪙 <b>Fortune</b>: 2× Gold on your next lesson</li><li>💙 Mana → ✨ <b>Insight</b>: 2× XP on your next lesson</li><li>💚 Focus → 🍀 <b>Luck</b>: your next chest is Silver or better</li></ul>
      <p class="qc-sub">Tap a potion in your Inventory to use it.</p>
      <div class="qc-btns"><button class="qc-btn qc-btn-main" data-qc="ok">Got it!</button></div>
    </div>`);
  el.querySelector('[data-qc="ok"]').addEventListener('click', () => { el.remove(); done(); if (STATE.screen === 'hub') mount(); });
}
// Hub inventory: unopened chests + active potions (rendered inside the existing 🎒 Inventory panel)
function renderChestShelf(student) {
  const list = unopenedChests(student);
  const boosts = ((_overrides[String(student.id)] || {}).activeBoosts) || {};
  const active = Object.values(POTIONS).filter(p => boosts[p.boost]);
  return `${list.length ? `<div class="qc-shelf" id="qc-shelf">
      <div class="qc-shelf-h">🎁 Quest Chests <span class="qc-count">${list.length} to open</span></div>
      <div class="qc-shelf-row">${list.map(([k, c]) => `<button class="qc-slot qc-t-${c.tier}" data-open-chest="${k}" aria-label="Open your ${TIER_INFO[c.tier].name} Quest Chest">
        <span class="qc-mini">${qcChestArt(c.tier)}</span><span class="qc-slot-lbl">${TIER_INFO[c.tier].name}</span></button>`).join('')}</div>
    </div>` : ''}${active.length ? `<div class="qc-active" id="qc-active">Active: ${active.map(p => `<span>${p.icon} ${p.name.replace(' Potion', '')}</span>`).join(' ')}</div>` : ''}`;
}

/* ─── SHOP PENDING REDEMPTIONS ─── */
function getShopPending() { return Object.assign({}, _shopPending); }
function addShopPending(student, item) {
  const key = `${String(student.id)}_${Date.now()}`;
  const entry = { studentId: String(student.id), studentName: getCharName(student), itemId: item.id, itemName: item.label, cost: item.cost, timestamp: new Date().toISOString() };
  _shopPending[key] = entry;
  set(ref(db, `shopPending/${key}`), entry).catch(console.error);
}
function clearShopPending(key) {
  delete _shopPending[key];
  set(ref(db, `shopPending/${key}`), null).catch(console.error);
}
function getShopItemEnabled(itemId) {
  return (_settings.shopItems || {})[itemId] !== false;
}
function setShopItemEnabled(itemId, enabled) {
  if (!_settings.shopItems) _settings.shopItems = {};
  _settings.shopItems[itemId] = enabled;
  set(ref(db, `settings/shopItems/${itemId}`), enabled).catch(console.error);
}
/* ─── COSMETICS HELPERS ─── */
function getEquippedFrame(student) {
  return (_overrides[String(student.id)] || {}).equippedFrame || null;
}
function getEquippedAvatarOverride(student) {
  return (_overrides[String(student.id)] || {}).equippedAvatarOverride || null;
}
function getUnlockedCosmetics(student) {
  return (_overrides[String(student.id)] || {}).unlockedCosmetics || [];
}
function unlockCosmetic(student, cosmeticId) {
  const owned = getUnlockedCosmetics(student);
  if (!owned.includes(cosmeticId)) {
    saveStudentOverride(student.id, { unlockedCosmetics: [...owned, cosmeticId] });
  }
}
function isCosmeticUnlocked(student, cosmetic) {
  const ov = _overrides[String(student.id)] || {};
  // Teacher-granted always wins regardless of normal unlock condition
  if ((ov.unlockedCosmetics || []).includes(cosmetic.id)) return true;
  const s = getMergedStudent(student);
  const pos = getLandPos(student);
  const today = new Date().toISOString().slice(0, 10);
  switch (cosmetic.unlockType) {
    case 'land_complete':
      return pos.land > cosmetic.unlockValue;
    case 'level':
      return s.level >= cosmetic.unlockValue;
    case 'boss_defeat':
      return (s.bosses || []).includes(cosmetic.unlockValue);
    case 'seasonal_window':
      return today >= cosmetic.unlockValue.start && today <= cosmetic.unlockValue.end;
    case 'guild': {
      // Match by house (new) or legacy guild key, or by the old guild unlock value mapped to house
      const studentHouse = getStudentHouse(ov);
      const unlockVal = cosmetic.unlockValue;
      // unlockValue is a legacy guild key (ember/tide/thorn/storm); check if student's house matches the mapping
      return studentHouse === (GUILD_TO_HOUSE[unlockVal] || unlockVal) || (ov.guild || null) === unlockVal;
    }
    case 'level_reward':
      return !!((ov.levelRewards || {})[String(cosmetic.unlockValue)]);
    case 'shop':
    case 'drop':
      return (ov.unlockedCosmetics || []).includes(cosmetic.id);
    default: return false;
  }
}
function unlockCosmeticsForBoss(student, bossName) {
  [...COSMETICS_MANIFEST, ...COSMETIC_AVATARS]
    .filter(c => c.unlockType === 'boss_defeat' && c.unlockValue === bossName)
    .forEach(c => unlockCosmetic(student, c.id));
}
function unlockCosmeticsForGuild(studentId, houseOrGuildKey) {
  const student = { id: studentId };
  // Match by legacy guild key or by the new house key (via reverse lookup)
  const reverseLookup = Object.fromEntries(Object.entries(GUILD_TO_HOUSE).map(([g,h]) => [h,g]));
  const legacyKey = reverseLookup[houseOrGuildKey] || houseOrGuildKey;
  COSMETICS_MANIFEST
    .filter(c => c.unlockType === 'guild' && (c.unlockValue === legacyKey || c.unlockValue === houseOrGuildKey))
    .forEach(c => unlockCosmetic(student, c.id));
}
function unlockCosmeticsForLevel(student, newLevel) {
  COSMETICS_MANIFEST
    .filter(c => c.unlockType === 'level' && c.unlockValue === newLevel)
    .forEach(c => unlockCosmetic(student, c.id));
}
function unlockCosmeticsForLandComplete(student, landId) {
  COSMETICS_MANIFEST
    .filter(c => c.unlockType === 'land_complete' && c.unlockValue === landId)
    .forEach(c => unlockCosmetic(student, c.id));
}
function equipFrame(student, frameId) {
  saveStudentOverride(student.id, { equippedFrame: frameId });
}
function unequipFrame(student) {
  saveStudentOverride(student.id, { equippedFrame: null });
}
function equipAvatarOverride(student, avatarId) {
  saveStudentOverride(student.id, { equippedAvatarOverride: avatarId });
}
function unequipAvatarOverride(student) {
  saveStudentOverride(student.id, { equippedAvatarOverride: null });
}

function renderShopModal(student) {
  const gold = getGold(student);
  const confirmItem = STATE.shopConfirmItem ? SHOP_ITEMS.find(i => i.id === STATE.shopConfirmItem) : null;
  const enabledItems = SHOP_ITEMS.filter(i => getShopItemEnabled(i.id));

  // Compute house with fewest total XP from existing student data
  let behindGuildName = null;
  if (CLASS_DATA && CLASS_DATA.houses && CLASS_DATA.periods) {
    const houseXP = {};
    Object.keys(CLASS_DATA.houses).forEach(k => { houseXP[k] = 0; });
    CLASS_DATA.periods.forEach(p => {
      (p.students || []).forEach(s => {
        const m = getMergedStudent(s);
        const sOv = getOverrides().students[String(s.id)] || {};
        const h = getStudentHouse(sOv) || getStudentHouse(m);
        if (h && houseXP[h] !== undefined) houseXP[h] += (m.xp || 0);
      });
    });
    const populated = Object.entries(houseXP).filter(([,v]) => v > 0);
    if (populated.length > 0) {
      const minKey = populated.reduce((a, b) => a[1] <= b[1] ? a : b)[0];
      behindGuildName = CLASS_DATA.houses[minKey]?.name || minKey;
    }
  }

  const TOBBLE_QUIPS = [
    "Everything here is completely legitimate. Mostly.",
    behindGuildName ? `${behindGuildName}'s a little behind on points this week. Just saying.` : "Best prices in the Realm. Possibly the only prices in the Realm.",
    "New stock! Don't ask where it came from.",
    "You didn't see me climb in through the window.",
    "Best prices in the Realm. Possibly the only prices in the Realm.",
  ];
  const tobbleQuip = TOBBLE_QUIPS[STATE.shopTobbleIdx % TOBBLE_QUIPS.length];

  return `<div class="shop-overlay" id="shop-overlay">
    <div class="shop-modal">
      <div class="shop-tobble">
        <img class="shop-tobble-portrait" src="/npcs/npc_tobble.png" alt="Tobble" onerror="this.style.display='none'"/>
        <div class="shop-tobble-quip">"${tobbleQuip}"</div>
      </div>
      <div class="shop-hdr">
        <span class="shop-title">🏪 Item Shop</span>
        <span class="shop-gold-bal">🪙 ${gold} Gold</span>
        <button class="shop-close" id="shop-close">✕</button>
      </div>
      ${STATE.shopSuccess ? `<div class="shop-success">✅ Your teacher has been notified!</div>` : ''}
      ${confirmItem ? `<div class="shop-confirm">
        <div class="shop-confirm-q">Purchase ${confirmItem.emoji} ${confirmItem.label}?</div>
        <div class="shop-confirm-cost">This will cost 🪙 ${confirmItem.cost} Gold</div>
        <div class="shop-confirm-btns">
          <button class="shop-confirm-yes" id="shop-confirm-yes" data-confirm-id="${confirmItem.id}">Yes, Buy It!</button>
          <button class="shop-confirm-no" id="shop-confirm-no">Cancel</button>
        </div>
      </div>` : ''}
      <div class="shop-items">
        ${enabledItems.map(item => {
          const canAfford = gold >= item.cost;
          return `<div class="shop-item">
            <span class="shop-item-icon">${item.emoji}</span>
            <div class="shop-item-info">
              <div class="shop-item-name">${item.label}</div>
              <div class="shop-item-desc">${item.desc}</div>
              <div class="shop-item-cost">🪙 ${item.cost} Gold</div>
            </div>
            <button class="shop-buy-btn${!canAfford ? ' not-enough' : ''}" data-shop-item="${item.id}" ${!canAfford ? 'disabled' : ''}>
              ${canAfford ? 'Buy' : 'Not enough\nGold'}
            </button>
          </div>`;
        }).join('')}
      </div>
    </div>
  </div>`;
}
function showCompanionReveal(file, onComplete) {
  const c = companionByFile(file);
  const border = COMPANION_RARITY_BORDER[c.rarity];
  const label  = COMPANION_RARITY_LABEL[c.rarity];
  const el = document.createElement("div");
  el.className = "companion-reveal-overlay";
  el.innerHTML = `
    <div class="companion-reveal-card">
      <div class="companion-reveal-label">✨ New Companion!</div>
      <div class="companion-reveal-img-wrap" style="border-color:${border}">
        <img src="/companions/${file}" alt="${c.name}" width="88" height="88"/>
      </div>
      <div class="companion-reveal-name">${c.name}</div>
      <div class="companion-reveal-rarity" style="color:${border}">${label}</div>
      <button class="companion-reveal-btn">Awesome!</button>
    </div>`;
  document.body.appendChild(el);
  el.querySelector(".companion-reveal-btn").addEventListener("click", () => {
    el.remove(); onComplete();
  });
}
function showEquipReveal(def, onComplete) {
  const el = document.createElement("div");
  el.className = "equip-reveal-overlay";
  el.innerHTML = `
    <div class="equip-reveal-card" style="--tier-color:${def.tierColor}">
      <div class="equip-reveal-label">⚔️ Equipment Found!</div>
      <div class="equip-reveal-img-wrap">
        <img src="${def.img}" alt="${def.n}" width="80" height="80" onerror="this.style.display='none'"/>
      </div>
      <div class="equip-reveal-name">${def.n}</div>
      <div class="equip-reveal-tier">${def.tier.charAt(0).toUpperCase()+def.tier.slice(1)}</div>
      <button class="equip-reveal-btn">Awesome!</button>
    </div>`;
  document.body.appendChild(el);
  el.querySelector(".equip-reveal-btn").addEventListener("click", () => {
    el.remove();
    if (onComplete) onComplete();
  });
}
function showSpecialBadgeReveal(badge) {
  const el = document.createElement("div");
  el.className = "equip-reveal-overlay";
  el.innerHTML = `
    <div class="equip-reveal-card" style="--tier-color:#F59E0B">
      <div class="equip-reveal-label">🏅 Special Badge Unlocked!</div>
      <div class="equip-reveal-img-wrap" style="border-color:#F59E0B">
        <span style="font-size:52px;line-height:1">${badge.emoji}</span>
      </div>
      <div class="equip-reveal-name" style="color:#F59E0B">${badge.name}</div>
      <div class="equip-reveal-tier" style="color:#9CA3AF;font-size:11px;font-weight:600;text-transform:none;letter-spacing:0">${badge.desc}</div>
      <button class="equip-reveal-btn">Awesome!</button>
    </div>`;
  document.body.appendChild(el);
  el.querySelector(".equip-reveal-btn").addEventListener("click", () => el.remove());
}
function formatFlagTime(iso) {
  const diff = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (diff < 1) return "Just now";
  if (diff < 60) return diff + " min ago";
  return new Date(iso).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});
}

/* ─── MYSTERY DROP ─── */
function tryMysteryDrop(student, eventType, onComplete) {
  const rate = MYSTERY_DROP_RATES[eventType] ?? 0.02;
  if (Math.random() >= rate) return false;
  const ownedCosmetics  = new Set(getUnlockedCosmetics(student));
  const ov = getOverrides().students[String(student.id)] || {};
  const ownedCompanions = new Set(ov.companions || []);
  const eligible = MYSTERY_POOL.filter(item => {
    if (item.type === 'companion') return !ownedCompanions.has(item.file);
    return !ownedCosmetics.has(item.id);
  });
  if (!eligible.length) return false;
  const item = randFrom(eligible);
  if (item.type === 'gold') {
    awardGold(student, 25);
    logActivity(student.id, '🪙', `Mystery Drop! Found a Gold Pouch (+25 Gold)`);
    showMysteryReveal(item, onComplete);
    return true;
  }
  if (item.type === 'companion') {
    awardCompanion(student, item.file);
    logActivity(student.id, '🐾', `Mystery Drop! Found a companion: ${item.displayName}`);
    showMysteryReveal(item, onComplete);
    return true;
  }
  unlockCosmetic(student, item.id);
  logActivity(student.id, '✨', `Mystery Drop! Unlocked: ${item.displayName}`);
  showMysteryReveal(item, onComplete);
  return true;
}
function showMysteryReveal(item, onComplete) {
  const isCompanion = item.type === 'companion';
  const isGold      = item.type === 'gold';
  const eyebrow = isGold ? '🪙 Mystery Gold' : isCompanion ? '🐾 Mystery Companion' : '✨ Mystery Drop';
  const sub     = isGold ? '+25 Gold added to your wallet' : isCompanion ? 'Find your new companion in your Character Hub!' : 'Find it in Crafting Table → My Items';
  const el = document.createElement('div');
  el.className = 'mystery-reveal-overlay';
  el.innerHTML = `
    <div class="mystery-reveal-card">
      <div class="mystery-stars">❆ ❇ ❆ ❇ ❆</div>
      <div class="mystery-reveal-eyebrow">${eyebrow}</div>
      <div class="mystery-reveal-img-wrap">
        ${isGold
          ? `<div style="font-size:72px;line-height:1">🪙</div>`
          : `<img src="${item.assetPath}" alt="${item.displayName}" width="120" height="120" onerror="this.style.opacity='.2'"/>`}
        <div class="mystery-reveal-glow"></div>
      </div>
      <div class="mystery-reveal-name">${item.displayName}</div>
      ${item.flavorText ? `<div class="mystery-reveal-flavor">"${item.flavorText}"</div>` : ''}
      <div class="mystery-reveal-sub">${sub}</div>
      <button class="mystery-reveal-btn">Claim It!</button>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('.mystery-reveal-btn').addEventListener('click', () => {
    el.classList.add('mystery-reveal-out');
    setTimeout(() => { el.remove(); if (onComplete) onComplete(); }, 350);
  });
}

/* ─── TITLE OPTIONS ─── */
const TITLE_OPTIONS = [
  "Apprentice Scholar","Keeper of Scrolls","Word Mender","Champion of Clarity",
  "Swift Reader","Lore Seeker","Story Weaver","Quest Scribe",
  "Seeker of Tales","Ink and Iron","Verse Walker","Archive Knight",
];

/* ─── CRAFT RECIPES ─── */
const RARITY_COST = { common:{materials:3,gold:15}, rare:{materials:6,gold:30}, epic:{materials:10,gold:50}, legendary:{materials:15,gold:100} };
const CRAFT_RECIPES = [
  // ── Weapons ──────────────────────────────────────────────────────────────────────────────────────────
  { id:'valeblade_common',     category:'weapon', rarity:'common',    name:'Valeblade',          assetPath:'/icons/valeblade_common.png',   type:'equip' },
  { id:'valefang_common',      category:'weapon', rarity:'common',    name:'Valefang',           assetPath:'/icons/valefang_common.png',    type:'equip' },
  { id:'valeblade_rare',       category:'weapon', rarity:'rare',      name:'Valeblade+',         assetPath:'/icons/valeblade_rare.png',     type:'equip' },
  { id:'valefang_rare',        category:'weapon', rarity:'rare',      name:'Valefang+',          assetPath:'/icons/valefang_rare.png',      type:'equip' },
  { id:'valeblade_epic',       category:'weapon', rarity:'epic',      name:'Valeblade Elite',    assetPath:'/icons/valeblade_epic.png',     type:'equip' },
  { id:'valefang_epic',        category:'weapon', rarity:'epic',      name:'Valefang Elite',     assetPath:'/icons/valefang_epic.png',      type:'equip' },
  { id:'valeblade_legendary',  category:'weapon', rarity:'legendary', name:'Valeblade Prime',    assetPath:'/icons/valeblade_legendary.png',type:'equip' },
  // ── Frames ───────────────────────────────────────────────────────────────────────────────────────────
  { id:'frame_land_1',         category:'frame',  rarity:'common',    name:'Verdant Vale Frame',    assetPath:'/cosmetics/frames/land/verdant-vale.png',              type:'cosmetic' },
  { id:'frame_land_2',         category:'frame',  rarity:'common',    name:'Stone Kingdoms Frame',  assetPath:'/cosmetics/frames/land/stone-kingdoms.png',            type:'cosmetic' },
  { id:'frame_land_3',         category:'frame',  rarity:'common',    name:'Drowned Depths Frame',  assetPath:'/cosmetics/frames/land/drowned-depths.png',            type:'cosmetic' },
  { id:'frame_land_4',         category:'frame',  rarity:'common',    name:'Thornwood Frame',       assetPath:'/cosmetics/frames/land/thornwood.png',                 type:'cosmetic' },
  { id:'frame_land_5',         category:'frame',  rarity:'common',    name:'Ashen Hollows Frame',   assetPath:'/cosmetics/frames/land/ashen-hollows.png',             type:'cosmetic' },
  { id:'frame_land_6',         category:'frame',  rarity:'common',    name:'Stormspire Frame',      assetPath:'/cosmetics/frames/land/stormspire.png',                type:'cosmetic' },
  { id:'frame_guild_ember',    category:'frame',  rarity:'rare',      name:'Ember Guild Frame',     assetPath:'/cosmetics/frames/guild/ember.png',                    type:'cosmetic' },
  { id:'frame_guild_tide',     category:'frame',  rarity:'rare',      name:'Tide Guild Frame',      assetPath:'/cosmetics/frames/guild/tide.png',                     type:'cosmetic' },
  { id:'frame_guild_thorn',    category:'frame',  rarity:'rare',      name:'Thorn Guild Frame',     assetPath:'/cosmetics/frames/guild/thorn.png',                    type:'cosmetic' },
  { id:'frame_guild_storm',    category:'frame',  rarity:'rare',      name:'Storm Guild Frame',     assetPath:'/cosmetics/frames/guild/storm.png',                    type:'cosmetic' },
  { id:'mys_fr_ancient_relic', category:'frame',  rarity:'legendary', name:'Ancient Relic Frame',   assetPath:'/cosmetics/frames/legendary/ancient-relic.png',        type:'cosmetic' },
  { id:'mys_fr_dragon_scale',  category:'frame',  rarity:'legendary', name:'Dragon Scale Frame',    assetPath:'/cosmetics/frames/legendary/dragon-scale.png',         type:'cosmetic' },
  { id:'mys_fr_phoenix_flame', category:'frame',  rarity:'legendary', name:'Phoenix Flame Frame',   assetPath:'/cosmetics/frames/legendary/phoenix-flame.png',        type:'cosmetic' },
  { id:'mys_fr_starfall',      category:'frame',  rarity:'legendary', name:'Starfall Frame',        assetPath:'/cosmetics/frames/legendary/starfall.png',             type:'cosmetic' },
  { id:'mys_fr_void_portal',   category:'frame',  rarity:'legendary', name:'Void Portal Frame',     assetPath:'/cosmetics/frames/legendary/void-portal.png',          type:'cosmetic' },
  // ── Avatars ──────────────────────────────────────────────────────────────────────────────────────────
  { id:'mys_av_goblin',         category:'avatar', rarity:'common',    name:'Goblin',            assetPath:'/cosmetics/avatars/Goblin_01_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_mummy_1',        category:'avatar', rarity:'common',    name:'Mummy I',           assetPath:'/cosmetics/avatars/Mummy_01_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_mummy_2',        category:'avatar', rarity:'common',    name:'Mummy II',          assetPath:'/cosmetics/avatars/Mummy_02_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_mummy_3',        category:'avatar', rarity:'common',    name:'Mummy III',         assetPath:'/cosmetics/avatars/Mummy_03_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_skull_1',        category:'avatar', rarity:'common',    name:'Skull I',           assetPath:'/cosmetics/avatars/Skull_01_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_skull_2',        category:'avatar', rarity:'common',    name:'Skull II',          assetPath:'/cosmetics/avatars/Skull_02_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_skull_3',        category:'avatar', rarity:'common',    name:'Skull III',         assetPath:'/cosmetics/avatars/Skull_03_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_barbarian',      category:'avatar', rarity:'rare',      name:'Barbarian',         assetPath:'/cosmetics/avatars/Barbarian_01_Idle_000.png',         type:'cosmetic' },
  { id:'mys_av_dark_elf_1',     category:'avatar', rarity:'rare',      name:'Dark Elf I',        assetPath:'/cosmetics/avatars/Dark_Elf_01_Idle_000.png',          type:'cosmetic' },
  { id:'mys_av_dark_elf_2',     category:'avatar', rarity:'rare',      name:'Dark Elf II',       assetPath:'/cosmetics/avatars/Dark_Elf_02_Idle_000.png',          type:'cosmetic' },
  { id:'mys_av_dark_elf_3',     category:'avatar', rarity:'rare',      name:'Dark Elf III',      assetPath:'/cosmetics/avatars/Dark_Elf_03_Idle_000.png',          type:'cosmetic' },
  { id:'mys_av_ninja_1',        category:'avatar', rarity:'rare',      name:'Ninja I',           assetPath:'/cosmetics/avatars/Ninja_01_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_ninja_2',        category:'avatar', rarity:'rare',      name:'Ninja II',          assetPath:'/cosmetics/avatars/Ninja_02_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_ninja_3',        category:'avatar', rarity:'rare',      name:'Ninja III',         assetPath:'/cosmetics/avatars/Ninja_03_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_satyr_1',        category:'avatar', rarity:'rare',      name:'Satyr I',           assetPath:'/cosmetics/avatars/Satyr_01_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_satyr_2',        category:'avatar', rarity:'rare',      name:'Satyr II',          assetPath:'/cosmetics/avatars/Satyr_03_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_demon_knight_1', category:'avatar', rarity:'epic',      name:'Demon Knight I',    assetPath:'/cosmetics/avatars/Demon_Knight_01_Idle_000.png',      type:'cosmetic' },
  { id:'mys_av_demon_knight_2', category:'avatar', rarity:'epic',      name:'Demon Knight II',   assetPath:'/cosmetics/avatars/Demon_Knight_02_Idle_000.png',      type:'cosmetic' },
  { id:'mys_av_demon_knight_3', category:'avatar', rarity:'epic',      name:'Demon Knight III',  assetPath:'/cosmetics/avatars/Demon_Knight_03_Idle_000.png',      type:'cosmetic' },
  { id:'mys_av_elemental_1',    category:'avatar', rarity:'epic',      name:'Elemental I',       assetPath:'/cosmetics/avatars/Elemental_01_Idle_000.png',         type:'cosmetic' },
  { id:'mys_av_elemental_2',    category:'avatar', rarity:'epic',      name:'Elemental II',      assetPath:'/cosmetics/avatars/Elemental_02_Idle_000.png',         type:'cosmetic' },
  { id:'mys_av_elemental_3',    category:'avatar', rarity:'epic',      name:'Elemental III',     assetPath:'/cosmetics/avatars/Elemental_03_Idle_000.png',         type:'cosmetic' },
  { id:'mys_av_vampire_1',      category:'avatar', rarity:'epic',      name:'Vampire I',         assetPath:'/cosmetics/avatars/Vampire_01_Idle_000.png',           type:'cosmetic' },
  { id:'mys_av_vampire_2',      category:'avatar', rarity:'epic',      name:'Vampire II',        assetPath:'/cosmetics/avatars/Vampire_02_Idle_000.png',           type:'cosmetic' },
  { id:'mys_av_vampire_3',      category:'avatar', rarity:'epic',      name:'Vampire III',       assetPath:'/cosmetics/avatars/Vampire_03_Idle_000.png',           type:'cosmetic' },
  { id:'mys_av_druid',          category:'avatar', rarity:'legendary', name:'Druid',             assetPath:'/cosmetics/avatars/Druid_02_Idle_000.png',             type:'cosmetic' },
  { id:'mys_av_necromancer',    category:'avatar', rarity:'legendary', name:'Necromancer',       assetPath:'/cosmetics/avatars/Necromancer_03_Idle_000.png',       type:'cosmetic' },
  { id:'mys_av_wraith_1',       category:'avatar', rarity:'legendary', name:'Wraith I',          assetPath:'/cosmetics/avatars/Wraith_01_Idle_000.png',            type:'cosmetic' },
  { id:'mys_av_wraith_2',       category:'avatar', rarity:'legendary', name:'Wraith II',         assetPath:'/cosmetics/avatars/Wraith_02_Idle_000.png',            type:'cosmetic' },
  { id:'mys_av_wraith_3',       category:'avatar', rarity:'legendary', name:'Wraith III',        assetPath:'/cosmetics/avatars/Wraith_03_Idle_000.png',            type:'cosmetic' },
];

/* ─── STATE ─── */
let STATE = { screen:"loading", student:null, currentPeriod:null, pin:"", pinError:"", studentNumEntry:"", helpFlagged:false, helpModalOpen:false,
              teacherPeriodIdx:0, teacherStudent:null, teacherEdit:null, boardLand:1,
              lessonTile:null, lessonLand:null, teacherTile:null, teacherTileLand:null,
              bossTile:null, bossLand:null, arrivalTile:null, arrivalLand:null,
              avStep:0, avGender:null, avClass:null, avVariant:null, avTone:null,
              customizeOpen:false, pendingTitle:null, pendingCompanion:undefined, custTab:"avatar",
              companionPickerOpen:false, companionPickerStudentId:null,
              studentCompanionOpen:false,
              equipPickerOpen:false, equipPickerStudentId:null,
              tgDialogueOpen:false, tgContinueReady:false,
              bossLockedOpen:false,
              weaponPickerOpen:false, shieldPickerOpen:false, collectiblesOpen:false, collectiblesTab:'collectibles',
              craftingTab:'craft', cosmTab:'frames',
              mpBulkOpen:false, mpBulkSort:'asc', mpBulkPeriod:'all',
              sideQuestModalOpen:false, sideQuestTileId:null, sideQuestCollabIdx:0,
              sqBoardOpen:false, sqBoardLandId:null,
              sqPartnerPickOpen:false, sqPartnerPickKey:null, sqPartnerPickIdx:0, sqPartnerPickType:null, sqPartnerPickTile:null, sqPartnerPickLand:null, sqPartnerPickSelected:null,
              catchUpOpen:false,
              shopOpen:false, shopConfirmItem:null, shopSuccess:false, shopTobbleIdx:0,
              teacherGoldShopOpen:false,
              bossRosterPeriodIdx:0, bossRosterKey:null, bossRosterMarks:{},
              judgmentHallMarks:{}, jhExcellenceAwarded:{}, jhLandId:1,
              sqInviteNotifOpen:false,
              questJournalTab:'active',
              craftingOpen:false, craftingStep:1, craftingCategory:null, craftingSelected:null,
              lessonOpenedAt:null,
              npcOpen:false, currentNpcKey:null,
              sg0Open:false, sg0Tile:null,
              sg0GuildReveal:null, sg0SelectedHouse:null,
              teacherResetConfirm:false,
              scribeIntroOpen: false, bossIntroOpen: false,
              writingHoldIdx: 0, bossHoldIdx: 0,
              writingTransportDir: 'in',
              sanctumReturnOpen: false, sanctumReturnLandId: null,
              sanctumLand: null, sanctumTileOpen: null, writingEventReturnTo: 'quest-map',
              travelDestDesc: null, classSettingsOpen: false, jumpToolOpen: false, clearFlagPending: null, clearAllFlagPending: null, cardMenuSid: null, capMessageOpen: false,
              teacherViewStudent: null, genName: null, genEpithet: null,
              namingOptions: null, epithetOptions: null, _namingReturnScreen: null,
              teacherLinksLandId: null,
              newPinStep: 'enter', newPinEntry: '', newPinFirst: '', revealedPinSids: {},
              reteachAssignSid: null, reteachAssignTileId: null,
              achievementsTab: 'medals' };

/* ─── CHIBI SVG ─── */
function chibiSVG(cls, size) {
  const c = AVATAR[cls] || AVATAR.warrior;
  const s = size || 160;
  let hairExt = "";
  if (cls === "mage") hairExt = `
    <polygon points="80,2 55,42 105,42" fill="${c.body}" stroke="#1a0533" stroke-width="2.5"/>
    <rect x="52" y="39" width="56" height="10" rx="5" fill="${c.armor}" stroke="#1a0533" stroke-width="2"/>
    <circle cx="80" cy="8" r="5" fill="${c.accent}" stroke="#1a0533" stroke-width="1.5"/>`;
  else if (cls === "warrior") hairExt = `
    <path d="M50 28 Q52 12 80 10 Q108 12 110 28 Q108 20 80 18 Q52 20 50 28Z" fill="${c.hair}" stroke="#1a0533" stroke-width="1.5"/>
    <path d="M50 28 Q46 42 50 56 Q54 38 56 30Z" fill="${c.hair}"/>
    <path d="M110 28 Q114 42 110 56 Q106 38 104 30Z" fill="${c.hair}"/>`;
  else if (cls === "ranger") hairExt = `
    <path d="M50 28 Q44 40 46 54 Q52 36 56 30Z" fill="${c.hair}"/>
    <path d="M110 28 Q116 40 114 54 Q108 36 104 30Z" fill="${c.hair}"/>
    <path d="M50 28 Q52 10 80 10 Q108 10 110 28" fill="${c.hair}"/>
    <ellipse cx="62" cy="22" rx="8" ry="5" fill="#34D399" stroke="#1a0533" stroke-width="1.5" transform="rotate(-30 62 22)"/>
    <ellipse cx="80" cy="16" rx="8" ry="5" fill="#34D399" stroke="#1a0533" stroke-width="1.5"/>
    <ellipse cx="98" cy="22" rx="8" ry="5" fill="#34D399" stroke="#1a0533" stroke-width="1.5" transform="rotate(30 98 22)"/>`;
  else if (cls === "healer") hairExt = `
    <path d="M50 30 Q46 52 50 76 Q54 56 56 32Z" fill="${c.hair}"/>
    <path d="M110 30 Q114 52 110 76 Q106 56 104 32Z" fill="${c.hair}"/>
    <path d="M50 28 Q52 10 80 10 Q108 10 110 28" fill="${c.hair}"/>
    <path d="M72 14 Q80 10 88 14 Q80 18 72 14Z" fill="#F9A8D4" stroke="#DB2777" stroke-width="1"/>
    <circle cx="80" cy="14" r="4" fill="#DB2777"/>`;
  else if (cls === "rogue") hairExt = `
    <path d="M46 40 Q44 20 80 12 Q116 20 114 40 Q110 28 80 24 Q50 28 46 40Z" fill="${c.hair}" stroke="#1a0533" stroke-width="2"/>
    <path d="M46 40 Q42 62 46 76 Q52 58 56 42Z" fill="${c.hair}"/>
    <path d="M114 40 Q118 62 114 76 Q108 58 104 42Z" fill="${c.hair}"/>`;

  return `<svg width="${s}" height="${s}" viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg" style="display:block;flex-shrink:0">
  <ellipse cx="80" cy="152" rx="36" ry="7" fill="rgba(0,0,0,0.15)"/>
  <rect x="55" y="108" width="20" height="32" rx="10" fill="${c.armor}" stroke="#1a0533" stroke-width="2.5"/>
  <rect x="85" y="108" width="20" height="32" rx="10" fill="${c.armor}" stroke="#1a0533" stroke-width="2.5"/>
  <rect x="57" y="130" width="16" height="8" rx="5" fill="#1a0533"/>
  <rect x="87" y="130" width="16" height="8" rx="5" fill="#1a0533"/>
  <rect x="46" y="70" width="68" height="44" rx="16" fill="${c.body}" stroke="#1a0533" stroke-width="2.5"/>
  <rect x="58" y="74" width="44" height="30" rx="8" fill="${c.armor}"/>
  <circle cx="80" cy="89" r="6" fill="${c.accent}" stroke="#1a0533" stroke-width="1.5"/>
  <circle cx="80" cy="89" r="3" fill="white" opacity="0.6"/>
  <rect x="22" y="72" width="26" height="34" rx="13" fill="${c.body}" stroke="#1a0533" stroke-width="2.5"/>
  <rect x="112" y="72" width="26" height="34" rx="13" fill="${c.body}" stroke="#1a0533" stroke-width="2.5"/>
  <circle cx="35" cy="106" r="11" fill="${c.armor}" stroke="#1a0533" stroke-width="2"/>
  <circle cx="125" cy="106" r="11" fill="${c.armor}" stroke="#1a0533" stroke-width="2"/>
  <rect x="68" y="58" width="24" height="16" rx="6" fill="${c.skin}" stroke="#1a0533" stroke-width="2"/>
  <ellipse cx="80" cy="34" rx="34" ry="30" fill="${c.hair}"/>
  <ellipse cx="80" cy="38" rx="30" ry="28" fill="${c.skin}" stroke="#1a0533" stroke-width="2.5"/>
  ${hairExt}
  <ellipse cx="66" cy="38" rx="7" ry="8" fill="white"/>
  <ellipse cx="94" cy="38" rx="7" ry="8" fill="white"/>
  <ellipse cx="67" cy="39" rx="5" ry="6" fill="#1a0533"/>
  <ellipse cx="95" cy="39" rx="5" ry="6" fill="#1a0533"/>
  <circle cx="69" cy="36" r="2" fill="white"/>
  <circle cx="97" cy="36" r="2" fill="white"/>
  <ellipse cx="58" cy="48" rx="7" ry="4" fill="#FCA5A5" opacity="0.5"/>
  <ellipse cx="102" cy="48" rx="7" ry="4" fill="#FCA5A5" opacity="0.5"/>
  <path d="M70 52 Q80 59 90 52" stroke="#1a0533" stroke-width="2" fill="none" stroke-linecap="round"/>
  <circle cx="130" cy="20" r="16" fill="${c.accent}" stroke="#1a0533" stroke-width="2.5"/>
  <text x="130" y="26" text-anchor="middle" font-size="16">${c.icon}</text>
</svg>`;
}

/* ─── STARS ─── */
function starsHTML() {
  let h = '<div class="stars-bg" aria-hidden="true">';
  for (let i = 0; i < 28; i++) {
    const left = ((Math.sin(i * 137.5 * Math.PI / 180) * 0.5 + 0.5) * 100).toFixed(1);
    const top  = ((Math.cos(i * 137.5 * Math.PI / 180) * 0.5 + 0.5) * 100).toFixed(1);
    const delay = ((i * 0.28) % 4).toFixed(2);
    const size  = 6 + (i % 5) * 2;
    h += `<span class="star" style="left:${left}%;top:${top}%;animation-delay:${delay}s;font-size:${size}px">✦</span>`;
  }
  return h + '</div>';
}

/* ─── RENDER FUNCTIONS ─── */
function renderLoading() {
  return `<div class="screen screen-center">
    ${starsHTML()}
    <div class="login-card enter" style="text-align:center;padding:48px 36px">
      <span style="font-size:52px;display:block;margin-bottom:16px;animation:sword 2s ease-in-out infinite">⚔️</span>
      <h2 style="font-family:var(--font-display);font-size:22px;font-weight:900;background:linear-gradient(135deg,var(--purple),var(--gold));-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;margin-bottom:10px">The Realm of ELA</h2>
      <p style="font-size:14px;font-weight:700;color:var(--text-light)">Loading your quest data…</p>
      <div class="loading-dots"><span></span><span></span><span></span></div>
    </div>
  </div>`;
}

function renderError(msg) {
  return `<div class="screen screen-center">
    ${starsHTML()}
    <div class="login-card enter" style="text-align:center;padding:40px 32px">
      <span style="font-size:48px;display:block;margin-bottom:12px">⚠️</span>
      <h2 style="font-family:var(--font-display);font-size:20px;font-weight:900;color:var(--red);margin-bottom:10px">Could Not Load Data</h2>
      <p style="font-size:14px;font-weight:700;color:var(--text-mid);margin-bottom:20px">${msg}</p>
      <button class="btn btn-purple" onclick="location.reload()" style="width:100%">🔄 Try Again</button>
    </div>
  </div>`;
}

function renderCode() {
  return `
  <div class="screen screen-center">
    ${starsHTML()}
    <div class="gems-bg" aria-hidden="true">
      <span class="gem-float" style="left:5%;top:15%;animation-delay:0s">💎</span>
      <span class="gem-float" style="left:88%;top:10%;animation-delay:1s">⭐</span>
      <span class="gem-float" style="left:12%;top:75%;animation-delay:2s">✨</span>
      <span class="gem-float" style="left:80%;top:70%;animation-delay:.5s">🌟</span>
      <span class="gem-float" style="left:50%;top:5%;animation-delay:1.5s">💜</span>
      <span class="gem-float" style="left:3%;top:45%;animation-delay:2.5s">🔮</span>
    </div>
    <div class="login-card enter">
      <img src="/swords.png" alt="⚔️" class="logo-icon" style="width:90px;height:90px;object-fit:contain;display:block;margin:0 auto 16px"/>
      <h1 class="logo-title">The Realm of ELA</h1>
      <p class="logo-sub">Where Stories Come to Life</p>
      <p class="logo-school-sub">A 5th grade English Language Arts learning platform</p>
      <div class="divider">✦ ✦ ✦</div>
      <p class="form-hint">Enter your class code to begin your adventure!</p>
      <div class="input-wrap" id="code-wrap">
        <span class="input-icon">🗝️</span>
        <input id="code-inp" class="code-input" type="text" placeholder="CLASS CODE" maxlength="20" autocomplete="off" spellcheck="false"/>
      </div>
      ${STATE.pinError ? `<p class="error-box">⚠️ ${STATE.pinError}</p>` : ""}
      <button class="btn btn-purple btn-lg" id="code-btn">
        <span>Enter the Realm</span><span class="btn-arrow">→</span>
      </button>
      <p class="footer-tip">💡 Ask your teacher for the class code</p>
      <button class="teacher-link" id="teacher-link-btn">🔐 Teacher Access</button>
      <div class="build-id" style="margin-top:10px;font-size:10px;opacity:.55;text-align:center">Build ${BUILD_ID}</div>
      <p class="login-page-footer">Built and operated by Amber Odom, 5th Grade ELA, Lake Charles Charter Academy. This site stores no student-identifying information.<br><a href="/about.html" class="login-page-footer-link">About</a> · <a href="/privacy.html" class="login-page-footer-link">Privacy</a></p>
    </div>
  </div>`;
}

function renderGrid() {
  const p = STATE.currentPeriod;
  const tiles = p.students.map((s, i) => {
    const m    = getMergedStudent(s);
    const cls  = clsKey(s, m);
    const av   = m.avatar || "avatar_blankchibi.png";
    const charName = m.characterName;
    const spaceIdx = charName ? charName.indexOf(' ') : -1;
    const firstName = charName ? (spaceIdx > -1 ? charName.slice(0, spaceIdx) : charName) : '';
    const epithet   = charName && spaceIdx > -1 ? charName.slice(spaceIdx + 1) : '';
    return `
    <button class="student-tile enter" style="animation-delay:${i*0.05}s" data-id="${s.id}">
      <div class="avatar-ring" style="border-color:${CLS_COLOR[cls]};padding:0">
        <img src="/avatars/${av}" alt="${s.id}" width="130" height="130" loading="lazy"/>
      </div>
      <div class="tile-name-block">
        <div class="tile-num">${s.id}</div>
        <div class="tile-name">${firstName}</div>
        ${epithet ? `<div class="tile-epithet">${epithet}</div>` : ''}
      </div>
      <div class="tile-cls" style="color:${CLS_COLOR[cls]}">Lv.${m.level} ${CLS_LABEL[cls]}</div>
      <span class="tile-lvl" style="background:${CLS_COLOR[cls]}">⭐ ${m.level}</span>
    </button>`;
  }).join("");

  return `
  <div class="screen screen-wide">
    ${starsHTML()}
    <div class="screen-hdr enter">
      <button class="btn-back" id="grid-back">← Back</button>
      <div>
        <div class="screen-title">⚔️ Choose Your Hero</div>
        <div class="screen-sub">${p.periodName} · ${p.teacher}</div>
      </div>
    </div>
    <div class="name-grid enter">${tiles}</div>
  </div>`;
}

function renderPin() {
  const s = STATE.student;
  const dots = [0,1,2,3].map(i =>
    `<div class="pin-dot ${STATE.pin.length > i ? "on" : ""}"></div>`).join("");
  const keys = ["1","2","3","4","5","6","7","8","9","","0","⌫"];
  const pad  = keys.map((k,i) => {
    if (!k) return `<div class="num-empty"></div>`;
    if (k === "⌫") return `<button class="num-btn num-del" id="num-del" ${STATE.pin.length===0?"disabled":""}>⌫</button>`;
    return `<button class="num-btn" data-digit="${k}">${k}</button>`;
  }).join("");

  return `
  <div class="screen screen-center">
    ${starsHTML()}
    <div class="pin-card enter">
      <button class="btn-back" id="pin-back">← Back</button>
      <div class="pin-avatar">
        <div class="avatar-ring-lg" style="overflow:hidden;padding:0"><img src="/avatars/${getMergedStudent(s).avatar||'avatar_blankchibi.png'}" style="width:122px;height:122px;object-fit:cover;border-radius:50%;display:block" alt="${getCharName(s)}" width="122" height="122" loading="lazy"/></div>
        <div class="pin-name">${getCharName(s)}</div>
        <div class="pin-title">"${s.title}"</div>
      </div>
      <p class="pin-hint">🔐 Enter your secret number</p>
      <div class="pin-dots">${dots}</div>
      ${STATE.pinError ? `<p class="error-box">⚠️ ${STATE.pinError}</p>` : ""}
      <div class="numpad">${pad}</div>
    </div>
  </div>`;
}

function renderSetPin() {
  const s = STATE.student;
  const step = STATE.newPinStep || 'enter';
  const entry = STATE.newPinEntry || '';
  const defaultPin = getStudentPin(s);
  const dots = [0,1,2,3].map(i =>
    `<div class="pin-dot ${entry.length > i ? "on" : ""}"></div>`).join('');
  const keys = ["1","2","3","4","5","6","7","8","9","","0","⌫"];
  const pad = keys.map(k => {
    if (!k) return `<div class="num-empty"></div>`;
    if (k === "⌫") return `<button class="num-btn num-del" id="sp-del" ${entry.length===0?"disabled":""}>⌫</button>`;
    return `<button class="num-btn" data-sp-digit="${k}">${k}</button>`;
  }).join('');
  const confirm = step === 'confirm';
  return `
  <div class="screen screen-center">
    ${starsHTML()}
    <div class="pin-card setpin-card enter">
      <div class="setpin-banner">✨ NEW SECRET PIN ✨</div>
      <div class="setpin-steps" aria-label="Step ${confirm ? 2 : 1} of 2">
        <span class="setpin-step${confirm ? ' done' : ' on'}">${confirm ? '✓' : '1'} Make it up</span>
        <span class="setpin-step${confirm ? ' on' : ''}">2 Type it again</span>
      </div>
      <div class="setpin-who">
        <img src="/avatars/${getMergedStudent(s).avatar||'avatar_blankchibi.png'}" alt="${getCharName(s)}" width="48" height="48" loading="lazy"/>
        <span>${getCharName(s)}</span>
      </div>
      <p class="setpin-big">${confirm ? 'Type your <u>NEW</u> PIN again' : 'Make up a <u>NEW</u> 4-digit PIN'}</p>
      <p class="setpin-sub">${confirm ? 'Same 4 numbers, one more time.' : "Not your old number! Pick 4 numbers only you will remember."}</p>
      <div class="pin-dots setpin-dots">${dots}</div>
      ${STATE.pinError ? `<p class="error-box">⚠️ ${STATE.pinError}</p>` : ''}
      <div class="numpad">${pad}</div>
    </div>
  </div>`;
}

const AV_CLASSES = [
  { key:"archer",  icon:"🏹", label:"Archer"  },
  { key:"warrior", icon:"⚔️", label:"Warrior" },
  { key:"elf",     icon:"🧝", label:"Elf"     },
  { key:"wizard",  icon:"🔮", label:"Wizard"  },
];
const AV_TONES = [
  { key:"light",  hex:"#FDDBB4", label:"Light"  },
  { key:"tan",    hex:"#D4956A", label:"Tan"    },
  { key:"medium", hex:"#8D5524", label:"Medium" },
  { key:"dark",   hex:"#3D1C02", label:"Dark"   },
];
const AV_GENDERS = [
  { key:"female", icon:"🌸", label:"Female" },
  { key:"male",   icon:"🛡️", label:"Male"   },
];
function buildAvatarFile(gender, char, variant, tone) {
  return `avatar_${char}_${variant}_${tone}_${gender}.png`;
}

function renderCharName() {
  const name = STATE.generatedName || "";
  return `
  <div class="screen screen-center">
    ${starsHTML()}
    <div class="login-card enter" style="max-width:480px">
      <img src="/swords.png" alt="⚔️" style="width:72px;height:72px;object-fit:contain;display:block;margin:0 auto 16px"/>
      <h2 class="logo-title" style="font-size:clamp(1.4rem,5vw,2rem)">Your Character Name</h2>
      <p class="logo-sub" style="font-size:0.92rem;margin-bottom:1.5rem">The Realm has chosen a name for you.<br>Reroll until you find one you love — then claim it forever.</p>
      <div class="char-name-generated" id="char-name-display">${name}</div>
      <div class="char-name-actions">
        <button class="btn btn-outline-sm" id="char-name-reroll">🎲 Reroll</button>
        <button class="btn btn-purple btn-lg" id="char-name-claim" ${!name ? "disabled" : ""}>
          <span>Claim This Name</span><span class="btn-arrow">→</span>
        </button>
      </div>
    </div>
  </div>`;
}

function renderNaming() {
  // Initialize option pools once per login session so they don't reshuffle on every mount()
  if (!STATE.namingOptions) {
    const sn = NAMES.slice().sort(() => Math.random() - 0.5);
    STATE.namingOptions = sn.slice(0, 6);
  }
  if (!STATE.epithetOptions) {
    const se = EPITHETS.slice().sort(() => Math.random() - 0.5);
    STATE.epithetOptions = se.slice(0, 6);
  }

  const selName    = STATE.genName    || null;
  const selEpithet = STATE.genEpithet;          // null = untouched, "" = skip, string = chosen
  const epithetChosen = selEpithet != null;     // user has interacted with the epithet section

  const previewText = selName
    ? (selEpithet ? `${selName} ${selEpithet}` : selName)
    : null;

  const nameGrid = STATE.namingOptions.map(n => `
    <button class="nm-pill${selName === n ? ' nm-pill-sel' : ''}" data-pick-name="${n}">${n}</button>
  `).join('');

  const epithetGrid = STATE.epithetOptions.map(e => `
    <button class="nm-pill nm-epithet-pill${selEpithet === e ? ' nm-pill-sel' : ''}" data-pick-epithet="${e}">${e}</button>
  `).join('') + `<button class="nm-pill nm-skip-pill${selEpithet === '' ? ' nm-pill-sel' : ''}" data-pick-skip>— Skip —</button>`;

  return `
  <div class="screen naming-screen">
    ${starsHTML()}
    <div class="nm-wrap">
      <div class="nm-modal enter">

        <div class="nm-header">
          <div class="nm-title">⚔️ Choose Your Name</div>
          <p class="nm-sub">This is who you will be in the Realm of ELA. Choose wisely.</p>
        </div>

        <div class="nm-preview${selName ? ' nm-preview-active' : ''}">
          <span class="nm-preview-lbl">YOUR NAME</span>
          <span class="nm-preview-val">${previewText || '—'}</span>
        </div>

        <div class="nm-section">
          <div class="nm-section-hdr">First Name <span class="nm-req">*</span></div>
          <div class="nm-grid">${nameGrid}</div>
          <button class="nm-reroll-btn" id="nm-reroll-name">🔄 New Names</button>
        </div>

        <div class="nm-section">
          <div class="nm-section-hdr">Epithet <span class="nm-opt">optional</span></div>
          <div class="nm-grid nm-epithet-grid">${epithetGrid}</div>
          <button class="nm-reroll-btn" id="nm-reroll-epithet">🔄 New Epithets</button>
        </div>

        <button class="nm-confirm-btn" id="nm-confirm" ${!selName ? 'disabled' : ''}>
          ${selName ? '⚔️ Enter the Realm' : 'Choose a first name to continue'}
        </button>

      </div>
    </div>
  </div>`;
}

// Flag-for-help modal (same behavior as before; shared by hub, session page and map).
// Jump Tool may move a Verdant Vale student into The Stone Kingdoms (the only land change the
// app supports — same as the automatic move at login). Not for students who already entered Land 2.
function canJumpIntoLand(student, land) {
  if (!land || land.id !== 2) return false;
  const ov = _overrides[String(student.id)] || {};
  return getLandPos(student).land === 1 && !ov.land2Entry;
}
// Class Settings → Expected Tile: land shown in the picker (teacher's pick, saved land, else most students).
function getExpectedTileUiLand(periods) {
  const pick = id => LANDS.find(l => l.id === id && (l.pathOrder || []).length);
  if (STATE.etLandId && pick(STATE.etLandId)) return pick(STATE.etLandId);
  if (getExpectedTileLand() && pick(getExpectedTileLand())) return pick(getExpectedTileLand());
  const counts = {};
  for (const p of (periods || [])) for (const s of (p.students || [])) {
    const lid = getLandPos(s).land; if (lid > 0) counts[lid] = (counts[lid] || 0) + 1;
  }
  const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  return pick(Number(best)) || pick(1) || LANDS[0];
}
// The land where most claimed students currently are (teacher screens default to it).
function getMostCommonStudentLand() {
  const counts = {};
  ((CLASS_DATA && CLASS_DATA.periods) || []).forEach(p => (p.students || []).forEach(st => {
    if (!(_overrides[String(st.id)] || {}).claimed) return;
    const l = getLandPos(st).land; if (l) counts[l] = (counts[l] || 0) + 1;
  }));
  const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  return LANDS.find(l => l.id === Number(best)) || LANDS.find(l => l.id === 1) || LANDS[0];
}
// Jump Tool land: teacher's pick, else the land most claimed students in this period are in.
function getJumpToolLand(students) {
  const chosen = STATE.jtLandId && LANDS.find(l => l.id === STATE.jtLandId);
  if (chosen) return chosen;
  const counts = {};
  (students || []).forEach(s => { const l = getLandPos(s).land; if (l) counts[l] = (counts[l] || 0) + 1; });
  const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  return LANDS.find(l => l.id === Number(best)) || LANDS.find(l => l.id === 1) || LANDS[0];
}
function renderHelpModal() {
  if (!STATE.helpModalOpen) return '';
  return `
    <div class="help-modal-overlay" id="help-modal-overlay">
      <div class="help-modal">
        <div class="help-modal-title">🚩 Flag for Help</div>
        <p class="help-modal-sub">What do you need help with? <span style="opacity:.6">(optional)</span></p>
        <textarea class="help-modal-input" id="help-modal-input" maxlength="200" rows="3" placeholder="Type your question or leave blank to just raise your flag…"></textarea>
        <div class="help-modal-btns">
          <button class="btn btn-outline-sm" id="help-modal-skip">Skip</button>
          <button class="btn btn-red" id="help-modal-send">🚩 Send Flag</button>
        </div>
      </div>
    </div>`;
}
function bindHelpModal() {
  const $ = id => document.getElementById(id);
  if (!($("help-modal-send") || $("help-modal-skip"))) return;
  const doFlag = (msg) => {
    STATE.helpFlagged = true;
    STATE.helpModalOpen = false;
    setHelpFlag(STATE.student.id, msg);
    logActivity(STATE.student.id, '🚩', msg ? `Flagged for help: ${msg.slice(0, 60)}` : 'Flagged for help');
    mount();
    const toast = document.createElement("div");
    toast.className = "toast"; toast.textContent = "🙋 Your teacher has been notified! Hang tight, hero.";
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  };
  $("help-modal-send") && $("help-modal-send").addEventListener("click", () => {
    doFlag(($("help-modal-input") || {}).value || '');
  });
  $("help-modal-skip") && $("help-modal-skip").addEventListener("click", () => doFlag(''));
  $("help-modal-overlay") && $("help-modal-overlay").addEventListener("click", (e) => {
    if (e.target === $("help-modal-overlay")) { STATE.helpModalOpen = false; mount(); }
  });
}
// Name used in student-facing messages ("…unless Ms. Odom directs you otherwise").
// Always Ms. Odom; the per-period teacher list in classData.json is left as is.
const REALM_TEACHER_NAME = 'Ms. Odom';
function getClassTeacherName() { return REALM_TEACHER_NAME; }
// Hub: the one clear route into today's lesson (plus a friendly notice when it isn't available).
function renderTodaysLessonEntry(student) {
  const info = getTodaysLessonInfo(student);
  const teacher = getClassTeacherName(student);
  const mapBtn = `<button class="today-map-btn" id="view-map-btn">🗺️ View overworld map</button>`;
  // One card: label on top, then [primary action | map] in a single row of equal height.
  const card = (label, main) => `<div class="today-quest">
      ${label ? `<div class="today-entry-label">${label}</div>` : ''}
      <div class="today-row">${main}${mapBtn}</div>
    </div>`;
  const note = msg => card('', `<div class="today-entry-note">📜 ${msg}</div>`);
  if (info.status === 'ok') {
    const blocked = info.relation === 'ahead' && !(info.move && info.move.safe);
    if (blocked) {
      const pos = getLandPos(student);
      const curTile = info.land.tiles.find(t => t.id === pos.tile);
      const curName = curTile ? sessionLabel(curTile).split(' · ')[0] : 'your current session';
      return card(`📜 Today: ${info.label}`,
        `<div class="today-main">
          <div class="today-entry-note today-entry-note-sm">Finish ${curName} first to reach today's lesson, or ask ${teacher} for help.</div>
          ${curTile ? `<button class="today-go-btn" id="today-lesson-btn" data-today-fallback="1">⚔️ Go to ${curName}</button>` : ''}
        </div>`);
    }
    const returning = info.started || info.relation === 'done';
    return card(`📜 Today: ${info.label}${info.relation === 'done' ? ' <span class="today-entry-done">✓ Completed</span>' : ''}`,
      `<button class="today-go-btn" id="today-lesson-btn">⚔️ ${returning ? "Return to today's lesson" : "Begin today's lesson"}</button>`);
  }
  if (info.status === 'other_land') return note(`Today's lesson is in ${info.land.name}. Use the overworld map to continue your journey.`);
  if (info.status === 'locked')     return note(`Today's lesson (${info.label}) is locked right now. ${teacher} will open it when it's time.`);
  if (info.status === 'capped')     return note(`Today's lesson (${info.label}) isn't open for your class yet.`);
  if (info.status === 'not_released') return note(`Today's lesson (${info.label}) isn't available yet. Check back soon!`);
  return note(`Today's lesson isn't available yet. You can still explore the overworld map.`);
}
// Open today's lesson page directly. Re-checks everything at click time.
function openTodaysLesson(useFallback) {
  const student = STATE.student;
  if (!student) return;
  // Driven only by the teacher's setting. (The map keeps its existing schedule auto-advance.)
  const info = getTodaysLessonInfo(student);
  const pos = getLandPos(student);
  let tile = null, land = null;
  if (info.status === 'ok') {
    land = info.land;
    if (info.relation === 'ahead') {
      if (info.move && info.move.safe) {
        // Move only the student's marker (never marks anything complete). Skipped sessions have
        // passed release dates, so they show as missed and stay open through catch-up.
        saveStudentOverride(student.id, { currentTile: info.tile.id });
        logActivity(student.id, '📍', `Moved to today's lesson: ${info.label}`);
        tile = info.tile;
      } else if (useFallback) {
        tile = land.tiles.find(t => t.id === pos.tile) || null;
      }
    } else {
      tile = info.tile;
    }
  }
  if (!tile || !land) { STATE.screen = "hub"; mount(); return; }
  // Open the tile on the same screen the map uses for it.
  if (tile.type === 'arrival') {
    STATE.arrivalTile = tile;
    STATE.arrivalLand = land;
    STATE.gateCarving = null;
    STATE.screen = "arrival-screen";
  } else if (['lesson', 'forge', 'studyHall', 'camp'].includes(tile.type)) {
    STATE.lessonTile = tile;
    STATE.lessonLand = land;
    STATE.lessonOpenedAt = Date.now();
    STATE.catchUpOpen = false;
    STATE.screen = "lesson-stop";
  } else {
    // Boss, writing event, etc. have their own entry flows — send the student to the map.
    STATE.screen = "quest-map";
  }
  mount();
  window.scrollTo(0, 0);
}

function renderHub() {
  const s = getMergedStudent(STATE.student);
  // Existing students who never picked a house: open "Choose Your House" over the hub.
  if (needsHouseOnHub(STATE.student) && !STATE.sg0GuildReveal) {
    STATE.sg0GuildReveal = "intro"; STATE.sg0SelectedHouse = null; STATE.sg0Tile = null;
  }

  // Init picker from saved data on first visit
  if (STATE.avClass === null) {
    const rawClass = s.avatarClass || s.character || "warrior";
    STATE.avGender  = s.avatarGender || "female";
    STATE.avClass   = rawClass === "fairy" ? "elf" : rawClass;
    STATE.avVariant = s.avatarStyle  || s.variant  || "01";
    STATE.avTone    = s.avatarSkinTone || s.skinTone || "light";
  }
  const avStep    = STATE.avStep;
  const avGender  = STATE.avGender || "female";
  const avClass   = STATE.avClass  || "warrior";
  const avVariant = STATE.avVariant || "01";
  const avTone    = STATE.avTone   || "light";

  // Live preview uses in-progress picker state
  const previewFile = buildAvatarFile(avGender, avClass, avVariant, avTone);
  // Resolve saved avatar — new fields take priority over legacy fields
  const savedClass  = (() => { const r = s.avatarClass || s.character || ""; return r === "fairy" ? "elf" : r; })();
  const savedStyle  = s.avatarStyle  || s.variant  || "";
  const savedTone   = s.avatarSkinTone || s.skinTone || "";
  const savedGender = s.avatarGender || "female";
  const savedHasNewFormat = savedClass && savedStyle && savedTone;
  const avatarFile = s.avatar || "avatar_blankchibi.png";
  const avatarUrl  = `/avatars/${savedHasNewFormat ? buildAvatarFile(savedGender, savedClass, savedStyle, savedTone) : avatarFile}`;
  // Cosmetics overrides (independent of picker state)
  const equippedFrameId         = getEquippedFrame(STATE.student);
  const equippedAvatarOverrideId = getEquippedAvatarOverride(STATE.student);
  const displayAvatarUrl = equippedAvatarOverrideId
    ? (COSMETIC_AVATARS.find(a => a.id === equippedAvatarOverrideId) ||
       MYSTERY_POOL.find(p => p.id === equippedAvatarOverrideId && p.type === 'avatar') ||
       {}).assetPath || avatarUrl
    : avatarUrl;
  const xpPct = Math.round((s.xp / s.xpNext) * 100);

  // Step breadcrumb
  const stepLabels = ["Gender","Class","Style","Skin Tone"];
  const stepsHTML = stepLabels.map((lbl, i) => {
    const n = i + 1;
    const cls = n < avStep ? "av-step-done" : n === avStep ? "av-step-cur" : "";
    return `${i>0?'<span class="av-step-sep">›</span>':''}<span class="av-step-label ${cls}">${n}. ${lbl}</span>`;
  }).join("");

  // Live preview block — fallback chain: new {class}_{style}_{tone}_{gender} → old no-gender → legacy no-tone
  const previewHTML = `
    <div class="av-live-preview">
      <img class="av-live-img" src="/avatars/${previewFile}"
        onerror="this.src='/avatars/avatar_${avClass}_${avVariant}_${avTone}.png';this.onerror=function(){this.src='/avatars/avatar_${avClass}_${avVariant}.png';this.onerror=null;}"
        alt="Preview" width="168" height="168"/>
      <span class="av-live-label">Preview</span>
    </div>`;

  // Step 1 — Gender
  const step1Body = `
    <div class="av-gender-grid">
      ${AV_GENDERS.map(g => `
        <button class="av-gender-card${avGender===g.key?" av-sel":""}" data-avgender="${g.key}">
          <span class="av-gender-icon">${g.icon}</span>
          <span class="av-class-name">${g.label}</span>
        </button>`).join("")}
    </div>`;

  // Step 2 — Class
  const step2Body = `
    <div class="av-class-grid">
      ${AV_CLASSES.map(c => `
        <button class="av-class-card${avClass===c.key?" av-sel":""}" data-avclass="${c.key}">
          <div class="av-class-icon-wrap">
            <img src="/icons/icon_${c.key}.png"
              onerror="this.src='/icons/icons_${c.key}.png';this.onerror=function(){this.style.opacity='.15'}"
              alt="${c.label}" width="96" height="96" loading="lazy"/>
          </div>
          <span class="av-class-name">${c.label}</span>
        </button>`).join("")}
    </div>`;

  // Step 3 — Style (2 variants per gender+class combination)
  const step3Body = `
    <div class="av-variant-grid">
      ${["01","02"].map(v => `
        <button class="av-variant-btn${avVariant===v?" av-sel":""}" data-avvariant="${v}">
          <img src="/avatars/avatar_${avClass}_${v}_light_${avGender}.png"
            onerror="this.src='/avatars/avatar_${avClass}_${v}_light.png';this.onerror=function(){this.src='/avatars/avatar_${avClass}_${v}.png';this.onerror=null;}"
            alt="Style ${parseInt(v)}" width="100" height="100" loading="lazy"/>
          <span>Style ${parseInt(v)}</span>
        </button>`).join("")}
    </div>`;

  // Step 4 — Skin Tone
  const step4Body = `
    <div class="av-tone-row">
      ${AV_TONES.map(t => `
        <button class="av-tone-btn${avTone===t.key?" av-sel":""}" data-avtone="${t.key}">
          <div class="av-tone-dot" style="background:${t.hex}"></div>
          <span>${t.label}</span>
        </button>`).join("")}
    </div>`;

  const stepBody = avStep===1 ? step1Body : avStep===2 ? step2Body : avStep===3 ? step3Body : step4Body;

  // Customize overlay — tabbed: avatar / title / companions
  const activeTitle = STATE.pendingTitle || s.title;
  const _lvlTitles = getClaimedLevelTitles(STATE.student);
  const _baseTitles = [..._lvlTitles, ...TITLE_OPTIONS];
  const titleOptions = _baseTitles.includes(s.title) ? _baseTitles : [s.title, ..._baseTitles];
  const sOv = getOverrides().students[String(s.id)] || {};
  const earnedCompanions = sOv.companions || [];
  const activeCompanion = STATE.pendingCompanion !== undefined ? STATE.pendingCompanion : (sOv.activeCompanion || null);
  const custTab = STATE.custTab || "avatar";

  const companionsTabHTML = `
    <div class="cust-section">
      <div class="cust-section-hdr">🐾 Companions <span style="font-size:10px;font-weight:600;opacity:.6">${earnedCompanions.length}/${COMPANIONS.length} collected</span></div>
      <div class="companion-grid">
        ${COMPANIONS.map(c => {
          const earned = earnedCompanions.includes(c.file);
          const isActive = activeCompanion === c.file;
          const border = COMPANION_RARITY_BORDER[c.rarity];
          return `<div class="companion-slot ${earned?"earned":"locked"}${isActive?" c-active":""}" style="border-color:${earned?border:"transparent"}" data-companion="${c.file}">
            <img src="/companions/${c.file}" alt="${c.name}" width="58" height="58" loading="lazy"/>
            <span class="c-name">${c.name}</span>
            <span class="c-rarity" style="color:${border}">${earned ? COMPANION_RARITY_LABEL[c.rarity] : "???"}</span>
          </div>`;
        }).join("")}
      </div>
    </div>`;

  const needsName = !s.characterName;
  const nameRowHTML = needsName ? `
    <div class="av-name-row">
      <div class="av-name-part">
        <span class="av-name-val">${STATE.genName || ""}</span>
        <button class="av-name-reroll-btn" id="reroll-name" title="Reroll name">↺</button>
      </div>
      <span class="av-name-sep">+</span>
      <div class="av-name-part">
        <span class="av-name-val">${STATE.genEpithet || ""}</span>
        <button class="av-name-reroll-btn" id="reroll-epithet" title="Reroll epithet">↺</button>
      </div>
    </div>` : "";

  const custHTML = STATE.customizeOpen ? `
    <div class="cust-overlay">
      <div class="cust-modal">
        <div class="cust-header">
          <span class="cust-header-title">${needsName ? "⚔️ Create Your Character" : "✨ Customize Character"}</span>
          ${needsName ? "" : `<button class="av-close-btn" id="cust-close">✕</button>`}
        </div>
        ${needsName ? "" : `<div class="cust-tabs">
          <button class="cust-tab${custTab==="avatar"?" active":""}" data-custtab="avatar">🎭 Avatar</button>
          <button class="cust-tab${custTab==="title"?" active":""}" data-custtab="title">👑 Title</button>
        </div>`}
        <div class="cust-body">
          ${!needsName && custTab==="title" ? `
          <div class="cust-section">
            <div class="cust-section-hdr">👑 Choose Title</div>
            <div class="title-grid">
              ${titleOptions.map(t => `
                <button class="title-card${activeTitle===t?" cust-active":""}" data-title="${t}">${t}</button>`).join("")}
            </div>
          </div>` : `
          <div class="cust-section">
            ${needsName ? `<div class="cust-section-hdr" style="margin-bottom:6px">✨ Your Character Name</div>${nameRowHTML}` : `<div class="cust-section-hdr">🎭 Choose Avatar</div>`}
            <div class="av-modal-nav">
              <div>${avStep > 1 ? `<button class="av-nav-btn" id="av-back-${avStep}">← Back</button>` : ""}</div>
              <div class="av-steps">${stepsHTML}</div>
              <div></div>
            </div>
            ${previewHTML}
            ${stepBody}
          </div>`}
        </div>
        <div class="cust-footer">
          <button class="cust-save-btn" id="cust-save" ${needsName && !STATE.genName ? "disabled" : ""}>
            ${needsName ? "⚔️ Enter the Realm" : "✓ Save Changes"}
          </button>
        </div>
      </div>
    </div>` : "";

  const _hp = calcHP(STATE.student);
  const stats = `<div class="stat-row">
    <span class="stat-lbl">HP</span>
    <div class="stat-track" style="background:#FEE2E2">
      <div class="stat-fill" style="background:#EF4444" data-w="${(_hp/10*100).toFixed(0)}"></div>
    </div>
    <span class="stat-val">${_hp}/10</span>
  </div>`;

  const craftReqs = getCraftRequests();
  const hasPendingPotion = !!craftReqs[String(s.id)];
  const equipped = getEquipped(STATE.student);
  const equippedSlots = getEquippedSlots(STATE.student);
  const equipInventory = getEquipInventory(STATE.student);
  const legacySlots = s.items.map((it, idx) => {
    const def = ITEMS[it] || { i:"❓", n: it };
    const usable = ['gold_pouch', ...Object.keys(POTIONS)].includes(it);   // retired stat potions: no effect (upgraded on login)
    const equippable = EQUIPPABLE.has(it);
    const isEquipped = equippable && !!equipped[it];
    const imgTag = def.img
      ? `<img class="item-img" src="/icons/${def.img}" alt="${def.n}" width="64" height="64" loading="lazy" onerror="this.style.display='none';this.nextSibling.style.display='block'"/><span style="display:none;font-size:22px">${def.i}</span>`
      : `<span style="font-size:28px">${def.i}</span>`;
    return `<div class="item-slot${usable?' item-usable':''}${isEquipped?' item-equipped':''}" title="${def.n}"
      ${usable  ? `data-use-item="${it}" data-item-idx="${idx}"` : ''}
      ${equippable ? `data-equip-item="${it}"` : ''}>
      ${imgTag}
      <span class="item-name">${def.n}</span>
      ${usable     ? `<span class="item-use-lbl">Tap to Use</span>` : ''}
      ${equippable ? `<span class="item-equip-lbl">${isEquipped ? '✓ Equipped' : 'Equip'}</span>` : ''}
    </div>`;
  });
  const _matSlots = getMaterialSlots(STATE.student);
  const _MATERIAL_DISPLAY = { feather:'Feather', gem:'Gem', leaf:'Leaf', rune:'Rune' };
  const matInvSlots = MATERIAL_VARIANTS.map(v => {
    const count = _matSlots[v] || 0;
    return `<div class="item-slot mat-inv-slot${count ? '' : ' mat-inv-empty'}" title="${_MATERIAL_DISPLAY[v]}">
      <img src="/materials/material_${v}.png" alt="${_MATERIAL_DISPLAY[v]}" class="mat-inv-img" style="${count ? '' : 'filter:grayscale(100%) opacity(35%)'}" onerror="this.style.display='none'"/>
      <span class="mat-inv-count">${count ? '×'+count : '0'}</span>
    </div>`;
  });
  const totalSlots = Math.max(8, legacySlots.length + matInvSlots.length);
  const emptyCount = totalSlots - legacySlots.length - matInvSlots.length;
  const invSlots = [
    ...legacySlots,
    ...matInvSlots,
    ...Array(emptyCount).fill(`<div class="item-slot empty"></div>`)
  ].join("");

  const ownedWeapons      = equipInventory.filter(id => getEquipItemDef(id).type === 'weapon');
  const ownedShields      = equipInventory.filter(id => getEquipItemDef(id).type === 'shield');
  const ownedCollectibles = equipInventory.filter(id => getEquipItemDef(id).type === 'accessory');
  const ownedSeasonalBadges = getSeasonalBadges(STATE.student);
  const ownedSpecialBadges  = getSpecialBadges(STATE.student);
  const activeSeasonForHub  = getActiveSeasonalSet();
  const weaponEquippedId  = equippedSlots['weapon'];
  const shieldEquippedId  = equippedSlots['shield'];

  function _equipPickerSlot(equippedId, label, phIcon, ownedItems, openAttr, ghostImg) {
    if (equippedId) {
      const def = getEquipItemDef(equippedId);
      return `<div class="equip-slot equip-slot-on equip-slot-new equip-slot-equipped" style="--tier-color:${def.tierColor}" ${openAttr}>
        <img src="${def.img}" alt="${def.n}" class="equip-slot-main-img" onerror="this.style.display='none';this.nextSibling.style.display='block'"/>
        <span style="display:none;font-size:48px;line-height:1">${def.icon}</span>
        <span class="equip-slot-sub">✓ Equipped</span>
      </div>`;
    }
    return `<div class="equip-slot${ownedItems.length ? ' equip-slot-off' : ' equip-slot-empty'}" ${openAttr}>
      <div class="equip-slot-img">
        ${ghostImg ? `<img src="${ghostImg}" class="equip-slot-ghost" alt="" aria-hidden="true"/>` : ''}
      </div>
      ${ownedItems.length ? `<span class="equip-slot-owned-badge">${ownedItems.length}</span>` : ''}
    </div>`;
  }

  const equipSlotsHTML = [
    _equipPickerSlot(weaponEquippedId, 'Weapon', '⚔️', ownedWeapons, 'data-open-weapon-picker', '/equipment/weapon_valeblade_common.png'),
    `<div class="equip-slot equip-slot-crafting" data-open-crafting title="Crafting Table">
      <div class="equip-slot-img" style="display:flex;align-items:center;justify-content:center">
        <img src="/equipment/craft_anvil.png" alt="Crafting Table" style="width:90px;height:90px;object-fit:contain" onerror="this.outerHTML='<span style=&quot;font-size:36px;line-height:1&quot;>⚗️</span>'"/>
      </div>
      <span class="equip-slot-sub" style="margin-top:2px;font-size:10px;font-weight:700;color:var(--purple);letter-spacing:.3px">Crafting</span>
    </div>`,
    `<div class="equip-slot equip-slot-collectibles${ownedCollectibles.length ? '' : ' equip-slot-empty'}" data-open-collectibles>
      <div class="equip-slot-img">
        <img src="/equipment/accessory_bag.png" alt="Collectibles" style="object-fit:contain" onerror="this.style.display='none'"/>
      </div>
      ${ownedCollectibles.length ? `<span class="equip-slot-owned-badge">${ownedCollectibles.length}</span>` : ''}
    </div>`
  ].join('');

  const _trophyOv = _overrides[String(s.id)] || {};
  const _stdBossState = _trophyOv.standardBossState || {};
  const _bossStatusMap = _trophyOv.bossStatus || {};
  const _gateBossStateMap = _trophyOv.gateBossState || {};
  const _studentLand = getLandPos(s).land || 1;

  // Derive trophy grid from LANDS — show all lands the student has entered
  const _trophyLands = LANDS.filter(l => l.id <= _studentLand && (l.standardBosses || l.gateBosses));
  const trophyGridHTML = _trophyLands.map(tl => {
    const tlStd = tl.standardBosses || {};
    const tlGate = tl.gateBosses || {};

    // Standard boss cells: medal-icon display (no trophy images)
    const stdCells = Object.entries(tlStd).map(([bk, boss]) => {
      const st         = _stdBossState[bk] || {};
      const medalLevel = getMedalLevel(st);
      const sealEarned = st.status === 'defeated';
      const sealReq    = st.status === 'mastery_requested';
      const sealAvail  = st.status === 'mastery_available';
      const bkTitle    = bk.charAt(0).toUpperCase() + bk.slice(1);
      const tapAttr    = sealAvail ? ` data-trophy-req="${bk}"` : '';
      const displayLevel = sealEarned ? 'gold' : medalLevel;
      const cellClass  = displayLevel ? `medal-cell medal-${displayLevel}` : 'medal-cell medal-locked';
      const tierLabel  = sealEarned  ? 'Seal Earned ⭐'
        : sealReq    ? 'Seal Requested'
        : sealAvail  ? 'Request Seal ✦'
        : medalLevel ? (medalLevel.charAt(0).toUpperCase() + medalLevel.slice(1))
        : 'Unearned';
      const iconHTML   = displayLevel
        ? `<span class="medal-emoji">${MEDAL_EMOJI[displayLevel]}</span>`
        : `<span class="medal-locked-icon">🏅</span>`;
      return `<div class="${cellClass}"${tapAttr}>
        <div class="medal-icon-wrap">${iconHTML}</div>
        <div class="medal-name">${bkTitle}</div>
        ${boss.standard ? `<div class="medal-std">${boss.standard}</div>` : ''}
        <div class="medal-tier">${tierLabel}</div>
      </div>`;
    }).join('');

    // Gate boss trophy cells
    const gateCells = Object.entries(tlGate).map(([bk, boss]) => {
      const gst = _gateBossStateMap[bk] || {};
      const trophyEarned  = !!(gst.trophyEarned);
      const firstTry      = !!(gst.firstTryPass);
      const noTrophy      = gst.status === 'no_trophy';
      const bkTitle       = bk.charAt(0).toUpperCase() + bk.slice(1);
      const imgSrc        = `/trophies/trophy_${bk}.jpeg`;
      const cellClass     = trophyEarned ? 'trophy-earned' : noTrophy ? 'trophy-locked' : 'trophy-locked';
      return `<div class="trophy-cell ${cellClass}">
        <div class="trophy-img-wrap" style="position:relative">
          <img src="${imgSrc}" class="trophy-img" alt="${bkTitle}" onerror="this.style.display='none'"/>
          ${!trophyEarned ? '<div class="trophy-lock">' + (noTrophy ? '✗' : '🔒') + '</div>' : ''}
          ${trophyEarned && firstTry ? '<div class="trophy-seal-badge" style="background:rgba(251,191,36,.9);color:#1f2937" title="First Try!">★</div>' : ''}
        </div>
        <div class="trophy-name">${bkTitle}</div>
        <div class="trophy-std-tag">Gate Trophy</div>
      </div>`;
    }).join('');

    // Final boss (dungeon tile in pathOrder last position)
    const dungeonTile = tl.tiles && tl.tiles.find(t => t.type === 'dungeon');
    const dungeonCell = dungeonTile ? (() => {
      const dKey = `${tl.id}_${dungeonTile.id}`;
      const dStatus = (_bossStatusMap[dKey] === 'confirmed');
      const imgSrc  = `/trophies/trophy_final_${tl.id}.png`;
      return `<div class="trophy-cell ${dStatus ? 'trophy-earned' : 'trophy-locked'}">
        <div class="trophy-img-wrap" style="position:relative">
          <img src="${imgSrc}" class="trophy-img" alt="${dungeonTile.name||'Final Boss'}" onerror="this.style.display='none'"/>
          ${!dStatus ? '<div class="trophy-lock">🔒</div>' : ''}
        </div>
        <div class="trophy-name">${dungeonTile.name || 'Final Boss'}</div>
        <div class="trophy-std-tag">Final Prize</div>
      </div>`;
    })() : '';

    return `<div class="trophy-land-section">
      <div class="trophy-land-label">${tl.name}</div>
      <div class="trophy-grid">${stdCells}${gateCells}${dungeonCell}</div>
    </div>`;
  }).join('');

  const actEntries = getActivityLog(STATE.student.id);
  const actFeedHTML = actEntries.length
    ? actEntries.map(e => {
        const d = new Date(e.ts);
        const timeStr = d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
        const dateStr = d.toLocaleDateString([], {month:'short', day:'numeric'});
        return `<div class="act-entry">
          <span class="act-icon">${e.icon}</span>
          <span class="act-msg">${e.message}</span>
          <span class="act-time">${dateStr} ${timeStr}</span>
        </div>`;
      }).join('')
    : `<p class="act-empty">No activity yet — start your quest!</p>`;

  return `
  <div class="screen hub-screen">
    ${starsHTML()}
    <div class="hub-wrap">
      <div class="hub-header enter">
        <button class="btn-back" id="hub-logout">🚪 Log Out</button>
        <div class="hub-badge">⚔️ The Realm of ELA</div>
      </div>
      <div class="hub-inv-bosses">
        <!-- Left panel: Avatar + Equipment -->
        <div class="hub-panel char-card-unified enter" style="animation-delay:.05s">
          <div class="char-card-cols">
            <div class="char-col-identity">
              <div class="char-name-row">
                <div class="char-name">${getCharName(STATE.student)}</div>
                <button class="id-cust-btn" id="cust-btn" title="Customize Character">
                  <img src="/icons/icon_pencil.png" alt="Customize" width="18" height="18"/>
                </button>
              </div>
              ${activeTitle ? `<div class="char-title-badge">👑 ${activeTitle}</div>` : ''}
              <div class="char-avatar-area">
                <div class="char-avatar-wrap">
                  ${(() => {
                    const _frameDef = equippedFrameId
                      ? (COSMETICS_MANIFEST.find(f => f.id === equippedFrameId) ||
                         MYSTERY_POOL.find(p => p.id === equippedFrameId && p.type === 'frame') || null)
                      : null;
                    if (_frameDef) {
                      const isSpecialAvatar = !!equippedAvatarOverrideId;
                      const innerScale = isSpecialAvatar
                        ? (_frameDef.specialAvatarInnerScale || 0.87)
                        : (_frameDef.innerScale || 0.70);
                      const innerPct = Math.round(innerScale * 100) + '%';
                      return `<div class="avatar-hub-frame-wrap">
                        <img src="${displayAvatarUrl}" style="width:${innerPct};height:${innerPct};border-radius:50%;object-fit:contain;flex-shrink:0;z-index:1" alt="Avatar"/>
                        <img src="${_frameDef.assetPath||''}" class="avatar-frame-overlay" alt="Frame" onerror="this.style.display='none'"/>
                      </div>`;
                    }
                    const _avGOv = getOverrides().students[String(s.id)] || {};
                    const _avHKey = getStudentHouse(_avGOv);
                    const _avHouseData = _avHKey ? getHouseData(_avHKey) : null;
                    const _avColor = _avHouseData ? _avHouseData.color : '#3B1F8C';
                    const _avBg = `radial-gradient(ellipse at 45% 40%, ${_avColor}28 0%, ${_avColor}88 100%)`;
                    return `<div class="avatar-ring-xl" style="overflow:hidden;padding:0;position:relative;background:${_avBg};border-color:${_avColor};box-shadow:0 6px 24px ${_avColor}59">
                      <img src="${displayAvatarUrl}" class="hub-avatar-img" alt="Avatar" width="250" height="250"/>
                    </div>`;
                  })()}
                </div>
                <div class="char-companion-slot${activeCompanion ? '' : ' char-companion-empty'}" id="companion-slot-btn" title="Choose companion">
                  ${activeCompanion ? `<img src="/companions/${activeCompanion}" alt="companion" width="65" height="65"/>` : `<span style="font-size:22px;opacity:.35">🐾</span>`}
                  <span class="char-companion-name">${activeCompanion ? companionByFile(activeCompanion).name : 'Companion'}</span>
                </div>
              </div>
            </div>
            <div class="char-col-equip">
              <div class="equip-slot-col">${equipSlotsHTML}</div>
            </div>
          </div>
        </div>
        <!-- Right panel: Battle Stats -->
        <div class="hub-panel char-stats-panel enter" style="animation-delay:.08s">
          <div class="char-col-stats">
            <div class="char-col-hdr">Battle Stats</div>
            ${stats}
            <div class="xp-sect" style="margin-top:10px;padding-top:10px">
              <div class="xp-hdr"><span class="xp-lbl">✨ XP</span><span class="xp-nums">${s.xp} / ${s.xpNext}</span></div>
              <div class="xp-track">
                <div class="xp-fill" data-w="${xpPct}"></div>
                <span class="xp-pct">${xpPct}%</span>
              </div>
              <div class="gold-sect">
                <div class="gold-sect-top">
                  <span class="gold-display">🪙 ${getGold(STATE.student)} Gold</span>
                </div>
                <button class="shop-open-btn" id="open-shop-btn">🏪 Visit Shop</button>
              </div>
            </div>
            <div class="stats-footer-divider"></div>
            ${renderHubJourneyStrip(STATE.student)}
            ${(() => {
              const _gOv = getOverrides().students[String(s.id)] || {};
              const _hKey = getStudentHouse(_gOv);
              const _h = _hKey ? getHouseData(_hKey) : null;
              if (!_h) return '';
              const _hasDetails = !!((_h.motto || _h.values || _h.chant));
              return `<div class="guild-banner-compact" style="border-color:${_h.color};background:${_h.color}18">
                <img class="guild-banner-crest-sm" src="${_h.crest}" alt="${_h.name}" width="28" height="28" onerror="this.style.display='none'"/>
                <div class="guild-hub-info">
                  <div class="guild-hub-header">
                    <span class="guild-banner-label-sm">HOUSE</span>
                    <span class="guild-hub-name" style="color:${_h.color}">${_h.name}</span>
                  </div>
                  ${_hasDetails ? `<button class="guild-hub-toggle" id="guild-hub-toggle">▼ Details</button>
                  <div class="guild-hub-details" id="guild-hub-details">
                    ${_h.motto ? `<div class="guild-hub-motto">"${_h.motto}"</div>` : ''}
                    ${_h.values ? `<div class="guild-hub-values">${_h.values}</div>` : ''}
                    ${_h.chant ? `<div class="guild-hub-chant" style="color:${_h.color}">${_h.chant}</div>` : ''}
                  </div>` : ''}
                </div>
              </div>`;
            })()}
          </div>
        </div>
      </div>
      <div class="hub-actions enter" style="animation-delay:.2s">
        ${renderTodaysLessonEntry(STATE.student)}
        ${(() => {
          const invites = getSQInvites(STATE.student.id);
          const pendingCount = Object.values(invites).filter(i => i.status === 'pending').length;
          if (!pendingCount) return '';
          return `<button class="btn sq-invite-badge" id="sq-invite-badge">📨 Quest Invite (${pendingCount})</button>`;
        })()}
      </div>
      <div class="character-hub-two-col-row">
      <div class="hub-panel inv-panel-wrap enter" style="animation-delay:.12s">
        <div class="panel-title">🎒 Inventory</div>
        ${renderChestShelf(STATE.student)}
        <div class="inv-grid">${invSlots}</div>
        ${hasPendingPotion ? `<div class="brew-pending" style="margin-top:8px">⏳ Crafting request sent — awaiting teacher approval</div>` : ''}
      </div>
      <div class="hub-panel boss-panel-wrap enter" style="animation-delay:.16s">
        <div class="panel-title">🏆 Achievements</div>
        ${(() => {
          const _achOv = _overrides[String(s.id)] || {};
          const _achStd = _achOv.standardBossState || {};
          const _achGate = _achOv.gateBossState || {};
          const _achBoss = _achOv.bossStatus || {};
          let medalCount = 0, trophyCount = 0;
          LANDS.forEach(l => {
            Object.keys(l.standardBosses || {}).forEach(bk => {
              if (getMedalLevel(_achStd[bk] || {})) medalCount++;
            });
            Object.keys(l.gateBosses || {}).forEach(bk => {
              if ((_achGate[bk] || {}).trophyEarned) trophyCount++;
            });
            const dt = l.tiles && l.tiles.find(t => t.type === 'dungeon');
            if (dt && _achBoss[`${l.id}_${dt.id}`] === 'confirmed') trophyCount++;
          });
          return `<div class="hub-ach-compact">
            <div class="hub-ach-counts">
              <div class="hub-ach-count-pill">
                <div class="hub-ach-count-num">${medalCount}</div>
                <div class="hub-ach-count-lbl">Medals</div>
              </div>
              <div class="hub-ach-count-pill">
                <div class="hub-ach-count-num">${trophyCount}</div>
                <div class="hub-ach-count-lbl">Trophies</div>
              </div>
            </div>
            <button class="btn btn-outline-sm" id="open-achievements-btn" style="width:100%;margin-top:4px">View Achievements →</button>
          </div>`;
        })()}
      </div>
        ${(() => {
          const activeSQ = getActiveSideQuests(STATE.student);
          const activeEntries = Object.entries(activeSQ);
          const ov = _overrides[String(STATE.student.id)] || {};
          const completedSQ = ov.completedQuests || [];
          const pos = getLandPos(STATE.student);
          const curLand = getLandData(pos.land);
          const curTile = curLand.tiles.find(t => t.id === pos.tile);
          const completedIds = pos.completed || [];
          const lastCompletedLesson = [...completedIds].reverse()
            .map(id => curLand.tiles.find(t => t.id === id))
            .find(t => t && t.type === 'lesson');
          const questTile = (curTile && curTile.type === 'lesson') ? curTile : lastCompletedLesson;
          const completedKeys = new Set((completedSQ || []).map(c => c.key));
          const availQuests = [];
          if (questTile && getCollabQuestsEnabled()) {
            const collabKey = `${questTile.id}_collab`;
            if (!activeSQ[collabKey] && !completedKeys.has(collabKey))
              availQuests.push({ key: collabKey, q: resolveCollabQuest(questTile.id, questTile), type:'collab', tileId: questTile.id, landId: curLand.id });
          }
          const _hwQuest = getHomeworkQuest();
          if (_hwQuest && !activeSQ['hw_weekly'] && !completedKeys.has('hw_weekly')) {
            availQuests.push({ key:'hw_weekly', q:{ title:'📚 Weekly Homework', desc:_hwQuest.text, xp:20 }, type:'homework', tileId:null, landId:null });
          }
          const tab = STATE.questJournalTab || 'active';
          const tabs = ['available','active','completed'].map(t =>
            `<button class="qj-tab${tab===t?' qj-tab-active':''}" data-qj-tab="${t}">${t==='available'?'Available':t==='active'?'Active':'Completed'}</button>`
          ).join('');
          const _reteachDirs = ((_overrides[String(STATE.student.id)] || {}).reteachDirectives) || {};
          const reteachCards = Object.entries(_reteachDirs)
            .filter(([, d]) => !d.studentDone)
            .map(([tileId, d]) => {
              const rTile = findTileById(parseInt(tileId));
              const _rBs = BOSS_SCHEDULE[String(tileId)];
              const tileName = (_rBs && _rBs.bossName) || (rTile && rTile.skill) || (rTile && rTile.name) || `Tile ${tileId}`;
              return `<div class="sq-hub-card sq-reteach-card">
                <div class="sq-hub-type">🔄 Reteach Assigned</div>
                <div class="sq-hub-name">${tileName}</div>
                <div class="sq-hub-desc">${d.text}${d.link ? ` — <a href="${d.link}" target="_blank" rel="noopener" style="color:#6D28D9;font-weight:700">View Resource ↗</a>` : ''}</div>
                <div class="sq-hub-footer">
                  <button class="btn-reteach-done" data-reteach-tile="${tileId}">✓ I completed this</button>
                </div>
              </div>`;
            }).join('');
          const _sqCards = activeEntries.map(([key, e]) => {
                const activeTileId = parseInt(key.split('_')[0]);
                const q = e.type === 'collab'
                  ? resolveCollabQuest(activeTileId, findTileById(activeTileId))
                  : e.type === 'homework'
                  ? { title:'📚 Weekly Homework', desc:(_settings && _settings.homeworkQuest && _settings.homeworkQuest.text) || '', xp:20 }
                  : { title:'Art Quest', desc:'', xp:10 };
                const typeIcon = e.type === 'collab' ? '🤝' : e.type === 'homework' ? '📚' : '🎨';
                const typeLabel = e.type === 'collab' ? 'Collaborative' : e.type === 'homework' ? 'Homework' : 'Art';
                return `<div class="sq-hub-card">
                  <div class="sq-hub-type">${typeIcon} ${typeLabel}</div>
                  <div class="sq-hub-name">${q.title}</div>
                  <div class="sq-hub-desc">${q.desc}</div>
                  <div class="sq-hub-footer">
                    <span class="sq-hub-xp">+${q.xp} XP</span>
                    ${e.type !== 'homework' ? `<button class="sq-view-lesson-btn" data-sq-tile="${activeTileId}" data-sq-land="${e.landId || ''}">📖 View Lesson</button>` : ''}
                    <button class="btn-sq-complete" data-sq-key="${key}">✓ Mark Complete</button>
                  </div>
                </div>`;
              }).join('');
          const activeContent = (reteachCards || _sqCards)
            ? reteachCards + _sqCards
            : `<div class="sq-empty">No active quests — accept some from your current lesson!</div>`;
          const availContent = availQuests.length
            ? availQuests.map(({key, q, type, tileId, landId}) => {
                const _availIcon = type === 'homework' ? '📚' : '🤝';
                const _availLabel = type === 'homework' ? 'Homework' : 'Collaborative';
                return `<div class="sq-hub-card">
                  <div class="sq-hub-type">${_availIcon} ${_availLabel}</div>
                  <div class="sq-hub-name">${q.title}</div>
                  <div class="sq-hub-desc">${q.desc}</div>
                  <div class="sq-hub-footer">
                    <span class="sq-hub-xp">+${q.xp} XP</span>
                    ${tileId ? `<button class="sq-view-lesson-btn" data-sq-tile="${tileId}" data-sq-land="${landId || ''}">📖 View Lesson</button>` : ''}
                    <button class="ls-sq-accept-btn" data-sq-key="${key}" data-sq-idx="0" data-sq-type="${type}" data-sq-tile="${tileId || 0}" data-sq-land="${landId || ''}">Accept</button>
                  </div>
                </div>`;
              }).join('')
            : `<div class="sq-empty">No quests available right now — complete your current tile first!</div>`;
          const completedContent = completedSQ.length
            ? [...completedSQ].reverse().map(c => {
                const typeIcon = c.type === 'collab' ? '🤝' : c.type === 'homework' ? '📚' : '🎨';
                const typeLabel = c.type === 'collab' ? 'Collaborative' : c.type === 'homework' ? 'Homework' : 'Art';
                const doneTileId = (c.type !== 'homework' && c.key) ? parseInt(c.key.split('_')[0]) : null;
                return `<div class="sq-hub-card sq-done-card">
                  <div class="sq-hub-type">${typeIcon} ${typeLabel}</div>
                  <div class="sq-hub-name">${c.title}</div>
                  <div class="sq-hub-footer">
                    <span class="sq-hub-xp">+${c.xp} XP</span>
                    ${doneTileId ? `<button class="sq-view-lesson-btn" data-sq-tile="${doneTileId}" data-sq-land="${c.landId || ''}">📖 View Lesson</button>` : ''}
                    <span class="sq-done-badge">✓ Done</span>
                  </div>
                </div>`;
              }).join('')
            : `<div class="sq-empty">No completed quests yet — keep adventuring!</div>`;
          return `<div class="hub-panel sq-hub-panel enter" style="animation-delay:.25s">
            <div class="panel-title">📜 Quest Journal</div>
            <div class="qj-tabs">${tabs}</div>
            <div class="qj-body">
              ${tab === 'available' ? availContent : tab === 'active' ? activeContent : completedContent}
            </div>
          </div>`;
        })()}
        <div class="hub-panel act-feed-panel enter" style="animation-delay:.28s">
          <div class="panel-title">📰 Activity Feed</div>
          <div class="act-feed">${actFeedHTML}</div>
        </div>
      </div>
      ${STATE.craftingOpen ? (() => {
        const RARITY_COLOR  = { common:'#6B7280', rare:'#3B82F6', epic:'#8B5CF6', legendary:'#F59E0B' };
        const RARITY_LABEL  = { common:'Common', rare:'Rare', epic:'Epic', legendary:'Legendary' };
        const CATEGORY_META = {
          weapon: { icon:'⚔️', label:'Weapons',   desc:'Equip powerful arms for battle' },
          frame:  { icon:'🖼️', label:'Frames',    desc:'Decorate your character portrait' },
          avatar: { icon:'👤', label:'Avatars',   desc:'Unlock alternative characters' },
        };
        const materials = getMaterials(STATE.student);
        const gold      = getGold(STATE.student);
        const owned     = new Set(getUnlockedCosmetics(STATE.student));
        const ownedEquip = new Set((_overrides[String(STATE.student.id)] || {}).items || []);
        const cTab = STATE.craftingTab || 'craft';

        const topTabs = `<div class="crafting-top-tabs">
          <button class="crafting-top-tab${cTab==='craft'?' crafting-top-tab-active':''}" data-crafting-tab="craft">⚗️ Craft</button>
          <button class="crafting-top-tab${cTab==='items'?' crafting-top-tab-active':''}" data-crafting-tab="items">🎒 My Items</button>
        </div>`;

        // ── My Items tab ──────────────────────────────────────────────────
        if (cTab === 'items') {
          const cosmSubTab = STATE.cosmTab || 'frames';
          const equippedFrame  = getEquippedFrame(STATE.student);
          const equippedAvatar = getEquippedAvatarOverride(STATE.student);
          const _cosmSlot = (id, assetPath, displayName, unlocked, isEquipped, equipAttr) =>
            '<div class="cosm-slot' + (unlocked ? '' : ' cosm-locked') + (isEquipped ? ' cosm-equipped' : '') + '" '
            + (unlocked ? equipAttr + '="' + id + '"' : '') + '>'
            + '<div class="cosm-img-wrap">'
            + '<img src="' + assetPath + '" alt="' + displayName + '" width="64" height="64" '
            + 'style="object-fit:contain' + (unlocked ? '' : ';filter:grayscale(100%) opacity(35%)') + '" onerror="this.style.display=\'none\'">'
            + (isEquipped ? '<span class="cosm-check">✓</span>' : '')
            + '</div>'
            + '<span class="cosm-name">' + (unlocked ? displayName : '???') + '</span>'
            + (unlocked ? '<span class="cosm-action">' + (isEquipped ? 'Unequip' : 'Equip') + '</span>'
                        : '<span class="cosm-locked-lbl">Locked</span>')
            + '</div>';

          const framesGrid = '<div class="cosm-grid">'
            + COSMETICS_MANIFEST.map(c =>
                _cosmSlot(c.id, c.assetPath, c.displayName, isCosmeticUnlocked(STATE.student, c), equippedFrame === c.id, 'data-equip-frame')
              ).join('')
            + '</div>';

          const revertBtn = equippedAvatar
            ? '<button class="cosm-revert-btn" id="cosm-revert-avatar">↩ Revert to My Character</button>' : '';
          const avatarsGrid = revertBtn + '<div class="cosm-grid">'
            + COSMETIC_AVATARS.map(av =>
                _cosmSlot(av.id, av.assetPath, av.displayName, isCosmeticUnlocked(STATE.student, av), equippedAvatar === av.id, 'data-equip-avatar')
              ).join('')
            + '</div>';

          const cosmSubToggle = '<div class="cosm-subtabs">'
            + '<button class="cosm-subtab' + (cosmSubTab==='frames'?' cosm-subtab-active':'') + '" data-cosmtab="frames">🖼️ Frames</button>'
            + '<button class="cosm-subtab' + (cosmSubTab==='avatars'?' cosm-subtab-active':'') + '" data-cosmtab="avatars">🧙 Avatars</button>'
            + '</div>';

          const activeGrid = cosmSubTab === 'frames' ? framesGrid : avatarsGrid;

          return `<div class="crafting-overlay" id="crafting-overlay">
            <div class="crafting-modal crafting-modal-lg">
              <button class="crafting-close" id="crafting-close">✕</button>
              <div class="crafting-title">⚗️ Crafting Station</div>
              ${topTabs}
              ${cosmSubToggle}
              <div class="equip-picker-list" style="margin-top:0">
                ${activeGrid}
              </div>
            </div>
          </div>`;
        }

        // ── Craft tab ─────────────────────────────────────────────────────
        if (STATE.craftingStep === 1) {
          return `<div class="crafting-overlay" id="crafting-overlay">
            <div class="crafting-modal crafting-modal-lg">
              <button class="crafting-close" id="crafting-close">✕</button>
              <div class="crafting-title">⚗️ Crafting Station</div>
              ${topTabs}
              <div class="crafting-resources">
                <span class="craft-res-chip">🧪 ${materials} Materials</span>
                <span class="craft-res-chip">🪙 ${gold} Gold</span>
              </div>
              <div class="crafting-subtitle">What would you like to craft?</div>
              <div class="crafting-category-grid">
                ${Object.entries(CATEGORY_META).map(([key, meta]) => `
                  <div class="crafting-cat-card" data-craft-cat="${key}">
                    <span class="crafting-cat-icon">${meta.icon}</span>
                    <span class="crafting-cat-label">${meta.label}</span>
                    <span class="crafting-cat-desc">${meta.desc}</span>
                  </div>`).join('')}
              </div>
            </div>
          </div>`;

        } else if (STATE.craftingStep === 2) {
          const recipes = CRAFT_RECIPES.filter(r => r.category === STATE.craftingCategory);
          const catMeta = CATEGORY_META[STATE.craftingCategory] || { icon:'⚗️', label:'Items' };
          const byRarity = ['common','rare','epic','legendary'];
          const sections = byRarity.map(rar => {
            const items = recipes.filter(r => r.rarity === rar);
            if (!items.length) return '';
            const cost = RARITY_COST[rar];
            const canAfford = materials >= cost.materials && gold >= cost.gold;
            return `<div class="craft-rarity-section">
              <div class="craft-rarity-hdr" style="color:${RARITY_COLOR[rar]}">
                <span class="craft-rarity-dot" style="background:${RARITY_COLOR[rar]}"></span>
                ${RARITY_LABEL[rar]} — <span class="craft-cost-badge">🧪 ${cost.materials}M · 🪙 ${cost.gold}G</span>
              </div>
              <div class="craft-item-grid">
                ${items.map(r => {
                  const isOwned = r.type === 'cosmetic' ? owned.has(r.id) : ownedEquip.has(r.id);
                  return `<div class="craft-item-card ${isOwned ? 'craft-item-owned' : canAfford ? '' : 'craft-item-cant-afford'}" data-craft-pick="${r.id}" ${isOwned ? 'data-craft-owned' : ''}>
                    <div class="craft-item-img-wrap">
                      <img src="${r.assetPath}" alt="${r.name}" width="56" height="56" loading="lazy" onerror="this.style.opacity='.15'"/>
                    </div>
                    <span class="craft-item-name">${r.name}</span>
                    ${isOwned ? `<span class="craft-item-badge craft-item-badge-owned">Owned</span>` : !canAfford ? `<span class="craft-item-badge craft-item-badge-locked">Can't afford</span>` : ''}
                  </div>`;
                }).join('')}
              </div>
            </div>`;
          }).join('');
          return `<div class="crafting-overlay" id="crafting-overlay">
            <div class="crafting-modal crafting-modal-lg">
              <button class="crafting-back" id="crafting-back">← Back</button>
              <button class="crafting-close" id="crafting-close">✕</button>
              <div class="crafting-title">${catMeta.icon} ${catMeta.label}</div>
              <div class="crafting-resources">
                <span class="craft-res-chip">🧪 ${materials} Materials</span>
                <span class="craft-res-chip">🪙 ${gold} Gold</span>
              </div>
              <div class="craft-item-list">${sections}</div>
            </div>
          </div>`;

        } else {
          const recipe = CRAFT_RECIPES.find(r => r.id === STATE.craftingSelected);
          if (!recipe) return '';
          const cost = RARITY_COST[recipe.rarity];
          const canAfford = materials >= cost.materials && gold >= cost.gold;
          return `<div class="crafting-overlay" id="crafting-overlay">
            <div class="crafting-modal">
              <button class="crafting-back" id="crafting-back">← Back</button>
              <button class="crafting-close" id="crafting-close">✕</button>
              <div class="crafting-title">⚗️ Confirm Craft</div>
              <div class="crafting-selected-card">
                <div class="craft-confirm-img-wrap">
                  <img src="${recipe.assetPath}" alt="${recipe.name}" width="80" height="80" onerror="this.style.opacity='.15'"/>
                </div>
                <span class="crafting-card-name" style="font-size:17px;margin-top:8px">${recipe.name}</span>
                <span class="craft-rarity-pill" style="color:${RARITY_COLOR[recipe.rarity]};border-color:${RARITY_COLOR[recipe.rarity]}">${RARITY_LABEL[recipe.rarity]}</span>
                <div class="craft-confirm-cost">
                  <span class="craft-cost-line ${materials < cost.materials ? 'craft-cost-short' : ''}">🧪 ${cost.materials} Materials <span class="craft-cost-have">(you have ${materials})</span></span>
                  <span class="craft-cost-line ${gold < cost.gold ? 'craft-cost-short' : ''}">🪙 ${cost.gold} Gold <span class="craft-cost-have">(you have ${gold})</span></span>
                </div>
              </div>
              <label class="crafting-checkbox-row">
                <input type="checkbox" id="crafting-confirm-cb"/>
                <span>I have completed the crafting binder activity and I am ready for my teacher to review it.</span>
              </label>
              <button class="btn-brew crafting-submit" id="crafting-submit" disabled ${!canAfford ? 'title="Not enough resources"' : ''}>Submit Request</button>
              ${!canAfford ? `<div class="craft-cant-afford-msg">You need more resources to craft this item.</div>` : ''}
            </div>
          </div>`;
        }
      })() : ''}
    </div>
    ${custHTML}
    ${renderPartnerPickerModal()}
    ${STATE.sqInviteNotifOpen ? renderInviteNotifModal() : ''}
    ${renderHelpModal()}
    ${renderGuildReveal()}
    ${renderLevelUpOverlay()}
    ${STATE.studentCompanionOpen ? `
    <div class="equip-picker-overlay" id="student-companion-overlay">
      <div class="equip-picker-box" style="max-width:520px">
        <button class="npc-modal-close" id="student-companion-close">✕</button>
        <div class="equip-picker-title">🐾 Companions <span style="font-size:12px;font-weight:600;opacity:.55">${earnedCompanions.length}/${COMPANIONS.length} collected</span></div>
        <div class="companion-grid" style="overflow-y:auto;max-height:55vh;padding:4px 2px">
          ${COMPANIONS.map(c => {
            const earned = earnedCompanions.includes(c.file);
            const isActive = activeCompanion === c.file;
            const border = COMPANION_RARITY_BORDER[c.rarity];
            return `<div class="companion-slot ${earned?'earned':'locked'}${isActive?' c-active':''}" style="border-color:${earned?border:'transparent'}" data-student-companion="${c.file}">
              <img src="/companions/${c.file}" alt="${c.name}" width="58" height="58" loading="lazy"/>
              <span class="c-name">${c.name}</span>
              <span class="c-rarity" style="color:${border}">${earned ? COMPANION_RARITY_LABEL[c.rarity] : '???'}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
    </div>` : ''}
    ${STATE.weaponPickerOpen ? (() => {
      const dedupedWeapons = [...new Set(ownedWeapons)];
      return `<div class="equip-picker-overlay" id="weapon-picker-overlay">
        <div class="equip-picker-box">
          <button class="npc-modal-close" id="weapon-picker-close">✕</button>
          <div class="equip-picker-title">⚔️ Weapons</div>
          <div class="equip-picker-list">
            ${dedupedWeapons.length ? dedupedWeapons.map(id => {
              const def = getEquipItemDef(id);
              const isEq = weaponEquippedId === id;
              return `<div class="equip-picker-item${isEq ? ' equip-picker-item-eq' : ''}" data-pick-weapon="${id}" data-equip-unequip="${isEq}" style="--tier-color:${def.tierColor}">
                <img src="${def.img}" alt="${def.n}" class="equip-picker-img" onerror="this.style.display='none';this.nextSibling.style.display='block'"/>
                <span style="display:none;font-size:36px">${def.icon}</span>
                <div class="equip-picker-info">
                  <span class="equip-picker-name" style="color:${def.tierColor}">${def.n}</span>
                  <span class="equip-picker-tier">${def.tier.charAt(0).toUpperCase()+def.tier.slice(1)}</span>
                </div>
                <button class="equip-picker-btn${isEq ? ' equip-picker-btn-eq' : ''}">${isEq ? '✓ Unequip' : 'Equip'}</button>
              </div>`;
            }).join('') : '<p class="equip-picker-empty">No weapons owned yet.</p>'}
          </div>
        </div>
      </div>`;
    })() : ''}
    ${STATE.collectiblesOpen ? (() => {
      const tab = STATE.collectiblesTab || 'collectibles';
      const today = new Date().toISOString().slice(0,10);
      const earnedSeasonalSet = new Set(ownedSeasonalBadges);
      const earnedSpecialSet  = new Set(ownedSpecialBadges);

      // ── Tab: Collectibles ──────────────────────────────────────────────
      // Seasonal sections (all 6 sets)
      const seasonalSections = SEASONAL_SETS.map(set => {
        const isActive = today >= set.startDate && today <= set.endDate;
        const isFuture = today < set.startDate;
        const isPast   = today > set.endDate;
        const earnedCount = set.badges.filter(b => earnedSeasonalSet.has(b.id)).length;
        const statusLabel = isActive ? '<span class="coll-season-active">● Active</span>'
          : isFuture ? '<span class="coll-season-status">Starts ' + set.startDate + '</span>'
          : '<span class="coll-season-status coll-season-past">Season ended</span>';
        const cells = set.badges.map(badge => {
          const earned = earnedSeasonalSet.has(badge.id);
          const imgSrc = '/collectibles/' + set.id + '/' + badge.img;
          const imgStyle = 'object-fit:contain' + (earned ? '' : ';filter:grayscale(100%) opacity(40%)');
          return '<div class="seasonal-badge-slot' + (earned ? '' : ' seasonal-badge-locked') + '" title="' + (earned ? badge.name : '') + '">'
            + '<img src="' + imgSrc + '" width="52" height="52" style="' + imgStyle + '" onerror="this.style.display=\'none\'">'
            + (earned ? '<span class="seasonal-badge-name">' + badge.name + '</span>' : '')
            + '</div>';
        }).join('');
        return '<div class="coll-section' + (isActive ? ' coll-section-active' : '') + '">'
          + '<div class="coll-section-hdr"><span class="coll-section-season">' + set.emoji + ' ' + set.label + '</span>'
          + statusLabel
          + '<span class="coll-season-count">' + earnedCount + '/' + set.badges.length + '</span></div>'
          + '<div class="seasonal-badge-grid">' + cells + '</div>'
          + '</div>';
      }).join('');

      const collectiblesContent = seasonalSections;

      // ── Tab: Special ───────────────────────────────────────────────────
      const specialContent = '<div class="seasonal-badge-grid" style="grid-template-columns:repeat(2,1fr);gap:12px">'
        + SPECIAL_BADGES.map(badge => {
          const earned = earnedSpecialSet.has(badge.id);
          return '<div class="special-badge-slot' + (earned ? '' : ' seasonal-badge-locked') + '">'
            + '<span class="special-badge-emoji">' + badge.emoji + '</span>'
            + '<span class="seasonal-badge-name" style="font-size:10px;font-weight:800">' + (earned ? badge.name : '???') + '</span>'
            + '<span class="special-badge-desc">' + (earned ? badge.desc : 'Keep exploring...') + '</span>'
            + '</div>';
        }).join('')
        + '</div>';

      return '<div class="equip-picker-overlay" id="collectibles-overlay">'
        + '<div class="equip-picker-box">'
        + '<button class="npc-modal-close" id="collectibles-close">✕</button>'
        + '<div class="equip-picker-title">💼 Collectibles</div>'
        + '<div class="coll-tabs">'
        + '<button class="coll-tab' + (tab==='collectibles'?' coll-tab-active':'') + '" data-colltab="collectibles">🏔️ Collectibles</button>'
        + '<button class="coll-tab' + (tab==='special'?' coll-tab-active':'') + '" data-colltab="special">🏅 Special</button>'
        + '</div>'
        + '<div class="equip-picker-list" style="margin-top:0">'
        + (tab === 'collectibles' ? collectiblesContent : specialContent)
        + '</div>'
        + '</div>'
        + '</div>';
    })() : ''}
  </div>
  ${STATE.shopOpen ? renderShopModal(STATE.student) : ''}`;
}

/* ─── AVATARS ─── */
const STARTER_AVATARS = [
  // Canonical: avatar_{class}_{style}_{tone}_{gender}.png
  "avatar_archer_01_light_female.png",  "avatar_archer_01_light_male.png",
  "avatar_archer_02_light_female.png",  "avatar_archer_02_light_male.png",
  "avatar_elf_01_light_female.png",     "avatar_elf_01_light_male.png",
  "avatar_elf_02_light_female.png",     "avatar_elf_02_light_male.png",
  "avatar_warrior_01_light_male.png",   "avatar_warrior_02_light_female.png",
  "avatar_warrior_02_light_male.png",
  "avatar_wizard_01_light_female.png",  "avatar_wizard_01_light_male.png",
  "avatar_wizard_02_light_female.png",  "avatar_wizard_02_light_male.png",
  // Legacy filenames — still resolve for students who haven't re-customised
  "avatar_warrior_01.png","avatar_warrior_02.png","avatar_warrior_03.png",
  "avatar_archer_01.png", "avatar_archer_02.png",
  "avatar_wizard_01.png", "avatar_wizard_02.png",
  "avatar_fairy_01.png",  "avatar_fairy_02.png",
];

/* ─── QUEST BOARD ─── */
const BIOME_TILE_IMGS = [
  "/tiles/tile_verdant_vale.png",
  "/tiles/tile_stone_kingdoms.png",
  "/tiles/tile_drowned_depths.png",
  "/tiles/tile_thornwood.png",
  "/tiles/tile_ashen_hollows.png",
  "/tiles/tile_stormspire.png",
];
function tileImgURL(type, biome) {
  if (type==="dungeon")    return "/tiles/tile_dungeon_entrance.png";
  if (type==="event")      return "/tiles/tile_writing_event.png";
  if (type==="boss")       return "/tiles/tile_boss.png";
  if (type==="loot")       return "/tiles/tile_loot.png";
  if (type==="forge")      return "/tiles/tile_forge.jpeg";
  if (type==="studyHall")  return "/tiles/tile_studyhall.jpeg";
  if (type==="camp")       return "/tiles/tile_camp.jpeg";
  if (type==="arrival")    return "/tiles/tile_arrival.png";
  if (type==="sg" || biome===0) return "/tiles/tile_starting_grounds.png";
  return BIOME_TILE_IMGS[(biome||1)-1];
}

function getLandPos(student) {
  const ov = getOverrides().students[String(student.id)] || {};
  // Firebase strips null on write, so absent currentLand always means "Land 0 not yet completed."
  // This covers new students, any reset (with or without _isReset flag in Firebase),
  // and Land 0 in-progress students. Never fall through to classData's currentLand.
  // _isReset + !claimed means a full platform reset — ignore any stale progress written back by an active session.
  if ((ov._isReset && !ov.claimed) || (ov.currentLand === undefined && !ov.completedLand0)) {
    return { land:0, tile: 2, completed: [], studentId: String(student.id) };
  }
  return {
    land: ov.currentLand !== null ? ov.currentLand : 1,
    tile: ov.currentTile || student.currentTile || 1,
    completed: ov.completedTiles || [],
    studentId: String(student.id),
  };
}

function tileState(tile, pos, board, land) {
  const id = typeof tile === "object" ? tile.id : tile;
  if (board) return "board";
  if (typeof tile === "object" && tile.type === "npc") {
    return pos.land >= tile.landId ? "open" : "locked";
  }
  // Progress cap: lock tiles beyond the teacher-set cap for this cohort+land.
  // Fires before boss locks so capped tiles show the friendly student message,
  // not the boss-locked modal. Done/here tiles are exempt — they stay done.
  if (land && land.pathOrder && pos.studentId && !pos.completed.includes(id) && id !== pos.tile) {
    const _cohort = Math.floor(parseInt(pos.studentId) / 100);
    const _cap = getProgressCap(_cohort, land.id);
    if (_cap !== null) {
      const _capIdx = land.pathOrder.indexOf(_cap);
      const _tileIdx = land.pathOrder.indexOf(id);
      if (_capIdx !== -1 && _tileIdx > _capIdx) return "capped";
    }
  }
  if (typeof tile === "object" && tile.type === "boss") {
    const bossKey = land ? `${land.id}-${id}` : String(id);
    if (!pos.completed.includes(id) && !getBossOpenKeys().includes(bossKey)) return "locked";
  }
  // Gate boss lesson tiles (Land 1: Abysmara S7, Feraxis S13): teacher must unlock via bossOpenKeys
  if (typeof tile === "object" && tile.type === "lesson" && land && land.gateBosses) {
    const isGateBoss = Object.values(land.gateBosses).some(gb => gb.session === id);
    if (isGateBoss) {
      const bossKey = `${land.id}-${id}`;
      if (!pos.completed.includes(id) && !getBossOpenKeys().includes(bossKey)) return "locked";
    }
  }
  if (typeof tile === "object" && tile.type === "dungeon" && tile.id === 27 && land) {
    const bossKey = `${land.id}-${id}`;
    // Teacher can force-unlock the Warden via bossOpenKeys; otherwise all standard bosses must be defeated
    if (!getBossOpenKeys().includes(bossKey) && land.standardBosses && pos.studentId) {
      const allDefeated = Object.keys(land.standardBosses).every(bk => {
        const st = getStdBossState(pos.studentId, bk).status;
        return st === 'defeated' || st === 'mastery_available' || st === 'mastery_requested';
      });
      if (!allDefeated) return "locked";
    }
  }
  if (id === pos.tile) return "here";
  if (pos.completed.includes(id)) return "done";
  if (typeof tile === "object" && tile.parentTileId && pos.completed.includes(tile.parentTileId)) return "open";
  return "locked";
}

function tileArt(biome, w, h) {
  const r = Math.round(w*.14);
  if (biome===1) return `<rect width="${w}" height="${h}" rx="${r}" fill="#14532D"/>
    <rect width="${w}" height="${h*.42}" rx="${r}" fill="#22C55E"/>
    <rect y="${h*.39}" width="${w}" height="${h*.61}" fill="#15803D"/>
    <rect y="${h*.65}" width="${w}" height="${h*.35}" fill="#166534"/>
    <ellipse cx="${w*.44}" cy="${h*.26}" rx="${w*.2}" ry="${h*.18}" fill="#4ADE80"/>
    <ellipse cx="${w*.33}" cy="${h*.31}" rx="${w*.14}" ry="${h*.13}" fill="#86EFAC"/>
    <rect x="${w*.41}" y="${h*.43}" width="${w*.07}" height="${h*.22}" fill="#92400E"/>
    <rect x="${w*.1}" y="${h*.53}" width="${w*.22}" height="${h*.18}" rx="${w*.03}" fill="#FDE68A" stroke="#D97706" stroke-width="1.2"/>
    <rect x="${w*.1}" y="${h*.44}" width="${w*.22}" height="${h*.1}" rx="${w*.02}" fill="#92400E"/>
    <circle cx="${w*.17}" cy="${h*.7}" r="${w*.04}" fill="#FCD34D"/>
    <circle cx="${w*.8}" cy="${h*.72}" r="${w*.035}" fill="#F9A8D4"/>
    <circle cx="${w*.88}" cy="${h*.66}" r="${w*.03}" fill="#FCD34D"/>`;
  if (biome===2) return `<rect width="${w}" height="${h}" rx="${r}" fill="#111827"/>
    <polygon points="${w*.06},0 ${w*.18},0 ${w*.12},${h*.3}" fill="#374151"/>
    <polygon points="${w*.28},0 ${w*.44},0 ${w*.36},${h*.36}" fill="#4B5563"/>
    <polygon points="${w*.55},0 ${w*.68},0 ${w*.615},${h*.27}" fill="#374151"/>
    <polygon points="${w*.75},0 ${w*.9},0 ${w*.825},${h*.22}" fill="#4B5563"/>
    <polygon points="${w*.46},${h*.46} ${w*.54},${h*.63} ${w*.46},${h*.8} ${w*.38},${h*.63}" fill="#3B82F6" opacity=".75"/>
    <polygon points="${w*.46},${h*.5} ${w*.52},${h*.63} ${w*.46},${h*.76} ${w*.4},${h*.63}" fill="#BAE6FD" opacity=".88"/>
    <ellipse cx="${w*.15}" cy="${h*.55}" rx="${w*.12}" ry="${h*.09}" fill="#F59E0B" opacity=".2"/>
    <rect x="${w*.11}" y="${h*.51}" width="${w*.07}" height="${h*.17}" fill="#92400E"/>
    <ellipse cx="${w*.145}" cy="${h*.51}" rx="${w*.07}" ry="${h*.07}" fill="#F97316"/>`;
  if (biome===3) return `<rect width="${w}" height="${h}" rx="${r}" fill="#0C4A6E"/>
    <rect width="${w}" height="${h*.32}" rx="${r}" fill="#38BDF8"/>
    <rect y="${h*.29}" width="${w}" height="${h*.71}" fill="#0369A1"/>
    <circle cx="${w*.2}" cy="${h*.17}" r="${w*.065}" fill="white" opacity=".8"/>
    <path d="M0,${h*.38} Q${w*.25},${h*.3} ${w*.5},${h*.38} Q${w*.75},${h*.46} ${w},${h*.38}" stroke="#7DD3FC" stroke-width="2.5" fill="none"/>
    <path d="M0,${h*.54} Q${w*.25},${h*.46} ${w*.5},${h*.54} Q${w*.75},${h*.62} ${w},${h*.54}" stroke="#BAE6FD" stroke-width="2" fill="none" opacity=".5"/>
    <ellipse cx="${w*.2}" cy="${h*.88}" rx="${w*.07}" ry="${h*.12}" fill="#F97316" opacity=".8"/>
    <ellipse cx="${w*.75}" cy="${h*.9}" rx="${w*.06}" ry="${h*.11}" fill="#EC4899" opacity=".8"/>
    <ellipse cx="${w*.58}" cy="${h*.66}" rx="${w*.08}" ry="${h*.04}" fill="#FDE68A"/>
    <polygon points="${w*.66},${h*.66} ${w*.78},${h*.61} ${w*.78},${h*.71}" fill="#FDE68A"/>`;
  if (biome===4) return `<rect width="${w}" height="${h}" rx="${r}" fill="#14081F"/>
    <rect width="${w}" height="${h*.5}" rx="${r}" fill="#1A0E2A"/>
    <circle cx="${w*.17}" cy="${h*.11}" r="${w*.022}" fill="white" opacity=".6"/>
    <circle cx="${w*.73}" cy="${h*.07}" r="${w*.016}" fill="white" opacity=".75"/>
    <path d="M${w*.28},${h} L${w*.19},${h*.52} L${w*.11},${h*.3} M${w*.19},${h*.52} L${w*.05},${h*.42}" stroke="#3B3526" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <path d="M${w*.67},${h} L${w*.75},${h*.52} L${w*.84},${h*.3} M${w*.75},${h*.52} L${w*.92},${h*.42}" stroke="#3B3526" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    <path d="M${w*.1},${h*.3} L${w*.01},${h*.2}" stroke="#6B21A8" stroke-width="1.5" fill="none"/>
    <rect y="${h*.63}" width="${w}" height="${h*.37}" fill="rgba(45,27,78,.5)"/>`;
  if (biome===5) return `<rect width="${w}" height="${h}" rx="${r}" fill="#080514"/>
    <circle cx="${w*.15}" cy="${h*.12}" r="${w*.024}" fill="white" opacity=".7"/>
    <circle cx="${w*.75}" cy="${h*.07}" r="${w*.016}" fill="white" opacity=".8"/>
    <circle cx="${w*.5}" cy="${h*.05}" r="${w*.028}" fill="white" opacity=".55"/>
    <circle cx="${w*.88}" cy="${h*.2}" r="${w*.016}" fill="white" opacity=".65"/>
    <rect x="${w*.38}" y="${h*.24}" width="${w*.24}" height="${h*.32}" rx="${w*.04}" fill="#0F0A1A" stroke="#F59E0B" stroke-width="1.5"/>
    <rect x="${w*.41}" y="${h*.27}" width="${w*.18}" height="${h*.26}" rx="${w*.02}" fill="#FEF08A" opacity=".28"/>
    <ellipse cx="${w*.5}" cy="${h*.56}" rx="${w*.24}" ry="${h*.09}" fill="#F59E0B" opacity=".12"/>
    <line x1="${w*.5}" y1="${h*.08}" x2="${w*.5}" y2="${h*.24}" stroke="#78716C" stroke-width="1.5"/>
    <rect y="${h*.77}" width="${w}" height="${h*.23}" fill="#060310"/>`;
  return `<rect width="${w}" height="${h}" rx="${r}" fill="#1A0A00"/>
    <rect width="${w}" height="${h}" rx="${r}" fill="url(#epicGradFill)" opacity=".32"/>
    <circle cx="${w*.1}" cy="${h*.1}" r="${w*.028}" fill="#FCD34D" opacity=".8"/>
    <circle cx="${w*.88}" cy="${h*.14}" r="${w*.02}" fill="#FCD34D" opacity=".7"/>
    <polygon points="${w*.56},${h*.05} ${w*.38},${h*.44} ${w*.5},${h*.44} ${w*.34},${h*.93} ${w*.64},${h*.42} ${w*.52},${h*.42} ${w*.66},${h*.05}" fill="#FDE68A" stroke="#F59E0B" stroke-width="1.2"/>
    <ellipse cx="${w*.5}" cy="${h*.5}" rx="${w*.3}" ry="${h*.36}" fill="#F59E0B" opacity=".06"/>`;
}

function landTileSVG(tile, biome, state, board, bossOverlay, bossTileVisual, gateVisual, isMissed) {
  const {id, type, name, x, y, skill} = tile;

  /* ── NPC tiles: completely separate render path ── */
  if (type === "npc") {
    const npcData = CLASS_DATA && CLASS_DATA.npcs && CLASS_DATA.npcs[tile.npcKey];
    const npcType = npcData ? npcData.type : "HINT";
    const npcName = npcData ? npcData.name : "???";
    const npcImg  = npcData ? npcData.image : "";
    const tc = NPC_TYPE_COLOR[npcType] || "#888";
    const ts = LW.NPTILE;
    const tx = x - ts/2, ty = y - ts/2;
    const locked = state === "locked" || state === "capped";
    const filterId = `npc-f-${id}`;
    // Soft aura glow beneath the character — no hard box
    const aura = !locked
      ? `<ellipse cx="${x}" cy="${y + ts*0.08}" rx="${ts*0.42}" ry="${ts*0.22}" fill="${tc}" opacity="0.22"/>
         <ellipse cx="${x}" cy="${y + ts*0.08}" rx="${ts*0.3}" ry="${ts*0.14}" fill="${tc}" opacity="0.18"/>`
      : "";
    const portrait = npcImg
      ? `<image href="${npcImg}" x="${tx}" y="${ty}" width="${ts}" height="${ts}" preserveAspectRatio="xMidYMid meet" filter="url(#${filterId})"/>`
      : `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="40">👤</text>`;
    const lockedOverlay = locked
      ? `<rect x="${tx}" y="${ty}" width="${ts}" height="${ts}" fill="rgba(0,0,0,.72)"/>
         <text x="${x}" y="${y+1}" text-anchor="middle" dominant-baseline="central" font-size="22">🔒</text>`
      : "";
    const short = npcType === "EASTER EGG" ? "★" : npcType === "ENCOURAGEMENT" ? "★" : npcType === "HINT" ? "?" : "◆";
    const typeTag = !locked
      ? `<rect x="${tx+ts-20}" y="${ty+4}" width="16" height="16" rx="8" fill="${tc}" opacity="0.95"/>
         <text x="${tx+ts-12}" y="${ty+12}" text-anchor="middle" dominant-baseline="central" font-size="9" fill="white" font-weight="900" font-family="Arial">${short}</text>`
      : "";
    const nameY = ty + ts + 12;
    const nameFill = locked ? "#4B5563" : "rgba(255,255,255,.88)";
    const nameEl = `<text x="${x}" y="${nameY}" text-anchor="middle" font-size="8" font-weight="bold" fill="${nameFill}" font-family="Arial">${npcName.split(" ")[0]}</text>`;
    const typeEl = !locked ? `<text x="${x}" y="${nameY+11}" text-anchor="middle" font-size="7" fill="${tc}" font-family="Arial" font-weight="900" letter-spacing=".8">${npcType}</text>` : "";
    return `<g data-tid="${id}" data-npc="1" style="cursor:${locked?"default":"pointer"}">
      <defs><filter id="${filterId}" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="${tc}" flood-opacity="0.45"/>
      </filter></defs>
      ${aura}
      ${portrait}${lockedOverlay}${typeTag}
      ${nameEl}${typeEl}
    </g>`;
  }

  /* ── Visual type ─────────────────────────────────────────────────────────
     Derive the rendering category from tile.type + structural boss maps.
     gateVisual   = gate boss data for this tile (Abysmara, Feraxis)
     bossTileVisual = standard boss data (sighted or boss_fight)
  ── */
  const vt = type==='arrival'    ? 'welcome'
           : type==='dungeon'    ? 'finalGatekeeper'
           : type==='event'      ? 'scribesCalling'
           : type==='loot'       ? 'loot'
           : type==='forge'      ? 'forge'
           : type==='studyHall'  ? 'studyHall'
           : type==='camp'       ? 'camp'
           : type==='boss'       ? 'standaloneBoss'
           : gateVisual          ? 'gatekeeper'
           : bossTileVisual?.type === 'boss_fight' ? 'boss'
           : 'regular';

  const SG = type==="sg";

  /* ── Sizing ── */
  const ts = vt==='scribesCalling' ? LW.ETILE
           : vt==='loot'           ? LW.LTILE
           : vt==='standaloneBoss' ? LW.BTILE
           : LW.TILE;   // welcome, regular, boss, gatekeeper, finalGatekeeper all match base tile
  const r  = Math.round(ts*.14);
  const tx = x - ts/2, ty = y - ts/2;
  const locked = state==="locked" || state==="capped";
  const done   = state==="done";
  const here   = state==="here";
  const brd    = state==="board";

  /* ── Border color / width ── */
  let bc, bw=2;
  if (locked) {
    bc="#2D3748"; bw=1.5;
  } else if (here) {
    bc="#7C3AED"; bw=3;
  } else if (done||brd) {
    bc = vt==='finalGatekeeper' ? "#C4B5FD"
       : vt==='gatekeeper'      ? "#FCD34D"
       : vt==='boss'            ? "#F59E0B"
       : vt==='standaloneBoss'  ? "#EF4444"
       : vt==='scribesCalling'  ? "#F59E0B"
       : vt==='loot'            ? "#10B981"
       : vt==='forge'           ? "#F59E0B"
       : vt==='studyHall'       ? "#60A5FA"
       : vt==='camp'            ? "#10B981"
       : vt==='welcome'         ? "#34D399"
       : "#F59E0B";
    bw=2.5;
  } else {
    bc = vt==='finalGatekeeper' ? "#7C3AED"
       : vt==='gatekeeper'      ? "#D97706"
       : vt==='boss'            ? "#DC2626"
       : vt==='standaloneBoss'  ? "#7F1D1D"
       : vt==='scribesCalling'  ? "#92400E"
       : vt==='loot'            ? "#065F46"
       : vt==='forge'           ? "#B45309"
       : vt==='studyHall'       ? "#1D4ED8"
       : vt==='camp'            ? "#065F46"
       : vt==='welcome'         ? "#1A3A2A"
       : SG                     ? "#92400E"
       : "#374151";
    bw = (vt==='finalGatekeeper'||vt==='boss'||vt==='gatekeeper') ? 2.5 : 2;
  }

  /* ── Glow rings ── */
  // Standalone boss tile (tile.type==="boss" — used in other lands)
  const bossRing = vt==='standaloneBoss' && !locked && !brd
    ? `<rect x="${tx-5}" y="${ty-5}" width="${ts+10}" height="${ts+10}" rx="${r+4}" fill="none" stroke="${done?"rgba(245,158,11,.3)":here?"rgba(167,139,250,.3)":"rgba(127,29,29,.3)"}" stroke-width="2"/>` : "";

  // Final gatekeeper (Warden) — purple + deep violet double ring
  const dungRing = vt==='finalGatekeeper' && !locked ? `<g class="dng-glow">
    <rect x="${tx-8}" y="${ty-8}" width="${ts+16}" height="${ts+16}" rx="${r+6}" fill="none" stroke="#7C3AED" stroke-width="3"/>
    <rect x="${tx-16}" y="${ty-16}" width="${ts+32}" height="${ts+32}" rx="${r+13}" fill="none" stroke="#4C1D95" stroke-width="1.5" stroke-dasharray="8 4"/>
  </g>` : "";

  // Event / scribesCalling — animated gold sparkle ring
  const evRing = vt==='scribesCalling' && !locked ? `<g class="ev-glow">
    <rect x="${tx-8}" y="${ty-8}" width="${ts+16}" height="${ts+16}" rx="${r+6}" fill="none" stroke="#F59E0B" stroke-width="3"/>
    <rect x="${tx-15}" y="${ty-15}" width="${ts+30}" height="${ts+30}" rx="${r+12}" fill="none" stroke="#FDE68A" stroke-width="1.5" stroke-dasharray="6 4"/>
  </g>` : "";

  // Standard boss fight tile — double crimson ring
  const stdBossFightRing = vt==='boss' && !locked && !brd ? `<g>
    <rect x="${tx-6}" y="${ty-6}" width="${ts+12}" height="${ts+12}" rx="${r+5}" fill="none" stroke="#DC2626" stroke-width="2.5"/>
    <rect x="${tx-13}" y="${ty-13}" width="${ts+26}" height="${ts+26}" rx="${r+11}" fill="none" stroke="#7F1D1D" stroke-width="1.5" stroke-dasharray="7 4"/>
  </g>` : "";

  // Gatekeeper (Abysmara / Feraxis) — amber chain double ring
  const gateRing = vt==='gatekeeper' && !locked && !brd ? `<g>
    <rect x="${tx-6}" y="${ty-6}" width="${ts+12}" height="${ts+12}" rx="${r+5}" fill="none" stroke="#D97706" stroke-width="2.5"/>
    <rect x="${tx-13}" y="${ty-13}" width="${ts+26}" height="${ts+26}" rx="${r+11}" fill="none" stroke="#92400E" stroke-width="1.5" stroke-dasharray="5 5"/>
  </g>` : "";

  const pulse = here ? `<rect class="qm-pr" x="${tx-8}" y="${ty-8}" width="${ts+16}" height="${ts+16}" rx="${r+7}" fill="none" stroke="#7C3AED" stroke-width="3"/>` : "";
  const yah   = here && !brd ? `<g class="qm-yh">
    <text x="${x}" y="${ty-24}" text-anchor="middle" font-size="8.5" font-weight="900" fill="#E9D5FF" font-family="Arial" letter-spacing="1.5">YOU ARE HERE</text>
    <text x="${x}" y="${ty-13}" text-anchor="middle" font-size="8" fill="#C4B5FD">▼</text></g>` : "";

  /* ── Tile art interior ── */
  const tileArtURL = vt==='finalGatekeeper' ? `/tiles/tile_finalgatekeeper.png`
    : vt==='gatekeeper' && !board && bossOverlay?.bossState?.status === 'defeated' ? `/bosses/defeated-tombstone.png`
    : vt==='gatekeeper'    ? `/tiles/tile_gatekeeper.png`
    : vt==='boss'          ? `/tiles/tile_boss.png`
    : tileImgURL(type, biome);
  // Native SVG <image> + SVG filters. (Previously an HTML <foreignObject> with a CSS
  // filter — iOS Safari ignores the parent transform for filtered foreignObjects and
  // stacks every locked tile's art in the map's top-left corner.)
  const portraitAspect = vt==='finalGatekeeper' ? 'xMidYMin slice' : 'xMidYMid slice';
  const artFilterId = locked ? 'tile-art-gray' : vt==='finalGatekeeper' ? 'tile-art-fgk' : '';
  const artFilterDef = locked
    ? `<filter id="tile-art-gray"><feColorMatrix type="saturate" values="0"/></filter>`
    : vt==='finalGatekeeper'
      ? `<filter id="tile-art-fgk"><feColorMatrix type="saturate" values="1.2"/><feComponentTransfer><feFuncR type="linear" slope=".82"/><feFuncG type="linear" slope=".82"/><feFuncB type="linear" slope=".82"/></feComponentTransfer></filter>`
      : '';
  const interior = `${artFilterDef}<image href="${tileArtURL}" x="0" y="0" width="${ts}" height="${ts}" preserveAspectRatio="${portraitAspect}"${artFilterId ? ` filter="url(#${artFilterId})"` : ''}/>`;

  const lockedOverlay = locked ? `
    <text x="${ts/2}" y="${ts/2+1}" text-anchor="middle" dominant-baseline="central" font-size="${vt==='finalGatekeeper'?24:20}">🔒</text>` : "";
  const doneBadge = !brd && done ? `
    <circle cx="${ts-13}" cy="13" r="10" fill="#F59E0B" stroke="#78350F" stroke-width="1.5"/>
    <text x="${ts-13}" y="13" text-anchor="middle" dominant-baseline="central" font-size="9" fill="white" font-weight="900" font-family="Arial">✓</text>` : "";

  /* ── Labels ── */
  const nameY    = ty + ts + (vt==='scribesCalling'?16 : vt==='standaloneBoss'?18 : 16);
  const nameFill = locked ? "#4B5563"
    : vt==='finalGatekeeper' ? "#FCA5A5"
    : vt==='scribesCalling'  ? "#FDE68A"
    : "rgba(255,255,255,.88)";
  const _sMatch  = /^S(\d+)$/.exec(name);
  const _sessionStyle = vt==='regular' || !!_sMatch || /^S\d+b$/i.test(name); // same look as "Session 2"
  const nameFS   = vt==='finalGatekeeper'?10 : vt==='scribesCalling'?9 : _sessionStyle?10 : vt==='standaloneBoss'?8.5 : 8;
  // Map labels only (tile.name is unchanged): camps (which always follow a gatekeeper) → "Camp Day",
  // "S5b"-style review tiles → "Study Hall", any other "S12"-style tile → "Session 12".
  const displayName = vt === 'camp' && /^S\d+$/.test(name) ? 'Camp Day'
    : /^S\d+b$/i.test(name) ? 'Study Hall'
    : _sMatch ? `Session ${_sMatch[1]}`
    : name;
  const nameEl   = `<text x="${x}" y="${nameY}" text-anchor="middle" font-size="${nameFS}" font-weight="bold" fill="${nameFill}" font-family="Arial" stroke="rgba(0,0,0,.7)" stroke-width="${_sessionStyle?1.5:0}" paint-order="stroke">${displayName}</text>`;
  const skillEl  = skill && !locked ? `<text x="${x}" y="${nameY+13}" text-anchor="middle" font-size="7.5" fill="${done||brd?"#FDE68A":"#93C5FD"}" font-family="Arial" font-weight="700">${skill}</text>` : "";
  const typeTag  = !locked ? (
    vt==='finalGatekeeper'
      ? `<text x="${x}" y="${nameY+(skill?27:14)}" text-anchor="middle" font-size="7.5" fill="${done||brd?"#FCD34D":"#FCA5A5"}" font-family="Arial" font-weight="900" letter-spacing="1">⚔ MASTER BOSS</text>`
    : vt==='gatekeeper'
      ? `<text x="${x}" y="${nameY+14}" text-anchor="middle" font-size="7" fill="${done||brd?"#FDE68A":"#FCD34D"}" font-family="Arial" font-weight="900" letter-spacing=".5">🔑 GATE BOSS</text>`
    : vt==='standaloneBoss'
      ? `<text x="${x}" y="${nameY+(skill?26:13)}" text-anchor="middle" font-size="7" fill="${done||brd?"#FCA5A5":"#F87171"}" font-family="Arial" font-weight="900" letter-spacing=".5">⚔ BOSS</text>`
    : vt==='scribesCalling'
      ? `<text x="${x}" y="${nameY+14}" text-anchor="middle" font-size="8" fill="#F59E0B" font-family="Arial" font-weight="900" letter-spacing=".5">✦ WRITING EVENT ✦</text>`
    : vt==='forge'
      ? `<text x="${x}" y="${nameY+14}" text-anchor="middle" font-size="7" fill="${done||brd?"#FDE68A":"#F59E0B"}" font-family="Arial" font-weight="900" letter-spacing=".5">⚒ WRITER'S CRAFT</text>`
    : vt==='studyHall'
      ? `<text x="${x}" y="${nameY+14}" text-anchor="middle" font-size="7" fill="${done||brd?"#BAE6FD":"#93C5FD"}" font-family="Arial" font-weight="900" letter-spacing=".5">📖 STUDY HALL</text>`
    : vt==='camp'
      ? `<text x="${x}" y="${nameY+14}" text-anchor="middle" font-size="7" fill="${done||brd?"#6EE7B7":"#34D399"}" font-family="Arial" font-weight="900" letter-spacing=".5">⛺ CAMP</text>`
    : ""
  ) : "";

  const sightedBadge = bossTileVisual?.type === 'sighted' && !locked && !brd
    ? `<g opacity="0.92">
         <circle cx="${tx+ts-11}" cy="${ty+11}" r="10" fill="#1C1033" stroke="#6D28D9" stroke-width="1.5"/>
         <text x="${tx+ts-11}" y="${ty+11}" text-anchor="middle" dominant-baseline="central" font-size="9" fill="#C4B5FD" font-family="Arial">👁</text>
       </g>`
    : "";

  // Ahead-of-player glow — slow-breathing outer ring for boss/gate tiles not yet completed
  const _isBossVt = vt==='boss' || vt==='gatekeeper' || vt==='finalGatekeeper' || vt==='standaloneBoss';
  const _glowColor = vt==='finalGatekeeper' ? '#7C3AED' : vt==='gatekeeper' ? '#D97706' : '#DC2626';
  const bossAheadGlow = (_isBossVt && !done && !here && !brd)
    ? `<rect class="boss-ahead-glow" x="${tx-11}" y="${ty-11}" width="${ts+22}" height="${ts+22}" rx="${r+9}" fill="none" stroke="${_glowColor}" stroke-width="2.5"/>`
    : "";

  // Boss overlay badge — top-left corner, shown when a boss is in-flight for this student
  let bossOverlayBadge = "";
  if (bossOverlay && !locked && !brd) {
    const bst = bossOverlay.bossState.status;
    const badgeColor = bst === 'defeated'          ? '#10B981'
      : bst === 'failed'                           ? '#EF4444'
      : bst === 'awaiting_judgment'                ? '#F59E0B'
      : (bst === 'fightable' || bst === 'active')  ? '#DC2626'
      : '';
    const badgeEmoji = bst === 'defeated' ? '✓'
      : bst === 'failed'                  ? '✕'
      : (bst === 'awaiting_judgment' || bst === 'fightable' || bst === 'active') ? '⚔'
      : '';
    if (badgeColor && badgeEmoji) {
      const bx = tx + 9, by = ty + 9;
      const isGate = bossOverlay.type === 'gate';
      bossOverlayBadge = `
        <circle cx="${bx}" cy="${by}" r="10" fill="${badgeColor}" stroke="#111" stroke-width="1.5"/>
        <text x="${bx}" y="${by}" text-anchor="middle" dominant-baseline="central" font-size="${isGate?8:9}" fill="white" font-weight="900" font-family="Arial">${badgeEmoji}</text>`;
    }
  }

  const missedOverlay = isMissed
    ? `<rect x="${tx}" y="${ty}" width="${ts}" height="${ts}" rx="${r}" fill="rgba(50,50,60,.72)"/>
       <text x="${x}" y="${y - 5}" text-anchor="middle" dominant-baseline="central" font-size="13" fill="rgba(255,255,255,.6)" font-family="Arial">⚠️</text>
       <text x="${x}" y="${y + 11}" text-anchor="middle" font-size="7" fill="rgba(255,255,255,.55)" font-weight="bold" font-family="Arial">MISSED</text>`
    : '';

  return `<g data-tid="${id}"${isMissed ? ' data-missed="1"' : ''}>${bossAheadGlow}${dungRing}${evRing}${bossRing}${stdBossFightRing}${gateRing}${pulse}
    <clipPath id="clip-${id}"><rect x="0" y="0" width="${ts}" height="${ts}" rx="${r}"/></clipPath>
    <g clip-path="url(#clip-${id})" transform="translate(${tx},${ty})">${interior}${lockedOverlay}${doneBadge}</g>
    <rect x="${tx}" y="${ty}" width="${ts}" height="${ts}" rx="${r}" fill="none" stroke="${isMissed ? '#F59E0B' : bc}" stroke-width="${isMissed ? 2.5 : bw}" stroke-dasharray="${isMissed ? '5 3' : 'none'}"/>
    ${missedOverlay}${bossOverlayBadge}${sightedBadge}${yah}${nameEl}${skillEl}${typeTag}</g>`;
}

const DECO_IMGS = { mountains:"/tiles/mountains.png", lake:"/tiles/lake.png", castle:"/tiles/castle.png", graveyard:"/tiles/graveyard.png" };
const LAND_NPC_RACE = ["lumin","thornkin","gravenborn","tideweaver","briarfolk","embersoul","voltari"];
const NPC_TYPE_COLOR = { "HINT":"#0891B2", "LORE":"#7C3AED", "ENCOURAGEMENT":"#059669", "EASTER EGG":"#D97706" };
const NPC_TYPE_BG    = { "HINT":"rgba(8,145,178,.18)", "LORE":"rgba(124,58,237,.18)", "ENCOURAGEMENT":"rgba(5,150,105,.18)", "EASTER EGG":"rgba(217,119,6,.18)" };
function decorationSVG(name, cx, cy) {
  const url = DECO_IMGS[name];
  if (!url) return "";
  const ts = LW.TILE, r = Math.round(ts * .14);
  const x = cx - ts/2, y = cy - ts/2;
  const cid = `deco-clip-${name}`;
  return `<clipPath id="${cid}"><rect x="${x}" y="${y}" width="${ts}" height="${ts}" rx="${r}"/></clipPath>
  <image href="${url}" x="${x}" y="${y}" width="${ts}" height="${ts}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})" opacity="0.82" style="pointer-events:none"/>`;
}

// Map overlay: marks the class's "today's lesson" tile, separate from the student's YOU ARE HERE marker.
function todaysLessonMapMarker(student, land, pos) {
  const info = getTodaysLessonInfo(student);
  if (!info.tile || !info.land || info.land.id !== land.id || info.status === 'invalid') return '';
  const t = info.tile;
  const ts = LW.TILE, tx = t.x - ts / 2, ty = t.y - ts / 2;
  const same = pos && pos.tile === t.id;
  if (same) {
    // Same tile as "YOU ARE HERE": a ribbon inside the tile's bottom edge, so it can't run off the
    // top of the map or land on nearby characters.
    const rw = ts - 6, ry = ty + ts - 17;
    return `<g class="today-marker" style="pointer-events:none">
    <rect x="${t.x - rw / 2}" y="${ry}" width="${rw}" height="14" rx="7" fill="rgba(120,53,15,.94)" stroke="#FBBF24" stroke-width="1.2"/>
    <text x="${t.x}" y="${ry + 10}" text-anchor="middle" font-size="7.2" font-weight="900" fill="#FDE68A" font-family="Arial" letter-spacing=".4">★ TODAY'S LESSON</text>
  </g>`;
  }
  const labelY = ty - 12;
  return `<g class="today-marker" style="pointer-events:none">
    <rect x="${tx - 7}" y="${ty - 7}" width="${ts + 14}" height="${ts + 14}" rx="${Math.round(ts * .14) + 6}" fill="none" stroke="#FBBF24" stroke-width="3" stroke-dasharray="10 5"/>
    <rect x="${t.x - 56}" y="${labelY - 11}" width="112" height="16" rx="8" fill="rgba(120,53,15,.92)" stroke="#FBBF24" stroke-width="1.2"/>
    <text x="${t.x}" y="${labelY}" text-anchor="middle" font-size="8.5" font-weight="900" fill="#FDE68A" font-family="Arial" letter-spacing="1">★ TODAY'S LESSON</text>
  </g>`;
}
function buildLandSVG(land, pos, board, extraSVG) {
  const biome = land.biome;
  const W = land.W || LW.W;
  const H = land.H || LW.H;
  const bgColors = [
    ["#0D2008","#071005"],["#0A0C10","#060708"],["#061628","#040D1A"],
    ["#0A0614","#05030C"],["#060310","#030109"],["#1A0A00","#0D0500"]
  ];
  const [bgTop, bgBot] = biome===0 ? ["#1C1008","#0F0700"] : (bgColors[biome-1] || bgColors[0]);

  const stars = Array.from({length:55}, (_,i) => {
    const sx = ((i*137.508)%(W-20))+10;
    const sy = ((i*234.1)%(H-20))+10;
    const sr = .5+(i%3)*.5;
    return `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${sr}" fill="white" opacity="${(.1+(i%6)*.07).toFixed(2)}"/>`;
  }).join("");

  const road = (paths,border,fill,w,dash) => paths.map(d =>
    `<path d="${d}" stroke="${border}" stroke-width="${w+5}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${d}" stroke="${fill}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"${dash?` stroke-dasharray="8 5"`:""}/>`
  ).join("");

  const mainPaths   = land.mainPaths   || LAND_MAIN_PATHS;
  const branchPaths = land.branchPaths || LAND_LOOT_PATHS;

  // Build boss overlay info keyed by tile id (standard + gate bosses, Land 1 only)
  const bossOverlayMap = {};
  if (!board && pos.studentId) {
    if (land.standardBosses) {
      // sessions[0] = sighted-only (no badge); sessions[1+] = fightable encounters that get a badge
      Object.entries(land.standardBosses).forEach(([bk, boss]) => {
        const bState = getStdBossState(pos.studentId, bk);
        boss.sessions.slice(1).forEach(sid => {
          bossOverlayMap[sid] = { type:'standard', bossKey:bk, boss, bossState:bState };
        });
      });
    }
    if (land.gateBosses) {
      // Gate bosses have a single session and no sighted state — index 0 always gets a badge
      Object.entries(land.gateBosses).forEach(([bk, boss]) => {
        const bState = getGateBossState(pos.studentId, bk);
        // boss.session (singular) is the one tile that carries the gate boss overlay
        bossOverlayMap[boss.session] = { type:'gate', bossKey:bk, boss, bossState:bState };
      });
    }
  }

  // Build tile visual map: session[0] = sighted silhouette, session[1+] = boss_fight reskin
  // Built unconditionally (board view included) so tiles always render with boss styling.
  const tileBossVisualMap = {};
  if (land.standardBosses) {
    Object.entries(land.standardBosses).forEach(([bk, boss]) => {
      if (!boss.sessions || !boss.portrait) return;
      tileBossVisualMap[boss.sessions[0]] = { type:'sighted',    bossKey:bk, boss };
      boss.sessions.slice(1).forEach(sid => {
        tileBossVisualMap[sid]            = { type:'boss_fight', bossKey:bk, boss };
      });
    });
  }

  // Built unconditionally so gate boss tiles (lesson type) always render with gatekeeper styling.
  const gateTileVisualMap = {};
  if (land.gateBosses) {
    Object.entries(land.gateBosses).forEach(([bk, boss]) => {
      if (boss.session && boss.portrait) {
        gateTileVisualMap[boss.session] = { bossKey: bk, boss };
      }
    });
  }

  // Missed-tile IDs (released but skipped — show gray)
  const _missedIds = (!board && STATE.student && land)
    ? getMissedTiles(STATE.student, land)
    : [];

  const tiles = land.tiles.map(t => landTileSVG(t, biome, tileState(t, pos, board, land), board, bossOverlayMap[t.id], tileBossVisualMap[t.id], gateTileVisualMap[t.id], _missedIds.includes(t.id))).join("");
  const decors = (land.decorations||[]).map(d => decorationSVG(d.name, d.x, d.y)).join("");

  const getHalf = t => t.type==='boss'?LW.BTILE/2:t.type==='event'?LW.ETILE/2:t.type==='loot'?LW.LTILE/2:LW.TILE/2;
  const coverSeg = (tA, tB, y) => {
    const [lT,rT] = tA.x <= tB.x ? [tA,tB] : [tB,tA];
    const x1 = lT.x + getHalf(lT), x2 = rT.x - getHalf(rT);
    if (x2 <= x1) return '';
    return `<rect x="${x1}" y="${y-9}" width="${x2-x1}" height="18" fill="#08080F"/><text x="${(x1+x2)/2}" y="${y+4}" text-anchor="middle" font-size="11" fill="#374151" font-family="Arial">⛓</text>`;
  };
  const bossOpenKeys = getBossOpenKeys();
  const tileById = Object.fromEntries(land.tiles.map(t => [t.id, t]));
  const pathOrder = land.pathOrder || [];
  const bossBlockers = board ? '' : land.tiles
    .filter(t => t.type==='boss' && !pos.completed.includes(t.id) && !bossOpenKeys.includes(`${land.id}-${t.id}`))
    .map(t => {
      const idx = pathOrder.indexOf(t.id);
      const prev = idx > 0 ? tileById[pathOrder[idx-1]] : null;
      const next = idx < pathOrder.length-1 ? tileById[pathOrder[idx+1]] : null;
      return (prev ? coverSeg(prev, t, t.y) : '') + (next ? coverSeg(t, next, t.y) : '');
    }).join('');

  return `<defs>
    <linearGradient id="epicGradFill" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#7C3AED"/>
    </linearGradient>
  </defs>
  ${decors}
  ${road(branchPaths,"#064E3B","#34D399",9,true)}
  ${road(mainPaths,"#78350F","#FDE68A",13,false)}
  ${bossBlockers}
  ${tiles}
  ${extraSVG||""}`;
}

function renderTravelScreen() {
  const destName = STATE.travelDestName || "The Next Land";
  const sparks = Array.from({length:8}, (_, i) => {
    const x = 10 + (i * 11) % 80;
    const y = 20 + (i * 17) % 60;
    const delay = (i * 0.22).toFixed(2);
    const dur   = (1.4 + (i % 3) * 0.4).toFixed(1);
    return `<span class="travel-spark" style="left:${x}%;top:${y}%;animation-delay:${delay}s;animation-duration:${dur}s"></span>`;
  }).join("");
  return `<div class="screen travel-screen">
    ${sparks}
    <div class="travel-inner">
      <div class="travel-eyebrow">Traveling to</div>
      <div class="travel-dest">${destName}</div>
      <div class="travel-spinner"></div>
    </div>
  </div>`;
}

function renderLandTravelScreen() {
  const destName = STATE.travelDestName || "The Next Land";
  const destDesc = STATE.travelDestDesc || "";
  // Stars: mix of streaks (wide) and dots, scattered across the full screen
  const stars = Array.from({length:40}, (_, i) => {
    const x = (i * 7.3 + 3) % 100;
    const y = (i * 11.7 + 5) % 100;
    const len = 6 + (i % 5) * 10;
    const delay = ((i * 0.09) % 1.8).toFixed(2);
    const dur   = (0.5 + (i % 4) * 0.18).toFixed(2);
    const opacity = 0.35 + (i % 5) * 0.13;
    return `<span class="lt-star" style="left:${x}%;top:${y}%;width:${len}px;animation-delay:${delay}s;animation-duration:${dur}s;opacity:${opacity}"></span>`;
  }).join("");
  return `<div class="screen lt-screen">
    <div class="lt-starfield">${stars}</div>
    <div class="lt-title-card">
      <div class="lt-eyebrow">Now entering</div>
      <div class="lt-land-name">${destName}</div>
      ${destDesc ? `<div class="lt-land-desc">${destDesc}</div>` : ''}
    </div>
  </div>`;
}

function renderRealmComplete() {
  const student = STATE.student;
  const name = student ? (student.name || "Hero") : "Hero";
  return `<div class="screen rc-screen">
    <div class="rc-starfield">${Array.from({length:30},(_,i)=>{
      const x=(i*9.1+4)%100, y=(i*13.3+6)%100;
      const d=((i*0.12)%2).toFixed(2), s=(0.6+(i%4)*0.25).toFixed(2);
      return `<span class="lt-star" style="left:${x}%;top:${y}%;width:${4+(i%4)*8}px;animation-delay:${d}s;animation-duration:${s}s;opacity:${0.3+(i%5)*0.12}"></span>`;
    }).join('')}</div>
    <div class="rc-content">
      <div class="rc-eyebrow">✦ The Realm is Complete ✦</div>
      <h1 class="rc-title">You Have Conquered the Realm</h1>
      <p class="rc-hero">${name}</p>
      <p class="rc-body">Six lands. Every darkness faced. Every page mastered.<br>The Realm of ELA bows before its champion.</p>
      <div class="rc-crest">⚔️</div>
      <button class="boss-intro-btn rc-btn" id="rc-return-btn">Return to the Realm →</button>
    </div>
  </div>`;
}

// Land-specific gate story (e.g. The Kingdoms' Gate). The carving choice is screen-only; nothing is saved.
function renderGateIntro(land, gi) {
  const pos = STATE.student ? getLandPos(STATE.student) : { completed: [] };
  const done = STATE.arrivalTile && (pos.completed || []).includes(STATE.arrivalTile.id);
  const pick = gi.carvings.find(c => c.id === STATE.gateCarving) || null;
  const para = b => b.say
    ? `<p class="gate-say">${b.say}</p>`
    : `<p class="gate-narr">${b.n}</p>`;
  return `<div class="screen arrival-screen gate-screen">
    <div class="gate-wrap">
      <h1 class="arrival-land-name gate-title">${gi.title}</h1>
      <hr class="arrival-divider"/>
      <div class="gate-scene">
        <img class="gate-guardian" src="${gi.guardian.img}" alt="${gi.guardian.name}" width="600" height="657" onerror="this.style.display='none'"/>
        <div class="gate-story">${gi.story.map(para).join('')}</div>
      </div>
      <section class="gate-card">
        <h2 class="gate-h2">Your expedition</h2>
        <p class="gate-narr">${gi.expedition.intro}</p>
        <p class="gate-question">${gi.expedition.question}</p>
        ${gi.expedition.lines.map(l => `<p class="gate-narr">${l}</p>`).join('')}
      </section>
      <section class="gate-card">
        <h2 class="gate-h2">Before the gate opens…</h2>
        <p class="gate-narr">Look closely at the carvings. Choose one: <b>the Moon, the rocket, or the footprints.</b></p>
        <div class="gate-carvings" role="group" aria-label="Choose a carving">
          ${gi.carvings.map(c => `<button class="gate-carving${pick && pick.id === c.id ? ' on' : ''}" data-gate-carving="${c.id}" aria-pressed="${pick && pick.id === c.id ? 'true' : 'false'}">
            <span class="gate-carving-icon" aria-hidden="true">${c.icon}</span><span>${c.label.replace(/^the /, 'The ')}</span></button>`).join('')}
        </div>
        ${pick ? `<div class="gate-prompt">
          <p class="gate-prompt-q">You chose <b>${pick.label}</b>. <b>What might it represent about exploration?</b> Share your idea with a partner.</p>
          <p class="gate-narr">There is more than one possible answer. Be ready to explain yours.</p>
        </div>` : ''}
      </section>
      ${pick || done ? `<div class="gate-closing">
        ${gi.closing.map(para).join('')}
        <button class="today-go-btn gate-begin" id="arrival-begin" data-gate-begin="1">⚔️ ${gi.button}</button>
      </div>` : `<p class="gate-hint">Choose a carving to open the gate.</p>`}
    </div>
  </div>`;
}

function renderArrivalScreen() {
  const land = STATE.arrivalLand || LANDS[0];
  if (land.gateIntro) return renderGateIntro(land, land.gateIntro);
  return `<div class="screen arrival-screen">
    <img class="arrival-banner" src="/tiles/tile_arrival.png" alt="Arrival" width="800" height="340" onerror="this.style.display='none'"/>
    <div class="arrival-body">
      <div class="arrival-land-name">Welcome to ${land.name}</div>
      <hr class="arrival-divider"/>
      <div class="arrival-intro">
        <p>You have arrived at the Verdant Vale — a land where ancient trees grow so tall their canopies swallow the sky, and every rustling leaf sounds like a whispered story waiting to be told.</p>
        <p>The Thornkin people make their home here among the roots and moss. Small, quick, and woven from bark and living green, they are the keepers of every tale the forest holds. They speak in riddles, trade in questions, and trust only those who can prove they truly understand what they read — not just the words, but the meaning beneath them.</p>
        <p>They have been watching you since you arrived.</p>
        <p>But something else watches too. Deep in the heart of the Vale, where the oldest trees grow dark and close together, a presence stirs. The Thornkin call her Seraphine. They do not say her name loudly. They say she was once a guardian — but that something changed her, and now she tests those who dare to seek mastery in her forest. Not everyone who enters the deep wood comes back out.</p>
        <p>Your journey as a scholar-adventurer begins here. Earn the trust of the Thornkin. Master the skills of this land. And when the time comes — face whatever waits for you in the dark.</p>
      </div>
      <button class="arrival-btn" id="arrival-begin">Begin Your Quest! ⚔️</button>
    </div>
  </div>`;
}

function renderSanctumMap() {
  const land = STATE.sanctumLand || STATE.lessonLand || LANDS[0];
  const landId = land.id;
  const student = STATE.student;
  const we = CLASS_DATA && CLASS_DATA.writingEvents && CLASS_DATA.writingEvents["land" + landId];
  const writeStatus = getWriteStatus(student, landId);
  const progress = getSanctumProgress(student, landId);

  // Tile positions on 1200×680 canvas — gentle arc
  const POSITIONS = [
    {x:64,  y:380}, {x:290, y:230}, {x:572, y:175},
    {x:854, y:230}, {x:1080,y:380},
  ];

  // Per-tile state: done < progress, current = progress+1 (or podium when progress>=4), else locked
  const tileNodes = SANCTUM_TILES.map((st, i) => {
    const {x, y} = POSITIONS[i];
    let state;
    const isPodium = st.id === 5;
    if (isPodium) {
      if (writeStatus === 'submitted' || writeStatus === 'approved' || writeStatus === 'revision') state = 'submitted';
      else if (writeStatus === 'confirmed') state = 'done';
      else if (progress >= 4) state = 'current';
      else state = 'locked';
    } else {
      if (i + 1 <= progress) state = 'done';
      else if (i + 1 === progress + 1) state = 'current';
      else state = 'locked';
    }
    const clickable = state === 'current' || state === 'done' || state === 'submitted' || state === 'approved' || state === 'revision';
    return `<div class="st-tile st-tile-${state}${clickable ? ' st-tile-click' : ''}" style="left:${x}px;top:${y}px"${clickable ? ` data-st="${st.id}"` : ''}>
      <div class="st-tile-img-wrap">
        <img src="${st.img}" alt="${st.name}" width="112" height="112" onerror="this.style.display='none'"/>
        ${state === 'done' ? '<div class="st-done-badge">✓</div>' : ''}
        ${state === 'current' ? '<div class="st-pulse"></div>' : ''}
        ${state === 'submitted' ? '<div class="st-pulse st-pulse-gold"></div>' : ''}
        ${state === 'approved' ? '<div class="st-done-badge st-done-badge-green">✓</div>' : ''}
        ${state === 'revision' ? '<div class="st-done-badge st-done-badge-orange">✍</div>' : ''}
      </div>
      <div class="st-tile-label">${st.name}</div>
    </div>`;
  }).join('');

  // SVG path
  const pts = POSITIONS.map(p => `${p.x + 56},${p.y + 56}`);
  const pathD = `M ${pts.join(' L ')}`;

  // Scribe intro overlay
  const bossName = (we && we.boss) ? we.boss : 'The Ancient Scribe';
  const bossSrc  = we && we.portrait ? `/bosses/${we.portrait}` : null;
  const introOverlay = STATE.scribeIntroOpen ? `
    <div class="boss-intro-overlay" id="scribe-intro-overlay">
      <div class="boss-intro-card">
        <div class="boss-intro-eyebrow">✦ The Scribe's Sanctum ✦</div>
        ${bossSrc ? `<img class="boss-intro-portrait" src="${bossSrc}" onerror="this.style.display='none'"/>` : `<div style="font-size:48px;margin:0 auto 12px;text-align:center">📜</div>`}
        <div class="boss-intro-name">${bossName}</div>
        <p class="boss-intro-text">"Welcome, young author. A great work stirs within you. Make your way through the Sanctum — each station will guide your craft."</p>
        <button class="boss-intro-btn" id="scribe-intro-close">Answer the Calling →</button>
      </div>
    </div>` : '';

  // Station modal (all tile clicks — checklist)
  const openSt = STATE.sanctumTileOpen ? SANCTUM_TILES.find(t => t.id === STATE.sanctumTileOpen) : null;
  const stModal = openSt ? (() => {
    const bits = getSanctumChecklist(student, landId, openSt.id);
    const allChecked = bits === 31;
    const isPodium = openSt.id === 5;
    const checkItems = openSt.checklist.map((text, idx) => {
      const checked = !!(bits & (1 << idx));
      return `<li class="st-check-item">
        <label class="st-check-label">
          <input type="checkbox" class="st-checkbox" data-idx="${idx}" ${checked ? 'checked' : ''}/>
          <span class="st-check-text${checked ? ' st-check-done' : ''}">${text}</span>
        </label>
      </li>`;
    }).join('');
    const btnLabel = allChecked
      ? (isPodium ? 'Submit to the Scribe ✦' : 'Mark Complete ✓')
      : 'Complete the checklist to continue';
    return `<div class="boss-intro-overlay" id="st-modal-overlay">
      <div class="st-checklist-card">
        <div class="boss-intro-eyebrow">✦ Station ${openSt.id} of 5 — ${openSt.action} ✦</div>
        <img src="${openSt.img}" style="width:72px;height:72px;object-fit:contain;margin:0 auto 10px;display:block" onerror="this.style.display='none'"/>
        <div class="boss-intro-name" style="margin-bottom:${openSt.lore ? '10px' : '16px'}">${openSt.name}</div>
        ${openSt.lore ? `<p class="boss-intro-text" style="margin-bottom:16px">"${openSt.lore}"</p>` : ''}
        <ul class="st-checklist">
          ${checkItems}
        </ul>
        <button class="boss-intro-btn" id="st-continue-btn" ${allChecked ? '' : 'disabled'}>${btnLabel}</button>
      </div>
    </div>`;
  })() : '';

  // Status bar beneath the map
  const statusBars = {
    submitted: `<div class="sanctum-status-bar sb-wait">⏳ Awaiting the Scribe's review — your teacher will update your status here.</div>`,
    approved:  `<div class="sanctum-status-bar sb-ok">✅ The Scribe is Pleased — visit the Podium to claim your reward!</div>`,
    revision:  `<div class="sanctum-status-bar sb-rev">📝 Revision requested — visit the Podium to view feedback and resubmit.</div>`,
  };

  return `<div class="screen sanctum-screen">
    <div class="sanctum-bg" style="background-image:url('/tiles/scribes-sanctum-bg.png')"></div>
    <div class="sanctum-nav">
      <button class="btn-back" id="sanctum-back">← Return to Map</button>
      <div class="ls-breadcrumb">
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">Scribe's Sanctum</span>
      </div>
    </div>
    <div class="sanctum-map-outer">
      <div class="sanctum-map-inner">
        <img class="sanctum-boss-portrait" src="/bosses/boss_kaeltharion_bg.png" alt="" aria-hidden="true" onerror="this.style.display='none'"/>
        <svg class="st-path-svg" viewBox="0 0 1200 680" preserveAspectRatio="xMidYMid meet">
          <path d="${pathD}" fill="none" stroke="rgba(245,224,144,.15)" stroke-width="10"/>
          <path d="${pathD}" fill="none" stroke="rgba(245,224,144,.45)" stroke-width="3" stroke-dasharray="10 6"/>
        </svg>
        ${tileNodes}
      </div>
    </div>
    ${statusBars[writeStatus] || ''}
    ${introOverlay}
    ${stModal}
  </div>`;
}

function renderWritingTransport() {
  const isReturn = STATE.writingTransportDir === 'out';
  const accentRgb = isReturn ? '245,158,11' : '90,40,160';
  const particles = Array.from({length:22}, (_,i) => {
    const x = 5 + ((i*37+13)%85), y = 5 + ((i*53+17)%85);
    const size = 6 + (i%5)*7, delay = (i*0.07).toFixed(2);
    return `<span style="left:${x}%;top:${y}%;width:${size}px;height:${size}px;animation-delay:${delay}s;position:absolute;border-radius:50%;background:rgba(${accentRgb},.45);animation:wt-swirl 1.9s ease-in-out ${delay}s forwards;"></span>`;
  }).join('');
  return `<div class="screen wt-screen">
    <div class="wt-inkblast">${particles}</div>
    <div class="wt-title-card">
      <div style="font-size:11px;font-weight:800;letter-spacing:2px;color:rgba(168,139,250,.75);text-transform:uppercase;margin-bottom:16px">✦ ${isReturn ? 'RETURNING HOME' : 'WRITING EVENT'} ✦</div>
      <h1>${isReturn ? 'The Calling Answered' : "The Scribe's Calling"}</h1>
      <p>${isReturn ? 'Your land awaits...' : 'The Sanctum awaits...'}</p>
    </div>
  </div>`;
}

function renderBossScreen() {
  const tile    = STATE.bossTile  || {};
  const land    = STATE.bossLand  || LANDS[0];
  const student = STATE.student;
  const m       = getMergedStudent(student);

  const bossName  = tile.name    || "Unknown Boss";
  const skillCode = tile.skill   || "";
  const skillName = STANDARD_NAMES[skillCode] || "";
  const portrait  = tile.portrait || null;
  const lore         = tile.lore         || "";
  const loreDefeated = tile.loreDefeated || "";
  const loreSeraphine= tile.loreSeraphine|| "";
  const pearUrl   = tile.pearUrl || "https://app.peardeck.com/placeholder";
  const hp        = calcHP(student);
  const hpLow     = hp < 5;
  const pos = getLandPos(student);

  const bossKey = `${land.id}_${tile.id}`;
  const bossStatus = getBossStatus(student, bossKey);
  const alreadyConfirmed = bossStatus === 'confirmed' || (pos.completed || []).includes(tile.id);
  const isDungeon = tile.type === 'dungeon';

  const hpDots = Array.from({length:10}, (_, i) =>
    `<span class="boss-hp-dot${i < hp ? " filled" : ""}"></span>`
  ).join("");

  const portraitHTML = portrait
    ? `<img class="boss-portrait" src="/bosses/${portrait}" alt="${bossName}" width="500" height="500"/>`
    : `<div class="boss-portrait boss-portrait-fallback">${BOSS_ICON[bossName] || "👹"}</div>`;

  const tombstoneHTML = `<img src="/bosses/defeated-tombstone.png" alt="Defeated" class="boss-portrait boss-tombstone" onerror="this.style.display='none'"/>`;

  const _bsEntry = BOSS_SCHEDULE[String(tile.id)];
  const introOverlay = (STATE.bossIntroOpen && bossStatus === 'not_attempted') ? `
    <div class="boss-intro-overlay" id="boss-intro-overlay">
      <div class="boss-encounter-card${portrait ? '' : ' boss-encounter-card-fallback'}"${portrait ? ` style="background-image:url('/bosses/${portrait}')"` : ''}>
        <div class="bec-eyebrow-bar">
          <div class="boss-intro-eyebrow">${_bsEntry?.label ? _bsEntry.label : '⚔ Boss Encounter ⚔'}</div>
        </div>
        <div class="bec-content">
          ${!portrait ? `<div class="bec-fallback-icon">${BOSS_ICON[bossName] || '👹'}</div>` : ''}
          <div class="boss-intro-name">${bossName}</div>
          <p class="boss-intro-text">"Before your skills can be judged, you must face the assessment. Study the lore well — your knowledge will carry you through."</p>
          <button class="boss-intro-btn" id="boss-intro-close">Enter the Battle →</button>
        </div>
      </div>
    </div>` : '';

  let bodyHTML = '';

  if (isDungeon) {
    // ── DUNGEON (Warden): full four-state flow unchanged ──────────────────
    if (alreadyConfirmed) {
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${tombstoneHTML}
        </div>
        <div class="boss-defeated-banner enter" style="animation-delay:.10s">⚔️ DEFEATED</div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name boss-name-defeated">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ""}</div>` : ""}
        </div>
        <div style="text-align:center;font-size:13px;font-weight:700;color:rgba(255,255,255,.4);margin-top:8px">✓ Already defeated</div>`;
    } else if (bossStatus === 'defeated') {
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${tombstoneHTML}
        </div>
        <div class="boss-defeated-banner enter" style="animation-delay:.10s">⚔️ DEFEATED</div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name boss-name-defeated">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ""}</div>` : ""}
        </div>
        ${loreDefeated ? `
        <div class="boss-lore-card enter" style="animation-delay:.16s">
          <p class="boss-lore">${loreDefeated}</p>
        </div>` : ""}
        ${loreSeraphine ? `
        <div class="boss-lore-card enter" style="animation-delay:.19s;border-left:2px solid rgba(168,139,250,.45)">
          <p class="boss-lore">${loreSeraphine}</p>
        </div>` : ""}
        <button class="boss-confirm-btn enter" id="boss-confirm-btn" style="animation-delay:.23s">
          📜 I Reviewed My Results — Claim Reward
        </button>`;
    } else if (bossStatus === 'retake') {
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${portraitHTML}
        </div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ""}</div>` : ""}
        </div>
        <div class="boss-retake-card enter" style="animation-delay:.16s">
          <div class="boss-retake-title">↩ Retake Needed</div>
          <p class="boss-retake-msg">Your teacher has reviewed your results. Some areas need more work. Complete the Craft Binder activity below, then use the Retake button.</p>
        </div>
        <button class="boss-fight-btn enter" id="boss-fight-btn" style="animation-delay:.22s">
          ↩ Retake Boss Fight
        </button>`;
    } else if (bossStatus === 'submitted') {
      const holdLines = [
        '"The ancient chamber awaits your results..."',
        '"Your teacher is reviewing the scrolls..."',
        '"Patience, young scholar. Judgment comes..."',
      ];
      const holdText = holdLines[Math.floor(Date.now()/4000) % holdLines.length];
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${portraitHTML}
        </div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ''}</div>` : ''}
        </div>
        <div class="boss-holding-card enter" style="animation-delay:.16s">
          <div class="boss-holding-label">⏳ Awaiting Judgment</div>
          <div class="boss-holding-spinner"></div>
          <div class="boss-holding-text">${holdText}</div>
        </div>
        <p class="boss-awaiting-review enter" style="animation-delay:.22s">Your teacher will review your results and update your status here.</p>`;
    } else {
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${portraitHTML}
        </div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ""}</div>` : ""}
        </div>
        ${lore ? `
        <div class="boss-lore-card enter" style="animation-delay:.16s">
          <p class="boss-lore">${lore}</p>
        </div>` : ""}
        <div class="boss-hp-card enter" style="animation-delay:.20s">
          <div class="boss-hp-label">❤️ Your HP</div>
          <div class="boss-hp-dots">${hpDots}</div>
          <div class="boss-hp-val">${hp} / 10</div>
        </div>
        ${hpLow ? `
        <div class="boss-hp-warning enter" style="animation-delay:.22s">
          ⚠️ Your HP is low! Complete a Side Quest before challenging this boss.
        </div>` : ""}
        <button class="boss-fight-btn enter" id="boss-fight-btn" style="animation-delay:.25s">
          ⚔️ Begin Boss Fight
        </button>
        <button class="boss-fight-btn enter" id="boss-complete-btn" style="animation-delay:.28s;background:linear-gradient(135deg,#059669,#047857);margin-top:8px">
          ✅ My Battle Is Complete
        </button>
        <p class="boss-awaiting-review enter" style="animation-delay:.32s">Complete the assessment above, then tap "My Battle Is Complete" — your teacher will review and confirm your results.</p>`;
    }
  } else {
    // ── STANDARD BOSS: simplified two-state flow ──────────────────────────
    if (alreadyConfirmed) {
      // Already completed — show portrait (not tombstone), no grave transition
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${portraitHTML}
        </div>
        <div class="boss-defeated-banner enter" style="animation-delay:.10s">⚔️ CHALLENGE COMPLETE</div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name boss-name-defeated">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ""}</div>` : ""}
        </div>
        <div style="text-align:center;font-size:13px;font-weight:700;color:rgba(255,255,255,.4);margin-top:8px">✓ Already completed — well done!</div>`;
    } else {
      // Active — exit ticket + single complete button
      bodyHTML = `
        <div class="boss-portrait-wrap enter" style="animation-delay:.06s">
          ${portraitHTML}
        </div>
        <div class="boss-identity enter" style="animation-delay:.12s">
          <h1 class="boss-name">${bossName}</h1>
          ${skillCode ? `<div class="boss-skill">${skillCode}${skillName ? ` — ${skillName}` : ""}</div>` : ""}
        </div>
        ${lore ? `
        <div class="boss-lore-card enter" style="animation-delay:.16s">
          <p class="boss-lore">${lore}</p>
        </div>` : ""}
        <div class="boss-hp-card enter" style="animation-delay:.20s">
          <div class="boss-hp-label">❤️ Your HP</div>
          <div class="boss-hp-dots">${hpDots}</div>
          <div class="boss-hp-val">${hp} / 10</div>
        </div>
        ${hpLow ? `
        <div class="boss-hp-warning enter" style="animation-delay:.22s">
          ⚠️ Your HP is low! Complete a Side Quest before challenging this boss.
        </div>` : ""}
        <button class="boss-fight-btn enter" id="boss-fight-btn" style="animation-delay:.25s">
          ⚔️ Open Exit Ticket
        </button>
        <button class="boss-fight-btn enter" id="boss-complete-btn" style="animation-delay:.28s;background:linear-gradient(135deg,#059669,#047857);margin-top:8px">
          ✅ My Battle Is Complete
        </button>
        <p class="boss-awaiting-review enter" style="animation-delay:.32s">Complete the exit ticket above, then tap "My Battle Is Complete" to finish this challenge.</p>`;
    }
  }

  return `
  <div class="screen boss-screen">
    ${starsHTML()}
    <div class="boss-wrap">

      <div class="boss-nav enter">
        <button class="btn-back" id="boss-back">← Quest Map</button>
        <div class="ls-breadcrumb">
          <span class="ls-bc-land">${land.name}</span>
          <span class="ls-bc-sep">›</span>
          <span class="ls-bc-tile">${bossName}</span>
        </div>
      </div>

      ${bodyHTML}

    </div>
  </div>
  ${introOverlay}`;
}

function renderPartnerPickerModal() {
  if (!STATE.sqPartnerPickOpen) return '';
  const period = STATE.currentPeriod;
  if (!period) return '';
  const peers = period.students.filter(s => s.id !== STATE.student.id);
  const quest = resolveCollabQuest(STATE.sideQuestTileId || 0, findTileById(STATE.sideQuestTileId));
  return `<div class="grade-modal-overlay" id="partner-pick-overlay">
    <div class="grade-modal" style="max-width:400px">
      <div class="grade-modal-title">🤝 Invite a Partner</div>
      <p class="grade-modal-sub" style="margin:0">${quest.title}</p>
      <div class="partner-list">
        ${peers.length ? peers.map(p => {
          const m = getMergedStudent(p);
          const sel = STATE.sqPartnerPickSelected === p.id;
          return `<button class="partner-row${sel ? ' partner-row-sel' : ''}" data-partner-id="${p.id}">
            <span class="partner-name">${getCharName(p)}</span>
            ${sel ? '<span class="partner-check">✓</span>' : ''}
          </button>`;
        }).join('') : '<p style="color:#94A3B8;text-align:center;font-size:13px">No classmates found.</p>'}
      </div>
      <div class="grade-modal-btns">
        <button class="btn btn-outline-sm" id="partner-pick-cancel">Cancel</button>
        <button class="btn btn-purple" id="partner-pick-send" ${!STATE.sqPartnerPickSelected ? 'disabled' : ''}>📨 Send Invite</button>
      </div>
    </div>
  </div>`;
}

function renderInviteNotifModal() {
  if (!STATE.sqInviteNotifOpen || !STATE.student) return '';
  const invites = getSQInvites(STATE.student.id);
  const pending = Object.values(invites).filter(i => i.status === 'pending');
  if (!pending.length) return '';
  const inv = pending[0];
  return `<div class="grade-modal-overlay" id="invite-notif-overlay">
    <div class="grade-modal" style="max-width:380px">
      <div class="grade-modal-title">📨 Quest Invite</div>
      <p class="grade-modal-sub"><strong>${inv.fromStudentName}</strong> wants to work on <strong>"${inv.questName || inv.questKey}"</strong> with you!</p>
      <div class="grade-modal-btns">
        <button class="btn btn-outline-sm" id="invite-decline">Decline</button>
        <button class="btn btn-purple" id="invite-accept">⚔️ Accept</button>
      </div>
    </div>
  </div>`;
}

function renderTrainingGroundsTutorial() {
  const tile    = STATE.lessonTile || {};
  const land    = STATE.lessonLand || LAND0;
  const student = STATE.student;
  const pos     = student ? getLandPos(student) : {};
  const isCompleted  = (pos.completed || []).includes(tile.id);
  const isActionable = !isCompleted && pos.tile === tile.id;

  const lumielleImg = (() => {
    const npcs = CLASS_DATA?.npcs;
    if (!npcs) return null;
    for (const key of ['lumin_lore','lumin_hint','lumin_encouragement','lumin_easter']) {
      if (npcs[key]?.image) return npcs[key].image;
    }
    return null;
  })();

  const npcClickable = isActionable && !STATE.tgContinueReady;

  const npcDialogue = STATE.tgDialogueOpen ? `
    <div class="npc-overlay" id="tg-npc-overlay">
      <div class="npc-modal">
        <button class="npc-modal-close" id="tg-npc-close" aria-label="Close">✕</button>
        ${lumielleImg ? `<img class="npc-modal-portrait" src="${lumielleImg}" alt="Lumielle" style="border-color:#0891B2"/>` : ''}
        <div class="npc-modal-name">Lumielle</div>
        <div style="text-align:center;margin-bottom:16px">
          <span class="npc-type-badge" style="background:rgba(8,145,178,.18);color:#0891B2;border:1.5px solid #0891B2">HINT</span>
        </div>
        <div class="npc-modal-dialogue">"There you go — that's all it takes. Every Lumin, Thornkin, and creature you meet works the same way. Keep your eyes open. Onward, hero."</div>
        <div class="npc-modal-footer"><button id="tg-npc-close-btn">Close</button></div>
      </div>
    </div>` : '';

  return `
  <div class="screen ls-screen">
    <div class="ls-wrap">
      <div class="ls-nav enter">
        <button class="btn-back" id="ls-back">← Quest Map</button>
        <div class="ls-breadcrumb">
          <span class="ls-bc-land">${land.name}</span>
          <span class="ls-bc-sep">›</span>
          <span class="ls-bc-tile">${tile.name || ""}</span>
        </div>
      </div>

      <div class="tg-intro-card enter" style="animation-delay:.06s">
        <p>Every hero needs a place to call home. This is yours — the quiet corner of the Realm where you'll return between every quest, every trial, every victory. And you're not alone here. The Lumin have lived in this village since before the Realm had a name.</p>
      </div>

      <div class="tg-npc-stage enter" style="animation-delay:1s">
        <div class="tg-npc-figure${npcClickable ? ' tg-npc-clickable' : ''}" ${npcClickable ? 'id="tg-lumielle"' : ''}>
          <div class="tg-npc-ring tg-npc-ring-outer"></div>
          <div class="tg-npc-ring tg-npc-ring-inner"></div>
          ${lumielleImg
            ? `<img class="tg-npc-portrait" src="${lumielleImg}" alt="Lumielle"/>`
            : `<div class="tg-npc-portrait tg-npc-fallback">👤</div>`}
          <div class="tg-npc-name">Lumielle</div>
        </div>
        ${!isCompleted && !STATE.tgContinueReady ? `
          <div class="tg-speech-bubble">
            <p>Psst — over here! I'm Lumielle. You'll meet folks like me in every land you visit. Some of us know a helpful hint. Some of us just like to talk. Go on — give me a click and see what I say.</p>
          </div>` : ''}
      </div>

      ${STATE.tgContinueReady || isCompleted ? `
        <button class="ls-submit-btn enter" id="ls-submit" ${!isActionable ? 'disabled' : ''} data-completed="${!isActionable}" style="animation-delay:.1s">
          ${!isActionable ? 'Quest Complete ✓' : 'Continue →'}
        </button>` : ''}
    </div>
    ${npcDialogue}
  </div>`;
}

// Lesson page wrapper: (1) unreleased session → locked card for the student; (2) teacher preview →
// the student page with a banner (nothing can be saved: lessonActionBlocked() is true in preview).
function renderLessonStop() {
  const tile = STATE.lessonTile || {}, land = STATE.lessonLand || LANDS[0], student = STATE.student;
  if (!STATE.lessonPreview && student && isManaged(getReleaseCfg(land.id)) && isReleaseTile(land, tile) && !tileOpenFor(student, land.id, tile.id))
    return renderLockedLesson(land, tile);
  if (!STATE.lessonPreview) return renderLessonStopPage();
  const cu = isCatchUpPilot(land.id, tile.id);
  const showCu = cu && STATE.lessonPreviewCatchUp;
  const rel = summarizeRelease(getReleaseCfg(land.id), tile.id, CLASS_IDS, dateReleasedFor(land.id, tile.id));
  const relTxt = !isManaged(getReleaseCfg(land.id)) ? 'Release mode is off for this land (release dates apply).'
    : rel.state === 'all' ? 'Released for all periods.' : rel.state === 'none' ? 'Locked for all periods.' : `Released for ${rel.open.map(c => 'Period ' + c).join(', ')} only.`;
  const banner = `<div class="ls-preview-banner" role="status"><b>👁 Teacher preview</b> — this is what students see. Nothing is saved. ${relTxt}
      ${cu ? `<div class="ls-preview-tabs"><button class="btn btn-outline-sm${showCu ? '' : ' ls-preview-on'}" data-preview-cu="0">Lesson page</button><button class="btn btn-outline-sm${showCu ? ' ls-preview-on' : ''}" data-preview-cu="1">Missed-day catch-up page</button></div>` : ''}</div>`;
  if (showCu) {
    return `<div class="screen ls-screen"><div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      ${banner}
      ${renderCatchUpPilot({ id: '__preview' }, land, tile)}
    </div></div>`;
  }
  return renderLessonStopPage().replace('<div class="ls-card enter">', `<div class="ls-card enter">${banner}`);
}
// Teacher preview of any session's student page (locked or not). Read-only.
function openLessonPreview(landId, tileId, returnTo) {
  const land = _landById(landId); const tile = land && land.tiles.find(t => t.id === Number(tileId));
  if (!tile) return;
  STATE.student = null; STATE.lessonPreview = true; STATE.lessonPreviewCatchUp = false; STATE.lessonPreviewReturn = returnTo;
  STATE.lessonTile = tile; STATE.lessonLand = land; STATE.lessonOpenedAt = Date.now(); STATE.cu3 = null; STATE.catchUpOpen = false;
  STATE.screen = 'lesson-stop'; mount();
}
function renderLockedLesson(land, tile) {
  const name = sessionLabel(tile) || tile.name || 'This lesson';
  return `<div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
      </div>
      <div class="ls-locked-card" id="ls-locked" role="status">
        <div class="ls-locked-icon" aria-hidden="true">🔒</div>
        <h2 class="ls-locked-h">${escHtml(name.split(' · ')[0])} isn’t open yet</h2>
        <p>${getClassTeacherName()} will unlock it when your class is ready. Until then, you can finish any lesson or catch-up that is already open.</p>
      </div>
      ${tile.sessionLore ? `<p class="ls-locked-lore">${escHtml(tile.sessionLore)}</p>` : ''}
    </div>
  </div>`;
}
function renderLessonStopPage() {
  const tile     = STATE.lessonTile || {};
  const land     = STATE.lessonLand || LANDS[0];
  const student  = STATE.student;
  const title    = tile.sessionTitle || tile.name || "Lesson";
  const desc     = tile.sessionDesc  || "";
  const mustDo   = tile.mustDo   || [];
  const shouldDo = tile.shouldDo || [];
  const aspireTo = tile.aspireTo || [];
  const wbRef    = tile.workbookRef || "";
  const progress = student ? getTaskProgress(student.id, tile.id) : {};
  const videoOpened = !!progress.videoOpened;
  const mustAllDone = mustDo.length === 0 || mustDo.every((_, i) => (progress.mustDo || [])[i]);
  const pos = student ? getLandPos(student) : {};
  const isCompleted  = (pos.completed || []).includes(tile.id);
  const isBranchTile = tile.pathType === 'loot' || !!tile.parentTileId;
  const isLessonTile  = tile.type === 'lesson' && !isBranchTile;
  const isBossSession = isLessonTile && !!BOSS_SCHEDULE[String(tile.id)];
  const bossScheduleEntry = isBossSession ? BOSS_SCHEDULE[String(tile.id)] : null;
  const waygroundDone    = !!(progress.wayground       || [])[0];
  const workbookDone     = !!(progress.workbook        || [])[0];
  const bothChecked      = waygroundDone && workbookDone;
  const exitTicketOpened = !!(progress.exitTicketOpened|| [])[0];
  const outcomeRecorded  = !!(progress.outcomeRecorded || [])[0];
  const outcomeWasFail   = !!(progress.outcomeFail     || [])[0];
  const pearUrl = getEffectivePear(land, tile);
  // Branch tiles are actionable when their parent is completed and they aren't yet.
  // Main-path tiles are actionable only when they are the student's current tile.
  const isActionable = !isCompleted && (
    isBranchTile
      ? (pos.completed || []).includes(tile.parentTileId)
      : pos.tile === tile.id
  );

  const tierHTML = (tasks, tier, cls, icon, label, tierLocked = false, xpNote = null) => {
    if (!tasks.length) return "";
    const prog = progress[tier] || [];
    const isDisabled = tierLocked;
    const rows = tasks.map((t, i) => {
      const checked = prog[i] || false;
      return `<label class="ls-task${checked ? " ls-task-done" : ""}${isDisabled ? " ls-task-locked" : ""}">
        <input type="checkbox" class="ls-check" data-tier="${tier}" data-idx="${i}" ${checked ? "checked" : ""} ${isDisabled ? "disabled" : ""}/>
        <span>${t}</span>
      </label>`;
    }).join("");
    return `<div class="ls-tier ${cls}${tierLocked ? " ls-tier-dimmed" : ""}">
      <div class="ls-tier-header">
        <span class="ls-tier-icon">${icon}</span>
        <span class="ls-tier-label">${label}</span>
        ${xpNote ? `<span class="ls-xp-note">${xpNote}</span>` : ""}
      </div>
      <div class="ls-tier-body">${rows}</div>
    </div>`;
  };

  const loreText = tile.sessionLore || land.lore;
  const loreSection = loreText ? `<div class="ls-lore">
    <div class="ls-lore-inner">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="rgba(0,0,0,.38)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="ls-lore-icon" aria-hidden="true">
        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
      </svg>
      <p class="ls-lore-text">${loreText}</p>
    </div>
  </div>` : '';

  const _overlays = `
    ${STATE.student ? `<button class="ls-help-btn${STATE.helpFlagged ? ' flagged' : ''}" id="ls-help-btn" ${STATE.helpFlagged ? 'disabled' : ''}>${STATE.helpFlagged ? '🙋 Help requested' : '🙋 Need help?'}</button>` : ''}
    ${renderHelpModal()}
    ${STATE.sideQuestModalOpen ? (() => {
      const tid = STATE.sideQuestTileId;
      const tile = findTileById(tid);
      const collab = resolveCollabQuest(tid, tile);
      const sq = STATE.student ? getActiveSideQuests(STATE.student) : {};
      const collabKey = `${tid}_collab`;
      const collabAccepted = !!sq[collabKey];
      return `<div class="sq-overlay" id="sq-overlay">
        <div class="sq-modal">
          <div class="sq-title">⚔️ Side Quest Unlocked!</div>
          <p class="sq-sub">Complete this bonus challenge to earn extra XP!</p>
          ${getCollabQuestsEnabled() ? `<div class="sq-card sq-collab">
            <div class="sq-card-type">🤝 Collaborative Quest</div>
            <div class="sq-card-name">${collab.title}</div>
            <div class="sq-card-desc">${collab.desc}</div>
            <div class="sq-card-footer">
              <span class="sq-xp">+${collab.xp} XP</span>
              ${collabAccepted
                ? `<span class="sq-accepted">✓ Accepted</span>`
                : `<button class="btn-sq-accept" data-sq-key="${collabKey}" data-sq-idx="0" data-sq-type="collab">Accept</button>`}
            </div>
          </div>` : ''}
          <button class="btn-sq-close" id="sq-close">Continue to Quest Map →</button>
        </div>
      </div>`;
    })() : ''}
    ${renderPartnerPickerModal()}`;

  const _bsGK = BOSS_SCHEDULE[String(tile.id)];
  const isGatekeeper = _bsGK && _bsGK.type === 'gatekeeper';

  if (isGatekeeper) {
    const assessUrl = getEffectivePear(land, tile) || _bsGK.assessmentUrl || '';
    const bossDisplayName = _bsGK.bossName || tile.name || 'Gatekeeper';
    const portraitSrc = _bsGK.portrait ? `/bosses/${_bsGK.portrait}` : null;
    return `
<style>
.gk-screen { background:#0d0a1a !important; }
.gk-modal {
  position:relative;
  max-width:560px;
  margin:0 auto;
  padding-bottom:40px;
  display:flex;
  flex-direction:column;
  align-items:stretch;
  min-height:100vh;
}
.gk-hero {
  width:100%;
  aspect-ratio:16/9;
  overflow:hidden;
  background:#1a1030;
  flex-shrink:0;
}
.gk-hero img {
  width:100%;
  height:100%;
  object-fit:cover;
  display:block;
}
.gk-hero-fallback {
  width:100%;
  height:100%;
  display:flex;
  align-items:center;
  justify-content:center;
  font-size:80px;
  background:linear-gradient(160deg,#1a1030 0%,#2a1a50 100%);
}
.gk-eyebrow {
  text-align:center;
  font-size:11px;
  font-weight:800;
  letter-spacing:2.5px;
  text-transform:uppercase;
  color:rgba(251,191,36,.75);
  padding:22px 24px 0;
}
.gk-boss-name {
  text-align:center;
  font-size:clamp(28px,6vw,40px);
  font-weight:900;
  letter-spacing:-0.5px;
  color:#f5e9c8;
  padding:8px 24px 0;
  line-height:1.15;
}
.gk-lore {
  margin:20px 24px 0;
  background:rgba(255,255,255,.05);
  border:1px solid rgba(255,255,255,.1);
  border-radius:10px;
  padding:14px 16px;
  color:rgba(245,233,200,.75);
  font-style:italic;
  font-size:14px;
  line-height:1.65;
}
.gk-cta {
  margin:28px 24px 0;
  padding:16px;
  background:linear-gradient(135deg,#b86e18 0%,#e8a22a 100%);
  color:#1a0d00;
  font-weight:800;
  font-size:17px;
  letter-spacing:.4px;
  border:none;
  border-radius:10px;
  cursor:pointer;
  transition:opacity .15s;
  text-align:center;
}
.gk-cta:hover { opacity:.88; }
.gk-cta-hint {
  text-align:center;
  margin-top:10px;
  font-size:12px;
  color:rgba(245,233,200,.35);
}
.gk-close {
  position:absolute;
  top:14px;
  right:14px;
  background:rgba(0,0,0,.5);
  border:1px solid rgba(255,255,255,.15);
  color:rgba(255,255,255,.65);
  border-radius:50%;
  width:32px;
  height:32px;
  font-size:14px;
  cursor:pointer;
  display:flex;
  align-items:center;
  justify-content:center;
  z-index:10;
  line-height:1;
}
.gk-close:hover { background:rgba(0,0,0,.75);color:#fff; }
</style>
<div class="screen ls-screen gk-screen">
  <div class="gk-modal">
    <button class="gk-close ls-back-btn" aria-label="Close">✕</button>
    <div class="gk-hero">
      ${portraitSrc
        ? `<img src="${portraitSrc}" alt="${bossDisplayName}" onerror="this.parentNode.innerHTML='<div class=\\'gk-hero-fallback\\'>⚔️</div>'"/>`
        : `<div class="gk-hero-fallback">⚔️</div>`}
    </div>
    <div class="gk-eyebrow">Trial of ${land.trialName || 'the Vale'}</div>
    <div class="gk-boss-name">${bossDisplayName}</div>
    ${loreText ? `<div class="gk-lore">"${loreText}"</div>` : ''}
    ${linkBtnOpen('gk-cta', 'gk-begin-btn', normalizeLink(assessUrl), false)}⚔️ Begin the Trial${linkBtnClose(normalizeLink(assessUrl), false)}
    ${!assessUrl ? `<div class="gk-cta-hint">Assessment link coming soon</div>` : ''}
  </div>
  ${_overlays}
</div>`;
  }

  if (isLessonTile) {
    const passLabel      = isBossSession ? '🏆 I Won!' : '✅ Training Complete!';
    const failLabel      = isBossSession ? '💀 I Was Defeated' : '🔄 Needs More Practice';
    const showOutcome    = exitTicketOpened && !outcomeRecorded;
    const showDone       = isCompleted || outcomeRecorded;

    // ── Session number label (e.g. "Session 4") ───────────────────────────
    const sessNum    = tile.name && /^S\d+$/i.test(tile.name) ? tile.name.replace(/^S/i,'') : null;
    const sessLabel  = sessNum ? `Session ${sessNum}` : (tile.name || '');

    // ── Release date ──────────────────────────────────────────────────────
    const tileIsLocked   = isTileLocked(land.id, tile.id);
    const releaseDate    = getReleaseDate(land.id, tile.id);
    const releaseDateStr = releaseDate
      ? releaseDate.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' })
      : null;

    // ── Missed tile detection ─────────────────────────────────────────────
    const tileMissed = student ? isTileMissed(student, land, tile.id) : false;

    // ── Catch-up pilot (Land 2 · Session 2): Recap → Example → Your Work → Submit ──
    if (student && isCatchUpPilot(land.id, tile.id) && (tileMissed || hasCatchUpReview(student.id, land.id, tile.id))) {
      return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${sessLabel}${releaseDateStr ? ` · ${releaseDateStr}` : ''}</span>
      </div>
      ${tileMissed ? `<div class="st-missed-badge">⚠️ Missed — catch up below</div>` : ''}
      ${renderCatchUpPilot(student, land, tile)}
    </div>
    ${_overlays}
  </div>`;
    }

    // ── Lesson schedule entry ─────────────────────────────────────────────
    const schedEntry     = getLessonScheduleEntry(land.id, tile.id);
    const waygroundUrl   = getEffectiveWayground(land, tile);
    const readAndLearnDone   = waygroundDone;
    const exitTicketReady    = readAndLearnDone;

    // ── Gate-boss missed-session warning ──────────────────────────────────
    const isGateTile = !!(BOSS_SCHEDULE[String(tile.id)] && BOSS_SCHEDULE[String(tile.id)].type === 'gatekeeper');
    const missedBeforeGate = (student && isGateTile) ? missedCountBeforeGate(student, land, tile.id) : 0;

    // ── Session image ─────────────────────────────────────────────────────
    const sessionImageHtml = (() => {
      if (schedEntry.imageUrl) {
        return `<div style="border-radius:12px;overflow:hidden;margin:10px 0">
          <img src="${schedEntry.imageUrl}" alt="" style="width:100%;height:auto;display:block;max-height:220px;object-fit:cover"/>
        </div>`;
      }
      const bs = bossScheduleEntry;
      if (bs && bs.portrait) {
        const isFGK = bs.type === 'finalGatekeeper';
        const w = isFGK ? 'clamp(220px,85%,340px)' : 'clamp(180px,75%,280px)';
        return `<div style="text-align:center;padding:12px 0 4px">
          ${isFGK ? `<div style="font-size:11px;font-weight:800;letter-spacing:1.8px;color:rgba(251,191,36,.85);text-transform:uppercase;margin-bottom:8px">${bs.label || 'Final Trial'}</div>` : ''}
          <div style="width:${w};aspect-ratio:16/9;overflow:hidden;border-radius:10px;margin:0 auto;background:rgba(30,27,75,.08)">
            <img src="/bosses/${bs.portrait}" alt="${bs.bossName || ''}" style="width:100%;height:100%;object-fit:cover;display:block" onerror="this.style.display='none'"/>
          </div>
        </div>`;
      }
      const PIP_TILES = { 8:'npc_pip1.png', 14:'npc_pip2.png', 40:'npc_pip3.png' };
      const pipImg = PIP_TILES[tile.id];
      if (pipImg) {
        return `<div style="text-align:center;padding:8px 0 4px">
          <img src="/npcs/${pipImg}" alt="Pip" style="width:clamp(100px,40%,160px);height:auto;border-radius:10px;display:inline-block" onerror="this.style.display='none'"/>
        </div>`;
      }
      return `<div class="st-img-placeholder" aria-hidden="true">📖</div>`;
    })();

    // ── Catch-up panel (shown as PRIMARY for missed tiles, optional otherwise) ──
    const catchUpEligible  = !showDone && (tileMissed || showCatchUp(student, land.id, tile.id));
    const catchUpForcedOpen = tileMissed; // missed = catch-up is the main content
    const catchUpOpen      = catchUpForcedOpen || !!STATE.catchUpOpen;
    const catchUpHtml = catchUpOpen ? (() => {
      const recapText  = schedEntry.recapText || '';
      const skillVideo = schedEntry.skillVideo || '';
      const cuPearUrl  = pearUrl;
      return `<div class="cu-panel${catchUpForcedOpen ? '' : ' enter'}" id="cu-panel">
        <div class="cu-panel-hdr">
          <span class="cu-panel-title">📚 Catch up — ${sessLabel}</span>
          ${!catchUpForcedOpen ? `<button class="cu-panel-close" id="cu-close-btn">✕</button>` : ''}
        </div>
        <div class="cu-step">
          <div class="cu-step-num">1</div>
          <div class="cu-step-body">
            <div class="cu-step-label">${sessLabel}: Quest Recap</div>
            ${recapText
              ? `<div class="cu-recap-text">${recapText.replace(/\n/g,'<br>')}</div>`
              : `<div class="cu-recap-text cu-recap-empty">Your teacher hasn't added a recap yet — check back soon.</div>`}
          </div>
        </div>
        <div class="cu-step">
          <div class="cu-step-num">2</div>
          <div class="cu-step-body">
            <div class="cu-step-label">${sessLabel}: Skill Video</div>
            ${skillVideo
              ? `<a class="cu-link-btn" href="${normalizeLink(skillVideo)}" target="_blank" rel="noopener noreferrer">▶ ${sessLabel}: Watch the Skill Video</a>`
              : `<span class="cu-link-empty">Video link coming soon</span>`}
          </div>
        </div>
        <div class="cu-step">
          <div class="cu-step-num">3</div>
          <div class="cu-step-body">
            <div class="cu-step-label">${sessLabel}: Exit Ticket</div>
            <p class="cu-step-hint">Open the Quest Recap in another tab while you work on the Exit Ticket.</p>
            ${cuPearUrl
              ? `<a class="cu-link-btn" href="${cuPearUrl}" target="_blank" rel="noopener noreferrer" id="cu-pear-btn">🏹 ${sessLabel}: Take the Exit Ticket</a>
                 <button class="cu-complete-btn" id="cu-complete-btn" style="margin-top:10px">✅ Mark as Complete (Catch-Up)</button>`
              : `<span class="cu-link-empty">Exit ticket link coming soon</span>`}
          </div>
        </div>
      </div>`;
    })() : '';

    // ── Locked / regular buttons ──────────────────────────────────────────
    const wgDisabled  = tileIsLocked || showDone;
    const etDisabled  = tileIsLocked || !exitTicketReady || !pearUrl || showDone;
    const wgLabel     = tileIsLocked
      ? `🔒 Opens ${releaseDateStr || 'soon'}`
      : (readAndLearnDone ? `✓ ${sessLabel}: Read and Learn` : `📖 ${sessLabel}: Read and Learn`);
    const etLabel     = tileIsLocked
      ? `🔒 Opens ${releaseDateStr || 'soon'}`
      : (isBossSession ? `⚔️ ${sessLabel}: Defeat the Boss` : `🏹 ${sessLabel}: Exit Ticket`);

    const showRegularButtons = !showDone && !catchUpForcedOpen;

    return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${sessLabel}${releaseDateStr ? ` · ${releaseDateStr}` : ''}</span>
      </div>
      ${tileMissed ? `<div class="st-missed-badge">⚠️ Missed — complete the catch-up below</div>` : ''}
      ${missedBeforeGate > 0 ? `<div class="st-gate-warn">📋 You have ${missedBeforeGate} missed session${missedBeforeGate!==1?'s':''} before this assessment. Finish your catch-up first if you can.</div>` : ''}
      ${sessionImageHtml}
      ${loreSection}
      ${showRegularButtons ? `
      ${linkBtnOpen(`st-rl-btn${readAndLearnDone ? ' st-rl-done' : ''}${wgDisabled ? ' st-btn-locked' : ''}`, 'st-rl-btn', waygroundUrl, wgDisabled)}
        ${wgLabel}
      ${linkBtnClose(waygroundUrl, wgDisabled)}
      ${linkBtnOpen(`st-et-btn${etDisabled ? ' st-btn-locked' : ''}`, 'st-et-btn', pearUrl, etDisabled)}
        ${etLabel}
      ${linkBtnClose(pearUrl, etDisabled)}
      ${!exitTicketReady && !tileIsLocked ? `<p class="ls-pear-hint">Click "${sessLabel}: Read and Learn" first to unlock the Exit Ticket.</p>` : ''}
      ${!waygroundUrl && !tileIsLocked ? `<p class="ls-pear-hint">The Read and Learn link for ${sessLabel} hasn't been added yet. Let ${getClassTeacherName()} know.</p>` : ''}
      ${exitTicketReady && !pearUrl && !tileIsLocked ? '<p class="ls-pear-hint">Exit ticket link coming soon.</p>' : ''}
      ` : ''}
      ${showOutcome ? `<p class="ls-outcome-prompt">How did it go?</p>
      <div class="ls-outcome-btns">
        <button class="ls-outcome-btn ls-outcome-pass" id="ls-outcome-pass">${passLabel}</button>
        <button class="ls-outcome-btn ls-outcome-fail" id="ls-outcome-fail">${failLabel}</button>
      </div>` : ''}
      ${showDone ? `<div class="ls-done-state">
        ${outcomeWasFail
          ? (isBossSession
              ? `<div class="ls-retry-card">⚔️ That one didn't go your way — but you're still moving forward! Your teacher will set up another shot at this challenge soon.</div>`
              : `<div class="ls-done-msg">📚 That one needs more practice — your teacher has been notified and will help you get there.</div>`)
          : `<div class="ls-done-msg">✅ ${sessLabel} complete! Well done, warrior.</div>`}
      </div>` : ''}
      ${(() => {
        // Secondary catch-up area. Never blocks today's lesson; teacher exceptions still apply.
        const showCuBtn = catchUpEligible && !catchUpForcedOpen && !catchUpOpen;
        const _today = student ? getTodaysLessonInfo(student) : null;
        const isToday = !!(_today && _today.status === 'ok' && _today.tile.id === tile.id && _today.land.id === land.id);
        const missedOthers = (isToday && !tileMissed) ? getMissedTiles(student, land).filter(tid => tid !== tile.id) : [];
        if (!showCuBtn && !missedOthers.length) return '';
        return `<div class="cu-secondary">
          ${isToday ? `<p class="cu-guidance">Finish today's lesson first, unless ${getClassTeacherName(student)} directs you otherwise.</p>` : ''}
          ${showCuBtn ? `<button class="cu-open-btn" id="cu-open-btn">📚 Catch up on a missed lesson</button>` : ''}
          ${missedOthers.length ? `<div class="cu-missed-list"><span class="cu-missed-lbl">${showCuBtn ? 'Other missed lessons:' : '📚 Catch up on a missed lesson:'}</span>
            ${missedOthers.map(tid => { const mt = land.tiles.find(t => t.id === tid); return mt ? `<button class="cu-missed-link" data-open-missed="${tid}">${sessionLabel(mt).split(' · ')[0]}</button>` : ''; }).join('')}
          </div>` : ''}
        </div>`;
      })()}
      ${catchUpHtml}
      ${wbRef ? `<div class="ls-workbook">${wbRef}</div>` : ""}
    </div>
    ${_overlays}
  </div>`;
  }

  if (tile.type === 'camp') {
    const campTaskDone = !!(progress.campTask || [])[0];
    const showCampDone = isCompleted;
    const PIP_TILES_C = { 8:'npc_pip1.png', 14:'npc_pip2.png', 40:'npc_pip3.png' };
    const pipImg = PIP_TILES_C[tile.id];
    const campPortrait = pipImg
      ? `<div style="text-align:center;padding:12px 0 4px">
           <img src="/npcs/${pipImg}" alt="Pip"
                style="width:clamp(120px,45%,180px);height:auto;border-radius:10px;display:inline-block"
                onerror="this.style.display='none'"/>
         </div>`
      : `<div style="text-align:center;padding:12px 0 4px;font-size:48px">⛺</div>`;
    return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${tile.name || ""}${tile.sessionTitle ? ` — ${tile.sessionTitle}` : ""}</span>
      </div>
      ${campPortrait}
      ${loreSection}
      ${showCampDone
        ? `<div class="ls-done-state"><div class="ls-done-msg">✅ Quest complete! Well done, warrior.</div></div>`
        : `<label class="ls-flow-check-item${campTaskDone ? ' ls-flow-check-done' : ''}" style="margin-top:18px">
             <input type="checkbox" id="camp-task-check" ${campTaskDone ? 'checked' : ''}/>
             <span>I met with my teacher and completed today's task.</span>
             ${campTaskDone ? '<span class="ls-flow-check-badge">✓</span>' : ''}
           </label>
           <button class="ls-submit-btn${campTaskDone ? ' enter' : ''}" id="camp-complete-btn" ${(!isActionable || !campTaskDone) ? 'disabled' : ''} style="margin-top:14px">
             ${!isActionable ? 'Quest Complete ✓' : campTaskDone ? '✅ Quest Complete!' : '🔒 Check the box above to continue'}
           </button>`}
    </div>
    ${_overlays}
  </div>`;
  }

  if (tile.type === 'studyHall') {
    const showSHDone = isCompleted;
    return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${tile.name || ""}${tile.sessionTitle ? ` — ${tile.sessionTitle}` : ""}</span>
      </div>
      <div style="text-align:center;padding:12px 0 4px;font-size:48px">⚔️</div>
      ${loreSection}
      ${showSHDone
        ? `<div class="ls-done-state"><div class="ls-done-msg">✅ Quest complete! Well done, warrior.</div></div>`
        : `<button class="ls-submit-btn enter" id="sh-complete-btn" ${!isActionable ? 'disabled' : ''}>
             ${!isActionable ? 'Quest Complete ✓' : '⚔️ Complete Practice Battle'}
           </button>`}
    </div>
    ${_overlays}
  </div>`;
  }

  if (tile.type === 'loot') {
    const _encounter = getLootEncounter(land, tile);
    if (_encounter) return renderLootEncounter(_encounter, { student, tile, land, isCompleted, isActionable, overlays: _overlays });
    const challenge = LOOT_CHALLENGES[tile.id];
    if (!challenge) {
      return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${tile.name || ""}</span>
      </div>
      <div style="text-align:center;padding:24px 0 8px;font-size:48px">💰</div>
      <div class="ls-done-state" style="text-align:center">
        <div class="ls-done-msg" style="color:rgba(251,191,36,.85)">⚒️ Challenge coming soon — check back later!</div>
      </div>
    </div>
    ${_overlays}
  </div>`;
    }

    const lootProgress = progress.lootAnswers || {};
    const submitted = !!(progress.lootSubmitted);
    const score = submitted ? (progress.lootScore || 0) : null;
    const total = challenge.questions.length;
    const passed = submitted && score === total;

    const questionsHTML = challenge.questions.map((q, qi) => {
      const chosen = lootProgress[qi] != null ? lootProgress[qi] : null;
      return `<div class="loot-question" data-qi="${qi}" style="margin-bottom:18px">
        <div style="font-size:13px;font-weight:700;color:var(--text-dark);margin-bottom:8px">${qi+1}. ${q.q}</div>
        ${q.choices.map((c, ci) => {
          let style = "display:block;padding:8px 12px;margin-bottom:6px;border-radius:8px;border:1.5px solid rgba(124,58,237,.2);cursor:pointer;font-size:12px;color:var(--text-dark);background:rgba(124,58,237,.04);transition:border-color .15s,background .15s";
          if (submitted) {
            if (ci === q.answer) style += ";border-color:#059669;background:rgba(5,150,105,.08);color:#065F46;font-weight:700";
            else if (ci === chosen && ci !== q.answer) style += ";border-color:#DC2626;background:rgba(220,38,38,.07);color:#991B1B";
          } else if (ci === chosen) {
            style += ";border-color:#7C3AED;background:rgba(124,58,237,.1)";
          }
          return `<label style="${style}">
            <input type="radio" name="loot-q${qi}" value="${ci}" ${chosen === ci ? 'checked' : ''} ${submitted ? 'disabled' : ''} style="margin-right:8px;accent-color:#7C3AED"/>
            ${c}
          </label>`;
        }).join('')}
      </div>`;
    }).join('');

    const doneState = isCompleted
      ? `<div class="ls-done-state"><div class="ls-done-msg">✅ Loot claimed! Treasure secured.</div></div>`
      : submitted
        ? `<div style="text-align:center;margin:16px 0 8px">
            <div style="font-size:20px;font-weight:900;color:${passed ? '#059669' : '#DC2626'};margin-bottom:4px">${passed ? '🎉 Perfect Score!' : `${score}/${total} correct`}</div>
            ${passed
              ? `<div style="font-size:13px;color:var(--text-mid);margin-bottom:14px">You answered every question correctly — treasure awaits!</div>
                 <button class="ls-submit-btn enter" id="loot-claim-btn" style="margin-top:0">💰 Claim Loot!</button>`
              : `<div style="font-size:13px;color:var(--text-mid)">Review the correct answers above, then try again when your teacher resets this tile.</div>`}
           </div>`
        : `<button class="ls-submit-btn" id="loot-submit-btn" style="margin-top:8px">⚔️ Submit Answers</button>`;

    return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${tile.name || ""}</span>
      </div>
      <div style="text-align:center;padding:12px 0 4px;font-size:48px">💰</div>
      ${loreSection}
      <div style="background:rgba(245,158,11,.07);border:1.5px solid rgba(245,158,11,.3);border-radius:10px;padding:14px 16px;margin:12px 0;font-size:13px;line-height:1.6;color:var(--text-mid);font-style:italic">
        "${challenge.flavorText}"
      </div>
      <div style="margin-top:16px">
        ${isCompleted ? '' : questionsHTML}
      </div>
      ${doneState}
    </div>
    ${_overlays}
  </div>`;
  }

  return `
  <div class="screen ls-screen">
    <div class="ls-card enter">
      <button class="npc-modal-close ls-back-btn" aria-label="Close">✕</button>
      <div class="ls-breadcrumb" style="padding-right:28px;margin-bottom:4px">
        <button class="ls-bc-back ls-back-btn">← Quest Map</button>
        <span class="ls-bc-sep" style="margin:0 4px;opacity:.35">|</span>
        <span class="ls-bc-land">${land.name}</span>
        <span class="ls-bc-sep">›</span>
        <span class="ls-bc-tile">${tile.name || ""}${tile.sessionTitle ? ` — ${tile.sessionTitle}` : ""}</span>
      </div>
      ${(() => {
        const bs = BOSS_SCHEDULE[String(tile.id)];
        if (bs && bs.portrait) {
          const isFGK = bs.type === 'finalGatekeeper';
          const w = isFGK ? 'clamp(220px,85%,340px)' : 'clamp(180px,75%,280px)';
          const bookFallback = "<svg xmlns=\\'http://www.w3.org/2000/svg\\' viewBox=\\'0 0 24 24\\' width=\\'48\\' height=\\'48\\' fill=\\'none\\' stroke=\\'rgba(30,27,75,.2)\\' stroke-width=\\'1.5\\' stroke-linecap=\\'round\\' stroke-linejoin=\\'round\\'><path d=\\'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z\\'/><path d=\\'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z\\'/></svg>";
          return `<div style="text-align:center;padding:12px 0 4px">
            ${isFGK ? `<div style="font-size:11px;font-weight:800;letter-spacing:1.8px;color:rgba(251,191,36,.85);text-transform:uppercase;margin-bottom:8px">${bs.label || 'Final Trial'}</div>` : ''}
            <div style="width:${w};aspect-ratio:16/9;overflow:hidden;border-radius:10px;margin:0 auto;background:rgba(30,27,75,.08)">
              <img src="/bosses/${bs.portrait}" alt="${bs.bossName || ''}"
                   style="width:100%;height:100%;object-fit:cover;display:block"
                   onerror="this.outerHTML='${bookFallback}'"/>
            </div>
          </div>`;
        }
        const PIP_TILES = { 8:'npc_pip1.png', 14:'npc_pip2.png', 40:'npc_pip3.png' };
        const pipImg = PIP_TILES[tile.id];
        if (pipImg) {
          return `<div style="text-align:center;padding:12px 0 4px">
            <img src="/npcs/${pipImg}" alt="Pip"
                 style="width:clamp(120px,45%,180px);height:auto;border-radius:10px;display:inline-block"
                 onerror="this.style.display='none'"/>
          </div>`;
        }
        return `<div style="text-align:center;padding:12px 0 4px" aria-hidden="true">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="rgba(30,27,75,.2)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
          </svg>
        </div>`;
      })()}
      ${loreSection}
      ${linkBtnOpen('ls-video-btn', 'ls-video-btn', getEffectiveWayground(land, tile) || 'https://wayground.com', false)}
        <span class="ls-play-icon">▶</span>
        <span>Open Lesson</span>
      </a>
      <div class="ls-tiers">
        ${!videoOpened ? `<div class="ls-video-lock-hint">🔒 Watch the video first to unlock this checklist.</div>` : ''}
        ${tierHTML(mustDo, "mustDo", "ls-tier-must", "🔴", "Must Do", !videoOpened)}
        ${tierHTML(shouldDo, "shouldDo", "ls-tier-should", "🟡", "Should Do", !mustAllDone, "+5 XP")}
        ${tierHTML(aspireTo, "aspireTo", "ls-tier-aspire", "🟢", "Aspire To", !mustAllDone, "+5 XP")}
      </div>
      <button class="ls-submit-btn" id="ls-submit" ${(!isActionable || !mustAllDone) ? "disabled" : ""} data-completed="${!isActionable}">
        ${!isActionable ? "Quest Complete ✓" : mustAllDone ? "✅ I'm Ready!" : "🔒 Complete Must Do tasks to continue"}
      </button>
      ${wbRef ? `<div class="ls-workbook">${wbRef}</div>` : ""}
    </div>
    ${_overlays}
  </div>`;
}

function renderNpcModal() {
  if (!STATE.npcOpen || !STATE.currentNpcKey) return "";
  const npc = CLASS_DATA && CLASS_DATA.npcs && CLASS_DATA.npcs[STATE.currentNpcKey];
  if (!npc) return "";
  const tc  = NPC_TYPE_COLOR[npc.type] || "#888";
  const bg  = NPC_TYPE_BG[npc.type]   || "rgba(0,0,0,.18)";
  return `<div class="npc-overlay" id="npc-overlay">
    <div class="npc-modal" role="dialog" aria-modal="true">
      <button class="npc-modal-close" id="npc-close" aria-label="Close">✕</button>
      <img class="npc-modal-portrait" src="${npc.image}" alt="${npc.name}"
           style="border-color:${tc}" onerror="this.style.display='none'"/>
      <div class="npc-modal-name">${npc.name}</div>
      <div style="text-align:center;margin-bottom:16px">
        <span class="npc-type-badge" style="background:${bg};color:${tc};border:1.5px solid ${tc}">${npc.type}</span>
      </div>
      <div class="npc-modal-dialogue">"${npc.dialogue}"</div>
      <div class="npc-modal-footer"><button id="npc-close-btn">Close</button></div>
    </div>
  </div>`;
}

function renderWritingEvent() {
  const tile = STATE.lessonTile;
  const land = STATE.lessonLand || LANDS[0];
  const student = STATE.student;
  const we   = CLASS_DATA && CLASS_DATA.writingEvents && CLASS_DATA.writingEvents["land" + land.id];
  const writeStatus = getWriteStatus(student, land.id);

  const particles = Array.from({length:16}, (_,i) => {
    const x=3+((i*67)%94), y=3+((i*137)%94), size=1.5+(i%4);
    const delay=((i*0.38)%3.2).toFixed(2), dur=(2.2+(i%4)*.6).toFixed(1);
    return `<span class="we-particle" style="left:${x}%;top:${y}%;width:${size}px;height:${size}px;animation-delay:${delay}s;animation-duration:${dur}s"></span>`;
  }).join('');

  const bossName = (we && we.boss) ? we.boss : 'The Ancient Scribe';
  const bossSrc  = we && we.portrait ? `/bosses/${we.portrait}` : null;
  const bossPortrait = bossSrc
    ? `<div class="boss-portrait-wrap" style="margin:12px 0 4px"><img class="boss-portrait" src="${bossSrc}" alt="${bossName}" width="200" height="200" style="width:clamp(140px,35vw,200px);height:clamp(140px,35vw,200px)" onerror="this.parentNode.innerHTML='<div class=\\'boss-portrait boss-portrait-fallback\\'>📜</div>'"/></div>`
    : `<div style="font-size:56px;text-align:center;margin:12px 0">📜</div>`;

  const introOverlay = STATE.scribeIntroOpen ? `
    <div class="boss-intro-overlay" id="scribe-intro-overlay">
      <div class="boss-intro-card">
        <div class="boss-intro-eyebrow">✦ The Scribe's Sanctum ✦</div>
        ${bossSrc ? `<img class="boss-intro-portrait" src="${bossSrc}" onerror="this.style.display='none'"/>` : `<div style="font-size:48px;margin:0 auto 12px;text-align:center">📜</div>`}
        <div class="boss-intro-name">${bossName}</div>
        <p class="boss-intro-text">"Welcome, young author. A great work stirs within you. Gather your thoughts, hone your craft, and let the story emerge. The Sanctum is yours."</p>
        <button class="boss-intro-btn" id="scribe-intro-close">Answer the Calling →</button>
      </div>
    </div>` : '';

  if (writeStatus === 'confirmed') {
    return `<div class="screen we-screen">${particles}
      <a class="we-return" id="we-back">← Return to Map</a>
      <div class="we-inner">
        <div class="we-header">
          <div class="we-title">⚔ THE SCRIBE'S SANCTUM ⚔</div>
          ${bossPortrait}
          <div class="we-boss scribe-approved-banner">✅ The Scribe is Pleased</div>
        </div>
        <div style="text-align:center;font-size:13px;font-weight:700;color:rgba(255,255,255,.4);margin-top:8px">✓ Writing task completed</div>
      </div>${introOverlay}
    </div>`;
  }

  if (writeStatus === 'approved') {
    return `<div class="screen we-screen">${particles}
      <a class="we-return" id="we-back">← Return to Map</a>
      <div class="we-inner">
        <div class="we-header">
          <div class="we-title">⚔ THE SCRIBE'S SANCTUM ⚔</div>
          ${bossPortrait}
          <span class="scribe-approved-glow">✅</span>
          <div class="scribe-approved-banner">The Scribe is Pleased!</div>
          <div class="we-boss" style="color:rgba(255,255,255,.65)">${bossName}</div>
        </div>
        <div class="we-submitted-card" style="background:rgba(52,211,153,.08);border-color:rgba(52,211,153,.25)">
          <div class="we-submitted-body">"Your words have found their strength. The Sanctum acknowledges your effort. Claim your reward, young author — you have earned it."</div>
        </div>
        <button class="we-ready-btn enter" id="we-confirm-btn" style="background:linear-gradient(135deg,#059669,#047857)">
          📜 Claim My Reward
        </button>
      </div>${introOverlay}
    </div>`;
  }

  if (writeStatus === 'submitted') {
    const holdLines = [
      '"The Scribe studies your words with careful eyes..."',
      '"Your story echoes through the halls of the Sanctum..."',
      '"Patience, young author. The judgment comes in time..."',
    ];
    const holdText = holdLines[Math.floor(Date.now()/4000) % holdLines.length];
    return `<div class="screen we-screen">${particles}
      <a class="we-return" id="we-back">← Return to Map</a>
      <div class="we-inner">
        <div class="we-header">
          <div class="we-title">⚔ THE SCRIBE'S SANCTUM ⚔</div>
          ${bossPortrait}
          <div class="we-boss">${bossName}</div>
        </div>
        <div class="we-submitted-card">
          <span class="we-submitted-icon">⏳</span>
          <div class="we-submitted-title">The Scribe Reviews Your Work</div>
          <div class="we-submitted-body">${holdText}</div>
        </div>
        <p class="boss-awaiting-review" style="margin-top:12px">Your teacher will review your writing and update your status here.</p>
      </div>${introOverlay}
    </div>`;
  }

  if (writeStatus === 'revision') {
    return `<div class="screen we-screen">${particles}
      <a class="we-return" id="we-back">← Return to Map</a>
      <div class="we-inner">
        <div class="we-header">
          <div class="we-title">⚔ THE SCRIBE'S SANCTUM ⚔</div>
          ${bossPortrait}
          <div class="we-boss">${bossName}</div>
        </div>
        <div class="boss-retake-card enter">
          <div class="boss-retake-title">📝 Revision Requested</div>
          <p class="boss-retake-msg">Your teacher has reviewed your writing and has some feedback. Revise your work in the Craft Binder, then resubmit when ready.</p>
        </div>
        <button class="we-ready-btn enter" id="we-resubmit-btn" style="background:linear-gradient(135deg,#7C3AED,#5B21B6)">
          ✍ Resubmit My Writing
        </button>
      </div>${introOverlay}
    </div>`;
  }

  // not_attempted — normal checklist UI
  const prog = tile ? getTaskProgress(student.id, tile.id) : {};
  const checks = prog.event || [];
  const checklist = we ? we.checklist : [];
  const allDone = checklist.length > 0 && checklist.every((_,i) => checks[i]);
  const checkItems = checklist.map((item,i) => {
    const checked = checks[i] || false;
    return `<label class="we-check-item${checked?" checked":""}">
      <input type="checkbox" class="we-cb" data-idx="${i}"${checked?" checked":""}>
      <span class="we-check-icon">${checked?"✓":""}</span>
      <span>${item}</span>
    </label>`;
  }).join('') || `<p style="color:rgba(255,255,255,.4);text-align:center;font-size:13px">Checklist coming soon.</p>`;

  return `<div class="screen we-screen">${particles}
    <a class="we-return" id="we-back">← Return to Map</a>
    <div class="we-inner">
      <div class="we-header">
        <div class="we-title">⚔ THE SCRIBE'S SANCTUM ⚔</div>
        ${we && we.portrait ? `<div class="boss-portrait-wrap" style="margin:12px 0 4px">
          <img class="boss-portrait" src="/bosses/${we.portrait}" alt="${bossName}" width="260" height="260"
               style="width:clamp(160px,40vw,260px);height:clamp(160px,40vw,260px)"
               onerror="this.parentNode.innerHTML='<div class=\\'boss-portrait boss-portrait-fallback\\' style=\\'width:clamp(160px,40vw,260px);height:clamp(160px,40vw,260px)\\'>📜</div>'"/>
        </div>` : ''}
        <div class="we-boss">${bossName} awaits...</div>
        <div class="we-badges">
          ${we ? `<span class="we-badge we-badge-type">${we.type.toUpperCase()}</span>` : ''}
          ${we ? `<span class="we-badge we-badge-std">${we.standard}</span>` : ''}
        </div>
      </div>
      <div class="we-prompt-card">
        <div class="we-prompt-label">THE PROMPT</div>
        <div class="we-prompt-text">${we ? we.prompt : "Your teacher will provide the writing prompt."}</div>
      </div>
      <div class="we-checklist-section">
        <div class="we-cl-title">Writer's Checklist</div>
        <div class="we-checklist" id="we-checklist">${checkItems}</div>
        <button class="we-ready-btn${allDone?'':" disabled"}" id="we-ready-btn"${allDone?'':' disabled'}>
          ${allDone ? '⚔ My Battle Is Complete' : 'Check off all items to continue'}
        </button>
      </div>
    </div>
    ${introOverlay}
  </div>`;
}

function advanceSg0Tile(student, tileId) {
  const pos = getLandPos(student);
  const completed = [...(pos.completed || [])];
  if (!completed.includes(tileId)) completed.push(tileId);
  if (tileId === 6) {
    // Prologue complete — graduate to Land 1
    saveStudentOverride(student.id, {
      currentLand:2, currentTile:1, completedTiles:[], completedLand0:true, land2Entry:{ bumpedAt:new Date().toISOString(), seen:true },
    });
  } else {
    const order = LAND0.pathOrder;
    const idx   = order.indexOf(tileId);
    const next  = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : tileId;
    // currentLand:0 must be written explicitly — without it getLandPos sees currentLand===undefined
    // and resets the student back to tile 2 with empty completedTiles on every render
    saveStudentOverride(student.id, { currentLand:0, currentTile:next, completedTiles:completed });
  }
}

function renderSg0Modal() {
  if (!STATE.sg0Open || !STATE.sg0Tile) return "";
  const tile  = STATE.sg0Tile;
  const pos   = getLandPos(STATE.student);
  const isDone    = (pos.completed || []).includes(tile.id);
  const isCurrent = pos.tile === tile.id && pos.land === 0;

  const ICONS = {1:"📋",2:"⚔️",3:"🏛️",4:"🛡️",5:"⚔️",6:"🌟"};
  const icon  = ICONS[tile.id] || "✦";

  // Tile 3 — show assigned house info (reveal animation is a separate overlay)
  if (tile.id === 3) {
    const gOv = getOverrides().students[String(STATE.student.id)] || {};
    const houseKey = getStudentHouse(gOv);
    const house = houseKey ? getHouseData(houseKey) : null;
    if (houseKey && house) {
      const gBody = `<p class="sg-modal-flavor">"${tile.flavor}"</p>
        <div class="sg-guild-card" style="border-color:${house.color}">
          <img class="sg-guild-card-crest" src="${house.crest}" alt="${house.name}" width="72" height="72"
            onerror="this.style.fontSize='44px';this.style.lineHeight='1'"/>
          <div class="sg-guild-card-name" style="color:${house.color}">${house.name}</div>
          <div class="sg-guild-card-motto">"${house.motto}"</div>
        </div>`;
      const gFooter = isDone
        ? `<div style="color:#10B981;font-weight:700;font-size:14px">✓ Completed</div>`
        : isCurrent
          ? `<button class="btn btn-purple" id="sg-complete-btn">Continue →</button>`
          : `<div style="color:rgba(0,0,0,.35);font-size:13px">Complete earlier tiles first</div>`;
      return `<div class="npc-overlay" id="sg-overlay">
        <div class="sg-modal">
          <button class="npc-modal-close" id="sg-close">✕</button>
          <div class="sg-modal-icon">${icon}</div>
          <div class="sg-modal-title">${tile.name}</div>
          <div class="sg-modal-body">${gBody}</div>
          <div class="sg-modal-footer">${gFooter}</div>
        </div>
      </div>`;
    }
    // No house yet — reveal animation handles it; don't show the regular modal
    return "";
  }

  // Tile 4 — The Armory: full custom stat explainer layout
  if (tile.id === 4) {
    const statCards = [
      { icon:"❤️", name:"HP — Health Points",     color:"#C0392B", desc:"Your academic health. HP mirrors your performance on exit tickets, letting you know if you are prepared to fight the gatekeeper." },
      { icon:"💙", name:"MP — Mana Points",        color:"#1A6B8A", desc:"Your behavior score. MP reflects how you show up every day — respect, effort, and how you treat your House." },
      { icon:"💚", name:"SP — Stamina Points",     color:"#27AE60", desc:"Your effort score. SP tracks how hard you're working — completing tasks and pushing through challenges." },
      { icon:"⭐", name:"XP — Experience Points",  color:"#D4A017", desc:"Counts up forever and never goes down. Every lesson earns XP. This is how you will level up. Prizes are awarded for certain level milestones." },
    ];
    const cardHTML = statCards.map(sc => `
      <div class="sg-stat-card" style="border-color:${sc.color}">
        <div class="sg-stat-card-hdr" style="color:${sc.color}">${sc.icon} ${sc.name}</div>
        <div class="sg-stat-card-desc">${sc.desc}</div>
      </div>`).join("");
    const tableRows = [
      ["8–10","⭐ Full access — all rewards unlocked"],
      ["5–7", "✅ Side quest required before boss fights"],
      ["3–4", "⚠️ Reteach or reflection needed"],
      ["1–2", "🚨 Intervention — let's talk"],
    ].map(r => `<tr><td><strong>${r[0]}</strong></td><td>${r[1]}</td></tr>`).join("");
    const armoryBody = `
      <div class="sg-armory-title">⚔ THE ARMORY ⚔</div>
      <div class="sg-armory-subtitle">Every warrior knows their stats. Learn yours before you take your first step into the Realm.</div>
      <hr class="sg-armory-divider">
      <div class="sg-stat-grid">${cardHTML}</div>
      <div class="sg-armory-tbl-lbl">WHAT YOUR STATS MEAN</div>
      <table class="sg-armory-table">
        <thead><tr><th>Score</th><th>Status</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
      <div class="sg-armory-footer-note">You can check your stats anytime from your Character Hub.</div>
      <div class="sg-armory-pace-note">Every hero levels at their own pace in the Realm. Some heroes are quick with a blade, some take their time mastering old magic — both end up just as strong. Watch your own stats grow. Your journey isn't a race against anyone else's.</div>`;
    const armoryFooter = isDone
      ? `<div style="color:#10B981;font-weight:700;font-size:14px">✓ Completed</div>`
      : isCurrent
        ? `<button class="btn btn-gold" id="sg-complete-btn">Got It — Onward! ✦</button>`
        : `<div style="color:rgba(0,0,0,.35);font-size:13px">Complete earlier tiles first</div>`;
    return `<div class="npc-overlay" id="sg-overlay">
      <div class="sg-modal">
        <button class="npc-modal-close" id="sg-close">✕</button>
        <div class="sg-modal-body">${armoryBody}</div>
        <div class="sg-modal-footer">${armoryFooter}</div>
      </div>
    </div>`;
  }

  // Tile 1 — The Notice Board: Hometown intro + Lumielle NPC sequence
  if (tile.id === 1) {
    const lumielleImg1 = (() => {
      const npcs = CLASS_DATA?.npcs;
      if (!npcs) return null;
      for (const key of ['lumin_lore','lumin_hint','lumin_encouragement','lumin_easter']) {
        if (npcs[key]?.image) return npcs[key].image;
      }
      return null;
    })();
    const npc1Clickable = isCurrent && !isDone && !STATE.tgContinueReady;
    const npc1Dialogue = STATE.tgDialogueOpen
      ? '<div class="npc-overlay" id="tg-npc-overlay">'
        + '<div class="npc-modal">'
        + '<button class="npc-modal-close" id="tg-npc-close" aria-label="Close">✕</button>'
        + (lumielleImg1 ? '<img class="npc-modal-portrait" src="' + lumielleImg1 + '" alt="Lumielle" style="border-color:#0891B2"/>' : '')
        + '<div class="npc-modal-name">Lumielle</div>'
        + '<div style="text-align:center;margin-bottom:16px"><span class="npc-type-badge" style="background:rgba(8,145,178,.18);color:#0891B2;border:1.5px solid #0891B2">HINT</span></div>'
        + '<div class="npc-modal-dialogue">"There you go — that\'s all it takes. Every Lumin, Thornkin, and creature you meet works the same way. Keep your eyes open. Onward, hero."</div>'
        + '<div class="npc-modal-footer"><button id="tg-npc-close-btn">Close</button></div>'
        + '</div></div>'
      : '';
    const npc1Stage = '<div class="tg-npc-stage" style="display:flex;align-items:flex-start;gap:12px;margin:10px 0">'
      + '<div class="tg-npc-figure' + (npc1Clickable ? ' tg-npc-clickable' : '') + '"' + (npc1Clickable ? ' id="tg-lumielle"' : '') + '>'
      + '<div class="tg-npc-ring tg-npc-ring-outer"></div>'
      + '<div class="tg-npc-ring tg-npc-ring-inner"></div>'
      + (lumielleImg1 ? '<img class="tg-npc-portrait" src="' + lumielleImg1 + '" alt="Lumielle"/>' : '<div class="tg-npc-portrait tg-npc-fallback">👤</div>')
      + '<div class="tg-npc-name">Lumielle</div>'
      + '</div>'
      + (!isDone && !STATE.tgContinueReady
        ? '<div class="tg-speech-bubble" style="flex:1"><p>Psst — over here! I\'m Lumielle. You\'ll meet folks like me in every land you visit. Some of us know a helpful hint. Some of us just like to talk. Go on — give me a click and see what I say.</p></div>'
        : STATE.tgContinueReady
          ? '<div class="tg-speech-bubble" style="flex:1"><p>There you go — that\'s all it takes. Every Lumin, Thornkin, and creature you meet works the same way. Keep your eyes open. Onward, hero.</p></div>'
          : '')
      + '</div>';
    const nb1Body = '<p class="sg-modal-flavor">"' + tile.flavor + '"</p>'
      + (tile.flavorDramatic ? '<p class="sg-modal-flavor-dramatic">' + tile.flavorDramatic + '</p>' : '')
      + '<div class="tg-intro-card" style="margin:10px 0 14px;padding:12px 14px;background:rgba(124,58,237,.07);border-radius:12px;font-size:13px;line-height:1.6;color:#374151">'
      + 'Every hero needs a place to call home. This is yours — the quiet corner of the Realm where you\'ll return between every quest, every trial, every victory. And you\'re not alone here. The Lumin have lived in this village since before the Realm had a name.'
      + '</div>'
      + npc1Stage;
    const nb1Footer = isDone
      ? '<div style="color:#10B981;font-weight:700;font-size:14px">✓ Completed</div>'
      : isCurrent
        ? '<button class="btn btn-purple" id="sg-complete-btn"' + (!STATE.tgContinueReady ? ' disabled' : '') + '>Mark Complete ✓</button>'
        : '<div style="color:rgba(0,0,0,.35);font-size:13px">Complete earlier tiles first</div>';
    return '<div class="npc-overlay" id="sg-overlay">'
      + '<div class="sg-modal">'
      + '<button class="npc-modal-close" id="sg-close">✕</button>'
      + '<div class="sg-modal-icon">' + icon + '</div>'
      + '<div class="sg-modal-title">' + tile.name + '</div>'
      + '<div class="sg-modal-body">' + nb1Body + '</div>'
      + '<div class="sg-modal-footer">' + nb1Footer + '</div>'
      + '</div></div>'
      + npc1Dialogue;
  }

  let body = `<p class="sg-modal-flavor">"${tile.flavor}"</p>${tile.flavorDramatic ? `<p class="sg-modal-flavor-dramatic">${tile.flavorDramatic}</p>` : ''}`;

  if (tile.sgModal === "avatar") {
    body += `<div class="sg-modal-avatar-hint">
      Tap <strong style="color:#7C3AED">Customize Hero</strong> to pick your class, style, and look — then come back and mark this complete when you're ready.
    </div>`;
  } else if (tile.sgModal === "lesson") {
    body += `<div class="sg-lesson-demo">
      <div class="sg-lesson-section">
        <div class="sg-lesson-label">📺 Lesson Video</div>
        <div class="sg-video-ph">🎬 Your teacher's video will appear here during real lessons</div>
      </div>
      <div class="sg-lesson-section">
        <div class="sg-lesson-label">🔴 Your Quest Checklist</div>
        <label class="sg-check-item"><input type="checkbox" class="sg-demo-cb"> I watched the practice video all the way through <span class="sg-reward-note">+5 Gold / +10 XP on completion</span></label>
        <label class="sg-check-item sg-check-locked"><input type="checkbox" class="sg-demo-cb" disabled> I showed my practice work to a partner or the teacher <span class="sg-reward-note">+3 Gold / +5 XP — unlocks after the first box is checked</span></label>
      </div>
      <div class="sg-lesson-section">
        <div class="sg-lesson-label">🟡 How Am I Comprehending?</div>
        <p class="sg-assess-intro">After every lesson, you'll rate how well you understood it. If you're stuck, this is how your teacher finds out — fast.</p>
        <label class="sg-assess-demo sg-assess-demo-4"><input type="radio" name="sg-demo-assess" disabled> <span class="sg-assess-demo-num">4.</span> I understand it and could teach it to someone else.</label>
        <label class="sg-assess-demo sg-assess-demo-3"><input type="radio" name="sg-demo-assess" disabled> <span class="sg-assess-demo-num">3.</span> I understand it.</label>
        <label class="sg-assess-demo sg-assess-demo-2"><input type="radio" name="sg-demo-assess" disabled> <span class="sg-assess-demo-num">2.</span> I think I get it, but I'm still getting some problems wrong.</label>
        <label class="sg-assess-demo sg-assess-demo-1"><input type="radio" name="sg-demo-assess" disabled> <span class="sg-assess-demo-num">1.</span> I don't get it. I need help. <span class="sg-assess-alert">— automatically alerts your teacher</span></label>
      </div>
      <div class="sg-lesson-section sg-loot-note">
        <div class="sg-lesson-label">🟢 Don't Forget the Loot Path</div>
        <p class="sg-loot-desc">Should Do and Aspire To challenges aren't part of every lesson. Look for their own special tiles branching off the main path. Complete them for bonus Gold or other rewards!</p>
      </div>
    </div>`;
  } else if (tile.sgModal === "gate") {
    body += `<div class="sg-gate-banner">🗺️ Ahead of you: The Verdant Vale — six lessons, a Writing Event, and a Master Boss guarding its secrets.</div>`;
  }

  let footer = "";
  if (isDone) {
    footer = `<div style="color:#10B981;font-weight:700;font-size:14px">✓ Completed</div>`;
  } else if (isCurrent) {
    if (tile.sgModal === "avatar") {
      footer = `<button class="btn btn-purple" style="flex:1" id="sg-open-avatar">🎨 Customize Hero</button>
                <button class="btn btn-purple" style="flex:1" id="sg-complete-btn">Continue →</button>`;
    } else {
      const label = tile.sgModal === "gate" ? "Begin Adventure! 🗺️" : "Mark Complete ✓";
      footer = `<button class="btn btn-purple" id="sg-complete-btn">${label}</button>`;
    }
  } else {
    footer = `<div style="color:rgba(0,0,0,.35);font-size:13px">Complete earlier tiles first</div>`;
  }

  return `<div class="npc-overlay" id="sg-overlay">
    <div class="sg-modal">
      <button class="npc-modal-close" id="sg-close">✕</button>
      <div class="sg-modal-icon">${icon}</div>
      <div class="sg-modal-title">${tile.name}</div>
      <div class="sg-modal-body">${body}</div>
      <div class="sg-modal-footer">${footer}</div>
    </div>
  </div>`;
}

function renderWelcomeSplash() {
  const firstName = (getCharName(STATE.student) || "Adventurer").split(" ")[0];
  const particles = Array.from({length:22}, (_,i) => {
    const x = (i * 4.7 + 2) % 100;
    const y = 10 + (i * 8.3) % 85;
    const size = 1.5 + (i % 5) * 0.7;
    const delay = ((i * 0.43) % 5).toFixed(2);
    const dur   = (4 + (i % 5) * 0.9).toFixed(1);
    return `<span class="ws-particle" style="left:${x}%;top:${y}%;width:${size}px;height:${size}px;animation-delay:-${delay}s;animation-duration:${dur}s"></span>`;
  }).join("");
  return `<div class="screen ws-screen">
    <div class="ws-map-bg"></div>
    ${particles}
    <div class="ws-welcome-name">Welcome, ${firstName}</div>
    <div class="ws-inner">
      <div class="ws-title">REALM OF ELA</div>
      <hr class="ws-divider">
      <div class="ws-flavor">"The Realm of ELA has awaited your arrival, young adventurer. Ancient lands stir. Bosses grow restless. Your quest begins now."</div>
      <button class="ws-cta-btn" id="ws-cta">⚔ ANSWER THE CALL ⚔</button>
    </div>
  </div>`;
}

function renderBossLockedModal() {
  if (!STATE.bossLockedOpen) return "";
  return `<div class="npc-overlay" id="boss-locked-overlay">
    <div class="npc-modal" style="max-width:360px">
      <button class="npc-modal-close" id="boss-locked-close">✕</button>
      <div style="font-size:48px;text-align:center;margin-bottom:12px">🔒</div>
      <div class="npc-modal-name" style="font-size:17px">Foe Not Yet Unlocked</div>
      <div class="npc-modal-dialogue" style="margin-top:16px">"This foe is not yet ready to face you — or perhaps it is you who is not yet ready. Sharpen your skills with a side quest, or lend your strength to a fellow hero still finding their way."</div>
      <div class="npc-modal-footer"><button id="boss-locked-close-btn">Understood</button></div>
    </div>
  </div>`;
}

function renderCapMessageModal() {
  if (!STATE.capMessageOpen) return "";
  return `<div class="npc-overlay" id="cap-msg-overlay">
    <div class="npc-modal" style="max-width:360px">
      <button class="npc-modal-close" id="cap-msg-close">✕</button>
      <div style="font-size:48px;text-align:center;margin-bottom:12px">⏳</div>
      <div class="npc-modal-name" style="font-size:17px">You've reached today's stopping point</div>
      <div class="npc-modal-dialogue" style="margin-top:16px">"More quests will unlock soon — your teacher is preparing the next stretch of your journey. Keep practicing, side quests await!"</div>
      <div class="npc-modal-footer"><button id="cap-msg-close-btn">Got it!</button></div>
    </div>
  </div>`;
}

function renderQuestMap() {
  const student = getMergedStudent(STATE.student);
  const _prePos = getLandPos(STATE.student);  // pre-advance pos, used only for land (land doesn't change)
  const land    = getLandData(_prePos.land);
  const ov      = getOverrides().students[String(STATE.student.id)] || {};

  // Advance student to current schedule tile if behind — must run BEFORE pos is computed for rendering
  if (STATE.student && land) autoAdvanceBySchedule(STATE.student, land);

  // Compute pos AFTER advance so the SVG and click handler use the same current tile
  const pos = getLandPos(STATE.student);

  // Missed-session count for banner
  const missedSessions = (STATE.student && land) ? getMissedTiles(STATE.student, land) : [];
  const _cuReturned = (STATE.student && land) ? Object.entries(getAllCatchUpRecords(STATE.student.id))
    .filter(([k, r]) => r && r.status === 'returned' && k.startsWith(`${land.id}_`)).map(([k]) => Number(k.split('_')[1])) : [];
  const cuReturnedBannerHtml = _cuReturned.length
    ? `<div class="qm-missed-banner qm-cu-returned">↩ ${getClassTeacherName(STATE.student)} sent back catch-up work: ${_cuReturned.map(tid => { const t = land.tiles.find(x => x.id === tid); return t ? `<button class="cu-missed-link" data-open-cu-returned="${tid}">${sessionLabel(t).split(' · ')[0]}</button>` : ''; }).join(' ')}</div>` : '';
  const missedBannerHtml = missedSessions.length > 0
    ? `<div class="qm-missed-banner" id="qm-missed-banner">📋 You have ${missedSessions.length} missed session${missedSessions.length!==1?'s':''} — tap a gray tile to catch up</div>`
    : '';

  // Land 0 world-map dot
  const sg0Cls  = ov.completedLand0 ? "sg-done" : pos.land === 0 ? "sg-here" : "locked";
  const sg0Dot  = `<div class="lm-dot ${sg0Cls}" title="The Starting Grounds">🏕️</div>`;

  const landDots = sg0Dot + LANDS.map(l => {
    let cls = "locked";
    if (ov.completedLand0 && l.id < pos.land) cls = "done";
    else if (ov.completedLand0 && l.id === pos.land) cls = "here";
    else if (!ov.completedLand0) cls = "locked";
    if (l.id < pos.land) cls = "done";
    else if (l.id === pos.land) cls = "here";
    return `<div class="lm-dot ${cls}" title="${l.name}">${LAND_EMOJIS[l.id-1]}</div>`;
  }).join("");

  const completedInLand = (pos.completed || []).some(tid =>
    land.tiles.some(t => t.id === tid && t.type === 'lesson')
  );
  const sqBoardHTML = STATE.sqBoardOpen && STATE.sqBoardLandId === land.id ? (() => {
    const completed = pos.completed || [];
    const activeSQ = getActiveSideQuests(STATE.student);
    const completedSQ = (getOverrides().students[String(STATE.student.id)] || {}).completedQuests || [];
    const rows = land.tiles.filter(t => t.type === 'lesson').map(t => {
      const lessonDone = completed.includes(t.id);
      return { q: resolveCollabQuest(t.id, t), type:'collab', key:`${t.id}_collab`, tileId:t.id, lessonDone, tileName:t.name };
    });
    return `<div class="sq-board-overlay" id="sq-board-overlay">
      <div class="sq-board-modal">
        <button class="crafting-close" id="sq-board-close">✕</button>
        <div class="sq-board-title">📜 Side Quest Board</div>
        <div class="sq-board-subtitle">${land.name}</div>
        <div class="sq-board-list">
          ${rows.map(({ q, type, key, tileId, lessonDone, tileName }) => {
            const isActive    = !!activeSQ[key];
            const isDone      = completedSQ.some(c => c.key === key);
            const locked      = !lessonDone;
            const statusBadge = isDone ? `<span class="sq-board-badge sq-board-done">✓ Done</span>`
              : isActive ? `<span class="sq-board-badge sq-board-active">⚡ Active</span>`
              : locked   ? `<span class="sq-board-badge sq-board-locked">🔒 Locked</span>`
              :            `<button class="ls-sq-accept-btn sq-board-accept sq-board-badge sq-board-accept-badge" data-sq-key="${key}" data-sq-idx="0" data-sq-type="${type}" data-sq-tile="${tileId}" data-sq-land="${land.id}">Accept</button>`;
            return `<div class="sq-board-row${locked ? ' sq-board-row-locked' : ''}">
              <div class="sq-board-row-info">
                <span class="sq-board-row-type">🤝 Collab</span>
                <span class="sq-board-row-name">${q.title}</span>
                <span class="sq-board-row-xp">+${q.xp} XP</span>
              </div>
              <div class="sq-board-row-right">
                ${statusBadge}
                <button class="sq-view-lesson-btn" data-sq-tile="${tileId}" data-sq-land="${land.id}">📖 Lesson${tileName ? ` · ${tileName}` : ''}</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
    </div>`;
  })() : '';

  return `<div class="screen land-map-screen">
    <div class="lm-header">
      <button class="btn btn-outline-sm" id="qm-back">← Hub</button>
      <span class="lm-title">🗺 ${land.name}</span>
      <div class="lm-lands">${landDots}</div>
      <span style="font-size:12px;font-weight:800;color:rgba(255,255,255,.55)">Lv.${student.level}</span>
    </div>
    ${cuReturnedBannerHtml}
    ${missedBannerHtml}
    <div class="lm-svg-wrap">
      <div class="lm-map-bg" ${land.bgImage ? `style="background-image:url('${land.bgImage}')"` : ""}></div>
      <svg viewBox="0 -30 ${land.W||LW.W} ${(land.H||LW.H)+30}" style="width:100%;height:auto;max-width:${land.W||LW.W}px;display:block" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
        ${buildLandSVG(land,pos,false,todaysLessonMapMarker(STATE.student, land, pos))}
      </svg>
    </div>
    <button class="qm-help-btn${STATE.helpFlagged?' flagged':''}" id="qm-help-btn" ${STATE.helpFlagged?'disabled':''}>
      ${STATE.helpFlagged?'🙋 Help Requested':'🤚 Need Help'}
    </button>
    ${renderHelpModal()}
    ${renderLevelUpOverlay()}
    ${completedInLand && getCollabQuestsEnabled() ? `
    <button class="sq-board-banner" id="sq-board-btn">
      <span class="sq-board-banner-scroll">📜</span>
      <span class="sq-board-banner-text">Side Quest Board</span>
      <span class="sq-board-banner-sub">View available side quests for this land</span>
    </button>` : ''}
    ${getCollabQuestsEnabled() ? sqBoardHTML : ''}
    ${renderPartnerPickerModal()}
    ${renderNpcModal()}
    ${renderSg0Modal()}
    ${renderGuildReveal()}
    ${renderBossLockedModal()}
    ${renderCapMessageModal()}
    ${STATE.sanctumReturnOpen ? (() => {
      const sanctumLand = LANDS.find(l => l.id === STATE.sanctumReturnLandId) || LANDS[0];
      const dungeonTile = sanctumLand.tiles.find(t => t.type === 'dungeon');
      const dungeonName = dungeonTile ? dungeonTile.name : 'the dungeon';
      return `<div class="sanctum-return-overlay" id="sanctum-return-popup">
        <div class="sanctum-return-card">
          <h2>⚔ ${dungeonName}</h2>
          <p>"${dungeonName} senses your newfound power... The dungeon awaits."</p>
          <button class="boss-intro-btn" id="sanctum-return-close">Return to the Map</button>
        </div>
      </div>`;
    })() : ''}
  </div>`;
}

function renderTeacherTileView() {
  const tile   = STATE.teacherTile     || {};
  const land   = STATE.teacherTileLand || LANDS[0];
  const period = CLASS_DATA.periods[STATE.teacherPeriodIdx];
  const title  = tile.sessionTitle || tile.name || "Tile";
  const desc   = tile.sessionDesc  || "";
  const mustDo   = tile.mustDo   || [];
  const shouldDo = tile.shouldDo || [];
  const aspireTo = tile.aspireTo || [];

  const onTile = period.students.filter(s => {
    const p = getLandPos(s);
    return p.land === land.id && p.tile === tile.id;
  });
  const completedTile = period.students.filter(s => {
    const ov = getOverrides().students[String(s.id)] || {};
    const completed = (ov.completedTiles || s.completedTiles || []).map(Number);
    const p = getLandPos(s);
    return p.land === land.id && completed.includes(tile.id) && p.tile !== tile.id;
  });

  const tierRows = (tasks, tier, cls, icon, lbl) => {
    if (!tasks.length) return "";
    return `<div class="tt-tier-row ${cls}">
      <div class="tt-tier-lbl">${icon} ${lbl}</div>
      ${tasks.map((t, i) => `<div class="tt-task-item placeholder" data-tier="${tier}" data-idx="${i}">${t}</div>`).join("")}
    </div>`;
  };

  const weData = tile.type === "event" && CLASS_DATA && CLASS_DATA.writingEvents
    ? CLASS_DATA.writingEvents["land" + land.id] : null;
  const weCL = weData ? weData.checklist : [];

  const studentCards = onTile.map(s => {
    const m    = getMergedStudent(s);
    const prog = getTaskProgress(s.id, tile.id);
    const cc   = CLS_COLOR[clsKey(s, m)];
    const av   = m.avatar || "avatar_blankchibi.png";

    const taskLines = (tasks, tier, cls, icon, lbl) => {
      if (!tasks.length) return "";
      const items = tasks.map((t, i) => {
        const done = (prog[tier] || [])[i] || false;
        return `<div class="tt-task-item${done?" done":""}">
          <span class="tt-check">${done ? "✓" : "○"}</span>
          <span>${t}</span>
        </div>`;
      }).join("");
      return `<div class="tt-tier-row ${cls}">
        <div class="tt-tier-lbl">${icon} ${lbl}</div>
        ${items}
      </div>`;
    };

    const hasTasks = mustDo.length || shouldDo.length || aspireTo.length;

    const weChecks = (prog.event || []);
    const weProgress = weData
      ? `<div class="tt-tier-row tt-tier-must">
          <div class="tt-tier-lbl">✍ Writer's Checklist (${weChecks.filter(Boolean).length}/${weCL.length})</div>
          <div class="we-teacher-cl">
            ${weCL.map((item, i) => {
              const done = weChecks[i] || false;
              return `<div class="we-teacher-cl-item${done?" done":""}">
                <span class="tt-check">${done?"✓":"○"}</span>
                <span>${item}</span>
              </div>`;
            }).join("")}
          </div>
        </div>`
      : "";

    const _waygroundDone = !!(prog.wayground || prog.nearpod || [])[0];
    const _nearpodDone = _waygroundDone;
    const _workbookDone = !!(prog.workbook || [])[0];
    const _outcomeRecorded = !!(prog.outcomeRecorded || [])[0];
    const lessonProgress = tile.type === "lesson"
      ? `<div class="tt-tier-row tt-tier-must">
          <div class="tt-tier-lbl">📋 Lesson Completion</div>
          <div class="tt-task-item${_nearpodDone?" done":""}">
            <span class="tt-check">${_nearpodDone?"✓":"○"}</span>
            <span>Completed lesson activities</span>
          </div>
          <div class="tt-task-item${_workbookDone?" done":""}">
            <span class="tt-check">${_workbookDone?"✓":"○"}</span>
            <span>Showed workbook to peer/teacher</span>
          </div>
        </div>`
      : "";

    const _hasLessonFail = !!( (_overrides[String(s.id)] || {}).lessonFails || {} )[String(tile.id)];
    const _reteachDir = ( (_overrides[String(s.id)] || {}).reteachDirectives || {} )[String(tile.id)];
    const _reteachFormOpen = STATE.reteachAssignSid === s.id && STATE.reteachAssignTileId === tile.id;
    const reteachSection = tile.type === "lesson" && _hasLessonFail ? `
      <div class="tt-reteach-section">
        <div class="tt-reteach-hdr">🔄 Reteach Required</div>
        ${_reteachDir
          ? (_reteachDir.studentDone
            ? `<div class="tt-reteach-done-note">✅ Student self-reported completion</div>
               <button class="tt-reteach-grant-btn" data-rt-grant-sid="${s.id}" data-rt-grant-tile="${tile.id}">🏆 Grant Credit (Pass)</button>`
            : `<div class="tt-reteach-directive-text">${_reteachDir.text}${_reteachDir.link ? ` — <a href="${_reteachDir.link}" target="_blank" rel="noopener" class="tt-reteach-link">View Resource ↗</a>` : ''}</div>
               <div class="tt-reteach-waiting">Waiting for student completion…</div>
               <button class="tt-reteach-edit-btn" data-rt-assign-sid="${s.id}" data-rt-assign-tile="${tile.id}">✏️ Edit</button>`)
          : (_reteachFormOpen
            ? `<div class="tt-reteach-form">
                <textarea class="tt-reteach-input" id="rt-text-${s.id}" placeholder="Describe the reteach activity…" rows="3">${''}</textarea>
                <input class="tt-reteach-link-input" id="rt-link-${s.id}" type="url" placeholder="Optional link (https://…)"/>
                <div style="display:flex;gap:8px;margin-top:6px">
                  <button class="tt-reteach-save-btn" data-rt-save-sid="${s.id}" data-rt-save-tile="${tile.id}">Assign</button>
                  <button class="tt-reteach-cancel-btn" data-rt-cancel>Cancel</button>
                </div>
              </div>`
            : `<button class="tt-reteach-assign-btn" data-rt-assign-sid="${s.id}" data-rt-assign-tile="${tile.id}">+ Assign Reteach Directive</button>`)}
      </div>` : '';
    return `<div class="tt-student-row">
      <div class="tt-student-header">
        <div class="tt-av" style="border-color:${cc}"><img src="/avatars/${av}" alt="" width="40" height="40" loading="lazy"/></div>
        <div>
          <div class="tt-name">${getCharName(s)}</div>
          <div class="tt-cls" style="color:${cc}">Lv.${m.level} ${CLS_LABEL[clsKey(s, m)]}</div>
        </div>
        ${tile.type === "lesson" && !_outcomeRecorded ? `<button class="tt-dnf-btn" data-tt-dnf-sid="${s.id}" title="Award 2 XP + 2 Gold and advance student">🚫 Didn't Finish</button>` : ''}
      </div>
      <div class="tt-tiers">
        ${weData
          ? weProgress
          : tile.type === "lesson"
            ? lessonProgress
            : hasTasks
              ? taskLines(mustDo,"mustDo","tt-tier-must","🔴","Must Do")
                + taskLines(shouldDo,"shouldDo","tt-tier-should","🟡","Should Do")
                + taskLines(aspireTo,"aspireTo","tt-tier-aspire","🟢","Aspire To")
              : `<div style="font-size:12px;color:var(--text-light);font-style:italic">No tasks defined for this tile</div>`}
      </div>
      ${reteachSection}
    </div>`;
  }).join("");

  const hasContent = mustDo.length || shouldDo.length || aspireTo.length;
  const tierSummary = (tasks, cls, icon, lbl) => {
    if (!tasks.length) return "";
    return `<div class="ls-tier ${cls}">
      <div class="ls-tier-header"><span class="ls-tier-icon">${icon}</span><span class="ls-tier-label">${lbl}</span></div>
      <div class="ls-tier-body">${tasks.map(t=>`<div style="font-size:14px;font-weight:700;color:var(--text-dark);padding:2px 0">${t}</div>`).join("")}</div>
    </div>`;
  };

  return `
  <div class="screen">
    ${starsHTML()}
    <div class="ls-wrap">
      <div class="ls-nav enter">
        <button class="btn-back" id="tt-back">← Board View</button>
        <div class="ls-breadcrumb">
          <span class="ls-bc-land">${land.name}</span>
          <span class="ls-bc-sep">›</span>
          <span class="ls-bc-tile">${tile.name || ""}</span>
        </div>
      </div>

      ${title !== tile.name ? `
      <div class="ls-session-card enter" style="animation-delay:.04s">
        <div class="ls-session-title">${title}</div>
        ${desc ? `<div class="ls-session-desc">${desc}</div>` : ""}
      </div>` : ""}

      ${(tile.type === "boss" || tile.type === "dungeon") ? `
      <div class="enter" style="animation-delay:.05s;display:flex;gap:20px;align-items:flex-start;background:rgba(0,0,0,.35);border:1.5px solid rgba(239,68,68,.35);border-radius:14px;padding:16px 20px;margin-bottom:4px">
        ${tile.portrait ? `<img src="/bosses/${tile.portrait}" alt="${tile.name}" width="100" height="100" style="width:100px;height:100px;border-radius:50%;object-fit:cover;object-position:top center;border:3px solid #EF4444;flex-shrink:0" onerror="this.style.display='none'"/>` : ""}
        <div style="flex:1;min-width:0">
          <div style="font-family:var(--font-display);font-size:17px;font-weight:900;color:#FCA5A5;margin-bottom:2px">${tile.name}</div>
          ${tile.skill ? `<div style="font-size:11px;font-weight:800;color:#F87171;letter-spacing:.5px;margin-bottom:8px">⚔️ ${tile.skill}</div>` : ""}
          ${tile.lore  ? `<div style="font-size:13px;color:rgba(255,255,255,.75);line-height:1.55;font-style:italic">"${tile.lore}"</div>` : ""}
          ${tile.pearUrl ? `<a href="${tile.pearUrl}" target="_blank" rel="noopener" style="display:inline-block;margin-top:10px;font-size:12px;font-weight:800;color:#FBBF24;text-decoration:none">🔗 Open PearDeck →</a>` : ""}
        </div>
      </div>` : ""}

      <div class="tt-section-hdr enter" style="animation-delay:.07s">
        👥 Students on this tile
        <span class="tt-count">${onTile.length}</span>
      </div>

      <div class="tt-student-list enter" style="animation-delay:.10s">
        ${onTile.length ? studentCards : `<div class="tt-empty">No students are currently on this tile</div>`}
      </div>

      ${hasContent && tile.type !== "lesson" ? `
      <div class="tt-section-hdr enter" style="animation-delay:.13s">📋 Tile Tasks</div>
      <div class="ls-tiers enter" style="animation-delay:.15s">
        ${tierSummary(mustDo,  "ls-tier-must",   "🔴","Must Do")}
        ${tierSummary(shouldDo,"ls-tier-should", "🟡","Should Do")}
        ${tierSummary(aspireTo,"ls-tier-aspire", "🟢","Aspire To")}
      </div>` : ""}

      <div class="tt-section-hdr enter" style="animation-delay:.18s">
        ✅ Completed
        <span class="tt-count">${completedTile.length}</span>
      </div>
      <div class="tt-student-list enter" style="animation-delay:.20s">
        ${completedTile.length ? completedTile.map(s => {
          const m  = getMergedStudent(s);
          const cc = CLS_COLOR[clsKey(s, m)];
          const av = m.avatar || "avatar_blankchibi.png";
          const ts = getTaskTimestamps(s.id, tile.id);
          const timeStr = ts.completedAt ? ts.completedAt.replace("T"," ").slice(0,16) : null;
          const rushed = ts.timeOnPage !== undefined && ts.timeOnPage < 120;
          const timeOnPageStr = ts.timeOnPage !== undefined
            ? `${rushed ? "⚠️ " : ""}${ts.timeOnPage < 60 ? ts.timeOnPage+"s" : Math.floor(ts.timeOnPage/60)+"m "+ts.timeOnPage%60+"s"}`
            : null;
          const _cHasLessonFail = !!( (_overrides[String(s.id)] || {}).lessonFails || {} )[String(tile.id)];
          const _cReteachDir = ( (_overrides[String(s.id)] || {}).reteachDirectives || {} )[String(tile.id)];
          const _cReteachFormOpen = STATE.reteachAssignSid === s.id && STATE.reteachAssignTileId === tile.id;
          const cReteachSection = tile.type === "lesson" && _cHasLessonFail ? `
            <div class="tt-reteach-section">
              <div class="tt-reteach-hdr">🔄 Reteach Required</div>
              ${_cReteachDir
                ? (_cReteachDir.studentDone
                  ? `<div class="tt-reteach-done-note">✅ Student self-reported completion</div>
                     <button class="tt-reteach-grant-btn" data-rt-grant-sid="${s.id}" data-rt-grant-tile="${tile.id}">🏆 Grant Credit (Pass)</button>`
                  : `<div class="tt-reteach-directive-text">${_cReteachDir.text}${_cReteachDir.link ? ` — <a href="${_cReteachDir.link}" target="_blank" rel="noopener" class="tt-reteach-link">View Resource ↗</a>` : ''}</div>
                     <div class="tt-reteach-waiting">Waiting for student completion…</div>
                     <button class="tt-reteach-edit-btn" data-rt-assign-sid="${s.id}" data-rt-assign-tile="${tile.id}">✏️ Edit</button>`)
                : (_cReteachFormOpen
                  ? `<div class="tt-reteach-form">
                      <textarea class="tt-reteach-input" id="rt-text-${s.id}" placeholder="Describe the reteach activity…" rows="3"></textarea>
                      <input class="tt-reteach-link-input" id="rt-link-${s.id}" type="url" placeholder="Optional link (https://…)"/>
                      <div style="display:flex;gap:8px;margin-top:6px">
                        <button class="tt-reteach-save-btn" data-rt-save-sid="${s.id}" data-rt-save-tile="${tile.id}">Assign</button>
                        <button class="tt-reteach-cancel-btn" data-rt-cancel>Cancel</button>
                      </div>
                    </div>`
                  : `<button class="tt-reteach-assign-btn" data-rt-assign-sid="${s.id}" data-rt-assign-tile="${tile.id}">+ Assign Reteach Directive</button>`)}
            </div>` : '';
          return `<div class="tt-student-row" style="opacity:.85">
            <div class="tt-student-header" style="margin-bottom:0;padding-bottom:0;border-bottom:none">
              <div class="tt-av" style="border-color:${cc}"><img src="/avatars/${av}" alt="" width="40" height="40" loading="lazy"/></div>
              <div style="flex:1">
                <div class="tt-name">${getCharName(s)}</div>
                <div class="tt-cls" style="color:${cc}">Lv.${m.level} ${CLS_LABEL[clsKey(s,m)]}</div>
              </div>
              <div style="text-align:right;font-size:11px;line-height:1.7">
                <div style="color:#555;font-weight:600">${timeStr || '<span style="color:#aaa;font-style:italic">No timestamp</span>'}</div>
                <div style="font-weight:700;${rushed ? "color:#DC2626" : "color:#888"}">${timeOnPageStr ? timeOnPageStr+" on page" : '<span style="color:#aaa;font-style:italic">Time not recorded</span>'}</div>
              </div>
            </div>
            ${cReteachSection}
          </div>`;
        }).join("") : `<div class="tt-empty">No students have completed this tile yet</div>`}
      </div>
    </div>
  </div>`;
}

function renderTeacherStudentMap() {
  const student = getMergedStudent(STATE.teacherViewStudent);
  const pos = getLandPos(STATE.teacherViewStudent);
  const land = getLandData(pos.land);
  return `<div class="screen land-map-screen">
    <div class="lm-top-bar">
      <button class="lm-back-btn" id="tsm-back">← Dashboard</button>
      <span class="lm-title">🗺 ${getCharName(STATE.teacherViewStudent) || `Student ${STATE.teacherViewStudent.id}`} — ${land.name}</span>
      <span style="font-size:11px;font-weight:700;opacity:.6;color:white">TEACHER VIEW · READ ONLY</span>
    </div>
    <div class="lm-svg-wrap">
      <div class="lm-map-bg" ${land.bgImage ? `style="background-image:url('${land.bgImage}')"` : ""}></div>
      <svg viewBox="0 -30 ${land.W||LW.W} ${(land.H||LW.H)+30}" style="width:100%;height:auto;max-width:${land.W||LW.W}px;display:block" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
        ${buildLandSVG(land, pos, false, "")}
      </svg>
    </div>
  </div>`;
}

function renderBoardView() {
  const period   = CLASS_DATA.periods[STATE.teacherPeriodIdx];
  const flags    = getHelpFlags();
  const viewLand = STATE.boardLand || 1;
  const land     = LANDS[viewLand-1] || LANDS[0];

  const byTile = {};
  period.students.forEach(s => {
    const p = getLandPos(s);
    if (p.land !== viewLand) return;
    (byTile[p.tile] = byTile[p.tile]||[]).push(s);
  });

  const onOtherLand = period.students.filter(s => getLandPos(s).land !== viewLand);

  let dots = "";
  Object.entries(byTile).forEach(([tid, students]) => {
    const tile = land.tiles.find(t=>t.id===+tid) || land.tiles[0];
    const D = tile.type==="dungeon", B=(tile.type==="boss"||tile.type==="event");
    const ts = D?LW.DTILE:B?LW.BTILE:tile.type==="loot"?LW.LTILE:LW.TILE;
    const DR = 11, pad = DR+4;
    const perRow = Math.max(1, Math.floor((ts-pad*2)/(DR*2+4)));
    students.forEach((s,i) => {
      const col=i%perRow, row=Math.floor(i/perRow);
      const dx=(tile.x-ts/2)+pad+col*(DR*2+4)+DR;
      const dy=(tile.y-ts/2)+pad+row*(DR*2+4)+DR;
      const color=CLS_COLOR[clsKey(s, getMergedStudent(s))], fl=!!flags[String(s.id)];
      const first=(getCharName(s)||"?").split(" ")[0].slice(0,5);
      dots+=`<circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="${DR}" fill="${color}" stroke="white" stroke-width="2.2"/>
        ${fl?`<circle cx="${(dx+DR*.55).toFixed(1)}" cy="${(dy-DR*.55).toFixed(1)}" r="5" fill="#EF4444" stroke="white" stroke-width="1.2"/>`:``}
        <text x="${dx.toFixed(1)}" y="${dy.toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="6.5" fill="white" font-weight="900" font-family="Arial">${first}</text>`;
    });
  });

  const fc = Object.keys(flags).filter(id=>period.students.some(s=>String(s.id)===id)).length;
  const otherCount = onOtherLand.length;
  const landNav = LANDS.map(l => {
    const cnt = period.students.filter(s=>getLandPos(s).land===l.id).length;
    return `<button class="btn btn-outline-sm${l.id===viewLand?" btn-active":""}" data-bl="${l.id}" style="font-size:11px;padding:3px 8px">${LAND_EMOJIS[l.id-1]} ${cnt}</button>`;
  }).join("");

  return `<div class="screen board-screen">
    <div class="board-header">
      <span class="board-title">📡 ${period.periodName} — ${land.name}</span>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        ${landNav}
        ${fc>0?`<span style="background:#DC2626;color:white;font-size:12px;font-weight:800;padding:4px 10px;border-radius:10px">🚩 ${fc}</span>`:""}
        ${otherCount>0?`<span style="background:rgba(255,255,255,.1);color:rgba(255,255,255,.6);font-size:11px;padding:4px 8px;border-radius:8px">${otherCount} on other lands</span>`:""}
        ${STATE.teacherPeriodIdx>0?`<button class="btn btn-outline-sm" id="board-prev">◀ P${STATE.teacherPeriodIdx}</button>`:""}
        ${STATE.teacherPeriodIdx<CLASS_DATA.periods.length-1?`<button class="btn btn-outline-sm" id="board-next">P${STATE.teacherPeriodIdx+2} ▶</button>`:""}
        <button class="btn btn-outline-sm" id="board-back">Exit</button>
      </div>
    </div>
    <div class="board-map-wrap" style="position:relative">
      <div class="lm-map-bg" ${land.bgImage ? `style="background-image:url('${land.bgImage}')"` : ""}></div>
      <svg viewBox="0 0 ${land.W||LW.W} ${land.H||LW.H}" style="width:100%;max-height:100%;display:block;position:relative" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
        ${buildLandSVG(land,{land:viewLand,tile:0,completed:[]},true,dots)}
      </svg>
    </div>
  </div>`;
}

/* ─── TEACHER SCREENS ─── */
const TEACHER_PW = "TEACHER2026";

function renderTeacherLogin() {
  return `
  <div class="screen screen-center">
    ${starsHTML()}
    <div class="t-login-card enter">
      <span class="t-login-icon">🔐</span>
      <h2 class="t-login-title">Teacher Dashboard</h2>
      <p class="t-login-sub">Authorized Access Only</p>
      <input id="pw-inp" class="pw-input" type="password" placeholder="Enter password" autocomplete="off"/>
      ${STATE.pinError ? `<p class="error-box">⚠️ ${STATE.pinError}</p>` : ""}
      <button class="btn btn-purple btn-lg" id="pw-btn" style="width:100%">
        <span>Enter Dashboard</span><span class="btn-arrow">→</span>
      </button>
      <button class="teacher-link" id="t-login-back">← Back to class login</button>
    </div>
  </div>`;
}

function renderTeacherContentLinks() {
  const landId   = STATE.teacherLinksLandId || getMostCommonStudentLand().id;
  const land     = LANDS.find(l => l.id === landId) || LANDS[0];
  const tiles    = getLandContentTiles(land);
  const stored   = getStoredTileLinks(landId);
  const gateSet  = land.gateBosses ? new Set(Object.values(land.gateBosses).map(gb => gb.session)) : new Set();
  const dungeonSet = new Set((land.tiles || []).filter(t => t.type === 'dungeon').map(t => t.id));

  const landOptions = LANDS.map(l =>
    `<option value="${l.id}" ${l.id === landId ? 'selected' : ''}>${l.name}</option>`
  ).join('');

  const sessionRows = tiles.map((t, i) => {
    const isGate  = gateSet.has(t.id);
    const isDung  = dungeonSet.has(t.id);
    const isBossSess = !!BOSS_SCHEDULE[String(t.id)];
    const badge   = isGate ? ' <span class="tcl-badge tcl-badge-gate">Gate</span>' : isBossSess ? ' <span class="tcl-badge tcl-badge-boss">Boss Day</span>' : isDung ? ' <span class="tcl-badge tcl-badge-dung">Final Boss</span>' : '';
    const wgVal   = getEffectiveWayground(land, t);
    const pearVal = getEffectivePear(land, t);
    const label   = `${sessionLabel(t)} <span class="tcl-land-tag">${land.name}</span>`;
    return `<div class="tcl-row" data-row-idx="${i}">
      <div class="tcl-row-label"><span class="tcl-row-num">${i + 1}</span>${label}${badge}</div>
      <div class="tcl-row-fields">
        <div class="tcl-field-wrap">
          <span class="tcl-field-lbl">🌿 Wayground</span>
          <div class="tcl-field-row">
            <input class="tcl-url tcl-wg-url" type="url" data-tile-id="${t.id}" data-field="wayground"
              value="${wgVal}" placeholder="https://wayground.com/join?gc=…"/>
            <button class="tcl-save-one-btn" data-tile-id="${t.id}" data-field="wayground">Save</button>
          </div>
        </div>
        <div class="tcl-field-wrap">
          <span class="tcl-field-lbl">${isGate ? '⚔️ Assessment Link (Begin the Trial)' : '🍐 Pear Exit Ticket'}</span>
          <div class="tcl-field-row">
            <input class="tcl-url tcl-pear-url" type="url" data-tile-id="${t.id}" data-field="pear"
              value="${pearVal}" placeholder="${isGate ? 'https://…' : 'https://app.peardeck.com/…'}"/>
            <button class="tcl-save-one-btn" data-tile-id="${t.id}" data-field="pear">Save</button>
          </div>
        </div>
      </div>
    </div>`;
  }).join('');

  return `
  <div class="screen tcl-screen">
    <div class="tcl-wrap">
      <div class="tcl-hdr">
        <button class="btn btn-outline-sm" id="tcl-back">← Dashboard</button>
        <span class="tcl-title">📚 Content Links</span>
        <select id="tcl-land-sel" class="tcl-land-sel">${landOptions}</select>
      </div>
      <div class="tcl-land-banner">🗺️ You are editing links for <b>${land.name}</b>. Links only appear in the land you save them to — use the menu above to switch lands.</div>

      <div class="tcl-bulk-card">
        <div class="tcl-bulk-title">Bulk Import</div>
        <div class="tcl-bulk-hint">${tiles.length} sessions in this Land. Paste one URL per line, matching session order below.</div>
        <div class="tcl-bulk-cols">
          <div class="tcl-bulk-col">
            <label class="tcl-bulk-lbl" for="tcl-wg-paste">🌿 Wayground Links</label>
            <textarea id="tcl-wg-paste" class="tcl-paste-area" rows="8" placeholder="https://wayground.com/join?gc=...&#10;https://wayground.com/join?gc=...&#10;…"></textarea>
            <div class="tcl-paste-status" id="tcl-wg-status"></div>
            <button class="btn tcl-bulk-save-btn" id="tcl-save-wg-bulk" disabled>💾 Save Wayground Links</button>
          </div>
          <div class="tcl-bulk-col">
            <label class="tcl-bulk-lbl" for="tcl-pear-paste">🍐 Pear Exit Ticket Links</label>
            <textarea id="tcl-pear-paste" class="tcl-paste-area" rows="8" placeholder="https://app.peardeck.com/...&#10;https://app.peardeck.com/...&#10;…"></textarea>
            <div class="tcl-paste-status" id="tcl-pear-status"></div>
            <button class="btn tcl-bulk-save-btn" id="tcl-save-pear-bulk" disabled>💾 Save Pear Links</button>
          </div>
        </div>
      </div>

      <div class="tcl-sessions-card">
        <div class="tcl-sessions-title">Session-by-Session</div>
        <div class="tcl-session-list">${sessionRows}</div>
      </div>
    </div>
  </div>`;
}
// What turning release mode on would do (confirmation screen + the plan saved on confirm).
function releasePreview(land) {
  const dateOf = tid => effectiveDateOf(land.id, tid);   // own date, or one borrowed (lessonAutomation.js)
  const passed = tid => dateReleasedFor(land.id, tid);
  const pv = previewEnable(land, passed, dateOf, getReleaseCfg(land.id));   // includes a list kept from last time
  const lockIds = new Set([...pv.lockedFuture, ...pv.lockedNoDate].map(x => x.tile.id));
  pv.studentsOnLocked = CLASS_DATA.periods.flatMap(p => p.students).filter(s => {
    const pos = getLandPos(s);
    return pos.land === land.id && lockIds.has(pos.tile) && !(pos.completed || []).includes(pos.tile);
  }).length;
  pv.plan = planEnable(land, passed, dateOf);
  return pv;
}
// Lesson Release panel (Lesson Schedule screen). All writes go through saveReleasePlan().
function renderLessonReleasePanel(land) {
  const cfg = getReleaseCfg(land.id);
  const tiles = releaseTiles(land);
  if (!tiles.length) return '';
  if (!isManaged(cfg)) {
    const pv = releasePreview(land);
    const intro = `<div class="trl-h">🔓 Lesson Release <span class="trl-off">Off</span></div>
      <p class="trl-p">Right now sessions open on their release dates, and sessions with no date are open. Turn on release mode so students can't work ahead: sessions open on their dates (a session with no date opens with the next dated one), you can release early with one tap, and you can hold one period back when you need to.</p>`;
    if (STATE.trlConfirmLand !== land.id) {
      return `<div class="trl-panel" id="trl-panel">${intro}
        <button class="btn btn-outline-sm trl-btn-main" id="trl-enable">Turn on release mode for ${land.name}…</button>
      </div>`;
    }
    // Confirmation step: show exactly what will happen before anything is saved.
    const fmt = d => { const x = new Date(d + 'T00:00:00'); return isNaN(x) ? d : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
    const list = (items, withDate) => items.length
      ? `<ul class="trl-cf-list">${items.map(x => `<li>${escHtml(sessionLabel(x.tile))}${x.kept ? ' <span class="trl-cf-date">(you released it before)</span>' : withDate && x.date ? ` <span class="trl-cf-date">${fmt(x.date)}</span>` : ''}</li>`).join('')}</ul>`
      : '<p class="trl-p"><i>None</i></p>';
    return `<div class="trl-panel trl-confirm" id="trl-panel">${intro}
      <div class="trl-cf" id="trl-confirm" role="region" aria-label="Confirm turning on release mode">
        <div class="trl-cf-h">Before you turn it on, here's exactly what will happen in ${land.name}:</div>
        <div class="trl-cf-grid">
          <div class="trl-cf-col trl-cf-open" id="trl-cf-open"><b>🔓 Open right away (${pv.open.length})</b><span class="trl-cf-why">Release date has passed${pv.open.some(x => x.kept) ? ', or you released it the last time release mode was on' : ''}</span>${list(pv.open, true)}</div>
          <div class="trl-cf-col trl-cf-future" id="trl-cf-future"><b>🔒 Stay locked (${pv.lockedFuture.length})</b><span class="trl-cf-why">Release date is in the future — they open on that date (or earlier if you release them)</span>${list(pv.lockedFuture, true)}</div>
          <div class="trl-cf-col trl-cf-nodate" id="trl-cf-nodate"><b>🔒 Stay locked — no release date (${pv.lockedNoDate.length})</b><span class="trl-cf-why">No date here or on a later session, so they stay locked until you release them</span>${list(pv.lockedNoDate, false)}</div>
        </div>
        ${pv.keptPeriodSettings ? `<p class="trl-p">↺ ${pv.keptPeriodSettings} period-specific setting${pv.keptPeriodSettings === 1 ? '' : 's'} from last time will apply again (dashed period buttons).</p>` : ''}
        <p class="trl-p">✅ Every student keeps everything they've finished — completed sessions, XP, Gold and items are never locked or removed.${pv.studentsOnLocked ? ` <b>${pv.studentsOnLocked} student${pv.studentsOnLocked === 1 ? ' is' : 's are'}</b> currently on a session that will lock; they'll see "isn't open yet" there until you release it.` : ''}</p>
        <div class="trl-top">
          <button class="btn btn-outline-sm trl-btn-main" id="trl-enable-confirm">Yes, turn on release mode</button>
          <button class="btn btn-outline-sm" id="trl-enable-cancel">Cancel</button>
        </div>
      </div>
    </div>`;
  }
  const _dr = tid => dateReleasedFor(land.id, tid);
  const next = nextToRelease(cfg, land, _dr);
  // Show released sessions + the next 3 locked ones; the rest behind "Show all" (less scrolling).
  let lockedShown = 0;
  const visible = STATE.trlShowAll ? tiles : tiles.filter(t => summarizeRelease(cfg, t.id, CLASS_IDS, _dr(t.id)).state !== 'none' || lockedShown++ < 3);
  const _fmtD = d => { const x = localDateFromYmd(d); return x ? x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''; };
  const rows = visible.map(t => {
    const dr = _dr(t.id);
    const sum = summarizeRelease(cfg, t.id, CLASS_IDS, dr);
    const base = baseRelease(cfg, t.id, dr);
    const eff = effectiveDateOf(land.id, t.id);
    const name = sessionLabel(t);
    const chip = sum.state === 'all' ? (base.source === 'date' ? `<span class="trl-chip trl-all">📅 Opened by date · all periods</span>` : '<span class="trl-chip trl-all">🔓 Released · all periods</span>')
      : sum.state === 'none' ? (base.source === 'held' ? '<span class="trl-chip trl-none">🔒 Locked by you</span>' : eff ? `<span class="trl-chip trl-none">🔒 Opens ${_fmtD(eff)}</span>` : '<span class="trl-chip trl-none">🔒 Locked · no date</span>')
      : `<span class="trl-chip trl-some">Some periods</span>`;
    const periods = CLASS_IDS.map(c => { const r = releaseFor(cfg, c, t.id, dr);
      return `<button class="trl-pbtn ${r.released ? 'trl-p-on' : 'trl-p-off'}${r.source === 'class' ? ' trl-p-ovr' : ''}" data-rel-period="${t.id}|${c}" aria-pressed="${r.released}" title="${r.source === 'class' ? 'Set just for this period — click to change' : 'Follows all periods — click to change this period only'}">P${c} ${r.released ? '🔓' : '🔒'}</button>`; }).join('');
    return `<div class="trl-row" data-rel-row="${t.id}">
      <span class="trl-name">${escHtml(name)}</span>${chip}
      <span class="trl-periods" role="group" aria-label="${escHtml(name)} by period">${periods}</span>
      ${sum.state === 'all'
        ? `<button class="btn btn-outline-sm" data-rel-all="${t.id}|0">Lock for all periods</button>`
        : `<button class="btn btn-outline-sm trl-btn-main" data-rel-all="${t.id}|1">🔓 Release for all periods</button>`}
      <button class="btn btn-outline-sm" data-rel-preview="${t.id}">👁 Preview</button>
    </div>`;
  }).join('');
  return `<div class="trl-panel" id="trl-panel">
    <div class="trl-h">🔓 Lesson Release <span class="trl-on">On</span></div>
    <p class="trl-p">Students can only start sessions you've released. Finished work stays open, and released sessions stay open for catch-up. Changing Today's Lesson never locks or unlocks anything. A dashed period button means that period is set differently from the others.</p>
    <div class="trl-top">
      ${next ? `<button class="btn btn-outline-sm trl-btn-main" id="trl-next" data-rel-all="${next.id}|1">🔓 Release next: ${escHtml(sessionLabel(next).split(' · ')[0])} for all periods</button>` : '<span class="trl-p">Every session is released.</span>'}
      <button class="btn btn-outline-sm" id="trl-disable">Turn off release mode</button>
    </div>
    <div class="trl-list">${rows}</div>
    ${tiles.length > visible.length || STATE.trlShowAll ? `<button class="btn btn-outline-sm" id="trl-more">${STATE.trlShowAll ? 'Show fewer sessions' : `Show all ${tiles.length} sessions`}</button>` : ''}
  </div>`;
}
function renderTeacherLessonSchedule() {
  const landId = STATE.tlsLandId || getMostCommonStudentLand().id;
  const land   = LANDS.find(l => l.id === landId) || LANDS[0];
  const order  = land.pathOrder || [];
  const tileMap = {};
  for (const t of (land.tiles || [])) tileMap[t.id] = t;

  const landOpts = LANDS.map(l =>
    `<option value="${l.id}" ${l.id === landId ? 'selected' : ''}>${l.name}</option>`
  ).join('');

  const FIELDS = [
    { key:'releaseDate',  label:'Release Date', type:'date',  ph:'' },
    { key:'wayground',    label:'Wayground URL', type:'url',   ph:'https://wayground.com/…' },
    { key:'pear',         label:'Pear Deck URL', type:'url',   ph:'https://app.peardeck.com/…' },
    { key:'skillVideo',   label:'Skill Video',   type:'url',   ph:'https://…' },
    { key:'recapText',    label:'Recap Text',    type:'textarea', ph:'Short teacher recap for absent students…' },
  ];

  const sessionRows = order.map(tid => {
    const tile  = tileMap[tid];
    // Every class session gets a row: lessons, Writer's Craft, Study Hall, Camp Day (+ the Land's arrival tile)
    if (!tile || !['arrival', 'lesson', 'forge', 'studyHall', 'camp'].includes(tile.type)) return '';
    const noExitTicket = ['forge', 'studyHall', 'camp'].includes(tile.type);   // these pages have no Pear exit ticket
    const typeTag = tile.type === 'forge' ? "Writer's Craft" : tile.type === 'studyHall' ? 'Study Hall' : tile.type === 'camp' ? 'Camp Day' : '';
    const entry = getLessonScheduleEntry(landId, tid);
    const fields = FIELDS.map(f => {
      const _land = LANDS.find(l => l.id === landId);
      const val = f.key === 'wayground' ? getEffectiveWayground(_land, tile)
                : f.key === 'pear'      ? getEffectivePear(_land, tile)
                : (entry[f.key] || '');
      const inputId = `tls-${tid}-${f.key}`;
      if (f.key === 'pear' && noExitTicket) return `<td class="tls-cell"><span class="tls-na">No exit ticket</span></td>`;
      if (f.type === 'textarea') {
        return `<td class="tls-cell"><textarea id="${inputId}" class="tls-input tls-ta" rows="2" placeholder="${f.ph}" data-tid="${tid}" data-field="${f.key}">${val}</textarea></td>`;
      }
      return `<td class="tls-cell"><input id="${inputId}" type="${f.type === 'date' ? 'date' : 'text'}" class="tls-input" value="${val}" placeholder="${f.ph}" data-tid="${tid}" data-field="${f.key}"/></td>`;
    }).join('');
    return `<tr class="tls-row" data-tid="${tid}">
      <td class="tls-tile-name">${tile.name}${typeTag ? `<span class="tls-type">${typeTag}</span>` : ''}</td>
      ${fields}
      <td class="tls-cell"><button class="tls-save-btn" data-save-tid="${tid}">Save</button></td>
    </tr>`;
  }).filter(Boolean).join('');

  return `<div class="screen t-dash-screen">
    <div class="t-dash-wrap">
      <div class="t-dash-hdr">
        <button class="btn btn-outline-sm" id="tls-back">← Back</button>
        <span class="t-dash-title">📅 Lesson Schedule</span>
        <select id="tls-land-sel" class="tls-land-sel">
          ${landOpts}
        </select>
      </div>
      <div class="tcl-land-banner">🗺️ You are editing the schedule for <b>${land.name}</b>. Wayground and Pear links saved here also appear in Content Links.</div>
      ${renderLessonReleasePanel(land)}
      <p class="tls-hint" id="tls-date-hint">📅 Set a Release Date and click Save for each session. On that date (midnight, Central time) the session opens and becomes Today's Lesson for every period — no need to move students. ${isManaged(getReleaseCfg(land.id)) ? 'Release mode is on: a session with no date opens with the next dated session, and you can still release early or hold a period back above.' : 'Students can\'t open a tile until its release date arrives.'} A lesson you pick on the dashboard wins until the next dated lesson arrives.</p>
      <div class="tls-table-wrap">
        <table class="tls-table">
          <thead><tr>
            <th class="tls-th">Tile</th>
            <th class="tls-th">Release Date</th>
            <th class="tls-th">Wayground URL</th>
            <th class="tls-th">Pear Deck URL</th>
            <th class="tls-th">Skill Video</th>
            <th class="tls-th">Recap Text</th>
            <th class="tls-th"></th>
          </tr></thead>
          <tbody>${sessionRows}</tbody>
        </table>
      </div>

    </div>
  </div>`;
}

function renderTeacherDashboard() {
  const periods = CLASS_DATA.periods;
  const period  = periods[STATE.teacherPeriodIdx];
  const flags   = getHelpFlags();
  const flagCount = Object.keys(flags).length;
  const expectedTile = getExpectedTile();
  const craftReqs = getCraftRequests();
  const pendingPotions = Object.entries(craftReqs)
    .map(([sid, req]) => {
      const allStudents = periods.flatMap(p => p.students);
      const stu = allStudents.find(s => String(s.id) === sid);
      return stu ? { student: stu, ...req } : null;
    }).filter(Boolean);

  const tabs = periods.map((p, i) => `
    <button class="period-tab ${i===STATE.teacherPeriodIdx?"active":""}" data-pi="${i}">${p.periodName}</button>
  `).join("");

  const periodFlags = period.students.filter(s => flags[String(s.id)]);

  const cards = period.students.map(s => {
    const m        = getMergedStudent(s);
    const ov       = getOverrides().students[String(s.id)] || {};
    const unclaimed = !ov.claimed;
    const sFlags   = getStudentFlags(s);
    const hasFlags = sFlags.length > 0;
    const rosterName = _roster[String(s.id)] || null;

    const cc  = unclaimed ? "#9CA3AF" : CLS_COLOR[clsKey(s, m)];
    const av  = m.avatar || "avatar_blankchibi.png";
    const hpP = Math.round((calcHP(s)/10)*100);
    const pos = getLandPos(s);
    const sLand = getLandData(pos.land);
    const curTileObj = sLand.tiles.find(t => t.id === pos.tile);
    const tileName   = curTileObj?.name || `Tile ${pos.tile}`;
    const mustTotal  = curTileObj?.mustDo?.length || 0;
    const tileProgress = ((ov.taskProgress || {})[String(pos.tile)] || {});
    const mustDoneCount = mustTotal
      ? curTileObj.mustDo.filter((_, i) => (tileProgress.mustDo || [])[i]).length
      : 0;
    const mustAllDone = mustTotal > 0 && mustDoneCount === mustTotal;
    const flagTabs = sFlags.map(f =>
      `<div class="t-flag-tab" style="background:${f.color}" data-flag-key="${f.key}" data-flag-sid="${s.id}" role="img" aria-label="${f.label}: ${f.tip}">
        <div class="t-flag-tab-tip"><strong>${f.label}</strong><br>${f.tip}</div>
      </div>`
    ).join('');
    const menuOpen = STATE.cardMenuSid === s.id;
    return `
    <div class="t-s-card ${hasFlags?"has-flag":""} ${unclaimed?"t-s-card-unclaimed":""} ${menuOpen?"t-s-card-menu-open":""}" data-sid="${s.id}" tabindex="0" role="button" aria-label="Edit ${getCharName(s)}">
      <button class="t-card-menu-btn" data-card-menu="${s.id}" title="More actions">⋮</button>
      ${menuOpen ? `<div class="t-card-menu-dropdown" data-card-menu-drop="${s.id}">
        <button class="t-card-menu-item" data-view-map="${s.id}">🗺 View Map</button>
        <button class="t-card-menu-item" data-award-companion="${s.id}">🐾 Award Companion</button>
        <button class="t-card-menu-item" data-reroll-name="${s.id}">🎲 Reroll Name</button>
        <div class="t-card-menu-pin-row">
          <span class="t-card-menu-pin-lbl">PIN:</span>
          <span class="t-card-menu-pin-val">${STATE.revealedPinSids[s.id] ? getStudentPin(s) : '••••'}</span>
          <button class="t-card-menu-item t-card-menu-pin-reveal" data-reveal-pin="${s.id}">${STATE.revealedPinSids[s.id] ? '🙈 Hide' : '👁 Show'}</button>
        </div>
        <button class="t-card-menu-item t-card-menu-reset-pin" data-reset-pin="${s.id}">🔑 Reset PIN</button>
      </div>` : ''}
      ${hasFlags ? `<div class="t-flag-tabs">${flagTabs}</div>` : ''}
      <div class="t-s-top">
        <div class="t-s-avatar" style="border-color:${cc};padding:0"><img src="/avatars/${av}" alt="${getCharName(s)}" width="44" height="44" loading="lazy"/></div>
        <div class="t-s-info">
          <div class="t-s-name"><span class="t-s-num">${s.id}</span>${unclaimed ? '<span class="t-s-unclaimed-lbl">Unclaimed</span>' : ` – ${getCharName(s)}`}</div>
          ${rosterName ? `<div class="t-s-roster-name">${rosterName}</div>` : ''}
          <div class="t-s-cls" style="color:${cc}">${unclaimed ? "No character yet" : `Lv.${m.level} ${CLS_LABEL[clsKey(s, m)]}`}</div>
        </div>
      </div>
      <div class="t-mini-bars">
        <div class="t-mini-row"><span class="t-mini-lbl">HP</span><div class="t-mini-track" style="background:#FEE2E2"><div class="t-mini-fill" style="width:${hpP}%;background:#EF4444"></div></div></div>
      </div>
      <div class="t-task-status">
        <span class="t-tile-badge">📍 ${tileName}</span>
        ${mustTotal ? `<span class="t-must-badge${mustAllDone?" t-must-done":""}">Must Do: ${mustDoneCount}/${mustTotal}${mustAllDone?" ✓":""}</span>` : ""}
      </div>
    </div>`;
  }).join("");

  return `
  <div class="screen t-dash-screen">
    <div class="t-dash-wrap">
      <div class="t-dash-hdr">
        <span class="t-dash-title">👩‍🏫 Teacher Dashboard</span>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-outline-sm" id="t-board-view">📡 Board View</button>
          <button class="btn btn-outline-sm" id="t-boss-roster-btn">⚔️ Battle Records</button>
          <button class="btn btn-outline-sm" id="t-judgment-hall-btn">⚖️ Judgment Hall</button>
          <button class="btn btn-outline-sm" id="t-flag-log-btn">🚨 Flag Log</button>
          <button class="btn btn-outline-sm" id="t-jump-tool-btn">🚀 Jump Tool</button>
          <button class="btn btn-outline-sm" id="t-content-links-btn">📚 Content Links</button>
          <button class="btn btn-outline-sm" id="t-lesson-schedule-btn">📅 Lesson Schedule</button>
          <button class="btn btn-outline-sm" id="t-class-settings-btn">⚙️ Class Settings</button>
          <button class="btn btn-outline-sm t-gold-shop-btn" id="t-gold-shop-btn">
            🪙 Gold Shop${(() => { const n = Object.keys(getShopPending()).length; return n ? `<span class="t-gold-badge">${n}</span>` : ''; })()}
          </button>
          <button class="btn btn-outline-sm" id="t-dash-logout">Exit</button>
        </div>
      </div>
      <div class="period-tabs">${tabs}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0 4px">
        ${STATE.resetPinsConfirmPi === STATE.teacherPeriodIdx
          ? `<span style="font-size:13px;font-weight:700;color:#fff;background:rgba(127,29,29,.92);border-radius:8px;padding:8px 12px">⚠️ Reset the PIN for every student in ${period ? period.periodName : 'this period'}? Each student will log in with their default PIN and create a new one. Progress is not affected.</span>
             <button class="btn btn-outline-sm" id="t-reset-pins-yes" style="background:#DC2626;color:#fff;border-color:#DC2626">Yes, reset all PINs</button>
             <button class="btn btn-outline-sm" id="t-reset-pins-no">Cancel</button>`
          : `<button class="btn btn-outline-sm" id="t-reset-pins-btn">🔑 Reset all PINs in this period</button>`}
      </div>
      <div class="build-id" id="t-build-id" style="font-size:11px;opacity:.6;margin:2px 0 4px">Build ${BUILD_ID}</div>
      ${(() => {
        // Today's lesson for this class (teacher-only; students never see this control)
        if (!period) return '';
        const cur = getCurrentSessionSettings()[String(period.id)] || null;
        const curVal = cur ? `${cur.landId}:${cur.tileId}` : '';
        const opts = listSessionOptions(LANDS);
        const curOpt = opts.find(o => o.value === curVal);
        const groups = LANDS.filter(l => l.id).map(l => {
          const inLand = opts.filter(o => o.land.id === l.id);
          if (!inLand.length) return '';
          return `<optgroup label="${l.name}">${inLand.map(o => `<option value="${o.value}"${o.value === curVal ? ' selected' : ''}>${sessionLabel(o.tile)}</option>`).join('')}</optgroup>`;
        }).join('');
        return `<div class="t-today-row" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:4px 0 8px;padding:8px 12px;border-radius:10px;background:rgba(15,10,40,.55);border:1.5px solid rgba(251,191,36,.45)">
          <label for="t-today-sel" style="font-size:13px;font-weight:800;color:#FDE68A">📍 Today's lesson for ${period.periodName}:</label>
          <select id="t-today-sel" style="min-height:36px;padding:4px 8px;border-radius:8px;font-weight:700;max-width:100%">
            <option value=""${curVal ? '' : ' selected'}>— Not set —</option>${groups}
          </select>
          <button class="btn btn-outline-sm" id="t-today-save" title="Changes only ${period.periodName}">Save for ${period.periodName} only</button>
          <button class="btn btn-outline-sm t-today-all" id="t-today-save-all" title="Sets the same lesson for every period">Save for all ${CLASS_IDS.length} periods</button>
          ${curOpt ? `<button class="btn btn-outline-sm" id="t-today-preview" data-preview="${curOpt.value}">👁 Preview</button>` : ''}
          <span style="font-size:12px;font-weight:700;color:${curOpt ? '#A7F3D0' : (cur ? '#FCA5A5' : 'rgba(255,255,255,.65)')}">${curOpt ? `Students see: ${curOpt.land.name} — ${sessionLabel(curOpt.tile)}` : (cur ? 'Saved session no longer exists — choose another' : 'Students see "Today\'s lesson isn\'t ready yet"')}</span>
          ${curOpt ? `<div class="t-today-src" id="t-today-src" style="width:100%;font-size:12px;font-weight:700;color:#FDE68A">${cur.source === 'date'
            ? `📅 Set by date (${(localDateFromYmd(cur.date) || new Date()).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}) from Lesson Schedule. Pick a lesson above to change it for today.`
            : `✋ Picked by you. The next dated lesson in Lesson Schedule takes over on its date.`}</div>` : ''}
          ${(() => {   // all periods at a glance
            const sum = summarizeTodaysLessons(getCurrentSessionSettings(), CLASS_IDS);
            const lbl = v => { const o = opts.find(x => x.value === v); return o ? sessionLabel(o.tile).split(' · ')[0] : 'Not set'; };
            return `<div class="t-today-sum" id="t-today-sum">${sum.same
              ? `<span class="t-today-same">✓ Same for all periods: ${lbl(sum.value)}</span>`
              : `<span class="t-today-diff">Periods differ:</span> ${CLASS_IDS.map(c => `<span class="t-today-p${String(c) === String(period.id) ? ' t-today-p-on' : ''}">P${c}: ${lbl(sum.byClass[String(c)])}</span>`).join(' ')}`}</div>`;
          })()}
          ${(() => {   // release warning (never unlocks anything by itself)
            if (!curOpt) return '';
            const cfg = getReleaseCfg(curOpt.land.id);
            if (!isManaged(cfg) || !isReleaseTile(curOpt.land, curOpt.tile) || releaseFor(cfg, period.id, curOpt.tile.id, dateReleasedFor(curOpt.land.id, curOpt.tile.id)).released) return '';
            return `<div class="t-today-warn" id="t-today-warn">🔒 ${sessionLabel(curOpt.tile).split(' · ')[0]} isn't released for ${period.periodName} yet, so students will see it locked. <button class="btn btn-outline-sm" id="t-today-open-release">Open Lesson Release</button></div>`;
          })()}
        </div>`;
      })()}
      ${STATE.classSettingsOpen ? `<div class="cs-overlay" id="cs-overlay">
        <div class="cs-modal">
          <div class="cs-hdr">
            <span class="cs-title">⚙️ Class Settings</span>
            <button class="cs-close" id="cs-close">✕</button>
          </div>
          <div class="cs-section">
            <div class="cs-section-title">📍 Expected Tile ${expectedTile ? `<span class="pacing-on-badge">Set</span>` : '<span class="pacing-off-badge">Not set — class at full HP</span>'}</div>
            <div class="pacing-form" style="border-top:none;padding:0">
              <label class="pacing-lbl">Land
                <select id="expected-tile-land" class="pacing-input" style="height:36px;font-size:13px">
                  ${LANDS.filter(l => l.id && (l.pathOrder || []).length).map(l => `<option value="${l.id}"${l.id === getExpectedTileUiLand(periods).id ? ' selected' : ''}>${l.name}</option>`).join('')}
                </select>
              </label>
              <label class="pacing-lbl">Which tile should the class be on right now?
                <select id="expected-tile-sel" class="pacing-input" style="height:36px;font-size:13px">
                  <option value="">— No expected tile (all students at HP 10) —</option>
                  ${(() => {
                    const activeLandTiles = getExpectedTileUiLand(periods);
                    const pathOrder = activeLandTiles.pathOrder || [];
                    const tileMap = {};
                    for (const t of activeLandTiles.tiles) tileMap[t.id] = t;
                    const gateSessions = {};
                    if (activeLandTiles.gateBosses) {
                      for (const [bk, gb] of Object.entries(activeLandTiles.gateBosses)) {
                        gateSessions[gb.session] = bk.charAt(0).toUpperCase() + bk.slice(1);
                      }
                    }
                    const TYPE_LABEL = { forge:'Forge', studyHall:'Study Hall', camp:'Camp', event:'Event', arrival:'Arrival', dungeon:'Dungeon' };
                    return pathOrder.map(tid => {
                      const t = tileMap[tid];
                      if (!t) return '';
                      let label = t.name;
                      if (gateSessions[tid]) label += ` — ${gateSessions[tid]} (Gate Boss)`;
                      else if (TYPE_LABEL[t.type]) label += ` (${TYPE_LABEL[t.type]})`;
                      const sel = Number(expectedTile) === tid ? 'selected' : '';
                      return `<option value="${tid}" ${sel}>${label}</option>`;
                    }).join('');
                  })()}
                </select>
              </label>
              <button class="btn-pacing-save" id="expected-tile-save">Save</button>
            </div>
          </div>
          ${(() => {
            // Find the highest land most students are on (land 0 = starting grounds, skip it)
            const landCounts = {};
            for (const p of periods) for (const s of p.students) {
              const lid = getLandPos(s).land;
              if (lid > 0) landCounts[String(lid)] = (landCounts[String(lid)] || 0) + 1;
            }
            let activeLandId = 1;
            let best = 0;
            for (const [lid, cnt] of Object.entries(landCounts)) {
              if (cnt > best) { best = cnt; activeLandId = Number(lid); }
            }
            return `
          <div class="cs-section">
            <div class="cs-section-title">⚔️ Boss Fights — Locked by Default</div>
            <div class="cs-accordions">
              ${LANDS.map(land => {
                // Land 1 has no type:"boss" tiles — gatekeepers live on lesson tiles and the
                // master boss is type:"dungeon". Build entries from gateBosses + dungeon instead.
                let bossEntries;
                if (land.gateBosses) {
                  const GATE_NAMES = { abysmara:'Abysmara', feraxis:'Feraxis' };
                  const gateEntries = Object.entries(land.gateBosses).map(([bk, gb]) => ({
                    id: gb.session, name: GATE_NAMES[bk] || bk, skill: `S${gb.session}`,
                  }));
                  const dungeon = land.tiles.find(t => t.type === 'dungeon');
                  bossEntries = dungeon
                    ? [...gateEntries, { id: dungeon.id, name: dungeon.name }]
                    : gateEntries;
                } else {
                  bossEntries = land.tiles
                    .filter(t => t.type === 'boss')
                    .map(t => ({ id: t.id, name: t.name, skill: t.skill }));
                }
                if (!bossEntries.length) return '';
                return `<details class="cs-land-details" ${land.id === activeLandId ? 'open' : ''}>
                  <summary class="cs-land-summary">${land.name.toUpperCase()}</summary>
                  <div class="cs-land-body">
                    ${bossEntries.map(e => {
                      const bossKey = `${land.id}-${e.id}`;
                      const open = getBossOpenKeys().includes(bossKey);
                      return `<div class="ss-row">
                        <span class="ss-tile-name">⚔ ${e.name}${e.skill ? ` <span class="ss-skill-tag">${e.skill}</span>` : ''}</span>
                        <button class="ss-toggle ${open ? 'ss-on' : 'ss-off'} boss-fight-toggle" data-boss-land="${land.id}" data-boss-tile="${e.id}" data-boss-open="${open ? '1' : '0'}">
                          ${open ? '🔓 Boss Fight OPEN' : '🔒 Boss Fight LOCKED'}
                        </button>
                      </div>`;
                    }).join('')}
                  </div>
                </details>`;
              }).join('')}
            </div>
          </div>
          <div class="cs-section">
            <div class="cs-section-title">🤝 Collaborative Side Quests</div>
            <div class="ss-row">
              <span class="ss-tile-name">Collab quests in student experience</span>
              <button class="ss-toggle ${getCollabQuestsEnabled() ? 'ss-on' : 'ss-off'}" id="collab-quests-toggle">
                ${getCollabQuestsEnabled() ? '✅ Enabled' : 'Disabled'}
              </button>
            </div>
            <p style="font-size:11px;color:#9CA3AF;margin:6px 0 0">When disabled, collab quests are hidden from students. All logic and existing accepted/completed records are preserved.</p>
          </div>
          ${(() => {
            // Show any active progress caps so teachers can clear stale ones
            const _caps = (_settings && _settings.progressCap) || {};
            const _capEntries = [];
            for (const [cid, lands] of Object.entries(_caps)) {
              for (const [lid, tileId] of Object.entries(lands || {})) {
                if (tileId !== null && tileId !== undefined) {
                  const _land = LANDS.find(l => l.id === Number(lid));
                  const _tile = _land && _land.tiles.find(t => t.id === Number(tileId));
                  _capEntries.push({ cid, lid, tileId, landName: _land ? _land.name : `Land ${lid}`, tileName: _tile ? _tile.name : `Tile ${tileId}` });
                }
              }
            }
            if (!_capEntries.length) return '';
            return `<div class="cs-section">
              <div class="cs-section-title">🔒 Active Progress Caps <span style="font-size:11px;font-weight:600;color:#DC2626;margin-left:6px">Students are being blocked</span></div>
              ${_capEntries.map(e => `
                <div class="ss-row">
                  <span class="ss-tile-name" style="font-size:12px">Cohort ${e.cid} · ${e.landName} — capped at <strong>${e.tileName}</strong></span>
                  <button class="btn btn-danger-sm clear-cap-btn" data-cap-cid="${e.cid}" data-cap-lid="${e.lid}" style="font-size:11px;padding:4px 10px;background:#FEE2E2;color:#DC2626;border:1px solid #FCA5A5;border-radius:6px;cursor:pointer;font-weight:700">🗑 Clear Cap</button>
                </div>`).join('')}
              <p style="font-size:11px;color:#9CA3AF;margin:6px 0 0">These caps are blocking students from advancing past the listed tile. Clear them to restore normal access.</p>
            </div>`;
          })()}
          <div class="cs-section" style="border-bottom:none">
            <div class="cs-section-title">📚 Weekly Homework Quest</div>
            ${(() => {
              const _hq = _settings && _settings.homeworkQuest;
              const _hwOn = !!(_hq && _hq.enabled && _hq.weekOf === getMondayIso(new Date()));
              const _hwText = (_hq && _hq.text) || '';
              return `<div class="ss-row">
                <span class="ss-tile-name">Homework Side Quest (this week)</span>
                <button class="ss-toggle ${_hwOn ? 'ss-on' : 'ss-off'}" id="hw-quest-toggle">
                  ${_hwOn ? '✅ Active This Week' : 'Inactive'}
                </button>
              </div>
              ${_hwOn ? `<div style="margin-top:10px">
                <textarea id="hw-quest-text" style="width:100%;min-height:72px;padding:8px;border-radius:6px;border:1.5px solid #D1D5DB;font-size:13px;resize:vertical;box-sizing:border-box" placeholder="Enter this week's homework prompt...">${_hwText}</textarea>
                <button class="btn-pacing-save" id="hw-quest-save" style="margin-top:6px">💾 Save Prompt</button>
              </div>` : `<p style="font-size:11px;color:#9CA3AF;margin:6px 0 0">When active, all students see a homework quest in their Quest Journal for the current week.</p>`}`;
            })()}
          </div>`;
          })()}
        </div>
      </div>` : ''}
      ${STATE.jumpToolOpen ? (() => {
        const _jtStudents = (period.students || []).filter(s => (_overrides[String(s.id)] || {}).claimed);
        const _jtLand = getJumpToolLand(_jtStudents);
        const _jtOrder = _jtLand.pathOrder || [];
        const _jtTiles = _jtOrder.map(tid => _jtLand.tiles.find(t => t.id === tid)).filter(Boolean);
        const _jtTileLabel = t => sessionLabel(t) + (t.type === 'dungeon' ? ' — Final Boss' : t.type === 'event' ? ' — Writing' : t.type === 'arrival' ? ' — Arrival' : '');
        return `<div class="cs-overlay" id="jt-overlay" style="z-index:1200">
          <div class="jt-modal">
            <div class="jt-hdr">
              <div>
                <div class="jt-title">🚀 Jump Tool</div>
                <div class="jt-subtitle">Move students to a specific tile in their current land</div>
              </div>
              <button class="jt-close" id="jt-close">✕</button>
            </div>
            <div class="jt-body">
              <div class="jt-field-row">
                <label class="jt-field-lbl" for="jt-land">Land</label>
                <select id="jt-land" class="jt-tile-sel">
                  ${LANDS.filter(l => l.id && (l.pathOrder || []).length).map(l => {
                    const n = _jtStudents.filter(s => getLandPos(s).land === l.id).length;
                    return `<option value="${l.id}"${l.id === _jtLand.id ? ' selected' : ''}>${l.name}${n ? ` (${n} student${n !== 1 ? 's' : ''})` : ''}</option>`;
                  }).join('')}
                </select>
              </div>
              <div class="jt-field-row">
                <label class="jt-field-lbl" for="jt-target-tile">Target Tile</label>
                <select id="jt-target-tile" class="jt-tile-sel">
                  <option value="">— Select destination —</option>
                  ${_jtTiles.map(t => `<option value="${t.id}">${_jtTileLabel(t)}</option>`).join('')}
                </select>
                <p class="jt-hint">Skipped tiles forfeit Gold and add a Skipped flag.${_jtLand.id === 2 ? ' Students still in The Verdant Vale can be moved into The Stone Kingdoms (their Vale progress is archived; XP, Gold and items stay).' : ''}</p>
              </div>
              <div class="jt-options-row">
                <label class="jt-opt-lbl">
                  <input type="checkbox" id="jt-reset-progress" class="jt-opt-cb"/>
                  <span>Reset tile progress</span>
                  <span class="jt-opt-note">clears checkboxes &amp; outcome for a retry</span>
                </label>
                <label class="jt-opt-lbl">
                  <input type="checkbox" id="jt-exit-ticket" class="jt-opt-cb"/>
                  <span>Jump to exit-ticket step</span>
                  <span class="jt-opt-note">pre-checks Wayground &amp; Workbook</span>
                </label>
              </div>
              <div class="jt-table-wrap">
                <table class="jt-table">
                  <thead>
                    <tr>
                      <th><button id="jt-select-all" class="jt-sel-all-btn">All</button></th>
                      <th>Student</th>
                      <th>Current Tile</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${_jtStudents.map(s => {
                      const pos = getLandPos(s);
                      const sLand = getLandData(pos.land);
                      const curT = sLand && sLand.tiles.find(t => t.id === pos.tile);
                      const sameLand = pos.land === _jtLand.id && _jtOrder.includes(pos.tile);
                      const canEnter = canJumpIntoLand(s, _jtLand);
                      const where = curT ? sessionLabel(curT).split(' · ')[0] : '—';
                      const ok = sameLand || canEnter;
                      return `<tr${ok ? '' : ' class="jt-row-off"'}>
                        <td><input type="checkbox" class="jt-student-check" data-jt-sid="${s.id}" ${ok ? '' : 'disabled'}/></td>
                        <td><span class="jt-s-name">${getCharName(s)}</span><span class="jt-s-id">#${s.id}</span></td>
                        <td class="jt-cur-tile">${sameLand ? where
                          : canEnter ? `<span class="jt-enter">In ${sLand.name}${curT ? ' — ' + where : ''} → moves to ${_jtLand.name}</span>`
                          : `In ${sLand ? sLand.name : 'another land'}${curT ? ' — ' + where : ''} · can't move between these lands here`}</td>
                      </tr>`;
                    }).join('')}
                  </tbody>
                </table>
              </div>
              <div class="jt-footer">
                <button id="jt-jump-btn" class="jt-jump-btn">🚀 Jump Selected Students</button>
                <div id="jt-result" class="jt-result">${STATE.jtResult || ''}</div>
              </div>
            </div>
          </div>
        </div>`;
      })() : ''}
      ${flagCount > 0 ? `
        <div class="help-alert">
          <div class="help-alert-count">${flagCount}</div>
          ${flagCount === 1 ? "1 student needs help" : flagCount + " students need help"} — click their card to view and clear
        </div>` : ""}
      ${pendingPotions.length > 0 ? `
        <div class="potion-alert">
          <div class="potion-alert-hdr">⚗️ Crafting Submissions (${pendingPotions.length})</div>
          ${pendingPotions.map(p => {
            const m = getMergedStudent(p.student);
            const itemKey = p.itemRequested || '';
            const recipe = CRAFT_RECIPES.find(r => r.id === itemKey);
            const itemDef = recipe ? { i:'⚗️', n: recipe.name } : (ITEMS[itemKey] || { i:'⚗️', n: itemKey });
            return `<div class="potion-req-row">
              <span class="potion-req-name">${getCharName(p.student)}</span>
              <span class="potion-req-item">${itemDef.i} ${itemDef.n}</span>
              <span class="potion-req-time">${formatFlagTime(p.requestedAt)}</span>
              <button class="btn-approve-potion" data-approve-potion="${p.student.id}">✅ Approve</button>
              <button class="btn-deny-potion" data-deny-potion="${p.student.id}">✕ Deny</button>
            </div>`;
          }).join("")}
        </div>` : ""}
      ${(() => {
        // Catch-up review (pilot): submitted work to Accept / Send Back, and work waiting on the student
        const _cuAll = periods.flatMap(p => p.students.map(s => ({ student: s, period: p })));
        const _cuItems = [];
        _cuAll.forEach(({ student, period }) => {
          Object.entries(getAllCatchUpRecords(student.id)).forEach(([key, rec]) => {
            if (!rec || !['submitted', 'returned'].includes(rec.status)) return;
            const [lid, tid] = key.split('_').map(Number);
            if (isCatchUpPilot(lid, tid)) return;   // auto-graded catch-up sessions: shown in their own list below
            const land = LANDS.find(l => l.id === lid); const tile = land && land.tiles.find(t => t.id === tid);
            if (!tile) return;
            _cuItems.push({ student, period, land, tile, rec, key: `${student.id}|${key}`, rName: _roster[String(student.id)] || getCharName(student) });
          });
        });
        const _cuReview = _cuItems.filter(x => x.rec.status === 'submitted').sort((a, b) => String(a.rec.submittedAt).localeCompare(String(b.rec.submittedAt)));
        const _cuWaiting = _cuItems.filter(x => x.rec.status === 'returned');

        const _cuWhen = iso => { try { return new Date(iso).toLocaleDateString('en-US', { month:'short', day:'numeric' }); } catch (e) { return ''; } };
        const _cuReviewHtml = (_cuReview.length || _cuWaiting.length) ? `<div class="t-catchup-section t-cu-review" id="t-cu-review">
          ${cuToggleHdr('review', `📬 Catch-Up Work to Review (${_cuReview.length})`, _cuWaiting.length ? `${_cuWaiting.length} waiting on student${_cuWaiting.length === 1 ? '' : 's'}` : '')}
          ${cuSectionOpen('review') ? `<p class="t-cu-sub">Catch-up work submitted for review. Accept or Send Back. <b>Accept confirms completion only</b> — it never awards or upgrades a Bronze/Silver/Gold medal level or a Mastery Seal.</p>
          <div class="t-catchup-list" id="t-cu-review-list">
            ${_cuReview.map(x => `<div class="t-catchup-row t-cu-row">
              <span class="t-catchup-name">${escHtml(x.rName)}</span>
              <span class="t-catchup-period">${x.period.periodName}</span>
              <span class="t-catchup-missed">${x.land.name} · ${sessionLabel(x.tile).split(' · ')[0]}${(x.rec.submitCount || 1) > 1 ? ' · <b>resubmitted</b>' : ''}</span>
              <span class="t-catchup-count">Submitted ${_cuWhen(x.rec.submittedAt)}</span>
              <button class="btn btn-outline-sm t-cu-accept" data-cu-accept="${x.key}" ${STATE.cuSendBackKey === x.key ? 'hidden' : ''}>✅ Accept</button>
              ${STATE.cuSendBackKey === x.key
                ? `<div class="t-cu-sb"><textarea id="t-cu-sb-note" rows="2" placeholder="What needs fixing? (the student sees this)"></textarea>
                   <button class="btn btn-outline-sm" data-cu-sb-confirm="${x.key}">↩ Send back</button>
                   <button class="btn btn-outline-sm" data-cu-sb-cancel="1">Cancel</button></div>`
                : `<button class="btn btn-outline-sm" data-cu-sendback="${x.key}">↩ Send Back</button>`}
            </div>`).join('')}
            ${_cuWaiting.map(x => `<div class="t-catchup-row t-cu-row t-cu-waiting">
              <span class="t-catchup-name">${escHtml(x.rName)}</span>
              <span class="t-catchup-period">${x.period.periodName}</span>
              <span class="t-catchup-missed">${x.land.name} · ${sessionLabel(x.tile).split(' · ')[0]} — sent back: “${escHtml(x.rec.returnNote || '')}”</span>
              <span class="t-catchup-count">Waiting on student</span>
            </div>`).join('')}
          </div>` : ''}
        </div>` : '';
        // Catch-up list: students with missed sessions, sorted by most missed
        const allStudents = periods.flatMap(p => p.students.map(s => ({ student: s, period: p })));
        const catchUpRows = allStudents.map(({ student, period }) => {
          const pos = getLandPos(student);
          const land = getLandData(pos.land);
          const missed = (land && land.id > 0) ? getMissedTiles(student, land) : [];
          if (missed.length === 0) return null;
          const missedNames = missed.map(tid => land.tiles.find(t => t.id === tid)?.name || `Tile ${tid}`);
          const rName = _roster[String(student.id)] || getCharName(student);
          return { student, period, missed, missedNames, rName };
        }).filter(Boolean).sort((a,b) => b.missed.length - a.missed.length);

        // Auto-graded catch-up sessions (every SESSION_CONTENT entry): practice score + Pear exit ticket
        // status, with Verify / Send Back. One list for all sessions, filtered by STATE.cuSessFilter.
        const _cuAuto = [];
        _cuAll.forEach(({ student, period }) => {
          Object.entries(getAllCatchUpRecords(student.id)).forEach(([key, rec]) => {
            const [lid, tid] = key.split('_').map(Number);
            if (!isCatchUpPilot(lid, tid) || !rec) return;
            const land = LANDS.find(l => l.id === lid); const tile = land && land.tiles.find(t => t.id === tid); if (!tile) return;
            const v = catchUpView(rec, { pearUrl: getEffectivePear(land, tile) });
            if (!v.tries && v.stage === 'practice' && !rec.etOpenedAt) return;
            _cuAuto.push({ student, rName: _roster[String(student.id)] || getCharName(student), period, land, tile, rec, v, key: `${student.id}|${key}` });
          });
        });
        const _cuSessKeys = catchUpSessions().map(x => x.key);
        const _cuFilter = _cuSessKeys.includes(STATE.cuSessFilter) ? STATE.cuSessFilter : 'all';
        const _cuSessName = key => { const [lid, tid] = key.split('_').map(Number); const l = LANDS.find(l => l.id === lid); const t = l && l.tiles.find(t => t.id === tid); return t ? sessionLabel(t).split(' · ')[0] : key; };
        const _cuShown = _cuAuto.filter(x => _cuFilter === 'all' || x.key.split('|')[1] === _cuFilter);
        const _rank = x => ({ reported: 0, pear: 1, practice: 2, verified: 3 }[x.v.stage]);  // reported first so spot-checks are easy to find
        _cuAuto.sort((a, b) => _rank(a) - _rank(b));
        const _when = (...isos) => { for (const iso of isos) { const d = new Date(iso); if (iso && !isNaN(d)) return d.toLocaleDateString('en-US', { month:'short', day:'numeric' }); } return ''; };
        const _cell = (ok, txt) => `<span class="t-cu-cell ${ok === true ? 't-cu-yes' : ok === false ? 't-cu-no' : ''}">${txt}</span>`;
        const _cuSpot = _cuAuto.filter(x => x.v.stage === 'reported').length;
        const _cuAutoHtml = _cuAuto.length ? `<div class="t-catchup-section t-cu-auto" id="t-cu-auto">
          ${cuToggleHdr('auto', `📊 Catch-Up Sessions — ${_cuShown.filter(x => x.v.tileComplete).length} completed · ${_cuShown.filter(x => x.v.verified).length} verified`, `${_cuAuto.length} student session${_cuAuto.length === 1 ? '' : 's'}${_cuSpot ? ` · ${_cuSpot} ready to verify (optional)` : ''}`)}
          ${cuSectionOpen('auto') ? `<div class="t-cu-filter" role="group" aria-label="Show catch-up for">
            ${['all', ..._cuSessKeys].map(k => `<button class="t-cu-fbtn${_cuFilter === k ? ' t-cu-fbtn-on' : ''}" data-cu-filter="${k}" aria-pressed="${_cuFilter === k}">${k === 'all' ? 'All sessions' : _cuSessName(k)} (${k === 'all' ? _cuAuto.length : _cuAuto.filter(x => x.key.split('|')[1] === k).length})</button>`).join('')}
          </div>
          <p class="t-cu-sub"><b>✅ Completed (Student Reported)</b> = passed the Realm practice and said they submitted the Pear exit ticket. The tile and reward are already given — no teacher action is needed.
          <b>🛡️ Verified</b> = you checked Pear and clicked Verify. Verifying is an optional spot-check: it never adds rewards, a medal level or a Mastery Seal. <b>Send Back</b> asks the student to redo the exit ticket; it keeps their tile, reward and practice score.</p>
          ${_cuShown.length ? '' : `<p class="t-cu-sub">No students have started this session’s catch-up yet.</p>`}
          <div class="t-catchup-list" id="t-cu-auto-list">${[..._cuShown].sort((a, b) => _rank(a) - _rank(b)).map(x => {
            const v = x.v;
            const practice = v.passAttempt ? _cell(true, `Practice ✓ ${v.passAttempt.correct}/${v.passAttempt.total}`)
              : v.legacyComplete ? _cell(null, 'Practice: before update')
              : _cell(false, `Practice ✗ ${v.last ? `${v.last.correct}/${v.last.total}` : '—'}`);
            const pear = v.verified ? _cell(true, 'Pear: verified ✓')
              : v.stage === 'reported' ? _cell(null, `Pear: reported ${_when(x.rec.etConfirmedAt, x.rec.submittedAt)} · not verified`)
              : x.rec.status === 'returned' ? _cell(false, 'Pear: sent back')
              : !v.pear.available ? _cell(false, 'Pear: link missing')
              : v.pear.opened ? _cell(null, 'Pear: opened, not reported') : _cell(false, 'Pear: not started');
            const tile = v.tileComplete ? _cell(true, 'Tile complete') : _cell(false, 'Tile not complete');
            const status = v.verified ? `<span class="t-cu-cell t-cu-status t-cu-st-ver">🛡️ Verified</span>`
              : v.stage === 'reported' ? `<span class="t-cu-cell t-cu-status t-cu-st-rep">✅ Completed (Student Reported)</span>`
              : x.rec.status === 'returned' ? `<span class="t-cu-cell t-cu-status t-cu-st-sb">↩ Sent back — re-reporting</span>`
              : `<span class="t-cu-cell t-cu-status t-cu-st-ip">⏳ In progress</span>`;
            const actions = v.stage === 'reported'
              ? (STATE.cuSendBackKey === x.key
                  ? `<div class="t-cu-sb"><textarea id="t-cu-sb-note" rows="2" placeholder="What needs fixing? (the student sees this)"></textarea>
                     <button class="btn btn-outline-sm" data-cu-sb-confirm="${x.key}">↩ Send back</button>
                     <button class="btn btn-outline-sm" data-cu-sb-cancel="1">Cancel</button></div>`
                  : `<button class="btn btn-outline-sm t-cu-accept" data-cu-accept="${x.key}">🛡️ Verify</button>
                     <button class="btn btn-outline-sm" data-cu-sendback="${x.key}">↩ Send Back</button>`)
              : '';
            return `<div class="t-catchup-row t-cu-row">
              <span class="t-catchup-name">${escHtml(x.rName)} <span class="t-cu-num">#${x.student.id}</span></span>
              <span class="t-catchup-period">${x.period.periodName}</span>
              <span class="t-catchup-missed">${x.land.name} · ${sessionLabel(x.tile).split(' · ')[0]}</span>
              ${status}${practice}${_cell(null, `${v.tries} ${v.tries === 1 ? 'try' : 'tries'}`)}${pear}${tile}
              ${actions}
            </div>`;
          }).join('')}</div>` : ''}
        </div>` : '';
        if (catchUpRows.length === 0) return _cuReviewHtml + _cuAutoHtml;
        // Collapsed by default (the list can be long). The choice is remembered on this device and
        // survives the dashboard's live refreshes.
        const _cuOpen = cuSectionOpen('needed');
        const _cuMissedTotal = catchUpRows.reduce((n, r) => n + r.missed.length, 0);
        return _cuReviewHtml + _cuAutoHtml + `<div class="t-catchup-section${_cuOpen ? '' : ' t-catchup-collapsed'}" id="t-cu-needed">
          ${cuToggleHdr('needed', `📋 Catch-Up Needed (${catchUpRows.length} student${catchUpRows.length!==1?'s':''})`, `${_cuMissedTotal} missed session${_cuMissedTotal!==1?'s':''}`)}
          ${_cuOpen ? `<div class="t-catchup-list" id="t-cu-needed-list">
            ${catchUpRows.map(({ student, period, missedNames, rName }) => `
              <div class="t-catchup-row">
                <span class="t-catchup-name">${rName}</span>
                <span class="t-catchup-period">${period.periodName}</span>
                <span class="t-catchup-missed">${missedNames.join(', ')}</span>
                <span class="t-catchup-count">${missedNames.length} missed</span>
              </div>`).join('')}
          </div>` : ''}
        </div>`;
      })()}
      <div class="t-student-grid">${cards}</div>
      ${(() => {
        const houses = CLASS_DATA && CLASS_DATA.houses;
        if (!houses) return "";
        const counts = getHouseCounts();
        const ov = getOverrides();
        const houseMembers = {};
        const periodCounts = {};
        Object.keys(houses).forEach(k => { houseMembers[k] = []; periodCounts[k] = {}; });
        for (const p of CLASS_DATA.periods) {
          for (const st of p.students) {
            const sOv = ov.students[String(st.id)] || {};
            const h = getStudentHouse(sOv);
            if (h && houseMembers[h]) {
              houseMembers[h].push(getCharName(st));
              periodCounts[h][p.id] = (periodCounts[h][p.id] || 0) + 1;
            }
          }
        }
        const chips = Object.keys(houses).map(k => {
          const house = houses[k];
          const names = houseMembers[k] || [];
          const breakdown = CLASS_DATA.periods
            .map(p => `${p.periodName}: ${periodCounts[k][p.id] || 0}`)
            .join(" · ");
          return `<div class="t-guild-chip" style="border-color:${house.color}">
            <img class="t-guild-chip-crest" src="${house.crest}" alt="${house.name}" width="28" height="28"
              onerror="this.style.display='none'"/>
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:8px">
                <span class="t-guild-chip-name" style="color:${house.color}">${house.name}</span>
                <span class="t-guild-chip-count" style="color:${house.color}">${counts[k] || 0}</span>
              </div>
              <div class="t-guild-members">${names.length ? names.join(", ") : "No members yet"}</div>
              <div class="t-guild-period-counts">${breakdown}</div>
            </div>
          </div>`;
        }).join("");
        return `<div class="t-section" style="margin-top:4px">
          <div class="t-section-title">🏫 House Roster</div>
          <div class="t-guild-roster">${chips}</div>
        </div>`;
      })()}
    </div>
  </div>
  ${STATE.teacherGoldShopOpen ? (() => {
    const allStudents = periods.flatMap(p => p.students);
    const pendingEntries = Object.entries(getShopPending());
    return `<div class="tgs-overlay" id="tgs-overlay">
      <div class="tgs-modal">
        <div class="tgs-hdr">
          <span class="tgs-title">🪙 Gold Shop</span>
          <button class="tgs-close" id="tgs-close">✕</button>
        </div>

        <div class="tgs-section">
          <div class="tgs-section-hdr">HOMEWORK GOLD (+15 PER STUDENT)</div>
          <button class="tgs-award-all-btn" id="gold-award-all-btn">🎁 Award All Students +15 Gold</button>
          <div class="tgs-student-list">
            ${allStudents.map((s, idx) => {
              const m = getMergedStudent(s);
              const g = getGold(s);
              return `<div class="tgs-student-row ${idx % 2 === 0 ? 'tgs-row-even' : 'tgs-row-odd'}">
                <span class="tgs-student-name">${getCharName(s)}</span>
                <span class="tgs-student-bal">🪙 ${g}</span>
                <button class="tgs-hw-btn" data-hw-gold="${s.id}">+15 Gold</button>
              </div>`;
            }).join('')}
          </div>
        </div>

        <div class="tgs-divider"></div>

        <div class="tgs-section">
          <div class="tgs-section-hdr">PENDING REDEMPTIONS</div>
          ${pendingEntries.length
            ? pendingEntries.map(([key, p]) => `
              <div class="tgs-redemption-row">
                <span class="tgs-redemption-name">#${p.studentId} ${p.studentName}</span>
                <span class="tgs-redemption-item">${p.itemName}</span>
                <span class="tgs-redemption-time">${new Date(p.timestamp).toLocaleDateString()}</span>
                <button class="gold-fulfill-btn" data-fulfill-key="${key}">✓ Fulfilled</button>
              </div>`).join('')
            : '<p class="tgs-empty">No pending redemptions</p>'}
        </div>

        <div class="tgs-divider"></div>

        <div class="tgs-section">
          <div class="tgs-section-hdr">SHOP INVENTORY</div>
          ${SHOP_ITEMS.map(item => {
            const on = getShopItemEnabled(item.id);
            return `<div class="tgs-toggle-row">
              <span class="tgs-toggle-name">${item.emoji} ${item.label} <span class="tgs-toggle-cost">🪙 ${item.cost}</span></span>
              <button class="tgs-toggle-btn ${on ? 'tgs-on' : 'tgs-off'}" data-shop-toggle="${item.id}" data-shop-toggle-val="${on ? '1' : '0'}">
                ${on ? 'Available' : 'Hidden'}
              </button>
            </div>`;
          }).join('')}
        </div>
      </div>
    </div>`;
  })() : ''}
  ${STATE.mpBulkOpen ? (() => {
    const allStudents = periods.flatMap(p => p.students.map(s => ({ ...s, periodName: p.periodName })));
    const filtered = STATE.mpBulkPeriod === 'all'
      ? allStudents
      : allStudents.filter(s => s.periodName === STATE.mpBulkPeriod);
    const withMP = filtered.map(s => ({ s, mp: getMergedStudent(s).mp }));
    if (STATE.mpBulkSort === 'name') {
      withMP.sort((a, b) => (getMergedStudent(a.s).displayName || '').localeCompare(getMergedStudent(b.s).displayName || ''));
    } else {
      withMP.sort((a, b) => STATE.mpBulkSort === 'asc' ? a.mp - b.mp : b.mp - a.mp);
    }
    const periodTabs = ['all', ...periods.map(p => p.periodName)].map(p =>
      `<button class="mp-period-tab${STATE.mpBulkPeriod===p?' active':''}" data-mp-period="${p}">${p === 'all' ? 'All' : p}</button>`
    ).join('');
    const rows = withMP.map(({ s, mp }) => {
      const m = getMergedStudent(s);
      const pct = Math.round((mp / 10) * 100);
      return `<div class="mp-row" data-mp-sid="${s.id}">
        <div class="mp-row-info">
          <span class="mp-row-name">${getCharName(s)}</span>
          <span class="mp-row-period">${s.periodName}</span>
        </div>
        <div class="mp-bar-wrap">
          <div class="mp-bar-track"><div class="mp-bar-fill" style="width:${pct}%"></div></div>
          <span class="mp-val">${mp}/10</span>
        </div>
        <div class="mp-controls">
          <button class="mp-btn mp-minus" data-mp-sid="${s.id}" data-mp-delta="-1" ${mp <= 1 ? 'disabled' : ''}>−</button>
          <button class="mp-btn mp-plus"  data-mp-sid="${s.id}" data-mp-delta="1"  ${mp >= 10 ? 'disabled' : ''}>+</button>
        </div>
      </div>`;
    }).join('');
    return `<div class="mp-overlay" id="mp-overlay">
      <div class="mp-modal">
        <div class="mp-hdr">
          <span class="mp-title">💙 MP Bulk Edit</span>
          <div style="display:flex;gap:8px;align-items:center">
            <button class="mp-sort-btn${STATE.mpBulkSort!=='name'?' mp-sort-active':''}" id="mp-sort-mp">${STATE.mpBulkSort==='desc'?'↓ MP High→Low':'↑ MP Low→High'}</button>
            <button class="mp-sort-btn${STATE.mpBulkSort==='name'?' mp-sort-active':''}" id="mp-sort-name">A-Z Name</button>
            <button class="mp-close-btn" id="mp-close">✕</button>
          </div>
        </div>
        <div class="mp-period-tabs">${periodTabs}</div>
        <div class="mp-list">${rows}</div>
      </div>
    </div>`;
  })() : ''}
  ${STATE.companionPickerOpen ? (() => {
    const pickerStudentName = (() => {
      if (!STATE.companionPickerStudentId) return "Student";
      for (const p of CLASS_DATA.periods) {
        const found = p.students.find(s => s.id === STATE.companionPickerStudentId);
        if (found) return found.displayName || found.name;
      }
      return "Student";
    })();
    return `<div class="cpicker-overlay" id="cpicker-overlay">
      <div class="cpicker-modal">
        <div class="cpicker-hdr">
          <span class="cpicker-title">🐾 Award Companion to ${pickerStudentName}</span>
          <button class="cpicker-award-btn" id="cpicker-close">✕</button>
        </div>
        <div class="cpicker-grid">
          ${COMPANIONS.map(c => `
            <div class="cpicker-item" data-cpick="${c.file}" title="${c.name} (${COMPANION_RARITY_LABEL[c.rarity]})">
              <img src="/companions/${c.file}" alt="${c.name}" style="border-radius:8px" width="46" height="46" loading="lazy"/>
              <span class="cp-name">${c.name}</span>
              <span class="cp-rarity" style="color:${COMPANION_RARITY_BORDER[c.rarity]}">${COMPANION_RARITY_LABEL[c.rarity]}</span>
            </div>`).join("")}
        </div>
      </div>
    </div>`;
  })() : ""}`;
}

function renderTeacherEdit() {
  const s    = STATE.teacherStudent;
  const edit = STATE.teacherEdit;
  const flags = getHelpFlags();
  const flgTime = flags[String(s.id)];
  const _m = getMergedStudent(s);
  const cc = CLS_COLOR[clsKey(s, _m)];

  const invChips = (edit.items || []).map(key => {
    const it = ITEMS[key];
    if (!it) return "";
    return `<span class="inv-chip">${it.i} ${it.n}<button class="chip-x" data-remove-item="${key}">×</button></span>`;
  }).join("");

  const addableItems = Object.keys(ITEMS).filter(k => !(edit.items||[]).includes(k) && !RETIRED_POTIONS[k]);
  const itemOpts = addableItems.map(k => `<option value="${k}">${ITEMS[k].i} ${ITEMS[k].n}</option>`).join("");

  const bossChips = (edit.bosses || []).map(b => {
    const icon = BOSS_ICON[b] || "👾";
    return `<span class="boss-chip">${icon} ${b}<button class="chip-x" data-remove-boss="${b}">×</button></span>`;
  }).join("");

  const addableBosses = Object.keys(BOSS_ICON).filter(b => !(edit.bosses||[]).includes(b));
  const bossOpts = addableBosses.map(b => `<option value="${b}">${BOSS_ICON[b]} ${b}</option>`).join("");

  const xpPct = Math.round(Math.min(100,(edit.xp/edit.xpNext)*100));

  function statRow(icon, lbl, key, color, trackBg) {
    const v = edit[key];
    const pct = Math.round((v/10)*100);
    return `
    <div class="t-stat-row">
      <span class="t-stat-icon">${icon}</span>
      <span class="t-stat-lbl">${lbl}</span>
      <div class="t-stat-ctrl">
        <button class="stat-adj" data-dec="${key}" ${v<=1?"disabled":""}>−</button>
        <span class="stat-num" id="${key}-disp">${v}</span>
        <button class="stat-adj" data-inc="${key}" ${v>=10?"disabled":""}>+</button>
      </div>
      <div class="t-stat-mini" style="background:${trackBg}">
        <div class="t-stat-mini-fill" style="width:${pct}%;background:${color}"></div>
      </div>
      <span class="t-stat-max">/ 10</span>
    </div>`;
  }

  return `
  <div class="screen t-edit-screen">
    <div class="t-edit-wrap">
      <div class="t-edit-hdr">
        <button class="btn btn-outline-sm" id="t-edit-back">← Back</button>
        <span class="t-dash-title">Edit: ${getCharName(s)}</span>
      </div>

      <div class="t-section" style="display:flex;align-items:center;gap:16px;padding:16px 20px">
        <div style="border-radius:50%;border:3px solid ${cc};width:60px;height:60px;overflow:hidden;flex-shrink:0"><img src="/avatars/${_m.avatar||'avatar_blankchibi.png'}" style="width:100%;height:100%;object-fit:cover;display:block" alt="" width="60" height="60" loading="lazy"/></div>
        <div>
          <div style="font-family:var(--font-display);font-size:18px;font-weight:900;color:var(--purple-dark)">${getCharName(s)}</div>
          <div style="font-size:12px;font-weight:700;color:${cc};text-transform:uppercase;letter-spacing:.5px">${CLS_LABEL[clsKey(s, _m)]} · ${s.title||""}</div>
        </div>
      </div>

      <div class="t-section">
        <div class="t-section-title">⚡ Stats</div>
        <div class="t-stat-row">
          <span class="t-stat-icon">❤️</span>
          <span class="t-stat-lbl">HP</span>
          <span class="stat-num">${calcHP(s)}</span>
          <div class="t-stat-mini" style="background:#FEE2E2"><div class="t-stat-mini-fill" style="width:${Math.round(calcHP(s)/10*100)}%;background:#EF4444"></div></div>
          <span class="t-stat-max">/ 10</span>
        </div>
        <div class="t-stat-row" style="margin-top:10px">
          <span class="t-stat-icon">⭐</span>
          <span class="t-stat-lbl">XP</span>
          <input class="t-xp-inp" id="xp-inp" type="number" min="0" max="99999" value="${edit.xp}"/>
          <span class="t-xp-sep">/</span>
          <input class="t-xp-inp" id="xpnext-inp" type="number" min="1" max="99999" value="${edit.xpNext}" style="width:80px"/>
          <div class="t-stat-mini" style="background:#DBEAFE"><div class="t-stat-mini-fill" style="width:${xpPct}%;background:#3B82F6"></div></div>
        </div>
        <div class="t-stat-row" style="margin-top:6px">
          <span class="t-stat-icon">🪙</span>
          <span class="t-stat-lbl">Gold</span>
          <input class="t-xp-inp" id="gold-inp" type="number" min="0" max="99999" value="${getGold(s)}" style="width:100px"/>
        </div>
      </div>

      <div class="t-section">
        <div class="t-section-title">🎒 Inventory</div>
        <div class="chip-row" id="inv-chips">${invChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No items</span>'}</div>
        ${addableItems.length > 0 ? `<select class="t-add-sel" id="add-item-sel"><option value="">+ Add item…</option>${itemOpts}</select>` : ""}
      </div>

      ${(() => {
        const sOvEdit = getOverrides().students[String(s.id)] || {};
        const currentEquipInv = sOvEdit.equipInventory || [];
        const allEquipItems = Object.entries(EQUIP_POOLS).flatMap(([landName, slots]) =>
          Object.entries(slots).flatMap(([slotKey, tiers]) =>
            Object.entries(tiers).flatMap(([tier, val]) =>
              (Array.isArray(val) ? val : [val]).map(id => ({ id, landName }))
            )
          )
        );
        const TIER_ORDER_E = ['legendary','epic','rare','common'];
        allEquipItems.sort((a, b) => {
          const da = getEquipItemDef(a.id), db = getEquipItemDef(b.id);
          return TIER_ORDER_E.indexOf(da.tier) - TIER_ORDER_E.indexOf(db.tier) || da.n.localeCompare(db.n);
        });
        const equipChips = currentEquipInv.map(id => {
          const def = getEquipItemDef(id);
          return `<span class="inv-chip" style="border-color:${def.tierColor}">${def.icon} ${def.n}<button class="chip-x" data-remove-equip="${id}">×</button></span>`;
        }).join("");
        const addableEquip = allEquipItems.filter(({ id }) => !currentEquipInv.includes(id));
        const equipOpts = addableEquip.map(({ id, landName }) => {
          const def = getEquipItemDef(id);
          return `<option value="${id}">${def.icon} ${def.n} (${def.tier}) — ${landName}</option>`;
        }).join("");
        return `<div class="t-section">
          <div class="t-section-title">⚔️ Equipment</div>
          <div class="chip-row">${equipChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No equipment</span>'}</div>
          ${addableEquip.length ? `<select class="t-add-sel" id="add-equip-sel"><option value="">+ Add equipment…</option>${equipOpts}</select>` : ""}
        </div>`;
      })()}

      ${(() => {
        const sOvEdit = getOverrides().students[String(s.id)] || {};
        const currentBadges = sOvEdit.seasonalBadges || [];
        const allBadges = SEASONAL_SETS.flatMap(set => set.badges.map(b => ({ ...b, setLabel: set.label })));
        const badgeChips = currentBadges.map(id => {
          const badge = allBadges.find(b => b.id === id);
          if (!badge) return "";
          return `<span class="inv-chip">${badge.name}<button class="chip-x" data-remove-seasonal="${id}">×</button></span>`;
        }).join("");
        const addableBadges = allBadges.filter(b => !currentBadges.includes(b.id));
        const badgeOpts = addableBadges.map(b => `<option value="${b.id}">${b.name} (${b.setLabel})</option>`).join("");
        return `<div class="t-section">
          <div class="t-section-title">🌟 Seasonal Badges</div>
          <div class="chip-row">${badgeChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No seasonal badges</span>'}</div>
          ${addableBadges.length ? `<select class="t-add-sel" id="add-seasonal-sel"><option value="">+ Add badge…</option>${badgeOpts}</select>` : ""}
        </div>`;
      })()}

      ${(() => {
        const sOvEdit = getOverrides().students[String(s.id)] || {};
        const currentSpecial = sOvEdit.specialBadges || [];
        const specialChips = currentSpecial.map(id => {
          const badge = SPECIAL_BADGES.find(b => b.id === id);
          if (!badge) return "";
          return `<span class="inv-chip">${badge.emoji} ${badge.name}<button class="chip-x" data-remove-special="${id}">×</button></span>`;
        }).join("");
        const addableSpecial = SPECIAL_BADGES.filter(b => !currentSpecial.includes(b.id));
        const specialOpts = addableSpecial.map(b => `<option value="${b.id}">${b.emoji} ${b.name}</option>`).join("");
        return `<div class="t-section">
          <div class="t-section-title">🏅 Special Badges</div>
          <div class="chip-row">${specialChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No special badges</span>'}</div>
          ${addableSpecial.length ? `<select class="t-add-sel" id="add-special-sel"><option value="">+ Award special badge…</option>${specialOpts}</select>` : ""}
        </div>`;
      })()}

      <div class="t-section">
        <div class="t-section-title">🏆 Bosses Defeated</div>
        <div class="chip-row" id="boss-chips">${bossChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No bosses defeated</span>'}</div>
        ${addableBosses.length > 0 ? `<select class="t-add-boss-sel" id="add-boss-sel"><option value="">+ Add boss…</option>${bossOpts}</select>` : ""}
      </div>

      ${(() => {
        const sOvComp = getOverrides().students[String(s.id)] || {};
        const ownedCompanions = sOvComp.companions || [];
        const rarityColor = { common:'#6B7280', uncommon:'#10B981', rare:'#8B5CF6' };
        const companionChips = ownedCompanions.map(file => {
          const c = companionByFile(file);
          return `<span class="inv-chip" style="border-color:${rarityColor[c.rarity]||'#6B7280'}">${c.name}<button class="chip-x" data-remove-companion="${file}">×</button></span>`;
        }).join('');
        const addableCompanions = COMPANIONS.filter(c => !ownedCompanions.includes(c.file));
        const compOpts = ['common','uncommon','rare'].map(r => {
          const items = addableCompanions.filter(c => c.rarity === r);
          if (!items.length) return '';
          const lbl = r === 'uncommon' ? 'Uncommon' : r[0].toUpperCase() + r.slice(1);
          return `<optgroup label="${lbl}">${items.map(c => `<option value="${c.file}">${c.name}</option>`).join('')}</optgroup>`;
        }).join('');
        return `<div class="t-section">
          <div class="t-section-title">🐾 Companions</div>
          <div class="chip-row">${companionChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No companions</span>'}</div>
          ${addableCompanions.length ? `<select class="t-add-sel" id="add-companion-sel"><option value="">+ Award companion…</option>${compOpts}</select>` : ''}
        </div>`;
      })()}

      ${(() => {
        const sOvCosm = getOverrides().students[String(s.id)] || {};
        const awarded = sOvCosm.unlockedCosmetics || [];
        const allCosmItems = [
          ...COSMETICS_MANIFEST.map(c => ({ id:c.id, label:c.displayName, icon:'🖼', group: 'Frame — ' + c.category[0].toUpperCase() + c.category.slice(1) })),
          ...COSMETIC_AVATARS.map(c => ({ id:c.id, label:c.displayName, icon:'🧑', group:'Avatar — Boss' })),
          ...MYSTERY_POOL.map(p => ({ id:p.id, label:p.displayName, icon: p.type==='frame' ? '🖼' : '🧑', group: p.type==='frame' ? 'Frame — Legendary (Mystery)' : 'Avatar — Mystery' })),
        ];
        const cosmChips = awarded.map(id => {
          const def = allCosmItems.find(x => x.id === id);
          return `<span class="inv-chip inv-chip-cosm">${def ? def.icon : '✨'} ${def ? def.label : id}<button class="chip-x" data-remove-cosm="${id}">×</button></span>`;
        }).join('');
        const addable = allCosmItems.filter(c => !awarded.includes(c.id));
        const groupMap = {};
        addable.forEach(c => { (groupMap[c.group] = groupMap[c.group] || []).push(c); });
        const cosmOpts = Object.entries(groupMap).map(([grp, items]) =>
          `<optgroup label="${grp}">${items.map(c => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join('')}</optgroup>`
        ).join('');
        return `<div class="t-section">
          <div class="t-section-title">✨ Cosmetics</div>
          <p class="t-cosm-note">Manually grant frames &amp; avatars. Land, house, boss, level, and seasonal cosmetics also unlock automatically from gameplay.</p>
          <div class="chip-row">${cosmChips || '<span style="color:var(--text-light);font-size:13px;font-style:italic">No manually awarded cosmetics</span>'}</div>
          ${addable.length ? `<select class="t-add-sel" id="add-cosm-sel"><option value="">+ Award cosmetic…</option>${cosmOpts}</select>` : ''}
        </div>`;
      })()}

      ${(() => {
        const houses = CLASS_DATA && CLASS_DATA.houses;
        if (!houses) return "";
        const sOvG = getOverrides().students[String(s.id)] || {};
        const currentHouse = getStudentHouse(sOvG) || "";
        const opts = `<option value="">— Unassigned —</option>` +
          Object.keys(houses).map(k =>
            `<option value="${k}" ${currentHouse===k?"selected":""}>${houses[k].name}</option>`
          ).join("");
        return `<div class="t-section">
          <div class="t-section-title">🏫 School House</div>
          <select class="t-add-sel" id="guild-sel" style="width:100%;padding:8px 10px">${opts}</select>
        </div>`;
      })()}
      <div class="t-section">
        <div class="t-section-title">🗺️ Map Position</div>
        <div style="display:flex;gap:8px;margin-bottom:6px">
          <select class="t-add-sel" id="land-sel" style="flex:1;padding:8px 10px">
            <option value="0" ${edit.currentLand===0?"selected":""}>🏕️ Land 0: The Starting Grounds</option>
            ${LANDS.map(l => `<option value="${l.id}" ${edit.currentLand===l.id?"selected":""}>${LAND_EMOJIS[l.id-1]} Land ${l.id}: ${l.name}</option>`).join("")}
          </select>
        </div>
        <select class="t-add-sel" id="tile-sel" style="width:100%;padding:8px 10px">
          ${getLandData(edit.currentLand).tiles.map(t => {
            const ico = t.type==="dungeon"?"🏰":t.type==="boss"?"💀":t.type==="event"?"📜":t.type==="loot"?"💰":t.type==="arrival"?"🌟":t.type==="sg"?"🏕️":"📍";
            return `<option value="${t.id}" ${edit.currentTile===t.id?"selected":""}>${ico} ${t.id}: ${t.name}${t.skill?" ("+t.skill+")":""}</option>`;
          }).join("")}
        </select>
      </div>

      <div class="t-section">
        <div class="t-section-title">🚩 Help Flag</div>
        ${flgTime
          ? `<div class="t-flag-row">
               <div>
                 <span class="t-flag-time">🚩 Flagged ${formatFlagTime(flgTime.flaggedAt || flgTime)}</span>
                 ${flgTime.message ? `<div class="t-flag-msg">"${flgTime.message}"</div>` : ''}
               </div>
               <button class="btn-clear-flag" id="clear-flag-btn">Clear Flag</button>
             </div>`
          : `<p class="t-no-flag">No active help flag</p>`}
      </div>

      <div class="t-section">
        <div class="t-section-title">📋 Task Progress</div>
        ${(() => {
          const ov = getOverrides().students[String(s.id)] || {};
          const taskProgress = ov.taskProgress || {};

          // Tile IDs repeat across lands, so look up only within the student's current land
          const currentLand = LANDS.find(l => l.id === (edit.currentLand || 1)) || LANDS[0];
          const tileLookup = {};
          currentLand.tiles.forEach(tile => { tileLookup[String(tile.id)] = { tile, land: currentLand }; });

          // Union of: tiles with checkbox data + completed tiles + current tile
          const seenIds = new Set([
            ...Object.keys(taskProgress),
            ...(edit.completedTiles || []).map(String),
            String(edit.currentTile),
          ]);

          // Only keep tiles in this land that have at least one task defined
          const relevantIds = [...seenIds].filter(id => {
            const lookup = tileLookup[id];
            if (!lookup) return false;
            const t = lookup.tile;
            return (t.mustDo||[]).length || (t.shouldDo||[]).length || (t.aspireTo||[]).length;
          });

          if (relevantIds.length === 0) return '<div class="tp-empty">No lesson tiles with tasks found for this student.</div>';

          const tierBlock = (tasks, tierKey, prog, icon, label) => {
            if (!tasks || tasks.length === 0) return "";
            const doneCount = tasks.filter((_, i) => (prog[tierKey] || [])[i]).length;
            const allDone = doneCount === tasks.length;
            const rows = tasks.map((task, i) => {
              const done = (prog[tierKey] || [])[i];
              return `<div class="tp-task-row">
                <span>${done ? "✅" : "⬜"}</span>
                <span class="tp-task-text${done ? " tp-done" : ""}">${task}</span>
              </div>`;
            }).join("");
            return `<div class="tp-tier">
              <div class="tp-tier-hdr">${icon} ${label} <span class="tp-tier-count${allDone?" all-done":""}">${doneCount}/${tasks.length}</span></div>
              ${rows}
            </div>`;
          };

          const allTimestamps = (ov.taskTimestamps || {});
          return relevantIds.map(tileId => {
            const { tile, land } = tileLookup[tileId];
            const prog = taskProgress[tileId] || {};
            const ts   = allTimestamps[tileId] || {};
            const isCurrent   = String(edit.currentTile) === tileId;
            const isCompleted = (edit.completedTiles || []).map(String).includes(tileId);
            const hasData     = !!taskProgress[tileId];
            const statusBadge = isCurrent
              ? `<span class="tp-status tp-status-current">📍 Current</span>`
              : isCompleted
                ? `<span class="tp-status tp-status-done">✅ Completed</span>`
                : "";
            const rushFlag = (ts.timeOnPage !== undefined && ts.timeOnPage < 120)
              ? `<span class="tp-rush-flag" title="⚠️ Completed in ${ts.timeOnPage}s — may have rushed through">⚠️</span>`
              : "";
            const timeNote = ts.completedAt
              ? `<div class="tp-time-note">⏱ Completed at ${ts.completedAt.replace("T"," ")}${ts.timeOnPage !== null && ts.timeOnPage !== undefined ? ` · ${ts.timeOnPage < 60 ? ts.timeOnPage + "s" : Math.floor(ts.timeOnPage/60) + "m " + (ts.timeOnPage%60) + "s"} on page` : ""}</div>`
              : "";
            const noDataNote = !hasData
              ? `<div class="tp-no-data">No checkboxes recorded — student may have been moved manually</div>`
              : "";
            const mustH   = tierBlock(tile.mustDo,   "mustDo",   prog, "🔴", "Must Do");
            const shouldH = tierBlock(tile.shouldDo, "shouldDo", prog, "🟡", "Should Do");
            const aspireH = tierBlock(tile.aspireTo, "aspireTo", prog, "🟢", "Aspire To");
            return `<div class="tp-tile-card">
              <div class="tp-tile-name">${tile.name} <span class="tp-land-name">— ${land.name}</span>${statusBadge}${rushFlag}</div>
              ${timeNote}${noDataNote}${mustH}${shouldH}${aspireH}
            </div>`;
          }).join("");
        })()}
      </div>

      ${(() => {
        const today = new Date().toISOString().split('T')[0];
        const absences = getStudentAbsences(s.id);
        const recentDays = Array.from({length:14}, (_,i) => {
          const d = new Date(); d.setDate(d.getDate() - i);
          return d.toISOString().split('T')[0];
        });
        const abRows = recentDays.map(dt => {
          const absent = !!absences[dt];
          return `<label class="t-abs-row">
            <input type="checkbox" class="t-abs-cb" data-abs-date="${dt}" ${absent ? 'checked' : ''}/>
            <span class="t-abs-date">${dt}${dt === today ? ' (today)' : ''}</span>
            ${absent ? '<span class="t-abs-flag">Absent</span>' : ''}
          </label>`;
        }).join('');
        return `<div class="t-section">
          <div class="t-section-title">📅 Attendance (last 14 days)</div>
          <p style="font-size:12px;color:rgba(0,0,0,.5);margin:0 0 8px;font-style:italic">Check dates this student was absent. This is used to flag missed sessions.</p>
          <div class="t-abs-list">${abRows}</div>
        </div>`;
      })()}

      <button class="btn btn-save" id="t-save-btn">💾 Save Changes</button>

      <div class="t-section" style="border-color:#FECACA;margin-top:8px">
        <div class="t-section-title" style="color:#991B1B">⚠️ Danger Zone</div>
        <p style="font-size:13px;color:#6B7280;margin:0 0 12px">Permanently wipe all progress and return this student to a fresh start. This cannot be undone.</p>
        <button class="btn-danger-zone" id="t-reset-btn">☠️ Reset Character to Level 0</button>
      </div>
    </div>
  </div>
  ${STATE.teacherResetConfirm ? `
  <div class="reset-confirm-overlay" id="reset-overlay">
    <div class="reset-confirm-modal">
      <div class="reset-confirm-icon">☠️</div>
      <div class="reset-confirm-title">Full Character Reset</div>
      <div class="reset-confirm-name">${getCharName(s)}</div>
      <ul class="reset-confirm-list">
        <li>All XP, HP, MP, and SP reset to base values</li>
        <li>All task and lesson progress erased</li>
        <li>All inventory items and loot removed</li>
        <li>All bosses defeated cleared</li>
        <li>All titles removed</li>
        <li>All companions removed</li>
        <li>Map position returned to Land 0 — Notice Board</li>
        <li>Help flag cleared</li>
      </ul>
      <p class="reset-confirm-note">This action is permanent and cannot be undone.</p>
      <div class="reset-confirm-btns">
        <button class="reset-cancel-btn" id="reset-cancel-btn">← Cancel</button>
        <button class="reset-confirm-btn" id="reset-confirm-btn">Yes, Reset Everything</button>
      </div>
    </div>
  </div>` : ""}`;
}

/* ─── BOSS ROSTER ─── */
function renderJudgmentHall() {
  const periods = CLASS_DATA.periods || [];
  const allStudents = periods.flatMap(p => (p.students || []).map(s => ({ student: s, period: p })));
  const selectedLandId = STATE.jhLandId || 1;
  const land = LANDS.find(l => l.id === selectedLandId) || LANDS[0];
  const stdBosses = land.standardBosses || {};
  const gateBosses = land.gateBosses || {};

  // Standard boss groups — show students with medal earned (mastery_available/requested/defeated)
  const stdGroups = Object.entries(stdBosses).map(([bk, boss]) => {
    const rows = allStudents.map(({ student, period }) => {
      const state = getStdBossState(String(student.id), bk);
      // Show students who have their medal (last session done) so teacher can award seal
      const hasMedal = ['mastery_available','mastery_requested','defeated'].includes(state.status);
      if (!hasMedal) return null;
      return { student, period, state };
    }).filter(Boolean);
    return { bossKey:bk, boss, rows, type:'standard' };
  });

  // Gate boss groups — students with active (ready for teacher review) or awaiting_judgment
  const gateGroups = Object.entries(gateBosses).map(([bk, boss]) => {
    const rows = allStudents.map(({ student, period }) => {
      const state = getGateBossState(String(student.id), bk);
      if (state.status !== 'active' && state.status !== 'awaiting_judgment') return null;
      return { student, period, state };
    }).filter(Boolean);
    return { bossKey:bk, boss, rows, type:'gate' };
  });

  const allGroups = [...stdGroups, ...gateGroups];

  const totalMarked  = Object.values(STATE.judgmentHallMarks).filter(m => m && m.result).length;
  const totalFailed  = Object.values(STATE.judgmentHallMarks).filter(m => m && m.result === 'fail').length;
  const totalPassed  = Object.values(STATE.judgmentHallMarks).filter(m => m && m.result === 'pass').length;
  const totalPending = allGroups.reduce((n, g) => n + g.rows.length, 0) - totalMarked;

  const bkLabel = (bk) => bk.charAt(0).toUpperCase() + bk.slice(1);

  const renderBossGroup = (group) => {
    const { bossKey, boss, rows, type } = group;
    const isGate = type === 'gate';
    const displayName = bkLabel(bossKey);
    const subLabel = isGate
      ? `S${boss.session} · ${boss.assessment ? boss.assessment.replace(/_/g,' ') : 'Gate Assessment'}`
      : (boss.standard || '');
    const totalSessions = !isGate ? (boss.sessions || []).length : 1;

    if (!isGate) {
      // Standard boss — +Demo increments demonstrationCount (Bronze/Silver/Gold); Seal awards mastery
      const rowsHTML = rows.length === 0
        ? `<tr><td colspan="5" style="text-align:center;padding:18px;font-size:13px;color:#6B7280;font-style:italic">No students with medal ready for seal</td></tr>`
        : rows.map(({ student, state }) => {
            const markKey = `${bossKey}_${student.id}`;
            const pending = STATE.judgmentHallMarks[markKey] || {};
            const pSel = pending.result === 'pass' ? ' jh-sel-pass' : '';
            const fSel = pending.result === 'fail' ? ' jh-sel-fail' : '';
            const demoCount = typeof state.demonstrationCount === 'number' ? state.demonstrationCount : null;
            const medalLevel = getMedalLevel(state);
            const demoDisplay = medalLevel
              ? `${MEDAL_EMOJI[medalLevel]} ${medalLevel.charAt(0).toUpperCase() + medalLevel.slice(1)} (${demoCount}/3)`
              : (demoCount !== null ? `${demoCount}/3 demos` : '—');
            const currentStatus = (() => {
              if (state.status === 'defeated')          return '<span class="jh-pill jh-pill-pass">⭐ Seal Awarded</span>';
              if (state.status === 'mastery_requested') return '<span class="jh-pill jh-pill-pending">🏅 Seal Requested</span>';
              return '<span class="jh-pill jh-pill-wound">🏅 Medal Earned</span>';
            })();
            const canAddDemo = (demoCount === null || demoCount < 3);
            return `<tr>
              <td style="font-size:13px;font-weight:700">${getCharName(student)} <span style="font-size:11px;font-weight:400;color:#9CA3AF">(${student.id})</span></td>
              <td><span class="jh-enc-tag">${state.encounterCount || '?'} / ${totalSessions}</span></td>
              <td>${currentStatus}</td>
              <td style="font-size:12px;color:#6B7280">${demoDisplay}</td>
              <td>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  ${canAddDemo ? `<button class="jh-demo-btn" data-jhd-sid="${student.id}" data-jhd-bk="${bossKey}" title="Record one verified demonstration">+1 Demo</button>` : '<span style="font-size:11px;color:#10B981;font-weight:700">Max demos</span>'}
                  <button class="jh-tog jh-tog-pass${pSel}" data-jhk="${markKey}" data-jhr="pass" ${state.status === 'defeated' ? 'disabled' : ''}>Award Seal</button>
                  <button class="jh-tog jh-tog-fail${fSel}" data-jhk="${markKey}" data-jhr="fail" ${state.status === 'defeated' ? 'disabled' : ''}>Not Yet</button>
                </div>
              </td>
            </tr>`;
          }).join('');
      return `<div class="jh-group">
        <div class="jh-group-head">
          <div>
            <div class="jh-group-name">${displayName}</div>
            <div class="jh-group-sub">${subLabel} · +Demo records a verified demonstration (Bronze→Silver→Gold); Seal awards mastery</div>
          </div>
        </div>
        <table class="jh-table">
          <thead><tr><th>Student</th><th>Encounters</th><th>Seal Status</th><th>Mastery Medal</th><th style="width:240px">Actions</th></tr></thead>
          <tbody>${rowsHTML}</tbody>
        </table>
      </div>`;
    }

    // Gate boss — pass = Trophy; fail = retry (up to 2 attempts) or no trophy
    const rowsHTML = rows.length === 0
      ? `<tr><td colspan="4" style="text-align:center;padding:18px;font-size:13px;color:#6B7280;font-style:italic">No students awaiting judgment</td></tr>`
      : rows.map(({ student, state }) => {
          const markKey = `${bossKey}_${student.id}`;
          const pending = STATE.judgmentHallMarks[markKey] || {};
          const pSel = pending.result === 'pass' ? ' jh-sel-pass' : '';
          const fSel = pending.result === 'fail' ? ' jh-sel-fail' : '';
          const attemptNum  = state.attemptCount || 1;
          const isLastChance = attemptNum >= 2;
          const attemptTag  = `<span class="jh-enc-tag" ${isLastChance ? 'style="background:#FEE2E2;color:#991B1B"' : ''}>Attempt ${attemptNum}${isLastChance ? ' (last)' : ''}</span>`;
          const currentStatus = (() => {
            if (pending.result === 'fail') return `<span class="jh-pill jh-pill-fail">${isLastChance ? 'No Trophy' : 'Retry'}</span>`;
            if (pending.result === 'pass') return '<span class="jh-pill jh-pill-pass">🏆 Trophy Earned</span>';
            return '<span class="jh-pill jh-pill-pending">Awaiting mark</span>';
          })();
          const excellenceCell = `<td>${
            pending.result === 'pass'
              ? (STATE.jhExcellenceAwarded[markKey]
                  ? `<span class="jh-exc-awarded">✓ Awarded</span>`
                  : `<button class="jh-exc-btn" data-jhk-exc="${markKey}" data-exc-sid="${student.id}">⭐ Excellence</button>`)
              : ''
          }</td>`;
          return `<tr>
            <td style="font-size:13px;font-weight:700">${getCharName(student)} <span style="font-size:11px;font-weight:400;color:#9CA3AF">(${student.id})</span></td>
            <td>${attemptTag}</td>
            <td>
              <div style="display:flex;gap:6px">
                <button class="jh-tog jh-tog-pass${pSel}" data-jhk="${markKey}" data-jhr="pass">Pass</button>
                <button class="jh-tog jh-tog-fail${fSel}" data-jhk="${markKey}" data-jhr="fail">Fail</button>
              </div>
            </td>
            <td>${currentStatus}</td>
            ${excellenceCell}
          </tr>`;
        }).join('');
    return `<div class="jh-group">
      <div class="jh-group-head">
        <div>
          <div class="jh-group-name">${displayName}</div>
          <div class="jh-group-sub">${subLabel}</div>
        </div>
        <button class="jh-bulk-pass" data-jh-bulk="${bossKey}">Mark all pass</button>
      </div>
      <table class="jh-table">
        <thead><tr><th>Student</th><th>Attempt</th><th style="width:180px">Result</th><th>Status</th><th>Excellence</th></tr></thead>
        <tbody>${rowsHTML}</tbody>
      </table>
    </div>`;
  };

  const groupsHTML = allGroups.map(renderBossGroup).join('');

  // Land selector
  const availableLands = LANDS.filter(l => l.standardBosses || l.gateBosses);
  const landSelHTML = availableLands.length > 1
    ? `<select id="jh-land-sel" style="border:1px solid #D1D5DB;border-radius:6px;padding:6px 10px;font-size:13px;background:#FFFFFF;color:#111827;cursor:pointer">
        ${availableLands.map(l => `<option value="${l.id}" ${l.id === selectedLandId ? 'selected' : ''}>${l.name}</option>`).join('')}
      </select>`
    : `<span style="font-size:12px;color:#9CA3AF">${land.name}</span>`;

  return `<div class="screen boss-roster-screen">
    <div class="boss-roster-wrap">
      <div class="brs-hdr">
        <button class="brs-back-btn" id="jh-back">← Dashboard</button>
        <div>
          <div style="font-size:20px;font-weight:900;color:#F3F4F6;letter-spacing:.5px">⚖️ Judgment Hall</div>
          <div style="font-size:12px;color:#9CA3AF;margin-top:2px">${land.name} — Medals, Seals &amp; Trophies</div>
        </div>
        <div style="display:flex;gap:10px;align-items:center">${landSelHTML}</div>
        <div style="display:flex;gap:10px">
          <div class="jh-chip"><span class="jh-chip-n">${totalMarked}</span> marked</div>
          <div class="jh-chip"><span class="jh-chip-n">${totalFailed}</span> failed</div>
          <div class="jh-chip"><span class="jh-chip-n">${totalPassed}</span> passed</div>
          <div class="jh-chip"><span class="jh-chip-n">${totalPending}</span> unreviewed</div>
        </div>
      </div>
      <div class="jh-legend">
        <span><span class="jh-swatch" style="background:#FCD34D"></span> Medal auto-awarded on final session; Award Seal here to upgrade to Mastery Seal</span>
        <span><span class="jh-swatch" style="background:#10B981"></span> Gate boss Pass = Trophy; Fail (2nd attempt) = no trophy awarded</span>
      </div>
      <div class="jh-groups">${groupsHTML}</div>
      <div class="jh-footer">
        <div style="font-size:12px;color:#6B7280">Unmarked rows keep their current status — nothing changes until you save.</div>
        <button class="brs-submit" id="jh-save" ${totalMarked === 0 ? 'disabled' : ''}>Save this week's marks</button>
      </div>
    </div>
    <style>
      .jh-group { background:#FFFFFF; border:1px solid #E5E7EB; border-radius:10px; margin-bottom:18px; overflow:hidden; box-shadow:0 1px 4px rgba(0,0,0,.06); }
      .jh-group-head { display:flex; justify-content:space-between; align-items:center; padding:14px 18px; background:#F9FAFB; border-bottom:1px solid #E5E7EB; }
      .jh-group-name { font-size:16px; font-weight:800; color:#111827; }
      .jh-group-sub  { font-size:11px; color:#6B7280; margin-top:3px; }
      .jh-bulk-pass  { font-size:12px; background:#FFFFFF; border:1px solid #D1D5DB; border-radius:6px; padding:6px 10px; cursor:pointer; color:#374151; }
      .jh-bulk-pass:hover { background:#F3F4F6; }
      .jh-table { width:100%; border-collapse:collapse; }
      .jh-table th { text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:#6B7280; font-weight:700; padding:8px 18px; border-bottom:1px solid #E5E7EB; }
      .jh-table td { padding:10px 18px; border-bottom:1px solid #F3F4F6; font-size:13px; vertical-align:middle; color:#111827; }
      .jh-table tr:last-child td { border-bottom:none; }
      .jh-enc-tag { font-size:11px; background:#F3F4F6; border-radius:5px; padding:2px 7px; color:#6B7280; }
      .jh-tog { border:1px solid #D1D5DB; background:#FFFFFF; border-radius:6px; padding:6px 12px; font-size:12px; cursor:pointer; color:#6B7280; }
      .jh-demo-btn { border:1px solid #7C3AED; background:#EDE9FE; border-radius:6px; padding:6px 10px; font-size:11px; font-weight:700; cursor:pointer; color:#5B21B6; }
      .jh-demo-btn:hover { background:#DDD6FE; }
      .jh-tog-pass.jh-sel-pass { background:#D1FAE5; border-color:#10B981; color:#065F46; font-weight:700; }
      .jh-tog-fail.jh-sel-fail { background:#FEE2E2; border-color:#EF4444; color:#991B1B; font-weight:700; }
      .jh-grade-check { display:flex; align-items:center; gap:6px; font-size:12px; color:#6B7280; cursor:pointer; }
      .jh-pill { font-size:11px; border-radius:999px; padding:3px 10px; display:inline-block; }
      .jh-pill-pending { background:#F3F4F6; color:#6B7280; }
      .jh-pill-pass    { background:#D1FAE5; color:#065F46; }
      .jh-pill-wound   { background:#FEF3C7; color:#92400E; }
      .jh-pill-fail    { background:#FEE2E2; color:#991B1B; }
      .jh-mastery-badge { display:inline-flex; align-items:center; gap:3px; font-size:11px; font-weight:800; color:#92400E; background:rgba(251,191,36,.18); border:1px solid rgba(245,158,11,.5); border-radius:6px; padding:3px 8px; margin-left:6px; letter-spacing:.02em; vertical-align:middle; }
      .jh-chip { background:#FFFFFF; border:1px solid #E5E7EB; border-radius:8px; padding:8px 14px; font-size:12px; color:#6B7280; }
      .jh-chip-n { font-size:18px; font-weight:800; color:#111827; display:block; }
      .jh-legend { display:flex; gap:18px; flex-wrap:wrap; font-size:12px; color:#6B7280; margin:0 0 20px; }
      .jh-legend span { display:flex; align-items:center; gap:5px; }
      .jh-swatch { width:10px; height:10px; border-radius:3px; display:inline-block; }
      .jh-groups { max-height:calc(100vh - 280px); overflow-y:auto; }
      .jh-footer { display:flex; justify-content:space-between; align-items:center; padding:16px 0 0; border-top:1px solid #E5E7EB; margin-top:4px; }
      .jh-exc-btn { font-size:12px; background:#FEF3C7; border:1px solid #D97706; border-radius:6px; padding:6px 12px; cursor:pointer; color:#92400E; font-weight:600; white-space:nowrap; }
      .jh-exc-btn:hover { background:#FDE68A; border-color:#B45309; }
      .jh-exc-awarded { font-size:12px; color:#059669; font-weight:700; white-space:nowrap; }
    </style>
  </div>`;
}

function renderFlagLog() {
  const periods = CLASS_DATA.periods || [];
  const allStudents = periods.flatMap(p => (p.students || []).map(s => ({ student: s, period: p })));

  const houseSet = new Set();
  allStudents.forEach(({ student }) => {
    const sOvH = getOverrides().students[String(student.id)] || {};
    const h = getStudentHouse(sOvH);
    if (h) houseSet.add(h);
  });
  const guilds = [...houseSet].sort();
  const selGuild = STATE.flagLogGuild || null;

  const formatAge = (sinceMs) => {
    if (!sinceMs) return '—';
    const diffMs = Date.now() - sinceMs;
    const diffDays = Math.floor(diffMs / 86400000);
    const diffHrs  = Math.floor(diffMs / 3600000);
    const diffMins = Math.floor(diffMs / 60000);
    if (diffDays >= 1) return `${diffDays}d ago`;
    if (diffHrs  >= 1) return `${diffHrs}h ago`;
    if (diffMins >= 1) return `${diffMins}m ago`;
    return 'just now';
  };

  const FLAG_TYPES = [
    { key:'mastery_trial', icon:'🏆', label:'Mastery Trial Requested', color:'#1D4ED8', bg:'#DBEAFE', hasActions:true },
    { key:'rushed',        icon:'⚡', label:'Rushed',                  color:'#92400E', bg:'#FEF3C7', hasClear:true },
    { key:'stuck',         icon:'🚩', label:'Stuck',                   color:'#991B1B', bg:'#FEE2E2', hasClear:true },
    { key:'failed_boss',   icon:'❌', label:'Failed Boss',              color:'#7F1D1D', bg:'#FEE2E2', hasClear:true },
    { key:'awaiting',      icon:'⏳', label:'Awaiting Judgment',        color:'#4C1D95', bg:'#EDE9FE' },
    { key:'help',          icon:'🤚', label:'Needs Help',               color:'#9A3412', bg:'#FFEDD5', hasClear:true },
  ];
  const FL_BOSS_NAMES = { duskmantle:'Duskmantle', mirrorkin:'Mirrorkin', seraphine:'Seraphine', keystone:'The Keystone' };

  const byType = {};
  FLAG_TYPES.forEach(ft => { byType[ft.key] = []; });

  allStudents.forEach(({ student, period }) => {
    const sid = String(student.id);
    const ov = _overrides[sid] || {};
    if (!ov.claimed) return; // Skip unclaimed/inactive accounts

    const sOvFl = getOverrides().students[String(student.id)] || {};
    const guild = getStudentHouse(sOvFl);
    if (selGuild && guild !== selGuild) return;
    const ts = ov.taskTimestamps || {};
    const completed = (ov.completedTiles || student.completedTiles || []).map(Number);
    const bossStatus = ov.bossStatus || {};

    // Rushed
    for (let i = 1; i < completed.length; i++) {
      const prev = ts[String(completed[i - 1])];
      const curr = ts[String(completed[i])];
      if (!prev?.completedAt || !curr?.completedAt) continue;
      const delta = (new Date(curr.completedAt).getTime() - new Date(prev.completedAt).getTime()) / 1000;
      if (delta >= 0 && delta < 300) {
        const rushedSince = new Date(curr.completedAt).getTime();
        const dismissedRushed = ov.flagDismissals?.rushed;
        if (dismissedRushed && dismissedRushed.context === String(rushedSince)) break;
        byType.rushed.push({ student, guild, tileLabel:`S${completed[i-1]} → S${completed[i]}`, since: rushedSince, dismissKey: String(rushedSince) });
        break;
      }
    }

    // Stuck — 2+ tiles behind Expected Tile
    if (calcHP(student) <= 6) {
      const dismissedStuck = ov.flagDismissals?.stuck;
      const pos = getLandPos(student);
      const dismissKey = String(pos.tile);
      if (!dismissedStuck || dismissedStuck.context !== dismissKey) {
        const hp = calcHP(student);
        const tilesBehind = Math.round((10 - hp) / 2);
        byType.stuck.push({ student, guild, tileLabel:`${tilesBehind} tile${tilesBehind !== 1 ? 's' : ''} behind Expected Tile`, since: 0, dismissKey });
      }
    }

    // Failed Boss
    const failedKeys = Object.entries(bossStatus).filter(([,v]) => v === 'retake').map(([k]) => k);
    if (failedKeys.length) {
      const dismissedBosses = ov.flagDismissals?.failed_boss || {};
      const activeFailed = failedKeys.filter(k => !dismissedBosses[k]);
      if (activeFailed.length) {
        byType.failed_boss.push({ student, guild, tileLabel: activeFailed.join(', '), since: 0, dismissKey: activeFailed.join(',') });
      }
    }

    // Awaiting Judgment
    const awaitKeys = Object.entries(bossStatus).filter(([,v]) => v === 'submitted').map(([k]) => k);
    if (awaitKeys.length) {
      byType.awaiting.push({ student, guild, tileLabel: awaitKeys.join(', '), since: 0 });
    }

    // Needs Help
    if (_helpflags[sid]) {
      const flaggedAt = _helpflags[sid].flaggedAt;
      const msg = _helpflags[sid].message;
      byType.help.push({ student, guild, tileLabel: msg ? `"${msg}"` : '—', since: flaggedAt ? new Date(flaggedAt).getTime() : 0 });
    }

    // Mastery Trial Requested
    const stdBossState = ov.standardBossState || {};
    const land = LANDS[0];
    if (land.standardBosses) {
      Object.entries(land.standardBosses).forEach(([bk, boss]) => {
        const bst = stdBossState[bk] || {};
        if (bst.status === 'mastery_requested') {
          byType.mastery_trial.push({
            student, guild,
            tileLabel: FL_BOSS_NAMES[bk] || bk,
            since: bst.requestedAt ? new Date(bst.requestedAt).getTime() : 0,
            bossKey: bk,
          });
        }
      });
    }
  });

  FLAG_TYPES.forEach(ft => {
    byType[ft.key].sort((a, b) => {
      if (!a.since && !b.since) return 0;
      if (!a.since) return 1;
      if (!b.since) return -1;
      return a.since - b.since;
    });
  });

  const totalFlags = FLAG_TYPES.reduce((n, ft) => n + byType[ft.key].length, 0);

  const guildTabs = [
    `<button class="fl-guild-tab${!selGuild ? ' active' : ''}" data-fl-guild="">All Houses</button>`,
    ...guilds.map(g => {
      const hd = getHouseData(g);
      const label = hd ? hd.name : g;
      return `<button class="fl-guild-tab${selGuild === g ? ' active' : ''}" data-fl-guild="${g}">${label}</button>`;
    }),
  ].join('');

  const cardsHTML = FLAG_TYPES.map(ft => {
    const rows = byType[ft.key];
    const isMastery = ft.hasActions;
    const isClearable = ft.hasClear;
    const colgroup = isMastery
      ? `<colgroup><col style="width:28%"><col style="width:18%"><col style="width:24%"><col style="width:12%"><col style="width:18%"></colgroup>`
      : isClearable
        ? `<colgroup><col style="width:28%"><col style="width:17%"><col style="width:32%"><col style="width:11%"><col style="width:12%"></colgroup>`
        : `<colgroup><col style="width:30%"><col style="width:20%"><col style="width:37%"><col style="width:13%"></colgroup>`;
    const theadCols = isMastery
      ? `<th>Student</th><th>House</th><th>Boss</th><th>Since</th><th>Action</th>`
      : isClearable
        ? `<th>Student</th><th>House</th><th>Tile / Note</th><th>Active For</th><th>Action</th>`
        : `<th>Student</th><th>House</th><th>Tile / Note</th><th>Active For</th>`;
    const emptyColspan = (isMastery || isClearable) ? 5 : 4;
    const rowsHTML = rows.length === 0
      ? `<tr><td colspan="${emptyColspan}" style="text-align:center;padding:18px;font-size:13px;color:#6B7280;font-style:italic">No active flags</td></tr>`
      : rows.map(row => {
          const { student, guild, tileLabel, since, bossKey, dismissKey } = row;
          const pending = STATE.clearFlagPending;
          const isPending = pending && pending.sid === String(student.id) && pending.flagKey === ft.key;
          const actionCell = isMastery
            ? `<td style="white-space:nowrap">
                <button class="fl-mastery-pass" data-fl-sid="${student.id}" data-fl-bk="${bossKey}" style="background:#10B981;color:#fff;border:none;border-radius:5px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;margin-right:4px">Pass</button>
                <button class="fl-mastery-fail" data-fl-sid="${student.id}" data-fl-bk="${bossKey}" style="background:#EF4444;color:#fff;border:none;border-radius:5px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer">Fail</button>
              </td>`
            : isClearable
              ? isPending
                ? `<td style="white-space:nowrap">
                    <button class="fl-clear-confirm" data-fl-sid="${student.id}" data-fl-fk="${ft.key}" data-fl-dk="${dismissKey||''}" style="background:#EF4444;color:#fff;border:none;border-radius:5px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer;margin-right:3px">Confirm</button>
                    <button class="fl-clear-cancel" style="background:#E5E7EB;color:#374151;border:none;border-radius:5px;padding:4px 7px;font-size:11px;font-weight:700;cursor:pointer">✕</button>
                  </td>`
                : `<td><button class="fl-clear-btn" data-fl-sid="${student.id}" data-fl-fk="${ft.key}" style="background:#F3F4F6;color:#6B7280;border:1px solid #D1D5DB;border-radius:5px;padding:3px 9px;font-size:11px;font-weight:700;cursor:pointer">Clear</button></td>`
              : '';
          return `<tr${isPending ? ' style="background:#FEF2F2"' : ''}>
            <td style="font-size:13px;font-weight:700">${getCharName(student)} <span style="font-size:11px;font-weight:400;color:#9CA3AF">(${student.id})</span></td>
            <td style="font-size:12px;color:#6B7280">${guild || '—'}</td>
            <td style="font-size:12px;color:#6B7280">${tileLabel}</td>
            <td style="font-size:12px;color:#9CA3AF;white-space:nowrap">${formatAge(since)}</td>
            ${(isMastery || isClearable) ? actionCell : ''}
          </tr>`;
        }).join('');
    const clearAllPending = STATE.clearAllFlagPending && STATE.clearAllFlagPending.flagKey === ft.key;
    const clearAllRowsJson = JSON.stringify(rows.map(r => ({ sid: String(r.student.id), dk: r.dismissKey || '' })));
    const clearAllBtn = isClearable && rows.length > 0
      ? (clearAllPending
        ? `<div class="fl-clearall-confirm-row">
             <span class="fl-clearall-confirm-lbl">Clear all ${rows.length} ${ft.label} flag${rows.length !== 1 ? 's' : ''}?</span>
             <button class="fl-clearall-confirm-btn" data-fl-clearall-fk="${ft.key}" data-fl-clearall-rows='${clearAllRowsJson}'>Yes, clear all</button>
             <button class="fl-clearall-cancel-btn">Cancel</button>
           </div>`
        : `<button class="fl-clearall-btn" data-fl-clearall="${ft.key}" data-fl-clearall-count="${rows.length}">🗑 Clear All (${rows.length})</button>`)
      : '';
    return `<div class="jh-group">
      <div class="jh-group-head">
        <div class="jh-group-name">${ft.icon} ${ft.label}</div>
        <div style="display:flex;align-items:center;gap:10px">
          ${clearAllBtn}
          <span class="fl-count-badge" style="background:${ft.bg};color:${ft.color}">${rows.length}</span>
        </div>
      </div>
      <table class="jh-table">
        ${colgroup}
        <thead><tr>${theadCols}</tr></thead>
        <tbody>${rowsHTML}</tbody>
      </table>
    </div>`;
  }).join('');

  return `<div class="screen boss-roster-screen">
    <div class="boss-roster-wrap">
      <div class="boss-roster-hdr">
        <button class="btn-back" id="fl-back">← Dashboard</button>
        <div>
          <div style="font-size:20px;font-weight:900;color:#F3F4F6;letter-spacing:.5px">🚨 Flag Log</div>
          <div style="font-size:12px;color:#9CA3AF;margin-top:2px">All active student flags — Clear to dismiss</div>
        </div>
        <div class="jh-chip"><span class="jh-chip-n">${totalFlags}</span> active flags</div>
      </div>
      <div class="fl-guild-tabs">${guildTabs}</div>
      <div class="jh-groups">${cardsHTML}</div>
    </div>
    <style>
      .fl-guild-tabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:18px; }
      .fl-guild-tab { font-size:12px; background:#FFFFFF; border:1px solid #D1D5DB; border-radius:6px; padding:6px 12px; cursor:pointer; color:#374151; }
      .fl-guild-tab:hover { background:#F3F4F6; }
      .fl-guild-tab.active { background:#111827; border-color:#111827; color:#F9FAFB; font-weight:700; }
      .fl-count-badge { font-size:13px; font-weight:800; border-radius:999px; padding:4px 12px; min-width:28px; text-align:center; display:inline-block; }
      .jh-group { background:#FFFFFF; border:1px solid #E5E7EB; border-radius:10px; margin-bottom:18px; overflow:hidden; box-shadow:0 1px 4px rgba(0,0,0,.06); }
      .jh-group-head { display:flex; justify-content:space-between; align-items:center; padding:14px 18px; background:#F9FAFB; border-bottom:1px solid #E5E7EB; }
      .jh-group-name { font-size:16px; font-weight:800; color:#111827; }
      .jh-table { width:100%; border-collapse:collapse; }
      .jh-table th { text-align:left; font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:#6B7280; font-weight:700; padding:8px 18px; border-bottom:1px solid #E5E7EB; }
      .jh-table td { padding:10px 18px; border-bottom:1px solid #F3F4F6; font-size:13px; vertical-align:middle; color:#111827; }
      .jh-table tr:last-child td { border-bottom:none; }
      .jh-chip { background:#FFFFFF; border:1px solid #E5E7EB; border-radius:8px; padding:8px 14px; font-size:12px; color:#6B7280; }
      .jh-chip-n { font-size:18px; font-weight:800; color:#111827; display:block; }
      .jh-groups { max-height:calc(100vh - 280px); overflow-y:auto; }
      .fl-clearall-btn { font-size:11px; font-weight:800; color:#B91C1C; background:rgba(220,38,38,.07); border:1.5px solid rgba(220,38,38,.25); border-radius:6px; padding:4px 10px; cursor:pointer; transition:background .12s; white-space:nowrap; }
      .fl-clearall-btn:hover { background:rgba(220,38,38,.14); border-color:rgba(220,38,38,.45); }
      .fl-clearall-confirm-row { display:flex; align-items:center; gap:8px; background:#FEF2F2; border:1.5px solid rgba(220,38,38,.3); border-radius:7px; padding:6px 10px; }
      .fl-clearall-confirm-lbl { font-size:12px; font-weight:700; color:#7F1D1D; white-space:nowrap; }
      .fl-clearall-confirm-btn { font-size:11px; font-weight:800; background:#EF4444; color:#fff; border:none; border-radius:5px; padding:4px 10px; cursor:pointer; white-space:nowrap; }
      .fl-clearall-cancel-btn { font-size:11px; font-weight:700; background:#E5E7EB; color:#374151; border:none; border-radius:5px; padding:4px 8px; cursor:pointer; }
    </style>
  </div>`;
}

function renderBossRoster() {
  const periods = CLASS_DATA.periods || [];

  // Build boss options from all LANDS
  const GATE_NAMES = { abysmara:'Abysmara', feraxis:'Feraxis' };
  const bossOptions = LANDS.flatMap(land => [
    // Gate bosses (live on lesson tiles, tracked via gateBosses config)
    ...Object.entries(land.gateBosses || {}).map(([bk, gb]) => ({
      key: `${land.id}_${gb.session}`,
      label: `${land.name} — ${GATE_NAMES[bk] || bk} (Gate Boss)`,
      landId: land.id, tileId: gb.session, bossName: GATE_NAMES[bk] || bk, isWriting: false,
    })),
    // Master boss (dungeon tile)
    ...land.tiles
      .filter(t => t.type === 'boss' || t.type === 'dungeon')
      .map(t => ({
        key: `${land.id}_${t.id}`,
        label: `${land.name} — ${t.name}${t.skill ? ' (' + t.skill + ')' : ''}`,
        landId: land.id, tileId: t.id, bossName: t.name, isWriting: false,
      })),
    // Writing events
    ...land.tiles
      .filter(t => t.type === 'event')
      .map(t => ({
        key: `event_${land.id}`,
        label: `${land.name} — ${t.name} (Writing)`,
        landId: land.id, tileId: t.id, bossName: t.name, isWriting: true,
      })),
  ]);

  // Initialize bossRosterKey if null
  if (!STATE.bossRosterKey && bossOptions.length) {
    STATE.bossRosterKey = bossOptions[0].key;
  }
  const currentKey = STATE.bossRosterKey || (bossOptions[0] && bossOptions[0].key) || '';
  const currentOpt = bossOptions.find(o => o.key === currentKey);
  const tileId = currentOpt ? currentOpt.tileId : null;

  // Period tabs: -1 = All, 0..n-1 = specific
  const pidx = STATE.bossRosterPeriodIdx;
  const periodTabsHTML = [
    `<button class="period-tab ${pidx === -1 ? 'active' : ''}" data-brs-pi="-1">All</button>`,
    ...periods.map((p, i) =>
      `<button class="period-tab ${pidx === i ? 'active' : ''}" data-brs-pi="${i}">${p.periodName}</button>`)
  ].join('');

  // Collect students for current period selection
  let studentRows = [];
  const showPeriodCol = pidx === -1 && periods.length > 1;
  const displayPeriods = pidx === -1 ? periods : [periods[pidx]].filter(Boolean);

  displayPeriods.forEach(period => {
    (period.students || []).forEach(student => {
      const m = getMergedStudent(student);
      const pos = getLandPos(student);
      const status = getBossStatus(student, currentKey);
      const confirmed = status === 'confirmed' || (tileId && (pos.completed || []).includes(tileId));
      const pendingMark = STATE.bossRosterMarks[student.id];

      // Avatar snippet
      const savedClass = (() => { const r = student.avatarClass || student.character || ''; return r === 'fairy' ? 'elf' : r; })();
      const savedStyle = student.avatarStyle || student.variant || '';
      const savedTone  = student.avatarSkinTone || student.skinTone || '';
      const savedGender = student.avatarGender || 'female';
      const avatarFile  = student.avatar || 'avatar_blankchibi.png';
      const avatarUrl   = savedClass && savedStyle && savedTone
        ? `/avatars/${buildAvatarFile(savedGender, savedClass, savedStyle, savedTone)}`
        : `/avatars/${avatarFile}`;

      const statusLabel = confirmed ? 'confirmed' : status;
      const statusText  = confirmed ? '✓ Confirmed' : status === 'not_attempted' ? 'Not Attempted' : status.charAt(0).toUpperCase() + status.slice(1);
      const statusCls   = confirmed ? 'confirmed' : status.replace('_', '-');

      let buttonsHTML;
      if (confirmed) {
        buttonsHTML = `<span style="color:#9CA3AF;font-size:12px">—</span>`;
      } else if (currentOpt && currentOpt.isWriting) {
        if (status === 'submitted') {
          const aSel = pendingMark === 'approved'  ? ' brs-selected' : '';
          const vSel = pendingMark === 'revision'  ? ' brs-selected' : '';
          buttonsHTML = `
            <button class="brs-btn brs-btn-defeated${aSel}" data-brs-sid="${student.id}" data-brs-mark="approved">✅ Approve</button>
            <button class="brs-btn brs-btn-retake${vSel}" data-brs-sid="${student.id}" data-brs-mark="revision">📝 Needs Revision</button>`;
        } else {
          buttonsHTML = `<span style="color:#9CA3AF;font-size:12px;font-style:italic">${status === 'not_attempted' ? 'Not submitted' : status}</span>`;
        }
      } else {
        const dSel = pendingMark === 'defeated' ? ' brs-selected' : '';
        const rSel = pendingMark === 'retake'   ? ' brs-selected' : '';
        buttonsHTML = `
          <button class="brs-btn brs-btn-defeated${dSel}" data-brs-sid="${student.id}" data-brs-mark="defeated">✅ Defeated</button>
          <button class="brs-btn brs-btn-retake${rSel}" data-brs-sid="${student.id}" data-brs-mark="retake">↩ Retake</button>`;
      }

      studentRows.push(`
        <tr>
          ${showPeriodCol ? `<td style="font-size:11px;color:#6B7280">${period.periodName}</td>` : ''}
          <td>
            <div style="display:flex;align-items:center;gap:8px">
              <img src="${avatarUrl}" width="24" height="24" style="border-radius:50%;object-fit:cover" onerror="this.style.display='none'"/>
              <span style="font-weight:700">${getCharName(student)}</span>
            </div>
          </td>
          <td><span class="brs-status ${statusCls}">${statusText}</span></td>
          <td>
            <div style="display:flex;gap:8px;align-items:center">
              ${buttonsHTML}
            </div>
          </td>
        </tr>`);
    });
  });

  // Build boss dropdown with optgroups per land
  const dropdownHTML = `<select class="boss-roster-sel" id="boss-roster-sel">` +
    LANDS.map(land => {
      const landBosses = bossOptions.filter(o => o.landId === land.id);
      if (!landBosses.length) return '';
      return `<optgroup label="${land.name}">` +
        landBosses.map(o => `<option value="${o.key}" ${o.key === currentKey ? 'selected' : ''}>${o.label}</option>`).join('') +
        `</optgroup>`;
    }).join('') +
    `</select>`;

  const changedCount = Object.values(STATE.bossRosterMarks).filter(v => v !== null && v !== undefined).length;

  return `
  <div class="screen boss-roster-screen">
    <div class="boss-roster-wrap">
      <div class="boss-roster-hdr">
        <button class="btn-back" id="brs-back">← Dashboard</button>
        <span class="boss-roster-title">⚔️ Boss Roster</span>
      </div>
      <div class="period-tabs">${periodTabsHTML}</div>
      ${dropdownHTML}
      <table class="boss-roster-table">
        <thead>
          <tr>
            ${showPeriodCol ? '<th>Period</th>' : ''}
            <th>Student</th>
            <th>Status</th>
            <th>Mark</th>
          </tr>
        </thead>
        <tbody>
          ${studentRows.join('') || '<tr><td colspan="4" style="text-align:center;color:#9CA3AF;padding:20px">No students found.</td></tr>'}
        </tbody>
      </table>
      <button class="boss-roster-submit" id="brs-submit" ${!changedCount ? 'disabled' : ''}>
        💾 Submit Results (${changedCount} change${changedCount !== 1 ? 's' : ''})
      </button>
    </div>
  </div>`;
}

/* ─── ACHIEVEMENTS SCREEN ─── */
function renderAchievements() {
  const s = getMergedStudent(STATE.student);
  const ov = _overrides[String(s.id)] || {};
  const stdBossStateMap = ov.standardBossState || {};
  const gateBossStateMap = ov.gateBossState || {};
  const bossStatusMap = ov.bossStatus || {};
  const studentLand = getLandPos(STATE.student).land || 1;
  const tab = STATE.achievementsTab || 'medals';

  const trophyLands = LANDS.filter(l => l.id <= studentLand && (l.standardBosses || l.gateBosses));

  // ── Mastery Medals tab ────────────────────────────────────────────────
  const medalsHTML = trophyLands.map(tl => {
    const stdBosses = tl.standardBosses || {};
    if (!Object.keys(stdBosses).length) return '';
    const cells = Object.entries(stdBosses).map(([bk, boss]) => {
      const st = stdBossStateMap[bk] || {};
      const medalEarned = !!(st.medalAwarded || ['mastery_available','mastery_requested','defeated'].includes(st.status));
      const sealEarned  = st.status === 'defeated';
      const medalLevel  = getMedalLevel(st);
      const bkTitle     = bk.charAt(0).toUpperCase() + bk.slice(1);
      const imgSrc      = `/trophies/trophy_${bk}.jpeg`;

      let medalBadge = '';
      if (medalLevel) {
        const colors = { gold:'#F59E0B', silver:'#9CA3AF', bronze:'#92400E' };
        const labels = { gold:'Gold', silver:'Silver', bronze:'Bronze' };
        medalBadge = `<div class="ach-medal-badge" style="background:${colors[medalLevel]}22;color:${colors[medalLevel]};border:1px solid ${colors[medalLevel]}66">${MEDAL_EMOJI[medalLevel]} ${labels[medalLevel]}</div>`;
      } else if (medalEarned) {
        medalBadge = `<div class="ach-medal-badge" style="background:#FEF3C7;color:#92400E;border:1px solid #FCD34D">🏅 Medal</div>`;
      }

      const locked = !medalEarned;
      return `<div class="ach-cell ${locked ? 'ach-locked' : 'ach-unlocked'}">
        <div class="ach-img-wrap">
          <img src="${imgSrc}" class="trophy-img" alt="${bkTitle}" onerror="this.style.display='none'"/>
          ${locked ? '<div class="trophy-lock">🔒</div>' : ''}
          ${sealEarned ? '<div class="trophy-seal-badge" title="Mastery Seal">⭐</div>' : ''}
        </div>
        <div class="ach-name">${bkTitle}</div>
        ${boss.standard ? `<div class="trophy-std-tag">${boss.standard}</div>` : ''}
        ${medalBadge}
      </div>`;
    }).join('');
    return `<div class="trophy-land-section">
      <div class="trophy-land-label">${tl.name}</div>
      <div class="trophy-grid">${cells}</div>
    </div>`;
  }).join('') || `<p style="color:#9CA3AF;text-align:center;padding:24px">No standard bosses in lands you've visited yet.</p>`;

  // ── Gatekeeper Trophies tab ───────────────────────────────────────────
  const trophiesHTML = trophyLands.map(tl => {
    const gateBosses = tl.gateBosses || {};
    const dungeonTile = tl.tiles && tl.tiles.find(t => t.type === 'dungeon');
    const gateCells = Object.entries(gateBosses).map(([bk, boss]) => {
      const gst = gateBossStateMap[bk] || {};
      const earned = !!(gst.trophyEarned);
      const noTrophy = gst.status === 'no_trophy';
      const firstTry = !!(gst.firstTryPass);
      const bkTitle = bk.charAt(0).toUpperCase() + bk.slice(1);
      const imgSrc = `/trophies/trophy_${bk}.jpeg`;
      return `<div class="ach-cell ${earned ? 'ach-unlocked' : 'ach-locked'}">
        <div class="ach-img-wrap">
          <img src="${imgSrc}" class="trophy-img" alt="${bkTitle}" onerror="this.style.display='none'"/>
          ${!earned ? `<div class="trophy-lock">${noTrophy ? '✗' : '🔒'}</div>` : ''}
          ${earned && firstTry ? '<div class="trophy-seal-badge" style="background:rgba(251,191,36,.9);color:#1f2937">★</div>' : ''}
        </div>
        <div class="ach-name">${bkTitle}</div>
        <div class="trophy-std-tag">Gate Trophy</div>
      </div>`;
    }).join('');
    const dungeonCell = dungeonTile ? (() => {
      const dKey = `${tl.id}_${dungeonTile.id}`;
      const earned = bossStatusMap[dKey] === 'confirmed';
      const imgSrc = `/trophies/trophy_final_${tl.id}.png`;
      return `<div class="ach-cell ${earned ? 'ach-unlocked' : 'ach-locked'}">
        <div class="ach-img-wrap">
          <img src="${imgSrc}" class="trophy-img" alt="${dungeonTile.name||'Final Boss'}" onerror="this.style.display='none'"/>
          ${!earned ? '<div class="trophy-lock">🔒</div>' : ''}
        </div>
        <div class="ach-name">${dungeonTile.name || 'Final Boss'}</div>
        <div class="trophy-std-tag">Final Prize</div>
      </div>`;
    })() : '';
    if (!gateCells && !dungeonCell) return '';
    return `<div class="trophy-land-section">
      <div class="trophy-land-label">${tl.name}</div>
      <div class="trophy-grid">${gateCells}${dungeonCell}</div>
    </div>`;
  }).join('') || `<p style="color:#9CA3AF;text-align:center;padding:24px">No gatekeeper trophies in lands you've visited yet.</p>`;

  return `<div class="screen hub-screen">
    ${starsHTML()}
    <div class="hub-wrap">
      <div class="hub-header enter">
        <button class="btn-back" id="ach-back-btn">← Back to Hub</button>
        <div class="hub-badge">🏆 Achievements</div>
      </div>
      <div class="ach-screen-wrap enter" style="animation-delay:.05s">
        <div class="ach-tabs">
          <button class="ach-tab${tab==='medals'?' ach-tab-active':''}" data-ach-tab="medals">🏅 Mastery Medals</button>
          <button class="ach-tab${tab==='trophies'?' ach-tab-active':''}" data-ach-tab="trophies">🏆 Gatekeeper Trophies</button>
        </div>
        <div class="ach-body">
          ${tab === 'medals' ? medalsHTML : trophiesHTML}
        </div>
      </div>
    </div>
    <style>
      .ach-screen-wrap { background:rgba(18,10,40,.86); border:1.5px solid rgba(182,160,228,.35); border-radius:16px; padding:20px; }
      .ach-tabs { display:flex; gap:10px; margin-bottom:20px; }
      .ach-tab { flex:1 1 0; min-height:48px; border-radius:12px; padding:8px 14px; cursor:pointer; font-size:15px; font-weight:800; font-family:inherit;
                 background:#EAE3FF; border:2px solid #B6A0E4; color:#352255; box-shadow:0 2px 8px rgba(20,10,40,.22); transition:background-color .15s; }
      .ach-tab:hover { background:#F3EEFF; }
      .ach-tab.ach-tab-active { background:#F8D477; border-color:#DCA83C; color:#251442; }
      .ach-tab:focus-visible { outline:3px solid #fff; outline-offset:3px; }
      .ach-body .trophy-land-label { color:#F8D477; }
      .ach-cell { background:#241A45; border:1.5px solid rgba(182,160,228,.35); border-radius:12px; padding:12px 8px; display:flex; flex-direction:column; align-items:center; gap:6px; text-align:center; }
      .ach-cell.ach-unlocked { border-color:#DCA83C; background:#2E2350; }
      /* Locked: dim only the picture, keep the name and standard readable */
      .ach-cell.ach-locked .trophy-img { opacity:.35; filter:grayscale(1); }
      .ach-cell.ach-locked .ach-name { color:#CFC6EE; }
      .ach-cell .trophy-std-tag { color:#F8D477; opacity:1; }
      .ach-cell.ach-locked .trophy-std-tag { color:#B6A0E4; }
      .ach-img-wrap { position:relative; width:80px; height:80px; border-radius:8px; background:rgba(255,255,255,.06); }
      .ach-img-wrap .trophy-img { width:80px; height:80px; border-radius:8px; object-fit:cover; }
      .ach-name { font-size:13px; font-weight:800; color:#FFFFFF; }
      .ach-medal-badge { font-size:11px; border-radius:999px; padding:2px 10px; font-weight:700; }
      @media (prefers-reduced-motion: reduce) { .ach-tab { transition:none; } }
    </style>
  </div>`;
}

/* ─── HERO'S JOURNEY SCREEN ─── */
function heroAvatarSrc(student) {
  const m = getMergedStudent(student);
  return `/avatars/${m.avatar || 'avatar_blankchibi.png'}`;
}
function renderRewardParts(parts, opts = {}) {
  return parts.map(p => `<li class="hj-part hj-part-${p.type}"><span class="hj-part-ico" aria-hidden="true">${partIcon(p)}</span><span>${partLabel(p)}${
    p.type === 'autoFrame' ? ' <em class="hj-part-note">(unlocks automatically)</em>' :
    p.type === 'ability' ? ' <em class="hj-part-note">(passive)</em>' :
    p.type === 'future' ? ' <em class="hj-part-note">(future phase)</em>' :
    (p.type === 'collectible' && opts.collectibleOwned) ? ` <em class="hj-part-note">(you own it already → ${COLLECTIBLE_OWNED_GOLD} Gold)</em>` : ''}</span></li>`).join('');
}
function renderHerosJourney() {
  const student = STATE.student;
  const m = getMergedStudent(student);
  const level = getStudentLevel(student);
  const xp = m.xp || 0, xpNext = m.xpNext || XP_PER_LEVEL;
  const pct = Math.max(0, Math.min(100, Math.round(xp / xpNext * 100)));
  const claims = getLevelRewardClaims(student);
  const live = rewardClaimsEnabled();
  const ready = claimableLevels(level, claims);
  const cls = CLS_LABEL[clsKey(student, m)] || 'Adventurer';
  const nextMs = nextMilestoneLevel(level);
  const collectibleOwned = previewCollectible(student, 'common').allOwned;

  const cards = trackLevels(level).map(L => {
    const st = levelStatus(L, level, claims);
    const parts = rewardsForLevel(L);
    const rec = claims[String(L)] || {};
    const chip =
      st === 'locked'  ? `<span class="hj-chip hj-chip-locked">🔒 Reach Level ${L}</span>` :
      st === 'auto'    ? `<span class="hj-chip hj-chip-auto">✓ Unlocked</span>` :
      st === 'claimed' ? `<span class="hj-chip hj-chip-claimed">✓ Claimed</span>` :
      live             ? `<button class="hj-claim-btn" data-claim-level="${L}">🎁 Claim reward</button>` :
                         `<span class="hj-chip hj-chip-earned">✨ Earned — claiming opens soon</span>`;
    const got = st === 'claimed' && Array.isArray(rec.results) && rec.results.length
      ? `<div class="hj-got">You got: ${rec.results.map(r => r.label).join(' · ')}</div>` : '';
    return `<div class="hj-card hj-${st}${isMilestone(L) ? ' hj-milestone' : isAbilityLevel(L) ? ' hj-abilitylvl' : ''}${L === level + 1 ? ' hj-next-card' : ''}" data-level="${L}">
      <div class="hj-card-hdr"><span class="hj-lvl">Lv ${L}</span>${isMilestone(L) ? '<span class="hj-tag">★ Milestone</span>' : isAbilityLevel(L) ? '<span class="hj-tag hj-tag-ab">✨ Ability</span>' : ''}</div>
      <ul class="hj-parts">${renderRewardParts(parts, { collectibleOwned: st !== 'claimed' && collectibleOwned })}</ul>
      ${got}
      <div class="hj-card-foot">${chip}</div>
    </div>`;
  }).join('');

  const abilities = CHARACTER_ABILITIES.map(a => {
    const st = abilityStatus(a, level);
    return `<li class="hj-ab hj-ab-${st}">
      <span class="hj-ab-ico" aria-hidden="true">${a.icon}</span>
      <div class="hj-ab-body"><div class="hj-ab-name">${a.name} <span class="hj-ab-lvl">Lv ${a.level}</span></div>
        <div class="hj-ab-desc">${a.desc}</div></div>
      <span class="hj-ab-status">${st === 'locked' ? `🔒 Reach Level ${a.level}` : st === 'active' ? '✅ Active' : '✓ Unlocked · ⏳ Coming soon'}</span>
    </li>`;
  }).join('');

  const reveal = STATE.hjReveal ? `<div class="hj-reveal-overlay" id="hj-reveal-overlay" role="dialog" aria-modal="true">
      <div class="hj-reveal">
        <div class="hj-reveal-title">🎁 Level ${STATE.hjReveal.level} Reward!</div>
        <ul class="hj-reveal-list">${STATE.hjReveal.results.map(r => `<li>${r.label}</li>`).join('')}</ul>
        ${STATE.hjReveal.results.some(r => r.type === 'title') ? '<p class="hj-reveal-note">New titles appear in ✨ Customize → 👑 Title.</p>' : ''}
        ${STATE.hjReveal.results.some(r => r.type === 'frame') ? '<p class="hj-reveal-note">New frames appear in My Items → Frames.</p>' : ''}
        <button class="today-go-btn" id="hj-reveal-ok">Awesome!</button>
      </div>
    </div>` : '';

  return `<div class="screen hub-screen hj-screen">
    ${starsHTML()}
    <div class="hj-wrap">
      <div class="hj-top">
        <button class="btn-back" id="hj-back">← Back to Hub</button>
        <h1 class="hj-title">⚔️ Hero's Journey</h1>
      </div>
      <section class="hj-hero">
        <img class="hj-avatar" src="${heroAvatarSrc(student)}" alt="${getCharName(student)}" width="96" height="96" onerror="this.src='/avatars/avatar_blankchibi.png'"/>
        <div class="hj-hero-info">
          <div class="hj-name">${getCharName(student)}</div>
          <div class="hj-class">${cls} · <b>Level ${level}</b></div>
          <div class="hj-xp-track" role="progressbar" aria-valuemin="0" aria-valuemax="${xpNext}" aria-valuenow="${xp}" aria-label="XP toward next level"><div class="hj-xp-fill" style="width:${pct}%"></div></div>
          <div class="hj-xp-lbl">${xp} / ${xpNext} XP · ${Math.max(0, xpNext - xp)} XP to Level ${level + 1}</div>
        </div>
        <div class="hj-next-ms">
          <div class="hj-next-ms-lbl">Next milestone</div>
          <div class="hj-next-ms-lvl">Level ${nextMs}</div>
          <div class="hj-next-ms-what">${rewardsForLevel(nextMs).filter(p => p.type !== 'autoFrame').map(p => `${partIcon(p)} ${partLabel(p)}`).join('<br>')}</div>
        </div>
      </section>
      ${!live ? `<div class="hj-notice">🔒 The Realm's guardians are still sealing the treasure vault. Every reward you've earned is saved here — claiming opens soon!${ready.length ? ` <b>${ready.length} reward${ready.length !== 1 ? 's' : ''} waiting for you.</b>` : ''}</div>`
              : ready.length ? `<div class="hj-notice hj-notice-ready">🎁 You have <b>${ready.length}</b> reward${ready.length !== 1 ? 's' : ''} ready to claim!</div>` : ''}
      <h2 class="hj-h2">🗺️ Reward Track</h2>
      <div class="hj-track">${cards}</div>
      <h2 class="hj-h2">✨ Character Abilities</h2>
      <p class="hj-sub">Abilities unlock as you level up and work automatically — nothing to equip.</p>
      <ul class="hj-abilities">${abilities}</ul>
    </div>
    ${reveal}
  </div>`;
}
// Compact hub panel: level, next reward, ready indicator, button.
function renderHubJourneyStrip(student) {
  const level = getStudentLevel(student);
  const ready = claimableLevels(level, getLevelRewardClaims(student)).length;
  const next = nextRewardLevel(level);
  const nextParts = rewardsForLevel(next).filter(p => p.type !== 'autoFrame');
  return `<div class="hj-hub">
    <div class="hj-hub-lvl">⭐ Level ${level}</div>
    <div class="hj-hub-next">Next at Lv ${next}: ${nextParts.map(p => `${partIcon(p)} ${partLabel(p)}`).join(', ')}</div>
    <button class="hj-hub-btn" id="open-hj-btn">⚔️ Hero's Journey${ready ? `<span class="hj-badge">${ready} ${rewardClaimsEnabled() ? 'ready' : 'waiting'}</span>` : ''}</button>
  </div>`;
}
// LEVEL UP! celebration — shown once per new level (persisted in levelCelebratedThrough).
function renderLevelUpOverlay() {
  const student = STATE.student;
  if (!student || !['hub', 'quest-map'].includes(STATE.screen)) return '';
  ensureCelebrationMarker(student);
  if (STATE.sg0GuildReveal || STATE.helpModalOpen || STATE.customizeOpen || STATE.sideQuestModalOpen || STATE.npcOpen) return '';
  const levels = pendingCelebrationLevels(student);
  if (!levels.length) return '';
  const top = levels[levels.length - 1];
  const big = levels.some(L => L % 5 === 0);
  const rows = levels.map(L => {
    const parts = rewardsForLevel(L);
    return `<li class="lu-row${L % 5 === 0 ? ' lu-row-ms' : ''}"><span class="lu-row-lvl">Lv ${L}</span><span>${parts.map(p => `${partIcon(p)} ${partLabel(p)}`).join(' · ')}</span></li>`;
  }).join('');
  return `<div class="lu-overlay" id="lu-overlay" role="dialog" aria-modal="true" aria-label="Level up">
    <div class="lu-card${big ? ' lu-milestone' : ''}">
      <div class="lu-rays" aria-hidden="true"></div>
      ${big ? `<div class="lu-ribbon">${levels.some(L => L % 10 === 0) ? '★ MAJOR MILESTONE ★' : '✨ NEW ABILITY ✨'}</div>` : ''}
      <img class="lu-avatar" src="${heroAvatarSrc(student)}" alt="" width="104" height="104" onerror="this.src='/avatars/avatar_blankchibi.png'"/>
      <div class="lu-name">${getCharName(student)}</div>
      <div class="lu-head">LEVEL UP!</div>
      <div class="lu-level">${levels.length > 1 ? `Level ${levels[0] - 1} → ` : ''}Level ${top}</div>
      <ul class="lu-rows">${rows}</ul>
      <p class="lu-hint">${rewardClaimsEnabled() ? 'Claim your rewards in Hero\'s Journey.' : 'Your rewards are saved in Hero\'s Journey.'}</p>
      <div class="lu-btns">
        <button class="today-map-btn" id="lu-journey">⚔️ Hero's Journey</button>
        <button class="today-go-btn" id="lu-continue">Continue</button>
      </div>
    </div>
  </div>`;
}
function bindLevelUpOverlay() {
  const $ = id => document.getElementById(id);
  const done = () => {
    const st = STATE.student; if (!st) return;
    saveStudentOverride(st.id, { levelCelebratedThrough: getStudentLevel(st) });
  };
  $("lu-continue") && $("lu-continue").addEventListener("click", () => { done(); mount(); });
  $("lu-journey") && $("lu-journey").addEventListener("click", () => { done(); STATE.screen = "heros-journey"; STATE.hjReveal = null; mount(); window.scrollTo(0, 0); });
}

/* ─── MOUNT & EVENTS ─── */
function mount() {
  // A Quest Chest card belongs to one student: close it if that student signed out (the chest stays saved).
  document.querySelectorAll('.qc-overlay').forEach(o => { if (!STATE.student || String(STATE.student.id) !== o.dataset.sid) o.remove(); });
  const root = document.getElementById("root");
  if (STATE.screen === "loading") { root.innerHTML = renderLoading(); return; }
  if (STATE.screen === "error")   { root.innerHTML = renderError(STATE.errorMsg || "Could not load classData.json"); return; }
  if (STATE.screen === "code")           root.innerHTML = renderCode();
  if (STATE.screen === "grid")           root.innerHTML = renderGrid();
  if (STATE.screen === "pin")            root.innerHTML = renderPin();
  if (STATE.screen === "set-pin")        root.innerHTML = renderSetPin();
  if (STATE.screen === "naming")         root.innerHTML = renderNaming();
  if (STATE.screen === "hub")            root.innerHTML = renderHub();
  if (STATE.screen === "achievements")   root.innerHTML = renderAchievements();
  if (STATE.screen === "heros-journey")  root.innerHTML = renderHerosJourney();
  if (STATE.screen === "teacher-login")  root.innerHTML = renderTeacherLogin();
  if (STATE.screen === "teacher-dash")   root.innerHTML = renderTeacherDashboard();
  if (STATE.screen === "teacher-edit")   root.innerHTML = renderTeacherEdit();
  if (STATE.screen === "quest-map")      root.innerHTML = renderQuestMap();
  if (STATE.screen === "arrival-screen") root.innerHTML = renderArrivalScreen();
  if (STATE.screen === "travel-screen")  root.innerHTML = renderTravelScreen();
  if (STATE.screen === "boss-screen")   root.innerHTML = renderBossScreen();
  if (STATE.screen === "writing-transport") root.innerHTML = renderWritingTransport();
  if (STATE.screen === "sanctum-map")    root.innerHTML = renderSanctumMap();
  if (STATE.screen === "land-travel")    root.innerHTML = renderLandTravelScreen();
  if (STATE.screen === "realm-complete") root.innerHTML = renderRealmComplete();
  if (STATE.screen === "lesson-stop")   root.innerHTML = renderLessonStop();
  if (STATE.screen === "writing-event")  root.innerHTML = renderWritingEvent();
  if (STATE.screen === "teacher-tile")   root.innerHTML = renderTeacherTileView();
  if (STATE.screen === "welcome-splash") root.innerHTML = renderWelcomeSplash();
  if (STATE.screen === "board-view")     root.innerHTML = renderBoardView();
  if (STATE.screen === "teacher-student-map") root.innerHTML = renderTeacherStudentMap();
  if (STATE.screen === "teacher-boss-roster")  root.innerHTML = renderBossRoster();
  if (STATE.screen === "teacher-judgment-hall") root.innerHTML = renderJudgmentHall();
  if (STATE.screen === "teacher-flag-log") root.innerHTML = renderFlagLog();
  if (STATE.screen === "teacher-content-links") root.innerHTML = renderTeacherContentLinks();
  if (STATE.screen === "teacher-lesson-schedule") root.innerHTML = renderTeacherLessonSchedule();

  // No scroll needed for land map (fits on screen)

  // Animate stat bars after paint
  if (STATE.screen === "hub") {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelectorAll(".stat-fill[data-w]").forEach(el => el.style.width = el.dataset.w + "%");
      document.querySelectorAll(".xp-fill[data-w]").forEach(el => el.style.width = el.dataset.w + "%");
    }));
  }

  bindEvents();
}

function bindEvents() {
  const $ = id => document.getElementById(id);

  /* CLASS CODE */
  if (STATE.screen === "code") {
    const inp = $("code-inp");
    inp && inp.focus();
    $("code-btn") && $("code-btn").addEventListener("click", () => {
      const v = (inp ? inp.value : "").trim().toUpperCase();
      const period = CLASS_DATA.periods.find(p => p.classCode.toUpperCase() === v);
      if (period) {
        STATE.currentPeriod = period; STATE.screen = "grid"; STATE.pinError = ""; mount();
      } else {
        STATE.pinError = "That class code isn't recognized. Ask your teacher!";
        const w = document.getElementById("code-wrap");
        w && w.classList.add("shake");
        setTimeout(() => w && w.classList.remove("shake"), 600);
        mount();
      }
    });
    inp && inp.addEventListener("keydown", e => { if (e.key === "Enter") $("code-btn") && $("code-btn").click(); });
  }

  /* NAME GRID */
  if (STATE.screen === "grid") {
    $("grid-back") && $("grid-back").addEventListener("click", () => { STATE.screen = "code"; STATE.currentPeriod = null; STATE.pinError = ""; mount(); });
    document.querySelectorAll(".student-tile").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = parseInt(btn.dataset.id, 10);
        STATE.student = STATE.currentPeriod.students.find(s => s.id === id);
        STATE._sessionResetVersion = undefined;   // not signed in until the secret number is accepted
        STATE.pin = ""; STATE.pinError = ""; STATE.screen = "pin"; mount();
      });
    });
  }

  /* PIN */
  if (STATE.screen === "pin") {
    $("pin-back") && $("pin-back").addEventListener("click", () => { STATE.screen = "grid"; STATE.student = null; STATE._sessionResetVersion = undefined; STATE.pin = ""; STATE.pinError = ""; mount(); });
    $("num-del") && $("num-del").addEventListener("click", () => { STATE.pin = STATE.pin.slice(0,-1); mount(); });
    document.querySelectorAll("[data-digit]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (STATE.pin.length >= 4) return;
        STATE.pin += btn.dataset.digit;
        mount();
        if (STATE.pin.length === 4) {
          setTimeout(() => {
            if (STATE.pin === getStudentPin(STATE.student)) {
              STATE.pin = ""; STATE.pinError = ""; STATE.helpFlagged = false;
              STATE._sessionResetVersion = (_overrides[String(STATE.student.id)] || {})._resetVersion ?? null;
              if (!isPinSet(STATE.student.id)) {
                STATE.newPinStep = 'enter'; STATE.newPinEntry = ''; STATE.newPinFirst = '';
                STATE.screen = "set-pin"; mount();
              } else {
              const _land2Splash = ensureLand2Entry(STATE.student);
              const _pos = getLandPos(STATE.student);
              const _firstTimer = _pos.land === 0 && (_pos.completed || []).length === 0;
              const _inSanctumLand = isInSanctum(STATE.student);
              const _routeAfterPin = () => {
                const _dst = _firstTimer ? "welcome-splash" : (_pos.land === 0 ? "quest-map" : "hub");
                if (!getMergedStudent(STATE.student).characterName) {
                  STATE._namingReturnScreen = _dst;
                  return "naming";
                }
                return _dst;
              };
              if (_inSanctumLand) {
                const _sLand = LANDS.find(l => l.id === _inSanctumLand);
                if (_sLand) {
                  STATE.sanctumLand = _sLand;
                  STATE.lessonLand  = _sLand;
                  STATE.lessonTile  = _sLand.tiles.find(t => t.type === 'event') || null;
                  STATE.writingEventReturnTo = 'sanctum-map';
                  STATE.screen = "sanctum-map";
                } else {
                  STATE.screen = _routeAfterPin();
                }
              } else {
                STATE.screen = _routeAfterPin();
              }
              if (_land2Splash) { playLand2EntrySplash(_routeAfterPin); } else { mount(); }
              }
            } else {
              STATE.pinError = "Incorrect secret number! Try again, brave adventurer.";
              STATE.pin = ""; mount();
            }
          }, 200);
        }
      });
    });
  }

  /* SET PIN */
  if (STATE.screen === "set-pin") {
    $("sp-del") && $("sp-del").addEventListener("click", () => { STATE.newPinEntry = STATE.newPinEntry.slice(0,-1); mount(); });
    document.querySelectorAll("[data-sp-digit]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (STATE.newPinEntry.length >= 4) return;
        STATE.newPinEntry += btn.dataset.spDigit;
        mount();
        if (STATE.newPinEntry.length === 4) {
          setTimeout(() => {
            const entry = STATE.newPinEntry;
            const defaultPin = makeStudentBase(STATE.student.id).pin;
            if (STATE.newPinStep === 'enter') {
              if (entry === '0000') { STATE.pinError = "Choose a different PIN."; STATE.newPinEntry = ''; mount(); return; }
              if (entry === defaultPin) { STATE.pinError = "Don't use your default PIN — pick something new."; STATE.newPinEntry = ''; mount(); return; }
              STATE.newPinFirst = entry;
              STATE.newPinStep = 'confirm';
              STATE.newPinEntry = '';
              STATE.pinError = '';
              mount();
            } else {
              if (entry !== STATE.newPinFirst) {
                STATE.pinError = "Those didn't match — try again.";
                STATE.newPinStep = 'enter'; STATE.newPinEntry = ''; STATE.newPinFirst = '';
                mount(); return;
              }
              saveStudentOverride(STATE.student.id, { customPin: entry, pinSet: true });
              STATE.pinError = '';
              const _land2Splash = ensureLand2Entry(STATE.student);
              const _pos = getLandPos(STATE.student);
              const _firstTimer = _pos.land === 0 && (_pos.completed || []).length === 0;
              const _inSanctumLand = isInSanctum(STATE.student);
              const _routeAfterPin = () => {
                const _dst = _firstTimer ? "welcome-splash" : (_pos.land === 0 ? "quest-map" : "hub");
                if (!getMergedStudent(STATE.student).characterName) {
                  STATE._namingReturnScreen = _dst;
                  return "naming";
                }
                return _dst;
              };
              if (_inSanctumLand) {
                const _sLand = LANDS.find(l => l.id === _inSanctumLand);
                if (_sLand) {
                  STATE.sanctumLand = _sLand; STATE.lessonLand = _sLand;
                  STATE.lessonTile = _sLand.tiles.find(t => t.type === 'event') || null;
                  STATE.writingEventReturnTo = 'sanctum-map';
                  STATE.screen = "sanctum-map";
                } else { STATE.screen = _routeAfterPin(); }
              } else if (_land2Splash) { playLand2EntrySplash(_routeAfterPin); return; }
              else { STATE.screen = _routeAfterPin(); }
              mount();
            }
          }, 200);
        }
      });
    });
  }

  /* CHARACTER NAME GENERATOR */
  /* WELCOME SPLASH */
  if (STATE.screen === "welcome-splash") {
    $("ws-cta") && $("ws-cta").addEventListener("click", () => {
      STATE.screen = "quest-map";
      mount();
    });
  }

  /* NAMING */
  if (STATE.screen === "naming") {
    document.querySelectorAll("[data-pick-name]").forEach(btn => {
      btn.addEventListener("click", () => { STATE.genName = btn.dataset.pickName; mount(); });
    });
    document.querySelectorAll("[data-pick-epithet]").forEach(btn => {
      btn.addEventListener("click", () => { STATE.genEpithet = btn.dataset.pickEpithet; mount(); });
    });
    document.querySelectorAll("[data-pick-skip]").forEach(btn => {
      btn.addEventListener("click", () => { STATE.genEpithet = ""; mount(); });
    });
    $("nm-reroll-name") && $("nm-reroll-name").addEventListener("click", () => {
      const sn = NAMES.slice().sort(() => Math.random() - 0.5);
      STATE.namingOptions = sn.slice(0, 6);
      STATE.genName = null;
      mount();
    });
    $("nm-reroll-epithet") && $("nm-reroll-epithet").addEventListener("click", () => {
      const se = EPITHETS.slice().sort(() => Math.random() - 0.5);
      STATE.epithetOptions = se.slice(0, 6);
      STATE.genEpithet = null;
      mount();
    });
    $("nm-confirm") && $("nm-confirm").addEventListener("click", () => {
      const name    = STATE.genName;
      const epithet = STATE.genEpithet; // "" = skip, non-empty string = chosen
      if (!name) return;
      const charName = (epithet && epithet.length) ? `${name} ${epithet}` : name;
      saveStudentOverride(STATE.student.id, { characterName: charName, claimed: true });
      STATE.namingOptions = null; STATE.epithetOptions = null;
      STATE.genName = null; STATE.genEpithet = null;
      const dest = STATE._namingReturnScreen || "hub";
      STATE._namingReturnScreen = null;
      STATE.screen = dest;
      mount();
    });
  }

  /* HUB */
  /* HERO'S JOURNEY */
  if (STATE.screen === "heros-journey") {
    $("hj-back") && $("hj-back").addEventListener("click", () => { STATE.screen = "hub"; STATE.hjReveal = null; mount(); });
    $("hj-reveal-ok") && $("hj-reveal-ok").addEventListener("click", () => { STATE.hjReveal = null; mount(); });
    document.querySelectorAll("[data-claim-level]").forEach(btn => btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      document.querySelectorAll("[data-claim-level]").forEach(b => { b.disabled = true; });
      btn.textContent = "Opening the chest…";
      const res = await claimLevelReward(STATE.student, Number(btn.dataset.claimLevel));
      if (res.ok) STATE.hjReveal = { level: res.level, results: res.results };
      mount();
    }));
  }

  /* ACHIEVEMENTS — its own block: these handlers used to be nested inside the hub block,
     so they never ran on the Achievements screen and its buttons did nothing. */
  if (STATE.screen === "achievements") {
    $("ach-back-btn") && $("ach-back-btn").addEventListener("click", () => { STATE.screen = "hub"; mount(); });
    document.querySelectorAll("[data-ach-tab]").forEach(btn => {
      btn.addEventListener("click", () => { STATE.achievementsTab = btn.dataset.achTab; mount(); });
    });
  }

  if (STATE.screen === "hub") {
    if (STATE.student) questChestStartup(STATE.student);   // launch time, potion upgrade, Welcome Chest, self-repair (each once)
    $("open-hj-btn") && $("open-hj-btn").addEventListener("click", () => { STATE.screen = "heros-journey"; STATE.hjReveal = null; mount(); window.scrollTo(0, 0); });
    bindLevelUpOverlay();
    bindHouseSelection();
    $("hub-logout") && $("hub-logout").addEventListener("click", () => { STATE.screen = "code"; STATE.student = null; STATE._sessionResetVersion = undefined; STATE.currentPeriod = null; STATE.pin = ""; STATE.pinError = ""; STATE.studentNumEntry = ""; STATE.helpFlagged = false; STATE.avStep = 0; STATE.avClass = null; STATE.avVariant = null; STATE.avTone = null; STATE.customizeOpen = false; STATE.pendingTitle = null; STATE.custTab = "avatar"; STATE.genName = null; STATE.genEpithet = null; STATE.namingOptions = null; STATE.epithetOptions = null; STATE._namingReturnScreen = null; mount(); });
    // Trophy mastery trial request — tap an available trophy
    document.querySelectorAll("[data-trophy-req]").forEach(cell => {
      cell.addEventListener("click", () => {
        const bk = cell.dataset.trophyReq;
        if (!STATE.student || !bk) return;
        const sid = String(STATE.student.id);
        const cur = getStdBossState(sid, bk);
        if (cur.status !== 'mastery_available') return;
        setStdBossState(sid, bk, { ...cur, status:'mastery_requested', requestedAt: new Date().toISOString() });
        const bossNames = { duskmantle:'Duskmantle', mirrorkin:'Mirrorkin', seraphine:'Seraphine', keystone:'The Keystone' };
        logActivity(sid, '🏆', `Mastery Trial Requested — ${bossNames[bk] || bk}`);
        mount();
      });
    });
    $("today-lesson-btn") && $("today-lesson-btn").addEventListener("click", e => openTodaysLesson(!!e.currentTarget.dataset.todayFallback));
    $("view-map-btn") && $("view-map-btn").addEventListener("click", () => { STATE.screen = "quest-map"; mount(); });
    $("open-achievements-btn") && $("open-achievements-btn").addEventListener("click", () => { STATE.screen = "achievements"; STATE.achievementsTab = 'medals'; mount(); });
    $("sq-invite-badge") && $("sq-invite-badge").addEventListener("click", () => {
      STATE.sqInviteNotifOpen = true; mount();
    });
    // Invite modal handlers
    if (STATE.sqInviteNotifOpen) {
      const invites = getSQInvites(STATE.student.id);
      const pending = Object.values(invites).filter(i => i.status === 'pending');
      const inv = pending[0];
      $("invite-notif-overlay") && $("invite-notif-overlay").addEventListener("click", e => {
        if (e.target === $("invite-notif-overlay")) { STATE.sqInviteNotifOpen = false; mount(); }
      });
      $("invite-decline") && $("invite-decline").addEventListener("click", () => {
        if (inv) {
          clearQuestInvite(STATE.student.id, inv.questKey);
          // Revert sender's quest to available
          const sOv = _overrides[String(inv.fromStudentId)] || {};
          const sq = Object.assign({}, sOv.sideQuests || {});
          delete sq[inv.questKey];
          if (_overrides[String(inv.fromStudentId)]) {
            _overrides[String(inv.fromStudentId)].sideQuests = Object.keys(sq).length ? sq : null;
          }
          set(ref(db, `overrides/${inv.fromStudentId}/sideQuests/${inv.questKey}`), null).catch(console.error);
        }
        STATE.sqInviteNotifOpen = false; mount();
      });
      $("invite-accept") && $("invite-accept").addEventListener("click", () => {
        if (inv) {
          acceptSideQuest(STATE.student.id, inv.tileId, inv.type, inv.idx, inv.landId || null);
          logActivity(STATE.student.id, '🤝', `Accepted collaborative quest with ${inv.fromStudentName}: ${inv.questName || inv.questKey}`);
          clearQuestInvite(STATE.student.id, inv.questKey);
        }
        STATE.sqInviteNotifOpen = false; mount();
      });
    }
    // Customize button — opens full customize overlay
    $("cust-btn") && $("cust-btn").addEventListener("click", () => {
      STATE.customizeOpen = true; STATE.avStep = 1; STATE.pendingTitle = null; STATE.custTab = "avatar"; mount();
    });
    if (STATE.customizeOpen) {
      // Tab switching
      document.querySelectorAll(".cust-tab").forEach(tab => {
        tab.addEventListener("click", () => { STATE.custTab = tab.dataset.custtab; mount(); });
      });
      // Close without saving
      $("cust-close") && $("cust-close").addEventListener("click", () => {
        STATE.customizeOpen = false; STATE.avStep = 0;
        STATE.pendingTitle = null; STATE.avGender = null; STATE.avClass = null; STATE.avVariant = null; STATE.avTone = null;
        if (getLandPos(STATE.student).land === 0) {
          STATE.screen = "quest-map";
          if (STATE._sg0ReturnTile) { STATE.sg0Open = true; STATE.sg0Tile = STATE._sg0ReturnTile; STATE._sg0ReturnTile = null; }
        }
        mount();
      });
      // Reroll name parts (first-creation only)
      $("reroll-name") && $("reroll-name").addEventListener("click", () => {
        STATE.genName = randName(); mount();
      });
      $("reroll-epithet") && $("reroll-epithet").addEventListener("click", () => {
        STATE.genEpithet = randEpithet(); mount();
      });
      // Save — commit avatar + title + active companion (+ name on first creation)
      $("cust-save") && $("cust-save").addEventListener("click", () => {
        const isFirstCreation = !getMergedStudent(STATE.student).characterName;
        const overrides = {
          avatarGender: STATE.avGender,
          avatarClass: STATE.avClass,
          avatarStyle: STATE.avVariant,
          avatarSkinTone: STATE.avTone,
          character: STATE.avClass, variant: STATE.avVariant, skinTone: STATE.avTone,
          avatar: buildAvatarFile(STATE.avGender, STATE.avClass, STATE.avVariant, STATE.avTone),
        };
        if (STATE.pendingTitle) overrides.title = STATE.pendingTitle;
        if (STATE.pendingCompanion !== undefined) overrides.activeCompanion = STATE.pendingCompanion;
        if (isFirstCreation && STATE.genName && STATE.genEpithet) {
          const { name, epithet } = uniqueFullName(STATE.genName, STATE.genEpithet);
          overrides.characterName = `${name} ${epithet}`;
          overrides.claimed = true;
        }
        saveStudentOverride(STATE.student.id, overrides);
        STATE.customizeOpen = false; STATE.avStep = 0; STATE.pendingTitle = null; STATE.pendingCompanion = undefined;
        STATE.genName = null; STATE.genEpithet = null;
        if (getLandPos(STATE.student).land === 0) {
          STATE.screen = "quest-map";
          if (STATE._sg0ReturnTile) {
            // Customization complete — auto-advance past this tile instead of requiring a second "Continue" click
            advanceSg0Tile(STATE.student, STATE._sg0ReturnTile.id);
            STATE._sg0ReturnTile = null;
          }
        }
        mount();
      });
      // Avatar step nav — step 1: gender, step 2: class, step 3: style, step 4: tone
      document.querySelectorAll(".av-gender-card").forEach(btn => {
        btn.addEventListener("click", () => { STATE.avGender = btn.dataset.avgender; STATE.avStep = 2; mount(); });
      });
      document.querySelectorAll(".av-class-card").forEach(btn => {
        btn.addEventListener("click", () => { STATE.avClass = btn.dataset.avclass; STATE.avStep = 3; mount(); });
      });
      $("av-back-2") && $("av-back-2").addEventListener("click", () => { STATE.avStep = 1; mount(); });
      document.querySelectorAll(".av-variant-btn").forEach(btn => {
        btn.addEventListener("click", () => { STATE.avVariant = btn.dataset.avvariant; STATE.avStep = 4; mount(); });
      });
      $("av-back-3") && $("av-back-3").addEventListener("click", () => { STATE.avStep = 2; mount(); });
      $("av-back-4") && $("av-back-4").addEventListener("click", () => { STATE.avStep = 3; mount(); });
      document.querySelectorAll(".av-tone-btn").forEach(btn => {
        btn.addEventListener("click", () => { STATE.avTone = btn.dataset.avtone; mount(); });
      });
      // Title cards
      document.querySelectorAll(".title-card").forEach(card => {
        card.addEventListener("click", () => { STATE.pendingTitle = card.dataset.title; mount(); });
      });
      // Companion slots — only earned ones
      document.querySelectorAll(".companion-slot.earned").forEach(slot => {
        slot.addEventListener("click", () => { STATE.pendingCompanion = slot.dataset.companion; mount(); });
      });
    }
    // Equip / unequip items from inventory (legacy consumable-based)
    document.querySelectorAll("[data-equip-item]").forEach(slot => {
      slot.addEventListener("click", () => {
        const key = slot.dataset.equipItem;
        const eq = getEquipped(STATE.student);
        if (eq[key]) unequipItem(STATE.student, key);
        else equipItem(STATE.student, key);
        mount();
      });
    });
    document.querySelectorAll("[data-unequip-item]").forEach(slot => {
      slot.addEventListener("click", () => {
        unequipItem(STATE.student, slot.dataset.unequipItem);
        mount();
      });
    });
    // New equipment system — equip from inventory card
    // Weapon/shield/collectibles picker openers
    document.querySelector("[data-open-weapon-picker]")?.addEventListener("click", () => { STATE.weaponPickerOpen = true; mount(); });
    document.querySelector("[data-open-crafting]")?.addEventListener("click", () => { STATE.craftingOpen = true; STATE.craftingTab = 'craft'; STATE.craftingStep = 1; STATE.craftingCategory = null; STATE.craftingSelected = null; mount(); });
    document.querySelector("[data-open-collectibles]")?.addEventListener("click", () => { STATE.collectiblesOpen = true; mount(); });

    // Weapon picker modal handlers
    if (STATE.weaponPickerOpen) {
      const closeWP = () => { STATE.weaponPickerOpen = false; mount(); };
      $("weapon-picker-close") && $("weapon-picker-close").addEventListener("click", closeWP);
      $("weapon-picker-overlay") && $("weapon-picker-overlay").addEventListener("click", e => { if (e.target === $("weapon-picker-overlay")) closeWP(); });
      document.querySelectorAll("[data-pick-weapon]").forEach(item => {
        item.addEventListener("click", () => {
          const id = item.dataset.pickWeapon;
          const isEq = item.dataset.equipUnequip === 'true';
          if (isEq) unequipSlotItem(STATE.student, 'weapon');
          else equipSlotItem(STATE.student, 'weapon', id);
          STATE.weaponPickerOpen = false; mount();
        });
      });
    }

    // Collectibles modal handlers
    if (STATE.collectiblesOpen) {
      const closeCO = () => { STATE.collectiblesOpen = false; mount(); };
      $("collectibles-close") && $("collectibles-close").addEventListener("click", closeCO);
      $("collectibles-overlay") && $("collectibles-overlay").addEventListener("click", e => { if (e.target === $("collectibles-overlay")) closeCO(); });
      document.querySelectorAll(".coll-tab").forEach(btn => {
        btn.addEventListener("click", () => { STATE.collectiblesTab = btn.dataset.colltab; mount(); });
      });
    }

    // Student companion picker
    $("companion-slot-btn") && $("companion-slot-btn").addEventListener("click", () => { STATE.studentCompanionOpen = true; mount(); });
    if (STATE.studentCompanionOpen) {
      const closeSC = () => { STATE.studentCompanionOpen = false; mount(); };
      $("student-companion-close") && $("student-companion-close").addEventListener("click", closeSC);
      $("student-companion-overlay") && $("student-companion-overlay").addEventListener("click", e => { if (e.target === $("student-companion-overlay")) closeSC(); });
      document.querySelectorAll("[data-student-companion]").forEach(slot => {
        slot.addEventListener("click", () => {
          if (!slot.classList.contains("earned")) return;
          const file = slot.dataset.studentCompanion;
          saveStudentOverride(STATE.student.id, { activeCompanion: file });
          STATE.studentCompanionOpen = false; mount();
        });
      });
    }

    // Quest journal tabs
    document.querySelectorAll(".qj-tab").forEach(tab => {
      tab.addEventListener("click", () => { STATE.questJournalTab = tab.dataset.qjTab; mount(); });
    });
    // Reteach self-report complete buttons
    document.querySelectorAll(".btn-reteach-done").forEach(btn => {
      btn.addEventListener("click", () => {
        const tileId = parseInt(btn.dataset.reteachTile, 10);
        markReteachComplete(STATE.student.id, tileId);
        mount();
      });
    });
    // Side quest complete buttons
    document.querySelectorAll(".btn-sq-complete").forEach(btn => {
      btn.addEventListener("click", () => {
        completeSideQuest(STATE.student, btn.dataset.sqKey);
      });
    });
    // View Lesson buttons on side quest cards
    document.querySelectorAll(".sq-view-lesson-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const tileId = parseInt(btn.dataset.sqTile);
        const sqLandId = btn.dataset.sqLand ? parseInt(btn.dataset.sqLand) : null;
        const land = sqLandId ? LANDS.find(l => l.id === sqLandId) : null;
        const tile = land ? land.tiles.find(t => t.id === tileId) : null;
        const found = (land && tile) ? { tile, land } : LANDS.reduce((acc, l) => acc || (l.tiles.find(t => t.id === tileId) ? { tile: l.tiles.find(t => t.id === tileId), land: l } : null), null);
        if (!found) return;
        STATE.lessonTile = found.tile;
        STATE.lessonLand = found.land;
        STATE.screen = "lesson-stop";
        mount();
      });
    });
    // Side quest accept buttons in quest journal
    document.querySelectorAll(".ls-sq-accept-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const key  = btn.dataset.sqKey;
        const idx  = parseInt(btn.dataset.sqIdx, 10);
        const type = btn.dataset.sqType;
        const tileId = parseInt(btn.dataset.sqTile, 10);
        const landId = btn.dataset.sqLand ? parseInt(btn.dataset.sqLand) : null;
        if (type === 'collab') {
          STATE.sqPartnerPickOpen = true;
          STATE.sqPartnerPickKey = key;
          STATE.sqPartnerPickIdx = idx;
          STATE.sqPartnerPickType = type;
          STATE.sqPartnerPickTile = tileId;
          STATE.sqPartnerPickLand = landId;
          STATE.sqPartnerPickSelected = null;
          mount();
        } else if (type === 'homework') {
          const sid = String(STATE.student.id);
          const _hwOv = _overrides[sid] || {};
          const _hwSq = Object.assign({}, _hwOv.sideQuests || {});
          _hwSq['hw_weekly'] = { type:'homework', tileId:0, landId:null, questIdx:0, acceptedAt:new Date().toISOString() };
          saveStudentOverride(sid, { sideQuests: _hwSq });
          logActivity(sid, '📚', 'Accepted Weekly Homework Quest');
          mount();
        }
      });
    });
    // Partner picker modal (for collab quests accepted from hub journal)
    if (STATE.sqPartnerPickOpen) {
      $("partner-pick-cancel") && $("partner-pick-cancel").addEventListener("click", () => { STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null; mount(); });
      $("partner-pick-overlay") && $("partner-pick-overlay").addEventListener("click", e => {
        if (e.target === $("partner-pick-overlay")) { STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null; mount(); }
      });
      document.querySelectorAll(".partner-row").forEach(row => {
        row.addEventListener("click", () => { STATE.sqPartnerPickSelected = parseInt(row.dataset.partnerId, 10); mount(); });
      });
      $("partner-pick-send") && $("partner-pick-send").addEventListener("click", () => {
        const { sqPartnerPickKey: key, sqPartnerPickIdx: idx, sqPartnerPickTile: tileId, sqPartnerPickLand: landId, sqPartnerPickSelected: recipientId } = STATE;
        if (!recipientId) return;
        const quest = COLLAB_QUESTS[idx] || COLLAB_QUESTS[0];
        acceptSideQuest(STATE.student.id, tileId, 'collab', idx, landId);
        logActivity(STATE.student.id, '🤝', `Accepted quest: ${quest.title} — awaiting partner`);
        sendQuestInvite(getMergedStudent(STATE.student), recipientId, key, quest.title, tileId, 'collab', idx, landId);
        STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null;
        mount();
      });
    }

    // Crafting modal — close
    $("crafting-close") && $("crafting-close").addEventListener("click", () => {
      STATE.craftingOpen = false; mount();
    });
    $("crafting-overlay") && $("crafting-overlay").addEventListener("click", e => {
      if (e.target === $("crafting-overlay")) { STATE.craftingOpen = false; mount(); }
    });
    // Crafting modal — top tab switcher (Craft / My Items)
    document.querySelectorAll("[data-crafting-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.craftingTab = btn.dataset.craftingTab;
        if (STATE.craftingTab === 'craft') { STATE.craftingStep = 1; STATE.craftingCategory = null; STATE.craftingSelected = null; }
        mount();
      });
    });
    // My Items — cosmetics sub-tab
    document.querySelectorAll(".cosm-subtab").forEach(btn => {
      btn.addEventListener("click", () => { STATE.cosmTab = btn.dataset.cosmtab; mount(); });
    });
    // My Items — frame equip/unequip
    document.querySelectorAll("[data-equip-frame]").forEach(slot => {
      slot.addEventListener("click", () => {
        const id = slot.dataset.equipFrame;
        if (getEquippedFrame(STATE.student) === id) unequipFrame(STATE.student);
        else equipFrame(STATE.student, id);
        mount();
      });
    });
    // My Items — avatar equip/unequip
    document.querySelectorAll("[data-equip-avatar]").forEach(slot => {
      slot.addEventListener("click", () => {
        const id = slot.dataset.equipAvatar;
        if (getEquippedAvatarOverride(STATE.student) === id) unequipAvatarOverride(STATE.student);
        else equipAvatarOverride(STATE.student, id);
        mount();
      });
    });
    // My Items — revert to custom character
    $("cosm-revert-avatar") && $("cosm-revert-avatar").addEventListener("click", () => {
      unequipAvatarOverride(STATE.student); mount();
    });
    // Crafting modal — back
    $("crafting-back") && $("crafting-back").addEventListener("click", () => {
      if (STATE.craftingStep === 3) {
        STATE.craftingStep = 2; STATE.craftingSelected = null;
      } else {
        STATE.craftingStep = 1; STATE.craftingCategory = null; STATE.craftingSelected = null;
      }
      mount();
    });
    // Crafting modal — pick category (step 1)
    document.querySelectorAll("[data-craft-cat]").forEach(card => {
      card.addEventListener("click", () => {
        STATE.craftingCategory = card.dataset.craftCat;
        STATE.craftingStep = 2;
        mount();
      });
    });
    // Crafting modal — pick item (step 2)
    document.querySelectorAll("[data-craft-pick]").forEach(card => {
      if (card.dataset.craftOwned !== undefined) return; // already owned
      card.addEventListener("click", () => {
        STATE.craftingSelected = card.dataset.craftPick;
        STATE.craftingStep = 3;
        mount();
      });
    });
    // Crafting modal — checkbox enables submit (step 3)
    if ($("crafting-confirm-cb")) {
      $("crafting-confirm-cb").addEventListener("change", () => {
        const btn = $("crafting-submit");
        if (btn) btn.disabled = !$("crafting-confirm-cb").checked;
      });
    }
    // Crafting modal — submit (step 3)
    $("crafting-submit") && $("crafting-submit").addEventListener("click", () => {
      if (!STATE.craftingSelected) return;
      requestCraft(STATE.student.id, STATE.craftingSelected);
      STATE.craftingOpen = false;
      mount();
      const recipe = CRAFT_RECIPES.find(r => r.id === STATE.craftingSelected);
      const name = recipe ? recipe.name : STATE.craftingSelected;
      const t = document.createElement("div");
      t.className = "toast"; t.textContent = `⚗️ ${name} request sent! Your teacher will review it soon.`;
      document.body.appendChild(t); setTimeout(() => t.remove(), 4000);
    });

    // Use health potion from inventory
    const POTION_CONFIG = {};   // Health/Mana/Focus retired: potions never change HP, behavior points (MP) or pacing (SP)
    // Quest potions: tap to make it active (one of each type at a time)
    document.querySelectorAll("[data-use-item]").forEach(slot => {
      const potionId = slot.dataset.useItem;
      if (!POTIONS[potionId]) return;
      slot.addEventListener("click", async () => {
        if (slot.dataset.busy) return; slot.dataset.busy = '1';
        const ok = await armPotion(STATE.student, potionId);
        const t = document.createElement("div"); t.className = "toast";
        t.textContent = ok ? `${POTIONS[potionId].icon} ${POTIONS[potionId].name} is active! ${POTIONS[potionId].desc}.` : `You already have a ${POTIONS[potionId].name.replace(' Potion', '')} potion active — use it on a lesson first.`;
        document.body.appendChild(t); setTimeout(() => t.remove(), 3500);
        if (ok) logActivity(STATE.student.id, POTIONS[potionId].icon, `Used ${POTIONS[potionId].name}`);
        mount();
      });
    });
    document.querySelectorAll("[data-open-chest]").forEach(b => b.addEventListener("click", () => qcEnqueue(done => showChestOpener(b.dataset.openChest, done))));
    document.querySelectorAll("[data-use-item]").forEach(slot => {
      const itemKey = slot.dataset.useItem;
      const cfg = POTION_CONFIG[itemKey];
      if (!cfg) return;
      slot.addEventListener("click", () => {
        const used = useStatPotion(STATE.student, itemKey, cfg.stat, cfg.amount);
        if (!used) return;
        logActivity(STATE.student.id, cfg.icon, `Used ${ITEMS[itemKey].n} (+${cfg.amount} ${cfg.label})`);
        const panel = document.querySelector(".char-col-stats") || document.querySelector(".stats-panel-wrap");
        if (panel) panel.classList.add("hp-flash");
        const floater = document.createElement("div");
        floater.className = "hp-floater";
        floater.style.color = cfg.color;
        floater.textContent = `+${cfg.amount} ${cfg.label} ${cfg.icon}`;
        (panel || document.body).appendChild(floater);
        setTimeout(() => { floater.remove(); mount(); }, 900);
      });
    });

    // Gold Pouch — consume to remove from inventory and award 25 gold
    document.querySelectorAll("[data-use-item='gold_pouch']").forEach(slot => {
      slot.addEventListener("click", () => {
        const s = getMergedStudent(STATE.student);
        const items = [...(s.items || [])];
        const idx = items.indexOf('gold_pouch');
        if (idx === -1) return;
        items.splice(idx, 1);
        saveStudentOverride(STATE.student.id, { items });
        awardGold(STATE.student, 25);
        logActivity(STATE.student.id, '🪙', 'Opened Gold Pouch (+25 Gold)');
        showGoldToast(25, () => mount());
      });
    });

    $("help-btn") && $("help-btn").addEventListener("click", () => {
      STATE.helpModalOpen = true;
      mount();
      $("help-modal-input") && $("help-modal-input").focus();
    });
    bindHelpModal();
    // Shop open/close
    $("guild-hub-toggle") && $("guild-hub-toggle").addEventListener("click", () => {
      const det = $("guild-hub-details");
      if (!det) return;
      const expanded = det.classList.toggle("expanded");
      $("guild-hub-toggle").textContent = expanded ? "▲ Details" : "▼ Details";
    });
    $("open-shop-btn") && $("open-shop-btn").addEventListener("click", () => {
      STATE.shopOpen = true; STATE.shopConfirmItem = null; STATE.shopSuccess = false; STATE.shopTobbleIdx = Math.floor(Math.random() * 5); mount();
    });
    if (STATE.shopOpen) {
      const closeShop = () => { STATE.shopOpen = false; STATE.shopConfirmItem = null; STATE.shopSuccess = false; mount(); };
      $("shop-close") && $("shop-close").addEventListener("click", closeShop);
      $("shop-overlay") && $("shop-overlay").addEventListener("click", e => {
        if (e.target === $("shop-overlay")) closeShop();
      });
      // Buy buttons — move to confirm step
      document.querySelectorAll(".shop-buy-btn:not(:disabled)").forEach(btn => {
        btn.addEventListener("click", () => {
          STATE.shopConfirmItem = btn.dataset.shopItem;
          STATE.shopSuccess = false;
          mount();
        });
      });
      // Confirm purchase
      $("shop-confirm-yes") && $("shop-confirm-yes").addEventListener("click", () => {
        const itemId = ($("shop-confirm-yes") || {}).dataset?.confirmId || STATE.shopConfirmItem;
        const item = SHOP_ITEMS.find(i => i.id === itemId);
        if (!item) return;
        const gold = getGold(STATE.student);
        if (gold < item.cost) { STATE.shopConfirmItem = null; mount(); return; }
        spendGold(STATE.student, item.cost);
        logActivity(STATE.student.id, '🏪', `Purchased ${item.emoji} ${item.label} for ${item.cost} 🪙 Gold`);
        if (item.id === 'loot_roll') {
          const student = STATE.student;
          const pos = getLandPos(student);
          const land = getLandData(pos.land);
          const poolLand = land && land.name;
          STATE.shopConfirmItem = null; STATE.shopOpen = false;
          if (poolLand && (EQUIP_POOLS[poolLand] || PET_POOLS[poolLand])) {
            const _doShopLoot = () => awardFromPool(student, poolLand, 'rare', () => mount());
            if (!tryMysteryDrop(student, 'shop', _doShopLoot)) _doShopLoot();
          } else {
            mount();
          }
        } else {
          addShopPending(STATE.student, item);
          STATE.shopConfirmItem = null;
          STATE.shopSuccess = true;
          mount();
        }
      });
      $("shop-confirm-no") && $("shop-confirm-no").addEventListener("click", () => {
        STATE.shopConfirmItem = null; mount();
      });
    }
  }

  /* TEACHER LOGIN */
  if (STATE.screen === "teacher-login") {
    const inp = $("pw-inp");
    inp && inp.focus();
    const doLogin = () => {
      const v = inp ? inp.value.trim() : "";
      if (v === TEACHER_PW) {
        migrateCharacterNames();
        STATE.screen = "teacher-dash"; STATE.pinError = ""; mount();
      } else {
        STATE.pinError = "Incorrect password. Try again.";
        inp && (inp.value = "");
        mount();
      }
    };
    $("pw-btn") && $("pw-btn").addEventListener("click", doLogin);
    inp && inp.addEventListener("keydown", e => { if (e.key === "Enter") doLogin(); });
    $("t-login-back") && $("t-login-back").addEventListener("click", () => { STATE.screen = "code"; STATE.pinError = ""; mount(); });
  }

  /* TEACHER DASHBOARD */
  if (STATE.screen === "teacher-dash") {
    document.querySelectorAll("[data-cu-toggle]").forEach(b => b.addEventListener("click", () => {
      const k = b.dataset.cuToggle;
      const y = (document.scrollingElement || document.documentElement).scrollTop;
      setCuSectionOpen(k, !cuSectionOpen(k)); mount();
      (document.scrollingElement || document.documentElement).scrollTop = y;
    }));
    const _cuFind = key => {
      const [sid, lid, tid] = key.split(/[|_]/).map(Number);
      const student = CLASS_DATA.periods.flatMap(p => p.students).find(s => s.id === sid);
      const land = LANDS.find(l => l.id === lid); const tile = land && land.tiles.find(t => t.id === tid);
      return { student, land, tile };
    };
    document.querySelectorAll("[data-cu-accept]").forEach(b => b.addEventListener("click", () => {
      const { student, land, tile } = _cuFind(b.dataset.cuAccept); if (!tile) return;
      runCatchUpAction(student, land, tile, 'accept', { by: 'teacher' }); mount();
    }));
    document.querySelectorAll("[data-cu-sendback]").forEach(b => b.addEventListener("click", () => { STATE.cuSendBackKey = b.dataset.cuSendback; mount(); }));
    document.querySelectorAll("[data-cu-sb-cancel]").forEach(b => b.addEventListener("click", () => { STATE.cuSendBackKey = null; mount(); }));
    document.querySelectorAll("[data-cu-filter]").forEach(b => b.addEventListener("click", () => { STATE.cuSessFilter = b.dataset.cuFilter; STATE.cuSendBackKey = null; mount(); }));
    document.querySelectorAll("[data-cu-sb-confirm]").forEach(b => b.addEventListener("click", () => {
      const note = ($("t-cu-sb-note") || {}).value || '';
      if (!note.trim()) { const ta = $("t-cu-sb-note"); if (ta) { ta.placeholder = 'Please write what needs fixing first.'; ta.focus(); } return; }
      const { student, land, tile } = _cuFind(b.dataset.cuSbConfirm); if (!tile) return;
      runCatchUpAction(student, land, tile, 'sendBack', { by: 'teacher', note });
      STATE.cuSendBackKey = null; mount();
    }));
    $("t-dash-logout") && $("t-dash-logout").addEventListener("click", () => { STATE.screen = "code"; mount(); });
    $("t-board-view") && $("t-board-view").addEventListener("click", () => { STATE.screen = "board-view"; mount(); });
    $("t-gold-shop-btn") && $("t-gold-shop-btn").addEventListener("click", () => { STATE.teacherGoldShopOpen = true; mount(); });
    $("t-boss-roster-btn") && $("t-boss-roster-btn").addEventListener("click", () => {
      STATE.screen = "teacher-boss-roster";
      STATE.bossRosterMarks = {};
      mount();
    });
    $("t-judgment-hall-btn") && $("t-judgment-hall-btn").addEventListener("click", () => {
      STATE.screen = "teacher-judgment-hall";
      STATE.judgmentHallMarks = {};
      mount();
    });
    $("t-flag-log-btn") && $("t-flag-log-btn").addEventListener("click", () => {
      STATE.screen = "teacher-flag-log";
      STATE.flagLogGuild = null;
      mount();
    });
    $("t-content-links-btn") && $("t-content-links-btn").addEventListener("click", () => {
      STATE.screen = "teacher-content-links";
      mount();
    });
    $("t-lesson-schedule-btn") && $("t-lesson-schedule-btn").addEventListener("click", () => {
      STATE.screen = "teacher-lesson-schedule";
      STATE.tlsLandId = STATE.tlsLandId || getMostCommonStudentLand().id;
      mount();
    });

    $("t-class-settings-btn") && $("t-class-settings-btn").addEventListener("click", () => { STATE.classSettingsOpen = true; STATE.etLandId = null; mount(); });
    if (STATE.classSettingsOpen) {
      const closeCS = () => { STATE.classSettingsOpen = false; mount(); };
      $("cs-close") && $("cs-close").addEventListener("click", closeCS);
      $("cs-overlay") && $("cs-overlay").addEventListener("click", e => { if (e.target === $("cs-overlay")) closeCS(); });
    }
    $("t-jump-tool-btn") && $("t-jump-tool-btn").addEventListener("click", () => { STATE.jumpToolOpen = true; STATE.jtLandId = null; STATE.jtResult = ''; mount(); });
    // Today's lesson for ALL periods at once (one multi-path update; never moves students or changes releases).
    $("t-today-save-all") && $("t-today-save-all").addEventListener("click", () => {
      const v = ($("t-today-sel") || {}).value || '';
      const [landId, tileId] = v ? v.split(':').map(Number) : [null, null];
      saveAllClassesCurrentSession(landId, tileId);
      mount();
      const toast = document.createElement("div");
      toast.className = "gold-toast";
      toast.innerHTML = `<div class="gold-pop">📍 All ${CLASS_IDS.length} periods: ${v ? 'today\'s lesson saved' : 'today\'s lesson cleared'}</div>`;
      document.body.appendChild(toast);
      setTimeout(() => { toast.classList.add("gold-toast-out"); setTimeout(() => toast.remove(), 380); }, 2200);
    });
    $("t-today-preview") && $("t-today-preview").addEventListener("click", () => {
      const [lid, tid] = $("t-today-preview").dataset.preview.split(':').map(Number);
      openLessonPreview(lid, tid, 'teacher-dash');
    });
    $("t-today-open-release") && $("t-today-open-release").addEventListener("click", () => {
      const v = ($("t-today-sel") || {}).value || ''; STATE.tlsLandId = v ? Number(v.split(':')[0]) : STATE.tlsLandId;
      STATE.screen = 'teacher-lesson-schedule'; mount();
    });
    // Today's lesson for the selected period (class). Saving never moves any student.
    $("t-today-save") && $("t-today-save").addEventListener("click", () => {
      const period = CLASS_DATA.periods[STATE.teacherPeriodIdx];
      if (!period) return;
      const v = ($("t-today-sel") || {}).value || '';
      const [landId, tileId] = v ? v.split(':').map(Number) : [null, null];
      saveClassCurrentSession(period.id, landId, tileId);
      mount();
      const toast = document.createElement("div");
      toast.className = "gold-toast";
      toast.innerHTML = `<div class="gold-pop">📍 ${period.periodName}: ${v ? 'today\'s lesson saved' : 'today\'s lesson cleared'}</div>`;
      document.body.appendChild(toast);
      setTimeout(() => { toast.classList.add("gold-toast-out"); setTimeout(() => toast.remove(), 380); }, 2200);
    });
    // Reset all PINs in the selected period — same write as the per-student "Reset PIN" button
    $("t-reset-pins-btn") && $("t-reset-pins-btn").addEventListener("click", () => { STATE.resetPinsConfirmPi = STATE.teacherPeriodIdx; mount(); });
    $("t-reset-pins-no")  && $("t-reset-pins-no").addEventListener("click", () => { STATE.resetPinsConfirmPi = null; mount(); });
    $("t-reset-pins-yes") && $("t-reset-pins-yes").addEventListener("click", () => {
      const period = CLASS_DATA.periods[STATE.resetPinsConfirmPi];
      STATE.resetPinsConfirmPi = null;
      if (!period) { mount(); return; }
      let count = 0;
      (period.students || []).forEach(s => {
        const ov = _overrides[String(s.id)] || {};
        if (!ov.pinSet && !ov.customPin) return; // already on the default PIN
        saveStudentOverride(s.id, { customPin: null, pinSet: false });
        logActivity(s.id, '🔑', 'PIN reset by teacher');
        count++;
      });
      STATE.revealedPinSids = {};
      mount();
      const toast = document.createElement("div");
      toast.className = "gold-toast";
      toast.innerHTML = `<div class="gold-pop">🔑 ${count} PIN${count !== 1 ? 's' : ''} reset in ${period.periodName}</div>`;
      document.body.appendChild(toast);
      setTimeout(() => { toast.classList.add("gold-toast-out"); setTimeout(() => toast.remove(), 380); }, 2500);
    });
    if (STATE.jumpToolOpen) {
      const closeJT = () => { STATE.jumpToolOpen = false; STATE.jtResult = ''; mount(); };
      $("jt-close") && $("jt-close").addEventListener("click", closeJT);
      $("jt-overlay") && $("jt-overlay").addEventListener("click", e => { if (e.target === $("jt-overlay")) closeJT(); });
      $("jt-land") && $("jt-land").addEventListener("change", e => { STATE.jtLandId = Number(e.target.value) || null; STATE.jtResult = ''; mount(); });
      $("jt-select-all") && $("jt-select-all").addEventListener("click", () => {
        document.querySelectorAll(".jt-student-check:not(:disabled)").forEach(cb => { cb.checked = true; });
      });
      $("jt-jump-btn") && $("jt-jump-btn").addEventListener("click", () => {
        const land = LANDS.find(l => l.id === Number(($("jt-land") || {}).value));
        const targetId = parseInt($("jt-target-tile").value);
        if (!land) { $("jt-result").textContent = "⚠️ Select a land first."; return; }
        if (!targetId || !(land.pathOrder || []).includes(targetId)) { $("jt-result").textContent = "⚠️ Select a target tile first."; return; }
        const checked = [...document.querySelectorAll(".jt-student-check:checked")];
        if (!checked.length) { $("jt-result").textContent = "⚠️ Select at least one student."; return; }
        const doReset = !!($("jt-reset-progress") && $("jt-reset-progress").checked);
        const doExitTicket = !!($("jt-exit-ticket") && $("jt-exit-ticket").checked);
        const allStudents = CLASS_DATA.periods.flatMap(p => p.students);
        let count = 0, skipped = 0, entered = 0;
        checked.forEach(cb => {
          const stu = allStudents.find(s => String(s.id) === cb.dataset.jtSid);
          if (!stu) return;
          // Vale → Stone Kingdoms: use the same fresh-start move that runs at student login
          // (archives Land 1 per-tile data; XP, Gold, items and character untouched).
          if (canJumpIntoLand(stu, land)) {
            bumpStudentToLand2(stu);
            const first = (land.pathOrder || [])[0];
            if (first && targetId !== first) completeBranchTile(stu, first); // past the arrival tile
            entered++;
          }
          // Only move students who are actually in this land, on a tile of its path (re-checked here).
          const pos = getLandPos(stu);
          if (pos.land !== land.id || !(land.pathOrder || []).includes(pos.tile)) { skipped++; return; }
          if (doReset) resetTileProgress(stu.id, targetId);
          if (pos.tile !== targetId) jumpStudentToTile(stu, targetId, land);
          if (doExitTicket) {
            saveTaskCheck(stu.id, targetId, 'wayground', 0, true);
            saveTaskCheck(stu.id, targetId, 'workbook', 0, true);
          }
          count++;
        });
        const tgt = land.tiles.find(t => t.id === targetId);
        const modeLabel = doExitTicket ? 'Jumped to exit ticket' : (doReset ? 'Reset & jumped' : 'Jumped');
        STATE.jtLandId = land.id;
        STATE.jtResult = `✅ ${modeLabel} ${count} student${count !== 1 ? 's' : ''} to ${land.name} — ${tgt ? sessionLabel(tgt).split(' · ')[0] : 'tile ' + targetId}.`
          + (entered ? ` 🗺️ ${entered} moved from The Verdant Vale into ${land.name}.` : '')
          + (skipped ? ` ⚠️ ${skipped} not moved (not in ${land.name}).` : '');
        mount();
      });
    }
    // Help flag badge — clicking 🤚 on a card clears it
    document.querySelectorAll(".t-flag-tab[data-flag-key='help']").forEach(tab => {
      tab.addEventListener("click", e => {
        e.stopPropagation();
        clearHelpFlag(tab.dataset.flagSid);
        mount();
      });
    });
    if (STATE.teacherGoldShopOpen) {
      const closeTGS = () => { STATE.teacherGoldShopOpen = false; mount(); };
      $("tgs-close") && $("tgs-close").addEventListener("click", closeTGS);
      $("tgs-overlay") && $("tgs-overlay").addEventListener("click", e => { if (e.target === $("tgs-overlay")) closeTGS(); });
    }
    document.querySelectorAll(".period-tab").forEach(btn => {
      btn.addEventListener("click", () => { STATE.teacherPeriodIdx = parseInt(btn.dataset.pi, 10); STATE.resetPinsConfirmPi = null; mount(); });
    });
    document.querySelectorAll(".t-card-menu-btn").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.cardMenu, 10);
        STATE.cardMenuSid = STATE.cardMenuSid === sid ? null : sid;
        mount();
      });
    });
    document.querySelectorAll(".t-s-card").forEach(card => {
      card.addEventListener("click", e => {
        if (e.target.closest("[data-card-menu]") || e.target.closest("[data-card-menu-drop]")) return;
        if (STATE.cardMenuSid !== null) { STATE.cardMenuSid = null; mount(); return; }
        const id = parseInt(card.dataset.sid, 10);
        const period = CLASS_DATA.periods[STATE.teacherPeriodIdx];
        const base = period.students.find(s => s.id === id);
        const merged = getMergedStudent(base);
        STATE.teacherStudent = base;
        const _sov = getOverrides().students[String(id)] || {};
        const _editPos = getLandPos(base);
        STATE.teacherEdit = {
          xp: merged.xp, xpNext: merged.xpNext,
          items: (merged.items || []).slice(),
          bosses: (merged.bosses || []).slice(),
          currentLand: _editPos.land,
          currentTile: _editPos.tile,
          completedTiles: _editPos.completed.slice(),
        };
        STATE.screen = "teacher-edit"; mount();
      });
    });
    // MP Bulk Edit
    $("t-mp-bulk-btn") && $("t-mp-bulk-btn").addEventListener("click", () => { STATE.mpBulkOpen = true; mount(); });
    if (STATE.mpBulkOpen) {
      $("mp-close") && $("mp-close").addEventListener("click", () => { STATE.mpBulkOpen = false; mount(); });
      $("mp-overlay") && $("mp-overlay").addEventListener("click", e => {
        if (e.target === $("mp-overlay")) { STATE.mpBulkOpen = false; mount(); }
      });
      $("mp-sort-mp") && $("mp-sort-mp").addEventListener("click", () => {
        STATE.mpBulkSort = STATE.mpBulkSort === 'asc' ? 'desc' : 'asc'; mount();
      });
      $("mp-sort-name") && $("mp-sort-name").addEventListener("click", () => {
        STATE.mpBulkSort = 'name'; mount();
      });
      document.querySelectorAll(".mp-period-tab").forEach(btn => {
        btn.addEventListener("click", () => { STATE.mpBulkPeriod = btn.dataset.mpPeriod; mount(); });
      });
      document.querySelectorAll(".mp-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          const sid = parseInt(btn.dataset.mpSid, 10);
          const delta = parseInt(btn.dataset.mpDelta, 10);
          const allStudents = CLASS_DATA.periods.flatMap(p => p.students);
          const base = allStudents.find(s => s.id === sid);
          if (!base) return;
          const cur = getMergedStudent(base).mp;
          const next = Math.max(1, Math.min(10, cur + delta));
          saveStudentOverride(sid, { mp: next });
          // Optimistic update without full remount — update just the row
          const row = document.querySelector(`[data-mp-sid="${sid}"]`);
          if (row) {
            row.querySelector('.mp-val').textContent = `${next}/10`;
            row.querySelector('.mp-bar-fill').style.width = `${next * 10}%`;
            const minus = row.querySelector('.mp-minus');
            const plus  = row.querySelector('.mp-plus');
            if (minus) minus.disabled = next <= 1;
            if (plus)  plus.disabled  = next >= 10;
          }
        });
      });
    }

    document.querySelectorAll("[data-boss-tile]").forEach(btn => {
      btn.addEventListener("click", () => {
        const landId = Number(btn.dataset.bossLand);
        const tileId = Number(btn.dataset.bossTile);
        const currentlyOpen = btn.dataset.bossOpen === '1';
        setBossOpen(landId, tileId, !currentlyOpen);
        mount();
      });
    });

    // Expected Tile setting
    $("expected-tile-land") && $("expected-tile-land").addEventListener("change", e => { STATE.etLandId = Number(e.target.value) || null; mount(); });
    $("expected-tile-save") && $("expected-tile-save").addEventListener("click", () => {
      const sel = $("expected-tile-sel");
      if (!sel) return;
      const landSel = $("expected-tile-land");
      saveExpectedTile(sel.value ? Number(sel.value) : null, landSel ? Number(landSel.value) : null);
      mount();
    });

    // Collab quests toggle
    $("collab-quests-toggle") && $("collab-quests-toggle").addEventListener("click", () => {
      saveCollabQuestsEnabled(!getCollabQuestsEnabled());
      mount();
    });

    // Homework quest toggle + save
    $("hw-quest-toggle") && $("hw-quest-toggle").addEventListener("click", () => {
      const _hq = _settings && _settings.homeworkQuest;
      const _hwOn = !!(_hq && _hq.enabled && _hq.weekOf === getMondayIso(new Date()));
      if (_hwOn) {
        saveHomeworkQuest(false, null);
      } else {
        saveHomeworkQuest(true, (_hq && _hq.text) || '');
      }
      mount();
    });
    $("hw-quest-save") && $("hw-quest-save").addEventListener("click", () => {
      const ta = $("hw-quest-text");
      if (!ta) return;
      saveHomeworkQuest(true, ta.value.trim());
      mount();
    });

    // Clear progress cap buttons
    document.querySelectorAll(".clear-cap-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.capCid;
        const lid = btn.dataset.capLid;
        setProgressCap(Number(cid), Number(lid), null);
        mount();
      });
    });

    // Crafting approve / deny
    document.querySelectorAll("[data-approve-potion]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        approveCraft(parseInt(btn.dataset.approvePotion, 10));
        mount();
      });
    });
    document.querySelectorAll("[data-deny-potion]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        denyCraft(parseInt(btn.dataset.denyPotion, 10));
        mount();
      });
    });

    // Card menu items
    document.querySelectorAll("[data-reroll-name]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.rerollName, 10);
        const newName = getUniqueName();
        saveStudentOverride(sid, { characterName: newName, claimed: true });
        STATE.cardMenuSid = null;
        mount();
      });
    });
    document.querySelectorAll("[data-reveal-pin]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.revealPin, 10);
        const revealed = Object.assign({}, STATE.revealedPinSids);
        revealed[sid] = !revealed[sid];
        STATE.revealedPinSids = revealed;
        mount();
      });
    });
    document.querySelectorAll("[data-reset-pin]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.resetPin, 10);
        saveStudentOverride(sid, { customPin: null, pinSet: false });
        STATE.cardMenuSid = null;
        logActivity(sid, '🔑', 'PIN reset by teacher');
        mount();
      });
    });
    document.querySelectorAll("[data-view-map]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.viewMap, 10);
        const period = CLASS_DATA.periods[STATE.teacherPeriodIdx];
        const student = (period.students || []).find(s => s.id === sid);
        if (!student) return;
        STATE.teacherViewStudent = student;
        STATE.cardMenuSid = null;
        STATE.screen = "teacher-student-map";
        mount();
      });
    });
    document.querySelectorAll("[data-award-companion]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        STATE.companionPickerStudentId = parseInt(btn.dataset.awardCompanion, 10);
        STATE.companionPickerOpen = true;
        STATE.cardMenuSid = null;
        mount();
      });
    });
    // Companion picker overlay
    if (STATE.companionPickerOpen) {
      $("cpicker-close") && $("cpicker-close").addEventListener("click", () => {
        STATE.companionPickerOpen = false; STATE.companionPickerStudentId = null; mount();
      });
      $("cpicker-overlay") && $("cpicker-overlay").addEventListener("click", e => {
        if (e.target === $("cpicker-overlay")) { STATE.companionPickerOpen = false; STATE.companionPickerStudentId = null; mount(); }
      });
      document.querySelectorAll(".cpicker-item").forEach(item => {
        item.addEventListener("click", () => {
          const file = item.dataset.cpick;
          const sid = STATE.companionPickerStudentId;
          // Find the student across all periods
          let targetStudent = null;
          for (const p of CLASS_DATA.periods) {
            const found = p.students.find(s => s.id === sid);
            if (found) { targetStudent = found; break; }
          }
          if (targetStudent) awardCompanion(targetStudent, file);
          STATE.companionPickerOpen = false; STATE.companionPickerStudentId = null;
          const toast = document.createElement("div");
          toast.className = "toast";
          toast.textContent = `🐾 ${companionByFile(file).name} awarded!`;
          document.body.appendChild(toast);
          setTimeout(() => toast.remove(), 2500);
          mount();
        });
      });
    }
    // Gold Shop — Homework Gold per student
    document.querySelectorAll("[data-hw-gold]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.hwGold, 10);
        let stu = null;
        for (const p of CLASS_DATA.periods) { const f = p.students.find(s => s.id === sid); if (f) { stu = f; break; } }
        if (!stu) return;
        awardGold(stu, 15);
        logActivity(sid, '🪙', 'Earned 15 Gold for homework completion!');
        const t = document.createElement("div"); t.className = "toast"; t.textContent = `🪙 +15 Gold awarded to ${getMergedStudent(stu).displayName}`;
        document.body.appendChild(t); setTimeout(() => t.remove(), 2500);
        mount();
      });
    });
    // Gold Shop — Award All +15 Gold
    $("gold-award-all-btn") && $("gold-award-all-btn").addEventListener("click", () => {
      const allStudents = CLASS_DATA.periods.flatMap(p => p.students);
      allStudents.forEach(stu => {
        awardGold(stu, 15);
        logActivity(stu.id, '🪙', 'Earned 15 Gold for homework completion!');
      });
      const t = document.createElement("div"); t.className = "toast"; t.textContent = `🪙 +15 Gold awarded to all ${allStudents.length} students!`;
      document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
      mount();
    });
    // Gold Shop — Mark Fulfilled
    document.querySelectorAll("[data-fulfill-key]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        clearShopPending(btn.dataset.fulfillKey);
        mount();
      });
    });
    // Gold Shop — Item toggles
    document.querySelectorAll("[data-shop-toggle]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const itemId = btn.dataset.shopToggle;
        const currentOn = btn.dataset.shopToggleVal === '1';
        setShopItemEnabled(itemId, !currentOn);
        mount();
      });
    });
  }

  /* TEACHER EDIT */
  if (STATE.screen === "teacher-edit") {
    $("t-edit-back") && $("t-edit-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });

    /* Stat +/- */
    document.querySelectorAll(".stat-adj[data-inc]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.inc;
        if (STATE.teacherEdit[k] < 10) { STATE.teacherEdit[k]++; mount(); }
      });
    });
    document.querySelectorAll(".stat-adj[data-dec]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.dec;
        if (STATE.teacherEdit[k] > 1) { STATE.teacherEdit[k]--; mount(); }
      });
    });

    /* XP inputs — live sync into teacherEdit without full re-render */
    $("xp-inp") && $("xp-inp").addEventListener("input", e => { STATE.teacherEdit.xp = parseInt(e.target.value,10)||0; });
    $("xpnext-inp") && $("xpnext-inp").addEventListener("input", e => { STATE.teacherEdit.xpNext = parseInt(e.target.value,10)||1; });

    /* Land dropdown → refresh tile options */
    $("land-sel") && $("land-sel").addEventListener("change", e => {
      const landId = parseInt(e.target.value,10);
      STATE.teacherEdit.currentLand = landId;
      const _selLand = getLandData(landId);
      STATE.teacherEdit.currentTile = (_selLand.pathOrder || [])[0] || 1;
      const tileSel = $("tile-sel");
      if (tileSel) {
        const land = getLandData(landId);
        tileSel.innerHTML = land.tiles.map(t => {
          const ico = t.type==="dungeon"?"🏰":t.type==="boss"?"💀":t.type==="event"?"📜":t.type==="loot"?"💰":t.type==="arrival"?"🌟":t.type==="sg"?"🏕️":"📍";
          return `<option value="${t.id}">${ico} ${t.id}: ${t.name}${t.skill?" ("+t.skill+")":""}</option>`;
        }).join("");
      }
    });

    /* Remove equip chips */
    document.querySelectorAll(".chip-x[data-remove-equip]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.removeEquip;
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { equipInventory: (ov.equipInventory || []).filter(x => x !== id) });
        mount();
      });
    });
    $("add-equip-sel") && $("add-equip-sel").addEventListener("change", e => {
      if (e.target.value) { awardEquipItem(STATE.teacherStudent, e.target.value); mount(); }
    });

    /* Remove seasonal badge chips */
    document.querySelectorAll(".chip-x[data-remove-seasonal]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.removeSeasonal;
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { seasonalBadges: (ov.seasonalBadges || []).filter(x => x !== id) });
        mount();
      });
    });
    $("add-seasonal-sel") && $("add-seasonal-sel").addEventListener("change", e => {
      const v = e.target.value;
      if (v) {
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { seasonalBadges: [...new Set([...(ov.seasonalBadges || []), v])] });
        mount();
      }
    });

    /* Remove special badge chips */
    document.querySelectorAll(".chip-x[data-remove-special]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.removeSpecial;
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { specialBadges: (ov.specialBadges || []).filter(x => x !== id) });
        mount();
      });
    });
    $("add-special-sel") && $("add-special-sel").addEventListener("change", e => {
      const v = e.target.value;
      if (v) {
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { specialBadges: [...new Set([...(ov.specialBadges || []), v])] });
        mount();
      }
    });

    /* Remove item chips */
    document.querySelectorAll(".chip-x[data-remove-item]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.removeItem;
        STATE.teacherEdit.items = STATE.teacherEdit.items.filter(x => x !== k);
        mount();
      });
    });

    /* Add item */
    $("add-item-sel") && $("add-item-sel").addEventListener("change", e => {
      const v = e.target.value;
      if (v && !STATE.teacherEdit.items.includes(v)) {
        STATE.teacherEdit.items.push(v);
        mount();
      }
    });

    /* Remove boss chips */
    document.querySelectorAll(".chip-x[data-remove-boss]").forEach(btn => {
      btn.addEventListener("click", () => {
        const b = btn.dataset.removeBoss;
        STATE.teacherEdit.bosses = STATE.teacherEdit.bosses.filter(x => x !== b);
        mount();
      });
    });

    /* Add boss */
    $("add-boss-sel") && $("add-boss-sel").addEventListener("change", e => {
      const v = e.target.value;
      if (v && !STATE.teacherEdit.bosses.includes(v)) {
        STATE.teacherEdit.bosses.push(v);
        mount();
      }
    });

    /* Gold input — live save on change */
    $("gold-inp") && $("gold-inp").addEventListener("change", e => {
      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
      saveStudentOverride(STATE.teacherStudent.id, { gold: val });
    });

    /* Remove companion chip */
    document.querySelectorAll(".chip-x[data-remove-companion]").forEach(btn => {
      btn.addEventListener("click", () => {
        const file = btn.dataset.removeCompanion;
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { companions: (ov.companions || []).filter(f => f !== file) });
        mount();
      });
    });
    /* Add companion */
    $("add-companion-sel") && $("add-companion-sel").addEventListener("change", e => {
      if (e.target.value) { awardCompanion(STATE.teacherStudent, e.target.value); mount(); }
    });

    /* Remove cosmetic chip */
    document.querySelectorAll(".chip-x[data-remove-cosm]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.removeCosm;
        const ov = getOverrides().students[String(STATE.teacherStudent.id)] || {};
        saveStudentOverride(STATE.teacherStudent.id, { unlockedCosmetics: (ov.unlockedCosmetics || []).filter(c => c !== id) });
        mount();
      });
    });
    /* Add cosmetic */
    $("add-cosm-sel") && $("add-cosm-sel").addEventListener("change", e => {
      if (e.target.value) { unlockCosmetic(STATE.teacherStudent, e.target.value); mount(); }
    });

    /* Clear help flag */
    $("clear-flag-btn") && $("clear-flag-btn").addEventListener("click", () => {
      clearHelpFlag(STATE.teacherStudent.id); mount();
    });

    /* Attendance checkboxes */
    document.querySelectorAll(".t-abs-cb").forEach(cb => {
      cb.addEventListener("change", () => {
        const dt = cb.dataset.absDate;
        if (!dt || !STATE.teacherStudent) return;
        setStudentAbsence(STATE.teacherStudent.id, dt, !cb.checked);
        mount();
      });
    });

    /* Save */
    $("t-save-btn") && $("t-save-btn").addEventListener("click", () => {
      const xpVal = parseInt(($("xp-inp")||{}).value,10) || STATE.teacherEdit.xp;
      const xpNVal = parseInt(($("xpnext-inp")||{}).value,10) || STATE.teacherEdit.xpNext;
      const landSel  = $("land-sel");
      const tileSel  = $("tile-sel");
      const landVal  = landSel ? parseInt(landSel.value, 10) : (STATE.teacherEdit.currentLand ?? 1);
      const tileVal  = parseInt((tileSel||{}).value,10) || STATE.teacherEdit.currentTile || 1;
      const compTiles = Array.from({length: tileVal-1}, (_,i) => i+1);
      const extraOverrides = landVal === 0 ? { completedLand0: false } : {};
      const guildSel = $("guild-sel");
      const houseVal = guildSel ? guildSel.value : undefined;
      const _prevOv = getOverrides().students[String(STATE.teacherStudent.id)] || {};
      const prevLand = _prevOv.currentLand || 0;
      const prevHouse = getStudentHouse(_prevOv) || null;
      saveStudentOverride(STATE.teacherStudent.id, {
        xp: xpVal, xpNext: xpNVal,
        items: STATE.teacherEdit.items,
        bosses: STATE.teacherEdit.bosses,
        currentLand: landVal,
        currentTile: tileVal,
        completedTiles: compTiles,
        ...(houseVal !== undefined ? { house: houseVal || null, houseConfirmed: houseVal ? true : false } : {}),
        ...extraOverrides,
      });
      // Unlock land frames for any lands the student has now passed
      if (landVal > prevLand) {
        const stub = { id: STATE.teacherStudent.id };
        for (let lid = prevLand; lid < landVal; lid++) {
          if (lid >= 1) unlockCosmeticsForLandComplete(stub, lid);
        }
      }
      // Unlock house frame if house was just assigned (changed from previous)
      if (houseVal && houseVal !== prevHouse) {
        unlockCosmeticsForGuild(STATE.teacherStudent.id, houseVal);
      }
      STATE.screen = "teacher-dash";
      const toast = document.createElement("div");
      toast.className = "toast"; toast.textContent = "✅ Changes saved for " + getCharName(STATE.teacherStudent);
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 3000);
      mount();
    });

    $("t-reset-btn") && $("t-reset-btn").addEventListener("click", () => {
      STATE.teacherResetConfirm = true;
      mount();
    });
    $("reset-cancel-btn") && $("reset-cancel-btn").addEventListener("click", () => {
      STATE.teacherResetConfirm = false;
      mount();
    });
    $("reset-overlay") && $("reset-overlay").addEventListener("click", e => {
      if (e.target === $("reset-overlay")) { STATE.teacherResetConfirm = false; mount(); }
    });
    $("reset-confirm-btn") && $("reset-confirm-btn").addEventListener("click", () => {
      const name = getCharName(STATE.teacherStudent);
      resetStudentFull(STATE.teacherStudent.id);
      STATE.teacherResetConfirm = false;
      STATE.teacherEdit = null;
      STATE.screen = "teacher-dash";
      const toast = document.createElement("div");
      toast.className = "toast";
      toast.textContent = "☠️ " + name + " has been reset to Level 0.";
      toast.style.background = "#7F1D1D";
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 4000);
      mount();
    });
  }

  /* QUEST MAP */
  if (STATE.screen === "quest-map") {
    document.querySelectorAll("[data-open-cu-returned]").forEach(b => b.addEventListener("click", () => {
      const land = getLandData(getLandPos(STATE.student).land);
      const tile = land && land.tiles.find(t => t.id === Number(b.dataset.openCuReturned));
      if (!tile) return;
      STATE.lessonTile = tile; STATE.lessonLand = land; STATE.lessonOpenedAt = Date.now(); STATE.screen = "lesson-stop"; mount();
    }));
    $("qm-back") && $("qm-back").addEventListener("click", () => { STATE.screen = "hub"; mount(); });
    bindLevelUpOverlay();
    $("qm-help-btn") && $("qm-help-btn").addEventListener("click", () => {
      if (STATE.helpFlagged) return;
      STATE.helpModalOpen = true; mount();
      $("help-modal-input") && $("help-modal-input").focus();
    });
    bindHelpModal();
    // Sanctum return popup close
    $("sanctum-return-close") && $("sanctum-return-close").addEventListener("click", () => {
      STATE.sanctumReturnOpen = false;
      STATE.sanctumReturnLandId = null;
      mount();
    });
    $("sq-board-btn") && $("sq-board-btn").addEventListener("click", () => {
      const pos = getLandPos(STATE.student);
      const land = getLandData(pos.land);
      STATE.sqBoardOpen = true; STATE.sqBoardLandId = land.id; mount();
    });
    $("sq-board-close") && $("sq-board-close").addEventListener("click", () => { STATE.sqBoardOpen = false; mount(); });
    $("sq-board-overlay") && $("sq-board-overlay").addEventListener("click", e => { if (e.target === $("sq-board-overlay")) { STATE.sqBoardOpen = false; mount(); } });
    // View Lesson buttons in sq-board
    document.querySelectorAll(".sq-view-lesson-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const tileId = parseInt(btn.dataset.sqTile);
        const sqLandId = btn.dataset.sqLand ? parseInt(btn.dataset.sqLand) : null;
        const land = sqLandId ? LANDS.find(l => l.id === sqLandId) : null;
        const tile = land ? land.tiles.find(t => t.id === tileId) : null;
        const found = (land && tile) ? { tile, land } : LANDS.reduce((acc, l) => acc || (l.tiles.find(t => t.id === tileId) ? { tile: l.tiles.find(t => t.id === tileId), land: l } : null), null);
        if (!found) return;
        STATE.sqBoardOpen = false;
        STATE.lessonTile = found.tile;
        STATE.lessonLand = found.land;
        STATE.screen = "lesson-stop";
        mount();
      });
    });
    document.querySelectorAll(".sq-board-accept").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sqKey;
        const idx = parseInt(btn.dataset.sqIdx, 10);
        const type = btn.dataset.sqType;
        const tileId = parseInt(btn.dataset.sqTile, 10);
        const landId = btn.dataset.sqLand ? parseInt(btn.dataset.sqLand) : null;
        if (type === 'collab') {
          STATE.sqPartnerPickOpen = true;
          STATE.sqPartnerPickKey = key;
          STATE.sqPartnerPickIdx = idx;
          STATE.sqPartnerPickType = type;
          STATE.sqPartnerPickTile = tileId;
          STATE.sqPartnerPickLand = landId;
          STATE.sqPartnerPickSelected = null;
          mount();
        } else {
          const quest = resolveSoloQuest(tileId, idx);
          acceptSideQuest(STATE.student.id, tileId, type, idx, landId);
          logActivity(STATE.student.id, '📜', `Accepted quest: ${quest.title}`);
          mount();
        }
      });
    });
    // Partner picker (for collab quests from sq-board)
    if (STATE.sqPartnerPickOpen) {
      $("partner-pick-cancel") && $("partner-pick-cancel").addEventListener("click", () => { STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null; mount(); });
      $("partner-pick-overlay") && $("partner-pick-overlay").addEventListener("click", e => {
        if (e.target === $("partner-pick-overlay")) { STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null; mount(); }
      });
      document.querySelectorAll(".partner-row").forEach(row => {
        row.addEventListener("click", () => { STATE.sqPartnerPickSelected = parseInt(row.dataset.partnerId, 10); mount(); });
      });
      $("partner-pick-send") && $("partner-pick-send").addEventListener("click", () => {
        const { sqPartnerPickKey: key, sqPartnerPickIdx: idx, sqPartnerPickTile: tileId, sqPartnerPickLand: landId, sqPartnerPickSelected: recipientId } = STATE;
        if (!recipientId) return;
        const quest = COLLAB_QUESTS[idx] || COLLAB_QUESTS[0];
        acceptSideQuest(STATE.student.id, tileId, 'collab', idx, landId);
        logActivity(STATE.student.id, '🤝', `Accepted quest: ${quest.title} — awaiting partner`);
        sendQuestInvite(getMergedStudent(STATE.student), recipientId, key, quest.title, tileId, 'collab', idx, landId);
        STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null;
        mount();
      });
    }
    const qmSvg = document.querySelector(".lm-svg-wrap svg");
    qmSvg && qmSvg.addEventListener("click", e => {
      const g = e.target.closest("[data-tid]");
      if (!g) return;
      const tid  = parseInt(g.dataset.tid);
      const pos  = getLandPos(STATE.student);
      const land = getLandData(pos.land);
      const tile = land.tiles.find(t => t.id === tid);
      if (!tile) return;
      const _ts = tileState(tile, pos, false, land);
      if (_ts === "capped") { STATE.capMessageOpen = true; mount(); return; }
      if (_ts === "locked") {
        // Allow navigation to missed lesson tiles so the catch-up panel opens as primary content
        const LESSON_TYPES = new Set(["lesson","forge","studyHall","camp"]);
        if (LESSON_TYPES.has(tile.type) && (isTileMissed(STATE.student, land, tile.id) || hasCatchUpReview(STATE.student.id, land.id, tile.id))) {
          STATE.lessonTile = tile;
          STATE.lessonLand = land;
          STATE.lessonOpenedAt = Date.now();
          STATE.screen = "lesson-stop";
          mount();
          return;
        }
        if (tile.type === "boss" || tile.type === "dungeon") { STATE.bossLockedOpen = true; mount(); }
        return;
      }
      if (tile.type === "sg") {
        // Tile 3: Guild Hall — trigger reveal animation for first-timers
        if (tile.id === 3) {
          const _gOv = getOverrides().students[String(STATE.student.id)] || {};
          if (!_gOv.houseConfirmed) {
            STATE.sg0GuildReveal = "intro";
            STATE.sg0SelectedHouse = null;
            STATE.sg0Tile = tile;
            mount();
            return;
          }
        }
        // Reset NPC dialogue state when opening Tile 1 fresh (before completion)
        if (tile.id === 1) {
          const _t1pos = getLandPos(STATE.student);
          if (!(_t1pos.completed || []).includes(1)) {
            STATE.tgDialogueOpen = false;
            STATE.tgContinueReady = false;
          }
        }
        STATE.sg0Open = true;
        STATE.sg0Tile = tile;
        mount();
      } else if (tile.type === "npc") {
        STATE.npcOpen = true;
        STATE.currentNpcKey = tile.npcKey;
        mount();
      } else if (tile.type === "arrival") {
        STATE.arrivalTile = tile;
        STATE.arrivalLand = land;
        STATE.screen = "arrival-screen";
        mount();
      } else if (tile.type === "event" && isManaged(getReleaseCfg(land.id)) && !tileOpenFor(STATE.student, land.id, tile.id)) {
        STATE.lessonTile = tile; STATE.lessonLand = land; STATE.screen = "lesson-stop"; mount();   // locked card
      } else if (tile.type === "event") {
        const _evPos = getLandPos(STATE.student);
        savePreEventPosition(STATE.student.id, land.id, _evPos.tile);
        STATE.sanctumLand = land;
        STATE.lessonTile = tile;
        STATE.lessonLand = land;
        STATE.lessonOpenedAt = Date.now();
        STATE.scribeIntroOpen = true;
        STATE.sanctumTileOpen = null;
        STATE.writingEventReturnTo = 'sanctum-map';
        STATE.writingTransportDir = 'in';
        STATE.screen = "writing-transport";
        mount();
        setTimeout(() => { if (STATE.screen === "writing-transport") { STATE.screen = "sanctum-map"; mount(); } }, 2600);
      } else if (tile.type === "lesson" || tile.type === "forge" || tile.type === "studyHall" || tile.type === "camp" || (tile.type === "loot" && tile.parentTileId)) {
        STATE.lessonTile = tile;
        STATE.lessonLand = land;
        STATE.lessonOpenedAt = Date.now();
        STATE.screen = "lesson-stop";
        mount();
      } else if (tile.type === "boss" || tile.type === "dungeon") {
        STATE.bossTile = tile;
        STATE.bossLand = land;
        const _bkIntro = `${land.id}_${tile.id}`;
        STATE.bossIntroOpen = getBossStatus(STATE.student, _bkIntro) === 'not_attempted';
        STATE.screen = "boss-screen";
        mount();
      }
    });
    // Boss locked modal close
    if (STATE.bossLockedOpen) {
      const closeBossLocked = () => { STATE.bossLockedOpen = false; mount(); };
      $("boss-locked-close")     && $("boss-locked-close").addEventListener("click", closeBossLocked);
      $("boss-locked-close-btn") && $("boss-locked-close-btn").addEventListener("click", closeBossLocked);
      $("boss-locked-overlay")   && $("boss-locked-overlay").addEventListener("click", e => { if (e.target === $("boss-locked-overlay")) closeBossLocked(); });
    }
    if (STATE.capMessageOpen) {
      const closeCapMsg = () => { STATE.capMessageOpen = false; mount(); };
      $("cap-msg-close")     && $("cap-msg-close").addEventListener("click", closeCapMsg);
      $("cap-msg-close-btn") && $("cap-msg-close-btn").addEventListener("click", closeCapMsg);
      $("cap-msg-overlay")   && $("cap-msg-overlay").addEventListener("click", e => { if (e.target === $("cap-msg-overlay")) closeCapMsg(); });
    }
    // NPC modal close
    const closeNpc = () => { STATE.npcOpen = false; STATE.currentNpcKey = null; mount(); };
    $("npc-close")     && $("npc-close").addEventListener("click", closeNpc);
    $("npc-close-btn") && $("npc-close-btn").addEventListener("click", closeNpc);
    $("npc-overlay")   && $("npc-overlay").addEventListener("click", e => { if (e.target === $("npc-overlay")) closeNpc(); });
    bindHouseSelection();
    // Land 0 sg modal — Tile 1 NPC dialogue (Lumielle intro)
    $("tg-lumielle") && $("tg-lumielle").addEventListener("click", () => { STATE.tgDialogueOpen = true; mount(); });
    if (STATE.tgDialogueOpen) {
      const closeTg1Dlg = () => { STATE.tgDialogueOpen = false; STATE.tgContinueReady = true; mount(); };
      $("tg-npc-close")     && $("tg-npc-close").addEventListener("click", closeTg1Dlg);
      $("tg-npc-close-btn") && $("tg-npc-close-btn").addEventListener("click", closeTg1Dlg);
      $("tg-npc-overlay")   && $("tg-npc-overlay").addEventListener("click", e => { if (e.target === $("tg-npc-overlay")) closeTg1Dlg(); });
    }
    // Land 0 sg modal
    const closeSg = () => { STATE.sg0Open = false; STATE.sg0Tile = null; mount(); };
    $("sg-close")   && $("sg-close").addEventListener("click", closeSg);
    $("sg-overlay") && $("sg-overlay").addEventListener("click", e => { if (e.target === $("sg-overlay")) closeSg(); });
    $("sg-open-avatar") && $("sg-open-avatar").addEventListener("click", () => {
      STATE._sg0ReturnTile = STATE.sg0Tile;  // remember so we can re-open after customize
      STATE.sg0Open = false;
      STATE.sg0Tile = null;
      STATE.customizeOpen = true;
      STATE.avStep = 1;
      STATE.custTab = "avatar";
      STATE.pendingTitle = null;
      if (!STATE.genName) STATE.genName = randName();
      if (!STATE.genEpithet) STATE.genEpithet = randEpithet();
      STATE.screen = "hub";
      mount();
    });
    $("sg-complete-btn") && $("sg-complete-btn").addEventListener("click", () => {
      const tile = STATE.sg0Tile;
      if (!tile) return;
      advanceSg0Tile(STATE.student, tile.id);
      STATE.sg0Open = false;
      STATE.sg0Tile = null;
      if (tile.id === 6) {
        // Graduate to Land 1 — travel screen then hub
        const nextLand = LANDS[0];
        STATE.travelDestName = nextLand ? nextLand.name : "The Verdant Vale";
        STATE.screen = "travel-screen";
        mount();
        setTimeout(() => { STATE.screen = "quest-map"; mount(); }, 2500);
        return;
      }
      mount();
    });
  }

  if (STATE.screen === "teacher-boss-roster") {
    $("brs-back") && $("brs-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });
    // Period tabs
    document.querySelectorAll("[data-brs-pi]").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.bossRosterPeriodIdx = parseInt(btn.dataset.brsPi, 10);
        STATE.bossRosterMarks = {};
        mount();
      });
    });
    // Boss selector
    const brsSel = $("boss-roster-sel");
    brsSel && brsSel.addEventListener("change", () => {
      STATE.bossRosterKey = brsSel.value;
      STATE.bossRosterMarks = {};
      mount();
    });
    // Defeated / Retake per-student buttons
    document.querySelectorAll("[data-brs-sid]").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.brsSid;
        const mark = btn.dataset.brsMark;
        // Toggle off if already selected
        if (STATE.bossRosterMarks[sid] === mark) {
          STATE.bossRosterMarks[sid] = null;
        } else {
          STATE.bossRosterMarks[sid] = mark;
        }
        mount();
      });
    });
    // Submit
    $("brs-submit") && $("brs-submit").addEventListener("click", () => {
      const key = STATE.bossRosterKey;
      if (!key) return;
      const entries = Object.entries(STATE.bossRosterMarks).filter(([, v]) => v !== null && v !== undefined);
      entries.forEach(([sid, mark]) => {
        setBossStatus(sid, key, mark);
        if (mark === 'defeated') {
          const _keyParts = key.split('_');
          const _bossLandId = parseInt(_keyParts[0]);
          const _bossTileId = parseInt(_keyParts[1]);
          const _reteachDirs = ((_overrides[sid] || {}).reteachDirectives) || {};
          if (_reteachDirs[String(_bossTileId)]) {
            const _student = CLASS_DATA.periods.flatMap(p => p.students).find(s => String(s.id) === String(sid));
            if (_student) {
              awardXP(_student, 5);
              awardGold(_student, 5);
              clearReteachDirective(sid, _bossTileId);
              clearLessonFail(sid, _bossTileId);
              logActivity(sid, '🏆', `Reteach credit granted (+5 XP, +5 🪙)`);
            }
          }
        }
      });
      const count = entries.length;
      STATE.bossRosterMarks = {};
      STATE.screen = "teacher-dash";
      mount();
      // Show toast notification
      const toast = document.createElement("div");
      toast.className = "gold-toast";
      toast.innerHTML = `<div class="gold-pop">✅ Boss results saved for ${count} student${count !== 1 ? 's' : ''}!</div>`;
      document.body.appendChild(toast);
      setTimeout(() => { toast.classList.add("gold-toast-out"); setTimeout(() => toast.remove(), 380); }, 2000);
    });
  }

  if (STATE.screen === "teacher-judgment-hall" || STATE.screen === "teacher-flag-log") {
    $("jh-back") && $("jh-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });
    $("fl-back") && $("fl-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });
    document.querySelectorAll(".fl-guild-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.flagLogGuild = btn.dataset.flGuild || null;
        mount();
      });
    });

    // Mastery Trial Pass/Fail — teacher action from Flag Log
    document.querySelectorAll(".fl-mastery-pass").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.flSid;
        const bk  = btn.dataset.flBk;
        if (!sid || !bk) return;
        const cur = getStdBossState(sid, bk);
        setStdBossState(sid, bk, { ...cur, status:'defeated', defeatedAt: new Date().toISOString(), requestedAt: null });
        const bossNames = { duskmantle:'Duskmantle', mirrorkin:'Mirrorkin', seraphine:'Seraphine', keystone:'The Keystone' };
        logActivity(sid, '🏆', `Mastery Trial Passed — ${bossNames[bk] || bk} (trophy earned)`);
        mount();
      });
    });
    document.querySelectorAll(".fl-mastery-fail").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.flSid;
        const bk  = btn.dataset.flBk;
        if (!sid || !bk) return;
        const cur = getStdBossState(sid, bk);
        setStdBossState(sid, bk, { ...cur, status:'mastery_available', requestedAt: null });
        const bossNames = { duskmantle:'Duskmantle', mirrorkin:'Mirrorkin', seraphine:'Seraphine', keystone:'The Keystone' };
        logActivity(sid, '🔁', `Mastery Trial — ${bossNames[bk] || bk} returned to available (can request again)`);
        mount();
      });
    });

    // Flag Log — Clear button (first click = pending state)
    document.querySelectorAll(".fl-clear-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.flSid;
        const fk  = btn.dataset.flFk;
        STATE.clearFlagPending = { sid, flagKey: fk };
        mount();
      });
    });
    // Flag Log — Confirm clear
    document.querySelectorAll(".fl-clear-confirm").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.flSid;
        const fk  = btn.dataset.flFk;
        const dk  = btn.dataset.flDk || null;
        STATE.clearFlagPending = null;
        clearStudentFlag(sid, fk, dk || null);
        mount();
      });
    });
    // Flag Log — Cancel clear
    document.querySelectorAll(".fl-clear-cancel").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.clearFlagPending = null;
        mount();
      });
    });
    // Flag Log — Clear All (opens confirmation)
    document.querySelectorAll(".fl-clearall-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.clearAllFlagPending = { flagKey: btn.dataset.flClearall, count: parseInt(btn.dataset.flClearallCount, 10) };
        STATE.clearFlagPending = null;
        mount();
      });
    });
    // Flag Log — Clear All confirmed
    document.querySelectorAll(".fl-clearall-confirm-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const fk = btn.dataset.flClearallFk;
        const rows = JSON.parse(btn.dataset.flClearallRows || '[]');
        rows.forEach(({ sid, dk }) => clearStudentFlag(sid, fk, dk || null));
        STATE.clearAllFlagPending = null;
        mount();
      });
    });
    // Flag Log — Clear All cancelled
    document.querySelectorAll(".fl-clearall-cancel-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.clearAllFlagPending = null;
        mount();
      });
    });

    // +1 Demo buttons — increment demonstrationCount for standard boss (teacher-authoritative)
    document.querySelectorAll("[data-jhd-sid][data-jhd-bk]").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.jhdSid;
        const bk  = btn.dataset.jhdBk;
        const cur = getStdBossState(sid, bk);
        const curCount = typeof cur.demonstrationCount === 'number' ? cur.demonstrationCount : 0;
        if (curCount >= 3) return;
        const newCount = curCount + 1;
        setStdBossState(sid, bk, { ...cur, demonstrationCount: newCount, lastDemoAt: new Date().toISOString() });
        const medalLabel = newCount >= 3 ? 'Gold' : newCount === 2 ? 'Silver' : 'Bronze';
        logActivity(sid, MEDAL_EMOJI[getMedalLevel({ demonstrationCount: newCount })], `Mastery demo recorded: ${bk} — ${medalLabel} (${newCount}/3)`);
        mount();
      });
    });

    // Pass / Fail toggle buttons
    document.querySelectorAll("[data-jhk][data-jhr]").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.jhk;
        const result = btn.dataset.jhr;
        const cur = STATE.judgmentHallMarks[key] || {};
        // Toggle off if already selected
        if (cur.result === result) {
          STATE.judgmentHallMarks[key] = { ...cur, result: null };
        } else {
          STATE.judgmentHallMarks[key] = { ...cur, result };
        }
        mount();
      });
    });

    // Post-as-grade checkboxes (standard bosses only)
    document.querySelectorAll(".jh-grade-cb").forEach(cb => {
      cb.addEventListener("change", () => {
        const key = cb.dataset.jhk;
        const cur = STATE.judgmentHallMarks[key] || {};
        STATE.judgmentHallMarks[key] = { ...cur, postGrade: cb.checked };
      });
    });

    // Mark all pass per gate boss group
    document.querySelectorAll("[data-jh-bulk]").forEach(btn => {
      btn.addEventListener("click", () => {
        const bossKey = btn.dataset.jhBulk;
        const land = LANDS.find(l => l.id === (STATE.jhLandId || 1)) || LANDS[0];
        if (land.standardBosses?.[bossKey]) return; // std bosses use seal flow, no bulk-mark
        const periods = CLASS_DATA.periods || [];
        const allStudents = periods.flatMap(p => (p.students || []));
        allStudents.forEach(student => {
          const markKey = `${bossKey}_${student.id}`;
          const cur = STATE.judgmentHallMarks[markKey] || {};
          const state = getGateBossState(String(student.id), bossKey);
          if (state.status === 'active' || state.status === 'awaiting_judgment') {
            STATE.judgmentHallMarks[markKey] = { ...cur, result:'pass' };
          }
        });
        mount();
      });
    });

    // Land selector
    $("jh-land-sel") && $("jh-land-sel").addEventListener("change", e => {
      STATE.jhLandId = Number(e.target.value) || 1;
      mount();
    });

    // Save
    $("jh-save") && $("jh-save").addEventListener("click", () => {
      const land = LANDS.find(l => l.id === (STATE.jhLandId || 1)) || LANDS[0];
      const entries = Object.entries(STATE.judgmentHallMarks).filter(([, m]) => m && m.result);
      let count = 0;
      entries.forEach(([key, mark]) => {
        const sep = key.lastIndexOf('_');
        const bossKey = key.slice(0, sep);
        const studentId = key.slice(sep + 1);
        if (land.standardBosses?.[bossKey]) {
          // Standard boss — pass = Mastery Seal; fail = back to mastery_available (medal kept)
          const cur = getStdBossState(studentId, bossKey);
          if (mark.result === 'pass') {
            setStdBossState(studentId, bossKey, { ...cur, status:'defeated', sealAwarded:true, sealAt:new Date().toISOString() });
            logActivity(studentId, '⭐', `Mastery Seal awarded: ${bossKey}`);
          } else {
            // Fail — keep medal, reset to mastery_available so they can re-request
            if (cur.status === 'mastery_requested') {
              setStdBossState(studentId, bossKey, { ...cur, status:'mastery_available' });
            }
          }
          count++;
        } else if (land.gateBosses?.[bossKey]) {
          // Gate boss — pass = Trophy; fail = retry or no_trophy after 2 attempts
          const cur = getGateBossState(studentId, bossKey);
          if (mark.result === 'pass') {
            const firstTry = (cur.attemptCount || 1) === 1;
            setGateBossState(studentId, bossKey, { ...cur, status:'defeated', trophyEarned:true, firstTryPass:firstTry, defeatedAt:new Date().toISOString() });
            logActivity(studentId, '🏆', `Trophy earned: ${bossKey}${firstTry ? ' (1st try!)' : ''}`);
          } else {
            const attempts = cur.attemptCount || 1;
            if (attempts >= 2) {
              setGateBossState(studentId, bossKey, { ...cur, status:'no_trophy', noTrophyAt:new Date().toISOString() });
              logActivity(studentId, '❌', `No trophy — ${bossKey} (2 attempts used)`);
            } else {
              setGateBossState(studentId, bossKey, { ...cur, status:'active', attemptCount:attempts + 1 });
            }
          }
          count++;
        }
      });
      STATE.judgmentHallMarks = {};
      STATE.screen = "teacher-dash";
      mount();
      const toast = document.createElement("div");
      toast.className = "gold-toast";
      toast.innerHTML = `<div class="gold-pop">⚖️ Judgment Hall saved — ${count} student${count !== 1 ? 's' : ''} updated!</div>`;
      document.body.appendChild(toast);
      setTimeout(() => { toast.classList.add("gold-toast-out"); setTimeout(() => toast.remove(), 380); }, 2400);
    });

    // Gatekeeper Excellence Bonus — awards legendary loot to the student (teacher-triggered, no auto logic)
    document.querySelectorAll("[data-jhk-exc]").forEach(btn => {
      btn.addEventListener("click", () => {
        const markKey = btn.dataset.jhkExc;
        if (STATE.jhExcellenceAwarded[markKey]) return;
        const studentId = btn.dataset.excSid;
        const allPeriods = (CLASS_DATA && CLASS_DATA.periods) || [];
        let foundStudent = null;
        for (const p of allPeriods) {
          foundStudent = (p.students || []).find(s => String(s.id) === studentId);
          if (foundStudent) break;
        }
        if (!foundStudent) return;
        STATE.jhExcellenceAwarded[markKey] = true;
        const land = LANDS.find(l => l.id === (STATE.jhLandId || 1)) || LANDS[0];
        awardFromPool(foundStudent, land.name, 'legendary');
        logActivity(studentId, '⭐', 'Gatekeeper Excellence Bonus awarded');
        mount();
      });
    });
  }

  if (STATE.screen === "teacher-content-links") {
    $("tcl-back") && $("tcl-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });
    $("tcl-land-sel") && $("tcl-land-sel").addEventListener("change", e => {
      STATE.teacherLinksLandId = Number(e.target.value) || 1;
      mount();
    });

    const _tclLand = LANDS.find(l => l.id === (STATE.teacherLinksLandId || getMostCommonStudentLand().id)) || LANDS[0];
    const _tclTiles = getLandContentTiles(_tclLand);
    const N = _tclTiles.length;

    const _parseLinks = val => val.split('\n').map(s => s.trim()).filter(s => s.length > 0);

    const _updateWgStatus = () => {
      const wgTA = $("tcl-wg-paste");
      const st   = $("tcl-wg-status");
      const btn  = $("tcl-save-wg-bulk");
      if (!wgTA || !st || !btn) return;
      const links = _parseLinks(wgTA.value);
      const M = links.length;
      if (!wgTA.value.trim()) { st.textContent = ''; btn.disabled = true; return; }
      if (M === N) {
        st.innerHTML = `<span class="tcl-status-ok">✓ ${M} link${M!==1?'s':''} — matches ${N} sessions</span>`;
        btn.disabled = false;
      } else {
        st.innerHTML = `<span class="tcl-status-err">⚠ ${M} link${M!==1?'s':''} pasted, ${N} sessions — must match before saving</span>`;
        btn.disabled = true;
      }
    };
    const _updatePearStatus = () => {
      const pTA  = $("tcl-pear-paste");
      const st   = $("tcl-pear-status");
      const btn  = $("tcl-save-pear-bulk");
      if (!pTA || !st || !btn) return;
      const links = _parseLinks(pTA.value);
      const M = links.length;
      if (!pTA.value.trim()) { st.textContent = ''; btn.disabled = true; return; }
      if (M === N) {
        st.innerHTML = `<span class="tcl-status-ok">✓ ${M} link${M!==1?'s':''} — matches ${N} sessions</span>`;
        btn.disabled = false;
      } else {
        st.innerHTML = `<span class="tcl-status-err">⚠ ${M} link${M!==1?'s':''} pasted, ${N} sessions — must match before saving</span>`;
        btn.disabled = true;
      }
    };

    $("tcl-wg-paste")   && $("tcl-wg-paste").addEventListener("input", _updateWgStatus);
    $("tcl-pear-paste") && $("tcl-pear-paste").addEventListener("input", _updatePearStatus);

    $("tcl-save-wg-bulk") && $("tcl-save-wg-bulk").addEventListener("click", () => {
      const links = _parseLinks($("tcl-wg-paste").value);
      if (links.length !== N) return;
      saveTileLinksBulk(_tclLand.id, _tclTiles, 'wayground', links);
      $("tcl-wg-paste").value = '';
      $("tcl-wg-status").innerHTML = '<span class="tcl-status-ok">✓ Saved!</span>';
      $("tcl-save-wg-bulk").disabled = true;
      // Update individual row inputs without full remount
      _tclTiles.forEach((t, i) => {
        const inp = document.querySelector(`.tcl-wg-url[data-tile-id="${t.id}"]`);
        if (inp) inp.value = links[i];
      });
    });

    $("tcl-save-pear-bulk") && $("tcl-save-pear-bulk").addEventListener("click", () => {
      const links = _parseLinks($("tcl-pear-paste").value);
      if (links.length !== N) return;
      saveTileLinksBulk(_tclLand.id, _tclTiles, 'pear', links);
      $("tcl-pear-paste").value = '';
      $("tcl-pear-status").innerHTML = '<span class="tcl-status-ok">✓ Saved!</span>';
      $("tcl-save-pear-bulk").disabled = true;
      _tclTiles.forEach((t, i) => {
        const inp = document.querySelector(`.tcl-pear-url[data-tile-id="${t.id}"]`);
        if (inp) inp.value = links[i];
      });
    });

    document.querySelectorAll(".tcl-save-one-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const tileId = Number(btn.dataset.tileId);
        const field  = btn.dataset.field;
        const inp    = document.querySelector(`.tcl-url[data-tile-id="${tileId}"][data-field="${field}"]`);
        const url    = inp ? inp.value.trim() : '';
        saveTileLink(_tclLand.id, tileId, field, url);
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = 'Save'; }, 1800);
      });
    });
  }

  if (STATE.screen === "teacher-lesson-schedule") {
    $("tls-back") && $("tls-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });
    // Lesson Release (teacher). Each click is one multi-path update on settings/lessonRelease/{land}.
    {
      const _rl = () => LANDS.find(l => l.id === (STATE.tlsLandId || getMostCommonStudentLand().id)) || LANDS[0];
      const _keep = () => { const w = document.querySelector('.t-dash-screen'); return w ? w.scrollTop : 0; };
      const _redraw = y => { mount(); const w = document.querySelector('.t-dash-screen'); if (w) w.scrollTop = y; };
      // Step 1 shows the confirmation list (nothing saved). Step 2 saves exactly what was listed.
      $("trl-enable") && $("trl-enable").addEventListener("click", () => { const y = _keep(); STATE.trlConfirmLand = _rl().id; _redraw(y); });
      $("trl-enable-cancel") && $("trl-enable-cancel").addEventListener("click", () => { const y = _keep(); STATE.trlConfirmLand = null; _redraw(y); });
      $("trl-enable-confirm") && $("trl-enable-confirm").addEventListener("click", () => {
        const land = _rl(); const y = _keep();
        if (STATE.trlConfirmLand !== land.id) return;
        STATE.trlConfirmLand = null;
        saveReleasePlan(land.id, releasePreview(land).plan);
        _redraw(y);
      });
      $("trl-more") && $("trl-more").addEventListener("click", () => { const y = _keep(); STATE.trlShowAll = !STATE.trlShowAll; _redraw(y); });
      $("trl-disable") && $("trl-disable").addEventListener("click", () => { const y = _keep(); saveReleasePlan(_rl().id, planDisable()); _redraw(y); });
      document.querySelectorAll("[data-rel-all]").forEach(b => b.addEventListener("click", () => {
        const [tid, on] = b.dataset.relAll.split('|').map(Number); const y = _keep();
        saveReleasePlan(_rl().id, planSetAll(tid, !!on, CLASS_IDS, dateReleasedFor(_rl().id, tid)));
        _redraw(y);
      }));
      document.querySelectorAll("[data-rel-period]").forEach(b => b.addEventListener("click", () => {
        const [tid, cid] = b.dataset.relPeriod.split('|').map(Number); const land = _rl(); const y = _keep();
        saveReleasePlan(land.id, planTogglePeriod(getReleaseCfg(land.id), cid, tid, dateReleasedFor(land.id, tid)));
        _redraw(y);
      }));
      document.querySelectorAll("[data-rel-preview]").forEach(b => b.addEventListener("click", () => openLessonPreview(_rl().id, Number(b.dataset.relPreview), 'teacher-lesson-schedule')));
    }
    $("tls-land-sel") && $("tls-land-sel").addEventListener("change", e => {
      STATE.tlsLandId = Number(e.target.value) || 1;
      mount();
    });
    document.querySelectorAll(".tls-save-btn[data-save-tid]").forEach(btn => {
      btn.addEventListener("click", () => {
        const tid = Number(btn.dataset.saveTid);
        const row = btn.closest("tr[data-tid]");
        if (!row) return;
        row.querySelectorAll("[data-tid][data-field]").forEach(inp => {
          const field = inp.dataset.field;
          const val   = inp.value.trim();
          const _lid = STATE.tlsLandId || getMostCommonStudentLand().id;
          saveLessonScheduleField(_lid, tid, field, val || null);
          // Lesson links also go to Content Links, which is what students' buttons use.
          if (field === 'wayground' || field === 'pear') saveTileLink(_lid, tid, field, val || null);
        });
        btn.textContent = '✓ Saved';
        setTimeout(() => { btn.textContent = 'Save'; }, 2000);
      });
    });
  }

  if (STATE.screen === "writing-event") {
    $("we-back") && $("we-back").addEventListener("click", () => {
      STATE.screen = STATE.writingEventReturnTo === 'sanctum-map' ? "sanctum-map" : "quest-map";
      mount();
    });

    // Scribe intro overlay close
    $("scribe-intro-close") && $("scribe-intro-close").addEventListener("click", () => { STATE.scribeIntroOpen = false; mount(); });
    $("scribe-intro-overlay") && $("scribe-intro-overlay").addEventListener("click", e => { if (e.target === $("scribe-intro-overlay")) { STATE.scribeIntroOpen = false; mount(); } });

    // Checkbox toggle — save state and re-render button live
    document.querySelectorAll(".we-cb").forEach(cb => {
      cb.addEventListener("change", () => {
        const tile = STATE.lessonTile;
        if (!tile) return;
        saveTaskCheck(STATE.student.id, tile.id, "event", parseInt(cb.dataset.idx), cb.checked);
        // Update UI without full remount for responsiveness
        const label = cb.closest(".we-check-item");
        if (label) {
          label.classList.toggle("checked", cb.checked);
          const icon = label.querySelector(".we-check-icon");
          if (icon) icon.textContent = cb.checked ? "✓" : "";
        }
        // Re-check if all done and update button
        const land = STATE.lessonLand || LANDS[0];
        const we   = CLASS_DATA && CLASS_DATA.writingEvents && CLASS_DATA.writingEvents["land" + land.id];
        const prog = getTaskProgress(STATE.student.id, tile.id);
        const checks = prog.event || [];
        const allDone = we && we.checklist.every((_, i) => checks[i]);
        const btn = $("we-ready-btn");
        if (btn) {
          btn.disabled = !allDone;
          btn.classList.toggle("disabled", !allDone);
          btn.textContent = allDone ? '⚔ My Battle Is Complete' : 'Check off all items to continue';
        }
      });
    });

    $("we-ready-btn") && $("we-ready-btn").addEventListener("click", () => {
      const tile = STATE.lessonTile;
      const land = STATE.lessonLand || LANDS[0];
      if (!tile) return;
      const we  = CLASS_DATA && CLASS_DATA.writingEvents && CLASS_DATA.writingEvents["land" + land.id];
      const prog = getTaskProgress(STATE.student.id, tile.id);
      const checks = prog.event || [];
      const allDone = we && we.checklist.every((_, i) => checks[i]);
      if (!allDone) return;
      setWriteStatus(STATE.student.id, land.id, 'submitted');
      mount();
    });

    $("we-confirm-btn") && $("we-confirm-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const tile = STATE.lessonTile;
      const land = STATE.lessonLand || LANDS[0];
      const student = STATE.student;
      if (!tile) return;
      setWriteStatus(student.id, land.id, 'confirmed');
      const timeOnPage = Math.round((Date.now() - (STATE.lessonOpenedAt || Date.now())) / 1000);
      const { levelsGained, newLevel } = awardXP(student, tileXP(tile));
      saveTileCompletion(student.id, tile.id, timeOnPage);
      completeBranchTile(student, tile.id);
      advanceStudentTile(student, land);
      awardGold(student, 15);
      logActivity(student.id, '📜', `Completed The Scribe's Calling on ${land.name}!`);
      STATE.writingTransportDir = 'out';
      STATE.sanctumReturnOpen = true;
      STATE.sanctumReturnLandId = land.id;
      showXPCelebration(tileXP(tile), levelsGained, newLevel, () => {
        STATE.screen = "writing-transport"; mount();
        setTimeout(() => {
          if (STATE.screen === "writing-transport") {
            STATE.writingEventReturnTo = 'quest-map';
            STATE.screen = "quest-map";
            mount();
          }
        }, 2600);
      });
    });

    $("we-resubmit-btn") && $("we-resubmit-btn").addEventListener("click", () => {
      const land = STATE.lessonLand || LANDS[0];
      setWriteStatus(STATE.student.id, land.id, 'not_attempted');
      mount();
    });
  }

  if (STATE.screen === "sanctum-map") {
    $("sanctum-back") && $("sanctum-back").addEventListener("click", () => { STATE.screen = "quest-map"; mount(); });

    $("scribe-intro-close") && $("scribe-intro-close").addEventListener("click", () => { STATE.scribeIntroOpen = false; mount(); });
    $("scribe-intro-overlay") && $("scribe-intro-overlay").addEventListener("click", e => {
      if (e.target === $("scribe-intro-overlay")) { STATE.scribeIntroOpen = false; mount(); }
    });

    // Station tile clicks
    document.querySelectorAll(".st-tile-click[data-st]").forEach(el => {
      el.addEventListener("click", () => {
        const stId = parseInt(el.dataset.st, 10);
        const land = STATE.sanctumLand || STATE.lessonLand || LANDS[0];
        if (stId === 5) {
          const ws = getWriteStatus(STATE.student, land.id);
          if (ws === 'submitted' || ws === 'approved' || ws === 'revision') {
            // Teacher has responded — go to writing-event to see status
            STATE.writingEventReturnTo = 'sanctum-map';
            STATE.screen = "writing-event";
            mount();
            return;
          }
        }
        STATE.sanctumTileOpen = stId;
        mount();
      });
    });

    // Checklist checkbox toggles — persist bit and re-render
    document.querySelectorAll(".st-checkbox").forEach(cb => {
      cb.addEventListener("change", () => {
        const land = STATE.sanctumLand || STATE.lessonLand || LANDS[0];
        const stId = STATE.sanctumTileOpen;
        if (!stId) return;
        let bits = getSanctumChecklist(STATE.student, land.id, stId);
        const idx = parseInt(cb.dataset.idx, 10);
        if (cb.checked) bits |= (1 << idx);
        else bits &= ~(1 << idx);
        setSanctumChecklist(STATE.student.id, land.id, stId, bits);
        mount();
      });
    });

    // Station continue button
    $("st-continue-btn") && $("st-continue-btn").addEventListener("click", () => {
      const land = STATE.sanctumLand || STATE.lessonLand || LANDS[0];
      const stId = STATE.sanctumTileOpen;
      if (!stId) return;
      const bits = getSanctumChecklist(STATE.student, land.id, stId);
      if (bits !== 31) return;
      if (stId === 5) {
        // Tile 5 complete — submit to scribe (triggers holding state)
        setWriteStatus(STATE.student.id, land.id, 'submitted');
        const cur = getSanctumProgress(STATE.student, land.id);
        if (5 > cur) setSanctumProgress(STATE.student.id, land.id, 5);
        STATE.sanctumTileOpen = null;
        mount();
      } else {
        const cur = getSanctumProgress(STATE.student, land.id);
        if (stId > cur) setSanctumProgress(STATE.student.id, land.id, stId);
        STATE.sanctumTileOpen = null;
        mount();
      }
    });

    $("st-modal-overlay") && $("st-modal-overlay").addEventListener("click", e => {
      if (e.target === $("st-modal-overlay")) { STATE.sanctumTileOpen = null; mount(); }
    });
  }

  if (STATE.screen === "arrival-screen") {
    document.querySelectorAll("[data-gate-carving]").forEach(b => b.addEventListener("click", () => {
      STATE.gateCarving = b.dataset.gateCarving; mount();
      document.querySelector(".gate-prompt")?.scrollIntoView({ block: "center", behavior: "smooth" });
    }));
    $("arrival-begin") && $("arrival-begin").addEventListener("click", () => {
      const tile = STATE.arrivalTile;
      const land = STATE.arrivalLand || LANDS[0];
      if (!tile) return;
      // Gate story button says "Begin today's lesson": go there when it's available, else the map.
      const isGate = !!$("arrival-begin").dataset.gateBegin;
      const next = () => {
        STATE.gateCarving = null;
        const info = isGate ? getTodaysLessonInfo(STATE.student) : null;
        if (info && info.status === 'ok' && !(info.relation === 'ahead' && !(info.move && info.move.safe))) openTodaysLesson(false);
        else { STATE.screen = "quest-map"; mount(); }
      };
      const pos = getLandPos(STATE.student);
      if (!(pos.completed || []).includes(tile.id)) {
        const { levelsGained, newLevel } = awardXP(STATE.student, 5);
        completeBranchTile(STATE.student, tile.id);
        advanceStudentTile(STATE.student, land);
        showXPCelebration(5, levelsGained, newLevel, next);
      } else {
        next();
      }
    });
  }

  if (STATE.screen === "realm-complete") {
    $("rc-return-btn") && $("rc-return-btn").addEventListener("click", () => { STATE.screen = "quest-map"; mount(); });
  }

  if (STATE.screen === "boss-screen") {
    $("boss-back") && $("boss-back").addEventListener("click", () => { STATE.screen = "quest-map"; mount(); });
    // Boss intro overlay close
    $("boss-intro-close") && $("boss-intro-close").addEventListener("click", () => { STATE.bossIntroOpen = false; mount(); });
    $("boss-intro-overlay") && $("boss-intro-overlay").addEventListener("click", e => { if (e.target === $("boss-intro-overlay")) { STATE.bossIntroOpen = false; mount(); } });
    // "My Battle Is Complete"
    $("boss-complete-btn") && $("boss-complete-btn").addEventListener("click", () => {
      const tile = STATE.bossTile;
      const land = STATE.bossLand || LANDS[0];
      const student = STATE.student;
      if (!tile) return;
      if (tile.type === 'dungeon') {
        // Dungeon (Warden): submit for teacher review as before
        setBossStatus(student.id, `${land.id}_${tile.id}`, 'submitted');
        mount();
        return;
      }
      // Standard boss: immediately award full rewards — no teacher judgment step
      const bossKey = `${land.id}_${tile.id}`;
      const isFirstBoss = !hasCompletedAnyBoss(student);
      setBossStatus(student.id, bossKey, 'confirmed');
      const pos = getLandPos(student);
      const completed = [...(pos.completed||[])];
      if (!completed.includes(tile.id)) completed.push(tile.id);
      saveStudentOverride(student.id, { completedTiles: completed });
      logActivity(student.id, '⚔️', `Defeated ${tile.name}!`);
      const _pathOrder = land.pathOrder || [];
      const _isFinalBoss = _pathOrder.length > 0 && tile.id === _pathOrder[_pathOrder.length - 1];
      advanceStudentTile(student, land);
      unlockCosmeticsForBoss(student, tile.name);
      const _bossLandName = land && land.name;
      const { levelsGained: _bossLvl, newLevel: _bossNewLvl } = awardXP(student, 15);
      awardGold(student, 15);
      awardMaterialDrop(student, 1);
      logActivity(student.id, '🪙', `Earned 15 Gold + 15 XP for defeating ${tile.name}!`);
      if (_bossLvl > 0) logActivity(student.id, '⬆️', `Reached Level ${_bossNewLvl}!`);
      const _afterBossGold = _isFinalBoss
        ? () => triggerLandTravel(student, land)
        : () => { STATE.screen = "quest-map"; mount(); };
      let companionFile = null;
      if (isFirstBoss) {
        companionFile = randFrom(companionsByRarity("common")).file;
      }
      const _doBossLoot = () => {
        if (_bossLandName) {
          awardFromPool(student, _bossLandName, 'epic');
          awardSeasonalBadge(student);
          checkAndAwardSpecialBadges(student);
        }
        const _afterXP = () => showXPCelebration(15, _bossLvl, _bossNewLvl, () => showGoldToast(15, _afterBossGold));
        if (companionFile) {
          awardCompanion(student, companionFile);
          showCompanionReveal(companionFile, _afterXP);
        } else {
          _afterXP();
        }
      };
      if (!tryMysteryDrop(student, 'boss', _doBossLoot)) _doBossLoot();
    });
    $("boss-fight-btn") && $("boss-fight-btn").addEventListener("click", () => {
      const url = STATE.bossTile?.pearUrl || "https://app.peardeck.com";
      window.open(url, "_blank", "noopener");
    });
    $("boss-confirm-btn") && $("boss-confirm-btn").addEventListener("click", () => {
      const tile = STATE.bossTile;
      const land = STATE.bossLand || LANDS[0];
      const student = STATE.student;
      const bossKey = `${land.id}_${tile.id}`;
      const isDungeon = tile.type === "dungeon";
      const isFirstBoss = !hasCompletedAnyBoss(student);
      // Capture current status before overwriting — needed to fork rewards for defeated vs. win
      const _prevBossStatus = getBossStatus(student, bossKey);
      const _bossDefeated = _prevBossStatus === 'defeated';
      if (!_bossDefeated) setBossStatus(student.id, bossKey, 'confirmed');
      // Advance the student past this tile
      const pos = getLandPos(student);
      const completed = [...(pos.completed||[])];
      if (!completed.includes(tile.id)) completed.push(tile.id);
      saveStudentOverride(student.id, { completedTiles: completed });
      logActivity(student.id, isDungeon ? '🏰' : '⚔️', `Defeated ${tile.name}!`);
      // Detect final land boss (last tile in pathOrder)
      const _pathOrder = land.pathOrder || [];
      const _isFinalBoss = _pathOrder.length > 0 && tile.id === _pathOrder[_pathOrder.length - 1];
      advanceStudentTile(student, land);
      // Cosmetics unlock for boss/dungeon defeat
      unlockCosmeticsForBoss(student, tile.name);
      // Loot drops
      const _bossLandName = land && land.name;
      const _afterBossNav = _isFinalBoss
        ? () => triggerLandTravel(student, land)
        : () => { STATE.screen = "quest-map"; mount(); };
      if (_bossDefeated) {
        const { levelsGained: _defLvl, newLevel: _defNewLvl } = awardXP(student, 2);
        awardGold(student, 2);
        logActivity(student.id, '📚', `${tile.name} — Not defeated this time (+2 XP, +2 🪙)`);
        showXPCelebration(2, _defLvl, _defNewLvl, () => showGoldToast(2, _afterBossNav));
        return;
      }
      const { levelsGained: _winLvl, newLevel: _winNewLvl } = awardXP(student, 15);
      awardGold(student, 15);
      awardMaterialDrop(student, 1);
      logActivity(student.id, '🪙', `Earned 15 Gold + 15 XP for defeating ${tile.name}!`);
      if (_winLvl > 0) logActivity(student.id, '⬆️', `Reached Level ${_winNewLvl}!`);
      let companionFile = null;
      if (isDungeon) {
        companionFile = randFrom(companionsByRarity("rare")).file;
      } else if (isFirstBoss) {
        companionFile = randFrom(companionsByRarity("common")).file;
      }
      const _doBossLoot = () => {
        if (_bossLandName) {
          if (isDungeon) awardFromPool(student, _bossLandName, 'legendary');
          else awardFromPool(student, _bossLandName, 'epic');
          awardSeasonalBadge(student);
          checkAndAwardSpecialBadges(student);
        }
        const _afterXP = () => showXPCelebration(15, _winLvl, _winNewLvl, () => showGoldToast(15, _afterBossNav));
        if (companionFile) {
          awardCompanion(student, companionFile);
          showCompanionReveal(companionFile, _afterXP);
        } else {
          _afterXP();
        }
      };
      if (!tryMysteryDrop(student, 'boss', _doBossLoot)) _doBossLoot();
    });
  }

  if (STATE.screen === "lesson-stop") {
    // Open a missed lesson from today's lesson page (same screen the map opens for missed tiles)
    document.querySelectorAll("[data-open-missed]").forEach(b => b.addEventListener("click", () => {
      const land = STATE.lessonLand;
      const t = land && land.tiles.find(x => x.id === Number(b.dataset.openMissed));
      if (!t || !isTileMissed(STATE.student, land, t.id)) return;
      STATE.lessonTile = t; STATE.lessonOpenedAt = Date.now(); STATE.catchUpOpen = false;
      mount(); window.scrollTo(0, 0);
    }));
    $("ls-help-btn") && $("ls-help-btn").addEventListener("click", () => {
      if (STATE.helpFlagged || STATE.lessonPreview) return;
      STATE.helpModalOpen = true; mount();
      $("help-modal-input") && $("help-modal-input").focus();
    });
    bindHelpModal();
    document.querySelectorAll(".ls-back-btn").forEach(btn => btn.addEventListener("click", () => {
      STATE.sqPartnerPickOpen = false; STATE.catchUpOpen = false;
      if (STATE.lessonPreview) { STATE.lessonPreview = false; STATE.lessonPreviewCatchUp = false; STATE.cu3 = null; STATE.screen = STATE.lessonPreviewReturn || 'teacher-lesson-schedule'; mount(); return; }
      STATE.screen = "quest-map"; mount();
    }));
    document.querySelectorAll("[data-preview-cu]").forEach(b => b.addEventListener("click", () => { STATE.lessonPreviewCatchUp = b.dataset.previewCu === '1'; STATE.cu3 = null; mount(); }));

    // Camp tile flow
    $("camp-task-check") && $("camp-task-check").addEventListener("change", e => {
      if (lessonActionBlocked()) { e.target.checked = !e.target.checked; return; }
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      if (!student || !tile) return;
      saveTaskCheck(student.id, tile.id, 'campTask', 0, e.target.checked);
      mount();
    });
    $("camp-complete-btn") && $("camp-complete-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      const land    = STATE.lessonLand || LANDS[0];
      if (!student || !tile) return;
      const pos = getLandPos(student);
      if ((pos.completed || []).includes(tile.id) || pos.tile !== tile.id) return;
      saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });
      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(student, tile.id, land);
      const xp = 10, gold = 5;
      const _lvl = awardXP(student, xp);
      awardGold(student, gold);
      logActivity(student.id, '⛺', `Completed ${tile.name}${tile.sessionTitle ? ': ' + tile.sessionTitle : ''} (+${xp} XP, +${gold} 🪙)`);
      if (_lvl.levelsGained > 0) logActivity(student.id, '⬆️', `Reached Level ${_lvl.newLevel}!`);
      showXPCelebration(xp, _lvl.levelsGained, _lvl.newLevel, () => showGoldToast(gold, () => {
        advanceStudentTile(student, land);
        STATE.screen = "quest-map";
        mount();
      }));
    });

    // Study Hall tile flow
    $("sh-complete-btn") && $("sh-complete-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      const land    = STATE.lessonLand || LANDS[0];
      if (!student || !tile) return;
      const pos = getLandPos(student);
      if ((pos.completed || []).includes(tile.id) || pos.tile !== tile.id) return;
      saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });
      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(student, tile.id, land);
      const xp = 10, gold = 5;
      const _lvl = awardXP(student, xp);
      awardGold(student, gold);
      logActivity(student.id, '⚔️', `Completed ${tile.name}${tile.sessionTitle ? ': ' + tile.sessionTitle : ''} (+${xp} XP, +${gold} 🪙)`);
      if (_lvl.levelsGained > 0) logActivity(student.id, '⬆️', `Reached Level ${_lvl.newLevel}!`);
      showXPCelebration(xp, _lvl.levelsGained, _lvl.newLevel, () => showGoldToast(gold, () => {
        advanceStudentTile(student, land);
        STATE.screen = "quest-map";
        mount();
      }));
    });

    // Loot encounter navigation (in-memory STATE.lootEnc only — no Firebase writes;
    // the final step's #loot-claim-btn is handled by the existing claim handler below)
    if (STATE.lootEnc) {
      const _encGo = step => { Object.assign(STATE.lootEnc, step); mount(); document.querySelector(".ls-card")?.scrollIntoView({ block:"start" }); };
      document.querySelectorAll("[data-enc-go]").forEach(b => b.addEventListener("click", () => _encGo({ step: b.dataset.encGo, objId:null, actionIdx:null })));
      document.querySelectorAll("[data-enc-obj]").forEach(b => b.addEventListener("click", () => _encGo({ step:"object", objId: b.dataset.encObj, actionIdx:null })));
      document.querySelectorAll("[data-enc-act]").forEach(b => b.addEventListener("click", () => {
        const es = STATE.lootEnc;
        es.found = Object.assign({}, es.found, { [es.objId]: true });
        _encGo({ actionIdx: parseInt(b.dataset.encAct, 10) });
      }));
      document.querySelectorAll("[data-enc-pet]").forEach(b => b.addEventListener("click", () => { STATE.lootEnc.petShown = true; mount(); }));
    }

    // Loot tile flow
    document.querySelectorAll('input[type="radio"][name^="loot-q"]').forEach(radio => {
      radio.addEventListener("change", e => {
        const student = STATE.student;
        const tile    = STATE.lessonTile;
        if (!student || !tile) return;
        const qi = parseInt(e.target.name.replace("loot-q", ""), 10);
        const val = parseInt(e.target.value, 10);
        const ov = getOverrides();
        const st = ov.students[String(student.id)] || {};
        const tp = Object.assign({}, st.taskProgress || {});
        const td = Object.assign({}, tp[String(tile.id)] || {});
        const lootAnswers = Object.assign({}, td.lootAnswers || {});
        lootAnswers[qi] = val;
        td.lootAnswers = lootAnswers;
        tp[String(tile.id)] = td;
        saveStudentOverride(student.id, { taskProgress: tp });
      });
    });
    $("loot-submit-btn") && $("loot-submit-btn").addEventListener("click", () => {
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      if (!student || !tile) return;
      const challenge = LOOT_CHALLENGES[tile.id];
      if (!challenge) return;
      const ov2 = getOverrides();
      const st2 = ov2.students[String(student.id)] || {};
      const tp = Object.assign({}, st2.taskProgress || {});
      const tileProg = Object.assign({}, tp[String(tile.id)] || {});
      const lootAnswers = tileProg.lootAnswers || {};
      let score = 0;
      challenge.questions.forEach((q, qi) => { if (lootAnswers[qi] === q.answer) score++; });
      tp[String(tile.id)] = Object.assign({}, tileProg, { lootSubmitted: true, lootScore: score });
      saveStudentOverride(student.id, { taskProgress: tp });
      mount();
    });
    $("loot-claim-btn") && $("loot-claim-btn").addEventListener("click", () => {
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      const land    = STATE.lessonLand || LANDS[0];
      if (!student || !tile) return;
      const pos = getLandPos(student);
      if ((pos.completed || []).includes(tile.id)) return;
      saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });
      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(student, tile.id, land);
      const xp = 10, gold = 10;
      const { levelsGained: _lootLvl, newLevel: _lootNewLvl } = awardXP(student, xp);
      awardGold(student, gold);
      awardMaterialDrop(student, 1);
      logActivity(student.id, '💰', `Claimed loot from ${tile.name} (+${xp} XP, +${gold} 🪙)`);
      if (_lootLvl > 0) logActivity(student.id, '⬆️', `Reached Level ${_lootNewLvl}!`);
      showXPCelebration(xp, _lootLvl, _lootNewLvl, () => showGoldToast(gold, () => {
        completeBranchTile(student, tile.id);
        STATE.screen = "quest-map";
        mount();
      }));
    });

    // Training Grounds NPC tutorial
    $("tg-lumielle") && $("tg-lumielle").addEventListener("click", () => { STATE.tgDialogueOpen = true; mount(); });
    if (STATE.tgDialogueOpen) {
      const closeTgDlg = () => { STATE.tgDialogueOpen = false; STATE.tgContinueReady = true; mount(); };
      $("tg-npc-close")     && $("tg-npc-close").addEventListener("click", closeTgDlg);
      $("tg-npc-close-btn") && $("tg-npc-close-btn").addEventListener("click", closeTgDlg);
      $("tg-npc-overlay")   && $("tg-npc-overlay").addEventListener("click", e => { if (e.target === $("tg-npc-overlay")) closeTgDlg(); });
    }
    // Partner picker modal
    if (STATE.sqPartnerPickOpen) {
      $("partner-pick-cancel") && $("partner-pick-cancel").addEventListener("click", () => { STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null; mount(); });
      $("partner-pick-overlay") && $("partner-pick-overlay").addEventListener("click", e => {
        if (e.target === $("partner-pick-overlay")) { STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null; mount(); }
      });
      document.querySelectorAll(".partner-row").forEach(row => {
        row.addEventListener("click", () => {
          STATE.sqPartnerPickSelected = parseInt(row.dataset.partnerId, 10);
          mount();
        });
      });
      $("partner-pick-send") && $("partner-pick-send").addEventListener("click", () => {
        const { sqPartnerPickKey: key, sqPartnerPickIdx: idx, sqPartnerPickTile: tileId, sqPartnerPickLand: landId, sqPartnerPickSelected: recipientId } = STATE;
        if (!recipientId) return;
        const quest = COLLAB_QUESTS[idx] || COLLAB_QUESTS[0];
        // Sender's quest becomes Active
        acceptSideQuest(STATE.student.id, tileId, 'collab', idx, landId);
        logActivity(STATE.student.id, '🤝', `Accepted quest: ${quest.title} — awaiting partner`);
        // Send invite to recipient
        sendQuestInvite(getMergedStudent(STATE.student), recipientId, key, quest.title, tileId, 'collab', idx, landId);
        STATE.sqPartnerPickOpen = false; STATE.sqPartnerPickSelected = null;
        mount();
      });
    }
    $("gk-begin-btn") && $("gk-begin-btn").addEventListener("click", () => {
      const b = $("gk-begin-btn"), url = b.dataset.url;
      if (url && b.tagName !== 'A') window.open(url, "_blank", "noopener");
    });
    $("ls-video-btn") && $("ls-video-btn").addEventListener("click", () => {
      const _land = STATE.lessonLand || LANDS[0];
      const _tile = STATE.lessonTile;
      const url = (_tile && _land) ? (getEffectiveWayground(_land, _tile) || "https://wayground.com") : "https://wayground.com";
      if ($("ls-video-btn").tagName !== 'A') window.open(url, "_blank", "noopener");
      setTimeout(() => { if (STATE.lessonTile && STATE.student) {
        saveVideoOpened(STATE.student.id, STATE.lessonTile.id);
        mount();
      } }, 0);
    });
    $("ls-submit") && $("ls-submit").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const btn = $("ls-submit");
      if (btn.disabled) return;
      const pos  = getLandPos(STATE.student);
      const tile = STATE.lessonTile;
      const land = STATE.lessonLand || LANDS[0];
      const alreadyDone  = (pos.completed || []).includes(tile.id);
      const isBranchTile = tile.pathType === 'loot' || !!tile.parentTileId;
      const isActionable = !alreadyDone && (
        isBranchTile
          ? (pos.completed || []).includes(tile.parentTileId)
          : pos.tile === tile.id
      );
      if (!isActionable) return;
      // Immediately lock: disable the button and pre-write completedTiles into the local cache.
      // advanceStudentTile fires much later (after toast callbacks); without this pre-write the
      // alreadyDone guard stays false for the entire toast duration, allowing re-entry.
      if (btn) btn.disabled = true;
      saveStudentOverride(STATE.student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });
      const _qcSession = isChestSession(land, tile);
      if (_qcSession) saveTaskCheck(STATE.student.id, tile.id, 'submitted', 0, true);   // clear success marker (self-repair)
      const prog = getTaskProgress(STATE.student.id, tile.id);
      const _rlSubmit = tile.type === 'lesson' && !isBranchTile && !BOSS_SCHEDULE[String(tile.id)];
      const _shouldDone = (tile.shouldDo||[]).length > 0 && (tile.shouldDo||[]).every((_,i) => (prog.shouldDo||[])[i]);
      const _aspireDone = (tile.aspireTo||[]).length > 0 && (tile.aspireTo||[]).every((_,i) => (prog.aspireTo||[])[i]);
      const _nearpodDone = _rlSubmit && !!(prog.nearpod||[])[0];
      const _wbDone = _rlSubmit && !!(prog.workbook||[])[0];
      const xpAmount = 5;
      const goldAmount = 5;
      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(STATE.student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(STATE.student, tile.id, land);
      let levelsGained = 0, newLevel = 0;
      if (xpAmount > 0 || goldAmount > 0) {
        const _lvl = awardXP(STATE.student, xpAmount);
        levelsGained = _lvl.levelsGained; newLevel = _lvl.newLevel;
        awardGold(STATE.student, goldAmount);
        if (!_qcSession && Math.random() < 0.15) awardMaterialDrop(STATE.student, 1);
      }
      const _amtLabel = (xpAmount > 0 || goldAmount > 0) ? ` (+${xpAmount} XP, +${goldAmount} 🪙)` : '';
      logActivity(STATE.student.id, '📖', `Completed ${tile.name}${tile.sessionTitle ? ': ' + tile.sessionTitle : ''}${_amtLabel}`);
      if (levelsGained > 0) logActivity(STATE.student.id, '⬆️', `Reached Level ${newLevel}!`);
      if (_rlSubmit && !STATE.helpFlagged) {
        const _assessLevel = (prog.selfAssessLevel || [])[0] || 0;
        if (_assessLevel === 1) {
          STATE.helpFlagged = true;
          setHelpFlag(STATE.student.id, `Self-assessment: "I don't get it. I need help." (${tile.sessionTitle || tile.name || 'lesson'})`);
          logActivity(STATE.student.id, '🚩', `Flagged for help via self-assessment on ${tile.sessionTitle || tile.name || 'lesson'}`);
        }
      }
      // Increment per-student lesson counter and decide whether to show the collab popup.
      // Counter persists across sessions via saveStudentOverride.
      // Art-deliverable tiles (LAND1_SOLO_QUESTS) always show the popup regardless.
      let _sqGate = false;
      if (tile.type === 'lesson') {
        const _ov = _overrides[String(STATE.student.id)] || {};
        const _newLessonCount = ((_ov.lessonCompletionCount || 0) + 1);
        saveStudentOverride(STATE.student.id, { lessonCompletionCount: _newLessonCount });
        const _hasActiveCollab = Object.values(getActiveSideQuests(STATE.student)).some(q => q.type === 'collab');
        _sqGate = (_newLessonCount % 3 === 0) && !_hasActiveCollab;
      }

      const openSQPopup = (tileId) => {
        if (!_sqGate) { STATE.screen = "quest-map"; return; }
        STATE.sideQuestModalOpen = true;
        STATE.sideQuestTileId = tileId;
        STATE.sideQuestCollabIdx = pickQuestIdx(COLLAB_QUESTS, tileId, 2);
      };
      const doAdvance = () => {
        if (isBranchTile) completeBranchTile(STATE.student, tile.id);
        else advanceStudentTile(STATE.student, land);
        if (tile.type === 'lesson') {
          openSQPopup(tile.id);
          mount();
        } else {
          STATE.screen = "quest-map"; mount();
        }
      };
      const finalCallback = doAdvance;

      // XP toast fires after loot popup is dismissed (or after 2500ms), Gold toast follows XP
      const _showMainXP = (xpAmount > 0 || goldAmount > 0)
        ? () => showXPCelebration(xpAmount, levelsGained, newLevel, () => showGoldToast(goldAmount, finalCallback))
        : () => finalCallback();

      // Tiered loot: determined by tile type + skill, not by which checkboxes were ticked
      const _poolLand = (land && land.name) || (LANDS[0] && LANDS[0].name);
      const _isAspireTile = tile.type === 'loot' && tile.skill === 'Aspire To';
      const _isShouldTile = tile.type === 'loot' && tile.skill === 'Should Do';
      // Aspire To → Rare; Should Do → Common with 15% upgrade to Rare; regular lesson → Common
      const _dropTier = _isAspireTile ? 'rare'
                      : (_isShouldTile && Math.random() < 0.15) ? 'rare'
                      : 'common';
      const _hasPool = _poolLand && PET_POOLS[_poolLand];
      const _doNormalLoot = () => {
        if (_hasPool) {
          if (Math.random() < 0.2) awardSeasonalBadge(STATE.student);
          checkAndAwardSpecialBadges(STATE.student);
          // Show loot popup first, then XP — with 2500ms fallback
          let _xpFired = false;
          const _showXPOnce = () => { if (!_xpFired) { _xpFired = true; _showMainXP(); } };
          setTimeout(_showXPOnce, 2500);
          awardFromPool(STATE.student, _poolLand, _dropTier, _showXPOnce);
        } else {
          _showMainXP();
        }
      };
      if (_qcSession) {
        if (_hasPool) checkAndAwardSpecialBadges(STATE.student);
        queueChestEarned(earnQuestChest(STATE.student, land, tile, { source: 'lesson', base: { xp: xpAmount, gold: goldAmount } }));
        _showMainXP();
      } else if (!tryMysteryDrop(STATE.student, 'lesson', _doNormalLoot)) _doNormalLoot();
    });
    document.querySelectorAll(".ls-check").forEach(cb => {
      cb.addEventListener("change", () => {
        if (lessonActionBlocked()) { cb.checked = !cb.checked; return; }
        const tile = STATE.lessonTile;
        saveTaskCheck(STATE.student.id, STATE.lessonTile.id, cb.dataset.tier, parseInt(cb.dataset.idx), cb.checked);
        if (cb.checked) saveTaskTimestamp(STATE.student.id, STATE.lessonTile.id, cb.dataset.tier, parseInt(cb.dataset.idx));
        cb.closest(".ls-task").classList.toggle("ls-task-done", cb.checked);

        const prog = getTaskProgress(STATE.student.id, tile.id);
        const allMust = (tile.mustDo || []).length === 0 || (tile.mustDo || []).every((_, i) => (prog.mustDo || [])[i]);
        const btn = $("ls-submit");
        if (btn && btn.dataset.completed !== "true") {
          btn.disabled = !allMust;
          btn.textContent = allMust ? "✅ I'm Ready!" : "🔒 Complete Must Do tasks to continue";
        }
        // Sync Should Do / Aspire To interactivity independently of the button
        document.querySelectorAll(".ls-tier-should .ls-check, .ls-tier-aspire .ls-check").forEach(inp => {
          inp.disabled = !allMust;
          inp.closest(".ls-task").classList.toggle("ls-task-locked", !allMust);
        });
        document.querySelector(".ls-tier-should")?.classList.toggle("ls-tier-dimmed", !allMust);
        document.querySelector(".ls-tier-aspire")?.classList.toggle("ls-tier-dimmed", !allMust);

      });
    });

    // Lesson flow checkboxes: wayground + workbook
    document.querySelectorAll(".ls-check-new").forEach(cb => {
      cb.addEventListener("change", () => {
        if (lessonActionBlocked()) { cb.checked = !cb.checked; return; }
        const kind    = cb.dataset.lsKind;
        const tile    = STATE.lessonTile;
        const student = STATE.student;
        if (!student || !tile) return;
        saveTaskCheck(student.id, tile.id, kind, 0, cb.checked);
        if (cb.checked) saveTaskTimestamp(student.id, tile.id, kind, 0);
        cb.closest('.ls-flow-check-item')?.classList.toggle('ls-flow-check-done', cb.checked);
        // Re-render to sync Pear button lock state
        mount();
      });
    });

    // Lesson tile flow: Pear exit-ticket button
    $("ls-pear-btn") && $("ls-pear-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const btn = $("ls-pear-btn");
      if (btn && btn.disabled) return;
      const url = btn && btn.dataset.url;
      if (url) window.open(url, "_blank", "noopener");
      if (STATE.student && STATE.lessonTile) {
        saveTaskCheck(STATE.student.id, STATE.lessonTile.id, 'exitTicketOpened', 0, true);
        mount();
      }
    });

    // New lesson tile: "Read and Learn" button
    $("st-rl-btn") && $("st-rl-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const btn = $("st-rl-btn");
      if (btn && btn.disabled) return;
      const url = btn && btn.dataset.url;
      if (url && btn.tagName !== 'A') window.open(url, "_blank", "noopener");
      // Let the link open first, then save progress and redraw.
      setTimeout(() => { if (STATE.student && STATE.lessonTile) {
        saveTaskCheck(STATE.student.id, STATE.lessonTile.id, 'wayground', 0, true);
        saveTaskTimestamp(STATE.student.id, STATE.lessonTile.id, 'wayground', 0);
        mount();
      } }, 0);
    });

    // New lesson tile: "Exit Ticket" button
    $("st-et-btn") && $("st-et-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const btn = $("st-et-btn");
      if (btn && btn.disabled) return;
      const url = btn && btn.dataset.url;
      if (url && btn.tagName !== 'A') window.open(url, "_blank", "noopener");
      setTimeout(() => { if (STATE.student && STATE.lessonTile) {
        saveTaskCheck(STATE.student.id, STATE.lessonTile.id, 'exitTicketOpened', 0, true);
        mount();
      } }, 0);
    });

    // Catch-up pilot (one page, auto-graded)
    if ($("cu2")) {
      const _cuCtx = () => ({ student: STATE.student, land: STATE.lessonLand || LANDS[0], tile: STATE.lessonTile });
      // Picking an answer only updates that question's buttons and the Submit button, in place.
      // (Re-rendering here rebuilt the whole .ls-screen overlay — the element that scrolls — so the
      // page jumped back to the top after every tap.)
      document.querySelectorAll("[data-cu3-choice]").forEach(b => b.addEventListener("click", () => {
        const { land, tile } = _cuCtx(); if (!tile) return;
        const st = cu3State(land, tile);
        const part = b.dataset.cu3Part, choice = Number(b.dataset.cu3Choice);
        st.answers = Object.assign({}, st.answers, { [part]: choice });
        document.querySelectorAll(`[data-cu3-part="${part}"]`).forEach(o => {
          const on = Number(o.dataset.cu3Choice) === choice;
          o.classList.toggle('cu3-opt-picked', on); o.setAttribute('aria-pressed', String(on));
        });
        const all = gradePractice(sessionContent(land.id, tile.id), st.answers).answeredAll;
        const sub = document.querySelector('[data-cu2="grade"]'); if (sub) sub.disabled = !all;
        const note = document.querySelector('.cu3-need-all'); if (note) note.textContent = all ? note.dataset.ready : note.dataset.need;  // same height: no shift
        const qEl = document.querySelector('[data-cu6-qi]');   // mark this question's number button as answered
        if (qEl) { const q = sessionContent(land.id, tile.id).questions[Number(qEl.dataset.cu6Qi)];
          const dot = document.querySelector(`.cu6-qdot[data-cu6-q="${qEl.dataset.cu6Qi}"]`);
          if (q && dot) dot.classList.toggle('cu6-qdot-done', q.parts.every(p => Number.isInteger(st.answers[p.id]))); }
      }));
      // Step / question navigation (page-only: nothing is saved)
      const _cuGo = fn => { const { land, tile } = _cuCtx(); if (!tile) return; fn(cu3State(land, tile)); mountKeepingScroll();
        const top = $("cu2"); if (top) top.scrollIntoView({ block: 'start' }); };
      document.querySelectorAll("[data-cu6-go]").forEach(b => b.addEventListener("click", () => _cuGo(st => { st.step = b.dataset.cu6Go; st.showResult = false; })));
      document.querySelectorAll("[data-cu6-q]").forEach(b => b.addEventListener("click", () => _cuGo(st => { st.step = 'practice'; st.q = Number(b.dataset.cu6Q); st.showResult = false; })));
      document.querySelectorAll("[data-cu4-open]").forEach(a => a.addEventListener("click", () => {
        // the link opens Pear in a new tab; record "opened" (not "done")
        setTimeout(() => {
          const { student, land, tile } = _cuCtx(); if (!student || !tile) return;
          runCatchUpAction(student, land, tile, 'openPear');
          saveTaskCheck(student.id, tile.id, 'exitTicketOpened', 0, true);
          mountKeepingScroll();
        }, 0);
      }));
      document.querySelectorAll('[data-cu2="reportPear"]').forEach(b => b.addEventListener("click", () => {
        const { student, land, tile } = _cuCtx(); if (!student || !tile) return;
        if (b.disabled) return; b.disabled = true;
        runCatchUpAction(student, land, tile, 'reportPear');
        mount();
      }));
      document.querySelectorAll('[data-cu2="grade"]').forEach(b => b.addEventListener("click", () => {
        if (STATE.lessonPreview) {   // teacher preview: grade on the page only, never saved
          const { land, tile } = _cuCtx(); const st = cu3State(land, tile);
          st.result = gradePractice(sessionContent(land.id, tile.id), st.answers); st.showResult = !st.result.passed; mountKeepingScroll(); return;
        }
        const { student, land, tile } = _cuCtx(); if (!student || !tile) return;
        if (b.disabled) return; b.disabled = true;                 // one submit per click
        const st = cu3State(land, tile);
        const res = runCatchUpAction(student, land, tile, 'grade', { answers: st.answers });
        if (res.grade) { st.result = res.grade; st.showResult = !res.grade.passed; st.step = res.grade.passed ? null : 'practice'; }
        mount();
        const top = $("cu2"); top && top.scrollIntoView({ block: 'start' });
      }));
    }

    // Catch-up panel open
    $("cu-open-btn") && $("cu-open-btn").addEventListener("click", () => {
      STATE.catchUpOpen = true;
      mount();
    });

    // Catch-up panel close
    $("cu-close-btn") && $("cu-close-btn").addEventListener("click", () => {
      STATE.catchUpOpen = false;
      mount();
    });

    // Catch-up completion (fires same boss updates as normal completion)
    $("cu-complete-btn") && $("cu-complete-btn").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      const land    = STATE.lessonLand || LANDS[0];
      if (!student || !tile) return;
      const pos = getLandPos(student);

      recordCompletionMode(student.id, tile.id, 'catchUp');
      saveTaskCheck(student.id, tile.id, 'outcomeRecorded', 0, true);
      saveTaskCheck(student.id, tile.id, 'outcomeFail', 0, false);
      saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });

      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(student, tile.id, land);
      const xpAmount = 3;
      const goldAmount = 3;
      const _lvl = awardXP(student, xpAmount);
      awardGold(student, goldAmount);
      logActivity(student.id, '📚', `Catch-up completed: ${tile.name} (+${xpAmount} XP, +${goldAmount} 🪙)`);
      queueChestEarned(earnQuestChest(student, land, tile, { source: 'catchUp', base: { xp: xpAmount, gold: goldAmount } }));
      if (_lvl.levelsGained > 0) logActivity(student.id, '⬆️', `Reached Level ${_lvl.newLevel}!`);

      STATE.catchUpOpen = false;
      showXPCelebration(xpAmount, _lvl.levelsGained, _lvl.newLevel, () => showGoldToast(goldAmount, () => {
        STATE.screen = "quest-map"; mount();
      }));
    });

    // Lesson tile flow: Pass outcome
    $("ls-outcome-pass") && $("ls-outcome-pass").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      const land    = STATE.lessonLand || LANDS[0];
      if (!student || !tile) return;
      const _isBranch = tile.pathType === 'loot' || !!tile.parentTileId;
      const _isBossSess = tile.type === 'lesson' && !_isBranch && !!BOSS_SCHEDULE[String(tile.id)];
      const prog = getTaskProgress(student.id, tile.id);
      const pos  = getLandPos(student);

      saveTaskCheck(student.id, tile.id, 'outcomeRecorded', 0, true);
      saveTaskCheck(student.id, tile.id, 'outcomeFail', 0, false);
      clearLessonFail(student.id, tile.id);
      saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });

      const xpAmount = 5;
      const goldAmount = 5;

      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(student, tile.id, land);
      const _lvl = awardXP(student, xpAmount);
      awardGold(student, goldAmount);
      const _qcSession = isChestSession(land, tile);   // Quest Chest replaces the after-lesson random drops
      if (!_qcSession && Math.random() < 0.15) awardMaterialDrop(student, 1);
      logActivity(student.id, '✅', `Completed ${tile.name}${tile.sessionTitle ? ': ' + tile.sessionTitle : ''} (+${xpAmount} XP, +${goldAmount} 🪙)`);
      if (_lvl.levelsGained > 0) logActivity(student.id, '⬆️', `Reached Level ${_lvl.newLevel}!`);

      const _ov = _overrides[String(student.id)] || {};
      const _newCount = ((_ov.lessonCompletionCount || 0) + 1);
      saveStudentOverride(student.id, { lessonCompletionCount: _newCount });
      const _hasActiveCollab = Object.values(getActiveSideQuests(student)).some(q => q.type === 'collab');
      const _sqGate = (_newCount % 3 === 0) && !_hasActiveCollab;

      const _doAdvance = () => {
        if (_isBranch) completeBranchTile(student, tile.id);
        else advanceStudentTile(student, land);
        if (_sqGate) {
          STATE.sideQuestModalOpen = true;
          STATE.sideQuestTileId = tile.id;
          STATE.sideQuestCollabIdx = pickQuestIdx(COLLAB_QUESTS, tile.id, 2);
          mount();
        } else {
          STATE.screen = "quest-map"; mount();
        }
      };
      const _poolLand = (land && land.name) || (LANDS[0] && LANDS[0].name);
      const _hasPool  = _poolLand && (EQUIP_POOLS[_poolLand] || PET_POOLS[_poolLand]);
      const _showXP   = () => showXPCelebration(xpAmount, _lvl.levelsGained, _lvl.newLevel, () => showGoldToast(goldAmount, _doAdvance));
      if (_qcSession) {
        if (_hasPool) checkAndAwardSpecialBadges(student);   // milestone achievements stay as they are
        queueChestEarned(earnQuestChest(student, land, tile, { source: 'lesson', base: { xp: xpAmount, gold: goldAmount } }));
        _showXP();
        return;
      }
      const _doNormalLoot = () => {
        if (_hasPool) {
          if (Math.random() < 0.2) awardSeasonalBadge(student);
          checkAndAwardSpecialBadges(student);
          let _xpFired = false;
          const _once = () => { if (!_xpFired) { _xpFired = true; _showXP(); } };
          setTimeout(_once, 2500);
          awardFromPool(student, _poolLand, 'common', _once);
        } else { _showXP(); }
      };
      if (!tryMysteryDrop(student, 'lesson', _doNormalLoot)) _doNormalLoot();
    });

    // Lesson tile flow: Fail outcome
    $("ls-outcome-fail") && $("ls-outcome-fail").addEventListener("click", () => {
      if (lessonActionBlocked()) return;   // lesson release / teacher preview: nothing is saved
      const student = STATE.student;
      const tile    = STATE.lessonTile;
      const land    = STATE.lessonLand || LANDS[0];
      if (!student || !tile) return;
      const _isBranch = tile.pathType === 'loot' || !!tile.parentTileId;
      const _isBossSess = tile.type === 'lesson' && !_isBranch && !!BOSS_SCHEDULE[String(tile.id)];
      const prog = getTaskProgress(student.id, tile.id);
      const pos  = getLandPos(student);

      saveTaskCheck(student.id, tile.id, 'outcomeRecorded', 0, true);
      saveTaskCheck(student.id, tile.id, 'outcomeFail', 0, true);
      saveLessonFail(student.id, tile.id);
      saveBossReteachNeeded(student.id, tile.id);
      saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });

      const xpAmount = 2;
      const goldAmount = 2;

      const timeOnPage = STATE.lessonOpenedAt ? Math.round((Date.now() - STATE.lessonOpenedAt) / 1000) : null;
      saveTileCompletion(student.id, tile.id, timeOnPage);
      updateBossStateOnTileComplete(student, tile.id, land);
      const _lvl = awardXP(student, xpAmount);
      awardGold(student, goldAmount);
      const _failNote = _isBossSess ? ' [boss not defeated]' : ' [needs more practice]';
      logActivity(student.id, '📚', `${tile.name}${tile.sessionTitle ? ': ' + tile.sessionTitle : ''}${_failNote} (+${xpAmount} XP, +${goldAmount} 🪙)`);
      if (_lvl.levelsGained > 0) logActivity(student.id, '⬆️', `Reached Level ${_lvl.newLevel}!`);

      const _ov = _overrides[String(student.id)] || {};
      saveStudentOverride(student.id, { lessonCompletionCount: ((_ov.lessonCompletionCount || 0) + 1) });
      const _doAdvance = () => { advanceStudentTile(student, land); STATE.screen = "quest-map"; mount(); };
      showXPCelebration(xpAmount, _lvl.levelsGained, _lvl.newLevel, () => showGoldToast(goldAmount, _doAdvance));
    });

    // Inline side quest accept buttons (in lesson modal or sq-board)
    document.querySelectorAll(".ls-sq-accept-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const key  = btn.dataset.sqKey;
        const idx  = parseInt(btn.dataset.sqIdx, 10);
        const type = btn.dataset.sqType;
        const tileId = parseInt(btn.dataset.sqTile, 10);
        const landId = btn.dataset.sqLand ? parseInt(btn.dataset.sqLand) : (STATE.lessonLand?.id || null);
        if (type === 'collab') {
          // Show partner picker instead of immediately accepting
          STATE.sqPartnerPickOpen = true;
          STATE.sqPartnerPickKey = key;
          STATE.sqPartnerPickIdx = idx;
          STATE.sqPartnerPickType = type;
          STATE.sqPartnerPickTile = tileId;
          STATE.sqPartnerPickLand = landId;
          STATE.sqPartnerPickSelected = null;
          mount();
        } else {
          const quest = resolveSoloQuest(tileId, idx);
          acceptSideQuest(STATE.student.id, tileId, type, idx, landId);
          logActivity(STATE.student.id, '📜', `Accepted quest: ${quest.title}`);
          mount();
        }
      });
    });

    // Side quest popup (shown after completing a lesson tile)
    if (STATE.sideQuestModalOpen) {
      $("sq-close") && $("sq-close").addEventListener("click", () => {
        STATE.sideQuestModalOpen = false; STATE.screen = "quest-map"; mount();
      });
      $("sq-overlay") && $("sq-overlay").addEventListener("click", e => {
        if (e.target === $("sq-overlay")) { STATE.sideQuestModalOpen = false; STATE.screen = "quest-map"; mount(); }
      });
      document.querySelectorAll(".btn-sq-accept").forEach(btn => {
        btn.addEventListener("click", () => {
          const key  = btn.dataset.sqKey;
          const idx  = parseInt(btn.dataset.sqIdx, 10);
          const type = btn.dataset.sqType;
          const tid  = STATE.sideQuestTileId;
          const landId = STATE.lessonLand?.id || null;
          if (type === 'collab') {
            STATE.sqPartnerPickOpen = true;
            STATE.sqPartnerPickKey = key;
            STATE.sqPartnerPickIdx = idx;
            STATE.sqPartnerPickType = type;
            STATE.sqPartnerPickTile = tid;
            STATE.sqPartnerPickLand = landId;
            STATE.sqPartnerPickSelected = null;
            mount();
          }
        });
      });
    }

  }

  /* TEACHER STUDENT MAP */
  if (STATE.screen === "teacher-student-map") {
    $("tsm-back") && $("tsm-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; STATE.teacherViewStudent = null; mount(); });
  }

  /* BOARD VIEW */
  if (STATE.screen === "board-view") {
    $("board-back") && $("board-back").addEventListener("click", () => { STATE.screen = "teacher-dash"; mount(); });
    $("board-prev") && $("board-prev").addEventListener("click", () => { if (STATE.teacherPeriodIdx > 0) { STATE.teacherPeriodIdx--; mount(); } });
    $("board-next") && $("board-next").addEventListener("click", () => { if (STATE.teacherPeriodIdx < CLASS_DATA.periods.length-1) { STATE.teacherPeriodIdx++; mount(); } });
    document.querySelectorAll("[data-bl]").forEach(btn => {
      btn.addEventListener("click", () => { STATE.boardLand = parseInt(btn.dataset.bl); mount(); });
    });
    const boardSvg = document.querySelector(".board-map-wrap svg");
    boardSvg && boardSvg.addEventListener("click", e => {
      const g = e.target.closest("[data-tid]");
      if (!g) return;
      const tid = parseInt(g.dataset.tid);
      const land = LANDS[(STATE.boardLand || 1) - 1] || LANDS[0];
      const tile = land.tiles.find(t => t.id === tid);
      if (!tile) return;
      STATE.teacherTile = tile;
      STATE.teacherTileLand = land;
      STATE.screen = "teacher-tile";
      mount();
    });
  }

  if (STATE.screen === "teacher-tile") {
    $("tt-back") && $("tt-back").addEventListener("click", () => { STATE.screen = "board-view"; mount(); });
    document.querySelectorAll(".tt-dnf-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = parseInt(btn.dataset.ttDnfSid, 10);
        const student = CLASS_DATA.periods.flatMap(p => p.students).find(s => s.id === sid);
        if (!student) return;
        const tile = STATE.teacherTile;
        const land = STATE.teacherTileLand || LANDS[0];
        const pos  = getLandPos(student);
        saveTaskCheck(student.id, tile.id, 'outcomeRecorded', 0, true);
        saveTaskCheck(student.id, tile.id, 'outcomeFail', 0, true);
        saveLessonFail(student.id, tile.id);
        saveBossReteachNeeded(student.id, tile.id);
        saveStudentOverride(student.id, { completedTiles: [...new Set([...(pos.completed || []), tile.id])] });
        awardXP(student, 2);
        awardGold(student, 2);
        advanceStudentTile(student, land);
        logActivity(student.id, '🚫', `Didn't Finish: ${tile.name}${tile.sessionTitle ? ': ' + tile.sessionTitle : ''} (+2 XP, +2 🪙)`);
        mount();
      });
    });

    // Reteach: open assign form
    document.querySelectorAll("[data-rt-assign-sid]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        STATE.reteachAssignSid = parseInt(btn.dataset.rtAssignSid, 10);
        STATE.reteachAssignTileId = parseInt(btn.dataset.rtAssignTile, 10);
        mount();
      });
    });
    // Reteach: cancel
    document.querySelectorAll("[data-rt-cancel]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        STATE.reteachAssignSid = null; STATE.reteachAssignTileId = null;
        mount();
      });
    });
    // Reteach: save directive
    document.querySelectorAll("[data-rt-save-sid]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.rtSaveSid, 10);
        const tileId = parseInt(btn.dataset.rtSaveTile, 10);
        const textEl = document.getElementById(`rt-text-${sid}`);
        const linkEl = document.getElementById(`rt-link-${sid}`);
        const text = textEl ? textEl.value.trim() : '';
        const link = linkEl ? linkEl.value.trim() : '';
        if (!text) return;
        saveReteachDirective(sid, tileId, text, link);
        const student = CLASS_DATA.periods.flatMap(p => p.students).find(s => s.id === sid);
        if (student) logActivity(sid, '🔄', `Reteach assigned for ${STATE.teacherTile ? STATE.teacherTile.name : 'tile'}`);
        STATE.reteachAssignSid = null; STATE.reteachAssignTileId = null;
        mount();
      });
    });
    // Reteach: grant credit (Pass)
    document.querySelectorAll("[data-rt-grant-sid]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const sid = parseInt(btn.dataset.rtGrantSid, 10);
        const tileId = parseInt(btn.dataset.rtGrantTile, 10);
        const student = CLASS_DATA.periods.flatMap(p => p.students).find(s => s.id === sid);
        if (!student) return;
        clearReteachDirective(sid, tileId);
        clearLessonFail(sid, tileId);
        awardXP(student, 5);
        awardGold(student, 5);
        const tile = STATE.teacherTile;
        logActivity(sid, '🏆', `Reteach credit granted for ${tile ? tile.name : 'tile'} (+5 XP, +5 🪙)`);
        mount();
      });
    });
  }

  /* TEACHER LOGIN link from code screen */
  $("teacher-link-btn") && $("teacher-link-btn").addEventListener("click", () => { STATE.pinError = ""; STATE.screen = "teacher-login"; mount(); });
}

/* ─── FIREBASE INIT + BOOT ─── */
function initFirebaseCache() {
  return new Promise((resolve, reject) => {
    let ovReady = false, hfReady = false, crReady = false, stReady = false;
    function checkReady() { if (ovReady && hfReady && crReady && stReady) resolve(); }

    onValue(ref(db, 'students'), (snap) => {
      const newOverrides = snap.exists() ? snap.val() : {};
      // Force-logout: if a logged-in student's _resetVersion changed, their session is stale.
      // Only once they're signed in (secret number accepted): _sessionResetVersion is undefined while a
      // student is still on the secret-number screen, so other students' saves can't reload that page.
      if (STATE.student && STATE._sessionResetVersion !== undefined) {
        const sid = String(STATE.student.id);
        const incoming = (newOverrides[sid] || {})._resetVersion ?? null;
        if (incoming !== null && incoming !== STATE._sessionResetVersion) {
          window.location.reload();
          return;
        }
      }
      _overrides = newOverrides;
      if (!ovReady) { ovReady = true; checkReady(); }
      else liveMount();
    }, reject);

    onValue(ref(db, 'helpflags'), (snap) => {
      _helpflags = snap.exists() ? snap.val() : {};
      if (!hfReady) { hfReady = true; checkReady(); }
      else liveMount();
    }, reject);

    onValue(ref(db, 'craftRequests'), (snap) => {
      _craftRequests = snap.exists() ? snap.val() : {};
      if (!crReady) { crReady = true; checkReady(); }
      else liveMount();
    }, reject);

    onValue(ref(db, 'settings'), (snap) => {
      _settings = snap.exists() ? snap.val() : {};
      if (!stReady) { stReady = true; checkReady(); }
      else liveMount();
    }, reject);

    onValue(ref(db, 'activityLog'), (snap) => {
      _activityLog = snap.exists() ? snap.val() : {};
      liveMount();
    });
    onValue(ref(db, 'sideQuestInvites'), (snap) => {
      _sqInvites = snap.exists() ? snap.val() : {};
      liveMount();
    });
    onValue(ref(db, 'shopPending'), (snap) => {
      _shopPending = snap.exists() ? snap.val() : {};
      liveMount();
    });
  });
}

function liveMount() {
  // Only auto-remount on screens that benefit from real-time updates.
  // Avoids wiping in-progress student lesson forms on foreign writes.
  if (['teacher-dash', 'hub', 'achievements', 'grid', 'quest-map'].includes(STATE.screen)) mount();
}

async function seedAndMigrate() {
  // Seed 120 empty slots if students/101 doesn't exist yet
  const snap = await get(ref(db, 'students/101'));
  if (!snap.exists()) {
    const writes = {};
    getAllStudents().forEach(s => { writes[`students/${s.id}`] = { ...STUDENT_DEFAULTS }; });
    await update(ref(db), writes);
  }

  // One-time guild reset: clear assignments for truly retired guild keys (crimson, shadow)
  // Note: ember/tide/thorn/storm are NOT retired — they map to houses via GUILD_TO_HOUSE
  const guildSnap = await get(ref(db, 'students'));
  if (guildSnap.exists()) {
    const _allStudents = guildSnap.val();
    const _retiredGuilds = new Set(['crimson', 'shadow']);
    const _hasRetired = Object.values(_allStudents).some(s => s && _retiredGuilds.has(s.guild));
    if (_hasRetired) {
      const _guildWrites = {};
      for (const [_id, _s] of Object.entries(_allStudents)) {
        if (_s && _s.guild && _retiredGuilds.has(_s.guild)) _guildWrites[`students/${_id}/guild`] = null;
      }
      if (Object.keys(_guildWrites).length) await update(ref(db), _guildWrites);
    }

  }

  // Migrate legacy overrides/ records to students/{number}
  const oldSnap = await get(ref(db, 'overrides'));
  if (oldSnap.exists()) {
    const old = oldSnap.val();
    const writes = {};
    const unmapped = [];
    for (const [idStr, ov] of Object.entries(old)) {
      const id = parseInt(idStr, 10);
      if (id >= 1 && id <= 100) {
        const cohort = Math.ceil(id / 25);
        const offset = ((id - 1) % 25) + 1;
        const number = cohort * 100 + offset;
        writes[`students/${number}`] = { ...STUDENT_DEFAULTS, ...ov, claimed: true };
      } else {
        unmapped.push(idStr);
      }
    }
    if (Object.keys(writes).length > 0) await update(ref(db), writes);
    if (unmapped.length > 0) console.warn('Migration: unmapped legacy IDs', unmapped);
    // Uncomment after verifying migration: await set(ref(db, 'overrides'), null);
  }
}

/* ─── BOOT — fetch classData.json + init Firebase, then start ─── */
mount(); // show loading spinner immediately
Promise.all([
  fetch('/classData.json').then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
  signInAnonymously(auth).catch(() => null).then(() => initFirebaseCache()),
]).then(([data]) => {
  CLASS_DATA = data;
  CLASS_DATA.periods.forEach(p => { p.students = getPeriodStudents(p.id); });
  fetch('/roster.local.json').then(r => r.ok ? r.json() : {}).then(r => { _roster = r; }).catch(() => {});
  fetch('/bossSchedule.json').then(r => r.ok ? r.json() : {}).then(d => { BOSS_SCHEDULE = new Proxy(d, { get(t, k) {
  if (typeof k !== "string") return t[k];
  let landId = 1;
  try { landId = (STATE.lessonLand && STATE.lessonLand.id) || (STATE.student ? getLandPos(STATE.student).land : 1) || 1; } catch (e) {}
  if (landId > 1) return t[`${landId}-${k}`];   // Land 2+ entries are keyed "land-tile"; never leak Land 1's
  return t[k];
} }); }).catch(() => {});
  seedAndMigrate().catch(console.error);
  STATE.screen = 'code';
  mount();
}).catch(err => {
  STATE.screen = 'error';
  STATE.errorMsg = 'Failed to load. Check that classData.json is present and the page is served over HTTP (not file://).';
  mount();
});

let lastSchoolDate = schoolDate();
setInterval(() => {
  const today = schoolDate();
  if (today === lastSchoolDate) return;
  if (!['hub', 'quest-map', 'sanctum-map', 'teacher-dash'].includes(STATE.screen)) return;
  lastSchoolDate = today;
  mount();   // a new school day: lessons may have opened and Today's Lesson may have moved
}, 30000);
