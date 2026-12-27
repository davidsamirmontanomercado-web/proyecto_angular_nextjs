// =============================================================================
// Utilidades para exportar reportes en CSV
// -----------------------------------------------------------------------------
// Se usa coma (,) como separador — el estándar RFC 4180 y el separador de listas
// por defecto en Colombia (es-CO) — más BOM UTF-8, para que Excel/WPS abran el
// archivo con las columnas y los tildes correctos sin pasos extra.
// Todas las celdas van entre comillas dobles para soportar ; , saltos y comillas.
// =============================================================================

export type CeldaCsv = string | number | null | undefined;

function celda(valor: CeldaCsv): string {
  const texto = valor === null || valor === undefined ? '' : String(valor);
  return `"${texto.replace(/"/g, '""')}"`;
}

/** Convierte filas (incluida la de encabezados) en un CSV listo para descargar. */
export function aCsv(filas: CeldaCsv[][], separador = ','): string {
  return '\uFEFF' + filas.map((fila) => fila.map(celda).join(separador)).join('\r\n');
}

/** Respuesta HTTP de descarga con el archivo CSV adjunto. */
export function respuestaCsv(
  contenido: string,
  nombreArchivo: string,
  encabezadosExtra: Record<string, string> = {}
): Response {
  return new Response(contenido, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nombreArchivo}"`,
      ...encabezadosExtra,
    },
  });
}

/** Marca de tiempo corta (YYYYMMDD-HHMM) para nombrar el archivo. */
export function marcaTiempo(fecha = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}${p(fecha.getMonth() + 1)}${p(fecha.getDate())}-${p(fecha.getHours())}${p(fecha.getMinutes())}`;
}

/** Fecha ISO -> texto legible para el reporte (zona de Colombia, UTC-5). */
export function fechaReporte(iso: unknown): string {
  if (!iso) return '';
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return '';
  const local = new Date(d.getTime() - 5 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(local.getUTCDate())}/${p(local.getUTCMonth() + 1)}/${local.getUTCFullYear()} ${p(local.getUTCHours())}:${p(local.getUTCMinutes())}`;
}
