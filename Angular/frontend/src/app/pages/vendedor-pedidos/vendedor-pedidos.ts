import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { Pedido, PedidosService } from '../../services/pedidos.service';
import { ToastService } from '../../services/toast.service';

/**
 * Gestión de pedidos recibidos por el vendedor autenticado.
 *
 * Reutiliza `PedidosService` (`GET /api/pedidos?rol=vendedor`), que en el
 * backend filtra por `vendedor_id = usuario autenticado`. El componente no
 * determina la propiedad: solo refleja lo que el servidor autoriza.
 */
@Component({
  selector: 'app-vendedor-pedidos',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './vendedor-pedidos.html',
  styleUrl: './vendedor-pedidos.css'
})
export class VendedorPedidosComponent implements OnInit {
  private pedidosService = inject(PedidosService);
  private toast = inject(ToastService);

  pedidos = signal<Pedido[]>([]);
  cargando = signal(true);
  filtroEstado = signal<string>('todos');
  pedidoDetalle = signal<Pedido | null>(null);
  pedidoAEliminar = signal<Pedido | null>(null);
  /** Id del pedido cuya transición de estado está en curso. */
  procesando = signal<number | null>(null);
  /** Id del pedido cuya eliminación está en curso. */
  eliminando = signal<number | null>(null);

  estados = [
    { valor: 'todos', etiqueta: 'Todos' },
    { valor: 'pendiente', etiqueta: 'Pendientes' },
    { valor: 'confirmado', etiqueta: 'Aceptados / En preparación' },
    { valor: 'enviado', etiqueta: 'Enviados / Despachados' },
    { valor: 'entregado', etiqueta: 'Completados' },
    { valor: 'cancelado', etiqueta: 'Cancelados' }
  ];

  get pedidosFiltrados(): Pedido[] {
    const f = this.filtroEstado();
    return f === 'todos' ? this.pedidos() : this.pedidos().filter((p) => p.estado === f);
  }

  ngOnInit(): void {
    this.cargarPedidos();
  }

  cargarPedidos(): void {
    this.cargando.set(true);
    this.pedidosService.getPedidos('vendedor').subscribe({
      next: (res) => {
        this.pedidos.set(res.data ?? []);
        this.cargando.set(false);
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudieron cargar tus pedidos.');
        this.cargando.set(false);
      }
    });
  }

  abrirDetalle(pedido: Pedido): void {
    this.pedidoDetalle.set(pedido);
  }

  cerrarDetalle(): void {
    this.pedidoDetalle.set(null);
  }

  actualizarEstadoPedido(id: number, nuevoEstado: string): void {
    if (this.procesando()) return;
    this.procesando.set(id);
    this.pedidosService.actualizarEstado(id, nuevoEstado).subscribe({
      next: () => {
        this.toast.ok(`Pedido actualizado a ${this.etiquetaEstado(nuevoEstado).toLowerCase()}.`);
        this.procesando.set(null);
        this.cerrarDetalle();
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo actualizar el estado del pedido.');
        this.procesando.set(null);
      }
    });
  }

  pedirEliminar(pedido: Pedido): void {
    this.pedidoAEliminar.set(pedido);
  }

  cancelarEliminar(): void {
    this.pedidoAEliminar.set(null);
  }

  confirmarEliminar(): void {
    const pedido = this.pedidoAEliminar();
    if (!pedido || this.eliminando()) return;

    this.eliminando.set(pedido.id);
    this.pedidosService.eliminarPedido(pedido.id).subscribe({
      next: () => {
        this.toast.ok('Pedido eliminado.');
        this.eliminando.set(null);
        this.pedidoAEliminar.set(null);
        this.cerrarDetalle();
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo eliminar el pedido.');
        this.eliminando.set(null);
        this.pedidoAEliminar.set(null);
      }
    });
  }

  getEstadoColor(estado: string): string {
    switch (estado) {
      case 'pendiente': return '#f59e0b';
      case 'confirmado': return '#3b82f6';
      case 'enviado': return '#8b5cf6';
      case 'entregado': return '#10b981';
      case 'cancelado': return '#ef4444';
      default: return '#6b7280';
    }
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

  /** Estado verificable del pago; no implica movimientos automáticos de dinero. */
  etiquetaPago(pagoEstado?: string | null): string {
    switch (pagoEstado) {
      case 'pendiente': return 'Transferencia pendiente';
      case 'reportado': return 'Pago reportado · por verificar';
      case 'verificado': return 'Pago verificado';
      case 'liberacion_pendiente': return 'Desembolso manual pendiente';
      case 'reembolso_pendiente': return 'Devolución manual pendiente';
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

  /** El vendedor sólo puede eliminar pedidos cancelados (lo valida el backend). */
  puedeEliminar(pedido: Pedido): boolean {
    return pedido.estado === 'cancelado';
  }

  /** El vendedor debe verificar la transferencia antes de aceptar el pedido. */
  requiereVerificacionPago(pedido: Pedido): boolean {
    return pedido.metodo_pago === 'transferencia' && pedido.pago_estado !== 'verificado';
  }

  /** Un pago reportado directo al vendedor debe revisarse antes de rechazar. */
  pagoPendienteRevision(pedido: Pedido): boolean {
    return pedido.pago_destino === 'vendedor' && pedido.pago_estado === 'reportado';
  }
}
