import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type Database from "better-sqlite3";

const APP_BASE_URL = "https://sake-navi.app";

const ExploreInput = z.object({
  area: z
    .string()
    .describe(
      "Prefecture or region name, e.g. '新潟県', '山形県', '京都府', '東北' (supports partial match)"
    ),
  ssi_type: z
    .enum(["KUNSHU", "SOUSHU", "JUNSHU", "JUKUSHU"])
    .optional()
    .describe("Filter by SSI type"),
  limit: z
    .number()
    .min(1)
    .max(20)
    .default(10)
    .describe("Max results (default: 10)"),
});

interface BrandRow {
  id: number;
  name: string;
  brewery_name: string;
  area: string;
  score: number | null;
  ssi_type: string | null;
  flavor_tags: string | null;
  ranking: number | null;
}

interface AreaStats {
  area: string;
  total: number;
  with_score: number;
  avg_score: number | null;
  ssi_kunshu: number;
  ssi_soushu: number;
  ssi_junshu: number;
  ssi_jukushu: number;
}

const SSI_LABELS: Record<string, string> = {
  KUNSHU: "薫酒",
  SOUSHU: "爽酒",
  JUNSHU: "醇酒",
  JUKUSHU: "熟酒",
};

// Region groups for broader searches
const REGION_MAP: Record<string, string[]> = {
  東北: ["青森県", "秋田県", "岩手県", "宮城県", "山形県", "福島県"],
  関東: ["茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県"],
  北陸: ["新潟県", "富山県", "石川県", "福井県"],
  中部: ["山梨県", "長野県", "岐阜県", "静岡県", "愛知県"],
  関西: ["三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県"],
  中国: ["鳥取県", "島根県", "岡山県", "広島県", "山口県"],
  四国: ["徳島県", "香川県", "愛媛県", "高知県"],
  九州: ["福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"],
};

