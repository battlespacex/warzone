-- Synthetic fixture. Run only on an isolated copy of the status feed schema
-- after installing supabase-status-feed-identity-migration.sql twice.
begin;
set local role service_role;

do $$
declare
  token text := gen_random_uuid()::text;
  url_a text := 'https://example.test/status/' || token || '/a';
  url_b text := 'https://example.test/status/' || token || '/b';
  guid_a text := token || '-a';
  guid_b text := token || '-b';
  at_time timestamptz := now();
  base jsonb := jsonb_build_object(
    'source_id', 'fixture', 'source_name', 'Fixture', 'title', 'Synthetic status fixture',
    'is_status_relevant', true, 'published_at', at_time - interval '1 hour', 'fetched_at', at_time
  );
  a jsonb := base || jsonb_build_object('guid', guid_a, 'url', url_a);
  b jsonb := base || jsonb_build_object('guid', guid_b, 'url', url_b);
  result jsonb;
  original_id uuid;
begin
  result := public.stratops_write_status_feed(jsonb_build_array(a, b));
  if result <> '{"inserted":2}' then raise exception 'Initial write: %', result; end if;
  select id into strict original_id from public.status_feed_items where guid = guid_a;

  result := public.stratops_write_status_feed(jsonb_build_array(
    a || jsonb_build_object('guid', token || '-alias', 'title', 'Updated fixture'),
    a || jsonb_build_object('url', url_a || '/different'),
    a || jsonb_build_object('guid', guid_b),
    a || jsonb_build_object('fetched_at', 'invalid timestamp'),
    base || jsonb_build_object('url', url_a || '/url-only'),
    base || jsonb_build_object('guid', token || '-guid-only'),
    base
  ));
  if result <> '{"updated":1,"identity_conflict":2,"failed:22007":1,"inserted":2,"invalid":1}'
    then raise exception 'Mixed batch: %', result; end if;
  if not exists (select from public.status_feed_items where id = original_id and guid = guid_a and url = url_a and title = 'Updated fixture')
    then raise exception 'Original article identity not preserved'; end if;
  if not exists (select from public.status_feed_items where guid = guid_b and url = url_b and title = 'Synthetic status fixture')
    then raise exception 'Different article changed'; end if;

  result := public.stratops_write_status_feed(jsonb_build_array(
    a || jsonb_build_object('is_status_relevant', false),
    b || jsonb_build_object('fetched_at', at_time - interval '1 second'),
    a || jsonb_build_object('is_status_relevant', false, 'fetched_at', at_time + interval '1 second'),
    base || jsonb_build_object('guid', token || '-rejected', 'is_status_relevant', false)
  ));
  if result <> '{"unchanged":2,"older":1,"marked_irrelevant":1}'
    then raise exception 'Freshness and rejection: %', result; end if;
  if not exists (select from public.status_feed_items where id = original_id and is_status_relevant is false)
    then raise exception 'Rejection did not update current article'; end if;
end;
$$;

reset role;
do $$
begin
  if has_function_privilege('anon', 'public.stratops_write_status_feed(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.stratops_write_status_feed(jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.stratops_write_status_feed(jsonb)', 'execute')
    then raise exception 'Unexpected writer privileges'; end if;
end;
$$;
rollback;
