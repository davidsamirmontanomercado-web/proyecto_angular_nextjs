import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { AuthService } from './auth.service';

/** Producto guardado como favorito (con datos mínimos para mostrarlo). */
export interface FavoritoProducto {
  producto_id: string;
  created_at: string;
  productos: {
    id: string;
    nombre: string;
    precio: number;
    imagenes: string[] | null;
    vendedor_id?: string;
    categoria?: string;
  } | null;
}

@Injectable({
  providedIn: 'root'
})
export class FavoritosService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = `${this.auth.backendUrl}/api/favoritos`;

  /**
   * IDs de productos favoritos del usuario actual, compartidos como señal para
   * que cualquier vista (tienda, live, perfil) pinte el corazón correcto sin
   * tener que volver a consultar.
   */
  readonly ids = signal<Set<string>>(new Set());

  /** Lista completa de favoritos (con datos del producto). */
  getFavoritos(): Observable<{ data: FavoritoProducto[]; ids: string[] }> {
    return this.http
      .get<{ data: FavoritoProducto[]; ids: string[] }>(this.apiUrl)
      .pipe(tap((res) => this.ids.set(new Set(res.ids ?? []))));
  }

  /** Carga sólo los IDs (para marcar corazones en la tienda). */
  cargarIds(): void {
    if (!this.auth.sesionUtilizable) return;
    this.http.get<{ data: FavoritoProducto[]; ids: string[] }>(this.apiUrl).subscribe({
      next: (res) => this.ids.set(new Set(res.ids ?? [])),
      error: () => this.ids.set(new Set())
    });
  }

  /** Agrega un producto a favoritos. */
  agregar(productoId: string): Observable<{ favorito: boolean }> {
    return this.http
      .post<{ favorito: boolean }>(this.apiUrl, { producto_id: productoId })
      .pipe(tap(() => this.ids.update((s) => new Set(s).add(productoId))));
  }

  /** Quita un producto de favoritos. */
  quitar(productoId: string): Observable<{ favorito: boolean }> {
    return this.http
      .delete<{ favorito: boolean }>(`${this.apiUrl}?producto_id=${encodeURIComponent(productoId)}`)
      .pipe(
        tap(() => {
          this.ids.update((s) => {
            const next = new Set(s);
            next.delete(productoId);
            return next;
          });
        })
      );
  }

  /** ¿El producto está en favoritos? */
  esFavorito(productoId: string): boolean {
    return this.ids().has(productoId);
  }
}
