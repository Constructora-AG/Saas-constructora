-- ════════════════════════════════════════════════════════════════════════════
--  Vigencia de lo sincronizado desde SmartHome (cartera, sh_cuotas, sh_abonos)
--  Las sincronizaciones solo hacían upsert: las ventas desistidas o anuladas y
--  los pagos de planes rehechos se quedaban como vigentes (mora inflada, pagos
--  contados dos veces). Ahora se marcan, sin borrarlos:
--    · /api/cartera/sync marca las ventas que getSales ya no devuelve y, con
--      ellas, sus cuotas y pagos (motivo 'venta_retirada').
--    · /api/cuotas/sync marca las cuotas y pagos que ya no están en el plan de
--      una venta vigente (motivo 'retirado_del_plan').
--  Si SmartHome vuelve a devolver el registro, el upsert lo reactiva.
--  Regla en lib/smarthome/vigencia.ts.
--
--  Ejecutar en Supabase > SQL Editor ANTES de desplegar el código que lo usa:
--  las sincronizaciones, /cartera, /recaudo, marketing, la referencia de
--  informes y el asistente/conector MCP escriben o leen estas columnas.
--  Con los valores por defecto todo queda vigente hasta la siguiente sincronización.
-- ════════════════════════════════════════════════════════════════════════════

alter table cartera   add column if not exists vigente     boolean not null default true;
-- Cuándo la sincronización notó que SmartHome ya no la devuelve (no es la fecha del desistimiento).
alter table cartera   add column if not exists retirado_at timestamptz;

alter table sh_cuotas add column if not exists vigente       boolean not null default true;
alter table sh_cuotas add column if not exists retirado_at   timestamptz;
alter table sh_cuotas add column if not exists motivo_retiro text
  check (motivo_retiro in ('venta_retirada', 'retirado_del_plan'));

alter table sh_abonos add column if not exists vigente       boolean not null default true;
alter table sh_abonos add column if not exists retirado_at   timestamptz;
alter table sh_abonos add column if not exists motivo_retiro text
  check (motivo_retiro in ('venta_retirada', 'retirado_del_plan'));

-- Las sincronizaciones buscan por venta los registros vigentes.
create index if not exists sh_cuotas_prospect_vigente_idx on sh_cuotas (prospect_id) where vigente;
create index if not exists sh_abonos_prospect_vigente_idx on sh_abonos (prospect_id) where vigente;
create index if not exists cartera_project_vigente_idx on cartera (project_code) where vigente;
