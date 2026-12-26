import { cors, requireUser, requireRole, mapErrorBD } from '@/lib/api/http';
import { createAdminSupabase } from '@/lib/supabase/server';
import { crearNotificaciones, type NuevaNotificacion } from '@/lib/notificaciones';
import {
  enviarAvisoPagoManual,
  type EstadoAvisoPagoManual,
  type PedidoEmailData,
  type PedidoEmailItem,
} from '@/lib/emails';

const CORS = cors('PATCH, OPTIONS');
const REFERENCIA_MAX = 120;

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function PATCH(request: Request) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const permiso = await requireRole(auth, ['administrador']);
  if (!permiso.ok) return CORS.json(request, { error: permiso.mensaje }, permiso.status);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return CORS.json(request, { error: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en el backend.' }, 503);
  }

  try {
    const body = await request.json();
    const pedidoId = Number(body?.pedido_id);
    const accion = String(body?.accion || '');
    const referencia = typeof body?.referencia === 'string' ? body.referencia.trim() : '';
    const observacion = typeof body?.observacion === 'string' ? body.observacion.trim() : '';

    if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0) {
      return CORS.json(request, { error: 'Número de pedido no válido.' }, 400);
    }

    const admin = await createAdminSupabase();
    const { data: pedido, error: fetchErr } = await admin
      .from('pedidos')
      .select('id, comprador_id, vendedor_id, estado, metodo_pago, pago_estado, pago_destino, total')
      .eq('id', pedidoId)
      .maybeSingle();

    if (fetchErr || !pedido) {
      return CORS.json(request, { error: 'Pedido no encontrado.' }, 404);
    }
    if (pedido.metodo_pago !== 'transferencia') {
      return CORS.json(request, { error: 'Este pedido no fue pagado por transferencia.' }, 400);
    }
    if (pedido.pago_destino === 'vendedor') {
      return CORS.json(request, { error: 'Este pago fue transferido directamente al vendedor; el administrador no puede marcarlo como recibido ni registrar desembolsos.' }, 409);
    }

    let pagoEstadoEsperado = '';
    let cambios: Record<string, unknown> = {};
    let aviso: EstadoAvisoPagoManual;

    if (accion === 'verificar_pago') {
      if (pedido.pago_estado !== 'reportado') {
        return CORS.json(request, { error: 'Sólo puedes verificar un pago reportado por el comprador.' }, 409);
      }
      const pagoVerificado = pedido.estado === 'cancelado' ? 'reembolso_pendiente' : 'verificado';
      pagoEstadoEsperado = 'reportado';
      cambios = {
        pago_estado: pagoVerificado,
        pago_verificado_por: auth.usuario.id,
        pago_verificado_at: new Date().toISOString(),
        pago_actualizado_at: new Date().toISOString(),
        pago_observacion: null,
      };
      aviso = pagoVerificado;
    } else if (accion === 'rechazar_reporte') {
      if (pedido.pago_estado !== 'reportado') {
        return CORS.json(request, { error: 'Sólo puedes revisar un pago reportado.' }, 409);
      }
      if (observacion.length < 5 || observacion.length > 300) {
        return CORS.json(request, { error: 'Indica el motivo de rechazo (5 a 300 caracteres).' }, 400);
      }
      pagoEstadoEsperado = 'reportado';
      cambios = {
        pago_estado: 'no_pagado',
        pago_actualizado_at: new Date().toISOString(),
        pago_observacion: observacion,
      };
      aviso = 'no_pagado';
    } else if (accion === 'registrar_desembolso') {
      if (pedido.pago_estado !== 'liberacion_pendiente') {
        return CORS.json(request, { error: 'No hay un desembolso manual pendiente para este pedido.' }, 409);
      }
      if (!referencia || referencia.length > REFERENCIA_MAX) {
        return CORS.json(request, { error: 'Registra una referencia bancaria válida (máximo 120 caracteres).' }, 400);
      }
      pagoEstadoEsperado = 'liberacion_pendiente';
      cambios = {
        pago_estado: 'liberado',
        pago_operacion_referencia: referencia,
        pago_operacion_por: auth.usuario.id,
        pago_operacion_at: new Date().toISOString(),
        pago_actualizado_at: new Date().toISOString(),
        pago_observacion: null,
      };
      aviso = 'liberado';
    } else if (accion === 'registrar_devolucion') {
      if (pedido.pago_estado !== 'reembolso_pendiente') {
        return CORS.json(request, { error: 'No hay una devolución manual pendiente para este pedido.' }, 409);
      }
      if (!referencia || referencia.length > REFERENCIA_MAX) {
        return CORS.json(request, { error: 'Registra una referencia bancaria válida (máximo 120 caracteres).' }, 400);
      }
      pagoEstadoEsperado = 'reembolso_pendiente';
      cambios = {
        pago_estado: 'reembolsado',
        pago_operacion_referencia: referencia,
        pago_operacion_por: auth.usuario.id,
        pago_operacion_at: new Date().toISOString(),
        pago_actualizado_at: new Date().toISOString(),
        pago_observacion: null,
      };
      aviso = 'reembolsado';
    } else {
      return CORS.json(request, { error: 'Acción de pago no válida.' }, 400);
    }

    const { data: actualizado, error: updateErr } = await admin
      .from('pedidos')
      .update(cambios)
      .eq('id', pedidoId)
      .eq('pago_estado', pagoEstadoEsperado)
      .select('id')
      .maybeSingle();

    if (updateErr) {
      const mapped = mapErrorBD(updateErr);
      return CORS.json(request, { error: mapped?.mensaje || 'No se pudo actualizar el pago.' }, mapped?.status || 500);
    }
    if (!actualizado) {
      return CORS.json(request, { error: 'El pago cambió de estado. Actualiza la cola e inténtalo de nuevo.' }, 409);
    }

    try {
      const { data: detalle } = await admin
        .from('pedidos')
        .select(`
          *,
          comprador:usuarios!comprador_id(id, nombre, correo),
          vendedor:usuarios!vendedor_id(id, nombre, correo),
          items:pedido_items(cantidad, precio_unitario, producto:productos(nombre))
        `)
        .eq('id', pedidoId)
        .single();

      if (detalle) {
        const emailData = convertirPedidoEmail(detalle);
        const envios: Promise<unknown>[] = [];
        if (detalle.comprador?.correo) {
          envios.push(enviarAvisoPagoManual(emailData, detalle.comprador.correo, detalle.comprador.nombre || 'Cliente', aviso));
        }
        if (detalle.vendedor?.correo) {
          envios.push(enviarAvisoPagoManual(emailData, detalle.vendedor.correo, detalle.vendedor.nombre || 'Vendedor', aviso));
        }
        await Promise.all(envios);
      }
    } catch (mailErr) {
      console.error('[Admin Pagos PATCH] No se pudieron enviar los avisos:', mailErr);
    }

    // Aviso in-app a las partes según la acción del administrador.
    const numero = `#${pedidoId}`;
    const avisos: NuevaNotificacion[] = [];
    if (accion === 'verificar_pago') {
      avisos.push({
        usuario_id: pedido.comprador_id,
        tipo: 'pago',
        titulo: `Pago verificado · pedido ${numero}`,
        mensaje: 'LiveMarket verificó tu transferencia y retiene el pago hasta la entrega.',
        enlace: '/dashboard',
      });
      avisos.push({
        usuario_id: pedido.vendedor_id,
        tipo: 'pago',
        titulo: `Pago verificado · pedido ${numero}`,
        mensaje: 'El pago del pedido fue verificado. Ya puedes aceptarlo y despacharlo.',
        enlace: '/comprar',
      });
    } else if (accion === 'rechazar_reporte') {
      avisos.push({
        usuario_id: pedido.comprador_id,
        tipo: 'pago',
        titulo: `Pago rechazado · pedido ${numero}`,
        mensaje: 'Tu comprobante no fue válido. Revisa el motivo y vuelve a reportarlo.',
        enlace: '/dashboard',
      });
    } else if (accion === 'registrar_desembolso') {
      avisos.push({
        usuario_id: pedido.vendedor_id,
        tipo: 'pago_liberado',
        titulo: `Pago liberado · pedido ${numero}`,
        mensaje: `LiveMarket desembolsó $${(Number(pedido.total) || 0).toLocaleString('es-CO')} de tu pedido.`,
        enlace: '/comprar',
      });
    } else if (accion === 'registrar_devolucion') {
      avisos.push({
        usuario_id: pedido.comprador_id,
        tipo: 'pago',
        titulo: `Devolución registrada · pedido ${numero}`,
        mensaje: 'LiveMarket registró la devolución de tu pago.',
        enlace: '/dashboard',
      });
    }
    await crearNotificaciones(admin, avisos);

    return CORS.json(request, { message: 'Estado de pago actualizado.' }, 200);
  } catch (err) {
    console.error('[Admin Pagos PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

function convertirPedidoEmail(pedido: any): PedidoEmailData {
  const items: PedidoEmailItem[] = (pedido.items || []).map((item: any) => ({
    nombre: item.producto?.nombre || 'Producto',
    cantidad: Number(item.cantidad) || 0,
    precioUnitario: Number(item.precio_unitario) || 0,
  }));
  const finalizado = ['liberado', 'reembolsado'].includes(pedido.pago_estado);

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
    referenciaPago: finalizado ? pedido.pago_operacion_referencia : pedido.pago_referencia,
    items,
    fecha: pedido.created_at || new Date().toISOString(),
  };
}
