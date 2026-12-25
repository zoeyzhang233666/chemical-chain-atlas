import {options as chainOptions} from "../library/brief.js";
import { z } from "zod";

import {proposals} from "../library/research.js";
export const desktopSearchInput = z.object({
  query: z.string().trim().min(1).max(200).describe("在实体名、事件标题、切片标题和正文中查找的关键词。"),
  projectId: z.guid().optional().describe("可选。仅搜索一个项目。通过 sag_list_projects 取得 ID。"),
  projectIds: z.array(z.guid()).min(1).optional().describe("可选。仅搜索列出的项目，支持一个或多个 ID。与 projectId 二选一。两个字段都省略时搜索所有未归档项目。"),
  semantic: z.boolean().optional().describe("用户已启用 MCP 向量检索时设为 true，增加语义相近切片。会向配置的模型发送本次查询，可能收费。默认仅本地检索。"),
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
  {name:"sag_stage_routes",description:"仅向本机待核区暂存有 HTTPS 依据的产业链候选。需要用户授权补充资料。不会发布或覆盖标准图。",schema:proposals,example:{query:"纯碱",routes:[]},request:input=>({path:"/api/library/stage",body:input})},
  ...([
    ["sag_chain_research","获取产业链缺口及联网核查要求，由具备搜索能力的宿主执行。禁止外发本地书籍和私有数据。",z.object({query:z.string().min(1).max(120)}),{query:"纯碱"},"research"],
    ["sag_search_books","跨 EPUB 检索。默认 smart 可问品种的需求、产能、价格等，返回原文、命中原因和段落位置。完整字串检索用 mode=exact 与 balanced=false。",z.object({query:z.string().trim().min(1).max(160),book:z.string().optional(),offset:z.number().int().nonnegative().optional(),limit:z.number().int().min(1).max(60).default(4),mode:z.enum(['smart','exact']).default('smart'),balanced:z.boolean().default(true)}),{query:"纯碱"},"search"],
    ["sag_book_passage","读取原书证据前后文，使用原书检索的 book/seq/lo/hi。",z.object({book:z.string(),seq:z.number().int(),lo:z.number().int(),hi:z.number().int(),context:z.number().int().optional()}),{book:"0".repeat(64),seq:0,lo:0,hi:30},"passage"],
    ["sag_trace_source","从事件、切片、实体查多个原文出处。实体加 otherId 可限定共现证据，不能仅凭共现认定方向。",z.object({entityIds:z.array(z.guid()).min(1).max(5000).optional(),entityId:z.guid().optional(),eventId:z.guid().optional(),chunkId:z.guid().optional(),otherId:z.guid().optional(),offset:z.number().int().optional()}),{entityId:"00000000-0000-0000-0000-000000000000"},"trace"],
    ["sag_get_chain","优先使用。默认按分支去重取上下游 6 条，direction=up/down 筛方向，branch 筛品种。next 作为 offset 翻页。view=directory 找目录 node，paths 读路径，evidence 查出处，wiki 读文章。品种上下游按查询物料分支，用料与场景仅表示应用或分类，不能当作直接供需。book 用 sag_book_passage，local 与 related 用 sag_trace_source 核实。AI 结果须核验。",z.object({query:z.string().trim().min(1).max(160),view:z.enum(["brief","wiki","paths","directory","evidence"]).optional(),projectId:z.guid().optional(),...chainOptions}),{query:"纯碱"},"chain"],
    ["sag_get_route","按路线 ID 查证据与限制，传入同一查询词。",z.object({query:z.string().min(1),route:z.string().min(1),projectId:z.guid().optional()}),{query:"纯碱",route:"S6"},"chain"]
  ] as const).map(([name,description,schema,example,endpoint])=>({name,description,schema,example,request:(input:Record<string,unknown>)=>({path:"/api/library/"+endpoint,body:input})})),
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
