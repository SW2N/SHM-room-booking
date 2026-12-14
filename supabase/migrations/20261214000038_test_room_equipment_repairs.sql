create or replace function tests.t_20_room_equipment_repairs() returns setof text language plpgsql as $TEST$
declare
  u uuid; a uuid; d uuid;
  tv uuid; proj uuid; other uuid; rep uuid; rep2 uuid; res jsonb;
  master text := '[{"code":"TV-01","name":"TV"},{"code":"PJT-01","name":"Projector","note":"HDMI only"},{"code":"PEN-01","name":"Red pen"}]';
begin
u := tests.make_user('u20@sahamitproduct.com', 'U20');
a := tests.make_user('a20@sahamitproduct.com', 'A20', true);
d := tests.make_user('d20@sahamitproduct.com', 'D20');
update profiles set active = false where id = d;
return next plan(38);

-- Uploading the Excel file: master list and room lists, admins only.
return next is(tests.try(a, format($q$select admin_import_equipment(%L, '[{"room_code":"KT5-3","item_code":"tv-01","quantity":1,"status":"working","added_on":"2025-03-01"},
  {"room_code":"KT5-3","item_code":"PJT-01","quantity":1,"status":"working"},{"room_code":"KT5-3","item_code":"PEN-01","quantity":10,"status":"working"},
  {"room_code":"AC2-1","item_code":"PEN-01","quantity":5,"status":"working"}]', 'first.xlsx')$q$, master)),
  'ok', 'an admin uploads the master list and the room lists');
tv := (select id from room_items where room_code = 'KT5-3' and item_code = 'TV-01');
proj := (select id from room_items where room_code = 'KT5-3' and item_code = 'PJT-01');
other := (select id from room_items where room_code = 'AC2-1' and item_code = 'PEN-01');
return next is(tests.val(u, $q$select string_agg(code || ':' || name, ',' order by code) from equipment$q$),
               'PEN-01:Red pen,PJT-01:Projector,TV-01:TV', 'everyone signed in sees the master list, codes in capitals');
return next is(tests.val(u, $q$select string_agg(item_code || ':' || quantity || ':' || status, ',' order by item_code) from room_items where room_code = 'KT5-3'$q$),
               'PEN-01:10:working,PJT-01:1:working,TV-01:1:working', 'and each room''s list');
return next is((select added_on::text from room_items where id = tv), '2025-03-01', 'the date added is kept');
return next ok((select added_on = current_date from room_items where id = proj), 'an item with no date added gets the upload day');
return next is((select string_agg(file_name || ':' || master_added || '/' || items_added || '/' || items_counted, ',') from equipment_uploads),
               'first.xlsx:3/4/4', 'the upload is recorded with what it added');
return next is(tests.try(u, $q$select admin_import_equipment('[{"code":"X-1","name":"X"}]', '[]')$q$), 'NOT_ADMIN', 'only admins upload');
return next ok(tests.try(u, $q$insert into equipment (code, name) values ('X-1', 'X')$q$) like 'permission denied%', 'nobody writes the tables directly');
return next ok(not has_table_privilege('anon', 'public.room_items', 'select') and not has_table_privilege('anon', 'public.equipment', 'select')
               and not has_table_privilege('anon', 'public.repair_requests', 'select'), 'people who are not signed in see none of it');

-- Rows that don't match are refused, and the whole file with them.
return next is(tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"KT5-3","item_code":"SOFA-01","quantity":1,"status":"working"}]')$q$),
               'UNKNOWN_ITEM', 'an item code must be on the master list');
return next is(tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"XX-9","item_code":"TV-01","quantity":1,"status":"working"}]')$q$),
               'UNKNOWN_ROOM', 'a room code must be a real room');
return next is(tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"KT5-3","item_code":"TV-01","quantity":1},{"room_code":"kt5-3","item_code":"tv-01","quantity":2}]')$q$),
               'DUPLICATE_ITEM', 'an item appears once per room in a file');
return next is(tests.try(a, $q$select admin_import_equipment('[{"code":"A-1","name":"A"},{"code":"a-1","name":"B"}]', '[]')$q$),
               'DUPLICATE_ITEM', 'a code appears once on the master list');
return next is(tests.try(a, $q$select admin_import_equipment('[{"code":"BAD CODE","name":"A"}]', '[]')$q$), 'BAD_ITEM', 'a code is letters, numbers and dashes');
return next is(tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"KT5-3","item_code":"TV-01","quantity":1000,"status":"working"}]')$q$),
               'BAD_ITEM', 'quantity is 0 to 999');
return next is(tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"KT5-3","item_code":"TV-01","quantity":1,"status":"broken"}]')$q$),
               'BAD_ITEM', 'only the four item statuses');
return next is((select count(*) from equipment_uploads), 1::bigint, 'a refused file leaves nothing behind');

