#!/usr/bin/env node
// Builds data/library.js, the Library tab, from a Cocoon backup on the Ayn Thor.
//
//   node tools/import-cocoon.js <metadata_v1.jsonl> <play_history_v1.jsonl>
//   node build.js
//
// Both files are inside Cocoon's unified backup (categories/metadata and
// categories/play_history). Every game in the backup becomes one row, in release
// order. A game that is also in the canon takes the canon's year and title, so its
// progress, ratings, prices and box art are shared with the other two lists; the rest
// keep Cocoon's own name, date and rating. tools/library-report.txt lists which is which.

const fs = require("fs");
const path = require("path");

const [metaFile, histFile] = process.argv.slice(2);
if (!metaFile || !histFile) {
  console.error("usage: node tools/import-cocoon.js <metadata_v1.jsonl> <play_history_v1.jsonl>");
  process.exit(1);
}
const ROOT = path.join(__dirname, "..");
const readJsonl = f => fs.readFileSync(f, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));

global.window = {};
require(path.join(ROOT, "data/games.js"));
const CANON = window.GAMES;

// Cocoon platform ids -> the site's console groups (CONSOLE_ORDER in assets/app.js)
const GROUP = {
  nes: "NES", snes: "SNES", n64: "N64", gc: "GameCube", wii: "Wii", wiiu: "Wii U",
  gb: "Game Boy", gbc: "Game Boy", gba: "GBA", nds: "DS", n3ds: "3DS",
  psx: "PS1", ps2: "PS2", ps3: "PS3", psp: "PSP",
  genesis: "Genesis", saturn: "Saturn", dreamcast: "Dreamcast", gamegear: "Game Gear",
  "tg-cd": "PC Engine", windows: "PC (Steam)"
};
const NAME = {
  nes: "NES", snes: "SNES", n64: "N64", gc: "GameCube", wii: "Wii", wiiu: "Wii U",
  gb: "Game Boy", gbc: "Game Boy Color", gba: "GBA", nds: "DS", n3ds: "3DS",
  psx: "PS1", ps2: "PS2", ps3: "PS3", psp: "PSP",
  genesis: "Genesis", saturn: "Saturn", dreamcast: "Dreamcast", gamegear: "Game Gear",
  "tg-cd": "TurboGrafx-CD", windows: "PC"
};
// Cocoon's apps and its own built-in items are not games
const SKIP = new Set(["android_app", "pod"]);

// Release dates the backup lacks (US release, like the rest of Cocoon's dates)
const DATES = {
  "Marvel vs Capcom 2": "2000-06-29",
  "Legend of Zelda, The - Link's Awakening DX": "1998-12-15",
  "NBA Street Vol 2": "2003-04-28",
  "Super Smash Bros Melee": "2001-12-03",
  "Sonic & Knuckles + Sonic The Hedgehog 3": "1994-10-18",
  "Super Smash Bros for Nintendo 3DS": "2014-10-03",
  "Rhythm Paradise Megamix": "2016-10-21",
  "Professor Layton and the Miracle Mask": "2012-10-28",
  "Pokemon Y": "2013-10-12",
  "Pokemon Eternal X": "2013-10-12",
  "Fossil Fighters": "2009-08-10",
  "Nine Hours, Nine Persons, Nine Doors": "2010-11-16",
  "Castlevania - Rondo of Blood": "1993-10-29",
  "Super Smash Bros Brawl": "2008-03-09",
  "Stardew Valley": "2016-02-26",
  "CTR - Crash Team Racing": "1999-09-30",
  "Hollow Knight": "2017-02-24",
  "Hollow Knight Silksong": "2025-09-04",
  "Balatro": "2024-02-20"
};

// "Legend of Zelda, The - Link's Awakening DX" -> "The Legend of Zelda: Link's Awakening DX"
const tidy = t => t.replace(/^(.*?), The( - |$)/, "The $1$2").replace(/ - /g, ": ");
const norm = t => tidy(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/&/g, "and").replace(/^the /, "").replace(/[^a-z0-9]/g, "");

