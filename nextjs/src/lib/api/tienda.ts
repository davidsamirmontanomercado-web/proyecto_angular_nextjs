import { createAdminSupabase } from '@/lib/supabase/server';

export type ResultadoBloqueoTienda =
  | { ok: true; bloqueada: boolean; motivo: string | null }
  | { ok: false; mensaje: string };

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
