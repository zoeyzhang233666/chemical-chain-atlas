import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { desktopTools } from "../mcp/desktop-tools.js";

export function getPublicMcpSettings() {
  const profile = process.env.SAG_DESKTOP_MCP_PROFILE;
  const clientConfigs = profile ? [{
    id: "desktop-stdio",
    title: "mcpServers JSON",
    config: {
      mcpServers: {
        sag: {
          type: "stdio",
          command: process.execPath,
          args: [fileURLToPath(new URL("../mcp/desktop-server.js", import.meta.url))],
          env: {
            ELECTRON_RUN_AS_NODE: "1",
            SAG_DESKTOP_MCP_PROFILE: path.resolve(profile),
            ...(process.env.SAG_DESKTOP_MCP_AUTO_LAUNCH === "1" ? { SAG_DESKTOP_MCP_AUTO_LAUNCH: "1" } : {})
          }
        }
      }
    }
  }] : [];

  return {
    clientConfigs,
    tools: desktopTools.map(({ name, description, schema, example }) => ({
      name, description, inputSchema: z.toJSONSchema(schema), example
    }))
  };
}
