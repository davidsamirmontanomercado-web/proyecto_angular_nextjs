import { cors, requireUser, leerCuerpoJson, mapErrorBD } from '@/lib/api/http';

const CORS = cors('PATCH, DELETE, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

function idValido(id: string): boolean {
  return /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const { id } = await params;
  if (!idValido(id)) return CORS.json(request, { error: 'La reseña no es válida.' }, 400);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const cambios: Record<string, unknown> = {};

    if (body['calificacion'] !== undefined) {
      const calificacion = Number(body['calificacion']);
      if (!Number.isInteger(calificacion) || calificacion < 1 || calificacion > 5) {
        return CORS.json(request, { error: 'La calificación debe estar entre 1 y 5 estrellas.' }, 400);
      }
      cambios['calificacion'] = calificacion;
    }

    if (body['comentario'] !== undefined) {
      const comentario = typeof body['comentario'] === 'string' ? body['comentario'].trim() : '';
      if (comentario.length > 600) {
        return CORS.json(request, { error: 'El comentario no puede superar los 600 caracteres.' }, 400);
      }
      cambios['comentario'] = comentario || null;
    }

    if (!Object.keys(cambios).length) {
      return CORS.json(request, { error: 'No hay cambios para guardar.' }, 400);
    }

    // RLS sólo permite actualizar la reseña propia; si no es del usuario, la
    // operación afecta 0 filas y se responde 404.
    const { data, error } = await auth.db
      .from('resenas')
      .update(cambios)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) {
      console.error('[Resena PATCH] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    if (!data) {
      return CORS.json(request, { error: 'La reseña no existe o no es tuya.' }, 404);
    }

    return CORS.json(request, { data, message: 'Reseña actualizada.' }, 200);
  } catch (err) {
    console.error('[Resena PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const { id } = await params;
  if (!idValido(id)) return CORS.json(request, { error: 'La reseña no es válida.' }, 400);

  try {
    // RLS sólo permite borrar la reseña propia.
    const { data, error } = await auth.db
      .from('resenas')
      .delete()
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('[Resena DELETE] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    if (!data) {
      return CORS.json(request, { error: 'La reseña no existe o no es tuya.' }, 404);
    }

    return CORS.json(request, { message: 'Reseña eliminada.' }, 200);
  } catch (err) {
    console.error('[Resena DELETE] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
