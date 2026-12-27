import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { IngresosAdmin, PedidosService } from '../../services/pedidos.service';
import { ToastService } from '../../services/toast.service';

/**
 * Panel de ingresos de la plataforma (solo administradores).
 *
 * Todas las métricas provienen de `GET /api/admin/ingresos`, que en el backend
 * agrega TODOS los pedidos: dinero ingresado, retenido (escrow), liberado y
 * reembolsado, además de tendencias y tops de productos/vendedores.
 */
@Component({
  selector: 'app-admin-ingresos',
  standalone: true,
  imports: [CommonModule, NavbarComponent, FooterComponent],
  templateUrl: './admin-ingresos.html',
  styleUrl: './admin-ingresos.css'
})
export class AdminIngresosComponent implements OnInit {
  private pedidosService = inject(PedidosService);
  private toast = inject(ToastService);

  stats = signal<IngresosAdmin | null>(null);
  cargando = signal(true);
  exportando = signal(false);

  // Escalas máximas para dimensionar las barras (nunca 0 para no dividir por 0).
  maxTendencia = computed(() => Math.max(1, ...(this.stats()?.tendencia ?? []).map((d) => d.total)));
  maxMes = computed(() => Math.max(1, ...(this.stats()?.porMes ?? []).map((d) => d.total)));
  maxEstado = computed(() => Math.max(1, ...(this.stats()?.porEstado ?? []).map((d) => d.cantidad)));
  maxProducto = computed(() => Math.max(1, ...(this.stats()?.topProductos ?? []).map((p) => p.cantidad)));
  maxVendedor = computed(() => Math.max(1, ...(this.stats()?.topVendedores ?? []).map((v) => v.ingresos)));
  totalEstado = computed(() => (this.stats()?.porEstado ?? []).reduce((suma, e) => suma + e.cantidad, 0));
  totalMetodo = computed(() => (this.stats()?.porMetodo ?? []).reduce((suma, m) => suma + m.total, 0));

  /** La plataforma aún no registra pedidos: se muestra el estado vacío. */
  sinDatos = computed(() => (this.stats()?.resumen.pedidosTotales ?? 0) === 0);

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
    this.pedidosService.getIngresosAdmin().subscribe({
      next: ({ data }) => {
        this.stats.set(data);
        this.cargando.set(false);
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudieron cargar los ingresos.');
        this.cargando.set(false);
      }
    });
  }

  /** Exporta a Excel el detalle de ingresos (todos los pedidos). */
  exportarExcel(): void {
    this.exportando.set(true);
    this.pedidosService.descargarReporteIngresos().subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = `ingresos-livemarket-${new Date().toISOString().slice(0, 10)}.xlsx`;
        document.body.appendChild(enlace);
        enlace.click();
        document.body.removeChild(enlace);
        URL.revokeObjectURL(url);
        this.exportando.set(false);
      },
      error: () => {
        this.toast.err('No se pudo generar el reporte. Intenta de nuevo.');
        this.exportando.set(false);
      }
    });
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

  etiquetaMetodo(metodo: string): string {
    switch (metodo) {
      case 'transferencia': return 'Transferencia';
      case 'contraentrega': return 'Contra entrega';
      default: return metodo;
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
