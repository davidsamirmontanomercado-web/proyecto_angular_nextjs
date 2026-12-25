-- =============================================================================
-- Archivo: nextjs/supabase/migrations/20261224120000_perfiles_empresariales_nombre_default.sql
-- =============================================================================
-- QUÉ HACE
--   Asigna un valor por defecto a `public.perfiles_empresariales.nombre_empresa`.
--
-- POR QUÉ
--   Esa columna es NOT NULL y no tenía DEFAULT. El backend crea el "perfil vacío"
--   de un vendedor insertando SÓLO `usuario_id` (ver `resolverEmpresaVendedor`
--   en lib/api/empresa.ts, admin/usuarios, admin/solicitudes y el script de
--   diagnóstico). Sin DEFAULT, Postgres rechaza el INSERT con 23502
--   ("Failing row contains ..."), el vendedor queda sin perfil y el admin ve
--   "No se pudo crear el perfil empresarial".
--
--   El valor por defecto es un placeholder temporal; el vendedor lo reemplaza
--   cuando completa sus datos en Configuración.
--
-- IDEMPOTENTE: se puede ejecutar varias veces sin efectos secundarios.
-- =============================================================================

alter table public.perfiles_empresariales
  alter column nombre_empresa set default 'Mi tienda';
