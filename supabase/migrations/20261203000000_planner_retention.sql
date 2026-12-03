create function public.prune_expired_planner_tasks() returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  requester uuid := auth.uid();
  cutoff text := to_char((current_timestamp at time zone 'Asia/Seoul')::date - 30, 'YYYY-MM-DD');
  removed integer;
begin
  if requester is null then raise exception 'Authentication required' using errcode = '42501'; end if;

  -- Keep a small tombstone so another device's older copy cannot restore the task.
  update public.items
  set value = null,
      stamp = greatest(date_trunc('milliseconds', clock_timestamp()), stamp + interval '1 millisecond'),
      operation = gen_random_uuid()
  where user_id = requester
    and value->'planner_todo' = 'true'::jsonb
    and not (value ? 'weekly_checklist' or value ? 'weekly_day')
    and jsonb_typeof(value->'date') = 'string'
    and value->>'date' < cutoff;

  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.prune_expired_planner_tasks() from public, anon;
grant execute on function public.prune_expired_planner_tasks() to authenticated;
