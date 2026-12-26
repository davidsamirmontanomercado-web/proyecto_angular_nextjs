import type { SupabaseClient, User } from '@supabase/supabase-js';
import { cors, requireUser, requireRole, mapErrorBD, UUID_RE } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';
import { getInfoPagoTransferencia, type InfoPagoTransferencia } from '@/lib/pago';
import { resolverCupon, registrarUsoCupon, type CuponResuelto } from '@/lib/cupones';
import { crearNotificaciones, type NuevaNotificacion } from '@/lib/notificaciones';
import {
  enviarVendedorNuevaCompra,
  enviarCompradorPedidoCreado,
  type PedidoEmailData,
  type PedidoEmailItem,
} from '@/lib/emails';

const CORS = cors('GET, POST, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const userId = auth.usuario.id;
  const { searchParams } = new URL(request.url);
  const asVendedor = searchParams.get('rol') === 'vendedor';
  const asAdmin = searchParams.get('rol') === 'admin';

  try {
    let db = auth.db;
    if (asAdmin) {
      const permiso = await requireRole(auth, ['administrador']);
      if (!permiso.ok) return CORS.json(request, { error: permiso.mensaje }, permiso.status);
      db = await createAdminSupabase();
    }

    let q = db
      .from('pedidos')
      .select(`
        *,
        comprador:usuarios!comprador_id(id, nombre, correo),
        vendedor:usuarios!vendedor_id(id, nombre, correo),
        items:pedido_items(
          id,
          cantidad,
          precio_unitario,
          producto:productos(id, nombre, imagenes)
        )
      `);

    if (asAdmin) {
      q = q
        .eq('metodo_pago', 'transferencia')
        .or('pago_destino.is.null,pago_destino.eq.plataforma')
        .in('pago_estado', ['reportado', 'liberacion_pendiente', 'reembolso_pendiente']);
    } else if (asVendedor) {
      q = q.eq('vendedor_id', userId);
    } else {
      q = q.eq('comprador_id', userId);
    }

    const { data, error } = await q.order('created_at', { ascending: false });

    if (error) {
      console.error('[Pedidos GET] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { data }, 200);
  } catch (err) {
    console.error('[Pedidos GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return CORS.json(request, { error: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el backend.' }, 503);
  }

  try {
    const body = await request.json();
    const {
      items: itemsSolicitados,
      metodo_pago,
      ciudad,
      municipio,
      direccion,
      referencia_entrega,
      pago_referencia,
      cupon_codigo
    } = body;

    if (!Array.isArray(itemsSolicitados) || !itemsSolicitados.length || itemsSolicitados.length > 50 ||
        !ciudad || !municipio || !direccion || !metodo_pago) {
      return CORS.json(request, { error: 'Todos los datos de entrega y pago son obligatorios.' }, 400);
    }
    if (!['transferencia', 'contraentrega'].includes(metodo_pago)) {
      return CORS.json(request, { error: 'Método de pago no válido.' }, 400);
    }

    const cantidades = new Map<string, number>();
    for (const item of itemsSolicitados) {
      const rawProductoId = item?.producto_id;
      const productoId =
        typeof rawProductoId === 'string'
          ? rawProductoId.trim()
          : typeof rawProductoId === 'number' && Number.isSafeInteger(rawProductoId)
            ? String(rawProductoId)
            : '';
      const idNumerico = /^\d+$/.test(productoId) && Number.isSafeInteger(Number(productoId)) && Number(productoId) > 0;
      const cantidad = Number(item?.cantidad);
      if ((!UUID_RE.test(productoId) && !idNumerico) ||
          !Number.isSafeInteger(cantidad) || cantidad <= 0 || cantidad > 100) {
        return CORS.json(request, { error: 'Hay productos o cantidades no válidas en el pedido.' }, 400);
      }
      cantidades.set(productoId, (cantidades.get(productoId) || 0) + cantidad);
      if (cantidades.get(productoId)! > 100) {
        return CORS.json(request, { error: 'La cantidad máxima por producto es 100.' }, 400);
      }
    }

    const { data: productos, error: productosErr } = await auth.db
      .from('productos_tienda')
      .select('id, vendedor_id, precio, stock, nombre')
      .in('id', [...cantidades.keys()]);

    if (productosErr) {
      const mapped = mapErrorBD(productosErr);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudieron validar los productos.' }, mapped?.status || 500);
    }
    if (!productos || productos.length !== cantidades.size) {
      return CORS.json(request, { error: 'Uno o más productos ya no están disponibles.' }, 409);
    }

    const productoPorId = new Map<string, any>(productos.map((p: any) => [String(p.id), p]));
    const items = [...cantidades.entries()].map(([productoId, cantidad]) => {
      const producto = productoPorId.get(productoId);
      return {
        producto_id: productoId,
        vendedor_id: producto.vendedor_id,
        cantidad,
        precio_unitario: Number(producto.precio),
        producto_nombre: producto.nombre,
        stock: Number(producto.stock),
      };
    });

    const itemSinStock = items.find((item) => !Number.isFinite(item.precio_unitario) ||
      item.precio_unitario <= 0 || !Number.isFinite(item.stock) || item.stock < item.cantidad);
    if (itemSinStock) {
      return CORS.json(request, { error: 'El precio o el inventario de un producto cambió. Actualiza el carrito antes de continuar.' }, 409);
    }

    const itemsPorVendedor = items.reduce((acc: Record<string, any[]>, item) => {
      if (!acc[item.vendedor_id]) acc[item.vendedor_id] = [];
      acc[item.vendedor_id].push(item);
      return acc;
    }, {});

    const admin = await createAdminSupabase();
    const vendedorIds = Object.keys(itemsPorVendedor);
    const { data: estadoTiendas, error: errorTiendas } = await admin
      .from('usuarios')
      .select('id, tienda_bloqueada')
      .in('id', vendedorIds);

    if (errorTiendas) {
      console.error('[Pedidos POST] No se pudo validar el estado de las tiendas:', errorTiendas);
      return CORS.json(request, { error: 'No se pudo verificar que todas las tiendas estén disponibles.' }, 503);
    }
    if (!estadoTiendas || estadoTiendas.length !== vendedorIds.length) {
      return CORS.json(request, { error: 'Una tienda del pedido no está disponible. Actualiza el carrito.' }, 409);
    }
    if (estadoTiendas.some(vendedor => vendedor.tienda_bloqueada)) {
      return CORS.json(
        request,
        { error: 'Una tienda de este pedido está temporalmente bloqueada. No realices la transferencia y actualiza el carrito.' },
        409
      );
    }

    // Cupón opcional: se revalida aquí (nunca se confía en el descuento del
    // cliente) con los precios reales y sólo aplica a los productos de su
    // vendedor. Si el código venía pero ya no es válido, se rechaza el pedido.
    let cuponResuelto: CuponResuelto | null = null;
    if (typeof cupon_codigo === 'string' && cupon_codigo.trim()) {
      const res = await resolverCupon(
        admin,
        cupon_codigo,
        items.map((i: any) => ({ producto_id: i.producto_id, cantidad: i.cantidad }))
      );
      if (!res.ok) return CORS.json(request, { error: res.mensaje }, res.status);
      cuponResuelto = res.cupon;
    }

    // Escrow: el comprador transfiere a la cuenta de la plataforma (nunca al
    // Nequi del vendedor). El administrador verifica el ingreso y libera el
    // desembolso al vendedor cuando el pedido se entrega. Todos los pedidos del
    // carrito comparten una única referencia de transferencia.
    const cuentaPlataforma = metodo_pago === 'transferencia' ? getInfoPagoTransferencia() : null;
    const referenciaUnica = typeof pago_referencia === 'string' ? pago_referencia.trim() : '';
    if (metodo_pago === 'transferencia') {
      if (!cuentaPlataforma) {
        return CORS.json(
          request,
          { error: 'La cuenta de la plataforma aún no está configurada. Elige contra entrega o contacta a soporte.' },
          503
        );
      }
      if (referenciaUnica.length < 3 || referenciaUnica.length > 100) {
        return CORS.json(request, { error: 'La referencia de la transferencia debe tener entre 3 y 100 caracteres.' }, 400);
      }
    }

    const pedidosCreados = [];
    const notificaciones: NuevaNotificacion[] = [];
    const nombreComprador = (auth.usuario.user_metadata?.nombre as string) || 'Un cliente';

    for (const vendedorId in itemsPorVendedor) {
      const vendedorItems = itemsPorVendedor[vendedorId];
      const subtotal = vendedorItems.reduce((sum: number, item: any) => sum + (item.precio_unitario * item.cantidad), 0);

      // El cupón sólo descuenta los productos del vendedor al que pertenece.
      const aplicaCupon = !!cuponResuelto && String(cuponResuelto.vendedor_id) === String(vendedorId);
      const descuento = aplicaCupon ? cuponResuelto!.descuento : 0;
      const total = Math.max(0, subtotal - descuento);

      // El comprador reporta una referencia; el administrador verifica el
      // ingreso en la cuenta de la plataforma y libera el pago al vendedor.
      const transferenciaReportada = metodo_pago === 'transferencia';
      const pedidoBase = {
        comprador_id: auth.usuario.id,
        vendedor_id: vendedorId,
        total,
        estado: 'pendiente',
        pago_estado: transferenciaReportada ? 'reportado' : 'no_aplica',
        pago_destino: transferenciaReportada ? 'plataforma' : null,
        pago_referencia: transferenciaReportada ? referenciaUnica : null,
        pago_actualizado_at: transferenciaReportada ? new Date().toISOString() : null,
        metodo_pago,
        ciudad,
        municipio,
        direccion,
        referencia_entrega: referencia_entrega || null
      };
      const pedidoConCupon = {
        ...pedidoBase,
        subtotal,
        descuento,
        cupon_codigo: aplicaCupon ? cuponResuelto!.codigo : null
      };

      let { data: pedido, error: pedidoErr } = await admin
        .from('pedidos')
        .insert(pedidoConCupon)
        .select()
        .single();

      // Si aún no se aplicó la migración de cupones (faltan las columnas
      // subtotal/descuento/cupon_codigo), se reintenta sin ellas para no
      // bloquear las compras normales. Degradación deliberada: una función
      // nueva no debe tumbar el flujo de pago que ya funcionaba.
      if (pedidoErr && columnasCuponFaltantes(pedidoErr) && !aplicaCupon) {
        console.warn('[Pedidos POST] Migración de cupones pendiente: se guarda el pedido sin columnas de descuento.');
        ({ data: pedido, error: pedidoErr } = await admin
          .from('pedidos')
          .insert(pedidoBase)
          .select()
          .single());
      }

      if (pedidoErr) throw pedidoErr;

      // 2. Crear los items del pedido
      const itemsToInsert = vendedorItems.map((item: any) => ({
        pedido_id: pedido.id,
        producto_id: item.producto_id,
        cantidad: item.cantidad,
        precio_unitario: item.precio_unitario
      }));

      const { error: itemsErr } = await admin
        .from('pedido_items')
        .insert(itemsToInsert);

      if (itemsErr) throw itemsErr;

      // Se registra el uso del cupón una sola vez (sólo el pedido de su vendedor).
      if (aplicaCupon) await registrarUsoCupon(admin, cuponResuelto!.id);

      pedidosCreados.push(pedido);

      // Aviso in-app al comprador: confirma que su pedido quedó registrado.
      notificaciones.push({
        usuario_id: auth.usuario.id,
        tipo: 'estado_pedido',
        titulo: `Pedido #${pedido.id} creado`,
        mensaje: `Tu compra por $${total.toLocaleString('es-CO')} fue registrada.`,
        enlace: '/dashboard',
      });

      // Aviso in-app al vendedor: entró un pedido nuevo y, si aplicó, su cupón.
      notificaciones.push({
        usuario_id: vendedorId,
        tipo: 'nuevo_pedido',
        titulo: `Nuevo pedido #${pedido.id}`,
        mensaje: `${nombreComprador} te compró por $${total.toLocaleString('es-CO')}.`,
        enlace: '/comprar',
      });
      if (aplicaCupon) {
        notificaciones.push({
          usuario_id: vendedorId,
          tipo: 'cupon_usado',
          titulo: `Cupón ${cuponResuelto!.codigo} usado`,
          mensaje: `Se aplicó un descuento de $${descuento.toLocaleString('es-CO')} en el pedido #${pedido.id}.`,
          enlace: '/comprar',
        });
      }
    }

    // 2.b Notificar in-app (best-effort: no debe romper la creación del pedido).
    await crearNotificaciones(admin, notificaciones);

    // 3. Notificar por correo (vendedor + comprador). No debe romper la creación
    //    del pedido si el proveedor de correo falla.
    try {
      await notificarPedidosCreados(admin, auth.usuario, pedidosCreados, items, cuentaPlataforma);
    } catch (mailErr) {
      console.error('[Pedidos POST] No se pudieron enviar los correos del pedido:', mailErr);
    }

    return CORS.json(request, {
      data: pedidosCreados,
      message: metodo_pago === 'transferencia'
        ? 'Pedido(s) recibido(s). El pago quedará retenido por LiveMarket y se liberará al vendedor tras la entrega.'
        : 'Pedido(s) realizado(s) con éxito.'
    }, 201);

  } catch (err: any) {
    console.error('[Pedidos POST] Error inesperado:', err);
    const mapped = mapErrorBD(err);
    return CORS.json(request, { error: mapped?.mensaje || 'Error interno del servidor.' }, mapped?.status || 500);
  }
}

/**
 * Detecta el error de "columna inexistente" que aparece cuando la migración de
 * cupones todavía no se aplicó (faltan subtotal/descuento/cupon_codigo en
 * `pedidos`). Permite degradar la creación del pedido en vez de fallar.
 */
function columnasCuponFaltantes(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const mensaje = (error.message ?? '').toLowerCase();
  return (
    code === 'PGRST204' ||
    code === '42703' ||
    mensaje.includes('schema cache') ||
    mensaje.includes('subtotal') ||
    mensaje.includes('descuento') ||
    mensaje.includes('cupon_codigo')
  );
}

/**
 * Envía al vendedor el aviso de "alguien quiere comprar" y al comprador la
 * confirmación con el rastreo y toda la información del pedido.
 */
async function notificarPedidosCreados(
  db: SupabaseClient,
  usuario: User,
  pedidosCreados: any[],
  items: any[],
  cuentaPlataforma: InfoPagoTransferencia | null
): Promise<void> {
  if (!pedidosCreados.length) return;

  const vendedorIds = [...new Set(items.map((i: any) => i.vendedor_id).filter(Boolean))];
  const productoIds = [...new Set(items.map((i: any) => i.producto_id).filter(Boolean))];

  const [
    { data: vendedores, error: vendedoresError },
    { data: productos, error: productosError },
    { data: comprador, error: compradorError },
  ] = await Promise.all([
    db.from('usuarios').select('id, nombre, correo').in('id', vendedorIds as string[]),
    db.from('productos').select('id, nombre').in('id', productoIds as (string | number)[]),
    db.from('usuarios').select('nombre, correo').eq('id', usuario.id).maybeSingle(),
  ]);
  if (vendedoresError) console.error('[Pedidos POST] Error consultando correos de vendedores:', vendedoresError.message);
  if (productosError) console.error('[Pedidos POST] Error consultando nombres de productos para correo:', productosError.message);
  if (compradorError) console.error('[Pedidos POST] Error consultando correo del comprador:', compradorError.message);

  const nombrePorProducto = new Map<string, string>(
    (productos || []).map((p: any) => [String(p.id), p.nombre] as [string, string])
  );
  const datosPorVendedor = new Map<string, { nombre: string; correo: string }>(
    (vendedores || []).map((v: any) => [String(v.id), { nombre: v.nombre, correo: v.correo }] as [string, { nombre: string; correo: string }])
  );

  const compradorNombre = comprador?.nombre || usuario.user_metadata?.nombre || 'Cliente';
  const compradorCorreo = comprador?.correo || usuario.email || '';
  for (const pedido of pedidosCreados) {
    const itemsPedido = items.filter((i: any) => String(i.vendedor_id) === String(pedido.vendedor_id));

    const emailItems: PedidoEmailItem[] = itemsPedido.map((i: any) => ({
      nombre: nombrePorProducto.get(String(i.producto_id)) || 'Producto',
      cantidad: Number(i.cantidad) || 0,
      precioUnitario: Number(i.precio_unitario) || 0,
    }));

    const vendedor = datosPorVendedor.get(String(pedido.vendedor_id));

    const data: PedidoEmailData = {
      pedidoId: pedido.id,
      estado: pedido.estado,
      pagoEstado: pedido.pago_estado || 'pendiente',
      metodoPago: pedido.metodo_pago,
      total: Number(pedido.total) || 0,
      compradorNombre,
      vendedorNombre: vendedor?.nombre || 'Vendedor',
      ciudad: pedido.ciudad,
      municipio: pedido.municipio,
      direccion: pedido.direccion,
      referenciaEntrega: pedido.referencia_entrega,
      referenciaPago: pedido.pago_referencia,
      items: emailItems,
      fecha: pedido.created_at || new Date().toISOString(),
    };

    const envios: Promise<unknown>[] = [];
    if (vendedor?.correo) envios.push(enviarVendedorNuevaCompra(data, vendedor.correo));
    else console.error('[Pedidos POST] No se envió aviso al vendedor: no hay correo en su perfil.', { pedidoId: pedido.id });
    if (compradorCorreo) {
      envios.push(enviarCompradorPedidoCreado(data, compradorCorreo, cuentaPlataforma));
    }
    else console.error('[Pedidos POST] No se envió confirmación al comprador: no hay correo disponible.', { pedidoId: pedido.id });

    await Promise.all(envios);
  }
}
