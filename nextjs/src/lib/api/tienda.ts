import { createAdminSupabase } from '@/lib/supabase/server';
import { leerRolDeUsuario } from '@/lib/api/rol';
import type { AuthResult } from '@/lib/api/http';

export type ResultadoBloqueoTienda =
  | { ok: true; bloqueada: boolean; motivo: string | null }
  | { ok: false; mensaje: string };

export type ResultadoGuardiaTienda =
  | { ok: true }
  | { ok: false; status: number; mensaje: string };

/**
 * Guardia reutilizable para las acciones del vendedor: rechaza la operación con
 * 403 si el usuario autenticado es un vendedor cuya tienda fue bloqueada por un
 * administrador. Se aplica en TODAS las rutas de escritura del vendedor para que
 * el bloqueo no dependa sólo de la interfaz Angular (defensa en profundidad).
 */
export async function exigirTiendaActiva(auth: AuthResult): Promise<ResultadoGuardiaTienda> {
  if (!auth.ok) return auth;

  const lectura = await leerRolDeUsuario(auth.db, auth.usuario.id);
  if (!lectura.ok) {
    return { ok: false, status: 503, mensaje: lectura.mensaje };
  }

  if (lectura.rol === 'vendedor' && lectura.tiendaBloqueada) {
    return {
      ok: false,
      status: 403,
      mensaje: lectura.tiendaBloqueoMotivo
        ? `Tu tienda está bloqueada (motivo: ${lectura.tiendaBloqueoMotivo}). No puedes realizar esta acción.`
        : 'Tu tienda está bloqueada. No puedes realizar esta acción. Contacta a soporte.'
    };
  }

  return { ok: true };
}

export async function consultarBloqueoTienda(usuarioId: string): Promise<ResultadoBloqueoTienda> {
  try {
    const admin = await createAdminSupabase();
    const { data, error } = await admin
      .from('usuarios')
      .select('tienda_bloqueada, tienda_bloqueo_motivo')
      .eq('id', usuarioId)
      .maybeSingle();

    if (error || !data) {
      console.error('[Tienda] No se pudo comprobar el estado de la tienda:', error);
      return {
        ok: false,
        mensaje: 'No se pudo comprobar el estado de la tienda. Intenta de nuevo más tarde.'
      };
    }

    return {
      ok: true,
      bloqueada: data.tienda_bloqueada === true,
      motivo: data.tienda_bloqueo_motivo ?? null
    };
  } catch (error) {
    console.error('[Tienda] Error comprobando bloqueo:', error);
    return {
      ok: false,
      mensaje: 'No se pudo comprobar el estado de la tienda. Intenta de nuevo más tarde.'
    };
  }
}
