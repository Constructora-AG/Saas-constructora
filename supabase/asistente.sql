create table if not exists public.asistente_conversaciones (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null,
  titulo text not null default 'Nueva conversación',
  mensajes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists asistente_conv_usuario_idx on public.asistente_conversaciones (usuario_id, updated_at desc);
alter table public.asistente_conversaciones enable row level security;
grant all on public.asistente_conversaciones to service_role;

create or replace function public.asistente_consulta(q text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; s text;
begin
  s := btrim(q);
  if s !~* '^(select|with)\s' then raise exception 'Solo se permiten consultas SELECT'; end if;
  if s ~ ';' or s ~* '\m(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|pg_sleep|set_config|dblink)\M' then
    raise exception 'Consulta no permitida (solo lectura)';
  end if;
  perform set_config('transaction_read_only', 'on', true);
  perform set_config('statement_timeout', '25000', true);
  execute 'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (' || s || ') z limit 300) t' into r;
  return r;
end $$;
revoke all on function public.asistente_consulta(text) from public, anon, authenticated;
grant execute on function public.asistente_consulta(text) to service_role;

-- asistente_consulta ejecuta SQL escrito por la IA y, por ser security definer,
-- corre con los permisos de su dueño. Si el dueño fuera postgres, la única
-- barrera sería el filtro de texto de lib/asistente/alcance.ts, que se puede
-- esquivar (comillas, escapes Unicode, SQL armado como texto) para leer
-- auth.users, app_config o vault. El dueño pasa a ser asistente_lector, que
-- solo puede leer las tablas de negocio. Mantén la lista igual a AREA_TABLAS.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'asistente_lector') then
    create role asistente_lector nologin nobypassrls;
  end if;
end $$;
-- Quien aplica este archivo debe poder actuar como el dueño para
-- cambiarlo y para volver a ejecutar el create or replace de arriba.
grant asistente_lector to current_user;
grant usage on schema public to asistente_lector;

do $$
declare
  t text;
  tipo "char";
begin
  foreach t in array array[
    'cartera', 'cartera_gestion', 'gestion_log', 'cobradores', 'sh_cuotas', 'sh_abonos', 'sh_eventos', 'v_actividad_cobrador',
    'sh_prospectos', 'sh_contactos', 'mk_leads', 'mk_inversion',
    'aaa_prefacturas', 'aaa_facturas', 'transporte_kv'
  ] loop
    select c.relkind into tipo from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname = t;
    -- transporte_kv puede vivir en otro Supabase (TRANSPORTE_SUPABASE_URL).
    continue when tipo is null;
    execute format('grant select on public.%I to asistente_lector', t);
    -- Las tablas con RLS activo y sin política devolverían cero filas al rol.
    -- La política no tiene efecto en tablas sin RLS ni abre nada a anon.
    if tipo in ('r', 'p') then
      execute format('drop policy if exists asistente_lector_lectura on public.%I', t);
      execute format('create policy asistente_lector_lectura on public.%I for select to asistente_lector using (true)', t);
    end if;
  end loop;
end $$;

-- Postgres exige CREATE en el esquema al nuevo dueño solo en el momento del cambio.
grant create on schema public to asistente_lector;
alter function public.asistente_consulta(text) owner to asistente_lector;
revoke create on schema public from asistente_lector;
create table if not exists public.app_config (
  clave text primary key,
  valor jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.app_config enable row level security;
grant all on public.app_config to service_role;
