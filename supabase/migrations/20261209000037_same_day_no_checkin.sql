-- A booking made on the same Bangkok day it takes place needs no check-in:
-- it is never released as a no-show, and checking in to it is refused (so it can't wipe a no-show streak).
-- Moving a booking to another day makes it need a check-in again (the flag follows starts_at).
alter table public.bookings
  add column needs_check_in boolean not null
  generated always as ((timezone('Asia/Bangkok', created_at))::date <> (timezone('Asia/Bangkok', starts_at))::date) stored;

create or replace view public.booking_details with (security_invoker = true) as
 SELECT b.id, b.room_code, b.owner_id, b.series_id, b.title, b.starts_at, b.ends_at, b.status,
    b.checked_in_at, b.cancelled_reason, b.created_by, b.created_at, b.handover_unseen,
    r.name_en AS room_name_en, r.name_th AS room_name_th, r.building, r.floor, r.size_class,
    p.display_name AS owner_name, p.department AS owner_department, p.email AS owner_email,
    s.owner_id AS series_owner_id,
    b.needs_check_in
   FROM bookings b
     JOIN rooms r ON r.code = b.room_code
     JOIN profiles p ON p.id = b.owner_id
     LEFT JOIN booking_series s ON s.id = b.series_id;

create or replace function public._check_in_at(p_id uuid, p_now timestamptz)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare v bookings;
begin
  select * into v from bookings where id = p_id for update;
  if v.id is null then perform raise_err('NOT_FOUND'); end if;
  if v.owner_id is distinct from auth.uid() and not is_admin() then perform raise_err('NOT_OWNER'); end if;
  if v.status <> 'confirmed' then perform raise_err('NOT_ACTIVE'); end if;
  if not v.needs_check_in then perform raise_err('NO_CHECK_IN_NEEDED'); end if;
  if p_now < ((v.starts_at at time zone 'Asia/Bangkok')::date)::timestamp at time zone 'Asia/Bangkok' or p_now > v.starts_at + interval '15 minutes' then
    perform raise_err('CHECKIN_WINDOW');
  end if;
  update bookings set status = 'checked_in', checked_in_at = p_now where id = p_id returning * into v;
  update profiles set no_show_streak = 0 where id = v.owner_id;
  return v;
end $$;

create or replace function public.process_no_shows(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = public as $function$
declare
  r record;
  streak int;
  n int := 0;
  cancelled int;
  missed jsonb;
  unseen boolean;
begin
  perform _auto_checkin_demo(p_now);
  for r in
    select id, owner_id from bookings
    where status = 'confirmed' and needs_check_in and starts_at + interval '15 minutes' <= p_now
    order by starts_at
    for update skip locked
  loop
    update bookings set status = 'no_show' where id = r.id and status = 'confirmed'
    returning handover_unseen into unseen;
    if not found then continue; end if;
    n := n + 1;
    if unseen then continue; end if;

    update profiles set no_show_streak = no_show_streak + 1
    where id = r.owner_id and (banned_until is null or banned_until <= p_now)
    returning no_show_streak into streak;
    if not found then continue; end if;

    if streak >= 2 then
      select coalesce(jsonb_agg(x order by x ->> 'starts_at'), '[]') into missed from (
        select jsonb_build_object('booking_id', b.id, 'room_code', b.room_code, 'name_en', rm.name_en,
                                  'name_th', rm.name_th, 'title', b.title,
                                  'starts_at', b.starts_at, 'ends_at', b.ends_at) as x
        from bookings b join rooms rm on rm.code = b.room_code
        where b.owner_id = r.owner_id and b.status = 'no_show' and not b.handover_unseen
        order by b.starts_at desc
        limit 2
      ) last_two;

      update bookings set status = 'cancelled', cancelled_reason = 'ban'
      where owner_id = r.owner_id and status = 'confirmed' and starts_at > p_now;
      get diagnostics cancelled = row_count;

      update profiles set banned_until = p_now + interval '4 hours', no_show_streak = 0 where id = r.owner_id;
      insert into bans (user_id, starts_at, ends_at, missed, cancelled_count)
      values (r.owner_id, p_now, p_now + interval '4 hours', missed, cancelled);
    end if;
  end loop;
  return n;
end $function$;
