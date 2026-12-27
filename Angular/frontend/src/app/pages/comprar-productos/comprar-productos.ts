import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { AuthService } from '../../services/auth.service';
import { ProductosService, Producto } from '../../services/productos.service';
import { CategoriasService, Categoria } from '../../services/categorias.service';
import { PedidosService, InfoPagoTransferencia } from '../../services/pedidos.service';
import { ResenasService, Resena, ResumenCalificacion } from '../../services/resenas.service';
import { CuponesService, CuponAplicado } from '../../services/cupones.service';
import { CarritoService, ItemCarritoSync } from '../../services/carrito.service';
import { ToastService } from '../../services/toast.service';
import { VendedorProductosComponent } from '../vendedor-productos/vendedor-productos';
import { VendedorPedidosComponent } from '../vendedor-pedidos/vendedor-pedidos';
import { VendedorCuponesComponent } from '../vendedor-cupones/vendedor-cupones';
import { VendedorVentasComponent } from '../vendedor-ventas/vendedor-ventas';
import { Router } from '@angular/router';

interface ItemCarrito {
  producto: Producto;
  cantidad: number;
}

interface GrupoEmpresa {
  vendedorId: string;
  vendedorNombre: string;
  items: ItemCarrito[];
  subtotal: number;
}

@Component({
  selector: 'app-comprar-productos',
  standalone: true,
  imports: [CommonModule, FormsModule, NavbarComponent, FooterComponent, VendedorProductosComponent, VendedorPedidosComponent, VendedorCuponesComponent, VendedorVentasComponent],
  templateUrl: './comprar-productos.html',
  styleUrl: './comprar-productos.css'
})
export class ComprarProductosComponent implements OnInit {
  auth = inject(AuthService);
  private productosService = inject(ProductosService);
  private categoriasService = inject(CategoriasService);
  private pedidosService = inject(PedidosService);
  private cuponesService = inject(CuponesService);
  private carritoService = inject(CarritoService);
  private toast = inject(ToastService);
  private resenasService = inject(ResenasService);
  private router = inject(Router);

  productos = signal<Producto[]>([]);
  categorias = signal<Categoria[]>([]);
  vendedores = signal<{ id: string; nombre: string }[]>([]);
  cargando = signal(true);
  enviandoPedido = signal(false);
  mostrarCheckout = signal(false);
  // La transferencia se realiza y se reporta en la revisión antes de crear el pedido.
  pasoCheckout = signal<'datos' | 'revision' | 'pago'>('datos');

  // Modo vendedor: alterna entre la tienda normal ('tienda') y el panel de
  // gestión de su propio negocio ('panel'). Los compradores nunca ven el panel.
  vistaVendedor = signal<'tienda' | 'panel'>('tienda');
  // Sección activa dentro del panel de gestión.
  seccionPanel = signal<'ventas' | 'productos' | 'pedidos' | 'cupones'>('ventas');

  /** El selector de vistas y el panel sólo se ofrecen a un vendedor autenticado. */
  get puedeGestionarTienda(): boolean {
    return this.auth.isLoggedIn() && this.auth.esVendedorVista();
  }

  cambiarVistaVendedor(vista: 'tienda' | 'panel'): void {
    this.vistaVendedor.set(vista);
  }

  // Cuenta de la plataforma (escrow): el comprador transfiere aquí y LiveMarket
  // libera el pago al vendedor cuando el pedido se entrega.
  infoPago = signal<InfoPagoTransferencia | null>(null);
  cargandoInfoPago = signal(false);
  infoPagoCargada = signal(false);
  referenciaTransferencia = '';
  transferenciaConfirmada = false;
  // Cantidad de pedidos (empresas) creados en el último checkout.
  pedidosCreados = signal(0);

  // Cupón de descuento del comprador (se aplica a los productos del vendedor
  // dueño del cupón; el servidor lo revalida al crear el pedido).
  cuponCodigo = '';
  cuponAplicado = signal<CuponAplicado | null>(null);
  cuponError = signal('');
  cuponValidando = signal(false);

  // Calificación promedio de cada vendedor (estrellas del catálogo) y estado
  // del panel de reseñas que se abre desde la tienda.
  calificacionesVendedores = signal<Record<string, ResumenCalificacion>>({});
  resenasVendedor = signal<Resena[]>([]);
  resenasVendedorId = signal<string>('');
  resenasVendedorNombre = signal<string>('');
  cargandoResenasVendedor = signal(false);
  modalResenasAbierto = signal(false);
  
