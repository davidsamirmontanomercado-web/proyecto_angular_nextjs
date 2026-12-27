// =============================================================================
// Utilidades para exportar reportes en Excel (.xlsx)
// -----------------------------------------------------------------------------
// Se genera un libro real con ExcelJS para poder controlar lo que el CSV no
// permite: ancho de columnas (así la fecha NO se ve como #####), encabezado en
// negrita, dinero con separadores de miles y fila de totales resaltada.
// =============================================================================

import ExcelJS from 'exceljs';

export type CeldaXlsx = string | number | null | undefined;

/** Definición de una columna del reporte. */
export interface ColumnaXlsx {
  /** Texto del encabezado. */
  encabezado: string;
  /** Ancho de la columna (en caracteres). */
  ancho?: number;
  /** 'moneda' = número con separador de miles; 'centrado' = alineado al centro. */
  tipo?: 'texto' | 'moneda' | 'centrado';
}

/** Opciones para construir y devolver el archivo .xlsx. */
export interface OpcionesXlsx {
  /** Nombre de la hoja dentro del libro. */
  nombreHoja: string;
  /** Columnas (encabezado + ancho + formato). */
  columnas: ColumnaXlsx[];
  /** Filas de datos (sin encabezado, sin totales). */
  filas: CeldaXlsx[][];
  /** Fila de totales opcional, resaltada al final. */
  totales?: CeldaXlsx[];
  /** Nombre del archivo descargado (con extensión .xlsx). */
  nombreArchivo: string;
  /** Cabeceras HTTP extra (por ejemplo, CORS). */
  encabezadosExtra?: Record<string, string>;
}

/**
 * Construye el libro .xlsx y devuelve la respuesta HTTP de descarga.
 */
export async function respuestaXlsx(opciones: OpcionesXlsx): Promise<Response> {
  const { nombreHoja, columnas, filas, totales, nombreArchivo, encabezadosExtra = {} } = opciones;

  const libro = new ExcelJS.Workbook();
  libro.creator = 'LiveMarket';
  libro.created = new Date();

  const hoja = libro.addWorksheet(nombreHoja, {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  hoja.columns = columnas.map((col, i) => ({
    header: col.encabezado,
    key: `col${i}`,
    width: col.ancho ?? 16
  }));

  // Encabezado: fondo oscuro, texto blanco y negrita.
  const encabezado = hoja.getRow(1);
  encabezado.height = 22;
  encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  encabezado.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  encabezado.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  for (const fila of filas) {
    hoja.addRow(fila);
  }

  // Formato por columna (se aplica al encabezado y a todas las celdas).
  columnas.forEach((col, i) => {
    const columna = hoja.getColumn(i + 1);
    if (col.tipo === 'moneda') {
      columna.numFmt = '#,##0';
      columna.alignment = { horizontal: 'right' };
    } else if (col.tipo === 'centrado') {
      columna.alignment = { horizontal: 'center' };
    }
  });

  if (totales) {
    const filaTotales = hoja.addRow(totales);
    filaTotales.font = { bold: true };
    filaTotales.eachCell({ includeEmpty: true }, (celda) => {
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      celda.border = { top: { style: 'thin', color: { argb: 'FF94A3B8' } } };
    });
  }

  // Autofiltro en la fila de encabezados: el usuario puede ordenar/filtrar.
  hoja.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: Math.max(1, columnas.length) }
  };

  const buffer = await libro.xlsx.writeBuffer();

  return new Response(buffer as unknown as ArrayBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nombreArchivo}"`,
      ...encabezadosExtra
    }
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
