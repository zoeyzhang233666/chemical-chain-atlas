import {registerBooks} from "../library/books.js";
import fs from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import { config } from "../config/env.js";
import { ingestionService } from "../services/ingestion-service.js";
import {semanticSearch} from "../library/semantic.js";
import { searchService } from "../services/search-service.js";
import { graphService } from "../services/graph-service.js";
import { logger } from "../observability/logger.js";
import { webuiService } from "../services/webui-service.js";
import { desktopSearchInput } from "../mcp/desktop-tools.js";
import { getPublicMcpSettings } from "../services/mcp-settings-service.js";
import { listModelCallLogs } from "../observability/model-call-log.js";
import { projectExportService } from "../services/project-export-service.js";

const rootDir = process.cwd();
const webDistDir = path.join(rootDir, "web", "dist");
const webIndexFile = path.join(webDistDir, "index.html");
const MAX_HTTP_BODY_BYTES = 64 * 1024 * 1024;

const ingestSchema = z.object({
  sourceId: z.guid().optional(),
  title: z.string().min(1),
  content: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
  extract: z.boolean().optional(),
  waitForCompletion: z.boolean().optional(),
  chunking: z.object({
    mode: z.enum(["heading_strict", "token"]).optional(),
    maxTokens: z.number().int().min(64).max(8192).optional(),
    overlapTokens: z.number().int().min(0).max(4096).optional()
  }).optional()
});

const searchSchema = z.object({
  query: z.string().min(1),
  sourceIds: z.array(z.guid()).min(1),
  strategy: z.enum(["vector", "multi"]).optional(),
  searchMode: z.enum(["standard", "fast"]).optional(),
  subStrategy: z.enum(["multi", "multi1", "hopllm"]).optional(),
  topK: z.number().int().positive().max(50).optional(),
  returnTrace: z.boolean().optional(),
  multi: z.object({
    entityTopK: z.number().int().positive().optional(),
    multiTopK: z.number().int().positive().optional(),
    keySimilarityThreshold: z.number().min(0).max(1).optional(),
    similarityThreshold: z.number().min(0).max(1).optional(),
    maxHops: z.number().int().min(0).max(10).optional(),
    maxEvents: z.number().int().positive().optional(),
    maxEventsA: z.number().int().positive().optional(),
    maxEventsB: z.number().int().min(0).optional(),
    maxHopRetries: z.number().int().positive().max(10).optional(),
    rerankTopK: z.number().int().positive().max(20).optional(),
    maxSections: z.number().int().positive().max(50).optional()
  }).optional()
});

const uploadSchema = z.object({
  sourceId: z.guid().optional(),
  title: z.string().min(1).optional(),
  fileName: z.string().min(1),
  content: z.string(),
  extract: z.boolean().optional(),
  chunking: z.object({
    mode: z.enum(["heading_strict", "token"]).optional(),
    maxTokens: z.number().int().min(64).max(8192).optional(),
    overlapTokens: z.number().int().min(0).max(4096).optional()
  }).optional()
});

const structuredImportSchema = z.object({
  sourceId: z.guid(),
  appendToDocumentId: z.guid().optional(),
  title: z.string().min(1).optional(),
  fileName: z.string().min(1).optional(),
  format: z.enum(["auto", "json", "csv", "markdown"]).default("auto"),
  content: z.string().min(1)
});

const structuredImportFileJobQuerySchema = z.object({
  sourceId: z.guid(),
  appendToDocumentId: z.guid().optional(),
  title: z.string().min(1).optional(),
  fileName: z.string().min(1),
  format: z.enum(["auto", "json", "csv", "markdown"]).default("auto")
});

const exportFilesQuerySchema = z.object({
  format: z.enum(["csv", "json"]).default("csv"),
  profile: z.enum(["simple", "full"]).default("simple"),
  split: z.enum(["none", "documents", "size"]).default("none"),
  maxBytes: z.coerce.number().int().min(128 * 1024).max(1024 * 1024 * 1024).optional()
});

const projectSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional().nullable()
});


