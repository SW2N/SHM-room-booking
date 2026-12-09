create or replace function tests.t_19_same_day_no_checkin() returns setof text language plpgsql as $TEST$
declare
  u uuid; v uuid; t0 timestamptz;
  same uuid; early uuid; midnight uuid; moved uuid;
  ins text := $q$insert into bookings (room_code, owner_id, title, starts_at, ends_at, created_at) values (%L, %L, 'T', %L, %L, %L) returning id$q$;
begin
execute $f$create or replace function tests.ci(p_user uuid, p_id uuid, p_now timestamptz) returns text language plpgsql as $g$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform public._check_in_at(p_id, p_now);
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  perform set_config('request.jwt.claims', '', true);
  return sqlerrm;
end $g$$f$;
u := tests.make_user('u19@sahamitproduct.com', 'U19');
v := tests.make_user('v19@sahamitproduct.com', 'V19');
t0 := ((tests.slot(35, '09:00') at time zone 'Asia/Bangkok')::date)::timestamp at time zone 'Asia/Bangkok';  -- midnight Bangkok
-- made at 08:00 the same day, for 10:00
execute format(ins, 'KT5-1', u, t0 + interval '10 hours', t0 + interval '11 hours', t0 + interval '8 hours') into same;
-- made at 22:00 the evening before, for 10:00
execute format(ins, 'KT5-2', v, t0 + interval '10 hours', t0 + interval '11 hours', t0 - interval '2 hours') into early;
-- made at 00:30 Bangkok (still the previous day in UTC), for 13:00
execute format(ins, 'KT5-3', u, t0 + interval '13 hours', t0 + interval '14 hours', t0 + interval '30 minutes') into midnight;
-- made the same day, then moved to the next day
execute format(ins, 'AC6-1', u, t0 + interval '15 hours', t0 + interval '16 hours', t0 + interval '8 hours') into moved;
update bookings set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = moved;
return next plan(9);

return next ok(not (select needs_check_in from bookings where id = same), 'booked and used the same day: no check-in needed');
return next ok((select needs_check_in from bookings where id = early), 'booked the day before: check-in needed');
return next ok(not (select needs_check_in from bookings where id = midnight), 'the day is the Bangkok day, not UTC');
return next ok((select needs_check_in from bookings where id = moved), 'moved to another day: check-in needed again');
return next ok((select not needs_check_in from booking_details where id = same), 'the screens can see it');

perform process_no_shows(t0 + interval '10 hours 20 minutes');
return next is((select status from bookings where id = same), 'confirmed', 'a same-day booking is never released as a no-show');
return next is((select status from bookings where id = early), 'no_show', 'a booking made earlier still is');
return next is((select no_show_streak from profiles where id = u), 0, 'and the same-day owner gets no strike');

return next is(tests.ci(u, midnight, t0 + interval '12 hours'), 'NO_CHECK_IN_NEEDED', 'checking in to one is refused, so it cannot wipe a no-show streak');
return query select * from finish();
end
 $TEST$;
revoke execute on function tests.t_19_same_day_no_checkin() from public, anon;