-- A second upload adds and updates, and keeps the history; what it leaves out is unchanged.
res := tests.val(a, $q$select admin_import_equipment('[{"code":"PEN-01","name":"Red pen (box)"}]',
        '[{"room_code":"KT5-3","item_code":"PEN-01","quantity":4,"status":"working"}]', 'second.xlsx')::text$q$)::jsonb;
return next is(res, '{"master_added":0,"master_changed":1,"items_added":0,"items_changed":1,"items_counted":1}'::jsonb, 'the second upload says what it changed');
perform tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"KT5-3","item_code":"PEN-01","quantity":12,"status":"working"}]')$q$);
perform tests.try(a, $q$select admin_import_equipment('[]', '[{"room_code":"KT5-3","item_code":"PEN-01","quantity":7,"status":"working"}]')$q$);
return next is((select count(*) from room_items where room_code = 'KT5-3'), 3::bigint, 'items left out of a file stay on the list');
return next is((select string_agg(quantity::text, ',' order by id) from room_item_log where room_code = 'KT5-3' and item_code = 'PEN-01'), '10,4,12,7',
               'every upload adds a count to the history; nothing is overwritten');
return next is((select used || '/' || restocked || '/' || times_counted || '/' || first_quantity || '/' || last_quantity from room_item_usage
                where room_code = 'KT5-3' and item_code = 'PEN-01'), '11/8/4/10/7', 'the usage report adds up what was used and restocked');
return next is(tests.val(u, $q$select count(*)::text from room_item_log$q$), '0', 'only admins read the history');

-- Reporting a problem: it waits for HR.
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, 'No picture on HDMI')$q$, proj)), 'ok', 'anyone signed in reports a broken item');
rep := (select id from repair_requests where item_id = proj);
return next is((select status || '/' || (reported_by = u) from repair_requests where id = rep), 'waiting/true', 'a new report waits for the admin and names the reporter');
return next is(tests.try(u, $q$select report_repair('KT5-3', null, 'Air conditioner is loud')$q$), 'ok', 'a problem with something not on the list can be reported too');
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, 'Broken')$q$, other)), 'NOT_FOUND', 'the item must be in that room');
return next is(tests.try(u, format($q$select report_repair('KT5-3', %L, '   ')$q$, tv)), 'DESCRIPTION_REQUIRED', 'a report says what is wrong');
return next is(tests.try(d, format($q$select report_repair('KT5-3', %L, 'Broken')$q$, tv)), 'ACCOUNT_DISABLED', 'a disabled account cannot report');
return next ok(tests.try(u, format($q$update repair_requests set status = 'fixed' where id = %L$q$, rep)) like 'permission denied%', 'nobody changes a report directly');

-- HR reviews it, has someone fix it, and the item follows.
return next is(tests.try(u, format($q$select admin_update_repair(%L, 'under_repair', null, 'Somchai')$q$, rep)), 'NOT_ADMIN', 'only admins (HR) move a repair along');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'under_repair')$q$, rep)), 'ASSIGNEE_REQUIRED', 'under repair needs who is fixing it');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'under_repair', 'Booked for Friday', 'Somchai (IT)')$q$, rep)), 'ok',
               'the admin assigns someone and it is under repair');
return next is(tests.val(u, format($q$select status || '/' || assigned_to || '/' || admin_note || '/' || handler_name || '/' || item_name || '/' ||
                 (select status from room_items where id = %L) from repair_details where id = %L$q$, proj, rep)),
               'under_repair/Somchai (IT)/Booked for Friday/A20/Projector/under_repair', 'everyone sees who is fixing it, and the item shows under repair');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'fixed')$q$, rep)), 'ok', 'the admin closes it once fixed');
return next is((select (resolved_at is not null) || '/' || assigned_to || '/' || (select status from room_items where id = proj) from repair_requests where id = rep),
               'true/Somchai (IT)/working', 'fixing it records when, keeps the details, and the item is working again');
perform tests.try(u, format($q$select report_repair('KT5-3', %L, 'Remote missing')$q$, tv));
rep2 := (select id from repair_requests where item_id = tv);
perform tests.try(a, format($q$select admin_update_repair(%L, 'closed', 'Remote is in the drawer')$q$, rep2));
return next is(tests.val(a, $q$select (select reports || '/' || fixed from room_item_repairs where room_code = 'KT5-3' and item_code = 'PJT-01')
               || ',' || coalesce((select reports::text from room_item_repairs where room_code = 'KT5-3' and item_code = 'TV-01'), 'none')$q$),
               '1/1,none', 'the repairs report counts each item''s repairs, leaving out closed reports');
return next is(tests.try(a, format($q$select admin_update_repair(%L, 'gone')$q$, rep)), 'BAD_STATUS', 'only the known repair statuses');

return next is((select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('equipment', 'room_items', 'repair_requests')), 3::bigint,
               'lists and reports update live on every screen');
return query select * from finish();

end $TEST$;
revoke execute on function tests.t_20_room_equipment_repairs() from public, anon;
