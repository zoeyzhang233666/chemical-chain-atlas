-- Cascades run one lookup per deleted event and per deleted chunk.
-- The existing (source_id, chunk_id) index cannot serve a chunk_id lookup.
create index if not exists events_parent_id_idx on events (parent_id) where parent_id is not null;
create index if not exists events_chunk_id_idx on events (chunk_id) where chunk_id is not null;
create index if not exists source_chunks_document_id_idx on source_chunks (document_id);
create index if not exists entity_types_document_id_idx on entity_types (document_id);
create index if not exists entity_types_source_id_idx on entity_types (source_id);
create index if not exists entities_entity_type_id_idx on entities (entity_type_id);
create index if not exists mcp_tool_calls_message_id_idx on mcp_tool_calls (message_id);

-- Atlas lookups know a normalized name, but not necessarily a project or type.
create index if not exists entities_name_source_idx on entities (normalized_name, source_id);

-- Legacy imports could keep width, case, invisible spaces or dash variants.
-- Use exact indexed keys, then verify candidates with normalizeEntityName in JS.
create or replace function atlas_import_key(value text) returns text
language sql immutable strict parallel safe as $$
  select translate(regexp_replace(lower(normalize(value, NFKC)),
    '[[:space:]​‌‍﻿]+', '', 'g'), '‐‑‒–—−﹣、﹑·•・', '-------,,···')
$$;
create index if not exists entities_legacy_key_idx
  on entities (source_id, lower(type), atlas_import_key(normalized_name))
  where normalized_name <> atlas_import_key(normalized_name) or type <> lower(type);
