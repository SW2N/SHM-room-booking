-- Room equipment lists and repair requests.
-- Spec: docs/superpowers/specs/2026-12-14-room-equipment-repairs-design.md
-- HR (admins) keep a master list of item kinds and each room's equipment, in an Excel file they download from the
-- app, edit and upload again. Every upload is kept as history for the per-room reports. Anyone signed in can report
-- a problem; HR reviews it, has someone fix it, and closes it.

-- 1. Master list: one row per kind of item, e.g. PEN-01 Red pen.
create table public.equipment (
  code text primary key check (code ~ '^[A-Z0-9][A-Z0-9-]{0,19}$'),
  name text not null check (length(trim(name)) between 1 and 80),
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Each Excel upload, with what it changed.
create table public.equipment_uploads (
  id uuid primary key default gen_random_uuid(),
  uploaded_by uuid references public.profiles on delete set null,
  uploaded_at timestamptz not null default now(),
  file_name text check (file_name is null or length(file_name) <= 200),
  master_added int not null default 0,
  master_changed int not null default 0,
  items_added int not null default 0,
  items_changed int not null default 0,
  items_counted int not null default 0
);

-- 3. What each room has now: one row per item kind per room. Nothing is deleted; an item that left the room is
-- marked Retired (or Lost), so old reports and history still name it.
create table public.room_items (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms on delete cascade,
  item_code text not null references public.equipment on update cascade,
  quantity int not null default 1 check (quantity between 0 and 999),
  status text not null default 'working' check (status in ('working', 'under_repair', 'lost', 'retired')),
  added_on date,
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (room_code, item_code)
);

-- 4. Repair reports. A report names one item in the room, or none for something not on the list.
-- waiting = reported, waiting for HR; under_repair = HR reviewed it and someone is fixing it;
-- fixed = done, the item is back to Working; closed = no repair needed (a duplicate, or nothing wrong).
create table public.repair_requests (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms on delete cascade,
  item_id uuid references public.room_items,
  description text not null check (length(trim(description)) between 1 and 500),
  status text not null default 'waiting' check (status in ('waiting', 'under_repair', 'fixed', 'closed')),
  reported_by uuid references public.profiles on delete set null,
  assigned_to text check (assigned_to is null or length(assigned_to) <= 100),
  admin_note text check (admin_note is null or length(admin_note) <= 500),
  handled_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index repair_requests_room on public.repair_requests (room_code, created_at desc);
create index repair_requests_unfinished on public.repair_requests (room_code) where status in ('waiting', 'under_repair');

-- 5. History: one row for every room item in every upload (a count of the room), and one for every change a
-- repair makes to an item's status. Only ever added to.
create table public.room_item_log (
  id bigint generated always as identity primary key,
  room_code text not null references public.rooms on delete cascade,
  item_code text not null references public.equipment on update cascade,
  quantity int not null,
  status text not null,
  added_on date,
  note text,
  source text not null check (source in ('upload', 'repair')),
  upload_id uuid references public.equipment_uploads,
  repair_id uuid references public.repair_requests,
  logged_by uuid references public.profiles on delete set null,
  logged_at timestamptz not null default now()
);
create index room_item_log_item on public.room_item_log (room_code, item_code, logged_at);

-- Everyone signed in reads the master list, the room lists and the reports; only admins read uploads and history.
-- All writes go through the functions below.
alter table public.equipment enable row level security;
alter table public.equipment_uploads enable row level security;
alter table public.room_items enable row level security;
alter table public.repair_requests enable row level security;
alter table public.room_item_log enable row level security;
create policy equipment_read on public.equipment for select to authenticated using (true);
create policy room_items_read on public.room_items for select to authenticated using (true);
create policy repair_requests_read on public.repair_requests for select to authenticated using (true);
create policy equipment_uploads_read on public.equipment_uploads for select to authenticated using (is_admin());
create policy room_item_log_read on public.room_item_log for select to authenticated using (is_admin());
revoke all on public.equipment, public.equipment_uploads, public.room_items, public.repair_requests, public.room_item_log from anon;
revoke insert, update, delete, truncate on public.equipment, public.equipment_uploads, public.room_items, public.repair_requests, public.room_item_log from authenticated;
grant select on public.equipment, public.equipment_uploads, public.room_items, public.repair_requests, public.room_item_log to authenticated;

-- 6. What the screens read: each report with its room, item and the names of who reported and who handled it.
create or replace view public.repair_details with (security_invoker = true) as
  select q.id, q.room_code, q.item_id, q.description, q.status, q.assigned_to, q.admin_note,
         q.created_at, q.updated_at, q.resolved_at, q.reported_by, q.handled_by,
         r.name_en as room_name_en, r.name_th as room_name_th, r.building,
         i.item_code, e.name as item_name,
         rp.display_name as reporter_name, rp.email as reporter_email,
         hp.display_name as handler_name
  from repair_requests q
  join rooms r on r.code = q.room_code
  left join room_items i on i.id = q.item_id
  left join equipment e on e.code = i.item_code
  left join profiles rp on rp.id = q.reported_by
  left join profiles hp on hp.id = q.handled_by;

-- 7. Reports per room and item (admins only, through the history's own rule).
-- Use: between one upload and the next, a lower count is counted as used and a higher one as restocked.
create or replace view public.room_item_usage with (security_invoker = true) as
  with counts as (
    select l.room_code, l.item_code, l.quantity, l.logged_at,
           lag(l.quantity) over (partition by l.room_code, l.item_code order by l.logged_at, l.id) as prev,
           row_number() over (partition by l.room_code, l.item_code order by l.logged_at, l.id) as n_first,
           row_number() over (partition by l.room_code, l.item_code order by l.logged_at desc, l.id desc) as n_last
    from room_item_log l where l.source = 'upload'
  )
  select c.room_code, c.item_code, e.name as item_name,
         count(*)::int as times_counted,
         min(c.logged_at) as first_counted_at, max(c.logged_at) as last_counted_at,
         max(c.quantity) filter (where c.n_first = 1) as first_quantity,
         max(c.quantity) filter (where c.n_last = 1) as last_quantity,
         coalesce(sum(greatest(c.prev - c.quantity, 0)), 0)::int as used,
         coalesce(sum(greatest(c.quantity - c.prev, 0)), 0)::int as restocked
  from counts c join equipment e on e.code = c.item_code
  group by c.room_code, c.item_code, e.name;

-- Repairs: reports per room and item (null item_code for things not on the list), leaving out closed ones.
create or replace view public.room_item_repairs with (security_invoker = true) as
  select q.room_code, i.item_code, e.name as item_name,
         count(*)::int as reports,
         (count(*) filter (where q.status = 'fixed'))::int as fixed,
         (count(*) filter (where q.status in ('waiting', 'under_repair')))::int as unfinished,
         max(q.created_at) as last_reported_at
  from repair_requests q
  left join room_items i on i.id = q.item_id
  left join equipment e on e.code = i.item_code
  where q.status <> 'closed' and is_admin()
  group by q.room_code, i.item_code, e.name;

grant select on public.repair_details, public.room_item_usage, public.room_item_repairs to authenticated;
revoke all on public.repair_details, public.room_item_usage, public.room_item_repairs from anon;

-- 8. Admin: save an uploaded Excel file. p_master = [{code, name, note?}], p_items = [{room_code, item_code,
-- quantity, status, added_on?, note?}]. Master rows and room items are added or updated; nothing left out of the
-- file is changed or deleted. Every room item row is also kept in the history as that day's count.
create or replace function public.admin_import_equipment(p_master jsonb, p_items jsonb, p_file text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  x jsonb;
  up uuid;
  v_code text; v_name text; v_note text; v_room text; v_qty int; v_status text; v_added date;
  old room_items;
  m_add int := 0; m_chg int := 0; i_add int := 0; i_chg int := 0; i_cnt int := 0;
begin
  if not is_admin() then perform raise_err('NOT_ADMIN'); end if;
  p_master := coalesce(p_master, '[]'); p_items := coalesce(p_items, '[]');
  if jsonb_typeof(p_master) <> 'array' or jsonb_typeof(p_items) <> 'array' then perform raise_err('BAD_ITEM'); end if;
  if jsonb_array_length(p_master) + jsonb_array_length(p_items) = 0 then perform raise_err('BAD_ITEM'); end if;
  if (select count(*) <> count(distinct upper(trim(e ->> 'code'))) from jsonb_array_elements(p_master) e)
     or (select count(*) <> count(distinct (upper(trim(e ->> 'room_code')), upper(trim(e ->> 'item_code')))) from jsonb_array_elements(p_items) e) then
    perform raise_err('DUPLICATE_ITEM');
  end if;

  insert into equipment_uploads (uploaded_by, file_name) values (auth.uid(), left(nullif(trim(p_file), ''), 200)) returning id into up;

  for x in select * from jsonb_array_elements(p_master) loop
    v_code := upper(trim(coalesce(x ->> 'code', '')));
    v_name := trim(coalesce(x ->> 'name', ''));
    v_note := nullif(trim(coalesce(x ->> 'note', '')), '');
    if v_code !~ '^[A-Z0-9][A-Z0-9-]{0,19}$' or length(v_name) not between 1 and 80 or length(coalesce(v_note, '')) > 200 then
      perform raise_err('BAD_ITEM');
    end if;
    if not exists (select 1 from equipment where code = v_code) then
      insert into equipment (code, name, note) values (v_code, v_name, v_note);
      m_add := m_add + 1;
    elsif exists (select 1 from equipment where code = v_code and (name, note) is distinct from (v_name, v_note)) then
      update equipment set name = v_name, note = v_note, updated_at = now() where code = v_code;
      m_chg := m_chg + 1;
    end if;
  end loop;

  for x in select * from jsonb_array_elements(p_items) loop
    v_room := upper(trim(coalesce(x ->> 'room_code', '')));
    v_code := upper(trim(coalesce(x ->> 'item_code', '')));
    v_note := nullif(trim(coalesce(x ->> 'note', '')), '');
    v_status := coalesce(nullif(x ->> 'status', ''), 'working');
    begin
      v_qty := (x ->> 'quantity')::int;
      v_added := nullif(x ->> 'added_on', '')::date;
    exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then
      perform raise_err('BAD_ITEM');
    end;
    if not exists (select 1 from rooms where code = v_room) then perform raise_err('UNKNOWN_ROOM'); end if;
    if not exists (select 1 from equipment where code = v_code) then perform raise_err('UNKNOWN_ITEM'); end if;
    if v_qty is null or v_qty not between 0 and 999 or v_status not in ('working', 'under_repair', 'lost', 'retired')
       or length(coalesce(v_note, '')) > 200 then
      perform raise_err('BAD_ITEM');
    end if;
    select * into old from room_items where room_code = v_room and item_code = v_code;
    if old.id is null then
      insert into room_items (room_code, item_code, quantity, status, added_on, note)
      values (v_room, v_code, v_qty, v_status, coalesce(v_added, current_date), v_note);
      i_add := i_add + 1;
    elsif (old.quantity, old.status, old.added_on, old.note) is distinct from (v_qty, v_status, coalesce(v_added, old.added_on), v_note) then
      update room_items set quantity = v_qty, status = v_status, added_on = coalesce(v_added, old.added_on), note = v_note, updated_at = now()
      where id = old.id;
      i_chg := i_chg + 1;
    end if;
    insert into room_item_log (room_code, item_code, quantity, status, added_on, note, source, upload_id, logged_by)
    select room_code, item_code, quantity, status, added_on, note, 'upload', up, auth.uid()
    from room_items where room_code = v_room and item_code = v_code;
    i_cnt := i_cnt + 1;
  end loop;

  update equipment_uploads set master_added = m_add, master_changed = m_chg, items_added = i_add, items_changed = i_chg, items_counted = i_cnt
  where id = up;
  return jsonb_build_object('master_added', m_add, 'master_changed', m_chg, 'items_added', i_add, 'items_changed', i_chg, 'items_counted', i_cnt);
end $$;

-- 9. Anyone signed in (with an active account) reports a problem in a room.
create or replace function public.report_repair(p_room text, p_item uuid, p_description text)
returns public.repair_requests language plpgsql security definer set search_path = public as $$
declare v repair_requests;
begin
  if auth.uid() is null then perform raise_err('NOT_FOUND'); end if;
  if exists (select 1 from profiles where id = auth.uid() and not active) then perform raise_err('ACCOUNT_DISABLED'); end if;
  if not exists (select 1 from rooms where code = p_room) then perform raise_err('NOT_FOUND'); end if;
  if p_item is not null and not exists (select 1 from room_items where id = p_item and room_code = p_room and status <> 'retired') then
    perform raise_err('NOT_FOUND');
  end if;
  if length(trim(coalesce(p_description, ''))) = 0 then perform raise_err('DESCRIPTION_REQUIRED'); end if;
  if length(trim(p_description)) > 500 then perform raise_err('DESCRIPTION_TOO_LONG'); end if;
  insert into repair_requests (room_code, item_id, description, reported_by)
  values (p_room, p_item, trim(p_description), auth.uid())
  returning * into v;
  return v;
end $$;

-- 10. Admin: move a report along. Under repair needs who is fixing it. The item follows: Under repair while someone
-- fixes it, and Working again once it's fixed (or once a repair is closed and no other repair on it is under way).
-- p_note / p_assigned_to null keeps the current value; '' clears it.
create or replace function public.admin_update_repair(p_id uuid, p_status text, p_note text default null, p_assigned_to text default null)
returns public.repair_requests language plpgsql security definer set search_path = public as $$
declare
  v repair_requests;
  it room_items;
  v_item_status text;
begin
  if not is_admin() then perform raise_err('NOT_ADMIN'); end if;
  if p_status is null or p_status not in ('waiting', 'under_repair', 'fixed', 'closed') then perform raise_err('BAD_STATUS'); end if;
  if length(coalesce(p_note, '')) > 500 then perform raise_err('NOTE_TOO_LONG'); end if;
  if length(coalesce(p_assigned_to, '')) > 100 then perform raise_err('NOTE_TOO_LONG'); end if;
  select * into v from repair_requests where id = p_id;
  if v.id is null then perform raise_err('NOT_FOUND'); end if;
  if p_status = 'under_repair'
     and nullif(trim(case when p_assigned_to is null then coalesce(v.assigned_to, '') else p_assigned_to end), '') is null then
    perform raise_err('ASSIGNEE_REQUIRED');
  end if;

  update repair_requests set
    status = p_status,
    admin_note = case when p_note is null then admin_note else nullif(trim(p_note), '') end,
    assigned_to = case when p_assigned_to is null then assigned_to else nullif(trim(p_assigned_to), '') end,
    handled_by = auth.uid(),
    updated_at = now(),
    resolved_at = case when p_status in ('fixed', 'closed') then coalesce(resolved_at, now()) else null end
  where id = p_id
  returning * into v;

  if v.item_id is not null then
    select * into it from room_items where id = v.item_id;
    v_item_status := case
      when it.status in ('retired', 'lost') then it.status
      when p_status = 'under_repair' then 'under_repair'
      when p_status = 'fixed' then 'working'
      when it.status = 'under_repair' and not exists (
        select 1 from repair_requests where item_id = it.id and id <> v.id and status = 'under_repair') then 'working'
      else it.status end;
    if v_item_status <> it.status then
      update room_items set status = v_item_status, updated_at = now() where id = it.id;
      insert into room_item_log (room_code, item_code, quantity, status, added_on, note, source, repair_id, logged_by)
      values (it.room_code, it.item_code, it.quantity, v_item_status, it.added_on, it.note, 'repair', v.id, auth.uid());
    end if;
  end if;
  return v;
end $$;

revoke execute on function public.admin_import_equipment(jsonb, jsonb, text) from public, anon;
revoke execute on function public.report_repair(text, uuid, text) from public, anon;
revoke execute on function public.admin_update_repair(uuid, text, text, text) from public, anon;
grant execute on function public.admin_import_equipment(jsonb, jsonb, text) to authenticated;
grant execute on function public.report_repair(text, uuid, text) to authenticated;
grant execute on function public.admin_update_repair(uuid, text, text, text) to authenticated;

-- 11. Live updates, so a new report, a status change or an upload shows on every open screen.
alter publication supabase_realtime add table public.equipment, public.room_items, public.repair_requests;
