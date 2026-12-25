import { Resend } from 'resend';

// =============================================================================
// Proveedor de correo: Resend (https://resend.com)
// -----------------------------------------------------------------------------
// Envía correos transaccionales (recuperación de contraseña, etc.).
// Resend solo requiere verificación DNS (SPF/DKIM); NO exige que el dominio
// tenga una web pública, a diferencia de MailerSend que rechazó la cuenta.
//
// MEJORAS DE ENTREGABILIDAD (para que los correos lleguen a la bandeja principal):
//   1. SPF + DKIM ya configurados en el dominio (verificación de Resend).
//   2. DMARC: AÑADE este registro TXT en tu DNS para reducir spam:
//        Tipo: TXT | Nombre: _dmarc.signasep.site
//        Valor: v=DMARC1; p=none; rua=mailto:jv602409@gmail.com
//   3. Remitente reconocible (no "no-reply" genérico).
//   4. Cabecera List-Unsubscribe para cumplir normativas anti-spam.
//   5. Contenido con texto plano equivalente al HTML.
// =============================================================================

const resend = new Resend(process.env.RESEND_API_KEY || '');

interface MailOptions {
  to: string;
  toName?: string;
  subject: string;
  text?: string;
  html: string;
  /** Dirección a la que responde el destinatario. Si se omite se usa MAIL_REPLY_TO. */
  replyTo?: string;
}

/** Error ya normalizado y sin datos sensibles (nunca incluye la API Key). */
export interface MailError {
  statusCode?: number;
  code?: string;
  message?: string;
  /** Campos que el proveedor señaló como inválidos. Nunca sus valores. */
  campos?: string[];
  /** Códigos de error del proveedor, si los hay. */
  codigos?: string[];
}

/** Aviso devuelto por el proveedor. */
export interface MailWarning {
  type?: string;
  message?: string;
}

/**
 * Estado real del envío. En Resend un `200` con `id` significa que el mensaje
 * fue aceptado y está en cola para enviarse. Cualquier otro caso se considera
 * `rechazado`.
 */
export type EstadoEnvio =
  | 'encolado'
  | 'pausado'
  | 'suprimido_parcial'
  | 'suprimido_total'
  | 'rechazado';

export type MailSendResult =
  | {
      ok: true;
      statusCode: number;
      estado: Exclude<EstadoEnvio, 'rechazado'>;
      messageId: string | null;
      envioPausado: boolean;
      avisos: MailWarning[];
    }
  | {
      ok: false;
      estado: 'rechazado';
      statusCode?: number;
      error: MailError;
    };

// Remitente: nombre reconocible de la marca. "no-reply" sigue siendo válido,
// pero el nombre "LiveMarket" ayuda a los filtros a identificar el remitente.
const fromEmail = process.env.MAIL_FROM?.trim() || 'soporte@signasep.site';
const fromName = process.env.MAIL_FROM_NAME?.trim() || 'LiveMarket';

// Dirección de respuesta: a donde llegan las respuestas de los usuarios.
// Si no se define, se usa la misma que el remitente.
const replyToEmail = process.env.MAIL_REPLY_TO || fromEmail;

/**
 * Envía un correo usando Resend y devuelve el estado REAL del envío.
 *
 * No registra ni devuelve la respuesta completa: sólo se expone lo necesario
 * para diagnosticar (código HTTP, estado, identificador del mensaje y errores
 * normalizados sin datos sensibles).
 */
export async function sendEmail({
  to,
  subject,
  text,
  html,
  replyTo,
}: MailOptions): Promise<MailSendResult> {
  if (!process.env.RESEND_API_KEY) {
    console.error('[Resend] RESEND_API_KEY no está definida en el entorno.');
    return {
      ok: false,
      estado: 'rechazado',
      error: {
        code: 'MISSING_API_KEY',
        message: 'Falta configurar RESEND_API_KEY en el backend.',
      },
    };
  }

  const destinatario = to.trim();
  if (!destinatario) {
    console.error('[Resend] Envío rechazado: destinatario vacío.');
    return {
      ok: false,
      estado: 'rechazado',
      error: {
        code: 'MISSING_RECIPIENT',
        message: 'No hay un correo destinatario disponible.',
      },
    };
  }

  // Versión en texto plano: importante para entregabilidad. Los filtros de spam
  // penalizan correos que solo tienen HTML sin equivalente en texto plano.
  const textContent = text || html.replace(/<[^>]*>?/gm, '').trim();

  try {
    const { data, error } = await resend.emails.send({
      from: `${fromName} <${fromEmail}>`,
      to: [destinatario],
      replyTo: replyTo || replyToEmail,
      subject,
      html,
      text: textContent,
      // Cabeceras que mejoran la entregabilidad y el cumplimiento normativo:
      //   - List-Unsubscribe: obligatorio en muchos países, reduce spam score.
      //   - List-Unsubscribe-Post: compatibilidad con One-Click Unsubscribe.
      headers: {
        'List-Unsubscribe': `<mailto:${replyToEmail}?subject=unsubscribe>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });

    if (error || !data?.id) {
      const normalizado: MailError = {
        statusCode: (error as any)?.statusCode,
        code: (error as any)?.name,
        message: error?.message,
      };

      console.error('[Resend] Envío rechazado:', {
        statusCode: normalizado.statusCode,
        code: normalizado.code,
        message: normalizado.message,
      });

      return {
        ok: false,
        estado: 'rechazado',
        statusCode: normalizado.statusCode,
        error: normalizado,
      };
    }

    console.log('[Resend] Respuesta del proveedor:', {
      statusCode: 200,
      estado: 'encolado',
      messageId: data.id,
    });

    return {
      ok: true,
      statusCode: 200,
      estado: 'encolado',
      messageId: data.id,
      envioPausado: false,
      avisos: [],
    };
  } catch (err: any) {
    // Error de red/DNS o error inesperado del SDK.
    const normalizado: MailError = {
      message: err?.message || 'Error desconocido al enviar el correo',
    };

    console.error('[Resend] Error inesperado:', normalizado.message);

    return {
      ok: false,
      estado: 'rechazado',
      error: normalizado,
    };
  }
}
