-- 0.1.19 was distributed locally. New installations have no ledger.
-- Disconnect all automatic maintenance. Preserve historical receipts in place.
do $$
declare tbl text;
begin
  if exists (select 1 from schema_migrations where name='017_platform_ledger.sql') then
    drop trigger if exists platform_document on documents;
    foreach tbl in array array['events','source_chunks','event_entities'] loop
      execute format('drop trigger if exists platform_insert on %I',tbl);
      execute format('drop trigger if exists platform_delete on %I',tbl);
      execute format('drop trigger if exists platform_move on %I',tbl);
    end loop;
    foreach tbl in array array['events','source_chunks','event_entities','entities'] loop
      execute format('drop trigger if exists platform_update on %I',tbl);
    end loop;
    drop trigger if exists platform_version on platform_editions;
    drop function if exists platform_track_edition();
    drop function if exists platform_document_dirty();
    drop function if exists platform_graph_dirty();
    drop function if exists platform_refresh(uuid[]);
    drop function if exists platform_sha(text);
  end if;
end $$;
