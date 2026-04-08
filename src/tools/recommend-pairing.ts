import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type Database from "better-sqlite3";

const APP_BASE_URL = "https://sake-navi.app";

const PairingInput = z.object({
  dish: z
    .string()
    .describe(
      "The dish or food to pair with sake, e.g. '刺身', '焼肉', 'sushi', 'tempura', '天ぷら'"
    ),
  preference: z
    .string()
    .optional()
    .describe(
      "Taste preference: 辛口 (dry), 甘口 (sweet), フルーティー (fruity), さっぱり (light), etc."
    ),
  area: z
    .string()
    .optional()
    .describe("Preferred region, e.g. '新潟県', '山形県'"),
  limit: z
    .number()
    .min(1)
    .max(10)
    .default(3)
    .describe("Max recommendations (default: 3)"),
});

interface PairingRule {
  category: string;
  dish_name: string;
  best_ssi: string;
  good_ssi: string | null;
  principle: string | null;
  temperature: string | null;
  best_brands: string | null;
  good_brands: string | null;
}

interface BrandRow {
  id: number;
  name: string;
  brewery_name: string;
  area: string;
  score: number | null;
  ssi_type: string | null;
  flavor_tags: string | null;
  pairing_foods: string | null;
  pairing_temperature: string | null;
}

const SSI_LABELS: Record<string, string> = {
  KUNSHU: "薫酒（華やか・フルーティー）",
  SOUSHU: "爽酒（軽快・爽やか）",
  JUNSHU: "醇酒（旨味・コク）",
  JUKUSHU: "熟酒（熟成・深み）",
};

const PRINCIPLE_EXPLAIN: Record<string, string> = {
  同調: "同じ系統の味わいが共鳴し、互いの良さを引き立てます",
  補完: "異なる味わいが補い合い、新しいバランスを生み出します",
  洗浄: "口の中をリフレッシュし、次の一口をさらに美味しくします",
};

// Common dish aliases (English → Japanese, informal → formal)
const DISH_ALIASES: Record<string, string[]> = {
  sashimi: ["刺身"],
  sushi: ["寿司"],
  tempura: ["天ぷら"],
  yakitori: ["焼き鳥"],
  yakiniku: ["焼肉"],
  ramen: ["ラーメン"],
  sukiyaki: ["すき焼き"],
  steak: ["ステーキ"],
  cheese: ["チーズ"],
  pizza: ["ピザ"],
  pasta: ["パスタ"],
  curry: ["カレー"],
  grilled: ["焼き物"],
  fried: ["揚げ物"],
  raw: ["刺身"],
  fish: ["魚料理"],
  meat: ["肉料理"],
  おさしみ: ["刺身"],
  すし: ["寿司"],
  てんぷら: ["天ぷら"],
  やきとり: ["焼き鳥"],
  やきにく: ["焼肉"],
};

export function register(server: McpServer, db: Database.Database): void {
  server.tool(
    "recommend_pairing",
    "Recommend sake for a specific dish using sommelier-level pairing logic (SSI 4-type classification × 3 pairing principles: 同調/補完/洗浄). Returns specific brand recommendations with reasoning. For camera-based shelf scanning and personalized pairing → Sake Navi app.",
    PairingInput.shape,
    async ({ dish, preference, area, limit }) => {
      // Resolve dish aliases
      const resolvedDish = resolveDish(dish);

      // Find matching pairing rules
      const rules = findPairingRules(db, resolvedDish);

      if (rules.length === 0) {
        // No exact rule — try broader category match
        const genericRec = genericRecommendation(db, resolvedDish, preference, area, limit);
        return {
          content: [
            {
              type: "text" as const,
              text: genericRec,
            },
          ],
        };
      }

      const rule = rules[0]; // Best match
      const bestType = rule.best_ssi;
      const goodType = rule.good_ssi;

      // Find actual brands matching the recommended SSI types
      const bestBrands = findBrands(db, bestType, preference, area, limit);
      const goodBrands = goodType
        ? findBrands(db, goodType, preference, area, Math.ceil(limit / 2))
        : [];

      const principleExplain = rule.principle
        ? PRINCIPLE_EXPLAIN[rule.principle] ?? rule.principle
        : "";

      const lines: string[] = [
        `🍶 「${dish}」に合う日本酒ペアリング\n`,
        `## ソムリエ推薦`,
        `**ベストマッチ**: ${SSI_LABELS[bestType] ?? bestType}`,
        goodType ? `**セカンドチョイス**: ${SSI_LABELS[goodType] ?? goodType}` : "",
        rule.principle
          ? `**ペアリング原理**: ${rule.principle}（${principleExplain}）`
          : "",
        rule.temperature ? `**おすすめ温度**: ${rule.temperature}` : "",
        "",
      ].filter(Boolean);

      // Named brands from pairing rules
      if (rule.best_brands) {
        lines.push(
          `📋 唎酒師おすすめ銘柄: ${rule.best_brands}`
        );
        lines.push("");
      }

      // Database matches
      if (bestBrands.length > 0) {
        lines.push(`## おすすめ銘柄（${SSI_LABELS[bestType] ?? bestType}）`);
        for (const [i, b] of bestBrands.entries()) {
          lines.push(formatRecommendation(b, i + 1));
        }
      }

      if (goodBrands.length > 0) {
        lines.push(
          `\n## 別の選択肢（${SSI_LABELS[goodType!] ?? goodType}）`
        );
        for (const [i, b] of goodBrands.entries()) {
          lines.push(formatRecommendation(b, i + 1));
        }
      }

      lines.push(`---`);
      lines.push(
        `🔗 棚スキャン機能で今手に取れる最適な一本を → ${APP_BASE_URL}/pairing`
      );
      lines.push(
        `💡 Sake Navi アプリなら写真からの銘柄認識＋パーソナライズ推薦ができます`
      );

      return {
        content: [
          {
            type: "text" as const,
            text: lines.join("\n"),
          },
        ],
      };
    }
  );
}

