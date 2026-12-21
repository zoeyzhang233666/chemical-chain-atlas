import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import type { PoolClient } from "pg";
import { config } from "../config/env.js";
import { pool } from "../db/pool.js";
import { deleteDocument, getSource, lockProjectGraph, normalizeEntityName } from "../db/repositories.js";
import type { ManualKnowledgeDocument, ManualKnowledgeEntity, ManualKnowledgeEvent } from "../ingestion/manual-import.js";
import { logger } from "../observability/logger.js";
import type { IngestDocumentResult, IngestProgressUpdate } from "../types.js";

const DEFAULT_CHUNK_BATCH_SIZE = 96;
const MAX_CHUNK_BATCH_SIZE = 200;

type ManualIngestProgress = (update: IngestProgressUpdate) => void;
type PreparedEvent = Omit<ManualKnowledgeEvent, "entities"> & {
  id: string;
  rank: number;
  chunk_id: string | null;
  section_id: string | null;
  chunk_key: string | null;
  entities: ManualKnowledgeEntity[];
};

type PreparedChunk = {
  epub?:unknown;
  id: string;
  section_id: string;
  key: string;
  rank: number;
  order_index: number;
  heading: string;
  content: string;
};

type ImportEntity = {
  id: string;
  type: string;
  name: string;
  normalized_name: string;
  legacy_name: string;
  description: string;
};

type OrderOffsets = { chunkRank: number; eventRank: number; sectionOrder: number };
type PreparedRelation = { id: string; event_id: string; entity_id: string; description: string };

