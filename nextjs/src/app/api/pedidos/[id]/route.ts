import type { SupabaseClient } from '@supabase/supabase-js';
import { cors, requireUser, mapErrorBD } from '@/lib/api/http';
import { exigirTiendaActiva } from '@/lib/api/tienda';
import { createAdminSupabase } from '@/lib/supabase/server';
import { crearNotificaciones, type NuevaNotificacion } from '@/lib/notificaciones';
import {
  enviarCompradorCambioEstado,
  enviarVendedorCambioEstado,
  enviarAvisoPagoManual,
  type EstadoAvisoPagoManual,
  type PedidoEmailData,
  type PedidoEmailItem,
} from '@/lib/emails';

const CORS = cors('GET, PATCH, DELETE, OPTIONS');

const ESTADOS_VALIDOS = ['pendiente', 'confirmado', 'enviado', 'entregado', 'cancelado'] as const;

// Un pedido ya despachado no se puede editar ni borrar.
const ESTADOS_EN_CAMINO = ['enviado', 'entregado'];

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireUser(request);
  if (!auth.ok) return CORS.json(request, { error: auth.mensaje }, auth.status);

  const { id } = await params;

  try {
    const { data, error } = await auth.db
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
      `)
      .eq('id', id)
      .single();

    if (error) {
      console.error('[Pedido Individual GET] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    // Verificar que el usuario sea el comprador o el vendedor
    if (data.comprador_id !== auth.usuario.id && data.vendedor_id !== auth.usuario.id) {
      return CORS.json(request, { error: 'No tienes permiso para ver este pedido.' }, 403);
    }

    return CORS.json(request, { data }, 200);
  } catch (err) {
    console.error('[Pedido Individual GET] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

/** Cambia estados de pedido sin afirmar que el dinero se movió automáticamente. */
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
    const { estado, ciudad, municipio, direccion, referencia_entrega, metodo_pago } = body ?? {};

    // 1. Obtener el pedido para verificar permisos y estado actual
    const { data: pedido, error: fetchErr } = await auth.db
      .from('pedidos')
      .select('comprador_id, vendedor_id, estado, pago_estado, pago_destino, total, metodo_pago, ciudad, municipio, direccion, referencia_entrega')
      .eq('id', id)
      .single();

    if (fetchErr || !pedido) {
      return CORS.json(request, { error: 'Pedido no encontrado.' }, 404);
    }

    const esVendedor = pedido.vendedor_id === auth.usuario.id;
    const esComprador = pedido.comprador_id === auth.usuario.id;

    if (!esVendedor && !esComprador) {
      return CORS.json(request, { error: 'No tienes permiso para actualizar este pedido.' }, 403);
    }

    const cambios: Record<string, unknown> = {};
    let avisoPago: EstadoAvisoPagoManual | null = null;

    if (estado !== undefined) {
      if (!ESTADOS_VALIDOS.includes(estado)) {
        return CORS.json(request, { error: 'Estado de pedido no válido.' }, 400);
      }

      if (esVendedor) {
        if (pedido.estado === 'pendiente') {
          if (!['confirmado', 'cancelado'].includes(estado)) {
            return CORS.json(request, { error: 'Desde pendiente sólo puedes confirmar o rechazar el pedido.' }, 400);
          }
          if (estado === 'confirmado' && pedido.metodo_pago === 'transferencia' && pedido.pago_estado !== 'verificado') {
            return CORS.json(request, { error: 'Espera a que LiveMarket confirme la transferencia antes de aceptar el pedido.' }, 409);
          }
          if (estado === 'cancelado' && pedido.metodo_pago === 'transferencia') {
            if (pedido.pago_estado === 'verificado') {
              cambios.pago_estado = 'reembolso_pendiente';
              avisoPago = 'reembolso_pendiente';
            } else if (pedido.pago_estado === 'pendiente' || pedido.pago_estado === 'no_pagado') {
              cambios.pago_estado = 'no_pagado';
              avisoPago = 'no_pagado';
            } else if (pedido.pago_estado === 'reportado') {
              avisoPago = 'reportado';
            }
          }
        } else if (pedido.estado === 'confirmado' && estado === 'enviado') {
          // El vendedor puede iniciar el rastreo después de aceptar.
        } else if (pedido.estado === 'enviado' && estado === 'entregado') {
          // Al entregar, el escrow queda listo para que el administrador
          // libere el desembolso al vendedor.
          if (pedido.metodo_pago === 'transferencia' && pedido.pago_destino !== 'vendedor' && pedido.pago_estado === 'verificado') {
            cambios.pago_estado = 'liberacion_pendiente';
            avisoPago = 'liberacion_pendiente';
          }
        } else {
          return CORS.json(request, { error: 'Ese cambio de estado no está permitido para el pedido.' }, 409);
        }
      } else if (esComprador) {
        if (estado !== 'cancelado' || pedido.estado !== 'pendiente') {
          return CORS.json(request, { error: 'No tienes permiso para cambiar el estado de este pedido.' }, 403);
        }
        if (pedido.metodo_pago === 'transferencia') {
          if (pedido.pago_estado === 'verificado') {
            cambios.pago_estado = 'reembolso_pendiente';
            avisoPago = 'reembolso_pendiente';
          } else if (pedido.pago_estado === 'pendiente' || pedido.pago_estado === 'no_pagado') {
            cambios.pago_estado = 'no_pagado';
            avisoPago = 'no_pagado';
          } else if (pedido.pago_estado === 'reportado') {
            avisoPago = 'reportado';
          }
        }
      } else {
        return CORS.json(request, { error: 'No tienes permiso para actualizar este pedido.' }, 403);
      }

      cambios.estado = estado;
      if (cambios.pago_estado) cambios.pago_actualizado_at = new Date().toISOString();
    }

    if (metodo_pago !== undefined && metodo_pago !== pedido.metodo_pago) {
      return CORS.json(request, { error: 'No se puede cambiar el método de pago después de crear el pedido.' }, 400);
    }

    const tocaEntrega =
      ciudad !== undefined ||
      municipio !== undefined ||
      direccion !== undefined ||
      referencia_entrega !== undefined;

    if (tocaEntrega) {
      if (!esComprador || esVendedor) {
        return CORS.json(request, { error: 'Sólo el comprador puede editar los datos de entrega.' }, 403);
      }
      if (pedido.estado !== 'pendiente') {
        return CORS.json(request, { error: 'Sólo puedes editar la entrega de un pedido pendiente.' }, 400);
      }

      const obligatorios: Array<[string, unknown]> = [
        ['ciudad', ciudad],
        ['municipio', municipio],
        ['direccion', direccion]
      ];
      for (const [campo, valor] of obligatorios) {
        if (valor !== undefined && (typeof valor !== 'string' || !valor.trim())) {
          return CORS.json(request, { error: `El campo ${campo} no puede quedar vacío.` }, 400);
        }
      }

      if (ciudad !== undefined) cambios.ciudad = String(ciudad).trim();
      if (municipio !== undefined) cambios.municipio = String(municipio).trim();
      if (direccion !== undefined) cambios.direccion = String(direccion).trim();
      if (referencia_entrega !== undefined) {
        cambios.referencia_entrega = referencia_entrega ? String(referencia_entrega).trim() : null;
      }
    }

    if (Object.keys(cambios).length === 0) {
      return CORS.json(request, { error: 'No se enviaron cambios para actualizar.' }, 400);
    }

    const admin = await createAdminSupabase();
    const { data, error } = await admin
      .from('pedidos')
      .update(cambios)
      .eq('id', id)
      .eq('estado', pedido.estado)
      .eq('pago_estado', pedido.pago_estado)
      .select()
      .maybeSingle();

    if (error) {
      console.error('[Pedido PATCH] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }
    if (!data) {
      return CORS.json(request, { error: 'El pedido cambió mientras lo actualizabas. Recarga e inténtalo de nuevo.' }, 409);
    }

    try {
      const { emailData, compradorCorreo, vendedorCorreo } = await prepararEmailPedido(admin, data);
      const envios: Promise<unknown>[] = [];
      if (estado !== undefined && compradorCorreo && emailData) {
        envios.push(enviarCompradorCambioEstado(emailData, compradorCorreo));
      }
      // Si quien cambió el estado fue el propio comprador (p. ej. canceló),
      // el vendedor también debe enterarse. Cuando el cambio lo hace el
      // vendedor no se le notifica a sí mismo.
      if (estado !== undefined && esComprador && vendedorCorreo && emailData) {
        envios.push(enviarVendedorCambioEstado(emailData, vendedorCorreo));
      }
      if (avisoPago && emailData) {
        if (compradorCorreo) {
          envios.push(enviarAvisoPagoManual(emailData, compradorCorreo, emailData.compradorNombre, avisoPago));
        }
        if (vendedorCorreo) {
          envios.push(enviarAvisoPagoManual(emailData, vendedorCorreo, emailData.vendedorNombre, avisoPago));
        }
      }
      await Promise.all(envios);
      if (estado !== undefined && !compradorCorreo) {
        console.error('[Pedido PATCH] No se pudo notificar al comprador: el perfil no tiene correo disponible.', {
          pedidoId: id,
        });
      }
    } catch (efectoErr) {
      console.error('[Pedido PATCH] Error enviando correos:', efectoErr);
    }

    // Aviso in-app a la contraparte cuando cambia el estado del pedido.
    if (estado !== undefined) {
      const etiqueta = etiquetaEstadoPedido(estado);
      const avisos: NuevaNotificacion[] = [];
      if (esVendedor) {
        avisos.push({
          usuario_id: pedido.comprador_id,
          tipo: 'estado_pedido',
          titulo: `Pedido #${id}: ${etiqueta}`,
          mensaje: `Tu pedido cambió de estado a "${etiqueta}".`,
          enlace: '/dashboard',
        });
      } else if (esComprador) {
        avisos.push({
          usuario_id: pedido.vendedor_id,
          tipo: 'estado_pedido',
          titulo: `Pedido #${id}: ${etiqueta}`,
          mensaje: `El comprador actualizó el pedido a "${etiqueta}".`,
          enlace: '/comprar',
        });
      }
      await crearNotificaciones(admin, avisos);
    }

    return CORS.json(request, { data, message: 'Pedido actualizado con éxito.' }, 200);
  } catch (err) {
    console.error('[Pedido PATCH] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

/**
 * Elimina un pedido. Reglas:
 *  - Sólo las partes del pedido (comprador o vendedor).
 *  - No se puede eliminar un pedido en camino o entregado.
 *  - El comprador puede eliminar pedidos pendientes o cancelados.
 *  - El vendedor sólo puede eliminar pedidos cancelados.
 */
export async function DELETE(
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
    const { data: pedido, error: fetchErr } = await auth.db
      .from('pedidos')
      .select('comprador_id, vendedor_id, estado, metodo_pago, pago_estado')
      .eq('id', id)
      .single();

    if (fetchErr || !pedido) {
      return CORS.json(request, { error: 'Pedido no encontrado.' }, 404);
    }

    const esVendedor = pedido.vendedor_id === auth.usuario.id;
    const esComprador = pedido.comprador_id === auth.usuario.id;

    if (!esVendedor && !esComprador) {
      return CORS.json(request, { error: 'No tienes permiso para eliminar este pedido.' }, 403);
    }

    if (ESTADOS_EN_CAMINO.includes(pedido.estado)) {
      return CORS.json(request, { error: 'No puedes eliminar un pedido que ya está en camino o entregado.' }, 400);
    }

    if (esVendedor && !esComprador && pedido.estado !== 'cancelado') {
      return CORS.json(request, { error: 'El vendedor sólo puede eliminar pedidos cancelados.' }, 400);
    }
    if (pedido.metodo_pago === 'transferencia' &&
        !['pendiente', 'no_pagado'].includes(pedido.pago_estado)) {
      return CORS.json(request, { error: 'No se puede eliminar un pedido con un pago reportado o verificado. Conservamos el registro para el seguimiento financiero.' }, 409);
    }

    const admin = await createAdminSupabase();
    const { error } = await admin.from('pedidos').delete().eq('id', id);

    if (error) {
      console.error('[Pedido DELETE] Error:', error);
      const mapped = mapErrorBD(error);
      return CORS.json(request, { error: mapped?.mensaje }, mapped?.status || 500);
    }

    return CORS.json(request, { message: 'Pedido eliminado con éxito.' }, 200);
  } catch (err) {
    console.error('[Pedido DELETE] Error inesperado:', err);
    return CORS.json(request, { error: 'Error interno del servidor.' }, 500);
  }
}

/** Reúne los datos necesarios para los correos del pedido ya actualizado. */
async function prepararEmailPedido(
  db: SupabaseClient,
  pedido: any
): Promise<{ emailData: PedidoEmailData | null; compradorCorreo: string; vendedorCorreo: string }> {
  const [
    { data: items, error: itemsError },
    { data: usuarios, error: usuariosError },
  ] = await Promise.all([
    db
      .from('pedido_items')
      .select('cantidad, precio_unitario, producto:productos(id, nombre)')
      .eq('pedido_id', pedido.id),
    db
      .from('usuarios')
      .select('id, nombre, correo')
      .in('id', [pedido.comprador_id, pedido.vendedor_id]),
  ]);
  if (itemsError) {
    console.error('[Pedido PATCH] No se pudieron consultar los productos para el correo:', itemsError.message);
  }
  if (usuariosError) {
    console.error('[Pedido PATCH] No se pudieron consultar los destinatarios del correo:', usuariosError.message);
  }

  const comprador = (usuarios || []).find((u: any) => u.id === pedido.comprador_id);
  const vendedor = (usuarios || []).find((u: any) => u.id === pedido.vendedor_id);

  const emailItems: PedidoEmailItem[] = (items || []).map((i: any) => ({
    nombre: i.producto?.nombre || 'Producto',
    cantidad: Number(i.cantidad) || 0,
    precioUnitario: Number(i.precio_unitario) || 0,
  }));

  const emailData: PedidoEmailData = {
    pedidoId: pedido.id,
    estado: pedido.estado,
    pagoEstado: pedido.pago_estado || 'pendiente',
    metodoPago: pedido.metodo_pago,
    total: Number(pedido.total) || 0,
    compradorNombre: comprador?.nombre || 'Cliente',
    vendedorNombre: vendedor?.nombre || 'Vendedor',
    ciudad: pedido.ciudad,
    municipio: pedido.municipio,
    direccion: pedido.direccion,
    referenciaEntrega: pedido.referencia_entrega,
    referenciaPago: pedido.pago_operacion_referencia || pedido.pago_referencia,
    items: emailItems,
    fecha: pedido.created_at || new Date().toISOString(),
  };

  return {
    emailData,
    compradorCorreo: comprador?.correo || '',
    vendedorCorreo: vendedor?.correo || '',
  };
}

/** Etiqueta legible de un estado de pedido (para los avisos in-app). */
function etiquetaEstadoPedido(estado: string): string {
  const etiquetas: Record<string, string> = {
    pendiente: 'Pendiente',
    confirmado: 'Confirmado',
    enviado: 'En camino',
    entregado: 'Entregado',
    cancelado: 'Cancelado',
  };
  return etiquetas[estado] || estado;
}