const graphQuerySchema = z.object({
  chunkIds: z.string().optional(),
  eventIds: z.string().optional(),
  entityIds: z.string().optional(),
  entityName: z.string().trim().max(240).optional(),
  eventCategory: z.string().trim().max(500).optional(),
  page: z.coerce.number().int().min(1).max(2_147_483_647).optional(),
  query: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().positive().max(300).optional()
});

const projectGraphBodySchema = graphQuerySchema.extend({
  chunkIds: z.array(z.guid()).max(300).optional(),
  eventIds: z.array(z.guid()).max(300).optional(),
  entityIds: z.array(z.guid()).max(300).optional(),
  eventFilter: z.object({
    mode: z.enum(["include", "exclude"]),
    categories: z.array(z.string().trim()),
  }).optional(),
});

const chainAtlasMatchSchema = z.object({
  names: z.array(z.string().trim().min(1).max(120)).min(1).max(100),
  projectId: z.guid().optional()
});

const graphSuggestionsQuerySchema = z.object({
  q: z.string().trim().min(1).max(120),
  limit: z.coerce.number().int().positive().max(20).default(10)
});

function parseUuidList(value?: string) {
  if (!value) return [] as string[];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => z.guid().parse(item));
}

const projectUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional().nullable()
});

const documentUpdateSchema = z.object({
  title: z.string().min(1).optional(),
  sourceName: z.string().optional().nullable(),
  sourceType: z.string().optional().nullable(),
  sourceDate: z.string().optional().nullable(),
  sourceAuthor: z.string().optional().nullable(),
  sourceUrl: z.string().optional().nullable()
});

const chunkUpdateSchema = z.object({
  heading: z.string().optional().nullable(),
  content: z.string().min(1).optional(),
  rawContent: z.string().optional().nullable()
});

const eventUpdateSchema = z.object({
  title: z.string().min(1).optional(),
  summary: z.string().optional(),
  content: z.string().min(1).optional()
});

const entityUpdateSchema = z.object({
  type: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  description: z.string().optional().nullable()
});

const chunkAssetsSchema = z.object({
  chunkIds: z.array(z.guid()).min(1).max(50)
});

