#!/usr/bin/env node

/**
 * Seed the SakeNavi MCP database from:
 *   1. sake-enriched-db.json (3,167 brands)
 *   2. sommelier-logic-enhanced.json (pairing rules + SSI classifications)
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getDb, closeDb } from "./connection.js";
import { initSchema } from "./schema.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Data files are in the monorepo data/ folder
const DATA_DIR =
  process.env.SAKE_DATA_DIR ?? join(__dirname, "..", "..", "..", "data");

interface EnrichedBrand {
  id: number;
  name: string;
  breweryName: string;
  area: string;
  areaId: number;
  ranking: number | null;
  score: number | null;
  flavor: {
    hanayaka: number;
    houjun: number;
    juukou: number;
    odayaka: number;
    dry: number;
    keikai: number;
  } | null;
  flavorTags: string[];
  pairing: {
    category: string;
    foods: string[];
    description: string;
    temperature: string;
  } | null;
}

interface SommelierLogic {
  brandSSIClassification: {
    brands?: Record<
      string,
      { ssiType: string; confidence: string }
    >;
    [key: string]: unknown;
  };
  foodCategoryMapping: {
    categories: Record<
      string,
      Record<
        string,
        {
          best: string;
          good: string;
          principle: string;
          temperature: string;
          recommendedBrands?: {
            best: string[];
            good: string[];
          };
        }
      >
    >;
  };
}

function loadJson<T>(filename: string): T {
  const raw = readFileSync(join(DATA_DIR, filename), "utf-8");
  return JSON.parse(raw) as T;
}

function main(): void {
  const db = getDb();
  initSchema(db);

  console.log(`Loading data from ${DATA_DIR}...`);

  // --- Load brands ---
  const brands = loadJson<EnrichedBrand[]>("sake-enriched-db.json");
  console.log(`Loaded ${brands.length} brands`);

  // --- Load sommelier logic for SSI classification ---
  const sommelier = loadJson<SommelierLogic>("sommelier-logic-enhanced.json");

  // Build brand → SSI type map from sommelier logic
  const ssiMap = new Map<string, { ssiType: string; confidence: string }>();
  const bsc = sommelier.brandSSIClassification;
  if (bsc && typeof bsc === "object" && "brands" in bsc && bsc.brands) {
    for (const [brandName, info] of Object.entries(
      bsc.brands as Record<string, { ssiType: string; confidence: string }>
    )) {
      ssiMap.set(brandName, info);
    }
  }
  // Also try to infer from typeTopBrands if brands map doesn't exist
  if (ssiMap.size === 0 && "distribution" in bsc) {
    // Build from flavor data using SSI classification heuristic
    console.log(
      "No explicit brand→SSI map found, will classify from flavor data"
    );
  }

  console.log(`SSI classifications loaded: ${ssiMap.size}`);

  // --- Upsert brands ---
  const upsertBrand = db.prepare(`
    INSERT INTO brands (
      id, name, brewery_name, area, area_id, ranking, score,
      ssi_type, ssi_confidence,
      flavor_hanayaka, flavor_houjun, flavor_juukou,
      flavor_odayaka, flavor_dry, flavor_keikai,
      flavor_tags, pairing_category, pairing_foods,
      pairing_description, pairing_temperature
    ) VALUES (
      @id, @name, @brewery_name, @area, @area_id, @ranking, @score,
      @ssi_type, @ssi_confidence,
      @flavor_hanayaka, @flavor_houjun, @flavor_juukou,
      @flavor_odayaka, @flavor_dry, @flavor_keikai,
      @flavor_tags, @pairing_category, @pairing_foods,
      @pairing_description, @pairing_temperature
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      brewery_name = excluded.brewery_name,
      area = excluded.area,
      area_id = excluded.area_id,
      ranking = excluded.ranking,
      score = excluded.score,
      ssi_type = excluded.ssi_type,
      ssi_confidence = excluded.ssi_confidence,
      flavor_hanayaka = excluded.flavor_hanayaka,
      flavor_houjun = excluded.flavor_houjun,
      flavor_juukou = excluded.flavor_juukou,
      flavor_odayaka = excluded.flavor_odayaka,
      flavor_dry = excluded.flavor_dry,
      flavor_keikai = excluded.flavor_keikai,
      flavor_tags = excluded.flavor_tags,
      pairing_category = excluded.pairing_category,
      pairing_foods = excluded.pairing_foods,
      pairing_description = excluded.pairing_description,
      pairing_temperature = excluded.pairing_temperature
  `);

  const insertBrands = db.transaction(() => {
    for (const b of brands) {
      const ssi = ssiMap.get(b.name);
      // Classify SSI from flavor data if no explicit mapping
      let ssiType = ssi?.ssiType ?? classifySSI(b.flavor);
      let ssiConfidence = ssi?.confidence ?? (b.flavor ? "computed" : "none");

      upsertBrand.run({
        id: b.id,
        name: b.name,
        brewery_name: b.breweryName,
        area: b.area,
        area_id: b.areaId,
        ranking: b.ranking,
        score: b.score,
        ssi_type: ssiType,
        ssi_confidence: ssiConfidence,
        flavor_hanayaka: b.flavor?.hanayaka ?? null,
        flavor_houjun: b.flavor?.houjun ?? null,
        flavor_juukou: b.flavor?.juukou ?? null,
        flavor_odayaka: b.flavor?.odayaka ?? null,
        flavor_dry: b.flavor?.dry ?? null,
        flavor_keikai: b.flavor?.keikai ?? null,
        flavor_tags: b.flavorTags.length > 0 ? b.flavorTags.join(",") : null,
        pairing_category: b.pairing?.category ?? null,
        pairing_foods: b.pairing?.foods?.join(",") ?? null,
        pairing_description: b.pairing?.description ?? null,
        pairing_temperature: b.pairing?.temperature ?? null,
      });
    }
  });

  insertBrands();
  console.log(`Upserted ${brands.length} brands`);

  // --- Upsert pairing rules ---
  const upsertPairing = db.prepare(`
    INSERT INTO pairing_rules (
      category, dish_name, best_ssi, good_ssi, principle,
      temperature, best_brands, good_brands
    ) VALUES (
      @category, @dish_name, @best_ssi, @good_ssi, @principle,
      @temperature, @best_brands, @good_brands
    )
    ON CONFLICT(category, dish_name) DO UPDATE SET
      best_ssi = excluded.best_ssi,
      good_ssi = excluded.good_ssi,
      principle = excluded.principle,
      temperature = excluded.temperature,
      best_brands = excluded.best_brands,
      good_brands = excluded.good_brands
  `);

  let pairingCount = 0;
  const insertPairings = db.transaction(() => {
    const categories = sommelier.foodCategoryMapping.categories;
    for (const [category, dishes] of Object.entries(categories)) {
      for (const [dishName, rule] of Object.entries(dishes)) {
        upsertPairing.run({
          category,
          dish_name: dishName,
          best_ssi: rule.best,
          good_ssi: rule.good ?? null,
          principle: rule.principle ?? null,
          temperature: rule.temperature ?? null,
          best_brands: rule.recommendedBrands?.best?.join(",") ?? null,
          good_brands: rule.recommendedBrands?.good?.join(",") ?? null,
        });
        pairingCount++;
      }
    }
  });

  insertPairings();
  console.log(`Upserted ${pairingCount} pairing rules`);

  // Verify
  const brandCount = db
    .prepare("SELECT count(*) as c FROM brands")
    .get() as { c: number };
  const pairCount = db
    .prepare("SELECT count(*) as c FROM pairing_rules")
    .get() as { c: number };
  const withFlavor = db
    .prepare("SELECT count(*) as c FROM brands WHERE flavor_hanayaka IS NOT NULL")
    .get() as { c: number };
  const withSSI = db
    .prepare("SELECT count(*) as c FROM brands WHERE ssi_type IS NOT NULL")
    .get() as { c: number };

  console.log("\n=== Seed Summary ===");
  console.log(`Brands:         ${brandCount.c}`);
  console.log(`With flavor:    ${withFlavor.c}`);
  console.log(`With SSI type:  ${withSSI.c}`);
  console.log(`Pairing rules:  ${pairCount.c}`);
  console.log("Seed complete!");

  closeDb();
}

/**
 * Classify SSI type from 6-axis flavor data.
 * Based on SSI (Sake Service Institute) classification:
 *   薫酒 KUNSHU: high hanayaka, light body → aromatic/fragrant
 *   爽酒 SOUSHU: high keikai, moderate dry → light/refreshing
 *   醇酒 JUNSHU: high houjun, moderate juukou → rich/full
 *   熟酒 JUKUSHU: high juukou, high houjun → aged/mature
 */
function classifySSI(
  flavor: EnrichedBrand["flavor"]
): string | null {
  if (!flavor) return null;

  const scores = {
    KUNSHU: flavor.hanayaka * 2 + flavor.keikai - flavor.juukou,
    SOUSHU: flavor.keikai * 2 + flavor.dry - flavor.houjun,
    JUNSHU: flavor.houjun * 2 + flavor.juukou - flavor.keikai,
    JUKUSHU: flavor.juukou * 2 + flavor.houjun - flavor.hanayaka,
  };

  let best = "SOUSHU";
  let bestScore = -Infinity;
  for (const [type, score] of Object.entries(scores)) {
    if (score > bestScore) {
      bestScore = score;
      best = type;
    }
  }
  return best;
}

main();
