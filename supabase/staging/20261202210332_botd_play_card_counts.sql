-- Compact card metadata calculated from the same working JSON the editor opens.
create or replace function public.botd_card_counts_from_json(doc jsonb)
returns jsonb
language sql immutable security invoker set search_path = ''
as $$
  with options as (
    select value as opt
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(doc->'variations') = 'array'
        then case when pg_catalog.jsonb_array_length(doc->'variations') > 0
          then doc->'variations' else pg_catalog.jsonb_build_array(doc) end
        else pg_catalog.jsonb_build_array(doc)
      end
    )
  ), counts as (
    select greatest(1, case
      when pg_catalog.jsonb_typeof(opt#>'{timeline,puckTakes}') = 'array'
        then pg_catalog.jsonb_array_length(opt#>'{timeline,puckTakes}')
      when pg_catalog.jsonb_typeof(opt->'puckTakes') = 'array'
        then pg_catalog.jsonb_array_length(opt->'puckTakes')
      else 1 end) as routes
    from options
  )
  select pg_catalog.jsonb_build_object('options',count(*),'routes_min',min(routes),'routes_max',max(routes)) from counts;
$$;
revoke all on function public.botd_card_counts_from_json(jsonb) from public, anon;
grant execute on function public.botd_card_counts_from_json(jsonb) to authenticated, service_role;
alter table public.botd_plays add column card_counts jsonb generated always as (public.botd_card_counts_from_json(content)) stored;
comment on column public.botd_plays.card_counts is 'Derived counts of options and min/max puck route choices per option for the current working play.';
notify pgrst, 'reload schema';