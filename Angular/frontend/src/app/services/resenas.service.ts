import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';

/** Reseña de un comprador sobre el vendedor de un pedido entregado. */
export interface Resena {
  id: number;
  /** Pedido al que pertenece la reseña (sólo llega en `getMisResenas`). */
  pedido_id?: number;
  vendedor_id: string;
  calificacion: number;
  comentario: string | null;
  /** Nombre del comprador al momento de reseñar (se muestra enmascarado). */
  comprador_nombre?: string;
  created_at: string;
}

/** Promedio de calificaciones de un vendedor. */
export interface ResumenCalificacion {
  promedio: number;
  total: number;
}

@Injectable({
  providedIn: 'root'
})
export class ResenasService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = `${this.auth.backendUrl}/api/resenas`;

  /** El comprador califica al vendedor de un pedido ya entregado. */
  crearResena(datos: { pedido_id: number; calificacion: number; comentario?: string }): Observable<{ data: Resena; message: string }> {
    return this.http.post<{ data: Resena; message: string }>(this.apiUrl, datos);
  }

  /** El autor edita su propia reseña. */
  actualizarResena(id: number, datos: { calificacion?: number; comentario?: string }): Observable<{ data: Resena; message: string }> {
    return this.http.patch<{ data: Resena; message: string }>(`${this.apiUrl}/${id}`, datos);
  }

  /** El autor elimina su propia reseña. */
  eliminarResena(id: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.apiUrl}/${id}`);
  }

  /** Reseñas públicas de un vendedor + su promedio global. */
  getResenasVendedor(vendedorId: string, limit = 30): Observable<{ data: Resena[]; resumen: ResumenCalificacion | null }> {
    return this.http.get<{ data: Resena[]; resumen: ResumenCalificacion | null }>(this.apiUrl, {
      params: { vendedor_id: vendedorId, limit }
    });
  }

  /** Promedio por vendedor para varias tarjetas de producto a la vez. */
  getResumenVendedores(vendedorIds: string[]): Observable<{ resumenes: Record<string, ResumenCalificacion> }> {
    return this.http.get<{ resumenes: Record<string, ResumenCalificacion> }>(this.apiUrl, {
      params: { vendedor_ids: vendedorIds.join(',') }
    });
  }

  /** Reseñas escritas por el comprador actual (para marcar pedidos calificados). */
  getMisResenas(): Observable<{ data: Resena[] }> {
    return this.http.get<{ data: Resena[] }>(this.apiUrl, { params: { mias: '1' } });
  }
}
