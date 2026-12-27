import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { PedidosService, Pedido } from '../../services/pedidos.service';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-admin-pagos',
  standalone: true,
  imports: [CommonModule, FormsModule, NavbarComponent, FooterComponent],
  templateUrl: './admin-pagos.html',
  styleUrl: './admin-pagos.css'
})
export class AdminPagosComponent implements OnInit {
  auth = inject(AuthService);
  private pedidosService = inject(PedidosService);
  private toast = inject(ToastService);

  pedidos = signal<Pedido[]>([]);
  cargando = signal(true);
  exportando = signal(false);
  pagoEnProceso = signal<number | null>(null);
  referenciasOperacion: Record<number, string> = {};
  observacionesPago: Record<number, string> = {};

  ngOnInit() {
    this.cargarPedidos();
  }

  /** Transferencias reportadas por el comprador, a la espera de verificación. */
  get porVerificar(): Pedido[] {
    return this.pedidos().filter(pedido => pedido.pago_estado === 'reportado');
  }

  /** Pagos retenidos listos para desembolso al vendedor o devolución al comprador. */
  get pendientesAccion(): Pedido[] {
    return this.pedidos().filter(pedido =>
      pedido.pago_estado === 'liberacion_pendiente' || pedido.pago_estado === 'reembolso_pendiente'
    );
  }

  /** Monto total retenido por LiveMarket (pagado por los compradores). */
  get totalRetenido(): number {
    return this.pedidos().reduce((total, pedido) => total + Number(pedido.total || 0), 0);
  }

  cargarPedidos() {
    this.cargando.set(true);
    this.pedidosService.getPedidos('admin').subscribe({
      next: (res) => {
        this.pedidos.set(res.data || []);
        this.cargando.set(false);
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo cargar la bandeja de pagos.');
        this.cargando.set(false);
      }
    });
  }

  gestionarPago(
    pedido: Pedido,
    accion: 'verificar_pago' | 'rechazar_reporte' | 'registrar_desembolso' | 'registrar_devolucion'
  ) {
    const referencia = (this.referenciasOperacion[pedido.id] || '').trim();
    const observacion = (this.observacionesPago[pedido.id] || '').trim();
    if ((accion === 'registrar_desembolso' || accion === 'registrar_devolucion') && !referencia) {
      this.toast.err('Primero realiza la transferencia real desde el banco y registra su referencia.');
      return;
    }
    if (accion === 'rechazar_reporte' && observacion.length < 5) {
      this.toast.err('Explica brevemente por qué no se encontró el ingreso.');
      return;
    }

    this.pagoEnProceso.set(pedido.id);
    this.pedidosService.gestionarPagoManual(pedido.id, accion, { referencia, observacion }).subscribe({
      next: () => {
        const mensajes = {
          verificar_pago: 'Ingreso verificado contra la cuenta bancaria.',
          rechazar_reporte: 'Reporte rechazado; se avisará al comprador.',
          registrar_desembolso: 'Desembolso manual registrado.',
          registrar_devolucion: 'Devolución manual registrada.'
        };
        this.toast.ok(mensajes[accion]);
        this.pagoEnProceso.set(null);
        delete this.referenciasOperacion[pedido.id];
        delete this.observacionesPago[pedido.id];
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo actualizar el pago.');
        this.pagoEnProceso.set(null);
      }
    });
  }

  /** Copia un dato (referencia, número de cuenta...) al portapapeles. */
  copiar(valor?: string | null) {
    if (!valor) return;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(valor).then(() => this.toast.ok('Copiado al portapapeles')).catch(() => {});
    }
  }

  /** Exporta a Excel el detalle de pagos (escrow) para conciliación. */
  exportarExcel(): void {
    this.exportando.set(true);
    this.pedidosService.descargarReportePagos().subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = `pagos-livermarket-${new Date().toISOString().slice(0, 10)}.xlsx`;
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

  etiquetaEstado(estado: string): string {
    switch (estado) {
      case 'pendiente': return 'Pendiente';
      case 'confirmado': return 'Confirmado';
      case 'enviado': return 'Enviado';
      case 'entregado': return 'Entregado';
      case 'cancelado': return 'Cancelado';
      default: return estado;
    }
  }

  etiquetaPago(pagoEstado?: string | null): string {
    switch (pagoEstado) {
      case 'pendiente': return 'Transferencia pendiente';
      case 'reportado': return 'Pago reportado · por verificar';
      case 'verificado': return 'Pago verificado';
      case 'liberacion_pendiente': return 'Desembolso pendiente';
      case 'reembolso_pendiente': return 'Devolución pendiente';
      case 'liberado': return 'Desembolso registrado';
      case 'reembolsado': return 'Devolución registrada';
      case 'no_pagado': return 'Sin pago recibido';
      case 'no_aplica': return 'No aplica';
      default: return 'Estado no disponible';
    }
  }

  getPagoColor(pagoEstado?: string | null): string {
    switch (pagoEstado) {
      case 'liberado': return '#10b981';
      case 'verificado': return '#0ea5e9';
      case 'reembolsado': return '#10b981';
      case 'no_pagado': return '#64748b';
      case 'no_aplica': return '#64748b';
      case 'reembolso_pendiente': return '#ef4444';
      case 'liberacion_pendiente': return '#f59e0b';
      case 'reportado': return '#f59e0b';
      default: return '#94a3b8';
    }
  }
}
