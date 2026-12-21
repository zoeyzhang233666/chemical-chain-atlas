-- Independent book corpus. Only evidence links reference existing SAG rows.
create table if not exists atlas_books(
  id text primary key check(id ~ '^[a-f0-9]{64}$'), title text not null, author text not null,
  original text not null, bytes bigint not null, chapters int not null, images int not null, toc jsonb not null,
  added timestamptz not null default now(), parser int not null default 1
);
create table if not exists atlas_chapters(
  book text not null references atlas_books on delete cascade, seq int not null, href text not null,
  title text not null, body text not null, tree jsonb not null, terms text[] not null,
  primary key(book,seq)
);
create index if not exists atlas_chapters_terms on atlas_chapters using gin(terms);
create table if not exists atlas_book_docs(
  doc uuid primary key references documents on delete cascade, book text references atlas_books on delete cascade,
  kind text not null, updated timestamptz not null default now()
);
create table if not exists atlas_anchors(
  chunk uuid primary key references source_chunks on delete cascade, book text not null,
  seq int not null, lo int not null, hi int not null, method text not null, digest text not null,
  foreign key(book,seq) references atlas_chapters on delete cascade, check(hi>lo and lo>=0)
);
create index if not exists atlas_anchor_book on atlas_anchors(book,seq);
create table if not exists atlas_skipped(chunk uuid primary key references source_chunks on delete cascade);
create table if not exists atlas_route_claims(
  id text primary key, event uuid not null references events on delete cascade, feed text not null, product text not null,
  role text not null, process text not null, status text not null default 'candidate', digest text not null
);
create index if not exists atlas_claim_event on atlas_route_claims(event);
create index if not exists atlas_claim_feed on atlas_route_claims(feed,status);
create index if not exists atlas_claim_product on atlas_route_claims(product,status);
create table if not exists atlas_library_state(key text primary key, value text);
