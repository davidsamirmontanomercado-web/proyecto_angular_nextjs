import { cors, requireUser, leerCuerpoJson } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';
import { resolverCupon, type ItemCupon } from '@/lib/cupones';

// Validación de un cupón por parte del comprador antes de pagar. Lee el cupón
// con el cliente admin (el comprador no tiene acceso a la tabla por RLS) y
// recalcula el descuento con los precios reales del servidor.
const CORS = cors('POST, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  try {
    const body = (await leerCuerpoJson(request)) ?? {};
    const codigo = body['codigo'];
    const itemsRaw = body['items'];

    if (!Array.isArray(itemsRaw) || !itemsRaw.length || itemsRaw.length > 50) {
      return CORS.json(request, { error: 'No hay productos para aplicar el cupón.' }, 400);
    }

    const items: ItemCupon[] = [];
    for (const it of itemsRaw) {
      const productoId = typeof it?.producto_id === 'string' ? it.producto_id.trim() : String(it?.producto_id ?? '').trim();
      const cantidad = Number(it?.cantidad);
      if (!productoId || !Number.isSafeInteger(cantidad) || cantidad <= 0 || cantidad > 100) {
        return CORS.json(request, { error: 'Hay productos o cantidades no válidas.' }, 400);
      }
      items.push({ producto_id: productoId, cantidad });
    }

    const admin = await createAdminSupabase();
    const resultado = await resolverCupon(admin, codigo, items);

    if (!resultado.ok) {
      return CORS.json(request, { error: resultado.mensaje }, resultado.status);
    }

    return CORS.json(
      request,
      {
        cupon: {
          codigo: resultado.cupon.codigo,
          tipo: resultado.cupon.tipo,
          valor: resultado.cupon.valor,
          vendedor_id: resultado.cupon.vendedor_id,
          vendedor_nombre: resultado.cupon.vendedor_nombre
        },
        descuento: resultado.cupon.descuento,
        subtotal_vendedor: resultado.cupon.subtotalVendedor,
        message: `Cupón aplicado: ahorras $${resultado.cupon.descuento.toLocaleString('es-CO')}.`
      },
      200
    );
  } catch (err) {
    console.error('[Cupones validar] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}
