import { cors, requireUser, leerCuerpoJson, mapErrorBD } from '@/lib/api/http';

// Notificaciones in-app del usuario. Todo requiere sesión: cada quien sólo ve
// y gestiona SUS notificaciones (RLS por usuario_id = auth.uid()). El backend
// las crea con service_role, así que aquí no se permite crear.
const CORS = cors('GET, PATCH, DELETE, OPTIONS');
const LIMITE = 40;

// Si la migración de notificaciones todavía no se aplicó, la tabla no existe.
// En ese caso no se rompe la campanita: se degrada a "sin notificaciones".
function faltaMigracion(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || mensaje.includes('does not exist');
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

// GET: últimas notificaciones del usuario + contador de no leídas.
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const { data, error } = await auth.db
      .from('notificaciones')
      .select('id, tipo, titulo, mensaje, enlace, leida, created_at')
      .eq('usuario_id', auth.usuario.id)
      .order('created_at', { ascending: false })
      .limit(LIMITE);

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { data: [], noLeidas: 0 }, 200);
      console.error('[Notificaciones GET] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    const { count, error: countErr } = await auth.db
      .from('notificaciones')
      .select('id', { count: 'exact', head: true })
      .eq('usuario_id', auth.usuario.id)
      .eq('leida', false);

    if (countErr) console.error('[Notificaciones GET] Error contando no leídas:', countErr.message);

    return CORS.json(request, { data: data ?? [], noLeidas: count ?? 0 }, 200);
  } catch (err) {
    console.error('[Notificaciones GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

// PATCH: marca como leída una notificación (`id`) o todas (`todas: true`).
export async function PATCH(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const marcarTodas = body['todas'] === true;
    const id = Number(body['id']);

    let query = auth.db
      .from('notificaciones')
      .update({ leida: true })
      .eq('usuario_id', auth.usuario.id);

    if (!marcarTodas) {
      if (!Number.isSafeInteger(id) || id <= 0) {
        return CORS.json(request, { error: 'Notificación no válida.' }, 400);
      }
      query = query.eq('id', id);
    }

    const { error } = await query;
    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { ok: true }, 200);
      console.error('[Notificaciones PATCH] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { ok: true }, 200);
  } catch (err) {
    console.error('[Notificaciones PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

// DELETE: limpia todas las notificaciones del usuario.
export async function DELETE(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const { error } = await auth.db
      .from('notificaciones')
      .delete()
      .eq('usuario_id', auth.usuario.id);

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { ok: true }, 200);
      console.error('[Notificaciones DELETE] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { ok: true }, 200);
  } catch (err) {
    console.error('[Notificaciones DELETE] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
