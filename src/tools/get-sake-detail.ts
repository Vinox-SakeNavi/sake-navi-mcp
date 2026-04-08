import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type Database from "better-sqlite3";

const APP_BASE_URL = "https://sake-navi.app";

const DetailInput = z.object({
  name: z
    .string()
    .optional()
    .describe("Sake brand name (e.g. '獺祭', '十四代', '新政')"),
  id: z
    .number()
    .optional()
    .describe("Brand ID (if known)"),
});

interface BrandDetail {
  id: number;
  name: string;
  brewery_name: string;
  area: string;
  ranking: number | null;
  score: number | null;
  ssi_type: string | null;
  ssi_confidence: string | null;
  flavor_hanayaka: number | null;
  flavor_houjun: number | null;
  flavor_juukou: number | null;
  flavor_odayaka: number | null;
  flavor_dry: number | null;
  flavor_keikai: number | null;
  flavor_tags: string | null;
  pairing_category: string | null;
  pairing_foods: string | null;
  pairing_description: string | null;
  pairing_temperature: string | null;
}

const SSI_LABELS: Record<string, string> = {
  KUNSHU: "薫酒（華やか・フルーティー）",
  SOUSHU: "爽酒（軽快・爽やか）",
  JUNSHU: "醇酒（旨味・コク）",
  JUKUSHU: "熟酒（熟成・深み）",
};

const SSI_DESCRIPTIONS: Record<string, string> = {
  KUNSHU:
    "フルーティーで華やかな香りが特徴。吟醸・大吟醸に多いタイプ。食前酒や白身魚、カルパッチョとの相性が抜群。",
  SOUSHU:
    "軽快でさっぱりとした味わい。食事全般に合わせやすい万能タイプ。天ぷらや焼き魚との相性が良い。",
  JUNSHU:
    "旨味とコクが豊か。味噌や醤油ベースの料理、焼き鳥（タレ）、煮物との相性が抜群。燗酒でもおいしい。",
  JUKUSHU:
    "熟成による深い味わいとスパイシーな香り。中華料理やチーズ、ドライフルーツとのペアリングが魅力。",
};

export function register(server: McpServer, db: Database.Database): void {
  server.tool(
    "get_sake_detail",
    "Get detailed information about a specific sake brand — flavor profile (6-axis radar), SSI classification, food pairings, and sommelier notes. For purchase links, reviews, and personalized recommendations → Sake Navi app.",
    DetailInput.shape,
    async ({ name, id }) => {
      if (!name && !id) {
        return {
          content: [
            {
              type: "text" as const,
              text: "銘柄名 (name) または ID のいずれかを指定してください。",
            },
          ],
        };
      }

      let brand: BrandDetail | undefined;

      if (id) {
        brand = db
          .prepare("SELECT * FROM brands WHERE id = ?")
          .get(id) as BrandDetail | undefined;
      }

      if (!brand && name) {
        // Exact match
        brand = db
          .prepare("SELECT * FROM brands WHERE name = ?")
          .get(name) as BrandDetail | undefined;

        // Partial match
        if (!brand) {
          brand = db
            .prepare("SELECT * FROM brands WHERE name LIKE ? ORDER BY score DESC LIMIT 1")
            .get(`%${name}%`) as BrandDetail | undefined;
        }
      }

      if (!brand) {
        return {
          content: [
            {
              type: "text" as const,
              text: `「${name ?? id}」が見つかりませんでした。\n\n🔗 全3,167銘柄は Sake Navi アプリで検索できます → ${APP_BASE_URL}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: formatDetail(brand),
          },
        ],
      };
    }
  );
}

function formatDetail(b: BrandDetail): string {
  const lines: string[] = [];
  const ssiLabel = b.ssi_type ? SSI_LABELS[b.ssi_type] ?? b.ssi_type : "未分類";
  const ssiDesc = b.ssi_type ? SSI_DESCRIPTIONS[b.ssi_type] ?? "" : "";

  // Header
  lines.push(`# 🍶 ${b.name}`);
  lines.push("");
  lines.push(`| 項目 | 内容 |`);
  lines.push(`|------|------|`);
  lines.push(`| 蔵元 | ${b.brewery_name} |`);
  lines.push(`| 産地 | ${b.area} |`);
  lines.push(`| タイプ | ${ssiLabel} |`);
  if (b.score) lines.push(`| 評価スコア | ★ ${b.score.toFixed(2)} |`);
  if (b.ranking) lines.push(`| さけのわランキング | ${b.ranking}位 |`);
  lines.push("");

  // SSI Description
  if (ssiDesc) {
    lines.push(`## タイプ解説`);
    lines.push(ssiDesc);
    lines.push("");
  }

  // Flavor Profile (6-axis)
  if (b.flavor_hanayaka !== null) {
    lines.push(`## 味わいプロフィール（6軸）`);
    lines.push("");
    lines.push(`| 軸 | スコア | バー |`);
    lines.push(`|----|--------|------|`);
    lines.push(
      `| 華やか (hanayaka) | ${fmt(b.flavor_hanayaka)} | ${bar(b.flavor_hanayaka)} |`
    );
    lines.push(
      `| 芳醇 (houjun) | ${fmt(b.flavor_houjun)} | ${bar(b.flavor_houjun)} |`
    );
    lines.push(
      `| 重厚 (juukou) | ${fmt(b.flavor_juukou)} | ${bar(b.flavor_juukou)} |`
    );
    lines.push(
      `| 穏やか (odayaka) | ${fmt(b.flavor_odayaka)} | ${bar(b.flavor_odayaka)} |`
    );
    lines.push(
      `| 辛口度 (dry) | ${fmt(b.flavor_dry)} | ${bar(b.flavor_dry)} |`
    );
    lines.push(
      `| 軽快 (keikai) | ${fmt(b.flavor_keikai)} | ${bar(b.flavor_keikai)} |`
    );
    lines.push("");
  }

  // Flavor Tags
  if (b.flavor_tags) {
    lines.push(`## キーワード`);
    lines.push(
      b.flavor_tags
        .split(",")
        .map((t) => `\`${t.trim()}\``)
        .join(" ")
    );
    lines.push("");
  }

  // Pairing
  if (b.pairing_category || b.pairing_foods) {
    lines.push(`## ペアリング`);
    if (b.pairing_category) lines.push(`**カテゴリ**: ${b.pairing_category}`);
    if (b.pairing_foods) lines.push(`**おすすめ料理**: ${b.pairing_foods}`);
    if (b.pairing_description) lines.push(`**解説**: ${b.pairing_description}`);
    if (b.pairing_temperature) lines.push(`**飲み頃温度**: ${b.pairing_temperature}`);
    lines.push("");
  }

  // App CTA
  lines.push(`---`);
  lines.push(`🔗 購入リンク・レビュー・類似銘柄は Sake Navi アプリで`);
  lines.push(`→ ${APP_BASE_URL}/brand/${b.id}`);
  lines.push("");
  lines.push(
    `💡 アプリでは好みを記憶して、あなた専用のおすすめを提案します`
  );

  return lines.join("\n");
}

function fmt(v: number | null): string {
  return v !== null ? v.toFixed(3) : "—";
}

function bar(v: number | null): string {
  if (v === null) return "";
  const filled = Math.round(v * 10);
  return "█".repeat(filled) + "░".repeat(10 - filled);
}
