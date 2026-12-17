import { matchFields, textSearch, type MentionQuery } from "./text-search.js";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { pool } from "./pool.js";
import { toVectorLiteral } from "./vector.js";
import type {
  ChunkRecord,
  DocumentRecord,
  EntityRecord,
  EntityDetailRecord,
  EntityWithEventsRecord,
  EventRecord,
  EventDetailRecord,
  EmbeddingPreview,
  AiProviderSettingsRecord,
  McpMessageRecord,
  McpMessageRole,
  McpSessionRecord,
  McpToolCallRecord,
  ProjectGraphChunkRecord,
  ProjectGraphEntityRecord,
  ProjectGraphEventRecord,
  ProjectGraphRecord,
  ProjectGraphEventFilter,
  ProjectGraphSuggestionRecord,
  ProjectStatsRecord,
  SourceRecord
} from "../types.js";
import {
  chemicalIdentityTerms,
  entityBelongsToChemical,
  resolveChemicalFromQuery
} from "../lib/chemical-identity.js";

type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

const DEFAULT_PROJECT_GRAPH_LIMIT = 160;
const FOCUSED_PROJECT_GRAPH_LIMIT = 240;
const MAX_PROJECT_GRAPH_LIMIT = 300;

function db(client?: Queryable): Queryable {
  return client ?? pool;
}

function sourceFromRow(row: Record<string, unknown>): SourceRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    name: String(row.name),
    description: row.description == null ? null : String(row.description),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    archivedAt: row.archived_at == null ? null : new Date(String(row.archived_at)).toISOString(),
    createdAt: row.created_at == null ? undefined : new Date(String(row.created_at)).toISOString(),
    updatedAt: row.updated_at == null ? undefined : new Date(String(row.updated_at)).toISOString()
  };
}

function eventFromRow(row: Record<string, unknown>): EventRecord {
  const category =
    row.category == null ? undefined : String(row.category).trim() || undefined;
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    documentId: row.document_id == null ? null : String(row.document_id),
    chunkId: row.chunk_id == null ? null : String(row.chunk_id),
    title: String(row.title),
    summary: String(row.summary ?? ""),
    keywords: Array.isArray(row.keywords) ? row.keywords.map(String) : undefined,
    content: String(row.content ?? ""),
    category,
    rank: Number(row.rank ?? 0),
    score: row.score == null ? undefined : Number(row.score),
    titleEmbedding: embeddingPreviewFromRow(row, "title_embedding_preview", "title_embedding_dimensions"),
    contentEmbedding: embeddingPreviewFromRow(row, "content_embedding_preview", "content_embedding_dimensions")
  };
}

function entityFromRow(row: Record<string, unknown>): EntityRecord {
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    type: String(row.type),
    name: String(row.name),
    normalizedName: String(row.normalized_name),
    score: row.score == null ? undefined : Number(row.score),
    embedding: embeddingPreviewFromRow(row)
  };
}

function documentFromRow(row: Record<string, unknown>): DocumentRecord {
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    title: String(row.title),
    sourceName: row.source_name == null ? null : String(row.source_name),
    sourceType: row.source_type == null ? null : String(row.source_type),
    sourceDate: row.source_date == null ? null : String(row.source_date),
    sourceAuthor: row.source_author == null ? null : String(row.source_author),
    sourceUrl: row.source_url == null ? null : String(row.source_url),
    status: String(row.status),
    parseStatus: String(row.parse_status),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
    archivedAt: row.archived_at == null ? null : new Date(String(row.archived_at)).toISOString()
  };
}

function chunkFromRow(row: Record<string, unknown>): ChunkRecord {
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    documentId: row.document_id == null ? null : String(row.document_id),
    heading: row.heading == null ? null : String(row.heading),
    content: String(row.content),
    rawContent: row.raw_content == null ? null : String(row.raw_content),
    rank: Number(row.rank ?? 0),
    references: Array.isArray(row.references) ? row.references.map(String) : [],
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
    embedding: embeddingPreviewFromRow(row)
  };
}

function embeddingPreviewFromRow(
  row: Record<string, unknown>,
  previewColumn = "embedding_preview",
  dimensionsColumn = "embedding_dimensions"
): EmbeddingPreview | null | undefined {
  const preview = embeddingPreviewFromText(row[previewColumn]);
  if (preview !== undefined) {
    return preview;
  }
  const dimensions = row[dimensionsColumn];
  if (dimensions === undefined) {
    return undefined;
  }
  if (dimensions === null) {
    return null;
  }
  const parsed = Number(dimensions);
  return Number.isFinite(parsed) && parsed > 0
    ? { dimensions: Math.trunc(parsed), sample: [] }
    : null;
}

function embeddingPreviewFromText(value: unknown): EmbeddingPreview | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  const numbers = String(value)
    .match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi)
    ?.map(Number)
    .filter((item) => Number.isFinite(item)) ?? [];
  if (numbers.length === 0) {
    return null;
  }
  return {
    dimensions: numbers.length,
    sample: numbers.slice(0, 8)
  };
}

function uniqueIds(ids?: string[], limit = MAX_PROJECT_GRAPH_LIMIT): string[] {
  return [...new Set((ids ?? []).filter(Boolean))].slice(0, limit);
}

function clampProjectGraphLimit(limit: number | undefined, hasFocus: boolean): number {
  const fallback = hasFocus ? FOCUSED_PROJECT_GRAPH_LIMIT : DEFAULT_PROJECT_GRAPH_LIMIT;
  const value = Number.isFinite(limit) ? Number(limit) : fallback;
  return Math.min(MAX_PROJECT_GRAPH_LIMIT, Math.max(1, Math.floor(value)));
}

function mcpSessionFromRow(row: Record<string, unknown>): McpSessionRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    title: String(row.title),
    status: String(row.status),
    model: row.model == null ? null : String(row.model),
    sourceIds: Array.isArray(row.source_ids) ? row.source_ids.map(String) : [],
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString()
  };
}

function mcpMessageFromRow(row: Record<string, unknown>): McpMessageRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    role: String(row.role) as McpMessageRole,
    content: String(row.content),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString()
  };
}

function mcpToolCallFromRow(row: Record<string, unknown>): McpToolCallRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    messageId: row.message_id == null ? null : String(row.message_id),
    toolName: String(row.tool_name),
    arguments: (row.arguments ?? {}) as Record<string, unknown>,
    result: row.result,
    status: String(row.status) as McpToolCallRecord["status"],
    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
    error: row.error == null ? null : String(row.error),
    createdAt: new Date(String(row.created_at)).toISOString()
  };
}

function aiProviderSettingsFromRow(row: Record<string, unknown>): AiProviderSettingsRecord {
  return {
    id: "global",
    embeddingBaseUrl: String(row.embedding_base_url),
    embeddingModel: String(row.embedding_model),
    embeddingDimensions: Number(row.embedding_dimensions),
    embeddingApiKey: row.embedding_api_key == null ? null : String(row.embedding_api_key),
    llmBaseUrl: String(row.llm_base_url),
    llmModel: String(row.llm_model),
    llmApiKey: row.llm_api_key == null ? null : String(row.llm_api_key),
    llmTimeoutMs: Number(row.llm_timeout_ms),
    llmMaxRetries: Number(row.llm_max_retries),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString()
  };
}

export async function createSource(input: {
  id?: string;
  tenantId: string;
  name: string;
  description?: string;
  metadata?: Record<string, unknown>;
}, client?: Queryable): Promise<SourceRecord> {
  const id = input.id ?? randomUUID();
  const result = await db(client).query(
    `
      insert into sources (id, tenant_id, name, description, metadata)
      values ($1, $2, $3, $4, $5::jsonb)
      on conflict (id) do update set
        name = sources.name,
        description = sources.description,
        metadata = sources.metadata || excluded.metadata,
        updated_at = now()
      returning *
    `,
    [id, input.tenantId, input.name, input.description ?? null, JSON.stringify(input.metadata ?? {})]
  );
  return sourceFromRow(result.rows[0]);
}

export async function getSource(sourceId: string, tenantId: string): Promise<SourceRecord | null> {
  const result = await pool.query(
    "select * from sources where id = $1 and tenant_id = $2",
    [sourceId, tenantId]
  );
  return result.rows[0] ? sourceFromRow(result.rows[0]) : null;
}

export async function listSources(input: {
  tenantId: string;
  limit: number;
  cursor?: string;
  includeArchived?: boolean;
}): Promise<SourceRecord[]> {
  const params: unknown[] = [input.tenantId, input.limit];
  let cursorSql = "";
  if (input.cursor) {
    params.push(input.cursor);
    cursorSql = "and id::text > $3";
  }
  const archiveSql = input.includeArchived ? "" : "and archived_at is null";
  const result = await pool.query(
    `
      select *
      from sources
      where tenant_id = $1 ${archiveSql} ${cursorSql}
      order by id
      limit $2
    `,
    params
  );
  return result.rows.map(sourceFromRow);
}