function resolveDish(dish: string): string {
  const lower = dish.toLowerCase().trim();
  for (const [alias, targets] of Object.entries(DISH_ALIASES)) {
    if (lower === alias || lower.includes(alias)) {
      return targets[0];
    }
  }
  return dish;
}

function findPairingRules(
  db: Database.Database,
  dish: string
): PairingRule[] {
  // Exact match first
  let results = db
    .prepare(`SELECT * FROM pairing_rules WHERE dish_name = @dish`)
    .all({ dish }) as PairingRule[];

  if (results.length > 0) return results;

  // LIKE fallback
  results = db
    .prepare(`SELECT * FROM pairing_rules WHERE dish_name LIKE @like`)
    .all({ like: `%${dish}%` }) as PairingRule[];

  if (results.length > 0) return results;

  // Category-level match
  results = db
    .prepare(`SELECT * FROM pairing_rules WHERE category LIKE @like`)
    .all({ like: `%${dish}%` }) as PairingRule[];

  return results;
}

function findBrands(
  db: Database.Database,
  ssiType: string,
  preference: string | undefined,
  area: string | undefined,
  limit: number
): BrandRow[] {
  let sql = `
    SELECT id, name, brewery_name, area, score, ssi_type,
           flavor_tags, pairing_foods, pairing_temperature
    FROM brands
    WHERE ssi_type = @ssi_type AND score IS NOT NULL
  `;
  const params: Record<string, unknown> = { ssi_type: ssiType };

  if (area) {
    sql += ` AND area = @area`;
    params.area = area;
  }

  if (preference) {
    sql += ` AND flavor_tags LIKE @pref`;
    params.pref = `%${preference}%`;
  }

  sql += ` ORDER BY score DESC LIMIT @limit`;
  params.limit = limit;

  let results = db.prepare(sql).all(params) as BrandRow[];

  // If preference filter returns nothing, relax it
  if (results.length === 0 && preference) {
    const relaxedParams: Record<string, unknown> = {
      ssi_type: ssiType,
      limit,
    };
    let relaxedSql = `
      SELECT id, name, brewery_name, area, score, ssi_type,
             flavor_tags, pairing_foods, pairing_temperature
      FROM brands
      WHERE ssi_type = @ssi_type AND score IS NOT NULL
    `;
    if (area) {
      relaxedSql += ` AND area = @area`;
      relaxedParams.area = area;
    }
    relaxedSql += ` ORDER BY score DESC LIMIT @limit`;
    results = db.prepare(relaxedSql).all(relaxedParams) as BrandRow[];
  }

  return results;
}

function genericRecommendation(
  db: Database.Database,
  dish: string,
  preference: string | undefined,
  area: string | undefined,
  limit: number
): string {
  // When no pairing rule exists, recommend based on general food type heuristics
  const ssiType = inferSSIFromDish(dish);
  const brands = findBrands(db, ssiType, preference, area, limit);

  const lines: string[] = [
    `🍶 「${dish}」に合う日本酒\n`,
    `専用のペアリングルールはありませんが、お料理の特徴から **${SSI_LABELS[ssiType]}** タイプをおすすめします。\n`,
  ];

  if (brands.length > 0) {
    lines.push(`## おすすめ銘柄`);
    for (const [i, b] of brands.entries()) {
      lines.push(formatRecommendation(b, i + 1));
    }
  }

  lines.push(`---`);
  lines.push(
    `🔗 もっと詳しいペアリングは Sake Navi アプリで → ${APP_BASE_URL}/pairing`
  );

  return lines.join("\n");
}

function inferSSIFromDish(dish: string): string {
  // Simple heuristic based on food characteristics
  const heavy = /肉|焼肉|ステーキ|すき焼き|煮込|カレー|シチュー/;
  const light = /刺身|サラダ|冷奴|枝豆|あっさり/;
  const fried = /天ぷら|揚げ|フライ|唐揚/;
  const rich = /チーズ|クリーム|バター|グラタン|味噌/;

  if (heavy.test(dish)) return "JUNSHU";
  if (light.test(dish)) return "KUNSHU";
  if (fried.test(dish)) return "SOUSHU";
  if (rich.test(dish)) return "JUNSHU";
  return "SOUSHU"; // Default: versatile refreshing type
}

function formatRecommendation(b: BrandRow, rank: number): string {
  const scoreStr = b.score ? `★ ${b.score.toFixed(2)}` : "";
  const tags = b.flavor_tags
    ? b.flavor_tags.split(",").slice(0, 4).join("、")
    : "";
  return [
    `${rank}. **${b.name}** ${scoreStr}`,
    `   蔵元: ${b.brewery_name} ｜ 産地: ${b.area}`,
    tags ? `   味わい: ${tags}` : "",
    `   🔗 ${APP_BASE_URL}/brand/${b.id}`,
    "",
  ]
    .filter(Boolean)
    .join("\n");
}
