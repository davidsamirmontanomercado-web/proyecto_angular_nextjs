import { cors, requireUser, mapErrorBD } from '@/lib/api/http';
import { exigirTiendaActiva } from '@/lib/api/tienda';
import { createAdminSupabase } from '@/lib/supabase/server';
import {
  enviarAvisoPagoManual,
  type EstadoAvisoPagoManual,
  type PedidoEmailData,
  type PedidoEmailItem,
} from '@/lib/emails';

const CORS = cors('POST, PATCH, OPTIONS');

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
      .select('id, comprador_id, vendedor_id, estado, metodo_pago, pago_estado, pago_destino')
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
      message: pedido.pago_destino === 'vendedor'
        ? 'Transferencia reportada. El vendedor verificará el ingreso en su Nequi.'
        : 'Transferencia reportada. El administrador verificará el ingreso en la cuenta bancaria.',
    }, 200);
  } catch (err) {
    console.error('[Pedido Pago POST] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

export async function PATCH(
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
    const accion = String(body?.accion || '');
    const referencia = typeof body?.referencia === 'string' ? body.referencia.trim() : '';
    const observacion = typeof body?.observacion === 'string' ? body.observacion.trim() : '';
    const admin = await createAdminSupabase();
    const { data: pedido, error: fetchError } = await admin
      .from('pedidos')
      .select('id, comprador_id, vendedor_id, estado, metodo_pago, pago_estado, pago_destino')
      .eq('id', id)
      .maybeSingle();

    if (fetchError || !pedido) {
      return CORS.json(request, { error: 'Pedido no encontrado.' }, 404);
    }
    if (pedido.vendedor_id !== auth.usuario.id) {
      return CORS.json(request, { error: 'Sólo el vendedor de este pedido puede verificar su Nequi.' }, 403);
    }
    if (pedido.metodo_pago !== 'transferencia' || pedido.pago_destino !== 'vendedor') {
      return CORS.json(request, { error: 'Este pago no fue enviado directamente al vendedor.' }, 409);
    }

    let pagoEstadoSiguiente = '';
    let aviso: EstadoAvisoPagoManual;
    const cambios: Record<string, unknown> = {
      pago_actualizado_at: new Date().toISOString(),
      pago_observacion: null,
    };

    if (accion === 'confirmar_ingreso') {
      if (pedido.pago_estado !== 'reportado') {
        return CORS.json(request, { error: 'Sólo puedes confirmar una transferencia reportada.' }, 409);
      }
      pagoEstadoSiguiente = pedido.estado === 'cancelado' ? 'reembolso_pendiente' : 'verificado';
      aviso = pagoEstadoSiguiente === 'verificado' ? 'verificado' : 'reembolso_pendiente';
      cambios.pago_verificado_por = auth.usuario.id;
      cambios.pago_verificado_at = new Date().toISOString();
    } else if (accion === 'marcar_no_recibido') {
      if (!['reportado', 'reembolso_pendiente'].includes(pedido.pago_estado)) {
        return CORS.json(request, { error: 'Sólo puedes marcar un pago reportado o una devolución pendiente.' }, 409);
      }
      if (observacion.length < 5 || observacion.length > 300) {
        return CORS.json(request, { error: 'Describe brevemente lo que revisaste en tu Nequi (5 a 300 caracteres).' }, 400);
      }
      pagoEstadoSiguiente = 'no_pagado';
      aviso = 'no_pagado';
      cambios.pago_observacion = observacion;
    } else if (accion === 'registrar_devolucion') {
      if (pedido.pago_estado !== 'reembolso_pendiente') {
        return CORS.json(request, { error: 'No hay una devolución pendiente para este vendedor.' }, 409);
      }
      if (referencia.length < 3 || referencia.length > 120) {
        return CORS.json(request, { error: 'Registra la referencia de la devolución (3 a 120 caracteres).' }, 400);
      }
      pagoEstadoSiguiente = 'reembolsado';
      aviso = 'reembolsado';
      cambios.pago_operacion_referencia = referencia;
      cambios.pago_operacion_por = auth.usuario.id;
      cambios.pago_operacion_at = new Date().toISOString();
    } else {
      return CORS.json(request, { error: 'Acción de pago del vendedor no válida.' }, 400);
    }

    cambios.pago_estado = pagoEstadoSiguiente;
    const { data: actualizado, error: updateError } = await admin
      .from('pedidos')
      .update(cambios)
      .eq('id', id)
      .eq('estado', pedido.estado)
      .eq('pago_estado', pedido.pago_estado)
      .select('id')
      .maybeSingle();

    if (updateError) {
      const mapped = mapErrorBD(updateError);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo actualizar el pago.' }, mapped?.status || 500);
    }
    if (!actualizado) {
      return CORS.json(request, { error: 'El pago cambió de estado. Actualiza el pedido e inténtalo de nuevo.' }, 409);
    }

    await notificarEstadoPago(admin, id, aviso);
    return CORS.json(request, { message: 'Estado de pago actualizado por el vendedor.' }, 200);
  } catch (err) {
    console.error('[Pedido Pago PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'No se pudo actualizar el pago.' }, 500);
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
