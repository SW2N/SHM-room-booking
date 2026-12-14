create or replace function tests.t_20_room_equipment_repairs() returns setof text language plpgsql as $TEST$
declare
  u uuid; a uuid; d uuid;
  tv uuid; proj uuid; other uuid; rep uuid; rep2 uuid;
begin
u := tests.make_user('u20@sahamitproduct.com', 'U20');
a := tests.make_user('a20@sahamitproduct.com', 'A20', true);
d := tests.make_user('d20@sahamitproduct.com', 'D20');
update profiles set active = false where id = d;
return next plan(27);

-- Equipment lists: admins keep them, everyone reads them.
return next is(tests.try(a, $q$select admin_save_room_items('KT5-3', '[{"name":"TV","quantity":1},{"name":"Projector","note":"HDMI only"},{"name":"Chairs","quantity":15}]')$q$),
               'ok', 'an admin saves a room''s equipment list');
tv := (select id from room_items where room_code = 'KT5-3' and name = 'TV');
proj := (select id from room_items where room_code = 'KT5-3' and name = 'Projector');
insert into room_items (room_code, name) values ('AC2-1', 'Whiteboard') returning id into other;
return next is(tests.val(u, $q$select string_agg(name || ':' || quantity, ',' order by sort) from room_items where room_code = 'KT5-3' and removed_at is null$q$),
               'TV:1,Projector:1,Chairs:15', 'everyone signed in sees the list, in order, with quantities');
return next is(tests.val(u, $q$select note from room_items where room_code = 'KT5-3' and name = 'Projector'$q$), 'HDMI only', 'with the item''s note');
return next is(tests.try(u, $q$select admin_save_room_items('KT5-3', '[]')$q$), 'NOT_ADMIN', 'only admins change a list');
return next ok(tests.try(u, $q$insert into room_items (room_code, name) values ('KT5-3', 'Sofa')$q$) like 'permission denied%', 'nobody writes the table directly');
return next is(tests.try(a, $q$select admin_save_room_items('KT5-3', '[{"name":"TV"},{"name":" tv "}]')$q$), 'DUPLICATE_ITEM', 'a name appears once per room');
return next is(tests.try(a, $q$select admin_save_room_items('KT5-3', '[{"name":""}]')$q$), 'BAD_ITEM', 'an item needs a name');
return next is(tests.try(a, $q$select admin_save_room_items('XX-9', '[]')$q$), 'NOT_FOUND', 'the room must exist');
return next ok(not has_table_privilege('anon', 'public.room_items', 'select') and not has_table_privilege('anon', 'public.repair_requests', 'select'),
               'people who are not signed in see neither');

-- Reporting a problem.
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, 'No picture on HDMI')$q$, proj)), 'ok', 'anyone signed in reports a broken item');
rep := (select id from repair_requests where item_id = proj);
return next is((select status || '/' || (reported_by = u) from repair_requests where id = rep), 'open/true', 'the report starts open and names the reporter');
return next is(tests.try(u, $q$select report_repair('KT5-3', null, 'Air conditioner is loud')$q$), 'ok', 'a problem with something not on the list can be reported too');
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, 'Broken')$q$, other)), 'NOT_FOUND', 'the item must be in that room');
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, '   ')$q$, tv)), 'DESCRIPTION_REQUIRED', 'a report says what is wrong');
return next is(tests.try(d, format($q$select report_repair('KT5-3', %L, 'Broken')$q$, tv)), 'ACCOUNT_DISABLED', 'a disabled account cannot report');
return next ok(tests.try(u, format($q$update repair_requests set status = 'fixed' where id = %L$q$, rep)) like 'permission denied%', 'nobody changes a report directly');

-- Following and handling a repair.
return next is(tests.try(u, format($q$select admin_update_repair(%L, 'fixed')$q$, rep)), 'NOT_ADMIN', 'only admins (HR) change where a repair stands');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'in_progress', 'Technician booked for Friday')$q$, rep)), 'ok', 'an admin marks it in progress, with a note');
return next is(tests.val(u, format($q$select status || '/' || admin_note || '/' || handler_name || '/' || reporter_name || '/' || item_name from repair_details where id = %L$q$, rep)),
               'in_progress/Technician booked for Friday/A20/U20/Projector', 'the reporter sees the status, the note and who is handling it');
return next ok((select resolved_at is null from repair_requests where id = rep), 'an unfinished repair has no finish time');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'fixed')$q$, rep)), 'ok', 'the admin marks it fixed');
return next is((select (resolved_at is not null) || '/' || admin_note from repair_requests where id = rep), 'true/Technician booked for Friday',
               'fixing it records when, and leaving the note out keeps it');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'gone')$q$, rep)), 'BAD_STATUS', 'only the known statuses');

-- Removing an item keeps its history.
perform tests.try(u, format($q$select report_repair('KT5-3', %L, 'Remote missing')$q$, tv));
rep2 := (select id from repair_requests where item_id = tv);
perform tests.try(a, format($q$select admin_save_room_items('KT5-3', '[{"id":"%s","name":"Projector"},{"name":"Chairs","quantity":12}]')$q$, proj));
return next is(tests.val(u, $q$select string_agg(name || ':' || quantity, ',' order by sort) from room_items where room_code = 'KT5-3' and removed_at is null$q$),
               'Projector:1,Chairs:12', 'saving a list removes what was left out and updates the rest');
return next is(tests.val(u, format($q$select item_name from repair_details where id = %L$q$, rep2)), 'TV', 'an old report still names a removed item');
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, 'Still broken')$q$, tv)), 'NOT_FOUND', 'a removed item cannot be reported');

return next is((select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('room_items', 'repair_requests')), 2::bigint,
               'lists and reports update live on every screen');
return query select * from finish();

end $TEST$;
revoke execute on function tests.t_20_room_equipment_repairs() from public, anon;
