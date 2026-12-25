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

/** Paquete de la app de Gmail en Android. */
const PAQUETE_GMAIL_ANDROID = 'com.google.android.gm';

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

/** Detecta un dispositivo Android. */
export function esAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}

/** Detecta un dispositivo iOS (iPhone / iPad / iPod). */
export function esIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/** Detecta un dispositivo móvil para elegir el enlace de correo adecuado. */
export function esCorreoMovil(): boolean {
  if (typeof navigator === 'undefined') return false;
  return esAndroid() || esIOS() || /IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent);
}

/** Compositor web de Gmail (`view=cm`), que funciona en escritorio. */
function compositorWebGmail(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const asunto = encodeURIComponent(ASUNTO_BLOQUEO);
  const body = encodeURIComponent(mensajeSoporteBloqueo(usuario, motivo));
  return (
    'https://mail.google.com/mail/?view=cm&fs=1' +
    `&to=${encodeURIComponent(SOPORTE_EMAIL)}` +
    `&su=${asunto}` +
    `&body=${body}`
  );
}

/**
 * `mailto:` con el mensaje prellenado. Es el respaldo cuando no se puede abrir
 * directamente la app de Gmail: el sistema lo entrega a la app de correo que el
 * usuario tenga como predeterminada.
 */
export function enlaceCorreoRespaldo(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const asunto = encodeURIComponent(ASUNTO_BLOQUEO);
  const body = encodeURIComponent(mensajeSoporteBloqueo(usuario, motivo));
  return `mailto:${SOPORTE_EMAIL}?subject=${asunto}&body=${body}`;
}

/** Deep link que abre la **app de Gmail** (iOS) directamente en modo redacción. */
function enlaceGmailAppIOS(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const to = encodeURIComponent(SOPORTE_EMAIL);
  const subject = encodeURIComponent(ASUNTO_BLOQUEO);
  const body = encodeURIComponent(mensajeSoporteBloqueo(usuario, motivo));
  return `googlegmail://co?to=${to}&subject=${subject}&body=${body}`;
}

/**
 * Intent de Android que obliga a abrir la **app de Gmail** en modo redacción.
 *
 * El `mailto:` a secas no sirve: en muchos teléfonos lo atiende el navegador y
 * termina en la bandeja de Gmail web. Con `package=com.google.android.gm` Chrome
 * entrega el mensaje a la app de Gmail. Si la app no está instalada, se usa
 * `S.browser_fallback_url` (el compositor web de Gmail).
 */
function enlaceGmailAppAndroid(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const to = encodeURIComponent(SOPORTE_EMAIL);
  const subject = encodeURIComponent(ASUNTO_BLOQUEO);
  const body = encodeURIComponent(mensajeSoporteBloqueo(usuario, motivo));
  const respaldo = encodeURIComponent(compositorWebGmail(usuario, motivo));
  return (
    `intent:${to}?subject=${subject}&body=${body}` +
    `#Intent;scheme=mailto;package=${PAQUETE_GMAIL_ANDROID}` +
    `;S.browser_fallback_url=${respaldo};end`
  );
}

/**
 * Enlace para redactar el correo de soporte.
 *
 * - **Android**: `intent://` que abre la app de Gmail en modo redacción. El
 *   enlace web de Gmail (`view=cm`) en Android siempre cae en la bandeja de
 *   entrada en vez del redactor, por eso se usa la app.
 * - **iOS**: esquema `googlegmail:///co` para abrir la app de Gmail.
 * - **Escritorio**: compositor web de Gmail (`view=cm`).
 */
export function enlaceCorreoSoporte(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  if (esAndroid()) return enlaceGmailAppAndroid(usuario, motivo);
  if (esIOS()) return enlaceGmailAppIOS(usuario, motivo);
  return compositorWebGmail(usuario, motivo);
}

/** Enlace de WhatsApp (wa.me) con el caso del vendedor prellenado. */
export function enlaceWhatsAppSoporte(
  usuario: { nombre?: string | null; correo?: string | null } | null | undefined,
  motivo: string | null
): string {
  const cuerpo = mensajeSoporteBloqueo(usuario, motivo);
  return `https://wa.me/${SOPORTE_WHATSAPP_LINK}?text=${encodeURIComponent(cuerpo)}`;
}
