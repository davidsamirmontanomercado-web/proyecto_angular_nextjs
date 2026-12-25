import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { PerfilService, PerfilData } from '../../services/perfil.service';
import { PedidosService, Pedido, InfoPagoTransferencia } from '../../services/pedidos.service';
import { ResenasService, Resena } from '../../services/resenas.service';
import { FavoritosService, FavoritoProducto } from '../../services/favoritos.service';
import { ToastService } from '../../services/toast.service';
import { VendedorProductosComponent } from '../vendedor-productos/vendedor-productos';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-perfil',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NavbarComponent, FooterComponent, VendedorProductosComponent],
  templateUrl: './perfil.html',
  styleUrl: './perfil.css'
})
export class PerfilComponent implements OnInit {
  auth = inject(AuthService);
  private perfilService = inject(PerfilService);
  private pedidosService = inject(PedidosService);
  private resenasService = inject(ResenasService);
  private favoritosService = inject(FavoritosService);
  private toast = inject(ToastService);

  perfil = signal<PerfilData | null>(null);
  pedidos = signal<Pedido[]>([]);
  cargando = signal(true);
  cargandoPedidos = signal(false);
  error = signal<string | null>(null);

  // --- Gestión de pedidos ---
  filtroEstado = signal<string>('todos');
  pedidoDetalle = signal<Pedido | null>(null);
  editandoEntrega = signal(false);
  guardandoPedido = signal(false);
  pedidoAEliminar = signal<Pedido | null>(null);
  rastreoPedido = signal<Pedido | null>(null);

  // --- Pagos manuales (escrow: LiveMarket retiene y libera) ---
  infoPago = signal<InfoPagoTransferencia | null>(null);
  referenciaPagoComprador = '';
  pagoEnProceso = signal<number | null>(null);

  // --- Reseñas del comprador (calificar al vendedor) ---
  misResenas = signal<Map<number, Resena>>(new Map());
  calificacionSeleccionada = signal(0);
  comentarioResena = signal('');
  guardandoResena = signal(false);
  resenaAEliminar = signal<Resena | null>(null);
  editandoResena = signal(false);

  // --- Favoritos del comprador (lista de deseos) ---
  favoritos = signal<FavoritoProducto[]>([]);
  favoritosCargando = signal(false);
  favoritosAbiertos = signal(false);

  formEdicion = {
    ciudad: '',
    municipio: '',
    direccion: '',
    referencia_entrega: '',
    metodo_pago: 'transferencia'
  };

  estados = [
    { valor: 'todos', etiqueta: 'Todos' },
    { valor: 'pendiente', etiqueta: 'Pendientes' },
    { valor: 'confirmado', etiqueta: 'Confirmados' },
    { valor: 'enviado', etiqueta: 'Enviados' },
    { valor: 'entregado', etiqueta: 'Entregados' },
    { valor: 'cancelado', etiqueta: 'Cancelados' }
  ];

  get nombreDisplay() {
    return this.perfil()?.perfilEmpresa?.nombre_empresa || this.perfil()?.usuario?.nombre || 'Usuario';
  }

  get initials() {
    return this.auth.initials(this.nombreDisplay);
  }

  /** true cuando la vista activa es la de vendedor (gestiona pedidos recibidos). */
  get esVistaVendedor() {
    return this.auth.esVendedorVista();
  }

  get pedidosFiltrados(): Pedido[] {
    const f = this.filtroEstado();
    return f === 'todos' ? this.pedidos() : this.pedidos().filter(p => p.estado === f);
  }

  ngOnInit() {
    this.cargarPerfil();
    this.cargarPedidos();
    this.cargarInfoPago();
    if (!this.esVistaVendedor) this.cargarMisResenas();
    if (!this.esVistaVendedor) this.cargarFavoritos();
  }

  /** Carga los productos guardados como favoritos por el comprador. */
  cargarFavoritos() {
    this.favoritosCargando.set(true);
    this.favoritosService.getFavoritos().subscribe({
      next: (res) => {
        this.favoritos.set(res.data ?? []);
        this.favoritosCargando.set(false);
      },
      error: () => {
        this.favoritos.set([]);
        this.favoritosCargando.set(false);
      }
    });
  }

