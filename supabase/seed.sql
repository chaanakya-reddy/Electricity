-- ============================================================================
-- CampusEnergy - Seed Data (Idempotent)
-- Populates default campus settings, 5 buildings, 12 months of 2026 data,
-- and 6 energy-saving tips matching the CampusEnergy frontend.
-- ============================================================================

-- 1. Global campus settings (owner_id IS NULL)
insert into public.campus_settings (owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code)
values (null, 'CampusEnergy', 8.00, 0.8200, 'INR')
on conflict do nothing;

-- 2. Campus buildings
insert into public.buildings (slug, name, category, floor_area_sqm, owner_id, is_public)
values
  ('library',   'Library',        'Academic Support', 4200,  null, true),
  ('hostel',    'Hostel',         'Residential',      12500, null, true),
  ('academic',  'Academic Block', 'Academic',         9800,  null, true),
  ('cafeteria', 'Cafeteria',      'Dining & Commons', 2100,  null, true),
  ('labs',      'Labs',           'Research & Labs',  5400,  null, true)
on conflict (slug) do update
set
  name = excluded.name,
  category = excluded.category,
  floor_area_sqm = excluded.floor_area_sqm,
  is_public = true;

-- 3. Monthly electricity consumption readings (Year 2026)
with seed_rows (slug, month_num, month_name, kwh) as (
  values
    ('library', 1,  'January',   8000),  ('hostel', 1,  'January',   27000), ('academic', 1,  'January',   23000), ('cafeteria', 1,  'January',   6000), ('labs', 1,  'January',   16000),
    ('library', 2,  'February',  8500),  ('hostel', 2,  'February',  30000), ('academic', 2,  'February',  25000), ('cafeteria', 2,  'February',  6500), ('labs', 2,  'February',  18000),
    ('library', 3,  'March',     9000),  ('hostel', 3,  'March',     34000), ('academic', 3,  'March',     29000), ('cafeteria', 3,  'March',     7000), ('labs', 3,  'March',     23000),
    ('library', 4,  'April',     9500),  ('hostel', 4,  'April',     40000), ('academic', 4,  'April',     34000), ('cafeteria', 4,  'April',     7500), ('labs', 4,  'April',     27000),
    ('library', 5,  'May',       11000), ('hostel', 5,  'May',       48000), ('academic', 5,  'May',       41000), ('cafeteria', 5,  'May',       9000), ('labs', 5,  'May',       33000),
    ('library', 6,  'June',      10000), ('hostel', 6,  'June',      44000), ('academic', 6,  'June',      38000), ('cafeteria', 6,  'June',      8500), ('labs', 6,  'June',      29500),
    ('library', 7,  'July',      9500),  ('hostel', 7,  'July',      39000), ('academic', 7,  'July',      33000), ('cafeteria', 7,  'July',      7500), ('labs', 7,  'July',      27500),
    ('library', 8,  'August',    9000),  ('hostel', 8,  'August',    36000), ('academic', 8,  'August',    31000), ('cafeteria', 8,  'August',    7000), ('labs', 8,  'August',    21500),
    ('library', 9,  'September', 8500),  ('hostel', 9,  'September', 33000), ('academic', 9,  'September', 29000), ('cafeteria', 9,  'September', 6500), ('labs', 9,  'September', 19000),
    ('library', 10, 'October',   8500),  ('hostel', 10, 'October',   30000), ('academic', 10, 'October',   27000), ('cafeteria', 10, 'October',   6500), ('labs', 10, 'October',   20000),
    ('library', 11, 'November',  9000),  ('hostel', 11, 'November',  27000), ('academic', 11, 'November',  24000), ('cafeteria', 11, 'November',  7000), ('labs', 11, 'November',  21000),
    ('library', 12, 'December',  8500),  ('hostel', 12, 'December',  26000), ('academic', 12, 'December',  25000), ('cafeteria', 12, 'December',  6500), ('labs', 12, 'December',  15000)
)
insert into public.energy_readings (building_id, reading_year, month_num, month_name, kwh, recorded_by, is_public)
select
  b.id,
  2026,
  sr.month_num,
  sr.month_name,
  sr.kwh,
  null,
  true
from seed_rows sr
join public.buildings b on b.slug = sr.slug
on conflict do nothing;

-- 4. Energy saving tips (insert only if table is empty)
insert into public.energy_tips (icon, title, description, sort_order)
select v.icon, v.title, v.description, v.sort_order
from (
  values
    ('⚡', 'Switch off idle lights and fans', 'Turn off electrical appliances when leaving a room.', 1),
    ('♧',  'Use LED lighting',                'Replace conventional bulbs with energy-efficient LEDs.', 2),
    ('❄',  'Set AC to 24–25°C',               'Choose a comfortable and energy-conscious temperature.', 3),
    ('↯',  'Unplug idle chargers',            'Disconnect chargers and devices when not in use.', 4),
    ('☀',  'Use natural daylight',            'Make use of sunlight instead of unnecessary lighting.', 5),
    ('◷',  'Schedule lab shutdown',           'Switch off laboratory equipment after working hours.', 6)
) as v(icon, title, description, sort_order)
where not exists (select 1 from public.energy_tips);

-- Repair default tip labels if an earlier SQL run stored text with bad encoding.
update public.energy_tips as tip
set icon = seeded.icon, title = seeded.title
from (
  values
    ('⚡', 'Switch off idle lights and fans', 'Turn off electrical appliances when leaving a room.', 1),
    ('♧', 'Use LED lighting', 'Replace conventional bulbs with energy-efficient LEDs.', 2),
    ('❄', 'Set AC to 24–25°C', 'Choose a comfortable and energy-conscious temperature.', 3),
    ('↯', 'Unplug idle chargers', 'Disconnect chargers and devices when not in use.', 4),
    ('☀', 'Use natural daylight', 'Make use of sunlight instead of unnecessary lighting.', 5),
    ('◷', 'Schedule lab shutdown', 'Switch off laboratory equipment after working hours.', 6)
) as seeded(icon, title, description, sort_order)
where tip.sort_order = seeded.sort_order
  and tip.description = seeded.description;
