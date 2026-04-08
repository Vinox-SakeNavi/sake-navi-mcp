import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getDb } from "./db/connection.js";
import { initSchema } from "./db/schema.js";

import { register as registerSearchSake } from "./tools/search-sake.js";
import { register as registerRecommendPairing } from "./tools/recommend-pairing.js";
import { register as registerGetSakeDetail } from "./tools/get-sake-detail.js";
import { register as registerExploreRegion } from "./tools/explore-region.js";

export function createServer(): McpServer {
  const server = new McpServer({
    name: "sake-navi",
    version: "0.1.0",
  });

  const db = getDb();
  initSchema(db);

  registerSearchSake(server, db);
  registerRecommendPairing(server, db);
  registerGetSakeDetail(server, db);
  registerExploreRegion(server, db);

  return server;
}
