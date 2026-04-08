#!/usr/bin/env node

/**
 * SakeNavi MCP Server — stdio transport
 *
 * AI sommelier for 3,167 Japanese sake brands.
 * Search, pairing recommendations, brand details, regional exploration.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { closeDb } from "./db/connection.js";

const server = createServer();
const transport = new StdioServerTransport();

await server.connect(transport);
console.error("SakeNavi MCP Server running on stdio");

process.on("SIGINT", () => {
  closeDb();
  process.exit(0);
});
process.on("SIGTERM", () => {
  closeDb();
  process.exit(0);
});
