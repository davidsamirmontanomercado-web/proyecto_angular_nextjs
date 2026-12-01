import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';

export type PagoEstado =
  | 'pendiente'
  | 'reportado'
  | 'verificado'
  | 'liberacion_pendiente'
  | 'reembolso_pendiente'
  | 'liberado'
  | 'reembolsado'
  | 'no_pagado'
  | 'no_aplica';

export interface Pedido {
  id: number;
  comprador_id: string;
  vendedor_id: string;
  total: number;
  estado: 'pendiente' | 'confirmado' | 'enviado' | 'entregado' | 'cancelado';
  pago_estado?: PagoEstado;
  pago_destino?: 'plataforma' | 'vendedor' | null;
  pago_referencia?: string | null;
  pago_operacion_referencia?: string | null;
  pago_observacion?: string | null;
  metodo_pago: string;
  ciudad: string;
  municipio: string;
  direccion: string;
  referencia_entrega?: string;
  created_at: string;
  comprador?: any;
  vendedor?: any;
  items?: any[];
}

/** Datos de la cuenta receptora de transferencias (configurados en el backend). */
export interface InfoPagoTransferencia {
  banco: string;
  tipoCuenta: string;
  numeroCuenta: string;
  titular: string;
  nit?: string;
  nequi?: string;
  daviplata?: string;
}

export interface PagoVendedor {
  vendedor_id: string;
  vendedor_nombre: string;
  nequi_numero: string | null;
  nequi_titular: string | null;
  configurado: boolean;
}

@Injectable({
  providedIn: 'root'
})
export class PedidosService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = `${this.auth.backendUrl}/api/pedidos`;

  getPedidos(rol: 'comprador' | 'vendedor' | 'admin' = 'comprador'): Observable<{ data: Pedido[] }> {
    return this.http.get<{ data: Pedido[] }>(this.apiUrl, { params: { rol } });
  }

  crearPedido(datos: any): Observable<{ data: Pedido[]; message: string }> {
    return this.http.post<{ data: Pedido[]; message: string }>(this.apiUrl, datos);
  }

  getPagosVendedores(vendedorIds: string[]): Observable<{ data: PagoVendedor[] }> {
    return this.http.post<{ data: PagoVendedor[] }>(`${this.apiUrl}/pagos-vendedores`, {
      vendedor_ids: vendedorIds,
    });
  }

  actualizarEstado(id: number, estado: string): Observable<any> {
    return this.http.patch(`${this.apiUrl}/${id}`, { estado });
  }

  reportarPago(id: number, referencia: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/${id}/pago`, { referencia });
  }

  gestionarPagoVendedor(
    id: number,
    accion: 'confirmar_ingreso' | 'marcar_no_recibido' | 'registrar_devolucion',
    datos: { referencia?: string; observacion?: string } = {}
  ): Observable<any> {
    return this.http.patch(`${this.apiUrl}/${id}/pago`, { accion, ...datos });
  }

  gestionarPagoManual(
    id: number,
    accion: 'verificar_pago' | 'rechazar_reporte' | 'registrar_desembolso' | 'registrar_devolucion',
    datos: { referencia?: string; observacion?: string } = {}
  ): Observable<any> {
    return this.http.patch(`${this.auth.backendUrl}/api/admin/pedidos-pagos`, {
      pedido_id: id,
      accion,
      ...datos,
    });
  }

  /** Actualiza los datos de entrega de un pedido pendiente (sólo el comprador). */
  actualizarEntrega(id: number, datos: {
    ciudad: string;
    municipio: string;
    direccion: string;
    referencia_entrega?: string;
    metodo_pago: string;
  }): Observable<any> {
    return this.http.patch(`${this.apiUrl}/${id}`, datos);
  }

  eliminarPedido(id: number): Observable<any> {
    return this.http.delete(`${this.apiUrl}/${id}`);
  }

  getPedido(id: number): Observable<{ data: Pedido }> {
    return this.http.get<{ data: Pedido }>(`${this.apiUrl}/${id}`);
  }

  /** Datos de la cuenta de la plataforma para pagar por transferencia. */
  getPagoConfig(): Observable<{ data: InfoPagoTransferencia | null; configurado: boolean }> {
    return this.http.get<{ data: InfoPagoTransferencia | null; configurado: boolean }>(
      `${this.auth.backendUrl}/api/pagos/config`
    );
  }

}
