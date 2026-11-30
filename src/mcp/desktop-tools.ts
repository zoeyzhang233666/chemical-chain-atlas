import { z } from "zod";

export const desktopSearchInput = z.object({
  query: z.string().trim().min(1).max(200).describe("在实体名、事件标题、切片标题和正文中查找的关键词。"),
  projectId: z.guid().optional().describe("可选。仅搜索一个项目。通过 sag_list_projects 取得 ID。"),
  projectIds: z.array(z.guid()).min(1).optional().describe("可选。仅搜索列出的项目，支持一个或多个 ID。与 projectId 二选一。两个字段都省略时搜索所有未归档项目。"),
  limit: z.number().int().min(1).max(20).optional()
}).refine((input) => !input.projectId || !input.projectIds, { message: "projectId 和 projectIds 只能提供一个。" });

export const desktopTools: Array<{
  name: string;
  description: string;
  schema: z.ZodType<Record<string, unknown>>;
  example: Record<string, unknown>;
  request: (input: Record<string, unknown>) => { path: string; body?: object };
}> = [
  {
    name: "sag_list_projects",
    description: "列出本机未归档的知识库项目。",
    schema: z.object({}),
    example: {},
    request: () => ({ path: "/api/mcp/projects" })
  },
  {
    name: "sag_search",
    description: "在本机知识库搜索实体、事件和原文切片，返回可用于继续查询的真实 ID。可先用 sag_list_projects 查询项目当前名称和 ID，再用 projectId 或 projectIds 限定范围。",
    schema: desktopSearchInput,
    example: { query: "沥青" },
    request: (input: Record<string, unknown>) => ({ path: "/api/knowledge/search", body: input })
  },
  {
    name: "sag_get_entity",
    description: "按 ID 读取实体及其关联事件。",
    schema: z.object({ entityId: z.guid() }),
    example: { entityId: "00000000-0000-0000-0000-000000000000" },
    request: (input: Record<string, unknown>) => ({ path: `/api/entities/${input.entityId}` })
  },
  {
    name: "sag_get_event",
    description: "按 ID 读取事件、关联实体和来源。",
    schema: z.object({ eventId: z.guid() }),
    example: { eventId: "00000000-0000-0000-0000-000000000000" },
    request: (input: Record<string, unknown>) => ({ path: `/api/events/${input.eventId}` })
  },
  {
    name: "sag_get_chunk",
    description: "按 ID 读取原文切片及关联的文档、事件和实体。",
    schema: z.object({ chunkId: z.guid() }),
    example: { chunkId: "00000000-0000-0000-0000-000000000000" },
    request: (input: Record<string, unknown>) => ({ path: "/api/chunks/assets", body: { chunkIds: [input.chunkId] } })
  }
];
