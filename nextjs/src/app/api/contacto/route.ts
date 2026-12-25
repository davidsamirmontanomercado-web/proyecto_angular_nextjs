import { cors, leerCuerpoJson } from '@/lib/api/http';
import { sendEmail } from '@/lib/resend';

const CORS = cors('POST, OPTIONS');

// Correo de soporte que recibe los mensajes del formulario de contacto.
const SOPORTE_EMAIL = process.env.SOPORTE_EMAIL?.trim() || 'jv602409@gmail.com';

// Validación deliberadamente laxa: sólo se comprueba que tenga forma de correo.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function esc(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function OPTIONS(request: Request) {
  return CORS.empty(request);
}

export async function POST(request: Request) {
  const body = await leerCuerpoJson(request);

  const nombre = typeof body?.nombre === 'string' ? body.nombre.trim() : '';
  const correo = typeof body?.correo === 'string' ? body.correo.trim() : '';
  const mensaje = typeof body?.mensaje === 'string' ? body.mensaje.trim() : '';

  if (!correo || !EMAIL_RE.test(correo)) {
    return CORS.json(request, { error: 'El correo electrónico no es válido.' }, 400);
  }

  if (!mensaje) {
    return CORS.json(request, { error: 'Escribe tu mensaje.' }, 400);
  }

  const asunto = `Contacto desde LiveMarket · ${nombre || correo}`;
  const filas = [
    ['Nombre', nombre || '-'],
    ['Correo', correo],
    ['Mensaje', mensaje],
  ];

  const cuerpoHtml = filas
    .map(
      ([etiqueta, valor]) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#64748b;vertical-align:top;">${esc(etiqueta)}</td>` +
        `<td style="padding:6px 0;color:#0f172a;font-weight:600;">${esc(valor)}</td></tr>`
    )
    .join('');

  const html = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f172a; margin: 0 0 8px;">Nuevo mensaje de contacto</h2>
      <p style="color: #334155;">Un usuario envió un mensaje desde el formulario de contacto de LiveMarket.</p>
      <table style="width: 100%; border-collapse: collapse; margin-top: 12px;">${cuerpoHtml}</table>
      <p style="color: #64748b; font-size: 12px; margin-top: 24px;">Mensaje enviado desde la app de LiveMarket.</p>
    </div>
  `;

  const text = [
    'Nuevo mensaje de contacto',
    '',
    `Nombre: ${nombre || '-'}`,
    `Correo: ${correo}`,
    '',
    `Mensaje: ${mensaje}`,
  ].join('\n');

  const envio = await sendEmail({
    to: SOPORTE_EMAIL,
    replyTo: correo,
    subject: asunto,
    html,
    text,
  });

  if (!envio.ok || envio.estado !== 'encolado') {
    console.error('[Contacto] Resend no encoló el mensaje:', {
      estado: envio.estado,
      statusCode: envio.statusCode,
    });
    return CORS.json(
      request,
      { error: 'No se pudo enviar el mensaje. Intenta de nuevo o escríbenos por WhatsApp.' },
      502
    );
  }

  console.log('[Contacto] Mensaje encolado por Resend.', {
    statusCode: envio.statusCode,
    messageId: envio.messageId,
  });

  return CORS.json(request, { message: 'Mensaje enviado a soporte.' }, 200);
}
