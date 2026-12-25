/**
 * ====== CONFIGURACIÓN DE SOPORTE ======
 * Cambia aquí los datos de contacto que ve el vendedor con la tienda bloqueada.
 *
 * - `SOPORTE_EMAIL`: correo de soporte.
 * - `SOPORTE_WHATSAPP_DISPLAY`: número tal como se muestra al usuario.
 * - `SOPORTE_WHATSAPP_LINK`: solo dígitos con indicativo (sin +, espacios ni
 *   guiones), que es el formato que exige WhatsApp para el enlace wa.me.
 *
 * Recuerda: los cambios surten efecto al volver a desplegar el frontend.
 */
export const SOPORTE_EMAIL = 'jv602409@gmail.com';

/** Número de WhatsApp tal como se muestra al usuario. */
export const SOPORTE_WHATSAPP_DISPLAY = '+57 300 214 5030';

/** Solo dígitos con indicativo para construir el enlace wa.me. */
export const SOPORTE_WHATSAPP_LINK = '573002145030';

const ASUNTO_BLOQUEO = 'Solicitud de revisión: mi tienda fue bloqueada';

/** Cuerpo del mensaje (correo o WhatsApp) con el caso del vendedor prellenado. */
export function mensajeSoporteBloqueo(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  return [
    'Hola equipo de LiveMarket,',
    '',
    'Creo que el bloqueo de mi tienda es un error y solicito una revisión.',
    '',
    `Nombre: ${usuario?.nombre ?? '-'}`,
    `Correo: ${usuario?.correo ?? '-'}`,
    `Motivo indicado: ${motivo ?? 'No especificado'}`
  ].join('\n');
}

/** Detecta un dispositivo móvil para elegir el enlace de correo adecuado. */
export function esCorreoMovil(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent);
}

/**
 * Enlace para redactar el correo de soporte.
 *
 * - En **móvil** se usa `mailto:` porque abre directamente la app de correo en
 *   modo redacción. El enlace web de Gmail en el celular suele caer en la
 *   bandeja de entrada en vez de abrir el redactor.
 * - En **escritorio** se usa el enlace web de Gmail (`view=cm`), ya que
 *   `mailto:` no hace nada si no hay una app de correo configurada.
 */
export function enlaceCorreoSoporte(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const cuerpo = mensajeSoporteBloqueo(usuario, motivo);
  const asunto = encodeURIComponent(ASUNTO_BLOQUEO);
  const body = encodeURIComponent(cuerpo);

  if (esCorreoMovil()) {
    return `mailto:${SOPORTE_EMAIL}?subject=${asunto}&body=${body}`;
  }

  return (
    'https://mail.google.com/mail/?view=cm&fs=1' +
    `&to=${encodeURIComponent(SOPORTE_EMAIL)}` +
    `&su=${asunto}` +
    `&body=${body}`
  );
}

/**
 * Enlace que abre la **app de Gmail** directamente en modo redacción. Si el
 * dispositivo no tiene la app instalada, el llamador debe usar `mailto:` como
 * respaldo.
 */
export function enlaceGmailApp(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const cuerpo = mensajeSoporteBloqueo(usuario, motivo);
  return (
    'googlegmail://co' +
    `?to=${encodeURIComponent(SOPORTE_EMAIL)}` +
    `&subject=${encodeURIComponent(ASUNTO_BLOQUEO)}` +
    `&body=${encodeURIComponent(cuerpo)}`
  );
}

/** Enlace de WhatsApp (wa.me) con el caso del vendedor prellenado. */
export function enlaceWhatsAppSoporte(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const cuerpo = mensajeSoporteBloqueo(usuario, motivo);
  return `https://wa.me/${SOPORTE_WHATSAPP_LINK}?text=${encodeURIComponent(cuerpo)}`;
}
