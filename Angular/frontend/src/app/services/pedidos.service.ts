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
  subtotal?: number | null;
  descuento?: number;
  cupon_codigo?: string | null;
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

/** Datos de la cuenta receptora de transferencias (escrow de LiveMarket). */
export interface InfoPagoTransferencia {
  banco: string;
  tipoCuenta: string;
  numeroCuenta: string;
  titular: string;
  nit?: string;
  nequi?: string;
  daviplata?: string;
}

/** KPIs resumidos del dashboard de ventas del vendedor. */
export interface ResumenVentas {
  ingresosMes: number;
  ingresosMesAnterior: number;
  /** Variación porcentual vs. el mes anterior (null si no había ventas previas). */
  variacionMesPct: number | null;
  ingresosTotales: number;
  ingresosLiberados: number;
  pendienteDesembolso: number;
  ventasHoy: number;
  pedidosTotales: number;
  pedidosMes: number;
  ticketPromedio: number;
}

export interface VentaPorEstado {
  estado: string;
  cantidad: number;
  total: number;
}

export interface ProductoVendido {
  producto_id: string;
  nombre: string;
  imagen: string | null;
  cantidad: number;
  ingresos: number;
}

export interface PuntoTendencia {
  fecha: string;
  label: string;
  total: number;
  pedidos: number;
}

export interface VentaPorMes {
  mes: string;
  label: string;
  total: number;
}

export interface EstadisticasVendedor {
  moneda: string;
  resumen: ResumenVentas;
  porEstado: VentaPorEstado[];
  topProductos: ProductoVendido[];
  tendencia: PuntoTendencia[];
  porMes: VentaPorMes[];
}

/** KPIs globales del panel de ingresos de la plataforma (solo admin). */
export interface ResumenIngresos {
  ingresosTotales: number;
  ingresosMes: number;
  ingresosMesAnterior: number;
  /** Variación porcentual vs. el mes anterior (null si no había ventas previas). */
  variacionMesPct: number | null;
  ventasHoy: number;
  ticketPromedio: number;
  pedidosTotales: number;
  pedidosMes: number;
  /** Dinero que entró y aún no se desembolsa (escrow). */
  totalRetenido: number;
  totalLiberado: number;
  totalReembolsado: number;
  compradoresActivos: number;
  vendedoresActivos: number;
}

export interface IngresoPorMetodo {
  metodo: string;
  cantidad: number;
  total: number;
}

export interface VendedorTop {
  vendedor_id: string;
  nombre: string;
  correo: string | null;
  cantidad: number;
  ingresos: number;
}

export interface IngresosAdmin {
  moneda: string;
  resumen: ResumenIngresos;
  porEstado: VentaPorEstado[];
  porMetodo: IngresoPorMetodo[];
  tendencia: PuntoTendencia[];
  porMes: VentaPorMes[];
  topProductos: ProductoVendido[];
  topVendedores: VendedorTop[];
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

  actualizarEstado(id: number, estado: string): Observable<any> {
    return this.http.patch(`${this.apiUrl}/${id}`, { estado });
  }

  reportarPago(id: number, referencia: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/${id}/pago`, { referencia });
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

  /** KPIs de ventas del vendedor autenticado (dashboard "Mi tienda"). */
  getEstadisticasVendedor(): Observable<{ data: EstadisticasVendedor }> {
    return this.http.get<{ data: EstadisticasVendedor }>(
      `${this.auth.backendUrl}/api/vendedor/estadisticas`
    );
  }

  /** Reporte Excel (.xlsx) de ventas del vendedor autenticado (mi tienda → Ventas). */
  descargarReporteVentas(): Observable<Blob> {
    return this.http.get(`${this.auth.backendUrl}/api/vendedor/reportes`, { responseType: 'blob' });
  }

  /** Reporte Excel (.xlsx) de pagos (escrow) para administradores. */
  descargarReportePagos(): Observable<Blob> {
    return this.http.get(`${this.auth.backendUrl}/api/admin/reportes`, { responseType: 'blob' });
  }

  /** Panel de ingresos de la plataforma (solo administradores). */
  getIngresosAdmin(): Observable<{ data: IngresosAdmin }> {
    return this.http.get<{ data: IngresosAdmin }>(`${this.auth.backendUrl}/api/admin/ingresos`);
  }

  /** Reporte Excel (.xlsx) del detalle de ingresos de la plataforma (admin). */
  descargarReporteIngresos(): Observable<Blob> {
    return this.http.get(`${this.auth.backendUrl}/api/admin/ingresos/reporte`, { responseType: 'blob' });
  }

}
