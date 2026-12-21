import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { desktopTools } from "./desktop-tools.js";

const runtimeSchema = z.object({
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u),
  token: z.string().regex(/^[0-9a-f]{64}$/u)
});
type Runtime = z.infer<typeof runtimeSchema>;

const profile = process.env.SAG_DESKTOP_MCP_PROFILE;
const autoLaunchSetting = process.env.SAG_DESKTOP_MCP_AUTO_LAUNCH;
// Configurations copied from 0.1.7 have no launch flag.
const legacyInstalledConfig = autoLaunchSetting === undefined
  && path.basename(profile ?? "") === "SAG-V1"
  && /[\\/]resources[\\/]backend[\\/]/iu.test(import.meta.filename)
  && !/[\\/]build[\\/]resources[\\/]/iu.test(import.meta.filename);
const canAutoLaunch = Boolean(profile && (autoLaunchSetting === "1" || legacyInstalledConfig));
const server = new McpServer({ name: "chemical-chain-atlas", version: "1.0.0" });

function request(runtime: Runtime, route: string, signal: AbortSignal, body?: object) {
  const headers: Record<string, string> = { "X-SAG-Desktop-Token": runtime.token };
  if (body) headers["Content-Type"] = "application/json";
  return fetch(runtime.origin + route, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal
  });
}

async function readRuntime(): Promise<Runtime | undefined> {
  if (!profile) return;
  try {
    return runtimeSchema.parse(JSON.parse(await readFile(path.join(profile, "mcp-runtime.json"), "utf8")));
  } catch {
    return undefined;
  }
}

function launchAtlas() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SAG_DESKTOP_MCP_PROFILE;
  delete env.SAG_DESKTOP_MCP_AUTO_LAUNCH;
  const app = spawn(process.execPath, [], { env, stdio: "ignore", detached: true, windowsHide: true });
  app.on("error", (error) => process.stderr.write(`${error.message}\n`));
  app.unref();
}

async function connectToAtlas(signal: AbortSignal): Promise<Runtime> {
  const deadline = Date.now() + 45_000;
  let launched = false;
  do {
    signal.throwIfAborted();
    const runtime = await readRuntime();
    const health = runtime && await request(runtime, "/health", AbortSignal.any([
      signal, AbortSignal.timeout(900)
    ])).catch(() => undefined);
    if (runtime && health?.ok) {
      await health.body?.cancel();
      return runtime;
    }
    if (!launched && canAutoLaunch) {
      launchAtlas();
      launched = true;
    }
    if (!launched) break;
    await delay(350, undefined, { signal });
  } while (Date.now() < deadline);
  throw new Error("化工产业链图谱的本地数据库服务暂不可用，请打开桌面应用后重试。");
}

for (const tool of desktopTools) {
  server.registerTool(tool.name, {
    description: tool.description,
    inputSchema: tool.schema,
    annotations: { readOnlyHint: tool.name !== "sag_stage_routes", destructiveHint: false, openWorldHint: false }
  }, async (input, extra): Promise<CallToolResult> => {
    try {
      const runtime = await connectToAtlas(extra.signal);
      const { path: route, body } = tool.request(input);
      const response = await request(runtime, route, AbortSignal.any([
        extra.signal, AbortSignal.timeout(55_000)
      ]), body);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? `本地数据库请求失败 (${response.status})`);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "本地数据库请求失败。" }] };
    }
  });
}

await server.connect(new StdioServerTransport());