  // Filtros avanzados
  filtros = {
    q: '',
    categoria: '',
    vendedorId: '',
    orden: 'recientes',
    minPrecio: null as number | null,
    maxPrecio: null as number | null,
    condicion: '',
    soloDisponibles: false,
    minCalificacion: null as number | null
  };

  ordenes = [
    { valor: 'recientes', etiqueta: 'Más recientes' },
    { valor: 'precio_asc', etiqueta: 'Precio: menor a mayor' },
    { valor: 'precio_desc', etiqueta: 'Precio: mayor a menor' },
    { valor: 'nombre_asc', etiqueta: 'Nombre: A - Z' }
  ];

  condiciones = [
    { valor: '', etiqueta: 'Cualquier condición' },
    { valor: 'nuevo', etiqueta: 'Nuevo' },
    { valor: 'usado', etiqueta: 'Usado' }
  ];

  calificacionesFiltro = [
    { valor: null as number | null, etiqueta: 'Cualquier calificación' },
    { valor: 3, etiqueta: '3★ o más' },
    { valor: 4, etiqueta: '4★ o más' },
    { valor: 4.5, etiqueta: '4.5★ o más' }
  ];

  // Datos de entrega
  formEntrega = {
    ciudad: '',
    municipio: '',
    direccion: '',
    referencia_entrega: '',
    metodo_pago: 'transferencia'
  };

  carrito = signal<ItemCarrito[]>([]);
  cantidades = new Map<string, number>();
  // Carrito recuperado de una sesión anterior: se ofrece terminarlo.
  carritoRecuperado = signal(false);

  ngOnInit() {
    this.cargarProductos();
    this.cargarCategorias();
    this.cargarVendedores();
    const saved = localStorage.getItem('lm_carrito');
    if (saved) {
      const items = JSON.parse(saved);
      this.carrito.set(items);
      // Si venía de una sesión anterior, se ofrece retomar la compra.
      if (Array.isArray(items) && items.length > 0) this.carritoRecuperado.set(true);
    }
    const savedEntrega = localStorage.getItem('lm_entrega');
    if (savedEntrega) {
      try {
        this.formEntrega = { ...this.formEntrega, ...JSON.parse(savedEntrega) };
      } catch {
        // dato inválido en almacenamiento: se ignora.
      }
    }
  }

  cargarProductos() {
    this.cargando.set(true);
    const params: any = {};
    if (this.filtros.q) params.q = this.filtros.q;
    if (this.filtros.categoria) params.categoria = this.filtros.categoria;
    if (this.filtros.vendedorId) params.vendedorId = this.filtros.vendedorId;
    if (this.filtros.orden) params.orden = this.filtros.orden;
    if (this.filtros.minPrecio) params.minPrecio = this.filtros.minPrecio;
    if (this.filtros.maxPrecio) params.maxPrecio = this.filtros.maxPrecio;
    if (this.filtros.condicion) params.condicion = this.filtros.condicion;
    if (this.filtros.soloDisponibles) params.disponibles = 'true';
    if (this.filtros.minCalificacion) params.minCalificacion = this.filtros.minCalificacion;

    this.productosService.getProductos(params).subscribe({
      next: (res) => {
        this.productos.set(res.data);
        res.data.forEach(p => {
          if (!this.cantidades.has(p.id)) {
            this.cantidades.set(p.id, 1);
          }
        });
        this.cargando.set(false);
        this.cargarCalificaciones(res.data.map(p => p.vendedor_id));
      },
      error: () => this.cargando.set(false)
    });
  }

  cargarCategorias() {
    this.categoriasService.getCategorias().subscribe({
      next: (res) => this.categorias.set(res)
    });
  }

