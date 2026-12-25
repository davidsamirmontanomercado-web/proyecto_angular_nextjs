import { cors, requireUser, mapErrorBD } from '@/lib/api/http';
import { exigirTiendaActiva } from '@/lib/api/tienda';
import { createAdminSupabase } from '@/lib/supabase/server';
import {
  enviarAvisoPagoManual,
  type EstadoAvisoPagoManual,
  type PedidoEmailData,
  type PedidoEmailItem,
} from '@/lib/emails';

const CORS = cors('POST, OPTIONS');

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const permiso = await exigirTiendaActiva(auth);
  if (!permiso.ok) return CORS.json(request, { error: permiso.mensaje }, permiso.status);

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return CORS.json(request, { error: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el backend.' }, 503);
  }

  const { id } = await params;

  try {
    const body = await request.json();
    const referencia = typeof body?.referencia === 'string' ? body.referencia.trim() : '';
    if (referencia.length < 3 || referencia.length > 100) {
      return CORS.json(request, { error: 'Escribe una referencia válida del comprobante (3 a 100 caracteres).' }, 400);
    }

    const { data: pedido, error: fetchErr } = await auth.db
      .from('pedidos')
      .select('id, comprador_id, vendedor_id, estado, metodo_pago, pago_estado')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !pedido) {
      return CORS.json(request, { error: 'Pedido no encontrado.' }, 404);
    }
    if (pedido.comprador_id !== auth.usuario.id) {
      return CORS.json(request, { error: 'Sólo el comprador puede reportar el pago.' }, 403);
    }
    if (pedido.metodo_pago !== 'transferencia' || pedido.estado !== 'pendiente') {
      return CORS.json(request, { error: 'Este pedido no admite reportar una transferencia.' }, 409);
    }
    if (!['pendiente', 'no_pagado'].includes(pedido.pago_estado)) {
      return CORS.json(request, { error: 'El pago ya fue reportado o está en otro estado.' }, 409);
    }

    const admin = await createAdminSupabase();
    const { data, error } = await admin
      .from('pedidos')
      .update({
        pago_estado: 'reportado',
        pago_referencia: referencia,
        pago_observacion: null,
        pago_actualizado_at: new Date().toISOString(),
      })
      .eq('id', id)
      .in('pago_estado', ['pendiente', 'no_pagado'])
      .select('id')
      .maybeSingle();

    if (error) {
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo reportar el pago.' }, mapped?.status || 500);
    }
    if (!data) {
      return CORS.json(request, { error: 'El pago cambió de estado. Actualiza el pedido e inténtalo de nuevo.' }, 409);
    }

    await notificarEstadoPago(admin, id, 'reportado');
    return CORS.json(request, {
      message: 'Transferencia reportada. LiveMarket verificará el ingreso en su cuenta y retendrá el pago hasta la entrega.',
    }, 200);
  } catch (err) {
    console.error('[Pedido Pago POST] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

async function notificarEstadoPago(
  admin: Awaited<ReturnType<typeof createAdminSupabase>>,
  id: string,
  estado: EstadoAvisoPagoManual
) {
  try {
    const { data: detalle, error } = await admin
      .from('pedidos')
      .select(`
        *,
        comprador:usuarios!comprador_id(id, nombre, correo),
        vendedor:usuarios!vendedor_id(id, nombre, correo),
        items:pedido_items(cantidad, precio_unitario, producto:productos(nombre))
      `)
      .eq('id', id)
      .single();
    if (error || !detalle) {
      console.error('[Pedido Pago] No se pudo cargar el detalle para correo:', error?.message || 'sin datos');
      return;
    }

    const emailData = convertirPedidoEmail(detalle);
    const envios: Promise<unknown>[] = [];
    if (detalle.comprador?.correo) {
      envios.push(enviarAvisoPagoManual(emailData, detalle.comprador.correo, detalle.comprador.nombre || 'Cliente', estado));
    }
    if (detalle.vendedor?.correo) {
      envios.push(enviarAvisoPagoManual(emailData, detalle.vendedor.correo, detalle.vendedor.nombre || 'Vendedor', estado));
    }
    await Promise.all(envios);
  } catch (mailErr) {
    console.error('[Pedido Pago] No se pudieron enviar los avisos:', mailErr);
  }
}

function convertirPedidoEmail(pedido: any): PedidoEmailData {
  const items: PedidoEmailItem[] = (pedido.items || []).map((item: any) => ({
    nombre: item.producto?.nombre || 'Producto',
    cantidad: Number(item.cantidad) || 0,
    precioUnitario: Number(item.precio_unitario) || 0,
  }));

  return {
    pedidoId: Number(pedido.id),
    estado: pedido.estado,
    pagoEstado: pedido.pago_estado,
    metodoPago: pedido.metodo_pago,
    total: Number(pedido.total) || 0,
    compradorNombre: pedido.comprador?.nombre || 'Cliente',
    vendedorNombre: pedido.vendedor?.nombre || 'Vendedor',
    ciudad: pedido.ciudad,
    municipio: pedido.municipio,
    direccion: pedido.direccion,
    referenciaEntrega: pedido.referencia_entrega,
    referenciaPago: pedido.pago_referencia,
    items,
    fecha: pedido.created_at || new Date().toISOString(),
  };
}