export function register(server: McpServer, db: Database.Database): void {
  server.tool(
    "explore_region",
    "Explore sake from a specific Japanese prefecture or region. Shows regional statistics (brewery count, SSI type distribution) and top-rated brands. Covers all 47 prefectures. For the interactive regional map → Sake Navi app.",
    ExploreInput.shape,
    async ({ area, ssi_type, limit }) => {
      // Resolve region groups
      const areas = resolveAreas(area);

      if (areas.length === 0) {
        return {
          content: [
            {
              type: "text" as const,
              text: `「${area}」に該当する地域が見つかりませんでした。都道府県名（例: 新潟県）または地域名（例: 東北）で指定してください。\n\n🔗 地域マップは Sake Navi アプリで → ${APP_BASE_URL}/regions`,
            },
          ],
        };
      }

      const isRegion = areas.length > 1;
      const areaLabel = isRegion ? area : areas[0];

      // Get stats
      const stats = getAreaStats(db, areas);

      // Get top brands
      const brands = getTopBrands(db, areas, ssi_type, limit);

      const lines: string[] = [
        `# 🗾 ${areaLabel}の日本酒\n`,
      ];

      // Stats summary
      if (stats.length > 0) {
        const totalBrands = stats.reduce((s, a) => s + a.total, 0);
        const totalWithScore = stats.reduce((s, a) => s + a.with_score, 0);
        const allScores = stats.filter((a) => a.avg_score);
        const avgScore =
          allScores.length > 0
            ? allScores.reduce((s, a) => s + (a.avg_score ?? 0), 0) /
              allScores.length
            : null;

        lines.push(`## 地域概要`);
        lines.push(`- **登録銘柄数**: ${totalBrands}`);
        lines.push(`- **評価付き銘柄**: ${totalWithScore}`);
        if (avgScore) lines.push(`- **平均スコア**: ★ ${avgScore.toFixed(2)}`);

        // SSI distribution
        const kunshu = stats.reduce((s, a) => s + a.ssi_kunshu, 0);
        const soushu = stats.reduce((s, a) => s + a.ssi_soushu, 0);
        const junshu = stats.reduce((s, a) => s + a.ssi_junshu, 0);
        const jukushu = stats.reduce((s, a) => s + a.ssi_jukushu, 0);

        lines.push("");
        lines.push(`## SSI タイプ分布`);
        lines.push(`| タイプ | 銘柄数 | 割合 |`);
        lines.push(`|--------|--------|------|`);
        const total = kunshu + soushu + junshu + jukushu || 1;
        lines.push(
          `| 薫酒 (KUNSHU) | ${kunshu} | ${pct(kunshu, total)} |`
        );
        lines.push(
          `| 爽酒 (SOUSHU) | ${soushu} | ${pct(soushu, total)} |`
        );
        lines.push(
          `| 醇酒 (JUNSHU) | ${junshu} | ${pct(junshu, total)} |`
        );
        lines.push(
          `| 熟酒 (JUKUSHU) | ${jukushu} | ${pct(jukushu, total)} |`
        );
        lines.push("");
      }

      // Top brands
      if (brands.length > 0) {
        const typeLabel = ssi_type ? `（${SSI_LABELS[ssi_type]}）` : "";
        lines.push(`## トップ銘柄${typeLabel}`);
        for (const [i, b] of brands.entries()) {
          const scoreStr = b.score ? `★ ${b.score.toFixed(2)}` : "";
          const rankStr = b.ranking ? `#${b.ranking}` : "";
          const ssiStr = b.ssi_type ? SSI_LABELS[b.ssi_type] ?? "" : "";
          const tags = b.flavor_tags
            ? b.flavor_tags.split(",").slice(0, 4).join("、")
            : "";

          lines.push(
            `${i + 1}. **${b.name}** ${scoreStr} ${rankStr}`
          );
          lines.push(`   ${b.brewery_name} ｜ ${b.area} ｜ ${ssiStr}`);
          if (tags) lines.push(`   味わい: ${tags}`);
          lines.push(`   🔗 ${APP_BASE_URL}/brand/${b.id}`);
          lines.push("");
        }
      }

      lines.push(`---`);
      lines.push(
        `🔗 ${areaLabel}の酒蔵マップ・イベント情報は Sake Navi アプリで → ${APP_BASE_URL}/regions/${encodeURIComponent(areaLabel)}`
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

function resolveAreas(input: string): string[] {
  // Check region groups
  for (const [region, prefectures] of Object.entries(REGION_MAP)) {
    if (input === region || input.includes(region)) {
      return prefectures;
    }
  }

  // Direct prefecture (add 県/府/都 if missing)
  const normalized = input.trim();
  if (
    normalized.endsWith("県") ||
    normalized.endsWith("府") ||
    normalized.endsWith("都") ||
    normalized === "北海道"
  ) {
    return [normalized];
  }

  // Try adding suffixes
  const candidates = [`${normalized}県`, `${normalized}府`, `${normalized}都`];
  return [normalized, ...candidates];
}

function getAreaStats(
  db: Database.Database,
  areas: string[]
): AreaStats[] {
  const placeholders = areas.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT
        area,
        count(*) as total,
        count(score) as with_score,
        avg(score) as avg_score,
        sum(CASE WHEN ssi_type = 'KUNSHU' THEN 1 ELSE 0 END) as ssi_kunshu,
        sum(CASE WHEN ssi_type = 'SOUSHU' THEN 1 ELSE 0 END) as ssi_soushu,
        sum(CASE WHEN ssi_type = 'JUNSHU' THEN 1 ELSE 0 END) as ssi_junshu,
        sum(CASE WHEN ssi_type = 'JUKUSHU' THEN 1 ELSE 0 END) as ssi_jukushu
      FROM brands
      WHERE area IN (${placeholders})
      GROUP BY area`
    )
    .all(...areas) as AreaStats[];
}

function getTopBrands(
  db: Database.Database,
  areas: string[],
  ssiType: string | undefined,
  limit: number
): BrandRow[] {
  const placeholders = areas.map(() => "?").join(",");
  let sql = `
    SELECT id, name, brewery_name, area, score, ssi_type, flavor_tags, ranking
    FROM brands
    WHERE area IN (${placeholders})
  `;
  const params: unknown[] = [...areas];

  if (ssiType) {
    sql += ` AND ssi_type = ?`;
    params.push(ssiType);
  }

  sql += ` ORDER BY CASE WHEN score IS NOT NULL THEN score ELSE 0 END DESC LIMIT ?`;
  params.push(limit);

  return db.prepare(sql).all(...params) as BrandRow[];
}

function pct(n: number, total: number): string {
  return `${((n / total) * 100).toFixed(0)}%`;
}
