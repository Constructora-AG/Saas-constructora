-- ════════════════════════════════════════════════════════════════════════════
--  Cartera — informes mensuales generados desde SmartHome (mes calendario)
--  Desde nov 2026 el informe se genera automáticamente con los datos de SmartHome
--  (/api/cartera/informes/generar, regla en lib/cartera/informeSmarthome.ts).
--  Sale «borrador», con la cuota fija de Cascada Real (no está en SmartHome) propuesta, y se
--  actualiza cada día hasta que Operación lo aprueba y lo envía a Subgerencia («enviado»). Subgerencia
--  lo aprueba («aprobado») o lo devuelve («observado»; vuelve a actualizarse). La API valida quién hace qué.
--  Nadie edita a mano lo de SmartHome: la API solo acepta cambios en Cascada y los textos.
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