  toggleFavoritos() {
    this.favoritosAbiertos.update(v => !v);
  }

  /** Quita un producto de la lista de favoritos (desde el panel del perfil). */
  quitarFavorito(productoId: string) {
    this.favoritosService.quitar(productoId).subscribe({
      next: () => {
        this.favoritos.update(list => list.filter(f => f.producto_id !== productoId));
        this.toast.ok('Quitado de favoritos');
      },
      error: () => this.toast.err('No se pudo quitar de favoritos.')
    });
  }

  /** Carga las reseñas escritas por el comprador y las indexa por pedido. */
  cargarMisResenas() {
    this.resenasService.getMisResenas().subscribe({
      next: (res) => {
        const mapa = new Map<number, Resena>();
        for (const r of res.data) {
          if (r.pedido_id != null) mapa.set(r.pedido_id, r);
        }
        this.misResenas.set(mapa);
      },
      error: () => {}
    });
  }

  /** Reseña del comprador sobre un pedido concreto, o null si no existe. */
  resenaDePedido(pedidoId: number): Resena | null {
    return this.misResenas().get(pedidoId) || null;
  }

  cargarInfoPago() {
    this.pedidosService.getPagoConfig().subscribe({
      next: (res) => this.infoPago.set(res.data),
      error: () => {}
    });
  }

