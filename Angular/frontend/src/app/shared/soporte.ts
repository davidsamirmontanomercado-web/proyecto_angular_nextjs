/** Correo del equipo de soporte de LiveMarket. */
export const SOPORTE_EMAIL = 'soporte@signasep.site';

/**
 * Construye un enlace `mailto:` a soporte con el caso del vendedor prellenado,
 * para que pueda pedir una revisión si cree que el bloqueo de su tienda es un error.
 */
export function enlaceSoporteBloqueo(usuario: {
  nombre?: string | null;
  correo?: string | null;
} | null | undefined, motivo: string | null): string {
  const asunto = 'Solicitud de revisión: mi tienda fue bloqueada';
  const cuerpo = [
    'Hola equipo de LiveMarket,',
    '',
    'Creo que el bloqueo de mi tienda es un error y solicito una revisión.',
    '',
    `Nombre: ${usuario?.nombre ?? '-'}`,
    `Correo: ${usuario?.correo ?? '-'}`,
    `Motivo indicado: ${motivo ?? 'No especificado'}`,
    '',
    'Gracias.'
  ].join('\n');
  return `mailto:${SOPORTE_EMAIL}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
}
