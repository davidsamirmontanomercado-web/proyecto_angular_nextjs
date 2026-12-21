-- =============================================================================
-- LiveMarket · BACKFILL DE public.usuarios (IDENTIDAD -> PERFIL DE NEGOCIO)
-- Archivo: nextjs/supabase/diagnostics/20261221_backfill_usuarios_rol.sql
-- =============================================================================
-- QUÉ HACE ESTE ARCHIVO
--   * BLOQUE A (SOLO LECTURA): fotografía el esquema real de public.usuarios y
--     detecta las identidades de auth.users que NO tienen fila en public.usuarios.
--   * BLOQUE B (ESCRITURA, IDEMPOTENTE Y NO DESTRUCTIVA): crea las filas que
--     faltan con rol/tipo_cuenta = 'comprador'. NUNCA actualiza ni borra filas
--     existentes; nunca cambia el rol de nadie.
--
-- POR QUÉ ES NECESARIO
--   La autorización de LiveMarket (backend Next.js) consulta SIEMPRE
--   public.usuarios.rol por el id del usuario autenticado (helper
--   `leerRolDeUsuario`, src/lib/api/rol.ts). Si una identidad de Supabase Auth
--   no tiene fila en public.usuarios, los endpoints protegidos responden 403
--   ("tu cuenta no tiene un perfil de negocio registrado"). Este script elimina
--   ese hueco para las cuentas existentes.
--
-- EFECTOS (revisar ANTES de ejecutar)
--   * Sólo INSERT. No hay UPDATE, DELETE, ALTER, DROP ni GRANT.
--   * `on conflict (id) do nothing`: si la fila ya existe, no la toca.
--   * El rol asignado a las filas nuevas es 'comprador' (mínimo privilegio). Si
--     una cuenta debía ser vendedor, se promueve después por el flujo normal de
--     solicitudes (no aquí).
--   * No afecta a LiveKit, compras, transmisiones ni a las filas existentes.
--
-- CÓMO USARLO
--   1. Supabase -> SQL Editor -> New query.
--   2. Ejecuta SOLO el BLOQUE A y lee los resultados.
--   3. Si el conteo de "faltantes" es > 0 y estás de acuerdo, ejecuta el BLOQUE B.
--   4. Vuelve a ejecutar el BLOQUE A: el conteo de faltantes debe quedar en 0.
--
-- NOTA SOBRE `rol`: el valor de negocio vive en public.usuarios.rol y su dominio
--   observado en el proyecto es ('comprador','vendedor','administrador'). Este
--   script NO inventa valores: escribe 'comprador'/'comprador'.
-- =============================================================================


-- =============================================================================
-- BLOQUE A · DIAGNÓSTICO (SOLO LECTURA)
-- =============================================================================

-- A.1) Esquema REAL de la columna del rol y del vínculo con auth.users.
--      Confirma nombre exacto, tipo, nulabilidad y valor por defecto.
select
  table_schema,
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'usuarios'
order by ordinal_position;

-- A.2) Restricciones de public.usuarios (PK, FKs y CHECKs).
--      Debe aparecer la FK usuarios.id -> auth.users.id (o equivalente) y, si
--      existe, el CHECK del dominio de `rol`.
select
  conname                                          as restriccion,
  contype                                          as tipo,
  pg_get_constraintdef(oid)                        as definicion
from pg_constraint
where conrelid = 'public.usuarios'::regclass
order by contype, conname;

-- A.3) Valores actuales de `rol` (dominio real en uso y conteos).
select rol, count(*) as total
from public.usuarios
group by rol
order by total desc;

-- A.4) Identidades de auth.users SIN fila en public.usuarios (los "faltantes").
select
  au.id            as auth_user_id,
  au.email,
  au.created_at
from auth.users au
left join public.usuarios u on u.id = au.id
where u.id is null
order by au.created_at;

-- A.5) Conteo de faltantes (para decidir si ejecutar el BLOQUE B).
select count(*) as identidades_sin_perfil
from auth.users au
left join public.usuarios u on u.id = au.id
where u.id is null;

-- A.6) Posibles duplicados de negocio por correo (informativo).
--      `id` es PK, así que no puede haber filas duplicadas por id; esto sólo
--      detecta cuentas repetidas por correo (normalmente la misma persona con
--      proveedor local + Google).
select lower(correo) as correo, count(*) as total, array_agg(id) as ids
from public.usuarios
where correo is not null
group by lower(correo)
having count(*) > 1
order by total desc;


-- =============================================================================
-- BLOQUE B · BACKFILL (ESCRITURA, IDEMPOTENTE)
-- =============================================================================
-- Crea una fila por cada identidad de auth.users que carezca de perfil.
-- El rol/tipo_cuenta por defecto es 'comprador' (mínimo privilegio).
-- `on conflict (id) do nothing` garantiza que NO se modifican filas existentes.
-- -----------------------------------------------------------------------------
insert into public.usuarios (id, nombre, correo, rol, tipo_cuenta)
select
  au.id,
  coalesce(
    nullif(au.raw_user_meta_data ->> 'nombre', ''),
    nullif(au.raw_user_meta_data ->> 'full_name', ''),
    nullif(au.raw_user_meta_data ->> 'name', ''),
    split_part(au.email, '@', 1)
  ) as nombre,
  au.email as correo,
  'comprador' as rol,
  'comprador' as tipo_cuenta
from auth.users au
left join public.usuarios u on u.id = au.id
where u.id is null
on conflict (id) do nothing;

-- Verificación posterior: vuelve a ejecutar A.5. Debe devolver 0.
-- =============================================================================