export class ManualIngestionService {
  async ingest(
    input: {
      sourceId: string;
      document: ManualKnowledgeDocument;
      fileName?: string;
      format: string;
      appendToDocumentId?: string;
    },
    tenantId = config.DEFAULT_TENANT_ID,
    onProgress?: ManualIngestProgress
  ): Promise<IngestDocumentResult> {
    const traceId = randomUUID();
    const documentId = input.appendToDocumentId ?? randomUUID();
    const { document, sourceId } = input;
    const source = await getSource(sourceId, tenantId);
    if (!source || source.archivedAt) throw new Error("导入数据必须先选择未归档项目");

    const orphans = document.eventsWithoutChunk ?? [];
    const totalChunks = document.chunks.length;
    const totalItems = totalChunks + orphans.length;
    let insertedChunks = 0;
    let insertedEvents = 0;
    let documentCreated = false;

    const report = (update: IngestProgressUpdate) => onProgress?.({
      totalChunks,
      currentChunk: insertedChunks,
      chunkCount: insertedChunks,
      eventCount: insertedEvents,
      ...update
    });
    report({
      stage: "PARSING",
      message: `准备导入「${document.title}」`,
      progress: 2
    });

    const documentContent = document.content
      ?? document.chunks.map((chunk) => `## ${chunk.heading}\n\n${chunk.content}`).join("\n\n");
    const configuredBatchSize = Number(process.env.STRUCTURED_IMPORT_CHUNK_BATCH_SIZE);
    const batchSize = Number.isFinite(configuredBatchSize) && configuredBatchSize >= 1
      ? Math.min(Math.floor(configuredBatchSize), MAX_CHUNK_BATCH_SIZE)
      : DEFAULT_CHUNK_BATCH_SIZE;

    async function transaction<T>(write: (client: PoolClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await lockProjectGraph(client, sourceId);
        const result = await write(client);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    }

    async function writeDocument(offsets: OrderOffsets, appendClient?: PoolClient) {
      let eventRank = offsets.eventRank;
      const prepareEvent = (
        event: ManualKnowledgeEvent,
        chunk: PreparedChunk | null
      ): PreparedEvent => ({
        ...event,
        id: randomUUID(),
        rank: eventRank++,
        chunk_id: chunk?.id ?? null,
        section_id: chunk?.section_id ?? null,
        chunk_key: chunk?.key ?? null
      });

      async function writeBatch(chunks: PreparedChunk[], events: PreparedEvent[], processed: number) {
        const write = (client: PoolClient) => writeManualBatch(client, sourceId, documentId, chunks, events);
        if (appendClient) await write(appendClient);
        else await transaction(write);
        insertedChunks += chunks.length;
        insertedEvents += events.length;
        report({
          stage: "WRITING_GRAPH",
          message: `已写入 ${insertedChunks}/${totalChunks} 个切片 · ${insertedEvents} 条事件`,
          progress: 10 + Math.min(1, processed / Math.max(1, totalItems)) * 89
        });
        await setImmediate();
      }

      for (let offset = 0; offset < totalChunks; offset += batchSize) {
        const chunks: PreparedChunk[] = [];
        const events: PreparedEvent[] = [];
        for (const [index, entry] of document.chunks.slice(offset, offset + batchSize).entries()) {
          const chunk = {
            id: randomUUID(),
            section_id: randomUUID(),
            key: entry.key, epub: entry.epub,
            rank: offsets.chunkRank + offset + index,
            order_index: offsets.sectionOrder + (offset + index) * 1000,
            heading: entry.heading,
            content: entry.content
          };
          chunks.push(chunk);
          for (const event of entry.events) events.push(prepareEvent(event, chunk));
        }
        await writeBatch(chunks, events, offset + chunks.length);
      }
      for (let offset = 0; offset < orphans.length; offset += batchSize) {
        const events = orphans.slice(offset, offset + batchSize).map((event) => prepareEvent(event, null));
        await writeBatch([], events, totalChunks + offset + events.length);
      }
    }

    try {
      if (input.appendToDocumentId) {
        await transaction(async (client) => {
          const target = await client.query(
            `select id from documents where id = $1 and source_id = $2
              and archived_at is null and status <> 'PROCESSING' for no key update`,
            [documentId, sourceId]
          );
          if (!target.rows.length) throw new Error("追加目标必须是当前项目中未归档且已处理的文档");
          const { rows: [offsets] } = await client.query<OrderOffsets>(`
            select
              coalesce((select max(rank) + 1 from source_chunks where document_id = $1), 0) as "chunkRank",
              coalesce((select max(rank) + 1 from events where document_id = $1), 0) as "eventRank",
              coalesce((select max(order_index) + 1000 from document_sections where document_id = $1), 0) as "sectionOrder"
          `, [documentId]);
          await writeDocument(offsets, client);
          await client.query(`
            update documents
            set content = concat_ws(E'\\n\\n', nullif(content, ''), nullif($2::text, '')), updated_at = now()
            where id = $1
          `, [documentId, documentContent]);
        });
      } else {
        await pool.query(`
          insert into documents (
            id, source_id, title, content, status, parse_status,
            source_name, source_type, source_date, source_author, source_url, metadata
          )
          values ($1, $2, $3, $4, 'PROCESSING', 'PROCESSING', $5, $6, $7, $8, $9, $10::jsonb)
        `, [
          documentId,
          sourceId,
          document.title,
          documentContent,
          document.source?.name ?? null,
          document.source?.type ?? null,
          document.source?.date ?? null,
          document.source?.author ?? null,
          document.source?.url ?? null,
          { traceId, fileName: input.fileName ?? null, importedVia: "manual-structured", importFormat: input.format,
            embeddingMode: "disabled", source: document.source ?? null }
        ]);
        documentCreated = true;
        await writeDocument({ chunkRank: 0, eventRank: 0, sectionOrder: 0 });
        await pool.query(`
          update documents set status = 'COMPLETED', parse_status = 'COMPLETED', updated_at = now()
          where id = $1
        `, [documentId]);
      }

      if (process.env.SAG_DESKTOP_MCP_PROFILE) {
        try {
          const {serial}=await import("../library/books.js");
          const {remap}=await import("../library/anchors.js");
          await serial(()=>remap(undefined,documentId));
        } catch (error) { logger.warn({error}, "Original book indexing deferred"); }
      }
      report({
        stage: "COMPLETED",
        message: `导入完成：${insertedChunks} 个切片，${insertedEvents} 条事件`,
        progress: 100
      });
      return { sourceId, documentId, chunkCount: insertedChunks, eventCount: insertedEvents, taskId: randomUUID(), traceId };
    } catch (error) {
      if (documentCreated) {
        try {
          await deleteDocument({ documentId, tenantId });
        } catch (cleanupError) {
          logger.warn({ cleanupError, documentId, traceId }, "failed to clean up failed structured import document");
        }
      }
      throw error;
    }
  }
}

async function writeManualBatch(
  client: PoolClient,
  sourceId: string,
  documentId: string,
  chunks: PreparedChunk[],
  events: PreparedEvent[]
) {
  if (chunks.length > 0) {
    const rows = JSON.stringify(chunks);
    await client.query(`
      insert into document_sections (id, document_id, order_index, type, heading, content, raw_content, metadata)
      select section_id, $1, order_index, 'TEXT', heading, content, content, '{"importedVia":"manual-structured"}'::jsonb
      from jsonb_to_recordset($2::jsonb) as item(section_id uuid, order_index int, heading text, content text)
    `, [documentId, rows]);
    await client.query(`
      insert into source_chunks (id, source_id, document_id, source_type, external_source_id,
        heading, content, raw_content, rank, "references", metadata)
      select id, $1, $2, 'ARTICLE', $2::uuid::text, heading, content, content, rank, array[section_id],
        jsonb_build_object('importedVia', 'manual-structured', 'embeddingMode', 'disabled', 'manualChunkKey', key) || case when jsonb_typeof(epub)='object' then jsonb_build_object('epub',epub) else '{}'::jsonb end
      from jsonb_to_recordset($3::jsonb) as item(id uuid, section_id uuid, key text, rank int, heading text, content text,epub jsonb)
    `, [sourceId, documentId, rows]);
  }

  if (events.length === 0) return;
  const eventRows = events.map(({ id, chunk_id, section_id, rank, chunk_key, title, summary, content, category, keywords }) =>
    ({ id, chunk_id, section_id, rank, chunk_key, title, summary, content, category, keywords }));
  await client.query(`
    insert into events (id, source_id, document_id, chunk_id, source_type, external_source_id,
      rank, title, summary, content, category, keywords, priority, status, "references", metadata)
    select id, $1, $2, chunk_id, 'ARTICLE', $2::uuid::text, rank, title, summary, content, category, keywords,
      'UNKNOWN', 'COMPLETED', case when section_id is null then '{}'::uuid[] else array[section_id] end,
      jsonb_strip_nulls(jsonb_build_object('importedVia', 'manual-structured', 'manualChunkKey', chunk_key))
    from jsonb_to_recordset($3::jsonb) as item(id uuid, chunk_id uuid, section_id uuid, rank int,
      chunk_key text, title text, summary text, content text, category text, keywords text[])
  `, [sourceId, documentId, JSON.stringify(eventRows)]);

  const entities = new Map<string, ImportEntity>();
  const links: PreparedRelation[] = [];
  for (const event of events) {
    for (const entity of event.entities) {
      const type = entity.type.normalize("NFKC").trim().toLowerCase();
      const name = entity.name.trim();
      const normalized = normalizeEntityName(name);
      const key = JSON.stringify([type, normalized]);
      let entry = entities.get(key);
      if (!entry) {
        entry = { id: randomUUID(), type, name, normalized_name: normalized, legacy_name: name.toLowerCase(), description: entity.description };
        entities.set(key, entry);
      } else {
        if (name.length > entry.name.length) entry.name = name;
        entry.description ||= entity.description;
      }
      links.push({
        id: randomUUID(), event_id: event.id, entity_id: entry.id, description: entity.relation || entity.description
      });
    }
  }
  if (!links.length) return;
  const savedIds = await saveManualEntities(client, sourceId, [...entities.values()]);
  const resolvedLinks = new Map<string, PreparedRelation>();
  for (const link of links) {
    const entityId = savedIds.get(link.entity_id);
    if (!entityId) throw new Error("结构化导入未能解析实体关联");
    resolvedLinks.set(`${link.event_id}:${entityId}`, { ...link, entity_id: entityId });
  }

  await client.query(`
    insert into event_entities (id, event_id, entity_id, weight, description, metadata)
    select id, event_id, entity_id, 1.0, description, '{"importedVia":"manual-structured"}'::jsonb
    from jsonb_to_recordset($1::jsonb) as item(id uuid, event_id uuid, entity_id uuid, description text)
    on conflict (event_id, entity_id) do update set
      description = excluded.description,
      metadata = event_entities.metadata || excluded.metadata
  `, [JSON.stringify([...resolvedLinks.values()])]);
}

async function saveManualEntities(client: PoolClient, sourceId: string, entries: ImportEntity[]) {
  const incomingRows = JSON.stringify(entries);
  const { rows: candidates } = await client.query<{
    input_id: string; id: string; name: string; normalized_name: string;
  }>(`
    with incoming as (
      select * from jsonb_to_recordset($2::jsonb)
        as item(id uuid, type text, normalized_name text, legacy_name text)
    )
    select i.id as input_id, matched.id, matched.name, matched.normalized_name
    from incoming i
    cross join lateral (
      select e.id, e.name, e.normalized_name, e.created_at, 0 as priority
      from entities e where e.source_id = $1 and e.type = i.type
        and e.normalized_name = i.normalized_name
      union all
      select e.id, e.name, e.normalized_name, e.created_at, 1 as priority
      from entities e where e.source_id = $1 and lower(e.type) = i.type
        and (e.normalized_name <> atlas_import_key(e.normalized_name) or e.type <> lower(e.type))
        and atlas_import_key(e.normalized_name) in (i.normalized_name, atlas_import_key(i.legacy_name))
    ) matched
    order by matched.priority, matched.created_at, matched.id
  `, [sourceId, incomingRows]);

  const byInputId = new Map(entries.map((entry) => [entry.id, entry]));
  const savedIds = new Map<string, string>();
  for (const candidate of candidates) {
    const normalized = byInputId.get(candidate.input_id)?.normalized_name;
    if (!savedIds.has(candidate.input_id) && (normalizeEntityName(candidate.name) === normalized
        || normalizeEntityName(candidate.normalized_name) === normalized)) {
      savedIds.set(candidate.input_id, candidate.id);
    }
  }

  const updates = new Map<string, { id: string; name: string; description: string }>();
  const created: ImportEntity[] = [];
  for (const entry of entries) {
    const id = savedIds.get(entry.id);
    if (!id) {
      created.push({ ...entry, name: entry.name.normalize("NFKC") });
      continue;
    }
    const existing = updates.get(id);
    if (existing) {
      if (entry.name.length > existing.name.length) existing.name = entry.name;
      existing.description ||= entry.description;
    } else {
      updates.set(id, { id, name: entry.name, description: entry.description });
    }
  }

  if (updates.size > 0) {
    await client.query(`
      update entities as stored
      set name = case when length(stored.name) >= length(incoming.name) then stored.name else incoming.name end,
        description = coalesce(nullif(stored.description, ''), incoming.description), updated_at = now()
      from jsonb_to_recordset($1::jsonb) as incoming(id uuid, name text, description text)
      where stored.id = incoming.id and (length(stored.name) < length(incoming.name)
        or (coalesce(stored.description, '') = '' and incoming.description <> ''))
    `, [JSON.stringify([...updates.values()])]);
  }

  if (created.length > 0) {
    const { rows } = await client.query<{ id: string; type: string; normalized_name: string }>(`
      with default_type as (
        select id from entity_types where is_active = true
        order by (type = 'subject') desc, is_default desc limit 1
      ), active_types as (
        select distinct on (type) id, type from entity_types where is_active = true
        order by type, is_default desc
      )
      insert into entities (id, source_id, entity_type_id, type, name, normalized_name, description)
      select incoming.id, $1, coalesce(active_types.id, (select id from default_type)),
        incoming.type, incoming.name, incoming.normalized_name, incoming.description
      from jsonb_to_recordset($2::jsonb) as incoming(id uuid, type text, name text, normalized_name text, description text)
      left join active_types on active_types.type = incoming.type
      on conflict (source_id, type, normalized_name) do update set
        name = case when length(entities.name) >= length(excluded.name) then entities.name else excluded.name end,
        description = coalesce(nullif(entities.description, ''), excluded.description), updated_at = now()
      returning id, type, normalized_name
    `, [sourceId, JSON.stringify(created)]);
    const stored = new Map(rows.map((row) => [JSON.stringify([row.type, row.normalized_name]), row.id]));
    for (const entry of created) {
      const id = stored.get(JSON.stringify([entry.type, entry.normalized_name]));
      if (id) savedIds.set(entry.id, id);
    }
  }
  return savedIds;
}

export const manualIngestionService = new ManualIngestionService();