  /** Lista de empresas (vendedores) disponibles para el filtro "Tienda". */
  cargarVendedores() {
    this.productosService.getProductos().subscribe({
      next: (res) => {
        const mapa = new Map<string, string>();
        res.data.forEach(p => {
          if (p.vendedor_id && p.vendedor_nombre) {
            mapa.set(p.vendedor_id, p.vendedor_nombre);
          }
        });
        this.vendedores.set(
          Array.from(mapa, ([id, nombre]) => ({ id, nombre }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
        );
        this.cargarCalificaciones(res.data.map(p => p.vendedor_id));
      }
    });
  }

  aplicarFiltros() {
    this.cargarProductos();
  }

  limpiarFiltros() {
    this.filtros = { q: '', categoria: '', vendedorId: '', orden: 'recientes', minPrecio: null, maxPrecio: null, condicion: '', soloDisponibles: false, minCalificacion: null };
    this.cargarProductos();
  }

  get hayFiltrosActivos(): boolean {
    return !!(this.filtros.q || this.filtros.categoria || this.filtros.vendedorId ||
      this.filtros.minPrecio || this.filtros.maxPrecio || this.filtros.orden !== 'recientes' ||
      this.filtros.condicion || this.filtros.soloDisponibles || this.filtros.minCalificacion);
  }

  agregarAlCarrito(producto: Producto) {
    const cantidad = this.cantidades.get(producto.id) || 1;
    const actual = this.carrito();
    const index = actual.findIndex(item => item.producto.id === producto.id);

    if (index > -1) {
      actual[index].cantidad += cantidad;
      this.carrito.set([...actual]);
    } else {
      this.carrito.set([...actual, { producto, cantidad }]);
    }
    this.invalidarCupon();
    this.carritoRecuperado.set(false);
    this.save();
    this.toast.ok('Producto añadido al carrito');
  }

  /** Agrupa el carrito por empresa dueña de los productos. Cada grupo se
   *  convertirá en un pedido independiente dirigido a esa empresa. */
  get carritoPorEmpresa(): GrupoEmpresa[] {
    const grupos = new Map<string, GrupoEmpresa>();
    for (const item of this.carrito()) {
      const id = item.producto.vendedor_id || '';
      if (!grupos.has(id)) {
        grupos.set(id, {
          vendedorId: id,
          vendedorNombre: item.producto.vendedor_nombre || item.producto.vendedor?.nombre || 'Empresa',
          items: [],
          subtotal: 0
        });
      }
      const grupo = grupos.get(id)!;
      grupo.items.push(item);
      grupo.subtotal += item.producto.precio * item.cantidad;
    }
    return Array.from(grupos.values());
  }

  confirmarPedido() {
    if (!this.auth.isLoggedIn()) {
      this.toast.info('Debes iniciar sesión para realizar un pedido');
      this.router.navigate(['/login']);
      return;
    }
    if (this.carrito().length === 0) {
      this.toast.info('Tu carrito está vacío.');
      return;
    }
    this.referenciaTransferencia = '';
    this.transferenciaConfirmada = false;
    this.infoPago.set(null);
    this.infoPagoCargada.set(false);
    this.pasoCheckout.set('datos');
    this.mostrarCheckout.set(true);
    if (this.formEntrega.metodo_pago === 'transferencia') this.cargarInfoPago();
  }

  cerrarCheckout() {
    this.mostrarCheckout.set(false);
    this.pasoCheckout.set('datos');
  }

  /** Carga la cuenta de la plataforma donde el comprador realiza la transferencia. */
  cargarInfoPago() {
    if (this.infoPagoCargada() || this.cargandoInfoPago()) return;
    this.cargandoInfoPago.set(true);
    this.pedidosService.getPagoConfig().subscribe({
      next: (res) => {
        this.infoPago.set(res.data);
        this.infoPagoCargada.set(true);
        this.cargandoInfoPago.set(false);
      },
      error: (err) => {
        this.toast.err(err.error?.error || 'No se pudo cargar la cuenta de pago.');
        this.cargandoInfoPago.set(false);
      }
    });
  }

  /** Valida los datos de entrega/pago y pasa al resumen de confirmación. */
  irARevision() {
    if (!this.formEntrega.ciudad.trim() || !this.formEntrega.municipio.trim() || !this.formEntrega.direccion.trim()) {
      this.toast.err('Completa ciudad, municipio y dirección de entrega.');
      return;
    }
    if (!this.formEntrega.metodo_pago) {
      this.toast.err('Selecciona un método de pago.');
      return;
    }
    if (this.formEntrega.metodo_pago === 'transferencia') {
      if (this.cargandoInfoPago() || !this.infoPagoCargada()) {
        this.cargarInfoPago();
        this.toast.info('Espera a que cargue la cuenta de pago.');
        return;
      }
      if (!this.infoPago()) {
        this.toast.err('La cuenta de pago no está disponible. Elige contra entrega o contacta a soporte.');
        return;
      }
    }
    this.guardarEntrega();
    this.pasoCheckout.set('revision');
  }

  volverADatos() {
    this.pasoCheckout.set('datos');
  }

  private guardarEntrega() {
    try {
      localStorage.setItem('lm_entrega', JSON.stringify(this.formEntrega));
    } catch {
      // almacenamiento no disponible: no es crítico.
    }
  }

  realizarPedido() {
    if (!this.formEntrega.ciudad.trim() || !this.formEntrega.municipio.trim() || !this.formEntrega.direccion.trim()) {
      this.toast.err('Por favor completa todos los datos de entrega.');
      return;
    }
    if (this.formEntrega.metodo_pago === 'transferencia') {
      if (!this.infoPago()) {
        this.toast.err('La cuenta de pago no está disponible. Elige contra entrega o contacta a soporte.');
        return;
      }
      const referencia = this.referenciaTransferencia.trim();
      if (referencia.length < 3 || referencia.length > 100) {
        this.toast.err('Escribe la referencia de tu transferencia (3 a 100 caracteres).');
        return;
      }
      if (!this.transferenciaConfirmada) {
        this.toast.err('Confirma que ya realizaste la transferencia a LiveMarket.');
        return;
      }
    }

    this.enviandoPedido.set(true);

    const pedidoData = {
      ...this.formEntrega,
      pago_referencia: this.formEntrega.metodo_pago === 'transferencia'
        ? this.referenciaTransferencia.trim()
        : '',
      cupon_codigo: this.cuponAplicado()?.cupon.codigo || '',
      items: this.carrito().map(item => ({
        producto_id: item.producto.id,
        vendedor_id: item.producto.vendedor_id,
        cantidad: item.cantidad,
        precio_unitario: item.producto.precio
      }))
    };

    this.pedidosService.crearPedido(pedidoData).subscribe({
      next: (res) => {
        const empresas = res.data?.length ?? this.carritoPorEmpresa.length;
        this.pedidosCreados.set(empresas);
        this.toast.ok(this.formEntrega.metodo_pago === 'transferencia'
          ? 'Pedido enviado. LiveMarket verificará tu pago y liberará el desembolso al vendedor tras la entrega.'
          : empresas > 1
            ? `¡Pedido enviado a ${empresas} empresas con éxito!`
            : '¡Pedido enviado a la empresa con éxito!');
        this.carrito.set([]);
        this.quitarCupon();
        this.carritoRecuperado.set(false);
        localStorage.setItem('lm_carrito', JSON.stringify([]));
        // El carrito ya generó pedido: no debe recordarse como abandonado.
        this.carritoService.limpiar();
        this.enviandoPedido.set(false);
        // Se conserva el modal abierto mostrando las instrucciones de pago.
        this.pasoCheckout.set('pago');
      },
      error: (err) => {
        console.error('Error al crear pedido:', err);
        this.toast.err(err.error?.error || 'No se pudo procesar el pedido.');
        this.enviandoPedido.set(false);
      }
    });
  }

  /** El comprador puede enviar el pedido cuando reportó la referencia y confirmó la transferencia. */
  get transferenciaLista(): boolean {
    const referencia = this.referenciaTransferencia.trim();
    return referencia.length >= 3 && referencia.length <= 100 && this.transferenciaConfirmada;
  }

  /** Cierra el checkout tras confirmar el pago y lleva al historial de pedidos. */
  irAMisPedidos() {
    this.cerrarCheckout();
    this.router.navigate(['/perfil']);
  }

  /** Copia un dato (número de cuenta, Nequi...) al portapapeles. */
  copiar(valor: string) {
    if (!valor) return;
    const listo = () => this.toast.ok('Copiado al portapapeles');
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(valor).then(listo).catch(() => {});
    }
  }

  actualizarCantidad(index: number, delta: number) {
    const actual = this.carrito();
    const item = actual[index];
    const nuevaCantidad = item.cantidad + delta;

    if (nuevaCantidad > 0) {
      item.cantidad = nuevaCantidad;
      this.carrito.set([...actual]);
      this.invalidarCupon();
      this.save();
    }
  }

  eliminarDelCarrito(index: number) {
    const actual = this.carrito();
    actual.splice(index, 1);
    this.carrito.set([...actual]);
    this.invalidarCupon();
    this.save();
  }

  private save() {
    localStorage.setItem('lm_carrito', JSON.stringify(this.carrito()));
    // Sincroniza con el servidor para recordar el carrito si se abandona.
    this.carritoService.sincronizar(this.itemsParaSync());
  }

  /** Carrito en el formato mínimo que guarda el backend para el recordatorio. */
  private itemsParaSync(): ItemCarritoSync[] {
    return this.carrito().map(item => ({
      producto_id: item.producto.id,
      vendedor_id: item.producto.vendedor_id,
      nombre: item.producto.nombre,
      imagen: item.producto.imagen || item.producto.imagenes?.[0] || null,
      cantidad: item.cantidad,
      precio_unitario: item.producto.precio
    }));
  }

  /** El comprador descarta el aviso de "retoma tu compra". */
  cerrarRecuperacion() {
    this.carritoRecuperado.set(false);
  }

  /** Desplaza la vista hasta el carrito para terminar la compra. */
  irAlCarrito() {
    this.carritoRecuperado.set(false);
    document.querySelector('.cart-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  get total() {
    return this.carrito().reduce((sum, item) => sum + (item.producto.precio * item.cantidad), 0);
  }

  /** Descuento del cupón aplicado (0 si no hay ninguno). */
  get descuento(): number {
    return this.cuponAplicado()?.descuento || 0;
  }

  /** Total a pagar tras aplicar el cupón. */
  get totalConDescuento(): number {
    return Math.max(0, this.total - this.descuento);
  }

  /** Valida el código de cupón contra el carrito y muestra el descuento. */
  aplicarCupon() {
    const codigo = this.cuponCodigo.trim().toUpperCase();
    if (!codigo) {
      this.cuponError.set('Escribe un código de cupón.');
      return;
    }
    const items = this.carrito().map(item => ({
      producto_id: item.producto.id,
      cantidad: item.cantidad
    }));
    if (!items.length) {
      this.cuponError.set('Tu carrito está vacío.');
      return;
    }
    this.cuponValidando.set(true);
    this.cuponError.set('');
    this.cuponesService.validarCupon(codigo, items).subscribe({
      next: (res) => {
        this.cuponValidando.set(false);
        this.cuponAplicado.set(res);
        this.cuponCodigo = res.cupon.codigo;
        this.toast.ok(res.message || 'Cupón aplicado.');
      },
      error: (err) => {
        this.cuponValidando.set(false);
        this.cuponAplicado.set(null);
        this.cuponError.set(err.error?.error || 'El cupón no es válido.');
      }
    });
  }

  /** Quita el cupón aplicado. */
  quitarCupon() {
    this.cuponAplicado.set(null);
    this.cuponError.set('');
    this.cuponCodigo = '';
  }

  /** El carrito cambió: el descuento puede quedar desfasado, se invalida. */
  private invalidarCupon() {
    if (this.cuponAplicado()) {
      this.cuponAplicado.set(null);
      this.cuponError.set('');
      this.cuponCodigo = '';
    }
  }

  setCantidad(prodId: string, val: number) {
    if (val > 0) this.cantidades.set(prodId, val);
  }

  /** Pide el promedio de calificación de los vendedores indicados. Es
   *  información secundaria: si falla, se ignora sin avisar al usuario. */
  private cargarCalificaciones(vendedorIds: (string | undefined)[]) {
    const ids = Array.from(new Set(vendedorIds.filter((id): id is string => !!id)));
    if (!ids.length) return;
    this.resenasService.getResumenVendedores(ids).subscribe({
      next: (res) => this.calificacionesVendedores.set(res.resumenes || {}),
      error: () => this.calificacionesVendedores.set({})
    });
  }

  /** Resumen de calificación de un vendedor, o null si no tiene reseñas. */
  calificacionVendedor(vendedorId: string | undefined): ResumenCalificacion | null {
    if (!vendedorId) return null;
    return this.calificacionesVendedores()[vendedorId] || null;
  }

  /** Estrellas llenas (0..5) según el promedio redondeado del vendedor. */
  estrellasLlenas(vendedorId: string | undefined): number {
    const resumen = this.calificacionVendedor(vendedorId);
    if (!resumen) return 0;
    return Math.max(0, Math.min(5, Math.round(resumen.promedio)));
  }

  /** Abre el panel con las reseñas de un vendedor. */
  abrirResenas(vendedorId: string | undefined, vendedorNombre: string | undefined) {
    if (!vendedorId) return;
    this.resenasVendedorId.set(vendedorId);
    this.resenasVendedorNombre.set(vendedorNombre || '');
    this.resenasVendedor.set([]);
    this.cargandoResenasVendedor.set(true);
    this.modalResenasAbierto.set(true);
    this.resenasService.getResenasVendedor(vendedorId).subscribe({
      next: (res) => {
        this.resenasVendedor.set(res.data || []);
        this.cargandoResenasVendedor.set(false);
      },
      error: () => {
        this.toast.err('No se pudieron cargar las reseñas.');
        this.cargandoResenasVendedor.set(false);
      }
    });
  }

  cerrarResenas() {
    this.modalResenasAbierto.set(false);
  }

  /** Enmascara el nombre del comprador: "David Montaño" -> "David M.". */
  nombreMostrado(nombre?: string): string {
    const limpio = (nombre || '').trim();
    if (!limpio) return 'Cliente';
    const partes = limpio.split(/\s+/);
    if (partes.length === 1) return partes[0];
    return `${partes[0]} ${partes[1].charAt(0).toUpperCase()}.`;
  }
}
