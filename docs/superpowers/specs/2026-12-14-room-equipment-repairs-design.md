# Room equipment lists and repair requests — Design

**Date:** 14 Dec 2026 · **Owner:** Sunpawat Wongjumras · **Status:** Built on branch `room-equipment-repairs`, waiting for review

## Why

People need to know what each room has (TV, projector, pens, tools) before they book it, and there is no single
place to report something broken, see whether it is being fixed, or look back at what each room uses.

## Decided (Sunpawat, 14 Dec 2026)

1. **Equipment Master:** one list of item kinds, each with a code and a name (for example PEN-01 Red pen,
   PJT-01 Projector). Room equipment is picked from it by dropdown, with quantity, status, date added and a note,
   so HR cannot type an item that is not in the master.
2. **Excel in the app:** an admin downloads the current lists as Excel (Admin → Equipment), fills it in and uploads
   it. Rows that don't match the master, or that break a rule, are refused and listed by sheet and row; HR never
   touches Supabase.
3. **History:** an upload adds new rows and updates changed ones. Nothing is overwritten without a record or
   deleted: every item row of every upload is kept as a dated count.
4. **Repair steps:** Waiting for admin (new report) → Under repair (HR reviewed it and named who is fixing it) →
   Working (HR closes it once fixed). Booking still shows a warning, never a block.
5. **Reports per room**, built from that history: how many of each item were used between counts (pens per room)
   and how often each item was reported for repair (how often a room's TV broke). Both can be downloaded as Excel.
6. Repairs are handled by the **admin, which is HR**.

## Builder's calls (change any)

1. **Who is admin:** anyone with the existing Admin role. HR staff need Admin on the staff list, which also gives
   the other admin powers. A narrower role can come later.
2. **A fourth repair step, "Closed, no repair needed",** for a duplicate or mistaken report. It does not count in
   the repair report.
3. **Item status follows repairs:** while a repair is under way the item shows Under repair; when it is fixed, or
   the last open repair is closed, it shows Working again. Lost or Retired items are left as they are.
4. **Quantity can be 0** (all pens used up), up to 999.
5. **"Used"** is the sum of every drop in quantity between two counts; **"Restocked"** is the sum of every rise.
   Example: counts of 10, 4, 12, 7 give used 11 and restocked 8. Only uploads count, not repair changes.
6. **An item that leaves a room** keeps its row with status Retired (or Lost). Staff don't see Retired items.
7. **Something not on the list:** a report can be about "something else" (no item).
8. **The in-room "Edit list" editor is gone**; the Excel upload is the one way to change lists, so every change is
   in the history.
9. **Everyone can read all reports**, so people see a problem is already reported. Only admins see upload history
   and the reports.
10. **No email notifications** in v1. Admins see open reports in the Repairs tab, with a badge counting reports
   waiting for admin.
11. **New library:** `exceljs`, loaded only when an admin downloads, to write the dropdowns and lookups.

## Data

- `equipment` (code, name, note): the master.
- `room_items` (room, item code, quantity, status, date added, note), unique per room and item.
- `equipment_uploads` (who, when, file name, counts) and `room_item_log` (one row per item per upload, plus each
  status change a repair makes).
- `repair_requests` (room, item or none, description, status, who is fixing it, admin note, handler, times).
- Views `repair_details`, `room_item_usage`, `room_item_repairs`. Writes only through `admin_import_equipment`,
  `report_repair` and `admin_update_repair`. `equipment`, `room_items` and `repair_requests` are on the realtime
  publication.
- Migrations `20261214000038_test_room_equipment_repairs.sql`, `20261214000039_room_equipment_repairs.sql`;
  test `supabase/tests/20_room_equipment_repairs.test.sql`.

## Order of release

Apply the migration **before** the web app is published: the app subscribes to live changes on the new tables.
