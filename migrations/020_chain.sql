create table if not exists atlas_web_routes(
 id text primary key, focus text not null, inputs text[] not null, product text not null, process text not null, role text not null,
 note text not null, web jsonb not null, status text not null check(status in ('pending','accepted','withdrawn')),
 created timestamptz not null default now(), updated timestamptz not null default now());
create index if not exists atlas_web_focus on atlas_web_routes(focus,status);
create table if not exists atlas_saved_chains(
 focus text primary key, version text not null, data jsonb not null, updated timestamptz not null default now());
create index if not exists atlas_entity_name on entities(name) where length(name)<=160;
create index if not exists atlas_event_title on events(md5(title)) where deleted_at is null;
