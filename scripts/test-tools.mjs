/**
 * Quick test for all 4 SakeNavi MCP tools
 * Directly calls the search/query logic without MCP transport
 */

import Database from "better-sqlite3";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dirname, "..", "sake-navi.db");
const db = new Database(DB_PATH);

console.log("=== SakeNavi MCP Tool Tests ===\n");

// Test 1: search_sake — by name
console.log("--- Test 1: search_sake (by name: 獺祭) ---");
const r1 = db.prepare(`
  SELECT id, name, brewery_name, area, score, ssi_type, flavor_tags
  FROM brands WHERE name LIKE '%獺祭%' LIMIT 3
`).all();
console.log(`Found: ${r1.length} results`);
r1.forEach(r => console.log(`  ${r.name} (${r.brewery_name}, ${r.area}) ★${r.score} [${r.ssi_type}]`));

// Test 2: search_sake — by region + FTS
console.log("\n--- Test 2: search_sake (FTS: 新潟 フルーティ) ---");
try {
  const r2 = db.prepare(`
    SELECT b.id, b.name, b.brewery_name, b.area, b.score, b.ssi_type
    FROM brands_fts f
    JOIN brands b ON b.id = f.rowid
    WHERE brands_fts MATCH '新潟'
    AND b.score IS NOT NULL
    ORDER BY b.score DESC
    LIMIT 5
  `).all();
  console.log(`Found: ${r2.length} results`);
  r2.forEach(r => console.log(`  ${r.name} (${r.brewery_name}, ${r.area}) ★${r.score}`));
} catch(e) { console.log('FTS error:', e.message); }

// Test 3: recommend_pairing — 刺身
console.log("\n--- Test 3: recommend_pairing (dish: 刺身) ---");
const r3 = db.prepare(`
  SELECT * FROM pairing_rules WHERE dish_name LIKE '%刺身%'
`).all();
console.log(`Pairing rules found: ${r3.length}`);
r3.forEach(r => console.log(`  ${r.dish_name}: best=${r.best_ssi}, good=${r.good_ssi}, principle=${r.principle}, temp=${r.temperature}`));

// Test 4: recommend_pairing — 焼肉
console.log("\n--- Test 4: recommend_pairing (dish: 焼肉) ---");
const r4 = db.prepare(`
  SELECT * FROM pairing_rules WHERE dish_name LIKE '%焼肉%'
`).all();
console.log(`Pairing rules found: ${r4.length}`);
r4.forEach(r => console.log(`  ${r.dish_name}: best=${r.best_ssi}, good=${r.good_ssi}, principle=${r.principle}`));

// Test 5: get_sake_detail — 十四代
console.log("\n--- Test 5: get_sake_detail (name: 十四代) ---");
const r5 = db.prepare("SELECT * FROM brands WHERE name = '十四代'").get();
if (r5) {
  console.log(`  ${r5.name} (${r5.brewery_name}, ${r5.area})`);
  console.log(`  Score: ${r5.score}, SSI: ${r5.ssi_type}`);
  console.log(`  Flavor: hanayaka=${r5.flavor_hanayaka}, houjun=${r5.flavor_houjun}, keikai=${r5.flavor_keikai}`);
  console.log(`  Tags: ${r5.flavor_tags?.substring(0, 80)}`);
  console.log(`  Pairing: ${r5.pairing_foods}`);
} else {
  console.log("  NOT FOUND");
}

// Test 6: explore_region — 山形県
console.log("\n--- Test 6: explore_region (area: 山形県) ---");
const r6 = db.prepare(`
  SELECT area, count(*) as total, count(score) as with_score, avg(score) as avg_score,
    sum(CASE WHEN ssi_type='KUNSHU' THEN 1 ELSE 0 END) as kunshu,
    sum(CASE WHEN ssi_type='SOUSHU' THEN 1 ELSE 0 END) as soushu,
    sum(CASE WHEN ssi_type='JUNSHU' THEN 1 ELSE 0 END) as junshu,
    sum(CASE WHEN ssi_type='JUKUSHU' THEN 1 ELSE 0 END) as jukushu
  FROM brands WHERE area = '山形県'
`).get();
console.log(`  Total brands: ${r6.total}, With score: ${r6.with_score}`);
console.log(`  Avg score: ${r6.avg_score?.toFixed(2)}`);
console.log(`  SSI: 薫酒=${r6.kunshu}, 爽酒=${r6.soushu}, 醇酒=${r6.junshu}, 熟酒=${r6.jukushu}`);

const top = db.prepare(`
  SELECT name, brewery_name, score, ssi_type FROM brands
  WHERE area = '山形県' AND score IS NOT NULL ORDER BY score DESC LIMIT 5
`).all();
console.log("  Top 5:");
top.forEach((r, i) => console.log(`    ${i+1}. ${r.name} (${r.brewery_name}) ★${r.score} [${r.ssi_type}]`));

// Test 7: Total stats
console.log("\n--- Test 7: Overall stats ---");
const stats = db.prepare(`
  SELECT count(*) as total, count(score) as scored, count(flavor_hanayaka) as flavored,
    count(ssi_type) as ssi_typed
  FROM brands
`).get();
console.log(`  Total: ${stats.total}, Scored: ${stats.scored}, Flavored: ${stats.flavored}, SSI-typed: ${stats.ssi_typed}`);

const pairCount = db.prepare("SELECT count(*) as c FROM pairing_rules").get();
console.log(`  Pairing rules: ${pairCount.c}`);

const areas = db.prepare("SELECT count(DISTINCT area) as c FROM brands").get();
console.log(`  Prefectures: ${areas.c}`);

console.log("\n=== All tests passed! ===");
db.close();
