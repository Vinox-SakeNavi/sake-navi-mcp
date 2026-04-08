import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type Database from "better-sqlite3";

const APP_BASE_URL = "https://sake-navi.app";

const SearchInput = z.object({
  query: z
    .string()
    .describe(
      "Search query — brand name, brewery, region (area), flavor keywords, or SSI type (薫酒/爽酒/醇酒/熟酒). Supports Japanese and English."
    ),
  area: z
    .string()
    .optional()
    .describe("Filter by region, e.g. '新潟県', '京都府', '山形県'"),
  ssi_type: z
    .enum(["KUNSHU", "SOUSHU", "JUNSHU", "JUKUSHU"])
    .optional()
    .describe(
      "Filter by SSI classification: KUNSHU (薫酒/aromatic), SOUSHU (爽酒/refreshing), JUNSHU (醇酒/rich), JUKUSHU (熟酒/aged)"
    ),
  limit: z
    .number()
    .min(1)
    .max(20)
    .default(5)
    .describe("Max results to return (default: 5)"),
});

interface BrandRow {
  id: number;
  name: string;
  brewery_name: string;
  area: string;
  ranking: number | null;
  score: number | null;
  ssi_type: string | null;
  ssi_confidence: string | null;
  flavor_tags: string | null;
  pairing_category: string | null;
  pairing_foods: string | null;
  pairing_temperature: string | null;
}

// SSI type labels for display
const SSI_LABELS: Record<string, string> = {
  KUNSHU: "薫酒（華やか・フルーティー）",
  SOUSHU: "爽酒（軽快・爽やか）",
  JUNSHU: "醇酒（旨味・コク）",
  JUKUSHU: "熟酒（熟成・深み）",
};

// Map Japanese SSI names to IDs
const SSI_ALIASES: Record<string, string> = {
  薫酒: "KUNSHU",
  爽酒: "SOUSHU",
  醇酒: "JUNSHU",
  熟酒: "JUKUSHU",
  フルーティー: "KUNSHU",
  フルーティ: "KUNSHU",
  華やか: "KUNSHU",
  aromatic: "KUNSHU",
  fragrant: "KUNSHU",
  爽やか: "SOUSHU",
  さっぱり: "SOUSHU",
  軽快: "SOUSHU",
  refreshing: "SOUSHU",
  light: "SOUSHU",
  旨味: "JUNSHU",
  コク: "JUNSHU",
  どっしり: "JUNSHU",
  rich: "JUNSHU",
  "full-bodied": "JUNSHU",
  熟成: "JUKUSHU",
  古酒: "JUKUSHU",
  aged: "JUKUSHU",
  mature: "JUKUSHU",
};

export function register(server: McpServer, db: Database.Database): void {
  server.tool(
    "search_sake",
    "Search 3,167 Japanese sake brands by name, brewery, region, flavor, or SSI type. Returns top matches with flavor profiles and pairing info. For full details, tasting notes, and purchase links → Sake Navi app.",
    SearchInput.shape,
    async ({ query, area, ssi_type, limit }) => {
      // Check if query contains an SSI alias
      if (!ssi_type) {
        for (const [alias, type] of Object.entries(SSI_ALIASES)) {
          if (query.includes(alias)) {
            ssi_type = type as "KUNSHU" | "SOUSHU" | "JUNSHU" | "JUKUSHU";
            break;
          }
        }
      }

      // Try FTS5 first
      let results = ftsSearch(db, query, area, ssi_type, limit);

      // Fallback to LIKE if FTS returns nothing
      if (results.length === 0) {
        results = likeSearch(db, query, area, ssi_type, limit);
      }

      if (results.length === 0) {
        return {
          content: [
            {
              type: "text" as const,
              text: `「${query}」に該当する日本酒が見つかりませんでした。別のキーワードや地域名で検索してみてください。\n\n🔗 全3,167銘柄の検索は Sake Navi アプリで → ${APP_BASE_URL}`,
            },
          ],
        };
      }

      const formatted = results.map((r, i) => formatBrand(r, i + 1));

      return {
        content: [
          {
            type: "text" as const,
            text: [
              `🍶 「${query}」の検索結果（${results.length}件）\n`,
              ...formatted,
              `---`,
              `🔗 詳しい味わい・購入情報は Sake Navi アプリで → ${APP_BASE_URL}`,
              `💡 Sake Navi MCP は 3,167銘柄・47都道府県をカバーしています`,
            ].join("\n"),
          },
        ],
      };
    }
  );
}

