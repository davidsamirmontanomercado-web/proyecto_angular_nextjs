import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminSupabase } from '@/lib/supabase/server';

/**
 * Resolución centralizada del perfil empresarial de un VENDEDOR autenticado.
 *
 * Conceptos separados (no confundir):
 *   * `public.usuarios.rol`         -> qué PERMISOS tiene la cuenta.
 *   * `public.perfiles_empresariales` -> los DATOS COMERCIALES del negocio.
 * Un vendedor puede tener rol y, además, un perfil empresarial asociado. Tener
 * rol `vendedor` NO garantiza que el registro empresarial ya exista.
 *
 * Relación: `public.perfiles_empresariales.usuario_id = auth.users.id`
 * (= `public.usuarios.id`), el UUID del usuario autenticado.
 */

export interface EmpresaVendedor {
  id: string;
  nombre_empresa: string | null;
  /** El resto de columnas del perfil (descripcion, ubicacion, etc.) quedan disponibles. */
  [clave: string]: unknown;
}

export type ResolucionEmpresa =
  | { ok: true; empresa: EmpresaVendedor | null; creada: boolean }
  | { ok: false; mensaje: string };

async function leerEmpresa(
  db: SupabaseClient,
  userId: string
): Promise<{ error: unknown; empresa: EmpresaVendedor | null; total: number }> {
  const { data, error } = await db
    .from('perfiles_empresariales')
    .select('*')
    .eq('usuario_id', userId)
    .limit(2);

  if (error) return { error, empresa: null, total: 0 };
  const filas = (data ?? []) as EmpresaVendedor[];
  return { error: null, empresa: filas[0] ?? null, total: filas.length };
}

/**
 * Devuelve el perfil empresarial del usuario autenticado.
 *
 * 1. Lee `perfiles_empresariales` filtrando SIEMPRE por `usuario_id = userId`.
 * 2. Si con el token del usuario (RLS) no aparece, reintenta con el cliente de
 *    servicio —con el mismo filtro por identidad— para que una política RLS no
 *    oculte un perfil que SÍ existe (así se recupera sin volver a registrarlo).
 * 3. Si de verdad no existe y `crear` es true, crea UN perfil vacío de forma
 *    idempotente. Es el estado "vendedor sin datos de negocio aún", idéntico al
 *    que produce la aprobación de solicitudes. No se crean duplicados.
 *
 * Nunca se acepta un `usuario_id` del cliente: el filtro es la identidad de la
 * sesión validada.
 */
export async function resolverEmpresaVendedor(
  dbUsuario: SupabaseClient,
  userId: string,
  opciones: { crear?: boolean } = {}
): Promise<ResolucionEmpresa> {
  // 1) Lectura con el token del propio usuario (RLS activo).
  const propia = await leerEmpresa(dbUsuario, userId);
  if (propia.error) {
    console.error('[Empresa] No se pudo leer el perfil empresarial:', propia.error);
    return { ok: false, mensaje: 'No se pudo consultar tu perfil empresarial. Intenta de nuevo.' };
  }
  if (propia.empresa) {
    if (propia.total > 1) {
      console.warn(
        `[Empresa] El usuario ${userId} tiene ${propia.total} perfiles empresariales; se usa el primero.`
      );
    }
    return { ok: true, empresa: propia.empresa, creada: false };
  }

  // 2) No visible con RLS: reintento con el cliente de servicio (sólo lectura,
  //    filtrada por la identidad autenticada) para recuperar un perfil existente.
  let admin: SupabaseClient | null = null;
  try {
    admin = await createAdminSupabase();
  } catch (e) {
    console.warn('[Empresa] Cliente de servicio no disponible:', e);
    admin = null;
  }

  if (admin) {
    const porServicio = await leerEmpresa(admin, userId);
    if (porServicio.empresa) {
      return { ok: true, empresa: porServicio.empresa, creada: false };
    }
  }

  // 3) No existe: crear uno vacío (idempotente) sólo si se solicita.
  if (!opciones.crear || !admin) {
    return { ok: true, empresa: null, creada: false };
  }

  const { data, error } = await admin
    .from('perfiles_empresariales')
    .insert({ usuario_id: userId })
    .select('*')
    .maybeSingle();

  if (error) {
    console.error('[Empresa] No se pudo crear el perfil empresarial vacío:', error);
    return { ok: false, mensaje: 'No se pudo preparar tu perfil empresarial. Intenta de nuevo.' };
  }

  return { ok: true, empresa: (data as EmpresaVendedor) ?? null, creada: true };
}