export function buildHttpServer() {
  const app = Fastify({
    bodyLimit: MAX_HTTP_BODY_BYTES,
    logger: {
      level: config.LOG_LEVEL,
      base: {
        service: "sag"
      }
    }
  });

  const desktopToken = process.env.SAG_DESKTOP_ACCESS_TOKEN;
  if (desktopToken) {
    app.addHook("onRequest", async (request, reply) => {
      if (request.headers["x-sag-desktop-token"] !== desktopToken ||
          request.headers.host !== "127.0.0.1:" + request.raw.socket.localPort) {
        return reply.code(401).send({ error: { code: "DESKTOP_UNAUTHORIZED", message: "Desktop session required" } });
      }
    });
  }

  app.get("/health", async () => ({
    ok: true,
    service: "sag"
  }));

  /**
   * 局域网 / 临时分享权限保护：
   *
   * - ADMIN_SHARE_TOKEN：管理员口令，拥有全部权限。
   * - PUBLIC_SHARE_TOKEN：上司/试用口令，可以查看、问答、新增、导入和普通编辑。
   *   但是不能删除、归档、清空会话，也不能修改 AI 设置。
   *
   * 不设置这两个环境变量时，项目保持原来的无登录模式。
   */
  const viewerShareToken = process.env.PUBLIC_SHARE_TOKEN?.trim() ?? "";
  const adminShareToken = process.env.ADMIN_SHARE_TOKEN?.trim() ?? "";

  app.get("/share-login", async (request, reply) => {
    const query = request.query as { token?: string };
    const token = String(query.token ?? "").trim();

    if (!viewerShareToken || !adminShareToken) {
      return reply.code(500).type("text/html; charset=utf-8").send(`
        <h2>分享模式未配置</h2>
        <p>请先在项目根目录的 .env 文件里设置 PUBLIC_SHARE_TOKEN 和 ADMIN_SHARE_TOKEN。</p>
      `);
    }

    if (token !== viewerShareToken && token !== adminShareToken) {
      return reply.code(403).type("text/html; charset=utf-8").send(`
        <h2>访问口令无效</h2>
        <p>请联系管理员重新获取访问链接。</p>
      `);
    }

    const cookieParts = [
      `sag_share_token=${encodeURIComponent(token)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      "Max-Age=2592000"
    ];

    if (request.headers["x-forwarded-proto"] === "https") {
      cookieParts.push("Secure");
    }

    reply.header("Set-Cookie", cookieParts.join("; "));
    return reply.redirect("/");
  });

  app.addHook("onRequest", async (request, reply) => {
    // 两个口令都不设置时，不启用分享权限保护，项目保持原样。
    if (!viewerShareToken && !adminShareToken) {
      return;
    }

    const pathOnly = request.url.split("?")[0] ?? "/";

    if (pathOnly === "/health" || pathOnly === "/share-login") {
      return;
    }

    const token = getCookieValue(request, "sag_share_token");
    const isAdmin = Boolean(adminShareToken && token === adminShareToken);
    const isViewer = Boolean(viewerShareToken && token === viewerShareToken);

    if (!isAdmin && !isViewer) {
      return reply.code(401).type("text/html; charset=utf-8").send(`
        <h2>需要授权访问</h2>
        <p>请使用管理员提供的访问链接进入系统。</p>
      `);
    }

    if (isAdmin) {
      return;
    }

    if (isViewerAllowedRequest(request.method, pathOnly)) {
      return;
    }

    return reply.code(403).send({
      error: {
        code: "VIEWER_FORBIDDEN",
        message: "当前账号可以查看、问答和新增数据，但不能删除、归档、清空会话或修改系统 AI 设置。"
      }
    });
  });

  app.get("/api/model-call-logs", async (request) => {
    const query = request.query as { after?: string };
    const after = query.after ? Number(query.after) : 0;
    return listModelCallLogs(Number.isFinite(after) ? after : 0);
  });


  app.get("/sources", async (request) => {
    const query = request.query as { limit?: string; cursor?: string };
    return {
      sources: await graphService.listSources({
        limit: query.limit ? Number(query.limit) : undefined,
        cursor: query.cursor
      })
    };
  });

  app.get("/api/sources", async (request) => {
    const query = request.query as { limit?: string; cursor?: string };
    return {
      sources: await webuiService.listSources({
        limit: query.limit ? Number(query.limit) : undefined,
        cursor: query.cursor
      })
    };
  });

  if (process.env.SAG_DESKTOP_MCP_PROFILE && desktopToken) registerBooks(app);
  app.get("/api/projects", async (request) => {
    const query = request.query as { limit?: string; cursor?: string; includeArchived?: string };
    return {
      projects: await webuiService.listProjects({
        limit: query.limit ? Number(query.limit) : undefined,
        cursor: query.cursor,
        includeArchived: query.includeArchived === "true"
      })
    };
  });

  app.post("/api/projects", async (request, reply) => {
    const input = projectSchema.parse(request.body);
    const project = await webuiService.createProject(input);
    return reply.code(201).send({ project });
  });

  app.patch("/api/projects/:projectId", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    const input = projectUpdateSchema.parse(request.body);
    return {
      project: await webuiService.updateProject(params.projectId, input)
    };
  });

  app.post("/api/projects/:projectId/archive", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    return {
      project: await webuiService.archiveProject(params.projectId)
    };
  });

  app.post("/api/projects/:projectId/restore", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    return {
      project: await webuiService.restoreProject(params.projectId)
    };
  });

  app.delete("/api/projects/:projectId", async (request, reply) => {
    const params = request.params as { projectId: string };
    const query = request.query as { permanent?: string };
    z.guid().parse(params.projectId);
    if (query.permanent !== "true") {
      return reply.code(400).send({
        error: {
          code: "PERMANENT_CONFIRMATION_REQUIRED",
          message: "永久删除项目必须显式传入 permanent=true"
        }
      });
    }
    return webuiService.deleteProject(params.projectId);
  });

  app.get("/api/sources/:sourceId/documents", async (request) => {
    const params = request.params as { sourceId: string };
    const query = request.query as { includeArchived?: string };
    z.guid().parse(params.sourceId);
    return {
      documents: await webuiService.listDocuments(params.sourceId, {
        includeArchived: query.includeArchived === "true"
      })
    };
  });

  app.get("/api/projects/:projectId/documents", async (request) => {
    const params = request.params as { projectId: string };
    const query = request.query as { includeArchived?: string };
    z.guid().parse(params.projectId);
    return {
      documents: await webuiService.listDocuments(params.projectId, {
        includeArchived: query.includeArchived === "true"
      })
    };
  });

  app.get("/api/projects/:projectId/stats", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    return {
      stats: await webuiService.getProjectStats(params.projectId)
    };
  });


  app.post("/api/chain-atlas/mentions", async request => {
    const input = z.object({
      term: z.string().trim().min(1).max(120).refine(term => !term.includes("\0")),
      projectId: z.guid().optional(),
      documentId: z.guid().optional(),
      kind: z.enum(["event", "chunk", "entity"]).optional(),
      includeEntities: z.boolean().optional(),
      page: z.number().int().min(1).max(2_147_483_647).optional()
    }).parse(request.body);
    return webuiService.searchAtlasMentions(input);
  });

  app.post("/api/projects/:projectId/asset-page", async request => {
    const { projectId } = z.object({ projectId: z.guid() }).parse(request.params);
    const input = z.object({
      documentId: z.guid().optional(),
      kind: z.enum(["event", "chunk"]),
      term: z.string().trim().max(120).refine(term => !term.includes("\0")),
      page: z.number().int().min(1).max(2_147_483_647)
    }).parse(request.body);
    return webuiService.readAssetPage({ ...input, projectId });
  });

  app.post("/api/chain-atlas/topic-evidence", async request => {
    const input = z.object({
      groups: z.array(z.array(z.guid()).max(12000)).min(1).max(1200)
        .refine(groups => groups.reduce((n, group) => n + group.length, 0) <= 12000),
      projectId: z.guid().optional()
    }).parse(request.body);
    return webuiService.atlasTopicEvidence(input);
  });

  const entityMatchesSchema = chainAtlasMatchSchema.extend({
    names: z.array(z.string().trim().min(1).max(120)).min(1).max(400),
    compact: z.boolean().optional()
  });
  app.post("/api/chain-atlas/entity-matches", async request => {
    const input = entityMatchesSchema.parse(request.body);
    return { matches: await webuiService.matchChainAtlasEntities(input) };
  });

  app.post("/api/chain-atlas/knowledge", async request => {
    const input = chainAtlasMatchSchema.parse(request.body);
    return webuiService.getAtlasKnowledgeByNames(input);
  });

  app.get("/api/chain-atlas/entities/:entityId/knowledge", async (request) => {
    const { entityId } = z.object({ entityId: z.guid() }).parse(request.params);
    return await webuiService.getAtlasEntityKnowledgeBundle(entityId);
  });

  app.get("/api/projects/:projectId/graph", async (request) => {
    const params = request.params as { projectId: string };
    const query = graphQuerySchema.parse(request.query);
    z.guid().parse(params.projectId);
    return {
      graph: await webuiService.getProjectGraph(params.projectId, {
        chunkIds: parseUuidList(query.chunkIds),
        eventIds: parseUuidList(query.eventIds),
        entityIds: parseUuidList(query.entityIds),
        entityName: query.entityName,
        eventCategory: query.eventCategory,
        page: query.page,
        query: query.query,
        limit: query.limit
      })
    };
  });

  app.post("/api/projects/:projectId/graph", async (request) => {
    const { projectId } = z.object({ projectId: z.guid() }).parse(request.params);
    const input = projectGraphBodySchema.parse(request.body);
    return { graph: await webuiService.getProjectGraph(projectId, input) };
  });

  app.get("/api/projects/:projectId/graph/suggestions", async (request) => {
    const params = request.params as { projectId: string };
    const query = graphSuggestionsQuerySchema.parse(request.query);
    z.guid().parse(params.projectId);
    return {
      suggestions: await webuiService.searchProjectGraphSuggestions(
        params.projectId,
        {
          query: query.q,
          limit: query.limit
        }
      )
    };
  });

  app.get("/api/projects/:projectId/chunks", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    return {
      chunks: await webuiService.listProjectChunks(params.projectId)
    };
  });

  app.get("/api/projects/:projectId/events", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    return {
      events: await webuiService.listProjectEvents(params.projectId)
    };
  });

  app.get("/api/projects/:projectId/entities", async (request) => {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    return {
      entities: await webuiService.listProjectEntities(params.projectId)
    };
  });

  async function sendProjectExport(
    request: FastifyRequest,
    reply: FastifyReply,
    forcedProfile?: "simple" | "full"
  ) {
    const params = request.params as { projectId: string };
    const query = request.query as { format?: string; profile?: string };
    z.guid().parse(params.projectId);
    const format = z.enum(["csv", "json"]).default("csv").parse(query.format);
    const profile = forcedProfile ?? z.enum(["simple", "full"]).default("simple").parse(query.profile);
    const exported = await projectExportService.exportProject(params.projectId, format, profile);
    return reply
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(exported.fileName)}`)
      .header("X-Export-Profile", profile)
      .type(exported.contentType)
      .send(exported.content);
  }

  async function sendProjectExportFiles(
    request: FastifyRequest,
    reply: FastifyReply,
    forcedProfile?: "simple" | "full"
  ) {
    const params = request.params as { projectId: string };
    z.guid().parse(params.projectId);
    const query = exportFilesQuerySchema.parse(request.query);
    const profile = forcedProfile ?? query.profile;
    const exported = await projectExportService.exportProjectArchive(params.projectId, {
      format: query.format,
      profile,
      split: query.split,
      maxBytes: query.maxBytes
    });
    return reply
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(exported.fileName)}`)
      .header("X-Export-Profile", profile)
      .header("X-Export-File-Count", String(exported.fileCount))
      .header("X-Export-Document-Count", String(exported.documentCount))
      .type(exported.contentType)
      .send(exported.content);
  }

  app.get("/api/projects/:projectId/export-simple", async (request, reply) => {
    return sendProjectExport(request, reply, "simple");
  });

  app.get("/api/projects/:projectId/export-full", async (request, reply) => {
    return sendProjectExport(request, reply, "full");
  });

  app.get("/api/projects/:projectId/export", async (request, reply) => {
    return sendProjectExport(request, reply);
  });

  app.get("/api/projects/:projectId/export-files-simple", async (request, reply) => {
    return sendProjectExportFiles(request, reply, "simple");
  });

  app.get("/api/projects/:projectId/export-files-full", async (request, reply) => {
    return sendProjectExportFiles(request, reply, "full");
  });

  app.get("/api/projects/:projectId/export-files", async (request, reply) => {
    return sendProjectExportFiles(request, reply);
  });

  app.post("/api/documents/upload", async (request, reply) => {
    const input = uploadSchema.parse(request.body);
    const result = await webuiService.uploadDocument(desktopToken ? { ...input, extract: false, embed: false } : input);
    return reply.code(201).send(result);
  });

  app.post("/api/documents/upload/jobs", async (request, reply) => {
    const input = uploadSchema.parse(request.body);
    const job = await webuiService.createUploadJob(desktopToken ? { ...input, extract: false, embed: false } : input);
    return reply.code(202).send({ job });
  });

  app.post("/api/documents/import-structured", async (request, reply) => {
    const input = structuredImportSchema.parse(request.body);
    const result = await webuiService.importStructuredKnowledge(input);
    return reply.code(201).send(result);
  });

  app.post("/api/documents/import-structured/jobs", async (request, reply) => {
    const input = structuredImportSchema.parse(request.body);
    const job = await webuiService.createStructuredImportJob(input);
    return reply.code(202).send({ job });
  });

  app.register(async (uploads) => {
    uploads.removeAllContentTypeParsers();
    uploads.addContentTypeParser(["application/octet-stream", "text/plain", "application/json"], (_request, payload, done) => {
      done(null, payload);
    });
    uploads.post<{ Body: Readable }>("/api/documents/import-structured/file/jobs", async (request, reply) => {
      const query = structuredImportFileJobQuerySchema.parse(request.query);
      const job = await webuiService.createStructuredImportFileJob({ ...query, stream: request.body });
      return reply.code(202).send({ job });
    });
  });

  app.get("/api/documents/import-structured/jobs/:jobId", async (request, reply) => {
    const params = request.params as { jobId: string };
    z.guid().parse(params.jobId);
    const job = webuiService.getUploadJob(params.jobId);
    if (!job) {
      return reply.code(404).send(notFound("IMPORT_JOB_NOT_FOUND", "导入任务不存在"));
    }
    return { job };
  });

  app.get("/api/documents/upload/jobs/:jobId", async (request, reply) => {
    const params = request.params as { jobId: string };
    z.guid().parse(params.jobId);
    const job = webuiService.getUploadJob(params.jobId);
    if (!job) {
      return reply.code(404).send(notFound("UPLOAD_JOB_NOT_FOUND", "上传任务不存在"));
    }
    return { job };
  });

  app.get("/api/documents/:documentId", async (request, reply) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    const document = await webuiService.getDocument(params.documentId);
    if (!document) {
      return reply.code(404).send(notFound("DOCUMENT_NOT_FOUND", "文档不存在"));
    }
    return { document };
  });

  app.patch("/api/documents/:documentId", async (request) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    const input = documentUpdateSchema.parse(request.body);
    return {
      document: await webuiService.updateDocument(params.documentId, input)
    };
  });

  app.post("/api/documents/:documentId/archive", async (request) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    return {
      document: await webuiService.archiveDocument(params.documentId)
    };
  });

  app.post("/api/documents/:documentId/restore", async (request) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    return {
      document: await webuiService.restoreDocument(params.documentId)
    };
  });

  app.delete("/api/documents/:documentId", async (request, reply) => {
    const params = request.params as { documentId: string };
    const query = request.query as { permanent?: string };
    z.guid().parse(params.documentId);
    if (query.permanent !== "true") {
      return reply.code(400).send({
        error: {
          code: "PERMANENT_CONFIRMATION_REQUIRED",
          message: "永久删除文档必须显式传入 permanent=true"
        }
      });
    }
    return webuiService.deleteDocument(params.documentId);
  });

  app.get("/api/documents/:documentId/stats", async (request) => {
    const { documentId } = request.params as { documentId: string };
    z.guid().parse(documentId);
    return { stats: await webuiService.getDocumentStats(documentId) };
  });

  app.get("/api/documents/:documentId/chunks", async (request) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    return {
      chunks: await webuiService.listChunks(params.documentId)
    };
  });

  app.patch("/api/chunks/:chunkId", async (request) => {
    const params = request.params as { chunkId: string };
    z.guid().parse(params.chunkId);
    const input = chunkUpdateSchema.parse(request.body);
    return {
      chunk: await webuiService.updateChunk(params.chunkId, input)
    };
  });

  app.delete("/api/chunks/:chunkId", async (request) => {
    const params = request.params as { chunkId: string };
    z.guid().parse(params.chunkId);
    return webuiService.deleteChunk(params.chunkId);
  });

  app.get("/api/documents/:documentId/events", async (request) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    return {
      events: await webuiService.listEvents(params.documentId)
    };
  });

  app.get("/api/documents/:documentId/entities", async (request) => {
    const params = request.params as { documentId: string };
    z.guid().parse(params.documentId);
    return {
      entities: await webuiService.listEntities(params.documentId)
    };
  });

  app.post("/api/chunks/assets", async (request) => {
    const input = chunkAssetsSchema.parse(request.body);
    return webuiService.getKnowledgeAssetsByChunkIds(input.chunkIds);
  });

  if (!desktopToken) {
    app.post("/ingest", async (request, reply) => {
      const input = ingestSchema.parse(request.body);
      const result = await ingestionService.ingestDocument(input);
      return reply.code(201).send(result);
    });

    app.post("/search", async (request) => {
      const input = searchSchema.parse(request.body);
      return searchService.search(input);
    });

    app.post("/api/search", async (request) => {
      const input = searchSchema.parse(request.body);
      return searchService.search(input);
    });

    app.post("/api/search/stream", async (request, reply) => {
      const input = searchSchema.parse(request.body);
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Connection": "keep-alive"
      });

      const send = (event: string, data: unknown) => {
        reply.raw.write(`event: ${event}\n`);
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
        const flush = (reply.raw as typeof reply.raw & { flush?: () => void }).flush;
        if (typeof flush === "function") {
          flush.call(reply.raw);
        }
      };

      try {
        const result = await searchService.search(input, config.DEFAULT_TENANT_ID, (event) => {
          send(event.type, event);
        });
        send("done", {
          type: "done",
          result
        });
      } catch (error) {
        send("error", {
          type: "error",
          message: getErrorMessage(error)
        });
      } finally {
        reply.raw.end();
      }
    });
  }

  app.get("/api/mcp/projects", async () => ({
    projects: (await listActiveProjects()).map(({ id, name, description }) => ({ id, name, description }))
  }));

  app.post("/api/knowledge/search", async (request, reply) => {
    const { query, projectId, projectIds, semantic, limit = 12 } = desktopSearchInput.parse(request.body);
    const requestedIds = projectIds ? new Set(projectIds) : projectId ? new Set([projectId]) : null;
    const projects = (await listActiveProjects()).filter((project) => !requestedIds || requestedIds.has(project.id));
    if (requestedIds && projects.length !== requestedIds.size) {
      return reply.code(404).send(notFound("PROJECT_NOT_FOUND", "指定的项目中有不存在或已归档的项目，请重新列出可检索的项目。"));
    }

    const matches = [];
    for (const project of projects) {
      const suggestions = await webuiService.searchProjectGraphSuggestions(project.id, {
        query, limit
      });
      matches.push(...suggestions.map((suggestion) => ({
        ...suggestion, projectId: project.id, projectName: project.name
      })));
      matches.sort((left, right) => right.score - left.score || right.weight - left.weight);
      matches.length = Math.min(matches.length, limit);
    }
    if (semantic) {
      try {
        return {query,matches,semanticMatches:await semanticSearch(query,projects.map(p=>p.id),Math.min(limit,6),true)};
      } catch(error) {
        return {query,matches,semanticNotice:error instanceof Error && !('code' in error)?error.message:'语义检索暂时不可用，已保留关键词结果。'};
      }
    }
    return { query, matches };
  });

  app.get("/api/settings/mcp", async () => ({
    settings: getPublicMcpSettings()
  }));

  app.get("/events/:eventId", async (request, reply) => {
    const params = request.params as { eventId: string };
    const event = await graphService.getEvent(params.eventId);
    if (!event) {
      return reply.code(404).send({
        error: {
          code: "EVENT_NOT_FOUND",
          message: "事件不存在"
        }
      });
    }
    return event;
  });

  app.get("/api/events/:eventId", async (request, reply) => {
    const params = request.params as { eventId: string };
    z.guid().parse(params.eventId);
    const event = await webuiService.getEvent(params.eventId);
    if (!event) {
      return reply.code(404).send(notFound("EVENT_NOT_FOUND", "事件不存在"));
    }
    return event;
  });

  app.patch("/api/events/:eventId", async (request) => {
    const params = request.params as { eventId: string };
    z.guid().parse(params.eventId);
    const input = eventUpdateSchema.parse(request.body);
    return {
      detail: await webuiService.updateEvent(params.eventId, input)
    };
  });

  app.delete("/api/events/:eventId", async (request) => {
    const params = request.params as { eventId: string };
    z.guid().parse(params.eventId);
    return webuiService.deleteEvent(params.eventId);
  });

  app.post("/api/entities/knowledge-bundle", async (request) => {
    const body = z.object({
      entityIds: z.array(z.guid()).min(1).max(5000)
    }).parse(request.body);
    return await webuiService.getEntitiesKnowledgeBundle(body.entityIds);
  });

  app.post("/api/entities/chemical-knowledge", async (request) => {
    const body = z.object({
      terms: z.array(z.string().trim().min(1).max(120)).max(40).default([]),
      cas: z.string().trim().min(1).max(32).optional(),
      chemicalName: z.string().trim().min(1).max(120).optional(),
      projectId: z.guid().optional()
    }).refine(
      (value) => value.terms.length > 0 || Boolean(value.cas) || Boolean(value.chemicalName),
      { message: "terms, cas, or chemicalName required" }
    ).parse(request.body);
    return await webuiService.getChemicalKnowledgeBundle(body);
  });

  app.get("/api/entities/:entityId", async (request, reply) => {
    const params = request.params as { entityId: string };
    z.guid().parse(params.entityId);
    const { eventLimit } = z.object({ eventLimit: z.coerce.number().int().min(1).max(100).optional() }).parse(request.query);
    const entity = await webuiService.getEntity(params.entityId, undefined, eventLimit);
    if (!entity) {
      return reply.code(404).send(notFound("ENTITY_NOT_FOUND", "实体不存在"));
    }
    return entity;
  });

  app.patch("/api/entities/:entityId", async (request) => {
    const params = request.params as { entityId: string };
    z.guid().parse(params.entityId);
    const input = entityUpdateSchema.parse(request.body);
    return {
      detail: await webuiService.updateEntity(params.entityId, input)
    };
  });

  app.delete("/api/entities/:entityId", async (request) => {
    const params = request.params as { entityId: string };
    z.guid().parse(params.entityId);
    return webuiService.deleteEntity(params.entityId);
  });

  if (fs.existsSync(webIndexFile)) {
    app.register(fastifyStatic, {
      root: webDistDir,
      prefix: "/"
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith("/api/") || request.url === "/health") {
        return reply.code(404).send(notFound("NOT_FOUND", "接口不存在"));
      }
      return reply.type("text/html").send(fs.readFileSync(webIndexFile, "utf8"));
    });
  }

  app.setErrorHandler((error, _request, reply) => {
    const fastifyStatusCode = typeof (error as { statusCode?: unknown }).statusCode === "number"
      ? Number((error as { statusCode: number }).statusCode)
      : null;
    const payloadTooLarge = (error as { code?: unknown }).code === "FST_ERR_CTP_BODY_TOO_LARGE" ||
      getErrorMessage(error).includes("超过");
    const statusCode = error instanceof z.ZodError
      ? 400
      : payloadTooLarge
        ? 413
        : fastifyStatusCode && fastifyStatusCode >= 400 && fastifyStatusCode < 600
          ? fastifyStatusCode
          : 500;
    const logPayload = { error, statusCode };
    if (statusCode >= 500) {
      logger.error(logPayload, "request failed");
    } else {
      logger.warn(logPayload, "request validation failed");
    }
    reply.code(statusCode).send({
      error: {
        code: statusCode === 400
          ? "BAD_REQUEST"
          : statusCode === 413
            ? "PAYLOAD_TOO_LARGE"
            : "INTERNAL_ERROR",
        message: getErrorMessage(error)
      }
    });
  });

  return app;
}

async function listActiveProjects() {
  const pageSize = 100;
  const projects = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await webuiService.listProjects({ limit: pageSize, cursor });
    projects.push(...page);
    if (page.length < pageSize) return projects;
    cursor = page.at(-1)?.id;
  }
}

function notFound(code: string, message: string) {
  return {
    error: {
      code,
      message
    }
  };
}

function getErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) {
    return "请求参数无效";
  }
  return error instanceof Error ? error.message : String(error);
}

function getCookieValue(request: FastifyRequest, name: string): string | null {
  const cookieHeader = request.headers.cookie;

  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rawValue] = part.trim().split("=");

    if (rawKey === name) {
      return decodeURIComponent(rawValue.join("="));
    }
  }

  return null;
}

function isViewerAllowedRequest(method: string, pathOnly: string): boolean {
  // 上司/试用用户可以打开页面、查看数据、问答、新建项目、上传/导入数据、普通编辑。
  // 但是不允许任何真正删除、归档、清空会话，或修改 AI 设置的操作。

  if (method === "DELETE") {
    return false;
  }

  if (method === "POST") {
    if (/^\/api\/projects\/[^/]+\/archive$/.test(pathOnly)) {
      return false;
    }

    if (/^\/api\/documents\/[^/]+\/archive$/.test(pathOnly)) {
      return false;
    }

  }

  return true;
}

export async function startHttpServer(): Promise<void> {
  const app = buildHttpServer();
  await app.listen({
    host: config.HTTP_HOST,
    port: config.HTTP_PORT
  });
}
