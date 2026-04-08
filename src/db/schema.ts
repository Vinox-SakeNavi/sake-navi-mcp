import type Database from "better-sqlite3";

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS brands (
      id              INTEGER PRIMARY KEY,
      name            TEXT NOT NULL,
      brewery_name    TEXT,
      area            TEXT,
      area_id         INTEGER,
      ranking         INTEGER,
      score           REAL,
      ssi_type        TEXT,
      ssi_confidence  TEXT,
      flavor_hanayaka REAL,
      flavor_houjun   REAL,
      flavor_juukou   REAL,
      flavor_odayaka  REAL,
      flavor_dry      REAL,
      flavor_keikai   REAL,
      flavor_tags     TEXT,
      pairing_category TEXT,
      pairing_foods    TEXT,
      pairing_description TEXT,
      pairing_temperature TEXT,
      created_at      TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_brands_name ON brands(name);
    CREATE INDEX IF NOT EXISTS idx_brands_area ON brands(area);
    CREATE INDEX IF NOT EXISTS idx_brands_ssi_type ON brands(ssi_type);
    CREATE INDEX IF NOT EXISTS idx_brands_score ON brands(score);

    CREATE TABLE IF NOT EXISTS pairing_rules (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      category    TEXT NOT NULL,
      dish_name   TEXT NOT NULL,
      best_ssi    TEXT NOT NULL,
      good_ssi    TEXT,
      principle   TEXT,
      temperature TEXT,
      best_brands TEXT,
      good_brands TEXT,
      UNIQUE(category, dish_name)
    );

    CREATE INDEX IF NOT EXISTS idx_pairing_dish ON pairing_rules(dish_name);

    -- FTS5 for full-text search on brand names, brewery, area, and flavor tags
    CREATE VIRTUAL TABLE IF NOT EXISTS brands_fts USING fts5(
      name,
      brewery_name,
      area,
      flavor_tags,
      ssi_type,
      content='brands',
      content_rowid='id',
      tokenize='unicode61'
    );

    -- Triggers to keep FTS in sync
    CREATE TRIGGER IF NOT EXISTS brands_ai AFTER INSERT ON brands BEGIN
      INSERT INTO brands_fts(rowid, name, brewery_name, area, flavor_tags, ssi_type)
      VALUES (new.id, new.name, new.brewery_name, new.area, new.flavor_tags, new.ssi_type);
    END;

    CREATE TRIGGER IF NOT EXISTS brands_ad AFTER DELETE ON brands BEGIN
      INSERT INTO brands_fts(brands_fts, rowid, name, brewery_name, area, flavor_tags, ssi_type)
      VALUES ('delete', old.id, old.name, old.brewery_name, old.area, old.flavor_tags, old.ssi_type);
    END;

    CREATE TRIGGER IF NOT EXISTS brands_au AFTER UPDATE ON brands BEGIN
      INSERT INTO brands_fts(brands_fts, rowid, name, brewery_name, area, flavor_tags, ssi_type)
      VALUES ('delete', old.id, old.name, old.brewery_name, old.area, old.flavor_tags, old.ssi_type);
      INSERT INTO brands_fts(rowid, name, brewery_name, area, flavor_tags, ssi_type)
      VALUES (new.id, new.name, new.brewery_name, new.area, new.flavor_tags, new.ssi_type);
    END;
  `);
}
