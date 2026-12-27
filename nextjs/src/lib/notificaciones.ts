import type { SupabaseClient } from '@supabase/supabase-js';

// =============================================================================
// Centro de notificaciones in-app.
// Las rutas de negocio (pedidos, pagos, cupones) llaman a estas funciones para
// dejar un aviso al usuario afectado. Se insertan con el cliente service_role
// (admin), por lo que la tabla no necesita política de INSERT: los usuarios no
// pueden fabricar avisos.
//
// Es "best-effort": si la migración aún no se aplicó o la inserción falla, NO
// se rompe el flujo principal (crear un pedido, liberar un pago, etc.).
// =============================================================================

export type TipoNotificacion =
  | 'nuevo_pedido'
  | 'cupon_usado'
  | 'estado_pedido'
  | 'pago'
  | 'pago_liberado'
  | 'carrito'
  | 'sistema';

export interface NuevaNotificacion {
  usuario_id: string;
  tipo: TipoNotificacion;
  titulo: string;
  mensaje?: string;
  enlace?: string;
}

// La tabla puede no existir todavía (migración pendiente): se degrada en silencio.
function faltaMigracion(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || mensaje.includes('does not exist');
}

/** Crea una notificación. Nunca lanza: registra el fallo y continúa. */
export async function crearNotificacion(db: SupabaseClient, n: NuevaNotificacion): Promise<void> {
  await crearNotificaciones(db, [n]);
}

/** Crea varias notificaciones de una sola vez (ignora las inválidas). */
export async function crearNotificaciones(db: SupabaseClient, lista: NuevaNotificacion[]): Promise<void> {
  const filas = (lista || []).filter((n) => n && n.usuario_id && n.titulo);
  if (!filas.length) return;

  try {
    const { error } = await db.from('notificaciones').insert(
      filas.map((n) => ({
        usuario_id: n.usuario_id,
        tipo: n.tipo,
        titulo: n.titulo,
        mensaje: n.mensaje ?? null,
        enlace: n.enlace ?? null,
      }))
    );
    if (error) {
      if (faltaMigracion(error)) return;
      console.error('[Notificaciones] No se pudieron crear:', error.message);
    }
  } catch (err) {
    console.error('[Notificaciones] Error inesperado:', err);
  }
}
