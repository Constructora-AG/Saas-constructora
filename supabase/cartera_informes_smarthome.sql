-- ════════════════════════════════════════════════════════════════════════════
--  Cartera — informes mensuales generados desde SmartHome (mes calendario)
--  Desde nov 2026 el informe se genera automáticamente con los datos de SmartHome
--  (/api/cartera/informes/generar, regla en lib/cartera/informeSmarthome.ts).
--  Queda en borrador: cartera completa Cascada Real (no está en SmartHome) y el
--  análisis, lo envía, y subgerencia lo aprueba o lo devuelve. Las cifras de
--  SmartHome se actualizan cada día con SmartHome hasta que el informe se aprueba
--  (ahí quedan fijas); nadie las edita a mano: la API solo acepta cambios en Cascada.
--  Los informes anteriores siguen como «manual» (Aqua en dos etapas).
--
--  Ejecutar en Supabase > SQL Editor ANTES de desplegar el código que lo usa:
--  la lista de informes lee estas columnas.
-- ════════════════════════════════════════════════════════════════════════════

alter table cartera_informes add column if not exists origen text not null default 'manual'
  check (origen in ('manual', 'smarthome'));
-- Período del informe: del primero al último día del mes.
alter table cartera_informes add column if not exists corte_desde date;
alter table cartera_informes add column if not exists corte_hasta date;
alter table cartera_informes add column if not exists generado_at timestamptz;
-- Lo que respalda las cifras (se recalcula con ellas): pagos del período, crédito, ventas por revisar.
alter table cartera_informes add column if not exists detalle jsonb;
