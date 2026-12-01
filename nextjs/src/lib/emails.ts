import { sendEmail, type MailSendResult } from '@/lib/resend';
import type { InfoPagoTransferencia } from '@/lib/pago';

// =============================================================================
// Correos transaccionales de pedidos (LiveMarket)
// -----------------------------------------------------------------------------
// Plantillas reutilizables para avisar a comprador y vendedor del ciclo de vida
// de un pedido. Todo el contenido se escapa para evitar inyección de HTML.
// =============================================================================

export interface PedidoEmailItem {
  nombre: string;
  cantidad: number;
  precioUnitario: number;
}

export interface PedidoEmailData {
  pedidoId: number;
  estado: string;
  pagoEstado: string;
  metodoPago: string;
  total: number;
  compradorNombre: string;
  vendedorNombre: string;
  ciudad: string;
  municipio: string;
  direccion: string;
  referenciaEntrega?: string | null;
  referenciaPago?: string | null;
  items: PedidoEmailItem[];
  fecha: string;
}

function esc(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatearMoneda(valor: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Number(valor) || 0);
}

export function etiquetaEstado(estado: string): string {
  switch (estado) {
    case 'pendiente': return 'Pendiente de aprobación';
    case 'confirmado': return 'Confirmado';
    case 'enviado': return 'Enviado';
    case 'entregado': return 'Entregado';
    case 'cancelado': return 'Cancelado';
    default: return estado;
  }
}

export function etiquetaPago(pago: string): string {
  switch (pago) {
    case 'pendiente': return 'Transferencia pendiente';
    case 'reportado': return 'Pago reportado, pendiente de verificación';
    case 'verificado': return 'Pago verificado';
    case 'liberacion_pendiente': return 'Desembolso manual pendiente';
    case 'reembolso_pendiente': return 'Devolución manual pendiente';
    case 'liberado': return 'Desembolso registrado';
    case 'reembolsado': return 'Devolución registrada';
    case 'no_pagado': return 'Sin pago recibido';
    case 'no_aplica': return 'No aplica';
    default: return pago;
  }
}

const COLOR_MARCA = '#0f172a';
const COLOR_SOFT = '#64748b';

/** Envoltura común: tarjeta con cabecera de marca, cuerpo y pie. */
function plantilla(titulo: string, intro: string, cuerpoHtml: string, cta?: { texto: string; url?: string }): string {
  const boton = cta
    ? `<div style="text-align:center;margin:28px 0;">
         ${cta.url
          ? `<a href="${esc(cta.url)}" style="background:${COLOR_MARCA};color:#fff;padding:12px 26px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block;">${esc(cta.texto)}</a>`
          : `<span style="background:${COLOR_MARCA};color:#fff;padding:12px 26px;border-radius:10px;font-weight:700;display:inline-block;">${esc(cta.texto)}</span>`}
       </div>`
    : '';

  return `
  <div style="font-family:Segoe UI,Arial,sans-serif;background:#f1f5f9;padding:24px;">
    <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
      <div style="background:${COLOR_MARCA};padding:22px 28px;">
        <h1 style="margin:0;color:#fff;font-size:20px;letter-spacing:.3px;">LiveMarket</h1>
      </div>
      <div style="padding:28px;">
        <h2 style="margin:0 0 10px;color:#0f172a;font-size:19px;">${esc(titulo)}</h2>
        <p style="margin:0 0 18px;color:#334155;font-size:14px;line-height:1.6;">${intro}</p>
        ${cuerpoHtml}
        ${boton}
      </div>
      <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;">
        <p style="margin:0;color:${COLOR_SOFT};font-size:12px;">
          Recibes este correo porque realizaste una compra o venta en LiveMarket.
        </p>
      </div>
    </div>
  </div>`;
}

/** Tarjeta con una fila etiqueta/valor. */
function fila(label: string, valor: string): string {
  return `<tr>
    <td style="padding:7px 0;color:${COLOR_SOFT};font-size:13px;">${esc(label)}</td>
    <td style="padding:7px 0;color:#0f172a;font-size:13px;text-align:right;font-weight:600;">${valor}</td>
  </tr>`;
}

