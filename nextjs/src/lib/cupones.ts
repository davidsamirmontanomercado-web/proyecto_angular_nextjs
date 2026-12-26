import type { SupabaseClient } from '@supabase/supabase-js';

// =============================================================================
// Lógica compartida de cupones: la usan la validación del comprador
// (/api/cupones/validar) y la creación del pedido (/api/pedidos) para que un
// mismo cupón se calcule EXACTAMENTE igual en ambos sitios.
// =============================================================================

export type ItemCupon = { producto_id: string; cantidad: number };

export interface CuponResuelto {
  id: number;
  codigo: string;
  tipo: 'porcentaje' | 'monto';
  valor: number;
  vendedor_id: string;
  vendedor_nombre: string;
  /** Descuento ya redondeado a pesos (COP no maneja centavos). */
  descuento: number;
  /** Subtotal de los productos del vendedor del cupón dentro del carrito. */
  subtotalVendedor: number;
}

export type ResultadoCupon =
  | { ok: true; cupon: CuponResuelto }
  | { ok: false; status: number; mensaje: string };

/** Normaliza un código de cupón: sin espacios y en MAYÚSCULAS. */
export function normalizarCodigo(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().toUpperCase().replace(/\s+/g, '') : '';
}

// La tabla de cupones puede no existir todavía (migración pendiente).
function faltaMigracion(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || mensaje.includes('does not exist');
}

/**
 * Resuelve un cupón contra un carrito. El servidor recalcula el subtotal con
 * los precios reales (nunca confía en lo que envía el cliente).
 */
export async function resolverCupon(
  admin: SupabaseClient,
  codigoRaw: unknown,
  items: ItemCupon[]
): Promise<ResultadoCupon> {
  const codigo = normalizarCodigo(codigoRaw);
  if (!codigo) {
    return { ok: false, status: 400, mensaje: 'Escribe un código de cupón.' };
  }
  if (!Array.isArray(items) || !items.length) {
    return { ok: false, status: 400, mensaje: 'No hay productos para aplicar el cupón.' };
  }

  const { data: cupon, error } = await admin
    .from('cupones')
    .select('id, vendedor_id, codigo, tipo, valor, min_compra, usos_maximos, usos, activo, expira_at')
    .eq('codigo', codigo)
    .maybeSingle();

  if (error) {
    if (faltaMigracion(error)) {
      return { ok: false, status: 503, mensaje: 'Los cupones aún no están disponibles. Intenta más tarde.' };
    }
    console.error('[Cupones] Error consultando el cupón:', error);
    return { ok: false, status: 500, mensaje: 'No se pudo validar el cupón.' };
  }
  if (!cupon) {
    return { ok: false, status: 404, mensaje: 'Ese cupón no existe.' };
  }
  if (!cupon.activo) {
    return { ok: false, status: 409, mensaje: 'Ese cupón ya no está activo.' };
  }
  if (cupon.expira_at && new Date(cupon.expira_at).getTime() < Date.now()) {
    return { ok: false, status: 409, mensaje: 'Ese cupón ya venció.' };
  }
  if (cupon.usos_maximos != null && Number(cupon.usos) >= Number(cupon.usos_maximos)) {
    return { ok: false, status: 409, mensaje: 'Ese cupón alcanzó su límite de usos.' };
  }

  const ids = Array.from(new Set(items.map((i) => i.producto_id).filter(Boolean)));
  const { data: productos, error: prodError } = await admin
    .from('productos_tienda')
    .select('id, vendedor_id, precio')
    .in('id', ids);

  if (prodError) {
    console.error('[Cupones] Error consultando productos:', prodError);
    return { ok: false, status: 500, mensaje: 'No se pudo validar el cupón.' };
  }

  const precioPorProducto = new Map<string, { vendedor_id: string; precio: number }>(
    (productos ?? []).map((p: any) => [
      String(p.id),
      { vendedor_id: String(p.vendedor_id), precio: Number(p.precio) }
    ])
  );

  let subtotalVendedor = 0;
  for (const item of items) {
    const producto = precioPorProducto.get(String(item.producto_id));
    if (!producto || producto.vendedor_id !== String(cupon.vendedor_id)) continue;
    subtotalVendedor += producto.precio * Number(item.cantidad);
  }

  if (subtotalVendedor <= 0) {
    return { ok: false, status: 409, mensaje: 'Ese cupón no aplica a los productos de tu carrito.' };
  }

  const minCompra = Number(cupon.min_compra) || 0;
  if (subtotalVendedor < minCompra) {
    return {
      ok: false,
      status: 409,
      mensaje: `Ese cupón aplica en compras desde $${minCompra.toLocaleString('es-CO')}.`
    };
  }

  const valor = Number(cupon.valor) || 0;
  let descuento = cupon.tipo === 'porcentaje'
    ? (subtotalVendedor * valor) / 100
    : valor;
  descuento = Math.round(descuento);
  // El descuento nunca puede superar el subtotal de ese vendedor.
  descuento = Math.max(0, Math.min(descuento, Math.round(subtotalVendedor)));

  if (descuento <= 0) {
    return { ok: false, status: 409, mensaje: 'Ese cupón no genera ningún descuento.' };
  }

  // Nombre del vendedor (para mostrarlo en el checkout). Secundario: si falla,
  // se sigue con un texto genérico.
  let vendedorNombre = 'la tienda';
  const { data: vendedor } = await admin
    .from('usuarios')
    .select('nombre')
    .eq('id', cupon.vendedor_id)
    .maybeSingle();
  if (vendedor?.nombre) vendedorNombre = String(vendedor.nombre);

  return {
    ok: true,
    cupon: {
      id: Number(cupon.id),
      codigo: String(cupon.codigo),
      tipo: cupon.tipo === 'porcentaje' ? 'porcentaje' : 'monto',
      valor,
      vendedor_id: String(cupon.vendedor_id),
      vendedor_nombre: vendedorNombre,
      descuento,
      subtotalVendedor: Math.round(subtotalVendedor)
    }
  };
}

/** Incrementa en 1 el contador de usos de un cupón (best-effort). */
export async function registrarUsoCupon(admin: SupabaseClient, cuponId: number): Promise<void> {
  const { data } = await admin.from('cupones').select('usos').eq('id', cuponId).maybeSingle();
  const actual = Number(data?.usos) || 0;
  const { error } = await admin.from('cupones').update({ usos: actual + 1 }).eq('id', cuponId);
  if (error) console.error('[Cupones] No se pudo incrementar el uso del cupón:', error.message);
}
