import { CommonModule } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FooterComponent } from '../../shared/footer/footer';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { AuthService } from '../../services/auth.service';
import { Pedido, PedidosService } from '../../services/pedidos.service';

type FiltroTransferencias = 'seguimiento' | 'historial';

@Component({
  selector: 'app-transferencias',
  standalone: true,
  imports: [CommonModule, RouterLink, NavbarComponent, FooterComponent],
  templateUrl: './transferencias.html',
  styleUrl: './transferencias.css'
})
export class TransferenciasComponent implements OnInit {
  auth = inject(AuthService);
  private pedidosService = inject(PedidosService);

  pedidos = signal<Pedido[]>([]);
  cargando = signal(true);
  error = signal('');
  noAutorizado = signal(false);
  filtro = signal<FiltroTransferencias>('seguimiento');

  ngOnInit() {
    if (this.auth.currentUser()?.rol !== 'vendedor') {
      this.noAutorizado.set(true);
      this.cargando.set(false);
      return;
    }

    this.cargarPedidos();
  }

  /** Pedidos pagados por transferencia a través de LiveMarket (pago retenido). */
  get transferencias(): Pedido[] {
    return this.pedidos().filter(pedido =>
      pedido.metodo_pago === 'transferencia' && pedido.pago_destino !== 'vendedor'
    );
  }

  /** Pagos retenidos o en proceso de liberación hacia la tienda. */
  get seguimiento(): Pedido[] {
    return this.transferencias.filter(pedido =>
      ['reportado', 'verificado', 'liberacion_pendiente', 'reembolso_pendiente'].includes(pedido.pago_estado || '')
    );
  }

  /** Pagos ya liberados o finalizados. */
  get historial(): Pedido[] {
    return this.transferencias.filter(pedido =>
      ['liberado', 'reembolsado', 'no_pagado'].includes(pedido.pago_estado || '')
    );
  }

  get pedidosVisibles(): Pedido[] {
    return this.filtro() === 'seguimiento' ? this.seguimiento : this.historial;
  }

  /** Monto total de los pagos que LiveMarket todavía retiene para esta tienda. */
  get totalEnEscrow(): number {
    return this.seguimiento.reduce((total, pedido) => total + Number(pedido.total || 0), 0);
  }

  cargarPedidos() {
    this.cargando.set(true);
    this.error.set('');
    this.pedidosService.getPedidos('vendedor').subscribe({
      next: respuesta => {
        this.pedidos.set(respuesta.data || []);
        this.cargando.set(false);
      },
      error: err => {
        this.error.set(err.error?.error || 'No se pudieron cargar tus pagos.');
        this.cargando.set(false);
      }
    });
  }

  etiquetaPago(estado?: string | null): string {
    switch (estado) {
      case 'reportado': return 'Pago reportado · por verificar';
      case 'verificado': return 'Pago recibido · retenido en LiveMarket';
      case 'liberacion_pendiente': return 'Desembolso en proceso';
      case 'liberado': return 'Pago liberado a tu tienda';
      case 'no_pagado': return 'Pago no confirmado';
      case 'reembolso_pendiente': return 'Devolución en proceso';
      case 'reembolsado': return 'Reembolsado al comprador';
      default: return 'Sin pago reportado';
    }
  }
}
