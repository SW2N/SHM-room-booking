# Room equipment lists and repair requests — Design

**Date:** 14 Dec 2026 · **Owner:** Sunpawat Wongjumras · **Status:** Built on branch `room-equipment-repairs`, waiting for review

## Why

People need to know what each room has (TV, projector, utensils, tools) before they book it, and there is no
single place to report something broken or to see whether it is being fixed.

## Decided (Sunpawat)

- Each room keeps a list of what is in it.
- Anyone signed in can report something broken in a room and see where the repair stands.
- A report points at a specific item in a specific room.
- Repairs are handled by the **admin, which is HR** (14 Dec 2026).

## Builder's calls (change any)

1. **Who handles repairs:** anyone with the existing **Admin** role. HR staff who handle repairs need Admin on the
   staff list, which also gives them the other admin powers (book weekends and holidays, lift bans, manage users and
   holidays). A narrower "repairs only" role can be added later if that is too much.
2. **Who edits equipment lists:** admins only.
3. **Something not on the list:** a report can also be about "something else" (no item), with the description
   saying what. Stops people being unable to report, say, the air conditioner before anyone has listed it.
4. **Statuses:** Reported → Being repaired → Fixed, or Closed without repair. The admin can add a note the reporter
   reads ("Technician booked for Friday"). Every change records who handled it and when.
5. **Booking a room with an open repair is not blocked.** The room list shows "N repair open" under the room, the
   calendar's room header shows a badge on its "Equipment & repairs" button, and the booking form shows which items
   are reported and their status. Reason: most problems (a broken remote) don't stop a meeting, and a warning lets
   people pick another room when it matters.
6. **Removing an item** hides it from the list but keeps it in the database, so old reports still name it.
7. **Everyone can read all reports** (like bookings), so people see a problem is already reported instead of
   reporting it again. The form says so when the chosen item already has an open report.
8. **No email notifications** (as for bookings, not in v1). Admins see open reports in a new **Repairs** tab in the
   admin panel, with a badge counting reports nobody has started on.
9. **Lists start empty.** HR fills them in through "Edit list" in each room.

## Data

- `room_items` (room, name, quantity, note, order, removed_at). Names are unique per room.
- `repair_requests` (room, item or none, description, status, reporter, admin note, handler, times).
- View `repair_details` for the screens. Read by everyone signed in; writes only through
  `admin_save_room_items`, `report_repair`, `admin_update_repair`. Both tables are on the realtime publication.
- Migrations `20261214000038_test_room_equipment_repairs.sql`, `20261214000039_room_equipment_repairs.sql`;
  test `supabase/tests/20_room_equipment_repairs.test.sql`.

## Order of release

Apply the migration **before** the web app is published: the app subscribes to live changes on the new tables.
