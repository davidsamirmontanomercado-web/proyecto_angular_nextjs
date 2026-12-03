import { CommonModule } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { FooterComponent } from '../../shared/footer/footer';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { AuthService } from '../../services/auth.service';
import { Pedido, PedidosService } from '../../services/pedidos.service';
import { ToastService } from '../../services/toast.service';

type AccionPagoVendedor = 'confirmar_ingreso' | 'marcar_no_recibido' | 'registrar_devolucion';
type FiltroTransferencias = 'pendientes' | 'historial';

@Component({
  selector: 'app-transferencias',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NavbarComponent, FooterComponent],
  templateUrl: './transferencias.html',
  styleUrl: './transferencias.css'
})
export class TransferenciasComponent implements OnInit {
  auth = inject(AuthService);
  private pedidosService = inject(PedidosService);
  private toast = inject(ToastService);

  pedidos = signal<Pedido[]>([]);
  cargando = signal(true);
  error = signal('');
  noAutorizado = signal(false);
  filtro = signal<FiltroTransferencias>('pendientes');
  pedidoEnProceso = signal<number | null>(null);
  observaciones: Record<number, string> = {};
  referenciasDevolucion: Record<number, string> = {};

  ngOnInit() {
    if (this.auth.currentUser()?.rol !== 'vendedor') {
      this.noAutorizado.set(true);
      this.cargando.set(false);
      return;
    }

    this.cargarPedidos();
  }

  get transferenciasDirectas(): Pedido[] {
    return this.pedidos().filter(pedido =>
      pedido.metodo_pago === 'transferencia' && pedido.pago_destino === 'vendedor'
    );
  }

  get pendientes(): Pedido[] {
    return this.transferenciasDirectas.filter(pedido =>
      pedido.pago_estado === 'reportado' || pedido.pago_estado === 'reembolso_pendiente'
    );
  }

  get historial(): Pedido[] {
    return this.transferenciasDirectas.filter(pedido =>
      pedido.pago_estado !== 'reportado' && pedido.pago_estado !== 'reembolso_pendiente'
    );
  }

  get pedidosVisibles(): Pedido[] {
    return this.filtro() === 'pendientes' ? this.pendientes : this.historial;
  }

  get totalPorVerificar(): number {
    return this.pendientes
      .filter(pedido => pedido.pago_estado === 'reportado')
      .reduce((total, pedido) => total + Number(pedido.total || 0), 0);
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
        this.error.set(err.error?.error || 'No se pudieron cargar las transferencias.');
        this.cargando.set(false);
      }
    });
  }

  gestionarPago(pedido: Pedido, accion: AccionPagoVendedor) {
    const observacion = (this.observaciones[pedido.id] || '').trim();
    const referencia = (this.referenciasDevolucion[pedido.id] || '').trim();

    if (accion === 'marcar_no_recibido' && observacion.length < 5) {
      this.toast.err('Explica brevemente qué revisaste en tu Nequi.');
      return;
    }
    if (accion === 'registrar_devolucion' && referencia.length < 3) {
      this.toast.err('Escribe la referencia de la devolución realizada.');
      return;
    }

    this.pedidoEnProceso.set(pedido.id);
    this.pedidosService.gestionarPagoVendedor(pedido.id, accion, { referencia, observacion }).subscribe({
      next: () => {
        const mensajes: Record<AccionPagoVendedor, string> = {
          confirmar_ingreso: 'Ingreso confirmado desde tu Nequi.',
          marcar_no_recibido: 'Se informó al comprador que el ingreso no aparece.',
          registrar_devolucion: 'Devolución registrada.'
        };
        this.toast.ok(mensajes[accion]);
        delete this.observaciones[pedido.id];
        delete this.referenciasDevolucion[pedido.id];
        this.pedidoEnProceso.set(null);
        this.cargarPedidos();
      },
      error: err => {
        this.toast.err(err.error?.error || 'No se pudo actualizar el pago.');
        this.pedidoEnProceso.set(null);
      }
    });
  }

  etiquetaPago(estado?: string | null): string {
    switch (estado) {
      case 'reportado': return 'Pago reportado · por verificar';
      case 'verificado': return 'Ingreso confirmado';
      case 'no_pagado': return 'Ingreso no encontrado';
      case 'reembolso_pendiente': return 'Devolución pendiente';
      case 'reembolsado': return 'Devolución registrada';
      case 'liberacion_pendiente': return 'Desembolso pendiente';
      case 'liberado': return 'Desembolso registrado';
      default: return 'Sin pago reportado';
    }
  }
}