function bloqueDetalle(data: PedidoEmailData): string {
  const items = data.items
    .map(
      (i) => `<tr>
        <td style="padding:6px 0;color:#334155;font-size:13px;">${esc(i.cantidad)}x ${esc(i.nombre)}</td>
        <td style="padding:6px 0;color:#0f172a;font-size:13px;text-align:right;font-weight:600;">${formatearMoneda(i.precioUnitario * i.cantidad)}</td>
      </tr>`
    )
    .join('');

  return `
  <div style="border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;margin:16px 0;">
    <h3 style="margin:0 0 8px;color:#0f172a;font-size:14px;">Pedido #${esc(data.pedidoId)}</h3>
    <table style="width:100%;border-collapse:collapse;">
      ${fila('Estado', esc(etiquetaEstado(data.estado)))}
      ${fila('Pago', esc(etiquetaPago(data.pagoEstado)))}
      ${fila('Método', esc(data.metodoPago))}
      ${data.referenciaPago ? fila('Referencia reportada', esc(data.referenciaPago)) : ''}
    </table>
  </div>

  <div style="border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;margin:16px 0;">
    <h3 style="margin:0 0 8px;color:#0f172a;font-size:14px;">Productos</h3>
    <table style="width:100%;border-collapse:collapse;">${items}</table>
    <table style="width:100%;border-collapse:collapse;margin-top:8px;border-top:1px solid #e2e8f0;">
      <tr>
        <td style="padding:10px 0 0;color:#0f172a;font-weight:700;font-size:14px;">Total</td>
        <td style="padding:10px 0 0;text-align:right;color:#0f172a;font-weight:800;font-size:15px;">${formatearMoneda(data.total)}</td>
      </tr>
    </table>
  </div>

  <div style="border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;margin:16px 0;">
    <h3 style="margin:0 0 8px;color:#0f172a;font-size:14px;">Entrega</h3>
    <table style="width:100%;border-collapse:collapse;">
      ${fila('Destino', esc(`${data.municipio}, ${data.ciudad}`))}
      ${fila('Dirección', esc(data.direccion))}
      ${data.referenciaEntrega ? fila('Referencia', esc(data.referenciaEntrega)) : ''}
    </table>
  </div>`;
}

function bloqueTransferencia(info: InfoPagoTransferencia): string {
  const filas = [
    info.banco
      ? `<tr><td style="padding:6px 0;color:${COLOR_SOFT};font-size:13px;">Banco</td><td style="padding:6px 0;text-align:right;color:#0f172a;font-weight:700;font-size:13px;">${esc(info.banco)}</td></tr>`
      : '',
    info.numeroCuenta
      ? `<tr><td style="padding:6px 0;color:${COLOR_SOFT};font-size:13px;">Cuenta ${esc(info.tipoCuenta)}</td><td style="padding:6px 0;text-align:right;color:#0f172a;font-weight:700;font-size:13px;font-family:monospace;">${esc(info.numeroCuenta)}</td></tr>`
      : '',
    `<tr><td style="padding:6px 0;color:${COLOR_SOFT};font-size:13px;">Titular</td><td style="padding:6px 0;text-align:right;color:#0f172a;font-weight:700;font-size:13px;">${esc(info.titular)}</td></tr>`,
    info.nit ? `<tr><td style="padding:6px 0;color:${COLOR_SOFT};font-size:13px;">NIT/CC</td><td style="padding:6px 0;text-align:right;color:#0f172a;font-weight:700;font-size:13px;">${esc(info.nit)}</td></tr>` : '',
    info.nequi ? `<tr><td style="padding:6px 0;color:${COLOR_SOFT};font-size:13px;">Nequi</td><td style="padding:6px 0;text-align:right;color:#0f172a;font-weight:700;font-size:13px;font-family:monospace;">${esc(info.nequi)}</td></tr>` : '',
    info.daviplata ? `<tr><td style="padding:6px 0;color:${COLOR_SOFT};font-size:13px;">Daviplata</td><td style="padding:6px 0;text-align:right;color:#0f172a;font-weight:700;font-size:13px;font-family:monospace;">${esc(info.daviplata)}</td></tr>` : '',
  ].join('');

  return `
  <div style="border:1px solid #bfdbfe;background:#eff6ff;border-radius:12px;padding:16px 18px;margin:16px 0;">
    <h3 style="margin:0 0 8px;color:#1e3a8a;font-size:14px;">Datos para tu transferencia</h3>
    <table style="width:100%;border-collapse:collapse;">${filas}</table>
    <p style="margin:12px 0 0;color:#1e3a8a;font-size:12px;">
      La referencia informada quedó asociada al pedido. El administrador verificará el ingreso
      en la cuenta bancaria; este correo no confirma que el dinero haya sido recibido.
    </p>
  </div>`;
}

