import { cors, requireUser, leerCuerpoJson, mapErrorBD, UUID_RE } from '@/lib/api/http';

// Favoritos (lista de deseos) del comprador. Todo requiere sesión: cada quien
// sólo puede leer/crear/borrar SUS favoritos (RLS por usuario_id = auth.uid()).
const CORS = cors('GET, POST, DELETE, OPTIONS');

// Si la migración de favoritos todavía no se aplicó en Supabase, la tabla no
// existe. En ese caso no se rompe la tienda: se degrada a "sin favoritos".
function faltaMigracion(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || mensaje.includes('does not exist');
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

// GET: lista los favoritos del usuario actual (con los datos del producto).
// Devuelve también `ids` para marcado rápido de corazones en la tienda.
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const { data, error } = await auth.db
      .from('favoritos')
      .select(
        'producto_id, created_at, productos ( id, nombre, precio, imagenes, vendedor_id, categoria )'
      )
      .eq('usuario_id', auth.usuario.id)
      .order('created_at', { ascending: false });

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { data: [], ids: [] }, 200);
      console.error('[Favoritos GET] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    const ids = (data ?? []).map((f) => f.producto_id as string);
    return CORS.json(request, { data: data ?? [], ids }, 200);
  } catch (err) {
    console.error('[Favoritos GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

// POST: agrega un producto a favoritos. Si ya estaba, lo reporta sin romper.
export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const productoId = typeof body['producto_id'] === 'string' ? body['producto_id'].trim() : '';

    if (!UUID_RE.test(productoId)) {
      return CORS.json(request, { error: 'El producto no es válido.' }, 400);
    }

    const { error } = await auth.db.from('favoritos').insert({
      usuario_id: auth.usuario.id,
      producto_id: productoId
    });

    if (error) {
      // 23505 = ya existe (unique usuario_id + producto_id): se trata como éxito.
      if (error.code === '23505') {
        return CORS.json(request, { favorito: true }, 200);
      }
      if (faltaMigracion(error)) {
        return CORS.json(request, { error: 'Los favoritos aún no están disponibles. Intenta más tarde.' }, 503);
      }
      console.error('[Favoritos POST] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { favorito: true }, 201);
  } catch (err) {
    console.error('[Favoritos POST] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

// DELETE: quita un producto de favoritos. Se identifica el producto por
// `producto_id` (query string) o por cuerpo JSON.
export async function DELETE(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const { searchParams } = new URL(request.url);
    let productoId = (searchParams.get('producto_id') || '').trim();

    if (!productoId) {
      const body = (await leerCuerpoJson(request)) ?? {};
      productoId = typeof body['producto_id'] === 'string' ? body['producto_id'].trim() : '';
    }

    if (!UUID_RE.test(productoId)) {
      return CORS.json(request, { error: 'El producto no es válido.' }, 400);
    }

    const { error } = await auth.db
      .from('favoritos')
      .delete()
      .eq('usuario_id', auth.usuario.id)
      .eq('producto_id', productoId);

    if (error) {
      if (faltaMigracion(error)) return CORS.json(request, { favorito: false }, 200);
      console.error('[Favoritos DELETE] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { favorito: false }, 200);
  } catch (err) {
    console.error('[Favoritos DELETE] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
