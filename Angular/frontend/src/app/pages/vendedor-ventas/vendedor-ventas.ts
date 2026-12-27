import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { EstadisticasVendedor, PedidosService } from '../../services/pedidos.service';
import { ToastService } from '../../services/toast.service';

/**
 * Dashboard de ventas del vendedor (pestaña "Ventas" del panel "Mi tienda").
 *
 * Todas las métricas provienen de `GET /api/vendedor/estadisticas`, que en el
 * backend agrega los pedidos donde el vendedor autenticado es el dueño (RLS).
 * El componente no calcula autoría: sólo refleja lo que el servidor autoriza.
 */
@Component({
  selector: 'app-vendedor-ventas',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './vendedor-ventas.html',
  styleUrl: './vendedor-ventas.css'
})
export class VendedorVentasComponent implements OnInit {
  private pedidosService = inject(PedidosService);
  private toast = inject(ToastService);

  stats = signal<EstadisticasVendedor | null>(null);
  cargando = signal(true);
  exportando = signal(false);

  // Escalas máximas para dimensionar las barras (nunca 0 para no dividir por 0).
  maxTendencia = computed(() => Math.max(1, ...(this.stats()?.tendencia ?? []).map((d) => d.total)));
  maxMes = computed(() => Math.max(1, ...(this.stats()?.porMes ?? []).map((d) => d.total)));
  maxEstado = computed(() => Math.max(1, ...(this.stats()?.porEstado ?? []).map((d) => d.cantidad)));
  maxProducto = computed(() => Math.max(1, ...(this.stats()?.topProductos ?? []).map((p) => p.cantidad)));
  totalEstado = computed(() => (this.stats()?.porEstado ?? []).reduce((suma, e) => suma + e.cantidad, 0));

  /** La tienda aún no tiene ventas: se muestra el estado vacío. */
  sinVentas = computed(() => (this.stats()?.resumen.pedidosTotales ?? 0) === 0);

  private coloresEstado: Record<string, string> = {
    pendiente: '#f59e0b',
    confirmado: '#3b82f6',
    enviado: '#8b5cf6',
    entregado: '#10b981',
    cancelado: '#ef4444'
  };

  ngOnInit(): void {
    this.cargar();
  }

  cargar(): void {
    this.cargando.set(true);
    this.pedidosService.getEstadisticasVendedor().subscribe({
      next: ({ data }) => {
        this.stats.set(data);
        this.cargando.set(false);
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudieron cargar tus ventas.');
        this.cargando.set(false);
      }
    });
  }

  /** Exporta a CSV el detalle de ventas del vendedor (se abre en Excel). */
  exportarCsv(): void {
    this.exportando.set(true);
    this.pedidosService.descargarReporteVentas().subscribe({
      next: (blob) => {
        this.guardarBlob(blob, `ventas-${this.fechaArchivo()}.csv`);
        this.exportando.set(false);
      },
      error: () => {
        this.toast.err('No se pudo generar el reporte. Intenta de nuevo.');
        this.exportando.set(false);
      }
    });
  }

  /** Dispara la descarga de un Blob en el navegador. */
  private guardarBlob(blob: Blob, nombre: string): void {
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    document.body.appendChild(enlace);
    enlace.click();
    document.body.removeChild(enlace);
    URL.revokeObjectURL(url);
  }

  private fechaArchivo(): string {
    return new Date().toISOString().slice(0, 10);
  }

  /** Porcentaje (0-100) de un valor respecto a un máximo, para las barras. */
  pct(valor: number, maximo: number): number {
    if (maximo <= 0) return 0;
    return Math.max(0, Math.min(100, (valor / maximo) * 100));
  }

  colorEstado(estado: string): string {
    return this.coloresEstado[estado] || '#94a3b8';
  }

  etiquetaEstado(estado: string): string {
    switch (estado) {
      case 'pendiente': return 'Pendientes';
      case 'confirmado': return 'Confirmados';
      case 'enviado': return 'Enviados';
      case 'entregado': return 'Entregados';
      case 'cancelado': return 'Cancelados';
      default: return estado;
    }
  }

  /** Positivo, negativo o sin datos para la variación mensual. */
  claseVariacion(v: number | null): string {
    if (v === null) return 'flat';
    if (v > 0) return 'up';
    if (v < 0) return 'down';
    return 'flat';
  }

  variacionTexto(v: number | null): string {
    if (v === null) return 'Sin comparación';
    const signo = v > 0 ? '+' : '';
    return `${signo}${v.toFixed(0)}%`;
  }
}