// ---------------------------------------------------------------------------
// Vendedor: alguien quiere comprar
// ---------------------------------------------------------------------------
export function enviarVendedorNuevaCompra(data: PedidoEmailData, correo: string): Promise<MailSendResult> {
  const html = plantilla(
    '¡Alguien quiere comprar tus productos!',
    `Hola <strong>${esc(data.vendedorNombre)}</strong>, tienes un nuevo pedido de <strong>${esc(data.compradorNombre)}</strong>. Si el pago es por transferencia, espera a que el administrador confirme el ingreso antes de aceptar.`,
    bloqueDetalle(data),
    { texto: 'Acepta o rechaza el pedido desde tu perfil' }
  );

  return sendEmail({
    to: correo,
    toName: data.vendedorNombre,
    subject: `🛒 Nuevo pedido #${data.pedidoId}: alguien quiere comprar tus productos`,
    html,
    text: `Nuevo pedido #${data.pedidoId} de ${data.compradorNombre}. Total: ${formatearMoneda(data.total)}. Si el pago es por transferencia, espera la verificación del administrador antes de aceptarlo.`,
  });
}

// ---------------------------------------------------------------------------
// Comprador: confirmación + rastreo con toda la información
// ---------------------------------------------------------------------------
export function enviarCompradorPedidoCreado(
  data: PedidoEmailData,
  correo: string,
  infoPago: InfoPagoTransferencia | null
): Promise<MailSendResult> {
  const esTransferencia = data.metodoPago === 'transferencia';
  const bloquePago = esTransferencia && infoPago ? bloqueTransferencia(infoPago) : '';
  const intro = esTransferencia
    ? `Hola <strong>${esc(data.compradorNombre)}</strong>, recibimos tu pedido y la referencia de transferencia. El pago quedó reportado, pendiente de verificación manual en la cuenta bancaria.`
    : `Hola <strong>${esc(data.compradorNombre)}</strong>, tu pedido quedó registrado. Te avisaremos sobre cada cambio del rastreo.`;

  const html = plantilla(
    'Recibimos tu pedido',
    intro,
    bloqueDetalle(data) + bloquePago,
    { texto: 'Sigue el rastreo de tu pedido en tu perfil' }
  );

  return sendEmail({
    to: correo,
    toName: data.compradorNombre,
    subject: `Pedido #${data.pedidoId} recibido - LiveMarket`,
    html,
    text: esTransferencia
      ? `Recibimos tu pedido #${data.pedidoId} y la referencia de transferencia. El pago quedó reportado, pendiente de verificación manual. Total: ${formatearMoneda(data.total)}.`
      : `Recibimos tu pedido #${data.pedidoId}. Total: ${formatearMoneda(data.total)}. Estado: ${etiquetaEstado(data.estado)}.`,
  });
}

