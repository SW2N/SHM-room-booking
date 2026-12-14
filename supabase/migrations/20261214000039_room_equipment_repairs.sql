-- Room equipment lists and repair requests.
-- Spec: docs/superpowers/specs/2026-12-14-room-equipment-repairs-design.md
-- Each room keeps a list of what is in it. Anyone signed in can report something broken and follow the repair;
-- admins (HR handles repairs) keep the lists and move each report along.

-- 1. What is in each room. A removed item keeps its row (removed_at), so old repair reports still name it.
create table public.room_items (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  quantity int not null default 1 check (quantity between 1 and 999),
  note text check (note is null or length(note) <= 200),
  sort int not null default 0,
  removed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index room_items_name_once on public.room_items (room_code, lower(trim(name))) where removed_at is null;
create index room_items_room on public.room_items (room_code, sort) where removed_at is null;

-- 2. Repair reports. A report names one item in the room, or none for something not on the list.
create table public.repair_requests (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms on delete cascade,
  item_id uuid references public.room_items,
  description text not null check (length(trim(description)) between 1 and 500),
  status text not null default 'open' check (status in ('open', 'in_progress', 'fixed', 'closed')),
  reported_by uuid references public.profiles on delete set null,
  admin_note text check (admin_note is null or length(admin_note) <= 500),
  handled_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index repair_requests_room on public.repair_requests (room_code, created_at desc);
create index repair_requests_unresolved on public.repair_requests (room_code) where status in ('open', 'in_progress');

-- Everyone signed in reads both (so they can see what's in a room and where a repair stands); all writes go through
-- the functions below.
alter table public.room_items enable row level security;
alter table public.repair_requests enable row level security;
create policy room_items_read on public.room_items for select to authenticated using (true);
create policy repair_requests_read on public.repair_requests for select to authenticated using (true);
revoke all on public.room_items, public.repair_requests from anon;
revoke insert, update, delete, truncate on public.room_items, public.repair_requests from authenticated;
grant select on public.room_items, public.repair_requests to authenticated;

-- 3. What the screens read: each report with its room, item and the names of who reported and who handled it.
create or replace view public.repair_details with (security_invoker = true) as
  select q.id, q.room_code, q.item_id, q.description, q.status, q.admin_note,
         q.created_at, q.updated_at, q.resolved_at, q.reported_by, q.handled_by,
         r.name_en as room_name_en, r.name_th as room_name_th, r.building,
         i.name as item_name,
         rp.display_name as reporter_name, rp.email as reporter_email,
         hp.display_name as handler_name
  from repair_requests q
  join rooms r on r.code = q.room_code
  left join room_items i on i.id = q.item_id
  left join profiles rp on rp.id = q.reported_by
  left join profiles hp on hp.id = q.handled_by;
grant select on public.repair_details to authenticated;
revoke all on public.repair_details from anon;

-- 4. Admin: save a room's whole list at once. p_rows = [{id?, name, quantity?, note?}] in display order.
-- Rows with an id update that item, rows without one add an item, and items left out are removed.
create or replace function public.admin_save_room_items(p_room text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  x jsonb;
  pos int := 0;
  keep uuid[] := '{}';
  v_id uuid;
  v_name text;
  v_qty int;
  v_note text;
begin
  if not is_admin() then perform raise_err('NOT_ADMIN'); end if;
  if not exists (select 1 from rooms where code = p_room) then perform raise_err('NOT_FOUND'); end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then perform raise_err('BAD_ITEM'); end if;

  -- Names must be unique per room (case-insensitive) within the list being saved.
  if (select count(*) <> count(distinct lower(trim(e ->> 'name'))) from jsonb_array_elements(p_rows) e) then
    perform raise_err('DUPLICATE_ITEM');
  end if;

  -- Ids that belong to this room and are still listed; anything else is treated as new.
  for x in select * from jsonb_array_elements(p_rows) loop
    begin
      v_id := nullif(x ->> 'id', '')::uuid;
    exception when invalid_text_representation then
      v_id := null;
    end;
    if v_id is not null and exists (select 1 from room_items where id = v_id and room_code = p_room and removed_at is null) then
      keep := keep || v_id;
    end if;
  end loop;

  -- Remove first, so a name moved from a removed item to a new one doesn't clash.
  update room_items set removed_at = now() where room_code = p_room and removed_at is null and not (id = any(keep));

  for x in select * from jsonb_array_elements(p_rows) loop
    pos := pos + 1;
    v_name := trim(coalesce(x ->> 'name', ''));
    v_note := nullif(trim(coalesce(x ->> 'note', '')), '');
    begin
      v_qty := coalesce(nullif(x ->> 'quantity', '')::int, 1);
      v_id := nullif(x ->> 'id', '')::uuid;
    exception when invalid_text_representation then
      perform raise_err('BAD_ITEM');
    end;
    if length(v_name) not between 1 and 80 or v_qty not between 1 and 999 or length(coalesce(v_note, '')) > 200 then
      perform raise_err('BAD_ITEM');
    end if;
    if v_id = any(keep) then
      update room_items set name = v_name, quantity = v_qty, note = v_note, sort = pos where id = v_id;
    else
      insert into room_items (room_code, name, quantity, note, sort) values (p_room, v_name, v_qty, v_note, pos);
    end if;
  end loop;
  return pos;
exception when unique_violation then
  perform raise_err('DUPLICATE_ITEM');
end $$;

-- 5. Anyone signed in (with an active account) reports a problem in a room.
create or replace function public.report_repair(p_room text, p_item uuid, p_description text)
returns public.repair_requests language plpgsql security definer set search_path = public as $$
declare v repair_requests;
begin
  if auth.uid() is null then perform raise_err('NOT_FOUND'); end if;
  if exists (select 1 from profiles where id = auth.uid() and not active) then perform raise_err('ACCOUNT_DISABLED'); end if;
  if not exists (select 1 from rooms where code = p_room) then perform raise_err('NOT_FOUND'); end if;
  if p_item is not null and not exists (select 1 from room_items where id = p_item and room_code = p_room and removed_at is null) then
    perform raise_err('NOT_FOUND');
  end if;
  if length(trim(coalesce(p_description, ''))) = 0 then perform raise_err('DESCRIPTION_REQUIRED'); end if;
  if length(trim(p_description)) > 500 then perform raise_err('DESCRIPTION_TOO_LONG'); end if;
  insert into repair_requests (room_code, item_id, description, reported_by)
  values (p_room, p_item, trim(p_description), auth.uid())
  returning * into v;
  return v;
end $$;

-- 6. Admin: move a report along (open → in progress → fixed, or closed without a repair), with an optional note
-- the reporter can read. p_note null keeps the current note; '' clears it.
create or replace function public.admin_update_repair(p_id uuid, p_status text, p_note text default null)
returns public.repair_requests language plpgsql security definer set search_path = public as $$
declare v repair_requests;
begin
  if not is_admin() then perform raise_err('NOT_ADMIN'); end if;
  if p_status not in ('open', 'in_progress', 'fixed', 'closed') then perform raise_err('BAD_STATUS'); end if;
  if length(coalesce(p_note, '')) > 500 then perform raise_err('NOTE_TOO_LONG'); end if;
  update repair_requests set
    status = p_status,
    admin_note = case when p_note is null then admin_note else nullif(trim(p_note), '') end,
    handled_by = auth.uid(),
    updated_at = now(),
    resolved_at = case when p_status in ('fixed', 'closed') then coalesce(resolved_at, now()) else null end
  where id = p_id
  returning * into v;
  if v.id is null then perform raise_err('NOT_FOUND'); end if;
  return v;
end $$;

revoke execute on function public.admin_save_room_items(text, jsonb) from public, anon;
revoke execute on function public.report_repair(text, uuid, text) from public, anon;
revoke execute on function public.admin_update_repair(uuid, text, text) from public, anon;
grant execute on function public.admin_save_room_items(text, jsonb) to authenticated;
grant execute on function public.report_repair(text, uuid, text) to authenticated;
grant execute on function public.admin_update_repair(uuid, text, text) to authenticated;

-- 7. Live updates, so a new report or a status change shows on every open screen.
alter publication supabase_realtime add table public.room_items, public.repair_requests;
