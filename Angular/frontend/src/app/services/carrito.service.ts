import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { AuthService } from './auth.service';

/** Item del carrito tal como se envía al backend para el recordatorio. */
export interface ItemCarritoSync {
  producto_id: string;
  vendedor_id?: string;
  nombre?: string;
  imagen?: string | null;
  cantidad: number;
  precio_unitario: number;
}

/**
 * Sincroniza el carrito (que vive en localStorage) con el servidor para poder
 * recordarle al comprador los productos que dejó sin comprar. Es "best-effort":
 * si el usuario no está autenticado o falla la red, el carrito local no se ve
 * afectado.
 */
@Injectable({ providedIn: 'root' })
export class CarritoService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private apiUrl = `${this.auth.backendUrl}/api/carrito`;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  /** Guarda el carrito del usuario (con un pequeño retardo para no saturar). */
  sincronizar(items: ItemCarritoSync[]): void {
    if (!this.auth.isLoggedIn()) return;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.enviar(items), 1200);
  }

  /** Marca el carrito como convertido tras crear el pedido (no se recuerda más). */
  limpiar(): void {
    if (this.temporizador) {
      clearTimeout(this.temporizador);
      this.temporizador = null;
    }
    if (!this.auth.isLoggedIn()) return;
    this.http.delete(this.apiUrl).subscribe({ error: () => {} });
  }

  private enviar(items: ItemCarritoSync[]): void {
    this.temporizador = null;
    if (!items.length) {
      this.http.delete(this.apiUrl).subscribe({ error: () => {} });
      return;
    }
    this.http.post(this.apiUrl, { items }).subscribe({ error: () => {} });
  }
}