  /** Copia un dato (número de cuenta, Nequi...) al portapapeles. */
  copiar(valor?: string | null) {
    if (!valor) return;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(valor).then(() => this.toast.ok('Copiado al portapapeles')).catch(() => {});
    }
  }

  cargarPerfil() {
    this.cargando.set(true);
    this.perfilService.getPerfil().subscribe({
      next: (res) => {
        this.perfil.set(res.data);
        this.cargando.set(false);
      },
      error: (err) => {
        console.error('Error al cargar perfil:', err);
        this.error.set('No se pudo cargar la información del perfil.');
        this.cargando.set(false);
      }
    });
  }

  cargarPedidos() {
    this.cargandoPedidos.set(true);
    const rol = this.auth.esVendedorVista() ? 'vendedor' : 'comprador';
    this.pedidosService.getPedidos(rol).subscribe({
      next: (res) => {
        this.pedidos.set(res.data);
        this.cargandoPedidos.set(false);
      },
      error: (err) => {
        console.error('Error al cargar pedidos:', err);
        this.cargandoPedidos.set(false);
      }
    });
  }

  // --- Detalle / edición de un pedido ---

  abrirDetalle(pedido: Pedido) {
    this.pedidoDetalle.set(pedido);
    this.editandoEntrega.set(false);
    this.referenciaPagoComprador = pedido.pago_referencia || '';
    this.formEdicion = {
      ciudad: pedido.ciudad,
      municipio: pedido.municipio,
      direccion: pedido.direccion,
      referencia_entrega: pedido.referencia_entrega || '',
      metodo_pago: pedido.metodo_pago
    };
  }

  cerrarDetalle() {
    this.pedidoDetalle.set(null);
    this.editandoEntrega.set(false);
  }

  // --- Rastreo del pedido ---

  abrirRastreo(pedido: Pedido) {
    this.rastreoPedido.set(pedido);
  }

  cerrarRastreo() {
    this.rastreoPedido.set(null);
  }

  /** Pasos del rastreo y en qué punto va el pedido (derivado del estado real). */
  pasosRastreo(pedido: Pedido): { titulo: string; detalle: string; estado: 'completado' | 'actual' | 'pendiente' }[] {
    const orden: Pedido['estado'][] = ['pendiente', 'confirmado', 'enviado', 'entregado'];
    const indice = orden.indexOf(pedido.estado);
    const cancelado = pedido.estado === 'cancelado';

    const base = [
      { titulo: 'Pedido realizado', detalle: this.formatearFecha(pedido.created_at) },
      { titulo: 'Confirmado por el vendedor', detalle: 'El vendedor prepara tu pedido' },
      { titulo: 'En camino', detalle: `Va hacia ${pedido.municipio}, ${pedido.ciudad}` },
      { titulo: 'Entregado', detalle: 'Recibes tu compra' }
    ];

    return base.map((paso, i) => {
      let estado: 'completado' | 'actual' | 'pendiente';
      if (cancelado) estado = i === 0 ? 'completado' : 'pendiente';
      else if (i < indice) estado = 'completado';
      else if (i === indice) estado = 'actual';
      else estado = 'pendiente';
      return { ...paso, estado };
    });
  }

  /** Fecha corta en formato es-CO. */
  private formatearFecha(iso?: string): string {
    if (!iso) return '';
    const fecha = new Date(iso);
    if (isNaN(fecha.getTime())) return '';
    return fecha.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  iniciarEdicion() {
    this.editandoEntrega.set(true);
  }

  cancelarEdicion() {
    const pedido = this.pedidoDetalle();
    if (pedido) {
      this.formEdicion = {
        ciudad: pedido.ciudad,
        municipio: pedido.municipio,
        direccion: pedido.direccion,
        referencia_entrega: pedido.referencia_entrega || '',
        metodo_pago: pedido.metodo_pago
      };
    }
    this.editandoEntrega.set(false);
  }

  /** Guarda los datos de entrega editados por el comprador (pedido pendiente). */
  guardarEntrega() {
    const pedido = this.pedidoDetalle();
    if (!pedido) return;

    if (!this.formEdicion.ciudad.trim() || !this.formEdicion.municipio.trim() || !this.formEdicion.direccion.trim()) {
      this.toast.err('Completa ciudad, municipio y dirección.');
      return;
    }

    this.guardandoPedido.set(true);
    this.pedidosService.actualizarEntrega(pedido.id, this.formEdicion).subscribe({
      next: () => {
        this.toast.ok('Datos de entrega actualizados.');
        this.guardandoPedido.set(false);
        this.cerrarDetalle();
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo actualizar la entrega.');
        this.guardandoPedido.set(false);
      }
    });
  }

  actualizarEstadoPedido(id: number, nuevoEstado: string) {
    this.pedidosService.actualizarEstado(id, nuevoEstado).subscribe({
      next: () => {
        this.toast.ok(`Pedido actualizado a ${this.etiquetaEstado(nuevoEstado).toLowerCase()}`);
        this.cerrarDetalle();
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo actualizar el estado del pedido.');
      }
    });
  }

  reportarPagoPedido(id: number) {
    const referencia = this.referenciaPagoComprador.trim();
    if (referencia.length < 3) {
      this.toast.err('Escribe la referencia real de la transferencia.');
      return;
    }

    this.pagoEnProceso.set(id);
    this.pedidosService.reportarPago(id, referencia).subscribe({
      next: () => {
        this.toast.ok('Pago reportado. LiveMarket verificará el ingreso y retendrá el pago hasta la entrega.');
        this.pagoEnProceso.set(null);
        this.cerrarDetalle();
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo reportar el pago.');
        this.pagoEnProceso.set(null);
      }
    });
  }

  // --- Eliminar pedido (con modal propio, sin confirm() nativo) ---

  pedirEliminar(pedido: Pedido) {
    this.pedidoAEliminar.set(pedido);
  }

  cancelarEliminar() {
    this.pedidoAEliminar.set(null);
  }

  confirmarEliminar() {
    const pedido = this.pedidoAEliminar();
    if (!pedido) return;

    this.pedidosService.eliminarPedido(pedido.id).subscribe({
      next: () => {
        this.toast.ok('Pedido eliminado.');
        this.pedidoAEliminar.set(null);
        this.cerrarDetalle();
        this.cargarPedidos();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo eliminar el pedido.');
        this.pedidoAEliminar.set(null);
      }
    });
  }

  // --- Calificar vendedor (reseñas) ---

  /** Máximo de caracteres permitidos en el comentario de la reseña. */
  readonly maxComentarioResena = 600;

  /** Fija la calificación elegida (1 a 5 estrellas). */
  calificar(n: number) {
    if (n >= 1 && n <= 5) this.calificacionSeleccionada.set(n);
  }

  /** Limpia el formulario de reseña y sale del modo edición. */
  private resetFormularioResena() {
    this.calificacionSeleccionada.set(0);
    this.comentarioResena.set('');
    this.editandoResena.set(false);
  }

  /** El comprador envía la reseña del pedido entregado que está viendo. */
  enviarResena() {
    const pedido = this.pedidoDetalle();
    if (!pedido) return;
    const calificacion = this.calificacionSeleccionada();
    if (calificacion < 1 || calificacion > 5) {
      this.toast.err('Selecciona de 1 a 5 estrellas.');
      return;
    }
    const comentario = this.comentarioResena().trim();
    if (comentario.length > this.maxComentarioResena) {
      this.toast.err(`El comentario no puede superar ${this.maxComentarioResena} caracteres.`);
      return;
    }

    this.guardandoResena.set(true);
    this.resenasService.crearResena({ pedido_id: pedido.id, calificacion, comentario })
      .subscribe({
        next: (res) => {
          this.toast.ok(res.message || 'Reseña enviada.');
          this.guardandoResena.set(false);
          this.resetFormularioResena();
          this.cargarMisResenas();
        },
        error: (err) => {
          this.toast.err(err.error?.error || 'No se pudo guardar la reseña.');
          this.guardandoResena.set(false);
        }
      });
  }

  /** Pasa a modo edición precargando la reseña existente. */
  editarResenaActual() {
    const pedido = this.pedidoDetalle();
    if (!pedido) return;
    const resena = this.resenaDePedido(pedido.id);
    if (!resena) return;
    this.calificacionSeleccionada.set(resena.calificacion);
    this.comentarioResena.set(resena.comentario || '');
    this.editandoResena.set(true);
  }

  /** Guarda los cambios de una reseña existente. */
  guardarEdicionResena() {
    const pedido = this.pedidoDetalle();
    if (!pedido) return;
    const resena = this.resenaDePedido(pedido.id);
    if (!resena) return;
    const calificacion = this.calificacionSeleccionada();
    if (calificacion < 1 || calificacion > 5) {
      this.toast.err('Selecciona de 1 a 5 estrellas.');
      return;
    }
    const comentario = this.comentarioResena().trim();
    if (comentario.length > this.maxComentarioResena) {
      this.toast.err(`El comentario no puede superar ${this.maxComentarioResena} caracteres.`);
      return;
    }

    this.guardandoResena.set(true);
    this.resenasService.actualizarResena(resena.id, { calificacion, comentario })
      .subscribe({
        next: (res) => {
          this.toast.ok(res.message || 'Reseña actualizada.');
          this.guardandoResena.set(false);
          this.resetFormularioResena();
          this.cargarMisResenas();
        },
        error: (err) => {
          this.toast.err(err.error?.error || 'No se pudo guardar la reseña.');
          this.guardandoResena.set(false);
        }
      });
  }

  /** Cancela la edición y descarta los cambios. */
  cancelarEdicionResena() {
    this.resetFormularioResena();
  }

  /** Abre el modal de confirmación para eliminar la reseña. */
  pedirEliminarResena() {
    const pedido = this.pedidoDetalle();
    if (!pedido) return;
    const resena = this.resenaDePedido(pedido.id);
    if (resena) this.resenaAEliminar.set(resena);
  }

  cancelarEliminarResena() {
    this.resenaAEliminar.set(null);
  }

  confirmarEliminarResena() {
    const resena = this.resenaAEliminar();
    if (!resena) return;
    this.resenasService.eliminarResena(resena.id).subscribe({
      next: (res) => {
        this.toast.ok(res.message || 'Reseña eliminada.');
        this.resenaAEliminar.set(null);
        this.resetFormularioResena();
        this.cargarMisResenas();
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo eliminar la reseña.');
        this.resenaAEliminar.set(null);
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

  /** El comprador puede editar la entrega mientras el pedido esté pendiente. */
  get puedeEditarEntrega(): boolean {
    const p = this.pedidoDetalle();
    return !!p && !this.esVistaVendedor && p.estado === 'pendiente';
  }

  /** Se puede eliminar si no está en camino/entregado. */
  puedeEliminar(pedido: Pedido): boolean {
    if (pedido.estado === 'enviado' || pedido.estado === 'entregado') return false;
    if (this.esVistaVendedor) return pedido.estado === 'cancelado';
    return true;
  }
}
