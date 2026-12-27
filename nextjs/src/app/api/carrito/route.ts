import { cors, requireUser, leerCuerpoJson, mapErrorBD } from '@/lib/api/http';

const CORS = cors('POST, DELETE, OPTIONS');

// =============================================================================
// Carrito del comprador autenticado.
// -----------------------------------------------------------------------------
// Guarda en el servidor el carrito del usuario para poder recordarle por
// correo/notificación los productos que dejó sin comprar (carrito abandonado).
// Sólo trabaja con el token del propio usuario (RLS por auth.uid()).
// =============================================================================

interface ItemEntrada {
  producto_id?: string;
  vendedor_id?: string;
  nombre?: string;
  imagen?: string | null;
  cantidad?: number;
  precio_unitario?: number;
}

interface ItemCarrito {
  producto_id: string;
  vendedor_id: string | null;
  nombre: string;
  imagen: string | null;
  cantidad: number;
  precio_unitario: number;
}

/** Normaliza y valida los items que llegan del cliente. El total se recalcula
 *  en el servidor (no se confía en el monto enviado por el navegador). */
function normalizarItems(raw: unknown): { items: ItemCarrito[]; total: number; count: number } {
  const lista = Array.isArray(raw) ? (raw as ItemEntrada[]) : [];
  const items: ItemCarrito[] = [];
  let total = 0;
  let count = 0;

  for (const it of lista) {
    const productoId = String(it?.producto_id ?? '').trim();
    const cantidad = Math.floor(Number(it?.cantidad) || 0);
    const precio = Number(it?.precio_unitario) || 0;
    if (!productoId || cantidad < 1 || precio < 0) continue;

    total += precio * cantidad;
    count += cantidad;
    items.push({
      producto_id: productoId,
      vendedor_id: it?.vendedor_id ? String(it.vendedor_id) : null,
      nombre: String(it?.nombre ?? '').slice(0, 200),
      imagen: it?.imagen ? String(it.imagen).slice(0, 500) : null,
      cantidad,
      precio_unitario: precio,
    });
  }

  return { items, total: Math.round(total * 100) / 100, count };
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

/** Guarda/actualiza el carrito del usuario. Si queda vacío, lo elimina. */
export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  let body: any;
  try {
    body = await leerCuerpoJson(request);
  } catch {
    return CORS.json(request, { error: 'Cuerpo de la solicitud inválido.' }, 400);
  }

  const { items, total, count } = normalizarItems(body?.items);

  try {
    if (!items.length) {
      await auth.db.from('carritos').delete().eq('usuario_id', auth.usuario.id);
      return CORS.json(request, { data: null, message: 'Carrito vacío.' }, 200);
    }

    const { error } = await auth.db.from('carritos').upsert(
      {
        usuario_id: auth.usuario.id,
        items,
        items_count: count,
        total,
        estado: 'activo',
        recordatorio_enviado: false,
        recordatorio_enviado_at: null,
        actualizado_at: new Date().toISOString(),
      },
      { onConflict: 'usuario_id' }
    );

    if (error) {
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo guardar el carrito.' }, mapped?.status || 500);
    }

    return CORS.json(request, { data: { items_count: count, total } }, 200);
  } catch (err) {
    console.error('[Carrito POST] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

/** Marca el carrito como convertido (ya generó un pedido): no se recuerda más. */
export async function DELETE(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    await auth.db
      .from('carritos')
      .update({
        estado: 'convertido',
        recordatorio_enviado: true,
        actualizado_at: new Date().toISOString(),
      })
      .eq('usuario_id', auth.usuario.id);

    return CORS.json(request, { message: 'Carrito limpiado.' }, 200);
  } catch (err) {
    console.error('[Carrito DELETE] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
