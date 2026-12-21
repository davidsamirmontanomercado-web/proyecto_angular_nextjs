-- =============================================================================
-- LiveMarket · PERFIL EMPRESARIAL FALTANTE (rol vendedor sin registro de negocio)
-- Archivo: nextjs/supabase/diagnostics/20261221_reparar_perfiles_empresariales.sql
-- =============================================================================
-- QUÉ HACE ESTE ARCHIVO
--   * BLOQUE A (SOLO LECTURA): muestra el esquema real de
--     public.perfiles_empresariales, sus políticas RLS, los vendedores que NO
--     tienen perfil empresarial y los perfiles duplicados.
--   * BLOQUE B (ESCRITURA, IDEMPOTENTE Y NO DESTRUCTIVA): crea el perfil
--     empresarial que falta para las cuentas con rol='vendedor'. NUNCA cambia el
--     rol, NUNCA borra, NUNCA duplica ni pisa perfiles existentes.
--
-- POR QUÉ ES NECESARIO
--   El rol (`public.usuarios.rol`) y el perfil empresarial
--   (`public.perfiles_empresariales`) son conceptos DISTINTOS. La tabla
--   `perfiles_empresariales` se relaciona por `usuario_id = auth.users.id`
--   (= `usuarios.id`). Cuando una cuenta se promueve a 'vendedor' sin pasar por
--   el flujo de solicitudes (que hace el upsert del perfil), queda con rol
--   vendedor pero SIN fila de perfil; las rutas de productos/transmisiones
--   respondían "Tu cuenta no tiene un perfil empresarial" (409). El backend ya
--   fue corregido para recuperar/crear ese perfil al vuelo; este script repara
--   de forma masiva los registros ya existentes.
--
-- EFECTOS (revisar ANTES de ejecutar)
--   * Sólo INSERT (en el BLOQUE B). No hay UPDATE, DELETE, ALTER ni DROP.
--   * Sólo se crea el perfil para cuentas rol='vendedor' que no lo tengan.
--   * No se toca `public.usuarios.rol` ni ningún otro dato.
--
-- CÓMO USARLO
--   1. Supabase -> SQL Editor -> New query.
--   2. Ejecuta SOLO el BLOQUE A y lee los resultados.
--   3. Si hay vendedores sin perfil y estás de acuerdo, ejecuta el BLOQUE B.
--   4. Vuelve a ejecutar A.3: el resultado debe quedar en 0.
-- =============================================================================


-- =============================================================================
-- BLOQUE A · DIAGNÓSTICO (SOLO LECTURA)
-- =============================================================================

-- A.1 · Esquema real de la tabla de perfiles empresariales.
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'perfiles_empresariales'
order by ordinal_position;

-- A.2 · ¿RLS habilitado? (t)
select relrowsecurity
from pg_class
where oid = 'public.perfiles_empresariales'::regclass;

-- A.3 · Políticas RLS de la tabla (debe existir una que permita al dueño leer
--       su propio perfil: usuario_id = auth.uid()).
select policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename = 'perfiles_empresariales';

-- A.4 · Vendedores SIN perfil empresarial (causa del mensaje reportado).
select u.id, u.correo, u.rol, u.fecha_registro
from public.usuarios u
left join public.perfiles_empresariales pe on pe.usuario_id = u.id
where u.rol = 'vendedor'
  and pe.id is null
order by u.fecha_registro;

-- A.5 · Perfiles empresariales DUPLICADOS por usuario (rompen .maybeSingle()).
select usuario_id, count(*) as total
from public.perfiles_empresariales
group by usuario_id
having count(*) > 1
order by total desc;


-- =============================================================================
-- BLOQUE B · REPARACIÓN (ESCRITURA, IDEMPOTENTE Y NO DESTRUCTIVA)
-- =============================================================================

-- B.1 · Crear el perfil vacío que falta para cada vendedor.
--       `id` se omite: la tabla lo genera (igual que el backend).
--       Si el perfil ya existe, el `not exists` impide duplicarlo.
insert into public.perfiles_empresariales (usuario_id)
select u.id
from public.usuarios u
where u.rol = 'vendedor'
  and not exists (
    select 1
    from public.perfiles_empresariales pe
    where pe.usuario_id = u.id
  );


-- =============================================================================
-- BLOQUE C · VERIFICACIÓN (tras ejecutar el BLOQUE B, debe dar 0)
-- =============================================================================

select count(*) as vendedores_sin_perfil
from public.usuarios u
left join public.perfiles_empresariales pe on pe.usuario_id = u.id
where u.rol = 'vendedor'
  and pe.id is null;