export async function updateSource(input: {
  sourceId: string;
  tenantId: string;
  name?: string;
  description?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<SourceRecord | null> {
  const result = await pool.query(
    `
      update sources
      set
        name = coalesce($3, name),
        description = case when $4::boolean then $5 else description end,
        metadata = metadata || $6::jsonb,
        updated_at = now()
      where id = $1 and tenant_id = $2
      returning *
    `,
    [
      input.sourceId,
      input.tenantId,
      input.name?.trim() || null,
      Object.prototype.hasOwnProperty.call(input, "description"),
      input.description ?? null,
      JSON.stringify(input.metadata ?? {})
    ]
  );
  return result.rows[0] ? sourceFromRow(result.rows[0]) : null;
}

export async function archiveSource(input: {
  sourceId: string;
  tenantId: string;
}): Promise<SourceRecord | null> {
  const result = await pool.query(
    `
      update sources
      set archived_at = coalesce(archived_at, now()), updated_at = now()
      where id = $1 and tenant_id = $2
      returning *
    `,
    [input.sourceId, input.tenantId]
  );
  return result.rows[0] ? sourceFromRow(result.rows[0]) : null;
}

export async function restoreSource(input: {
  sourceId: string;
  tenantId: string;
}): Promise<SourceRecord | null> {
  const result = await pool.query(
    `
      update sources
      set archived_at = null, updated_at = now()
      where id = $1 and tenant_id = $2
      returning *
    `,
    [input.sourceId, input.tenantId]
  );
  return result.rows[0] ? sourceFromRow(result.rows[0]) : null;
}

export async function deleteSource(input: {
  sourceId: string;
  tenantId: string;
}): Promise<boolean> {
  const result = await pool.query(
    "delete from sources where id = $1 and tenant_id = $2",
    [input.sourceId, input.tenantId]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function assertSourcesAccessible(sourceIds: string[], tenantId: string): Promise<void> {
  if (sourceIds.length === 0) {
    throw new Error("sourceIds must not be empty");
  }
  const result = await pool.query(
    "select id from sources where tenant_id = $1 and archived_at is null and id = any($2::uuid[])",
    [tenantId, sourceIds]
  );
  const found = new Set(result.rows.map((row) => String(row.id)));
  const missing = sourceIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new Error(`source not found or not accessible: ${missing.join(",")}`);
  }
}

export async function getDefaultEntityType(type: string, client?: Queryable): Promise<string | null> {
  const result = await db(client).query(
    `
      select id
      from entity_types
      where type = $1 and is_active = true
      order by is_default desc
      limit 1
    `,
    [type]
  );
  return result.rows[0]?.id ? String(result.rows[0].id) : null;
}

export async function getAnyDefaultEntityType(client?: Queryable): Promise<string> {
  const result = await db(client).query(
    `
      select id
      from entity_types
      where is_active = true
      order by case when type = 'subject' then 0 else 1 end, is_default desc
      limit 1
    `
  );
  if (!result.rows[0]?.id) {
    throw new Error("entity_types seed data is missing; run npm run seed");
  }
  return String(result.rows[0].id);
}

// Graph writes in one project can touch the same entity rows in different orders.
export async function lockProjectGraph(client: Queryable, sourceId: string): Promise<void> {
  await client.query("select id from sources where id = $1 for no key update", [sourceId]);
}

export async function upsertEntity(input: {
  sourceId: string;
  type: string;
  name: string;
  description?: string;
  embedding: number[];
}, client?: Queryable): Promise<EntityRecord> {
  const canonicalType = input.type.normalize("NFKC").trim().toLowerCase();
  const normalizedName = normalizeEntityName(input.name);
  const legacyNormalizedName = input.name.trim().toLowerCase();
  const existingResult = await db(client).query(
    `
      select *
      from entities
      where source_id = $1
        and lower(type) = $2
        and (
          normalized_name = any($3::text[])
          or normalized_name % $4
          or lower(name) = $4
        )
      order by
        case when normalized_name = $5 then 0 else 1 end,
        similarity(normalized_name, $4) desc,
        created_at
      limit 20
    `,
    [
      input.sourceId,
      canonicalType,
      [...new Set([normalizedName, legacyNormalizedName])],
      legacyNormalizedName,
      normalizedName
    ]
  );
  const existing = existingResult.rows.find((row) => (
    normalizeEntityName(String(row.name)) === normalizedName ||
    normalizeEntityName(String(row.normalized_name)) === normalizedName
  ));
  if (existing) {
    const result = await db(client).query(
      `
        update entities
        set
          name = case when length(name) >= length($2) then name else $2 end,
          description = coalesce(nullif(description, ''), $3),
          embedding = coalesce(embedding, $4::vector),
          updated_at = now()
        where id = $1
        returning *
      `,
      [
        existing.id,
        input.name.trim(),
        input.description ?? "",
        toVectorLiteral(input.embedding)
      ]
    );
    return entityFromRow(result.rows[0]);
  }

  const entityTypeId = (await getDefaultEntityType(canonicalType, client)) ?? await getAnyDefaultEntityType(client);
  const result = await db(client).query(
    `
      insert into entities (
        id, source_id, entity_type_id, type, name, normalized_name, description, embedding
      )
      values ($1, $2, $3, $4, $5, $6, $7, $8::vector)
      on conflict (source_id, type, normalized_name) do update set
        name = excluded.name,
        description = coalesce(nullif(entities.description, ''), excluded.description),
        embedding = coalesce(entities.embedding, excluded.embedding),
        updated_at = now()
      returning *
    `,
    [
      randomUUID(),
      input.sourceId,
      entityTypeId,
      canonicalType,
      input.name.normalize("NFKC").trim(),
      normalizedName,
      input.description ?? "",
      toVectorLiteral(input.embedding)
    ]
  );
  return entityFromRow(result.rows[0]);
}

export function normalizeEntityName(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF\s]+/g, "")
    .replace(/[‐‑‒–—−﹣]/g, "-")
    .replace(/[、﹑]/g, ",")
    .replace(/[·•・]/g, "·");
}

export async function searchEntitiesByVector(input: {
  sourceIds: string[];
  queryVector: number[];
  topK: number;
  threshold: number;
}): Promise<EntityRecord[]> {
  const result = await pool.query(
    `
      select ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name,
             1 - (ent.embedding <=> $1::vector) as score
      from entities ent
      where ent.source_id = any($2::uuid[])
        and ent.embedding is not null
        and exists (
          select 1
          from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          join sources s on s.id = e.source_id
          where ee.entity_id = ent.id
            and e.deleted_at is null
            and d.archived_at is null
            and s.archived_at is null
        )
      order by ent.embedding <=> $1::vector
      limit $3
    `,
    [toVectorLiteral(input.queryVector), input.sourceIds, input.topK]
  );
  return result.rows
    .map(entityFromRow)
    .filter((entity) => (entity.score ?? 0) >= input.threshold);
}

export async function searchEntitiesByName(input: {
  sourceIds: string[];
  names: string[];
  limit: number;
}): Promise<EntityRecord[]> {
  if (input.names.length === 0) {
    return [];
  }
  const normalizedNames = input.names.map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (normalizedNames.length === 0) {
    return [];
  }
  const result = await pool.query(
    `
      select ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name, 1.0 as score
      from entities ent
      where ent.source_id = any($1::uuid[])
        and exists (
          select 1
          from unnest($2::text[]) as query_name(name)
          where ent.normalized_name = query_name.name
             or ent.normalized_name % query_name.name
        )
        and exists (
          select 1
          from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          join sources s on s.id = e.source_id
          where ee.entity_id = ent.id
            and e.deleted_at is null
            and d.archived_at is null
            and s.archived_at is null
        )
      limit $3
    `,
    [input.sourceIds, normalizedNames, input.limit]
  );
  return result.rows.map(entityFromRow);
}

export async function searchEntitiesByText(input: {
  sourceIds: string[];
  query: string;
  limit: number;
}): Promise<EntityRecord[]> {
  const query = input.query.trim();
  if (!query) {
    return [];
  }
  const result = await pool.query(
    `
      with q as (
        select
          websearch_to_tsquery('simple', $2) as tsq,
          lower($2) as raw_query
      )
      select ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name,
             greatest(
               coalesce(ts_rank_cd(ent.search_text, q.tsq), 0),
               similarity(ent.normalized_name, q.raw_query),
               case when ent.normalized_name like '%' || q.raw_query || '%' then 1.05 else 0 end,
               case when q.raw_query like '%' || ent.normalized_name || '%' then 1.0 else 0 end,
               case when ent.normalized_name = q.raw_query then 1.2 else 0 end
             ) as score
      from entities ent
      cross join q
      where ent.source_id = any($1::uuid[])
        and (
          ent.search_text @@ q.tsq
          or ent.normalized_name % q.raw_query
          or ent.normalized_name like '%' || q.raw_query || '%'
          or q.raw_query like '%' || ent.normalized_name || '%'
        )
        and exists (
          select 1
          from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          join sources s on s.id = e.source_id
          where ee.entity_id = ent.id
            and e.deleted_at is null
            and d.archived_at is null
            and s.archived_at is null
        )
      order by score desc, ent.name
      limit $3
    `,
    [input.sourceIds, query, input.limit]
  );
  return result.rows.map(entityFromRow);
}

export async function searchProjectGraphSuggestions(input: {
  sourceId: string;
  tenantId: string;
  query: string;
  limit?: number;
}): Promise<ProjectGraphSuggestionRecord[]> {
  const term = input.query.trim();
  if (!term) return [];
  const limit = Math.min(20, Math.max(1, Math.floor(input.limit ?? 10)));
  const text = textSearch(term, "$3");
  const params = [input.sourceId, input.tenantId, term, limit];

  // Probe links only for matched names, and count distinct events across roles.
  const entities = pool.query(`
    with candidates as (
      select ent.id, ent.name, ent.normalized_name,
        case when ent.normalized_name = lower($3) then 1020
             when starts_with(ent.normalized_name, lower($3)) then 920 else 820 end as score
      from entities ent where ent.source_id = $1
        and (${text.has("ent.name")} or ${text.has("ent.normalized_name")})
    )
    select (array_agg(ec.id order by ec.score desc, ec.name, ec.id))[1] as id,
      (array_agg(ec.name order by ec.score desc, ec.name, ec.id))[1] as label,
      max(ec.score) as score, count(distinct active.event_id)::int as weight,
      array_agg(distinct ec.id order by ec.id) as ids, ec.normalized_name
    from candidates ec
    cross join lateral (
      select e.id as event_id
      from event_entities ee join events e on e.id = ee.event_id
      join documents d on d.id = e.document_id and d.source_id = e.source_id
      join sources s on s.id = e.source_id
      where ee.entity_id = ec.id and e.source_id = $1 and s.tenant_id = $2
        and s.archived_at is null and d.archived_at is null and e.deleted_at is null
      offset 0
    ) active
    group by ec.normalized_name
    order by score desc, weight desc, label, id
    limit $4
  `, params).then(({ rows }) => rows.map((r): ProjectGraphSuggestionRecord => ({
    kind: "entity", id: r.id, label: r.label, score: r.score, weight: r.weight,
    entityIds: r.ids, entityCount: r.ids.length, normalizedEntityName: r.normalized_name,
    relatedEventCount: r.weight
  })));

  const suggest = async (kind: "event" | "chunk") => {
    const event = kind === "event";
    const table = event ? "events e" : "source_chunks c";
    const alias = event ? "e" : "c";
    const title = event ? "e.title" : "c.heading";
    const { rows } = await pool.query(`
      with best as (
        select id, field, score from (
          select ${alias}.id, ${alias}.rank, ${text.rank(kind)} as field,
            case when lower(${title}) = lower($3) then ${event ? 960 : 920}
                 when starts_with(lower(${title}), lower($3)) then ${event ? 860 : 820}
                 when ${text.has(title)} then ${event ? 760 : 720}
                 else ${event ? 580 : 350} end as score
          from ${table}
          join sources s on s.id = ${alias}.source_id and s.tenant_id = $2 and s.archived_at is null
          join documents d on d.id = ${alias}.document_id and d.source_id = s.id and d.archived_at is null
          where ${alias}.source_id = $1 ${event ? "and e.deleted_at is null" : ""}
          offset 0
        ) r where field is not null
        order by score desc, field, rank, id limit $4
      )
      select best.*, ${event ? "e.title" : "coalesce(nullif(c.heading, ''), left(c.content, 80))"} as label,
        ${text.excerpt(kind, "best.field")} as snippet,
        ${event ? "(select count(*) from event_entities ee where ee.event_id = e.id)"
          : "(select count(*) from events e where e.source_id = $1 and e.chunk_id = c.id and e.deleted_at is null)"}::int as weight
      from best join ${table} on ${alias}.id = best.id
      order by score desc, field, weight desc, best.id
    `, params);
    return rows.map((r): ProjectGraphSuggestionRecord => ({
      kind, id: r.id, label: r.label, score: r.score, weight: r.weight,
      matchField: matchFields[r.field], snippet: r.snippet
    }));
  };

  // Keep a sample of each kind even when many entity names match.
  const groups = await Promise.all([entities, suggest("event"), suggest("chunk")]);
  const byScore = (a: ProjectGraphSuggestionRecord, b: ProjectGraphSuggestionRecord) =>
    b.score - a.score || b.weight - a.weight;
  const reserve = Math.min(2, Math.floor(limit / 3));
  const kept = groups.flatMap(rows => rows.slice(0, reserve));
  const rest = groups.flatMap(rows => rows.slice(reserve)).sort(byScore);
  return [...kept, ...rest.slice(0, limit - kept.length)].sort(byScore);
}

export async function getEventIdsByEntityIds(input: {
  entityIds: string[];
  sourceIds: string[];
  excludeEventIds?: string[];
}): Promise<string[]> {
  if (input.entityIds.length === 0) {
    return [];
  }
  const result = await pool.query(
    `
      select distinct ee.event_id
      from event_entities ee
      join events e on e.id = ee.event_id
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      where ee.entity_id = any($1::uuid[])
        and e.source_id = any($2::uuid[])
        and e.deleted_at is null
        and d.archived_at is null
        and s.archived_at is null
        and not (ee.event_id = any($3::uuid[]))
    `,
    [input.entityIds, input.sourceIds, input.excludeEventIds ?? []]
  );
  return result.rows.map((row) => String(row.event_id));
}

export async function searchEventsByTitleVector(input: {
  sourceIds: string[];
  queryVector: number[];
  topK: number;
  threshold: number;
}): Promise<EventRecord[]> {
  const result = await pool.query(
    `
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.category, e.rank,
             1 - (e.title_embedding <=> $1::vector) as score
      from events e
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      where e.source_id = any($2::uuid[])
        and e.deleted_at is null
        and d.archived_at is null
        and s.archived_at is null
        and e.title_embedding is not null
      order by e.title_embedding <=> $1::vector
      limit $3
    `,
    [toVectorLiteral(input.queryVector), input.sourceIds, input.topK]
  );
  return result.rows
    .map(eventFromRow)
    .filter((event) => (event.score ?? 0) >= input.threshold);
}

export async function searchEventsByText(input: {
  sourceIds: string[];
  query: string;
  limit: number;
  threshold?: number;
}): Promise<EventRecord[]> {
  const query = input.query.trim();
  if (!query) {
    return [];
  }
  const result = await pool.query(
    `
      with q as (
        select
          websearch_to_tsquery('simple', $2) as tsq,
          lower($2) as raw_query
      )
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.category, e.rank,
             greatest(
               coalesce(ts_rank_cd(e.search_text, q.tsq), 0),
               similarity(lower(e.title), q.raw_query),
               similarity(lower(coalesce(e.summary, '')), q.raw_query) * 0.92,
               similarity(lower(coalesce(e.content, '')), q.raw_query) * 0.86,
               case when lower(e.title) like '%' || q.raw_query || '%' then 1.20 else 0 end,
               case when lower(coalesce(e.summary, '')) like '%' || q.raw_query || '%' then 1.05 else 0 end,
               case when lower(coalesce(e.content, '')) like '%' || q.raw_query || '%' then 1.00 else 0 end
             ) as score
      from events e
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      cross join q
      where e.source_id = any($1::uuid[])
        and e.deleted_at is null
        and d.archived_at is null
        and s.archived_at is null
        and (
          e.search_text @@ q.tsq
          or lower(e.title) % q.raw_query
          or lower(coalesce(e.summary, '')) % q.raw_query
          or lower(coalesce(e.content, '')) % q.raw_query
          or lower(e.title) like '%' || q.raw_query || '%'
          or lower(coalesce(e.summary, '')) like '%' || q.raw_query || '%'
          or lower(coalesce(e.content, '')) like '%' || q.raw_query || '%'
        )
      order by score desc, e.rank, e.id
      limit $3
    `,
    [input.sourceIds, query, input.limit]
  );
  const threshold = input.threshold ?? 0.02;
  return result.rows
    .map(eventFromRow)
    .filter((event) => (event.score ?? 0) >= threshold);
}

export async function coarseRankEventsByContent(input: {
  sourceIds: string[];
  eventIds: string[];
  queryVector: number[];
  maxEvents: number;
}): Promise<EventRecord[]> {
  if (input.eventIds.length === 0) {
    return [];
  }
  const result = await pool.query(
    `
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.category, e.rank,
             1 - (e.content_embedding <=> $1::vector) as score
      from events e
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      where e.id = any($2::uuid[])
        and e.source_id = any($3::uuid[])
        and e.deleted_at is null
        and d.archived_at is null
        and s.archived_at is null
        and e.content_embedding is not null
      order by e.content_embedding <=> $1::vector
      limit $4
    `,
    [toVectorLiteral(input.queryVector), input.eventIds, input.sourceIds, input.maxEvents]
  );
  return result.rows.map(eventFromRow);
}

export async function getEventsWithEntityIds(eventIds: string[]): Promise<Map<string, EventRecord & { entityIds: string[] }>> {
  const map = new Map<string, EventRecord & { entityIds: string[] }>();
  if (eventIds.length === 0) {
    return map;
  }
  const result = await pool.query(
    `
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.category, e.rank,
             coalesce(array_agg(ee.entity_id) filter (where ee.entity_id is not null), '{}') as entity_ids
      from events e
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      left join event_entities ee on ee.event_id = e.id
      where e.id = any($1::uuid[])
        and e.deleted_at is null
        and d.archived_at is null
        and s.archived_at is null
      group by e.id
    `,
    [eventIds]
  );
  for (const row of result.rows) {
    const event = eventFromRow(row) as EventRecord & { entityIds: string[] };
    event.entityIds = (row.entity_ids ?? []).map(String);
    map.set(event.id, event);
  }
  return map;
}

export async function getSectionsForEvents(eventIds: string[]): Promise<Array<{
  eventId: string;
  chunkId: string;
  sourceId: string;
  documentId?: string;
  heading?: string;
  content: string;
  rank: number;
}>> {
  if (eventIds.length === 0) {
    return [];
  }
  const result = await pool.query(
    `
      select e.id as event_id, c.id as chunk_id, c.source_id, c.document_id,
             c.heading, c.content, c.rank
      from events e
      join source_chunks c on c.id = e.chunk_id
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      where e.id = any($1::uuid[])
        and e.deleted_at is null
        and d.archived_at is null
        and s.archived_at is null
      order by array_position($1::uuid[], e.id), c.rank
    `,
    [eventIds]
  );
  return result.rows.map((row) => ({
    eventId: String(row.event_id),
    chunkId: String(row.chunk_id),
    sourceId: String(row.source_id),
    documentId: row.document_id == null ? undefined : String(row.document_id),
    heading: row.heading == null ? undefined : String(row.heading),
    content: String(row.content),
    rank: Number(row.rank)
  }));
}

export async function hasIndexedQueryVectors(sourceIds: string[]): Promise<boolean> {
  const result = await pool.query<{ available: boolean }>(
    `select exists (
       select 1 from events where source_id = any($1::uuid[]) and title_embedding is not null and deleted_at is null
     ) or exists (
       select 1 from source_chunks where source_id = any($1::uuid[]) and embedding is not null
     ) as available`,
    [sourceIds]
  );
  return result.rows[0]?.available ?? false;
}

export async function searchChunksByVector(input: {
  sourceIds: string[];
  queryVector: number[];
  topK: number;
}): Promise<Array<{
  chunkId: string;
  sourceId: string;
  documentId?: string;
  heading?: string;
  content: string;
  rank: number;
  score: number;
}>> {
  const result = await pool.query(
    `
      select c.id, c.source_id, c.document_id, c.heading, c.content, c.rank,
             1 - (c.embedding <=> $1::vector) as score
      from source_chunks c
      join documents d on d.id = c.document_id
      join sources s on s.id = c.source_id
      where c.source_id = any($2::uuid[])
        and c.embedding is not null
        and d.archived_at is null
        and s.archived_at is null
      order by c.embedding <=> $1::vector
      limit $3
    `,
    [toVectorLiteral(input.queryVector), input.sourceIds, input.topK]
  );
  return result.rows.map((row) => ({
    chunkId: String(row.id),
    sourceId: String(row.source_id),
    documentId: row.document_id == null ? undefined : String(row.document_id),
    heading: row.heading == null ? undefined : String(row.heading),
    content: String(row.content),
    rank: Number(row.rank),
    score: Number(row.score)
  }));
}

export async function getEventDetail(input: {
  eventId: string;
  tenantId: string;
  includeArchived?: boolean;
}): Promise<EventDetailRecord | null> {
  const archiveSql = input.includeArchived
    ? ""
    : "and s.archived_at is null and (d.id is null or d.archived_at is null)";
  const eventResult = await pool.query(
    `
      select
        e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.keywords, e.category, e.rank,
        e.title_embedding::text as title_embedding_preview,
        e.content_embedding::text as content_embedding_preview,
        d.id as document_id_for_detail,
        d.title as document_title,
        d.source_name as document_source_name,
        d.source_type as document_source_type,
        d.source_date as document_source_date,
        d.source_author as document_source_author,
        d.source_url as document_source_url,
        d.status as document_status,
        d.parse_status as document_parse_status,
        d.metadata as document_metadata,
        d.created_at as document_created_at,
        d.updated_at as document_updated_at,
        d.archived_at as document_archived_at,
        s.id as source_id_for_detail,
        s.tenant_id as source_tenant_id,
        s.name as source_name,
        s.description as source_description,
        s.metadata as source_metadata,
        s.archived_at as source_archived_at,
        s.created_at as source_created_at,
        s.updated_at as source_updated_at
      from events e
      join sources s on s.id = e.source_id
      left join documents d on d.id = e.document_id
      where e.id = $1
        and s.tenant_id = $2
        and e.deleted_at is null
        ${archiveSql}
    `,
    [input.eventId, input.tenantId]
  );
  if (!eventResult.rows[0]) {
    return null;
  }
  const event = eventFromRow(eventResult.rows[0]);
  const relatedEntities = pool.query(
    `
      select ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name
      from event_entities ee
      join entities ent on ent.id = ee.entity_id
      join sources s on s.id = ent.source_id
      where ee.event_id = $1
        and s.tenant_id = $2
      order by ent.type, ent.name
    `,
    [input.eventId, input.tenantId]
  );
  const relatedChunk = event.chunkId
    ? pool.query(
        `
          select c.id, c.source_id, c.document_id, c.heading, c.content, c.raw_content, c.rank
          from source_chunks c
          join sources s on s.id = c.source_id
          left join documents d on d.id = c.document_id
          where c.id = $1
            and s.tenant_id = $2
            ${archiveSql}
        `,
        [event.chunkId, input.tenantId]
      )
    : { rows: [] };
  const [entityResult, chunkResult] = await Promise.all([relatedEntities, relatedChunk]);
  const row = eventResult.rows[0] as Record<string, unknown>;

  return {
    event,
    entities: entityResult.rows.map(entityFromRow),
    source: row.source_id_for_detail == null
      ? null
      : sourceFromRow({
          id: row.source_id_for_detail,
          tenant_id: row.source_tenant_id,
          name: row.source_name,
          description: row.source_description,
          metadata: row.source_metadata,
          archived_at: row.source_archived_at,
          created_at: row.source_created_at,
          updated_at: row.source_updated_at
        }),
    document: row.document_id_for_detail == null
      ? null
      : documentFromRow({
          id: row.document_id_for_detail,
          source_id: row.source_id_for_detail,
          title: row.document_title,
          source_name: row.document_source_name,
          source_type: row.document_source_type,
          source_date: row.document_source_date,
          source_author: row.document_source_author,
          source_url: row.document_source_url,
          status: row.document_status,
          parse_status: row.document_parse_status,
          metadata: row.document_metadata,
          created_at: row.document_created_at,
          updated_at: row.document_updated_at,
          archived_at: row.document_archived_at
        }),
    chunk: chunkResult.rows[0]
      ? {
          chunkId: String(chunkResult.rows[0].id),
          sourceId: String(chunkResult.rows[0].source_id),
          documentId: chunkResult.rows[0].document_id == null ? null : String(chunkResult.rows[0].document_id),
          heading: chunkResult.rows[0].heading == null ? undefined : String(chunkResult.rows[0].heading),
          content: String(chunkResult.rows[0].content),
          rawContent: chunkResult.rows[0].raw_content ?? undefined,
          rank: Number(chunkResult.rows[0].rank ?? 0)
        }
      : undefined
  };
}

export async function listDocumentsBySource(input: {
  sourceId: string;
  tenantId: string;
  limit?: number;
  includeArchived?: boolean;
}): Promise<DocumentRecord[]> {
  const archiveSql = input.includeArchived ? "" : "and d.archived_at is null";
  const result = await pool.query(
    `
      select d.id, d.source_id, d.title, d.status, d.parse_status, d.metadata,
             d.source_name, d.source_type, d.source_date, d.source_author, d.source_url,
             d.created_at, d.updated_at, d.archived_at
      from documents d
      join sources s on s.id = d.source_id
      where d.source_id = $1 and s.tenant_id = $2 ${archiveSql}
      order by d.created_at desc, d.id
      limit $3
    `,
    [input.sourceId, input.tenantId, input.limit ?? null]
  );
  return result.rows.map(documentFromRow);
}

export async function updateDocument(input: {
  documentId: string;
  tenantId: string;
  title?: string;
  metadata?: Record<string, unknown>;
}): Promise<DocumentRecord | null> {
  const result = await pool.query(
    `
      update documents d
      set
        title = coalesce($3, d.title),
        metadata = d.metadata || $4::jsonb,
        updated_at = now()
      from sources s
      where d.source_id = s.id and d.id = $1 and s.tenant_id = $2
      returning d.*
    `,
    [
      input.documentId,
      input.tenantId,
      input.title?.trim() || null,
      JSON.stringify(input.metadata ?? {})
    ]
  );
  return result.rows[0] ? documentFromRow(result.rows[0]) : null;
}

export async function archiveDocument(input: {
  documentId: string;
  tenantId: string;
}): Promise<DocumentRecord | null> {
  const result = await pool.query(
    `
      update documents d
      set archived_at = coalesce(d.archived_at, now()), updated_at = now()
      from sources s
      where d.source_id = s.id and d.id = $1 and s.tenant_id = $2
      returning d.*
    `,
    [input.documentId, input.tenantId]
  );
  return result.rows[0] ? documentFromRow(result.rows[0]) : null;
}

export async function restoreDocument(input: {
  documentId: string;
  tenantId: string;
}): Promise<DocumentRecord | null> {
  const result = await pool.query(
    `
      update documents d
      set archived_at = null, updated_at = now()
      from sources s
      where d.source_id = s.id and d.id = $1 and s.tenant_id = $2
      returning d.*
    `,
    [input.documentId, input.tenantId]
  );
  return result.rows[0] ? documentFromRow(result.rows[0]) : null;
}

export async function deleteDocument(input: {
  documentId: string;
  tenantId: string;
}): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const documentResult = await client.query(
      `
        select d.id
        from documents d
        join sources s on s.id = d.source_id
        where d.id = $1 and s.tenant_id = $2
        for no key update of s, d
      `,
      [input.documentId, input.tenantId]
    );
    if (!documentResult.rows[0]) {
      await client.query("rollback");
      return false;
    }

    await client.query(
      `
        with document_events as (
          select id
          from events
          where document_id = $1
        ),
        candidate_entities as (
          select distinct ee.entity_id
          from event_entities ee
          join document_events de on de.id = ee.event_id
        ),
        shared_entities as (
          select distinct ee.entity_id
          from event_entities ee
          join events e on e.id = ee.event_id
          where ee.entity_id in (select entity_id from candidate_entities)
            and (e.document_id is distinct from $1)
        )
        delete from entities ent
        where ent.id in (select entity_id from candidate_entities)
          and ent.id not in (select entity_id from shared_entities)
      `,
      [input.documentId]
    );

    // Delete events before chunks to avoid a pointless ON DELETE SET NULL
    // update (including all event indexes) for every chunk of the document.
    await client.query("delete from events where document_id = $1", [input.documentId]);
    const removed = await client.query(
      `
        delete from documents d
        using sources s
        where d.source_id = s.id and d.id = $1 and s.tenant_id = $2
      `,
      [input.documentId, input.tenantId]
    );
    if (removed.rowCount !== 1) {
      await client.query("rollback");
      return false;
    }
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// A single snapshot keeps the totals consistent during concurrent imports.
// Shared entities count once if at least one visible event still references them.
async function countAssets(sourceId: string | null, documentId: string | null, tenantId: string) {
  const { rows } = await pool.query<ProjectStatsRecord>(
    `
      with visible as materialized (
        select d.id from documents d join sources s on s.id = d.source_id
        where s.tenant_id = $1 and
          case when $3::uuid is null then d.source_id = $2 and d.archived_at is null
               else d.id = $3 end
      ), active_events as materialized (
        select e.id from events e join visible v on v.id = e.document_id
        where e.deleted_at is null
      )
      select (select count(*)::int from visible) as "documentCount",
        (select count(*)::int from source_chunks c join visible v on v.id = c.document_id) as "chunkCount",
        (select count(*)::int from active_events) as "eventCount",
        (select count(distinct ee.entity_id)::int from active_events e
          join event_entities ee on ee.event_id = e.id) as "entityCount"
    `,
    [tenantId, sourceId, documentId]
  );
  return rows[0];
}

export async function getDocumentStats(input: { documentId: string; tenantId: string }) {
  return countAssets(null, input.documentId, input.tenantId);
}

export async function getProjectStats(input: { sourceId: string; tenantId: string }) {
  return countAssets(input.sourceId, null, input.tenantId);
}

// Only rank IDs during the scan. Read titles and excerpts for the selected page.
// Event and chunk counts are independent, so neither can crowd out the other.
export async function searchAtlasMentions(input: MentionQuery & { tenantId: string; browse?: boolean }) {
  const pageSize = input.browse ? 10 : 20;
  // Preserve access to the explicitly selected archived document in the editor.
  const selectedDocument = input.browse && input.documentId;
  const byRank = input.browse && !input.term;
  const page = input.page ?? 1;
  const search = textSearch(input.term, "$3");
  const readPage = async (kind: "event" | "chunk") => {
    const event = kind === "event";
    const table = event ? "events e" : "source_chunks c";
    const alias = event ? "e" : "c";
    const { rows } = await pool.query<{
      created: Date | null; ordinal: number; total: number; id: string | null; title: string; snippet: string; project: string; document: string; score: number;
    }>(`
      with matches as materialized (
        select * from (
          select ${alias}.id, ${byRank ? "0" : search.rank(kind)} as score,
            ${byRank ? "d.created_at" : "null::timestamptz"} as created,
            ${byRank ? alias + ".rank" : "0"} as ordinal
          from ${table}
          join sources s on s.id = ${alias}.source_id and s.tenant_id = $1 ${selectedDocument ? "" : "and s.archived_at is null"}
          join documents d on d.id = ${alias}.document_id and d.source_id = s.id ${selectedDocument ? "" : "and d.archived_at is null"}
          where ($2::uuid is null or ${alias}.source_id = $2)
            and ($4::uuid is null or ${alias}.document_id = $4)
            ${event ? "and e.deleted_at is null" : ""}
          offset 0
        ) ranked where score is not null
      ), batch as (
        select id, score, created, ordinal from matches order by score, created, ordinal, id limit $5 offset $6
      )
      select totals.total, hit.*
      from (select count(*)::int as total from matches) totals
      left join (
        select b.id, b.score, b.created, b.ordinal, ${event ? "e.title" : "coalesce(c.heading, '')"} as title,
          case when b.score = 0 then '' when b.score in (2, 7) then left(${event ? "coalesce(nullif(e.summary, ''), e.content)" : "c.content"}, 130)
               else ${search.excerpt(kind, "b.score")} end as snippet,
          d.title as document, s.name as project
        from batch b join ${table} on ${alias}.id = b.id
        join documents d on d.id = ${alias}.document_id join sources s on s.id = d.source_id
      ) hit on true order by hit.score, hit.created, hit.ordinal, hit.id
    `, [input.tenantId, input.projectId ?? null, input.term, input.documentId ?? null, pageSize, (page - 1) * pageSize]);
    const total = rows[0].total;
    return {
      hits: rows.flatMap(({ id, score, created, ordinal, total: _total, ...hit }) => id ? [{ ...hit, id, kind, field: matchFields[score] }] : []),
      total, hasMore: page * pageSize < total
    };
  };
  const readEntities = async () => {
    const { rows } = await pool.query(`
      with candidates as materialized (
        select ent.id, ent.name, case when ent.normalized_name = lower($3) then 0
          when ${search.has("ent.name")} then 1 else 2 end as score
        from entities ent join sources s on s.id = ent.source_id
        where s.tenant_id = $1 and s.archived_at is null and ($2::uuid is null or s.id = $2)
          and (${search.has("ent.name")} or ${search.has("ent.normalized_name")} or ${search.has("ent.description")})
          and exists (
            select 1 from event_entities ee join events e on e.id = ee.event_id
            join documents d on d.id = e.document_id and d.source_id = e.source_id
            where ee.entity_id = ent.id and e.source_id = s.id and e.deleted_at is null
              and d.archived_at is null and ($4::uuid is null or d.id = $4) offset 0
          )
      ), batch as (
        select * from candidates order by score, name, id limit $5 offset $6
      )
      select totals.total, ent.id, ent.name as title, ent.type as document, s.name as project,
        left(coalesce(ent.description,''),196) as snippet
      from (select count(*)::int as total from candidates) totals
      left join batch b on true left join entities ent on ent.id = b.id
      left join sources s on s.id = ent.source_id order by b.score, b.name, b.id
    `, [input.tenantId, input.projectId ?? null, input.term, input.documentId ?? null, pageSize, (page - 1) * pageSize]);
    const total = Number(rows[0].total);
    return { hits: rows.flatMap(({total: _total, ...row}) => row.id ? [{ ...row, kind: "entity" as const, field: "entity" }] : []),
      total, hasMore: page * pageSize < total };
  };
  const [events, chunks, entities] = await Promise.all([
    !input.kind || input.kind === "event" ? readPage("event") : undefined,
    !input.kind || input.kind === "chunk" ? readPage("chunk") : undefined,
    input.kind === "entity" || (!input.kind && input.includeEntities) ? readEntities() : undefined
  ]);
  return {
    hits: [...(events?.hits ?? []), ...(chunks?.hits ?? []), ...(entities?.hits ?? [])],
    page, pageSize, totals: { event: events?.total, chunk: chunks?.total, entity: entities?.total },
    hasMore: Boolean(events?.hasMore || chunks?.hasMore || entities?.hasMore)
  };
}

// Hydrate only the current editor page. Do not load the entire project into React.
export async function readAssetPage(input: MentionQuery & { tenantId: string; projectId: string; kind: "event" | "chunk" }) {
  const { hits, totals, pageSize } = await searchAtlasMentions({ ...input, browse: true });
  const filter = { sourceId: input.projectId, tenantId: input.tenantId, includeArchived: Boolean(input.documentId),
    ids: hits.map(h => h.id as string) };
  const chunks = filter.ids.length && input.kind === "chunk" ? await listChunksByProject(filter) : [];
  const events = filter.ids.length && input.kind === "event" ? await listEventsByProject(filter) : [];
  return { hits, total: totals[input.kind] ?? 0, pageSize, chunks, events };
}

export async function getProjectGraph(input: {
  sourceId: string;
  tenantId: string;
  chunkIds?: string[];
  eventIds?: string[];
  entityIds?: string[];
  entityName?: string;
  query?: string;
  eventCategory?: string;
  eventFilter?: ProjectGraphEventFilter;
  page?: number;
  limit?: number;
}): Promise<ProjectGraphRecord> {
  const chunkIds = uniqueIds(input.chunkIds);
  const requestedEventIds = uniqueIds(input.eventIds);
  const normalizedEntityName = input.entityName?.trim() ?? "";
  const entityIdsFromInput = uniqueIds(input.entityIds);
  const graphQuery = chunkIds.length || requestedEventIds.length || entityIdsFromInput.length || normalizedEntityName
    ? "" : input.query?.trim().toLowerCase() ?? "";
  const text = textSearch(graphQuery, "$7");
  const exactEntityGroupIds = normalizedEntityName
    ? (
        await pool.query(
          `
            select distinct ent.id
            from entities ent
            join event_entities ee on ee.entity_id = ent.id
            join events e on e.id = ee.event_id
            join documents d on d.id = e.document_id
            join sources s on s.id = e.source_id
            where ent.source_id = $1
              and ent.normalized_name = $3
              and e.source_id = $1
              and s.tenant_id = $2
              and s.archived_at is null
              and d.archived_at is null
              and e.deleted_at is null
            order by ent.id
          `,
          [input.sourceId, input.tenantId, normalizedEntityName]
        )
      ).rows.map((row) => String(row.id))
    : [];
  const queryMatchedEntityIds = graphQuery && input.page === undefined
    ? (await pool.query(
        `
          select ent.id
          from entities ent
          where ent.source_id = $1
            and (strpos(lower(ent.name), $3) > 0 or strpos(ent.normalized_name, $3) > 0)
            and exists (
              select 1 from event_entities ee
              join events e on e.id = ee.event_id
              join documents d on d.id = e.document_id
              join sources s on s.id = e.source_id
              where ee.entity_id = ent.id and e.source_id = $1 and s.tenant_id = $2
                and s.archived_at is null and d.archived_at is null and e.deleted_at is null
            )
          order by (ent.normalized_name = $3) desc, ent.name, ent.id
          limit 80
        `, [input.sourceId, input.tenantId, graphQuery]
      )).rows.map((row) => String(row.id))
    : [];
  const graphCollectionLimit = normalizedEntityName
    ? Number.MAX_SAFE_INTEGER
    : MAX_PROJECT_GRAPH_LIMIT;
  const requestedEntityIds = uniqueIds(
    [
      ...entityIdsFromInput,
      ...exactEntityGroupIds,
      ...queryMatchedEntityIds
    ],
    graphCollectionLimit
  );
  const hasFocus =
    chunkIds.length > 0 ||
    requestedEventIds.length > 0 ||
    requestedEntityIds.length > 0 ||
    normalizedEntityName.length > 0 ||
    graphQuery.length > 0;
  const limit = clampProjectGraphLimit(input.limit, hasFocus);

  const eventFilter = input.eventFilter ?? (input.eventCategory === undefined
    ? { mode: "exclude", categories: [] }
    : { mode: "include", categories: [input.eventCategory] });
  const results = await pool.query<{
    batch: { id: string; match_rank: number }[];
    page: number;
    total: number;
    categories: NonNullable<ProjectGraphRecord["eventCategories"]>;
  }>(
    `
      with query_entities as (
        select ent.id
        from entities ent
        where ent.source_id = $1 and $7::text <> '' and (
          ${text.has("ent.name")} or ${text.has("ent.normalized_name")}
        )
      ),
      linked_event_ids as (
        select ee.event_id
        from event_entities ee
        where ee.entity_id = any($5::uuid[])
        union
        select ee.event_id
        from query_entities ent
        cross join lateral (select event_id from event_entities where entity_id = ent.id offset 0) ee
      ),
      matching_chunks as (
        select c.id, ${text.rank("chunk")} as score
        from source_chunks c join documents d on d.id = c.document_id and d.source_id = c.source_id
        join sources s on s.id = c.source_id
        where $7::text <> '' and c.source_id = $1 and s.tenant_id = $2
          and d.archived_at is null and s.archived_at is null
        offset 0
      ),
      active_events as (
        select e.id, e.rank, e.chunk_id, btrim(coalesce(e.category, '')) as category,
          case when $7::text <> '' then ${text.rank("event")} end as score
        from events e
        join documents d on d.id = e.document_id and d.source_id = e.source_id
        join sources s on s.id = e.source_id
        where e.source_id = $1 and s.tenant_id = $2 and s.archived_at is null
          and d.archived_at is null and e.deleted_at is null
        offset 0
      ),
      matches as materialized (
        select * from (
          select e.id, e.rank, e.category,
            case
              when not $10::boolean or e.id = any($3::uuid[]) then 0
              when e.chunk_id = any($4::uuid[]) then 1
              when $7::text <> '' then least(
                e.score,
                case when linked.event_id is not null then 3 end,
                c.score
              )
              when linked.event_id is not null then 3
            end as match_rank
          from active_events e
          left join linked_event_ids linked on linked.event_id = e.id
          left join matching_chunks c on c.id = e.chunk_id and c.score is not null
          offset 0
        ) ranked where match_rank is not null
      ),
      category_counts as (
        select category, count(*)::int as count from matches group by category
      ),
      filtered as (
        select id, rank, match_rank from matches
        where case when $11::boolean then category = any($8::text[]) else category <> all($8::text[]) end
      ),
      pagination as (
        select count(*)::int as total,
          case when $6::int is null then 1
            else least($9::int, greatest(1, ceil(count(*)::numeric / $6)::int))
          end as page
        from filtered
      )
      select total, page,
        coalesce((select jsonb_agg(b order by match_rank, rank, id) from (
          select id, match_rank, rank from filtered order by match_rank, rank, id
          limit $6::int offset ((pagination.page - 1)::bigint * coalesce($6::int, 0))
        ) b), '[]'::jsonb) as batch,
        coalesce(
          (select jsonb_agg(to_jsonb(category_counts) order by count desc, category) from category_counts),
          '[]'::jsonb
        ) as categories
      from pagination
    `,
    [
      input.sourceId, input.tenantId, requestedEventIds, chunkIds, requestedEntityIds,
      normalizedEntityName && input.page === undefined ? null : limit,
      graphQuery, eventFilter.categories, input.page ?? 1, hasFocus, eventFilter.mode === "include"
    ]
  );
  const { batch, page, total, categories } = results.rows[0];
  const selectedEventIds = batch.map(item => item.id);
  const fields = new Map(batch.map(item => [item.id, matchFields[item.match_rank]]));

  // Fetch evidence only for the page being drawn, including content matches
  // that also ranked higher because a linked entity matched.
  const detail = textSearch(graphQuery, "$4");
  const evidence = graphQuery ? `case ${["e.content", "e.summary", "array_to_string(e.keywords, chr(10))",
      "c.content", "c.raw_content", "c.heading"].map(column =>
        `when ${detail.has(column)} then ${detail.snippet(column)}`).join(" ")} end` : "null::text";
  const eventsResult =
    selectedEventIds.length === 0
      ? { rows: [] as Record<string, unknown>[] }
      : await pool.query(
          `
            select
              e.id,
              e.source_id,
              e.document_id,
              e.chunk_id,
              e.title,
              ${evidence} as matched_text,
              e.category,
              e.rank,
              coalesce(
                array_agg(ee.entity_id order by ent.name) filter (where ee.entity_id is not null),
                '{}'
              ) as entity_ids
            from events e
            join documents d on d.id = e.document_id
            join sources s on s.id = e.source_id
            ${graphQuery ? "left join source_chunks c on c.id = e.chunk_id and c.document_id = e.document_id and c.source_id = e.source_id" : ""}
            left join event_entities ee on ee.event_id = e.id
            left join entities ent on ent.id = ee.entity_id
            where e.id = any($1::uuid[])
              and e.source_id = $2
              and s.tenant_id = $3
              and s.archived_at is null
              and d.archived_at is null
              and e.deleted_at is null
            group by e.id ${graphQuery ? ", c.id" : ""}
            order by array_position($1::uuid[], e.id)
          `,
          [selectedEventIds, input.sourceId, input.tenantId, ...(graphQuery ? [graphQuery] : [])]
        );

  const events: ProjectGraphEventRecord[] = eventsResult.rows.map((row) => ({
    id: String(row.id),
    matchField: graphQuery ? fields.get(String(row.id)) : undefined,
    matchedText: row.matched_text ? String(row.matched_text) : undefined,
    sourceId: String(row.source_id),
    documentId: row.document_id == null ? null : String(row.document_id),
    chunkId: row.chunk_id == null ? null : String(row.chunk_id),
    title: String(row.title),
    category: row.category == null ? null : String(row.category),
    rank: Number(row.rank ?? 0),
    entityIds: Array.isArray(row.entity_ids) ? row.entity_ids.map(String) : []
  }));
  const entityIds = uniqueIds(
    [
      ...(input.page === undefined ? requestedEntityIds : []),
      ...events.flatMap((event) => event.entityIds)
    ],
    graphCollectionLimit
  );
  const chunkIdsForGraph = uniqueIds(
    [
      ...(input.page === undefined ? chunkIds : []),
      ...events
        .map((event) => event.chunkId)
        .filter((id): id is string => Boolean(id))
    ],
    graphCollectionLimit
  );
  const chunksResult =
    chunkIdsForGraph.length === 0
      ? { rows: [] as Record<string, unknown>[] }
      : await pool.query(
          `
            select
              c.id,
              c.source_id,
              c.document_id,
              c.heading,
              left(c.content, 360) as content,
              c.rank,
              count(distinct e.id)::int as event_count
            from source_chunks c
            join documents d on d.id = c.document_id
            join sources s on s.id = c.source_id
            left join events e
              on e.chunk_id = c.id
             and e.deleted_at is null
            where c.id = any($1::uuid[])
              and c.source_id = $2
              and s.tenant_id = $3
              and s.archived_at is null
              and d.archived_at is null
            group by c.id
            order by array_position($1::uuid[], c.id), c.rank, c.id
          `,
          [chunkIdsForGraph, input.sourceId, input.tenantId]
        );

  const chunks: ProjectGraphChunkRecord[] = chunksResult.rows.map((row) => ({
    id: String(row.id),
    sourceId: String(row.source_id),
    documentId: row.document_id == null ? null : String(row.document_id),
    heading: row.heading == null ? null : String(row.heading),
    content: String(row.content ?? ""),
    rank: Number(row.rank ?? 0),
    eventCount: Number(row.event_count ?? 0)
  }));

  const entitiesResult =
    entityIds.length === 0
      ? { rows: [] as Record<string, unknown>[] }
      : await pool.query(
          `
            select
              ent.id,
              ent.source_id,
              ent.type,
              ent.name,
              ent.normalized_name,
              count(distinct e.id)::int as event_count
            from entities ent
            join event_entities ee on ee.entity_id = ent.id
            join events e on e.id = ee.event_id
            join documents d on d.id = e.document_id
            join sources s on s.id = e.source_id
            where ent.id = any($1::uuid[])
              and ent.source_id = $2
              and s.tenant_id = $3
              and s.archived_at is null
              and d.archived_at is null
              and e.deleted_at is null
            group by ent.id
            order by event_count desc, ent.type, ent.name
          `,
          [entityIds, input.sourceId, input.tenantId]
        );

  const entities: ProjectGraphEntityRecord[] = entitiesResult.rows.map((row) => ({
    id: String(row.id),
    sourceId: String(row.source_id),
    type: String(row.type),
    name: String(row.name),
    normalizedName: String(row.normalized_name),
    eventCount: Number(row.event_count ?? 0)
  }));
  const edges = events.flatMap((event) => event.entityIds.map((entityId) => ({
    entityId,
    eventId: event.id
  })));
  const chunkEventEdges = events
    .filter((event) => event.chunkId)
    .map((event) => ({
      chunkId: String(event.chunkId),
      eventId: event.id
    }));

  return {
    version: "limited-v1",
    scope: hasFocus ? "focus" : "overview",
    chunks,
    entities,
    events,
    eventCategories: categories,
    ...(input.page === undefined ? {} : { eventPage: { page, pageSize: limit, total } }),
    edges,
    chunkEventEdges
  };
}

export async function getDocumentDetail(input: {
  documentId: string;
  tenantId: string;
}): Promise<(DocumentRecord & { source: SourceRecord }) | null> {
  const result = await pool.query(
    `
      select d.id, d.source_id, d.title, d.status, d.parse_status, d.metadata,
             d.source_name, d.source_type, d.source_date, d.source_author, d.source_url,
             d.created_at, d.updated_at, d.archived_at, s.id as source_id_for_source, s.tenant_id, s.name as project_source_name,
             s.description as source_description, s.metadata as source_metadata
      from documents d
      join sources s on s.id = d.source_id
      where d.id = $1 and s.tenant_id = $2
    `,
    [input.documentId, input.tenantId]
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    ...documentFromRow(row),
    source: {
      id: String(row.source_id),
      tenantId: String(row.tenant_id),
      name: String(row.project_source_name),
      description: row.source_description == null ? null : String(row.source_description),
      metadata: (row.source_metadata ?? {}) as Record<string, unknown>
    }
  };
}

export async function listChunksByDocument(input: {
  documentId: string;
  tenantId: string;
}): Promise<ChunkRecord[]> {
  const result = await pool.query(
    `
      select
        c.id, c.source_id, c.document_id, c.heading, c.content, c.raw_content,
        c.rank, c.references, c.metadata, c.created_at,
        case when c.embedding is null then null else vector_dims(c.embedding) end as embedding_dimensions
      from source_chunks c
      join sources s on s.id = c.source_id
      where c.document_id = $1 and s.tenant_id = $2
      order by c.rank, c.id
    `,
    [input.documentId, input.tenantId]
  );
  return result.rows.map(chunkFromRow);
}

export async function listChunksByProject(input: {
  sourceId: string;
  tenantId: string;
  includeArchived?: boolean;
  ids?: string[];
}): Promise<ChunkRecord[]> {
  const archiveSql = input.includeArchived ? "" : "and s.archived_at is null and (d.id is null or d.archived_at is null)";
  const result = await pool.query(
    `
      select
        c.id, c.source_id, c.document_id, c.heading, c.content, c.raw_content,
        c.rank, c.references, c.metadata, c.created_at,
        case when c.embedding is null then null else vector_dims(c.embedding) end as embedding_dimensions
      from source_chunks c
      join sources s on s.id = c.source_id
      left join documents d on d.id = c.document_id
      where c.source_id = $1
        and s.tenant_id = $2
        ${archiveSql}
        ${input.ids ? "and c.id = any($3::uuid[])" : ""}
      order by ${input.ids ? "array_position($3::uuid[], c.id)," : ""} coalesce(d.created_at, c.created_at), c.rank, c.id
    `,
    [input.sourceId, input.tenantId, ...(input.ids ? [input.ids] : [])]
  );
  return result.rows.map(chunkFromRow);
}

export async function updateChunk(input: {
  chunkId: string;
  tenantId: string;
  heading?: string | null;
  content?: string;
  rawContent?: string | null;
}): Promise<ChunkRecord | null> {
  const result = await pool.query(
    `
      update source_chunks c
      set
        heading = case when $3::boolean then nullif($4, '') else c.heading end,
        content = coalesce($5, c.content),
        raw_content = case when $6::boolean then $7 else c.raw_content end,
        updated_at = now()
      from sources s
      where c.source_id = s.id
        and c.id = $1
        and s.tenant_id = $2
        and s.archived_at is null
        and (
          c.document_id is null
          or exists (
            select 1
            from documents d
            where d.id = c.document_id
              and d.archived_at is null
          )
        )
      returning c.*
    `,
    [
      input.chunkId,
      input.tenantId,
      Object.prototype.hasOwnProperty.call(input, "heading"),
      input.heading?.trim() ?? "",
      input.content?.trim() || null,
      Object.prototype.hasOwnProperty.call(input, "rawContent"),
      input.rawContent ?? null
    ]
  );
  return result.rows[0] ? chunkFromRow(result.rows[0]) : null;
}

export async function deleteChunk(input: {
  chunkId: string;
  tenantId: string;
}): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const eventResult = await client.query(
      `
        select e.id
        from events e
        join sources s on s.id = e.source_id
        left join documents d on d.id = e.document_id
        where e.chunk_id = $1
          and s.tenant_id = $2
          and e.deleted_at is null
          and s.archived_at is null
          and (d.id is null or d.archived_at is null)
        for update of e, s
      `,
      [input.chunkId, input.tenantId]
    );
    const eventIds = eventResult.rows.map((row) => String(row.id));
    await softDeleteEventsAndPruneEntities(client, eventIds);
    const result = await client.query(
      `
        delete from source_chunks c
        using sources s
        where c.source_id = s.id
          and c.id = $1
          and s.tenant_id = $2
      `,
      [input.chunkId, input.tenantId]
    );
    await client.query("commit");
    return (result.rowCount ?? 0) > 0;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function listEventsByDocument(input: {
  documentId: string;
  tenantId: string;
}): Promise<Array<EventRecord & { entityCount: number; entities: EntityRecord[] }>> {
  const result = await pool.query(
    `
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary,
             e.content, e.category, e.rank,
             case when e.title_embedding is null then null else vector_dims(e.title_embedding) end as title_embedding_dimensions,
             case when e.content_embedding is null then null else vector_dims(e.content_embedding) end as content_embedding_dimensions,
             count(ee.entity_id)::int as entity_count,
             coalesce(
               jsonb_agg(
                 distinct jsonb_build_object(
                   'id', ent.id,
                   'source_id', ent.source_id,
                   'type', ent.type,
                   'name', ent.name,
                   'normalized_name', ent.normalized_name,
                   'description', ent.description
                 )
               ) filter (where ent.id is not null),
               '[]'::jsonb
             ) as entities
      from events e
      join sources s on s.id = e.source_id
      left join event_entities ee on ee.event_id = e.id
      left join entities ent on ent.id = ee.entity_id
      where e.document_id = $1 and s.tenant_id = $2 and e.deleted_at is null
      group by e.id
      order by e.rank, e.id
    `,
    [input.documentId, input.tenantId]
  );
  return result.rows.map((row) => ({
    ...eventFromRow(row),
    entityCount: Number(row.entity_count ?? 0),
    entities: Array.isArray(row.entities)
      ? row.entities.map((entityRow: Record<string, unknown>) => entityFromRow(entityRow))
    : []
  }));
}

export async function listEventsByProject(input: {
  sourceId: string;
  tenantId: string;
  includeArchived?: boolean;
  ids?: string[];
}): Promise<Array<EventRecord & { entityCount: number; entities: EntityRecord[] }>> {
  const archiveSql = input.includeArchived ? "" : "and s.archived_at is null and (d.id is null or d.archived_at is null)";
  const result = await pool.query(
    `
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary,
             e.content, e.category, e.rank,
             case when e.title_embedding is null then null else vector_dims(e.title_embedding) end as title_embedding_dimensions,
             case when e.content_embedding is null then null else vector_dims(e.content_embedding) end as content_embedding_dimensions,
             count(ee.entity_id)::int as entity_count,
             coalesce(
               jsonb_agg(
                 distinct jsonb_build_object(
                   'id', ent.id,
                   'source_id', ent.source_id,
                   'type', ent.type,
                   'name', ent.name,
                   'normalized_name', ent.normalized_name,
                   'description', ent.description
                 )
               ) filter (where ent.id is not null),
               '[]'::jsonb
             ) as entities
      from events e
      join sources s on s.id = e.source_id
      left join documents d on d.id = e.document_id
      left join event_entities ee on ee.event_id = e.id
      left join entities ent on ent.id = ee.entity_id
      where e.source_id = $1
        and s.tenant_id = $2
        and e.deleted_at is null
        ${archiveSql}
        ${input.ids ? "and e.id = any($3::uuid[])" : ""}
      group by e.id, d.created_at
      order by ${input.ids ? "array_position($3::uuid[], e.id)," : ""} coalesce(d.created_at, now()), e.rank, e.id
    `,
    [input.sourceId, input.tenantId, ...(input.ids ? [input.ids] : [])]
  );
  return result.rows.map((row) => ({
    ...eventFromRow(row),
    entityCount: Number(row.entity_count ?? 0),
    entities: Array.isArray(row.entities)
      ? row.entities.map((entityRow: Record<string, unknown>) => entityFromRow(entityRow))
      : []
  }));
}

export async function updateEvent(input: {
  eventId: string;
  tenantId: string;
  title?: string;
  summary?: string;
  content?: string;
}): Promise<EventDetailRecord | null> {
  const result = await pool.query(
    `
      update events e
      set
        title = coalesce($3, e.title),
        summary = coalesce($4, e.summary),
        content = coalesce($5, e.content),
        metadata = e.metadata || $6::jsonb,
        updated_at = now()
      from sources s
      where e.source_id = s.id
        and e.id = $1
        and s.tenant_id = $2
        and e.deleted_at is null
        and s.archived_at is null
        and (
          e.document_id is null
          or exists (
            select 1
            from documents d
            where d.id = e.document_id
              and d.archived_at is null
          )
        )
      returning e.id
    `,
    [
      input.eventId,
      input.tenantId,
      input.title?.trim() || null,
      input.summary?.trim() ?? null,
      input.content?.trim() || null,
      JSON.stringify({ editedVia: "webui", editedAt: new Date().toISOString() })
    ]
  );
  return result.rows[0] ? getEventDetail({ eventId: String(result.rows[0].id), tenantId: input.tenantId }) : null;
}

export async function deleteEvent(input: {
  eventId: string;
  tenantId: string;
}): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const eventResult = await client.query(
      `
        select e.id
        from events e
        join sources s on s.id = e.source_id
        left join documents d on d.id = e.document_id
        where e.id = $1
          and s.tenant_id = $2
          and e.deleted_at is null
          and s.archived_at is null
          and (d.id is null or d.archived_at is null)
        for update of e, s
      `,
      [input.eventId, input.tenantId]
    );
    if (!eventResult.rows[0]) {
      await client.query("rollback");
      return false;
    }
    await softDeleteEventsAndPruneEntities(client, [input.eventId]);
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function listEntitiesByDocument(input: {
  documentId: string;
  tenantId: string;
}): Promise<EntityWithEventsRecord[]> {
  const result = await pool.query(
    `
      select ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name,
             ent.description,
             case when ent.embedding is null then null else vector_dims(ent.embedding) end as embedding_dimensions,
             count(distinct ee.event_id)::int as event_count
      from entities ent
      join event_entities ee on ee.entity_id = ent.id
      join events e on e.id = ee.event_id
      join sources s on s.id = e.source_id
      where e.document_id = $1 and s.tenant_id = $2 and e.deleted_at is null
      group by ent.id
      order by event_count desc, ent.type, ent.name
    `,
    [input.documentId, input.tenantId]
  );
  return result.rows.map((row) => ({
    ...entityFromRow(row),
    description: row.description == null ? null : String(row.description),
    eventCount: Number(row.event_count ?? 0)
  }));
}


export async function listEntitiesByProject(input: {
  sourceId: string;
  tenantId: string;
  includeArchived?: boolean;
}): Promise<EntityWithEventsRecord[]> {
  const archiveSql = input.includeArchived ? "" : "and s.archived_at is null and d.archived_at is null";
  const result = await pool.query(
    `
      select ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name,
             ent.description,
             case when ent.embedding is null then null else vector_dims(ent.embedding) end as embedding_dimensions,
             count(distinct ee.event_id)::int as event_count
      from entities ent
      join event_entities ee on ee.entity_id = ent.id
      join events e on e.id = ee.event_id
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      where ent.source_id = $1
        and s.tenant_id = $2
        and e.deleted_at is null
        ${archiveSql}
      group by ent.id
      order by event_count desc, ent.type, ent.name
    `,
    [input.sourceId, input.tenantId]
  );
  return result.rows.map((row) => ({
    ...entityFromRow(row),
    description: row.description == null ? null : String(row.description),
    eventCount: Number(row.event_count ?? 0)
  }));
}

export async function updateEntity(input: {
  entityId: string;
  tenantId: string;
  type?: string;
  name?: string;
  description?: string | null;
}): Promise<EntityDetailRecord | null> {
  const current = await pool.query(
    `
      select ent.id, ent.source_id, ent.type, ent.name
      from entities ent
      join sources s on s.id = ent.source_id
      where ent.id = $1
        and s.tenant_id = $2
        and s.archived_at is null
    `,
    [input.entityId, input.tenantId]
  );
  const existing = current.rows[0];
  if (!existing) {
    return null;
  }
  const nextType = (input.type?.trim() || String(existing.type)).normalize("NFKC").toLowerCase();
  const nextName = (input.name?.trim() || String(existing.name)).normalize("NFKC").trim();
  const entityTypeId = (await getDefaultEntityType(nextType)) ?? await getAnyDefaultEntityType();
  const result = await pool.query(
    `
      update entities ent
      set
        entity_type_id = $3,
        type = $4,
        name = $5,
        normalized_name = $6,
        description = case when $7::boolean then $8 else ent.description end,
        metadata = ent.metadata || $9::jsonb,
        updated_at = now()
      from sources s
      where ent.source_id = s.id
        and ent.id = $1
        and s.tenant_id = $2
        and s.archived_at is null
      returning ent.id
    `,
    [
      input.entityId,
      input.tenantId,
      entityTypeId,
      nextType,
      nextName,
      normalizeEntityName(nextName),
      Object.prototype.hasOwnProperty.call(input, "description"),
      input.description ?? null,
      JSON.stringify({ editedVia: "webui", editedAt: new Date().toISOString() })
    ]
  );
  return result.rows[0] ? getEntityDetail({ entityId: String(result.rows[0].id), tenantId: input.tenantId }) : null;
}

export async function deleteEntity(input: {
  entityId: string;
  tenantId: string;
}): Promise<boolean> {
  const result = await pool.query(
    `
      delete from entities ent
      using sources s
      where ent.source_id = s.id
        and ent.id = $1
        and s.tenant_id = $2
      returning ent.id
    `,
    [input.entityId, input.tenantId]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function getKnowledgeAssetsByChunkIds(input: {
  chunkIds: string[];
  tenantId: string;
}): Promise<{
  chunks: Array<ChunkRecord & { document?: DocumentRecord | null }>;
  events: Array<EventRecord & { entities: EntityRecord[] }>;
  entities: EntityRecord[];
}> {
  const chunkIds = [...new Set(input.chunkIds)].filter(Boolean);
  if (chunkIds.length === 0) {
    return { chunks: [], events: [], entities: [] };
  }

  const chunksResult = await pool.query(
    `
      select
        c.id, c.source_id, c.document_id, c.heading, c.content, c.raw_content, c.rank,
        c.references, c.metadata, c.created_at, c.embedding::text as embedding_preview,
        d.id as document_id_for_detail,
        d.title as document_title,
        d.source_name as document_source_name,
        d.source_type as document_source_type,
        d.source_date as document_source_date,
        d.source_author as document_source_author,
        d.source_url as document_source_url,
        d.status as document_status,
        d.parse_status as document_parse_status,
        d.metadata as document_metadata,
        d.created_at as document_created_at,
        d.updated_at as document_updated_at,
        d.archived_at as document_archived_at
      from source_chunks c
      join documents d on d.id = c.document_id
      join sources s on s.id = c.source_id
      where c.id = any($1::uuid[])
        and s.tenant_id = $2
        and d.archived_at is null
      order by array_position($1::uuid[], c.id), c.rank
    `,
    [chunkIds, input.tenantId]
  );
  const chunks = chunksResult.rows.map((row) => ({
    ...chunkFromRow(row),
    document: row.document_id_for_detail == null
      ? null
      : documentFromRow({
          id: row.document_id_for_detail,
          source_id: row.source_id,
          title: row.document_title,
          source_name: row.document_source_name,
          source_type: row.document_source_type,
          source_date: row.document_source_date,
          source_author: row.document_source_author,
          source_url: row.document_source_url,
          status: row.document_status,
          parse_status: row.document_parse_status,
          metadata: row.document_metadata,
          created_at: row.document_created_at,
          updated_at: row.document_updated_at,
          archived_at: row.document_archived_at
        })
  }));

  const eventsResult = await pool.query(
    `
      select e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary,
             e.content, e.category, e.rank, e.title_embedding::text as title_embedding_preview,
             e.content_embedding::text as content_embedding_preview
      from events e
      join source_chunks c on c.id = e.chunk_id
      join documents d on d.id = e.document_id
      join sources s on s.id = e.source_id
      where e.chunk_id = any($1::uuid[])
        and s.tenant_id = $2
        and d.archived_at is null
        and e.deleted_at is null
      order by e.rank, e.id
    `,
    [chunkIds, input.tenantId]
  );
  const events = eventsResult.rows.map(eventFromRow);
  if (events.length === 0) {
    return { chunks, events: [], entities: [] };
  }

  const eventIds = events.map((event) => event.id);
  const entitiesResult = await pool.query(
    `
      select distinct ent.id, ent.source_id, ent.type, ent.name, ent.normalized_name,
             ent.description, ent.embedding::text as embedding_preview
      from event_entities ee
      join entities ent on ent.id = ee.entity_id
      where ee.event_id = any($1::uuid[])
      order by ent.type, ent.name
    `,
    [eventIds]
  );
  const entities = entitiesResult.rows.map(entityFromRow);
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const relationResult = await pool.query(
    `
      select event_id, entity_id
      from event_entities
      where event_id = any($1::uuid[])
      order by event_id
    `,
    [eventIds]
  );
  const entityIdsByEventId = new Map<string, string[]>();
  for (const row of relationResult.rows) {
    const eventId = String(row.event_id);
    const group = entityIdsByEventId.get(eventId) ?? [];
    group.push(String(row.entity_id));
    entityIdsByEventId.set(eventId, group);
  }

  return {
    chunks,
    events: events.map((event) => ({
      ...event,
      entities: (entityIdsByEventId.get(event.id) ?? [])
        .map((entityId) => entityById.get(entityId))
        .filter((entity): entity is EntityRecord => Boolean(entity))
    })),
    entities
  };
}

const KNOWLEDGE_ENTITY_PAGE_SIZE = 200;
const KNOWLEDGE_BUNDLE_ENTITY_BATCH = 200;

export type KnowledgeEntityRecord = EntityRecord & {
  description?: string | null;
  sourceName?: string | null;
  eventCount: number;
};

export type KnowledgeBundleRecord = {
  entities: KnowledgeEntityRecord[];
  events: Array<EventRecord & { document?: DocumentRecord | null }>;
};

const ATLAS_MATERIAL_ROLES = new Set(
  ["产品", "化学品", "化工原料", "化工品", "化工品原料", "化石燃料", "原料", "原料气", "联产品", "能源", "原材料",
    "材料", "中间体", "副产品", "副产物", "product", "chemical", "raw material", "feedstock", "fuel", "energy",
    "by-product", "material", "intermediate"].map(normalizeEntityName)
);

function atlasEntityGroupKey(entity: { id: string; name: string; type: string; sourceId: string }) {
  const name = normalizeEntityName(entity.name);
  const type = normalizeEntityName(entity.type);
  // Short or generic terms should stay in their own recorded type.
  const material = name.length >= 2 && !/^(其他|未知|产品|原料|材料|other|unknown)$/iu.test(name)
    && ATLAS_MATERIAL_ROLES.has(type);
  return JSON.stringify([entity.sourceId, name, material ? "material-role" : type || entity.id]);
}

// One event can contain several aliases, or the same name in multiple roles.
// Count once per topic and document. Keep the identifiers scoped to the caller.
export async function atlasTopicEvidence(input: {
  tenantId: string;
  projectId?: string;
  groups: string[][];
}) {
  if (!input.groups.length) return { documents: [], counts: [] };
  const result = await pool.query<{
    topic: number; document_id: string; title: string; project: string; events: number;
  }>(`
    with requested as (
      select ordinality::int - 1 as topic, jsonb_array_elements_text(ids)::uuid as entity_id
      from jsonb_array_elements($1::jsonb) with ordinality as groups(ids, ordinality)
    )
    select r.topic, d.id as document_id, d.title, s.name as project, count(distinct e.id)::int as events
    from requested r
    join entities ent on ent.id = r.entity_id
    join sources s on s.id = ent.source_id and s.tenant_id = $2 and s.archived_at is null
    join event_entities ee on ee.entity_id = ent.id
    join events e on e.id = ee.event_id and e.source_id = s.id and e.deleted_at is null
    join documents d on d.id = e.document_id and d.source_id = s.id and d.archived_at is null
    where ($3::uuid is null or s.id = $3)
    group by r.topic, d.id, s.id
  `, [JSON.stringify(input.groups), input.tenantId, input.projectId ?? null]);
  const documents = new Map<string, { id: string; title: string; project: string }>();
  const counts = result.rows.map(row => {
    documents.set(row.document_id, { id: row.document_id, title: row.title, project: row.project });
    return { topic: row.topic, documentId: row.document_id, events: row.events };
  });
  return { documents: [...documents.values()], counts };
}

export async function matchChainAtlasEntities(input: {
  compact?: boolean;
  names: string[];
  tenantId: string;
  projectId?: string;
}) {
  const names = [...new Set(input.names)];
  if (names.length === 0) return [];
  if (input.compact) {
    // One indexed probe per distinct spelling. Keep the original query
    // terms for per-node identity checks, including case-sensitive formulas.
    const terms = new Map<string, string[]>();
    for (const name of names) {
      for (const key of new Set([normalizeEntityName(name), name.toLowerCase()])) {
        if (!terms.has(key)) terms.set(key, []);
        terms.get(key)!.push(name);
      }
    }
    // The correlated existence check can stop at the first active event.
    // OFFSET 0 keeps the planner from scanning all event links for each batch.
    const matches = await pool.query<{ id: string; name: string; type: string; normalized_name: string }>(`
      select ent.id, ent.name, ent.type, ent.normalized_name
      from entities ent join sources s on s.id = ent.source_id
      where s.tenant_id = $2 and s.archived_at is null
        and ($3::uuid is null or ent.source_id = $3)
        and ent.normalized_name = any($1::text[])
        and exists (
          select 1 from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          where ee.entity_id = ent.id and e.deleted_at is null and d.archived_at is null
          limit 1 offset 0
        )
    `, [[...terms.keys()], input.tenantId, input.projectId ?? null]);
    return matches.rows.flatMap(({ id, name, type, normalized_name }) =>
      terms.get(normalized_name)!.map(term => ({ id, name, type, term })));
  }
  const result = await pool.query<{
    term: string;
    id: string;
    name: string;
    type: string;
    description: string | null;
    source_id: string;
    source_name: string;
  }>(
    `
      select requested.term, matched.*
      from unnest($1::text[], $2::text[]) as requested(term, normalized)
      cross join lateral (
        select
          ent.id,
          ent.name,
          ent.type,
          ent.description,
          s.id as source_id,
          s.name as source_name
        from entities ent
        join sources s on s.id = ent.source_id
        where ent.normalized_name in (requested.normalized, lower(requested.term))
          and s.tenant_id = $3 and s.archived_at is null
          and ($4::uuid is null or s.id = $4)
          and exists (
            select 1
            from event_entities ee
            join events e on e.id = ee.event_id
            join documents d on d.id = e.document_id
            where ee.entity_id = ent.id
              and e.deleted_at is null and d.archived_at is null
          )
        order by lower(s.name), ent.name, ent.id
      ) matched
    `,
    [
      names,
      names.map(normalizeEntityName),
      input.tenantId,
      input.projectId ?? null
    ]
  );
  return result.rows.map(row => ({
    term: row.term,
    id: row.id,
    name: row.name,
    type: row.type,
    description: row.description == null ? null : String(row.description),
    sourceId: row.source_id,
    sourceName: row.source_name,
    groupKey: atlasEntityGroupKey({ id: row.id, name: row.name, type: row.type, sourceId: row.source_id })
  }));
}

export async function getAtlasEntityKnowledgeBundle(input: {
  entityId: string;
  tenantId: string;
}): Promise<KnowledgeBundleRecord> {
  const result = await pool.query<{ id: string; name: string; type: string; source_id: string }>(
    `
      select ent.id, ent.name, ent.type, ent.source_id
      from entities anchor
      join sources s on s.id = anchor.source_id
      join entities ent on ent.source_id = anchor.source_id and ent.normalized_name = anchor.normalized_name
      where anchor.id = $1 and s.tenant_id = $2 and s.archived_at is null
        and exists (
          select 1
          from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          where ee.entity_id = ent.id and e.source_id = anchor.source_id
            and e.deleted_at is null and d.archived_at is null
        )
      order by ent.name, ent.type, ent.id
    `,
    [input.entityId, input.tenantId]
  );
  const matches = result.rows.map((row) => ({
    id: row.id, name: row.name, type: row.type, sourceId: row.source_id
  }));
  const anchor = matches.find((row) => row.id === input.entityId);
  if (!anchor) return { entities: [], events: [] };
  const key = atlasEntityGroupKey(anchor);
  return getEntitiesKnowledgeBundle({
    entityIds: matches.filter((row) => atlasEntityGroupKey(row) === key).map((row) => row.id),
    tenantId: input.tenantId
  });
}

async function listEntityIdsByIdentityPage(input: {
  terms: string[];
  tenantId: string;
  projectId?: string;
  includeArchived?: boolean;
  limit: number;
  offset: number;
}): Promise<{ ids: string[]; hasMore: boolean }> {
  const terms = [...new Set(input.terms.map((term) => term.trim()).filter(Boolean))];
  const normalized = [...new Set(terms.map(normalizeEntityName).filter(Boolean))];
  if (normalized.length === 0) {
    return { ids: [], hasMore: false };
  }
  const archiveSql = input.includeArchived ? "" : "and s.archived_at is null";
  // Candidate recall is exact name / normalized_name only — never description text.
  const result = await pool.query<{ id: string }>(
    `
      select ent.id
      from entities ent
      join sources s on s.id = ent.source_id
      where s.tenant_id = $1
        ${archiveSql}
        and ($2::uuid is null or s.id = $2)
        and (
          ent.normalized_name = any($3::text[])
          or lower(ent.name) = any($4::text[])
        )
        and exists (
          select 1
          from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          where ee.entity_id = ent.id
            and e.deleted_at is null
            ${input.includeArchived ? "" : "and d.archived_at is null"}
        )
      order by ent.name, ent.type, ent.id
      limit $5 offset $6
    `,
    [
      input.tenantId,
      input.projectId ?? null,
      normalized,
      terms.map((term) => term.toLowerCase()),
      input.limit + 1,
      input.offset
    ]
  );
  const hasMore = result.rows.length > input.limit;
  const ids = result.rows.slice(0, input.limit).map((row) => row.id);
  return { ids, hasMore };
}

async function fetchEntitiesKnowledgeBundlePage(input: {
  entityIds: string[];
  tenantId: string;
  includeArchived?: boolean;
}): Promise<KnowledgeBundleRecord> {
  const entityIds = [...new Set(input.entityIds.filter(Boolean))];
  if (entityIds.length === 0) {
    return { entities: [], events: [] };
  }
  const archiveEntitySql = input.includeArchived ? "" : "and s.archived_at is null";
  const archiveEventSql = input.includeArchived
    ? ""
    : "and s.archived_at is null and d.archived_at is null";
  const entitiesResult = await pool.query(
    `
      select
        ent.id,
        ent.source_id,
        ent.type,
        ent.name,
        ent.normalized_name,
        ent.description,
        s.name as source_name,
        (
          select count(distinct ee.event_id)::int
          from event_entities ee
          join events e on e.id = ee.event_id
          join documents d on d.id = e.document_id
          join sources es on es.id = e.source_id
          where ee.entity_id = ent.id
            and e.deleted_at is null
            and es.tenant_id = $2
            ${input.includeArchived ? "" : "and es.archived_at is null and d.archived_at is null"}
        ) as event_count
      from entities ent
      join sources s on s.id = ent.source_id
      where ent.id = any($1::uuid[])
        and s.tenant_id = $2
        ${archiveEntitySql}
      order by ent.name, ent.type, ent.id
    `,
    [entityIds, input.tenantId]
  );
  const eventsResult = await pool.query(
    `
      select
        e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.category, e.rank,
        d.id as document_id_for_detail,
        d.title as document_title,
        d.source_name as document_source_name,
        d.source_type as document_source_type,
        d.source_date as document_source_date,
        d.source_author as document_source_author,
        d.source_url as document_source_url,
        d.status as document_status,
        d.parse_status as document_parse_status,
        d.metadata as document_metadata,
        d.created_at as document_created_at,
        d.updated_at as document_updated_at,
        d.archived_at as document_archived_at
      from events e
      join sources s on s.id = e.source_id
      join documents d on d.id = e.document_id
      where e.id in (
          select distinct ee.event_id
          from event_entities ee
          where ee.entity_id = any($1::uuid[])
        )
        and s.tenant_id = $2
        and e.deleted_at is null
        ${archiveEventSql}
      order by e.rank, e.id
    `,
    [entityIds, input.tenantId]
  );
  return {
    entities: entitiesResult.rows.map((row) => ({
      ...entityFromRow(row),
      description: row.description == null ? null : String(row.description),
      sourceName: row.source_name == null ? null : String(row.source_name),
      eventCount: Number(row.event_count ?? 0)
    })),
    events: eventsResult.rows.map((row) => ({
      ...eventFromRow(row),
      document: row.document_id_for_detail == null
        ? null
        : documentFromRow({
            id: row.document_id_for_detail,
            source_id: row.source_id,
            title: row.document_title,
            source_name: row.document_source_name,
            source_type: row.document_source_type,
            source_date: row.document_source_date,
            source_author: row.document_source_author,
            source_url: row.document_source_url,
            status: row.document_status,
            parse_status: row.document_parse_status,
            metadata: row.document_metadata,
            created_at: row.document_created_at,
            updated_at: row.document_updated_at,
            archived_at: row.document_archived_at
          })
    }))
  };
}

function mergeKnowledgeBundleRecords(
  bundles: KnowledgeBundleRecord[]
): KnowledgeBundleRecord {
  const entities = new Map<string, KnowledgeEntityRecord>();
  const events = new Map<string, EventRecord & { document?: DocumentRecord | null }>();
  for (const bundle of bundles) {
    for (const entity of bundle.entities) {
      if (!entities.has(entity.id)) entities.set(entity.id, entity);
    }
    for (const event of bundle.events) {
      if (!events.has(event.id)) events.set(event.id, event);
    }
  }
  return {
    entities: [...entities.values()].sort(
      (left, right) =>
        left.name.localeCompare(right.name) ||
        left.type.localeCompare(right.type) ||
        left.id.localeCompare(right.id)
    ),
    events: [...events.values()].sort(
      (left, right) =>
        (left.rank ?? 0) - (right.rank ?? 0) || left.id.localeCompare(right.id)
    )
  };
}

export async function getEntitiesKnowledgeBundle(input: {
  entityIds: string[];
  tenantId: string;
  includeArchived?: boolean;
}): Promise<KnowledgeBundleRecord> {
  const entityIds = [...new Set(input.entityIds.filter(Boolean))];
  if (entityIds.length === 0) {
    return { entities: [], events: [] };
  }
  const bundles: KnowledgeBundleRecord[] = [];
  for (let offset = 0; offset < entityIds.length; offset += KNOWLEDGE_BUNDLE_ENTITY_BATCH) {
    const batch = entityIds.slice(offset, offset + KNOWLEDGE_BUNDLE_ENTITY_BATCH);
    bundles.push(
      await fetchEntitiesKnowledgeBundlePage({
        entityIds: batch,
        tenantId: input.tenantId,
        includeArchived: input.includeArchived
      })
    );
  }
  return mergeKnowledgeBundleRecords(bundles);
}

export async function getAtlasKnowledgeByNames(input: {
  names: string[];
  tenantId: string;
  projectId?: string;
}): Promise<KnowledgeBundleRecord> {
  const entityIds: string[] = [];
  for (let offset = 0; ; offset += KNOWLEDGE_ENTITY_PAGE_SIZE) {
    const page = await listEntityIdsByIdentityPage({
      terms: input.names,
      tenantId: input.tenantId,
      projectId: input.projectId,
      limit: KNOWLEDGE_ENTITY_PAGE_SIZE,
      offset
    });
    entityIds.push(...page.ids);
    if (!page.hasMore) break;
  }
  return getEntitiesKnowledgeBundle({ entityIds, tenantId: input.tenantId });
}

export async function getChemicalKnowledgeBundle(input: {
  terms: string[];
  cas?: string;
  chemicalName?: string;
  tenantId: string;
  projectId?: string;
  includeArchived?: boolean;
}): Promise<KnowledgeBundleRecord> {
  const chemical = resolveChemicalFromQuery({
    terms: input.terms,
    cas: input.cas,
    chemicalName: input.chemicalName
  });
  if (!chemical) {
    return { entities: [], events: [] };
  }

  // Only unambiguous identity terms are used for candidate recall.
  const confirmedTerms = chemicalIdentityTerms(chemical);
  const candidateIds: string[] = [];
  let offset = 0;
  for (;;) {
    const page = await listEntityIdsByIdentityPage({
      terms: confirmedTerms,
      tenantId: input.tenantId,
      projectId: input.projectId,
      includeArchived: input.includeArchived,
      limit: KNOWLEDGE_ENTITY_PAGE_SIZE,
      offset
    });
    candidateIds.push(...page.ids);
    if (!page.hasMore) break;
    offset += KNOWLEDGE_ENTITY_PAGE_SIZE;
  }
  if (candidateIds.length === 0) {
    return { entities: [], events: [] };
  }

  // Fetch entity metadata first, then re-confirm identity before loading events.
  const candidateBundle = await getEntitiesKnowledgeBundle({
    entityIds: candidateIds,
    tenantId: input.tenantId,
    includeArchived: input.includeArchived
  });
  const confirmedEntities = candidateBundle.entities.filter((entity) =>
    entityBelongsToChemical(entity, chemical)
  );
  if (confirmedEntities.length === 0) {
    return { entities: [], events: [] };
  }
  if (confirmedEntities.length === candidateBundle.entities.length) {
    return {
      entities: confirmedEntities,
      events: candidateBundle.events
    };
  }

  // Reload events strictly for confirmed entities so rejected candidates
  // (and any events only linked to them) cannot leak into the aggregate.
  return getEntitiesKnowledgeBundle({
    entityIds: confirmedEntities.map((entity) => entity.id),
    tenantId: input.tenantId,
    includeArchived: input.includeArchived
  });
}

export async function getEntityDetail(input: {
  entityId: string;
  tenantId: string;
  includeArchived?: boolean;
  eventLimit?: number;
}): Promise<EntityDetailRecord | null> {
  const archiveSql = input.includeArchived
    ? ""
    : "and s.archived_at is null and d.archived_at is null";
  const entityResult = await pool.query(
    `
      select
        ent.id,
        ent.source_id,
        ent.type,
        ent.name,
        ent.normalized_name,
        ent.description,
        ent.embedding::text as embedding_preview,
        count(distinct ee.event_id)::int as event_count,
        s.tenant_id,
        s.name as source_name,
        s.description as source_description,
        s.metadata as source_metadata,
        s.archived_at as source_archived_at,
        s.created_at as source_created_at,
        s.updated_at as source_updated_at
      from entities ent
      join sources s on s.id = ent.source_id
      join event_entities ee on ee.entity_id = ent.id
      join events e on e.id = ee.event_id
      join documents d on d.id = e.document_id
      where ent.id = $1
        and s.tenant_id = $2
        and e.deleted_at is null
        ${archiveSql}
      group by ent.id, s.id
    `,
    [input.entityId, input.tenantId]
  );
  const entityRow = entityResult.rows[0];
  if (!entityRow) {
    return null;
  }
  const eventsResult = await pool.query(
    `
      select
        e.id, e.source_id, e.document_id, e.chunk_id, e.title, e.summary, e.content, e.category, e.rank,
        d.id as document_id_for_detail,
        d.title as document_title,
        d.source_name as document_source_name,
        d.source_type as document_source_type,
        d.source_date as document_source_date,
        d.source_author as document_source_author,
        d.source_url as document_source_url,
        d.status as document_status,
        d.parse_status as document_parse_status,
        d.metadata as document_metadata,
        d.created_at as document_created_at,
        d.updated_at as document_updated_at,
        d.archived_at as document_archived_at
      from event_entities ee
      join events e on e.id = ee.event_id
      join sources s on s.id = e.source_id
      join documents d on d.id = e.document_id
      where ee.entity_id = $1
        and s.tenant_id = $2
        and e.deleted_at is null
        ${archiveSql}
      order by e.rank, e.id
      ${input.eventLimit === undefined ? "" : "limit $3::int"}
    `,
    input.eventLimit === undefined
      ? [input.entityId, input.tenantId]
      : [input.entityId, input.tenantId, input.eventLimit]
  );
  return {
    entity: {
      ...entityFromRow(entityRow),
      description: entityRow.description == null ? null : String(entityRow.description),
      eventCount: Number(entityRow.event_count ?? 0)
    },
    events: eventsResult.rows.map((row) => ({
      ...eventFromRow(row),
      document: row.document_id_for_detail == null
        ? null
        : documentFromRow({
            id: row.document_id_for_detail,
            source_id: row.source_id,
            title: row.document_title,
            source_name: row.document_source_name,
            source_type: row.document_source_type,
            source_date: row.document_source_date,
            source_author: row.document_source_author,
            source_url: row.document_source_url,
            status: row.document_status,
            parse_status: row.document_parse_status,
            metadata: row.document_metadata,
            created_at: row.document_created_at,
            updated_at: row.document_updated_at,
            archived_at: row.document_archived_at
          })
    })),
    source: sourceFromRow({
      id: entityRow.source_id,
      tenant_id: entityRow.tenant_id,
      name: entityRow.source_name,
      description: entityRow.source_description,
      metadata: entityRow.source_metadata,
      archived_at: entityRow.source_archived_at,
      created_at: entityRow.source_created_at,
      updated_at: entityRow.source_updated_at
    })
  };
}

async function softDeleteEventsAndPruneEntities(client: Queryable, eventIds: string[]): Promise<void> {
  const uniqueEventIds = [...new Set(eventIds)].filter(Boolean);
  if (uniqueEventIds.length === 0) {
    return;
  }
  const candidateEntities = await client.query(
    `
      select distinct entity_id
      from event_entities
      where event_id = any($1::uuid[])
    `,
    [uniqueEventIds]
  );
  const entityIds = candidateEntities.rows.map((row) => String(row.entity_id));
  await client.query(
    "delete from event_entities where event_id = any($1::uuid[])",
    [uniqueEventIds]
  );
  await client.query(
    "update events set deleted_at = coalesce(deleted_at, now()), updated_at = now() where id = any($1::uuid[])",
    [uniqueEventIds]
  );
  if (entityIds.length === 0) {
    return;
  }
  await client.query(
    `
      delete from entities ent
      where ent.id = any($1::uuid[])
        and not exists (
          select 1
          from event_entities ee
          join events e on e.id = ee.event_id
          where ee.entity_id = ent.id
            and e.deleted_at is null
        )
    `,
    [[...new Set(entityIds)]]
  );
}

export async function getAiProviderSettings(): Promise<AiProviderSettingsRecord | null> {
  const result = await pool.query("select * from ai_provider_settings where id = 'global'");
  return result.rows[0] ? aiProviderSettingsFromRow(result.rows[0]) : null;
}

export async function upsertAiProviderSettings(input: {
  embeddingBaseUrl: string;
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingApiKey?: string | null;
  preserveEmbeddingApiKey?: boolean;
  llmBaseUrl: string;
  llmModel: string;
  llmApiKey?: string | null;
  preserveLlmApiKey?: boolean;
  llmTimeoutMs: number;
  llmMaxRetries: number;
  metadata?: Record<string, unknown>;
}): Promise<AiProviderSettingsRecord> {
  const result = await pool.query(
    `
      insert into ai_provider_settings (
        id,
        embedding_base_url,
        embedding_model,
        embedding_dimensions,
        embedding_api_key,
        llm_base_url,
        llm_model,
        llm_api_key,
        llm_timeout_ms,
        llm_max_retries,
        metadata
      )
      values (
        'global',
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        $10::jsonb
      )
      on conflict (id) do update set
        embedding_base_url = excluded.embedding_base_url,
        embedding_model = excluded.embedding_model,
        embedding_dimensions = excluded.embedding_dimensions,
        embedding_api_key = case
          when $11::boolean and rtrim(ai_provider_settings.embedding_base_url, '/') = rtrim(excluded.embedding_base_url, '/')
            then ai_provider_settings.embedding_api_key
          else excluded.embedding_api_key
        end,
        llm_base_url = excluded.llm_base_url,
        llm_model = excluded.llm_model,
        llm_api_key = case
          when $12::boolean and rtrim(ai_provider_settings.llm_base_url, '/') = rtrim(excluded.llm_base_url, '/')
            then ai_provider_settings.llm_api_key
          else excluded.llm_api_key
        end,
        llm_timeout_ms = excluded.llm_timeout_ms,
        llm_max_retries = excluded.llm_max_retries,
        metadata = ai_provider_settings.metadata || excluded.metadata,
        updated_at = now()
      returning *
    `,
    [
      input.embeddingBaseUrl,
      input.embeddingModel,
      input.embeddingDimensions,
      input.embeddingApiKey ?? null,
      input.llmBaseUrl,
      input.llmModel,
      input.llmApiKey ?? null,
      input.llmTimeoutMs,
      input.llmMaxRetries,
      JSON.stringify(input.metadata ?? {}),
      input.preserveEmbeddingApiKey ?? false,
      input.preserveLlmApiKey ?? false
    ]
  );
  return aiProviderSettingsFromRow(result.rows[0]);
}

export async function createMcpSession(input: {
  tenantId: string;
  title: string;
  model?: string;
  sourceIds?: string[];
  metadata?: Record<string, unknown>;
}): Promise<McpSessionRecord> {
  const result = await pool.query(
    `
      insert into mcp_sessions (id, tenant_id, title, model, source_ids, metadata)
      values ($1, $2, $3, $4, $5::uuid[], $6::jsonb)
      returning *
    `,
    [
      randomUUID(),
      input.tenantId,
      input.title,
      input.model ?? null,
      input.sourceIds ?? [],
      JSON.stringify(input.metadata ?? {})
    ]
  );
  return mcpSessionFromRow(result.rows[0]);
}

export async function listMcpSessions(input: {
  tenantId: string;
  limit: number;
  sourceId?: string;
}): Promise<McpSessionRecord[]> {
  const params: unknown[] = [input.tenantId, input.limit];
  const sourceSql = input.sourceId ? "and source_ids @> $3::uuid[]" : "";
  if (input.sourceId) {
    params.push([input.sourceId]);
  }
  const result = await pool.query(
    `
      select *
      from mcp_sessions
      where tenant_id = $1 ${sourceSql}
      order by updated_at desc, id
      limit $2
    `,
    params
  );
  return result.rows.map(mcpSessionFromRow);
}

export async function getMcpSession(input: {
  sessionId: string;
  tenantId: string;
}): Promise<McpSessionRecord | null> {
  const result = await pool.query(
    "select * from mcp_sessions where id = $1 and tenant_id = $2",
    [input.sessionId, input.tenantId]
  );
  return result.rows[0] ? mcpSessionFromRow(result.rows[0]) : null;
}

export async function updateMcpSessionTitle(input: {
  sessionId: string;
  tenantId: string;
  title: string;
  metadata?: Record<string, unknown>;
}): Promise<McpSessionRecord | null> {
  const result = await pool.query(
    `
      update mcp_sessions
      set
        title = $3,
        metadata = metadata || $4::jsonb,
        updated_at = now()
      where id = $1 and tenant_id = $2
      returning *
    `,
    [
      input.sessionId,
      input.tenantId,
      input.title.trim(),
      JSON.stringify(input.metadata ?? {})
    ]
  );
  return result.rows[0] ? mcpSessionFromRow(result.rows[0]) : null;
}

export async function updateMcpSessionMetadata(input: {
  sessionId: string;
  tenantId: string;
  metadata: Record<string, unknown>;
}): Promise<McpSessionRecord | null> {
  const result = await pool.query(
    `
      update mcp_sessions
      set
        metadata = metadata || $3::jsonb,
        updated_at = now()
      where id = $1 and tenant_id = $2
      returning *
    `,
    [
      input.sessionId,
      input.tenantId,
      JSON.stringify(input.metadata)
    ]
  );
  return result.rows[0] ? mcpSessionFromRow(result.rows[0]) : null;
}

export async function clearMcpSession(input: {
  sessionId: string;
  tenantId: string;
}): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const sessionResult = await client.query(
      "select id from mcp_sessions where id = $1 and tenant_id = $2 for update",
      [input.sessionId, input.tenantId]
    );
    if (!sessionResult.rows[0]) {
      await client.query("rollback");
      return false;
    }
    await client.query("delete from mcp_tool_calls where session_id = $1", [input.sessionId]);
    await client.query("delete from mcp_messages where session_id = $1", [input.sessionId]);
    await client.query(
      "update mcp_sessions set updated_at = now() where id = $1",
      [input.sessionId]
    );
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteMcpSession(input: {
  sessionId: string;
  tenantId: string;
}): Promise<boolean> {
  const result = await pool.query(
    "delete from mcp_sessions where id = $1 and tenant_id = $2",
    [input.sessionId, input.tenantId]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function addMcpMessage(input: {
  sessionId: string;
  id?: string;
  role: McpMessageRole;
  content: string;
  metadata?: Record<string, unknown>;
}): Promise<McpMessageRecord> {
  const result = await pool.query(
    `
      insert into mcp_messages (id, session_id, role, content, metadata)
      values ($1, $2, $3, $4, $5::jsonb)
      on conflict (id) do nothing
      returning *
    `,
    [input.id ?? randomUUID(), input.sessionId, input.role, input.content, JSON.stringify(input.metadata ?? {})]
  );
  if (!result.rows[0]) {
    const existing = await pool.query(
      "select * from mcp_messages where id = $1 and session_id = $2 and role = $3 and content = $4",
      [input.id, input.sessionId, input.role, input.content]
    );
    if (!existing.rows[0]) throw new Error("会话轮次标识和已存储的消息不匹配");
    return mcpMessageFromRow(existing.rows[0]);
  }
  await touchMcpSession(input.sessionId);
  return mcpMessageFromRow(result.rows[0]);
}

export async function replaceIncompleteMcpAnswer(input: {
  id: string;
  sessionId: string;
  userMessageId: string;
  content: string;
  metadata: Record<string, unknown>;
}): Promise<McpMessageRecord> {
  const result = await pool.query(
    `update mcp_messages
     set content = $4, metadata = $5::jsonb
     where id = $1 and session_id = $2 and role = 'assistant'
       and metadata->>'userMessageId' = $3 and metadata->>'generationIncomplete' = 'true'
     returning *`,
    [input.id, input.sessionId, input.userMessageId, input.content, JSON.stringify(input.metadata)]
  );
  if (!result.rows[0]) throw new Error("原回答已更新，请重新加载会话");
  await touchMcpSession(input.sessionId);
  return mcpMessageFromRow(result.rows[0]);
}

export async function addMcpToolCall(input: {
  sessionId: string;
  messageId?: string | null;
  toolName: string;
  arguments: Record<string, unknown>;
  result?: unknown;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  durationMs?: number | null;
  error?: string | null;
}): Promise<McpToolCallRecord> {
  const queryResult = await pool.query(
    `
      insert into mcp_tool_calls (
        id, session_id, message_id, tool_name, arguments, result, status, duration_ms, error
      )
      values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
      returning *
    `,
    [
      randomUUID(),
      input.sessionId,
      input.messageId ?? null,
      input.toolName,
      JSON.stringify(input.arguments),
      JSON.stringify(input.result ?? null),
      input.status,
      input.durationMs ?? null,
      input.error ?? null
    ]
  );
  await touchMcpSession(input.sessionId);
  return mcpToolCallFromRow(queryResult.rows[0]);
}

export async function getMcpSessionDetail(input: {
  sessionId: string;
  tenantId: string;
}): Promise<{
  session: McpSessionRecord;
  messages: McpMessageRecord[];
  toolCalls: McpToolCallRecord[];
} | null> {
  const session = await getMcpSession(input);
  if (!session) {
    return null;
  }
  const [messagesResult, callsResult] = await Promise.all([
    pool.query(
      "select * from mcp_messages where session_id = $1 order by created_at, id",
      [input.sessionId]
    ),
    pool.query(
      "select * from mcp_tool_calls where session_id = $1 order by created_at, id",
      [input.sessionId]
    )
  ]);
  return {
    session,
    messages: messagesResult.rows.map(mcpMessageFromRow),
    toolCalls: callsResult.rows.map(mcpToolCallFromRow)
  };
}

async function touchMcpSession(sessionId: string): Promise<void> {
  await pool.query(
    "update mcp_sessions set updated_at = now() where id = $1",
    [sessionId]
  );
}
