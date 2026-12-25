-- Model-specific manual indexes stay separate from legacy vectors without provenance.
create table if not exists atlas_vector_engines (
 engine text primary key check(engine ~ '^[a-f0-9]{64}$'),
 model text not null check(length(model) between 1 and 160),
 revision text not null check(length(revision) between 1 and 64),
 probe_embedding vector not null check(vector_dims(probe_embedding) between 1 and 8192)
);
create table if not exists atlas_chunk_vectors (
 chunk uuid not null references source_chunks(id) on delete cascade,
 engine text not null references atlas_vector_engines(engine),
 digest text not null check(digest ~ '^[a-f0-9]{32}$'),
 embedding vector not null check(vector_dims(embedding) between 1 and 8192),
 updated timestamptz not null default now(),
 primary key(chunk,engine,digest)
);
create index if not exists atlas_vector_engine on atlas_chunk_vectors(engine,chunk);
create index if not exists atlas_source_cursor on source_chunks(source_id,id);
