import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Roles de NEGOCIO reales del sistema. Coinciden con los valores almacenados en
 * `public.usuarios.rol`. No se inventan roles nuevos: si apareciera otro valor
 * en la base de datos, se degrada de forma segura a 'comprador'.
 */
export const ROLES_VALIDOS = ['comprador', 'vendedor', 'administrador'] as const;
export type Rol = (typeof ROLES_VALIDOS)[number];

/** Normaliza cualquier valor al conjunto real de roles. */
export function normalizarRol(valor: unknown): Rol {
  const r = typeof valor === 'string' ? valor.trim().toLowerCase() : '';
  if (r === 'admin') return 'administrador';
  return (ROLES_VALIDOS as readonly string[]).includes(r) ? (r as Rol) : 'comprador';
}

export type LecturaRol =
  | {
      ok: true;
      rol: Rol;
      existeRegistro: boolean;
      /** `true` si la tienda del vendedor fue suspendida por un administrador. */
      tiendaBloqueada: boolean;
      /** Motivo administrativo del bloqueo (sólo cuando `tiendaBloqueada`). */
      tiendaBloqueoMotivo: string | null;
    }
  | { ok: false; mensaje: string };

/**
 * ÚNICA estrategia centralizada para obtener el rol del usuario autenticado.
 *
 * Fuente de verdad: la columna `rol` de `public.usuarios`. El registro se
 * relaciona con la identidad de Supabase Auth por `usuarios.id = auth.users.id`
 * (en este proyecto `usuarios.id` ES el UUID de Auth; no existe `auth_user_id`).
 *
 * Nunca se usa `user_metadata` (la puede editar el propio titular) ni valores
 * enviados por el cliente. `app_metadata` tampoco: el rol de autorización vive
 * en la tabla.
 *
 * - Si la fila no existe, `existeRegistro` es false (el llamador decide: las
 *   operaciones protegidas deben rechazarse).
 * - Si `rol` es NULL o un valor desconocido, se resuelve como 'comprador'.
 */
export async function leerRolDeUsuario(
  db: SupabaseClient,
  usuarioId: string
): Promise<LecturaRol> {
  const { data, error } = await db
    .from('usuarios')
    .select('rol, tienda_bloqueada, tienda_bloqueo_motivo')
    .eq('id', usuarioId)
    .maybeSingle();

  if (error) {
    console.error('[Rol] No se pudo consultar public.usuarios:', error);
    return {
      ok: false,
      mensaje: 'No se pudo verificar el rol de tu cuenta. Intenta de nuevo.'
    };
  }

  if (!data) {
    return {
      ok: true,
      rol: 'comprador',
      existeRegistro: false,
      tiendaBloqueada: false,
      tiendaBloqueoMotivo: null
    };
  }

  return {
    ok: true,
    rol: normalizarRol(data.rol),
    existeRegistro: true,
    tiendaBloqueada: data.tienda_bloqueada === true,
    tiendaBloqueoMotivo: data.tienda_bloqueo_motivo ?? null
  };
}
