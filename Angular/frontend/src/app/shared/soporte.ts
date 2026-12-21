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

/**
 * Enlace para redactar el correo en la web (Gmail). Se usa esta versión y no
 * `mailto:` porque `mailto:` no hace nada en dispositivos sin una app de correo
 * configurada; un enlace https siempre abre algo.
 */
export function enlaceCorreoSoporte(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const cuerpo = mensajeSoporteBloqueo(usuario, motivo);
  return (
    'https://mail.google.com/mail/?view=cm&fs=1' +
    `&to=${encodeURIComponent(SOPORTE_EMAIL)}` +
    `&su=${encodeURIComponent(ASUNTO_BLOQUEO)}` +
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