function ftsSearch(
  db: Database.Database,
  query: string,
  area: string | undefined,
  ssiType: string | undefined,
  limit: number
): BrandRow[] {
  // Build FTS query — escape special chars
  const ftsQuery = query.replace(/['"*(){}[\]^~\\]/g, "").trim();
  if (!ftsQuery) return [];

  let sql = `
    SELECT b.id, b.name, b.brewery_name, b.area, b.ranking, b.score,
           b.ssi_type, b.ssi_confidence, b.flavor_tags,
           b.pairing_category, b.pairing_foods, b.pairing_temperature
    FROM brands_fts f
    JOIN brands b ON b.id = f.rowid
    WHERE brands_fts MATCH @query
  `;
  const params: Record<string, unknown> = { query: ftsQuery };

  if (area) {
    sql += ` AND b.area = @area`;
    params.area = area;
  }
  if (ssiType) {
    sql += ` AND b.ssi_type = @ssi_type`;
    params.ssi_type = ssiType;
  }

  sql += ` ORDER BY CASE WHEN b.score IS NOT NULL THEN b.score ELSE 0 END DESC LIMIT @limit`;
  params.limit = limit;

  try {
    return db.prepare(sql).all(params) as BrandRow[];
  } catch {
    return [];
  }
}

function likeSearch(
  db: Database.Database,
  query: string,
  area: string | undefined,
  ssiType: string | undefined,
  limit: number
): BrandRow[] {
  const like = `%${query}%`;
  let sql = `
    SELECT id, name, brewery_name, area, ranking, score,
           ssi_type, ssi_confidence, flavor_tags,
           pairing_category, pairing_foods, pairing_temperature
    FROM brands
    WHERE (name LIKE @like OR brewery_name LIKE @like OR area LIKE @like OR flavor_tags LIKE @like)
  `;
  const params: Record<string, unknown> = { like };

  if (area) {
    sql += ` AND area = @area`;
    params.area = area;
  }
  if (ssiType) {
    sql += ` AND ssi_type = @ssi_type`;
    params.ssi_type = ssiType;
  }

  sql += ` ORDER BY CASE WHEN score IS NOT NULL THEN score ELSE 0 END DESC LIMIT @limit`;
  params.limit = limit;

  return db.prepare(sql).all(params) as BrandRow[];
}

function formatBrand(r: BrandRow, rank: number): string {
  const lines: string[] = [];
  const ssiLabel = r.ssi_type ? SSI_LABELS[r.ssi_type] ?? r.ssi_type : "未分類";
  const scoreStr = r.score ? `★ ${r.score.toFixed(2)}` : "";
  const rankStr = r.ranking ? `（さけのわランキング ${r.ranking}位）` : "";

  lines.push(`### ${rank}. ${r.name} ${scoreStr} ${rankStr}`);
  lines.push(`   蔵元: ${r.brewery_name} ｜ 産地: ${r.area}`);
  lines.push(`   タイプ: ${ssiLabel}`);

  if (r.flavor_tags) {
    const tags = r.flavor_tags.split(",").slice(0, 6).join("、");
    lines.push(`   味わい: ${tags}`);
  }

  if (r.pairing_foods) {
    lines.push(`   おすすめ料理: ${r.pairing_foods}`);
  }
  if (r.pairing_temperature) {
    lines.push(`   飲み頃温度: ${r.pairing_temperature}`);
  }

  lines.push(
    `   🔗 ${APP_BASE_URL}/brand/${r.id}`
  );
  lines.push("");

  return lines.join("\n");
}
