import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';

/** Cupón de descuento creado por un vendedor para sus productos. */
export interface Cupon {
  id: number;
  codigo: string;
  tipo: 'porcentaje' | 'monto';
  valor: number;
  min_compra: number;
  usos_maximos: number | null;
  usos: number;
  activo: boolean;
  expira_at: string | null;
  created_at: string;
}

export interface CuponPayload {
  codigo: string;
  tipo: 'porcentaje' | 'monto';
  valor: number;
  min_compra: number;
  usos_maximos: number | null;
  expira_at: string | null;
}

/** Resultado de validar un cupón contra el carrito (comprador). */
export interface CuponAplicado {
  cupon: {
    codigo: string;
    tipo: 'porcentaje' | 'monto';
    valor: number;
    vendedor_id: string;
    vendedor_nombre: string;
  };
  descuento: number;
  subtotal_vendedor: number;
  message: string;
}

@Injectable({
  providedIn: 'root'
})
export class CuponesService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = `${this.auth.backendUrl}/api/cupones`;

  // --- Vendedor ---
  getCupones(): Observable<{ data: Cupon[] }> {
    return this.http.get<{ data: Cupon[] }>(this.apiUrl);
  }

  crearCupon(datos: CuponPayload): Observable<{ data: Cupon; message: string }> {
    return this.http.post<{ data: Cupon; message: string }>(this.apiUrl, datos);
  }

  /** Activa o desactiva un cupón. */
  cambiarEstado(id: number, activo: boolean): Observable<{ data: Cupon; message: string }> {
    return this.http.patch<{ data: Cupon; message: string }>(this.apiUrl, { id, activo });
  }

  eliminarCupon(id: number): Observable<{ ok: boolean; message: string }> {
    const params = new HttpParams().set('id', id);
    return this.http.delete<{ ok: boolean; message: string }>(this.apiUrl, { params });
  }

  // --- Comprador ---
  /** Valida un código de cupón contra el carrito y devuelve el descuento. */
  validarCupon(codigo: string, items: { producto_id: string; cantidad: number }[]): Observable<CuponAplicado> {
    return this.http.post<CuponAplicado>(`${this.apiUrl}/validar`, { codigo, items });
  }
}
