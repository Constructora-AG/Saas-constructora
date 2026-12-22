-- ════════════════════════════════════════════════════════════════════════════
--  sh_abonos.primera_vez_at — cuándo la sincronización vio cada pago por primera vez
--  SmartHome permite registrar pagos días o semanas después, con la fecha del pago
--  (ej. $10M registrados el 6 de octubre con fecha de agosto). El informe mensual
--  generado marca los pagos que entraron después del cierre del mes
--  (lib/cartera/informeSmarthome.ts), para que se vea qué cambió al actualizarse.
--
--  La columna se crea vacía y luego toma now() solo para los pagos nuevos: los que
--  ya existen quedan sin el dato (no se sabe cuándo entraron) y no se marcan.
--  /api/cuotas/sync no envía esta columna, así que el upsert conserva la primera fecha.
--
--  Ejecutar en Supabase > SQL Editor ANTES de desplegar el código que la lee.
-- ════════════════════════════════════════════════════════════════════════════

alter table sh_abonos add column if not exists primera_vez_at timestamptz;
alter table sh_abonos alter column primera_vez_at set default now();