// ---------------------------------------------------------------------------
// Comprador: actualización de rastreo (confirmado/enviado/entregado)
// ---------------------------------------------------------------------------
export function enviarCompradorCambioEstado(data: PedidoEmailData, correo: string): Promise<MailSendResult> {
  const html = plantilla(
    `Actualización de tu pedido #${data.pedidoId}`,
    `Hola <strong>${esc(data.compradorNombre)}</strong>, tu pedido cambió de estado a <strong>${esc(etiquetaEstado(data.estado))}</strong>.`,
    bloqueDetalle(data),
    { texto: 'Ver el rastreo completo en tu perfil' }
  );

  return sendEmail({
    to: correo,
    toName: data.compradorNombre,
    subject: `📦 Pedido #${data.pedidoId}: ${etiquetaEstado(data.estado)}`,
    html,
    text: `Tu pedido #${data.pedidoId} ahora está: ${etiquetaEstado(data.estado)}.`,
  });
}

export type EstadoAvisoPagoManual =
  | 'reportado'
  | 'verificado'
  | 'liberacion_pendiente'
  | 'reembolso_pendiente'
  | 'liberado'
  | 'reembolsado'
  | 'no_pagado';

export function enviarAvisoPagoManual(
  data: PedidoEmailData,
  correo: string,
  nombre: string,
  estado: EstadoAvisoPagoManual
): Promise<MailSendResult> {
  const mensajes: Record<EstadoAvisoPagoManual, { titulo: string; detalle: string }> = {
    reportado: {
      titulo: 'Transferencia reportada',
      detalle: 'El comprador informó una transferencia. El ingreso todavía debe ser verificado por el administrador en la cuenta bancaria.'
    },
    verificado: {
      titulo: 'Pago verificado',
      detalle: 'El administrador confirmó manualmente el ingreso del pago. El vendedor ya puede aceptar o rechazar el pedido.'
    },
    liberacion_pendiente: {
      titulo: 'Desembolso pendiente',
      detalle: 'El vendedor aceptó el pedido. El administrador debe realizar la transferencia bancaria al vendedor y registrar la referencia.'
    },
    reembolso_pendiente: {
      titulo: 'Devolución pendiente',
      detalle: 'El pedido fue cancelado después de verificar el ingreso. El administrador debe realizar manualmente la devolución y registrar su referencia.'
    },
    liberado: {
      titulo: 'Desembolso registrado',
      detalle: 'El administrador registró que realizó manualmente la transferencia correspondiente al vendedor.'
    },
    reembolsado: {
      titulo: 'Devolución registrada',
      detalle: 'El administrador registró que realizó manualmente la devolución al comprador.'
    },
    no_pagado: {
      titulo: 'No se confirmó el pago',
      detalle: 'El administrador no encontró el ingreso reportado. Si ya realizaste la transferencia, comunícate con soporte antes de volver a pagar.'
    }
  };
  const aviso = mensajes[estado];
  const referencia = data.referenciaPago
    ? `<p style="margin:8px 0 0;color:#334155;font-size:13px;">Referencia registrada: <strong>${esc(data.referenciaPago)}</strong></p>`
    : '';
  const cuerpo = `
    <div style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:12px;padding:16px 18px;margin:16px 0;">
      <h3 style="margin:0 0 8px;color:#0f172a;font-size:14px;">${esc(aviso.titulo)}</h3>
      <p style="margin:0;color:#334155;font-size:14px;line-height:1.6;">${esc(aviso.detalle)}</p>
      <p style="margin:8px 0 0;color:#334155;font-size:13px;">Pedido #${esc(data.pedidoId)} · Total: <strong>${formatearMoneda(data.total)}</strong></p>
      ${referencia}
    </div>`;
  const html = plantilla(
    `${aviso.titulo} · Pedido #${data.pedidoId}`,
    `Hola <strong>${esc(nombre)}</strong>, te informamos el estado del pago de tu pedido.`,
    cuerpo,
    { texto: 'Consulta el detalle y rastreo en tu perfil' }
  );

  return sendEmail({
    to: correo,
    toName: nombre,
    subject: `${aviso.titulo} - Pedido #${data.pedidoId}`,
    html,
    text: `${aviso.detalle} Pedido #${data.pedidoId}. Total: ${formatearMoneda(data.total)}.${data.referenciaPago ? ` Referencia: ${data.referenciaPago}.` : ''}`,
  });
}