// canon titles by normalized name; a paired row ("Pokémon X / Y") answers to each half
const canonBy = new Map();
for (const g of CANON) {
  const names = [g[1]];
  const m = g[1].match(/^(.*?)(\S+) \/ (.+)$/);
  if (m) names.push(m[1] + m[2], m[1] + m[3]);
  for (const n of names) {
    const k = norm(n);
    if (!canonBy.has(k)) canonBy.set(k, []);
    canonBy.get(k).push(g);
  }
}
// Hand-pinned matches the name test misses: "Cocoon title" -> "canon year|title", or null for none
const PINS = fs.existsSync(path.join(__dirname, "library-overrides.json"))
  ? JSON.parse(fs.readFileSync(path.join(__dirname, "library-overrides.json"), "utf8")) : {};

const meta = readJsonl(metaFile).filter(r => r.recordType === "game");
const hist = readJsonl(histFile).filter(r => r.recordType === "aggregate");
const played = new Map(hist.map(r => [r.identity.legacy_game_path, r.aggregate]));

const rows = new Map(), report = { matched: [], own: [] };
for (const r of meta) {
  const f = r.fields, id = r.identity;
  if (SKIP.has(id.platform_id)) continue;
  const name = f.displayName || f.title;
  const date = f.releaseDate ? new Date(f.releaseDate).toISOString().slice(0, 10) : DATES[name];
  if (!date) { console.warn("no release date, skipped: " + name); continue; }
  const year = +date.slice(0, 4);
  const a = played.get(id.legacy_game_path) || {};

  let canon = null;
  if (name in PINS) {
    canon = PINS[name] && CANON.find(g => g[0] + "|" + g[1] === PINS[name]) || null;
  } else {
    const hits = (canonBy.get(norm(name)) || []).filter(g => Math.abs(g[0] - year) <= 3);
    canon = hits.sort((x, y) => Math.abs(x[0] - year) - Math.abs(y[0] - year))[0] || null;
  }

  const key = canon ? canon[0] + "|" + canon[1] : year + "|" + tidy(name) + "|" + id.platform_id;
  let row = rows.get(key);
  if (!row) {
    const hrs = f.timeToBeatMainStory ? Math.max(1, Math.round(f.timeToBeatMainStory / 3600)) + "h" : "?";
    row = rows.set(key, {
      date, mins: 0,
      g: canon
        ? [canon[0], canon[1], canon[2], canon[3], canon[4], canon[5], false]
        : [year, tidy(name), f.rating ? Math.round(f.rating / 10) / 2 : 0, "Cocoon (" + NAME[id.platform_id] + ")",
           GROUP[id.platform_id], hrs, false]
    }).get(key);
    (canon ? report.matched : report.own).push(name + "  ->  " + row.g[0] + "|" + row.g[1]);
  }
  row.mins += a.playTimeMinutes || 0;
}

// by year first, so a port dated later than its original still sits under the year it shows
const out = [...rows.values()].sort((x, y) => x.g[0] - y.g[0] || x.date.localeCompare(y.date) || x.g[1].localeCompare(y.g[1]));
for (const r of out) {
  if (r.mins >= 6) r.g[3] += " · " + (Math.round(r.mins / 6) / 10) + "h on the Thor";
}

const js = "// Generated by tools/import-cocoon.js from a Cocoon backup. Don't edit by hand: rerun it.\n" +
  "// The Library tab: every game on the Ayn Thor, in release order. Same row shape as\n" +
  "// data/games.js. Games also in the canon use the canon's year and title, so they\n" +
  "// share progress with it.\n" +
  "window.LIBRARY = [\n" + out.map(r => JSON.stringify(r.g)).join(",\n") + "\n];\n";
fs.writeFileSync(path.join(ROOT, "data/library.js"), js, "utf8");
fs.writeFileSync(path.join(__dirname, "library-report.txt"),
  "In the canon (" + report.matched.length + "):\n" + report.matched.sort().join("\n") +
  "\n\nNot in the canon (" + report.own.length + "):\n" + report.own.sort().join("\n") + "\n", "utf8");
console.log("data/library.js: " + out.length + " games, " + report.matched.length + " shared with the canon");
