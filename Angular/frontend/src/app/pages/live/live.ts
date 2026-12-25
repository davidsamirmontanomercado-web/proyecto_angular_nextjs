import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Subscription, firstValueFrom } from 'rxjs';
import {
  Room,
  RoomEvent,
  Track,
  type DisconnectReason,
  type Participant,
  type RemoteTrack,
  type TrackPublication
} from 'livekit-client';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';
import {
  AnfitrionPublico,
  ProductoPromocionado,
  RolLiveKit,
  TokenLiveKit,
  Transmision,
  TransmisionesService
} from '../../services/transmisiones.service';
import { Producto, ProductosService } from '../../services/productos.service';
import { MensajeChat, MensajesChatService } from '../../services/mensajes-chat.service';
import { ReaccionesService, ResumenReacciones } from '../../services/reacciones.service';
import { SeguimientosService } from '../../services/seguimientos.service';
import { FavoritosService } from '../../services/favoritos.service';

interface Recomendado {
  id: string;
  titulo: string;
  categoria: string;
  espectadores: number;
}

interface ErrorHttp {
  status?: number;
  name?: string;
  error?: { error?: string; variablesFaltantes?: string[] };
}

/**
 * Estado de la conexión con la sala de LiveKit.
 * - `reconectando`: LiveKit está recuperando por su cuenta (señalización/WebRTC).
 * - `recuperando`:  LiveKit agotó sus reintentos y la app rehace la conexión de
 *   forma controlada (sala nueva + token nuevo) con retroceso acotado.
 */
type EstadoLiveKit =
  | 'inactivo'
  | 'conectando'
  | 'conectado'
  | 'reconectando'
  | 'recuperando'
  | 'error';

@Component({
  selector: 'app-live',
  imports: [RouterLink, NavbarComponent, FooterComponent, FormsModule],
  templateUrl: './live.html',
  styleUrl: './live.css'
})
export class LiveComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private transmisiones = inject(TransmisionesService);
  private productosService = inject(ProductosService);
  private chat = inject(MensajesChatService);
  private reacciones = inject(ReaccionesService);
  private seguimientos = inject(SeguimientosService);
  private favoritos = inject(FavoritosService);
  private toast = inject(ToastService);
  auth = inject(AuthService);

  /** Vídeo local del anfitrión (pista publicada; NO es la portada). */
  private readonly videoLocalRef = viewChild<ElementRef<HTMLVideoElement>>('videoLocal');
  /** Vídeo remoto: lo que el espectador recibe del anfitrión. */
  private readonly videoRemotoRef = viewChild<ElementRef<HTMLVideoElement>>('videoRemoto');
  /** Pantalla compartida por el anfitrión (vista previa local de su captura). */
  private readonly videoPantallaLocalRef =
    viewChild<ElementRef<HTMLVideoElement>>('videoPantallaLocal');
  /** Pantalla compartida del anfitrión vista por el espectador. */
  private readonly videoPantallaRemotaRef =
    viewChild<ElementRef<HTMLVideoElement>>('videoPantallaRemota');

  /**
   * ¿Hay una sesión utilizable para las consultas "por usuario" (me gusta,
   * seguimiento, chat, presencia)? No basta con que exista un token local: si
   * está caducado y no hay refresh_token, el backend respondería 401 y la
   * consola se llenaría de errores. Se usa esta señal (y no `isLoggedIn`) para
   * decidir qué se pide; `isLoggedIn` sigue indicando "usuario identificado".
   */
  readonly haySesion = this.auth.sesionUtilizable;

  transmisionId = '';
  transmision = signal<Transmision | null>(null);
  anfitrion = signal<AnfitrionPublico | null>(null);
  anfitrionAviso = signal<string | null>(null);
  recomendados = signal<Recomendado[]>([]);

  loading = signal(false);
  error = signal<string | null>(null);
  noDisponible = signal(false);

  // Chat
  chatVisible = true;
  mensajes = signal<MensajeChat[]>([]);
  chatCargando = signal(false);
  chatError = signal<string | null>(null);
  nuevoMensaje = '';
  enviando = signal(false);

  // Reacción (me gusta) + resumen agregado
  likes = signal(false);
  likeProcesando = signal(false);
  likesTotal = signal(0);
  likesAutores = signal<string[]>([]);

  // Espectadores (contadores reales)
  espectadoresActuales = signal(0);
  espectadoresTotales = signal(0);

  // Seguimiento del anfitrión
  siguiendo = signal(false);
  esPropietario = signal(false);
  seguirProcesando = signal(false);

  // Anfitrión: control de su propia emisión
  accionando = signal(false);
  camaraActiva = signal(false);
  camaraError = signal<string | null>(null);

  // Productos promocionados en la transmisión
  /** Productos ya asociados a la transmisión (visibles para el espectador). */
  productosPromocionados = signal<ProductoPromocionado[]>([]);
  /** Catálogo propio del anfitrión (sólo se carga para el propietario). */
  catalogoPropio = signal<Producto[]>([]);
  /** Ids seleccionados por el anfitrión en el selector. */
  seleccionProductos = signal<string[]>([]);
  catalogoCargando = signal(false);
  productosGuardando = signal(false);
  /** Corazones con una petición de favorito en curso (evita dobles clics). */
  favoritosEnProceso = signal<Set<string>>(new Set());
  /** El anfitrión abre/cierra el selector de productos. */
  selectorProductosVisible = false;

  // Dispositivos de entrada disponibles (cámara / micrófono)
  dispositivosVideo = signal<MediaDeviceInfo[]>([]);
  dispositivosAudio = signal<MediaDeviceInfo[]>([]);
  dispositivoVideoId = signal<string>('');
  dispositivoAudioId = signal<string>('');

  // Emisión en tiempo real (LiveKit)
  /** Rol concedido por el backend para la sala ('anfitrion' | 'espectador'). */
  rolLiveKit = signal<RolLiveKit | null>(null);
  livekitEstado = signal<EstadoLiveKit>('inactivo');
  livekitError = signal<string | null>(null);
  /** Pistas remotas suscritas (se enganchan al <video> del espectador). */
  private readonly pistasRemotas = signal<RemoteTrack[]>([]);
  /**
   * ¿Está el espectador recibiendo la cámara del anfitrión?
   * Se DERIVA de las pistas remotas realmente suscritas (única fuente de
   * verdad). Antes era un booleano que se activaba a mano con `TrackSubscribed`
   * y se reseteaba al conectar, de modo que un evento perdido o fuera de orden
   * dejaba el <video> oculto aunque el anfitrión sí estuviera emitiendo.
   */
  readonly videoRemotoActivo = computed(() =>
    this.pistasRemotas().some((p) => p.kind === Track.Kind.Video)
  );
  /** El navegador bloqueó el audio: hace falta un gesto del usuario. */
  audioBloqueado = signal(false);
  micActivo = signal(false);

  /** El live ha dejado de estar en vivo (lo finalizó el anfitrión). */
  finalizada = signal(false);
  /** Aviso del heartbeat de presencia cuando el fallo no es recuperable. */
  presenciaError = signal<string | null>(null);
  /** Aviso cuando la sesión local ya no es utilizable (token caducado). */
  avisoSesion = signal<string | null>(null);

  private MAX_MENSAJE = 1000;
  private readonly POLL_MS = 8000;
  private readonly PRESENCIA_MS = 20000;
  /** Fallos consecutivos de heartbeat antes de dejar de reintentar. */
  private readonly PRESENCIA_MAX_FALLOS = 3;
  private readonly MSG_SESION_CADUCADA =
    'Tu sesión ha caducado. Inicia sesión de nuevo para reaccionar, seguir al anfitrión o participar en el chat.';
  private routeSub?: Subscription;
  private pollId: ReturnType<typeof setInterval> | null = null;
  private presenciaId: ReturnType<typeof setInterval> | null = null;
  private mediaStream: MediaStream | null = null;
  /** Hay una presencia propia registrada pendiente de marcar salida. */
  private presenciaIniciada = false;
  private presenciaFallos = 0;
  /** Evita solapar consultas de estado en el sondeo. */
  private estadoConsultando = false;
  /** Evita dos inicializaciones simultáneas de getUserMedia. */
  private camaraIniciando = false;
  private camaraTimer: ReturnType<typeof setTimeout> | null = null;

  // LiveKit: una única sala y un único juego de listeners por conexión.
  private room: Room | null = null;
  private conectandoLiveKit = false;
  private limpiarEventosSala: (() => void) | null = null;

  // Reconexión automática controlada: sólo se activa cuando LiveKit agotó su
  // propia recuperación. Acotada (sin bucle infinito), con retroceso
  // exponencial y variación aleatoria, y cancelada en cuanto una conexión nueva
  // tiene éxito.
  private reconexionIntentos = 0;
  private reconexionTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly RECONEXION_MAX_INTENTOS = 5;
  private readonly RECONEXION_BASE_MS = 1000;
  private readonly RECONEXION_MAX_MS = 15000;

  /**
   * Diagnóstico del espectador: marcas de tiempo (performance.now()) y datos de
   * la conexión para medir la experiencia real. No incluye tokens, secretos ni
   * datos personales. Pocas líneas por sesión para no saturar los logs.
   */
  private diag = {
    ingresoMs: 0,
    conectadoMs: 0,
    primeraPistaMs: 0,
    primerFotogramaMs: 0,
    reconexiones: 0,
    motivoDesconexion: ''
  };
  private primerFotogramaRegistrado = false;
  /** Pista de cámara local del anfitrión que se está publicando. */
  private readonly pistaVideoLocal = signal<Track | null>(null);
  /** Pista de pantalla local del anfitrión que se está publicando (compartir pantalla). */
  private readonly pistaPantallaLocal = signal<Track | null>(null);
  /** Pista de pantalla compartida del anfitrión recibida por el espectador. */
  private readonly pistaPantallaRemota = signal<RemoteTrack | null>(null);
  /**
   * ¿La cámara del anfitrión está silenciada (publicación viva pero en mute)?
   * LiveKit mantiene la publicación al desactivar la cámara (`setCameraEnabled
   * (false)` sólo mutea), así que sin este dato el espectador vería un
   * fotograma congelado en lugar del avatar cuando el anfitrión apaga la cámara.
   */
  readonly camaraRemotaApagada = signal(false);

  /** El anfitrión está compartiendo su pantalla en este momento. */
  readonly pantallaCompartida = computed(() => this.pistaPantallaLocal() !== null);
  /** El espectador está recibiendo la pantalla compartida del anfitrión. */
  readonly pantallaRemotaActiva = computed(() => this.pistaPantallaRemota() !== null);
  /**
   * ¿Debe mostrarse el avatar en lugar del video de la cámara del anfitrión?
   * En la vista del anfitrión, cuando apaga su propia cámara; en la del
   * espectador, cuando la cámara remota está en mute o no llega ninguna pista
   * de video (pero sí pantalla compartida, que es cuando el recuadro flotante
   * existe y necesita un contenido de reserva).
   */
  readonly mostrarAvatarLocal = computed(() => !this.camaraActiva());
  readonly mostrarAvatarRemoto = computed(
    () => this.camaraRemotaApagada() || !this.videoRemotoActivo()
  );

  constructor() {
    // Los <video> viven dentro de @if, así que se recrean al cambiar de estado:
    // al (re)aparecer el elemento se vuelve a enganchar la pista vigente.
    effect(() => {
      const el = this.videoLocalRef()?.nativeElement;
      const pista = this.pistaVideoLocal();
      if (!el) return;
      if (pista) pista.attach(el);
      else if (!this.mediaStream) el.srcObject = null;
    });
    effect(() => {
      const el = this.videoRemotoRef()?.nativeElement;
      const pistas = this.pistasRemotas();
      if (!el) return;
      if (pistas.length === 0) {
        el.srcObject = null;
        return;
      }
      // `attach` mezcla audio y video en el mismo MediaStream del elemento.
      pistas.forEach((p) => p.attach(el));
      // Se registra (una vez) cuándo se reproduce el primer fotograma, para
      // medir la latencia real hasta ver video.
      if (!this.primerFotogramaRegistrado) {
        el.addEventListener(
          'playing',
          () => {
            if (this.primerFotogramaRegistrado) return;
            this.primerFotogramaRegistrado = true;
            this.diag.primerFotogramaMs = performance.now();
            this.registrarDiag('primer fotograma reproducido', {
              desdeIngresoMs: Math.round(this.diag.primerFotogramaMs - this.diag.ingresoMs)
            });
          },
          { once: true }
        );
      }
    });
    // Pantalla compartida local del anfitrión (su propia captura).
    effect(() => {
      const el = this.videoPantallaLocalRef()?.nativeElement;
      const pista = this.pistaPantallaLocal();
      if (!el) return;
      if (pista) pista.attach(el);
      else el.srcObject = null;
    });
    // Pantalla compartida del anfitrión recibida por el espectador.
    effect(() => {
      const el = this.videoPantallaRemotaRef()?.nativeElement;
      const pista = this.pistaPantallaRemota();
      if (!el) return;
      if (pista) pista.attach(el);
      else el.srcObject = null;
    });
  }

  ngOnInit(): void {
    this.routeSub = this.route.paramMap.subscribe((pm) => {
      const id = pm.get('id') ?? '';
      this.cargarTodo(id);
    });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
    this.detenerPoll();
    this.detenerPresencia(true);
    this.detenerCamara();
    // Cierra la sala, detiene las pistas locales y retira los listeners.
    void this.desconectarLiveKit();
  }

  // ---- Carga principal ----------------------------------------------------
  private cargarTodo(id: string): void {
    this.detenerPoll();
    this.detenerPresencia(false);
    this.transmisionId = id;
    this.resetDiag();
    this.transmision.set(null);
    this.anfitrion.set(null);
    this.anfitrionAviso.set(null);
    this.mensajes.set([]);
    this.chatError.set(null);
    // Si una carga anterior quedó en vuelo (p. ej. se cambió de transmisión
    // mientras llegaba la respuesta), la bandera debe soltarse aquí. Si no,
    // `cargarMensajes` la vería activa, saldría por la guarda y el chat se
    // quedaría atascado en "Cargando chat…" de forma permanente.
    this.chatCargando.set(false);
    this.likes.set(false);
    this.likesTotal.set(0);
    this.likesAutores.set([]);
    this.espectadoresActuales.set(0);
    this.espectadoresTotales.set(0);
    this.siguiendo.set(false);
    this.esPropietario.set(false);
    this.error.set(null);
    this.noDisponible.set(false);
    this.finalizada.set(false);
    this.presenciaError.set(null);
    this.avisoSesion.set(null);
    this.presenciaFallos = 0;
    this.estadoConsultando = false;
    this.productosPromocionados.set([]);
    this.seleccionProductos.set([]);
    this.catalogoPropio.set([]);
    this.selectorProductosVisible = false;
    // Al cambiar de transmisión no debe quedar ninguna captura ni latido previos.
    this.detenerCamara();
    void this.desconectarLiveKit();

    if (!id) {
      this.error.set('No se indicó ninguna transmisión.');
      return;
    }

    this.loading.set(true);
    this.transmisiones.getById(id).subscribe({
      next: (t) => {
        this.transmision.set(t);
        this.espectadoresActuales.set(t.espectadores_actuales ?? 0);
        this.espectadoresTotales.set(t.espectadores_totales ?? 0);
        this.likesTotal.set(t.reacciones_total ?? 0);
        this.likesAutores.set(t.reacciones_autores ?? []);
        this.loading.set(false);
        this.cargarAnfitrion(id);
        this.cargarRecomendados(id);
        this.cargarProductos(id);

        // El propietario puede abrir una transmisión ya finalizada desde su
        // panel: se muestra el cierre sin montar cámara, presencia ni sondeo.
        if (t.estado === 'finalizada') {
          this.marcarFinalizada();
          return;
        }

        // El sondeo del estado se activa para cualquier espectador (también sin
        // sesión) para que detecte el cierre del live.
        this.iniciarPoll(id);

        // Emisión en tiempo real: sólo con sesión (el backend exige
        // autenticación para emitir el token) y si ya está en vivo.
        if (t.estado === 'en_vivo') this.sincronizarLiveKit();

        if (this.haySesion()) {
          // Las consultas "por usuario" se lanzan tras renovar el token si
          // hiciera falta, para no generar 401 en la primera tanda.
          void this.cargarDatosDeSesion(id);
        } else if (this.auth.isLoggedIn()) {
          // Hay usuario y token locales, pero la sesión ya no es utilizable: se
          // descartan las credenciales inservibles (si no, el guard de /login
          // seguiría dando al usuario por "logueado" y no podría volver a
          // entrar) y se informa sin lanzar las consultas "por usuario".
          this.auth.clearSession();
          this.avisoSesion.set(this.MSG_SESION_CADUCADA);
        }
      },
      error: (err: ErrorHttp) => {
        this.loading.set(false);
        if (err?.status === 404) {
          this.noDisponible.set(true);
          return;
        }
        this.error.set('No se pudo cargar la transmisión. Inténtalo más tarde.');
      }
    });
  }

  /**
   * Consultas "por usuario" de la página (chat, me gusta y seguimiento).
   *
   * Antes de lanzarlas se renueva el access_token si está caducado
   * (`ensureFreshToken`). Así la primera tanda no viaja con un token vencido y
   * el backend no responde 401, en lugar de depender del reintento del
   * interceptor (que aún así sigue cubriendo cualquier 401 puntual).
   */
  private async cargarDatosDeSesion(id: string): Promise<void> {
    const vigente = await this.auth.ensureFreshToken();
    // La ruta pudo cambiar mientras se renovaba el token: los datos de la
    // transmisión anterior ya no interesan.
    if (this.transmisionId !== id) return;

    if (!vigente) {
      // Sin token válido ni refresh_token utilizable: se avisa una vez y no se
      // encadenan peticiones que el backend rechazaría.
      this.marcarSesionCaducada();
      return;
    }

    this.cargarMensajes(id);
    this.cargarEstadoLike(id);
    // Favoritos de productos: se cargan los IDs para marcar los corazones.
    this.favoritos.cargarIds();
    // El seguimiento resuelve también la propiedad de la transmisión: de ahí
    // sale si corresponde registrar presencia (el anfitrión no cuenta).
    this.cargarEstadoSeguimiento(id);
  }

  private cargarAnfitrion(id: string): void {
    this.transmisiones.getAnfitrion(id).subscribe({
      next: (a) => this.anfitrion.set(a),
      error: (err: ErrorHttp) => {
        // La info del anfitrión es secundaria: si falla (p. ej. 503 por migración
        // pendiente), la página sigue funcionando y se avisa en la interfaz.
        console.warn('No se pudo cargar la información pública del anfitrión:', err);
        this.anfitrion.set(null);
        this.anfitrionAviso.set(
          err?.status === 503
            ? 'La información del anfitrión aún no está disponible.'
            : 'No se pudo cargar la información del anfitrión.'
        );
      }
    });
  }

  private cargarRecomendados(id: string): void {
    this.transmisiones.getAll().subscribe({
      next: (lista) => {
        this.recomendados.set(
          lista
            .filter((t) => t.id !== id)
            .slice(0, 4)
            .map((t) => ({
              id: t.id,
              titulo: t.titulo?.trim() || 'Sin título',
              categoria: t.categoria?.nombre?.trim() || '',
              espectadores: t.espectadores_actuales ?? 0
            }))
        );
      },
      error: (err) => {
        console.warn('No se pudieron cargar las transmisiones recomendadas:', err);
        this.recomendados.set([]);
      }
    });
  }

  // ---- Chat ---------------------------------------------------------------
  private cargarMensajes(id: string): void {
    if (this.chatCargando()) return;
    this.chatCargando.set(true);
    this.chat.listar(id).subscribe({
      next: (ms) => {
        this.mensajes.set(ms);
        this.chatError.set(null);
        this.chatCargando.set(false);
      },
      error: (err: ErrorHttp) => {
        this.chatError.set(this.mensajeError(err, 'No se pudo cargar el chat.'));
        this.chatCargando.set(false);
      }
    });
  }

  enviarMensaje(): void {
    if (this.enviando()) return;
    if (!this.haySesion()) {
      this.toast.err('Inicia sesión para enviar mensajes.');
      return;
    }
    const texto = this.nuevoMensaje.trim();
    if (!texto) return;
    if (texto.length > this.MAX_MENSAJE) {
      this.toast.err(`El mensaje no puede superar los ${this.MAX_MENSAJE} caracteres.`);
      return;
    }

    this.enviando.set(true);
    this.chat.enviar(this.transmisionId, texto).subscribe({
      next: () => {
        this.enviando.set(false);
        this.nuevoMensaje = '';
        this.cargarMensajes(this.transmisionId);
      },
      error: (err: ErrorHttp) => {
        this.enviando.set(false);
        this.toast.err(this.mensajeError(err, 'No se pudo enviar el mensaje.'));
      }
    });
  }

  // ---- Me gusta -----------------------------------------------------------
  private cargarEstadoLike(id: string): void {
    this.reacciones.meGusta(id).subscribe({
      next: (v) => this.likes.set(v),
      error: (err: ErrorHttp) => {
        // Estado neutro: no se sabe si el usuario reaccionó.
        this.likes.set(false);
        if (this.esErrorDeSesion(err)) {
          this.marcarSesionCaducada();
          return;
        }
        console.warn('No se pudo consultar el me gusta:', err?.status);
      }
    });
  }

  toggleLike(): void {
    if (this.likeProcesando()) return;
    if (!this.haySesion()) {
      this.toast.err('Inicia sesión para reaccionar.');
      return;
    }
    this.likeProcesando.set(true);
    const operacion = this.likes()
      ? this.reacciones.quitarMeGusta(this.transmisionId)
      : this.reacciones.darMeGusta(this.transmisionId);

    operacion.subscribe({
      next: (resumen: ResumenReacciones) => {
        this.likes.set(resumen.me_gusta);
        this.likesTotal.set(resumen.total);
        this.likesAutores.set(resumen.autores);
        this.likeProcesando.set(false);
      },
      error: (err: ErrorHttp) => {
        this.likeProcesando.set(false);
        this.toast.err(this.mensajeError(err, 'No se pudo actualizar el me gusta.'));
      }
    });
  }

  // ---- Seguimiento del anfitrión -----------------------------------------
  private cargarEstadoSeguimiento(id: string): void {
    this.seguimientos.estadoDeTransmision(id).subscribe({
      next: ({ siguiendo, esPropietario }) => {
        this.siguiendo.set(siguiendo);
        this.esPropietario.set(esPropietario);
        // Sólo se registra presencia quien NO es el anfitrión de la emisión.
        if (!esPropietario) {
          this.iniciarPresencia(id);
        } else {
          // El anfitrión necesita su catálogo (productos a promocionar) y la
          // lista de dispositivos disponibles para sus controles de emisión.
          this.cargarCatalogoPropio();
          void this.cargarDispositivos();
        }
      },
      error: (err: ErrorHttp) => {
        // Estado neutro: sin este dato no se conoce el seguimiento ni la propiedad.
        this.siguiendo.set(false);
        this.esPropietario.set(false);
        // Un 401/403 indica sesión inválida: pedir la presencia también fallaría
        // (otro 401) y llenaría la consola de errores. Sólo se pide la presencia
        // ante fallos de otro tipo (p. ej. la vista aún no disponible).
        if (this.esErrorDeSesion(err)) {
          this.marcarSesionCaducada();
          return;
        }
        console.warn('No se pudo consultar el seguimiento:', err?.status);
        // Sin este dato no se puede saber si la transmisión es propia: se pide
        // la presencia igualmente y el backend excluye al anfitrión.
        this.iniciarPresencia(id);
      }
    });
  }

  toggleSub(): void {
    if (this.seguirProcesando() || this.esPropietario()) return;
    if (!this.haySesion()) {
      this.toast.err('Inicia sesión para seguir al anfitrión.');
      return;
    }
    this.seguirProcesando.set(true);
    const operacion = this.siguiendo()
      ? this.seguimientos.dejarDeSeguirTransmision(this.transmisionId)
      : this.seguimientos.seguirTransmision(this.transmisionId);

    operacion.subscribe({
      next: (v) => {
        this.siguiendo.set(v);
        this.seguirProcesando.set(false);
      },
      error: (err: ErrorHttp) => {
        this.seguirProcesando.set(false);
        this.toast.err(this.mensajeError(err, 'No se pudo actualizar el seguimiento.'));
      }
    });
  }

  // ---- Favoritos de productos (lista de deseos) ---------------------------
  /** ¿El producto promocionado está guardado en favoritos por el usuario? */
  esFavorito(productoId: string): boolean {
    return this.favoritos.ids().has(productoId);
  }

  /** ¿Hay una operación de favorito en curso para ese producto? */
  favoritoProcesando(productoId: string): boolean {
    return this.favoritosEnProceso().has(productoId);
  }

  /** Alterna (guarda/quita) un producto promocionado en favoritos. */
  toggleFavorito(productoId: string): void {
    if (!productoId || this.favoritoProcesando(productoId)) return;
    if (!this.haySesion()) {
      this.toast.err('Inicia sesión para guardar favoritos.');
      return;
    }
    const yaEs = this.esFavorito(productoId);
    this.marcarFavoritoEnProceso(productoId, true);
    const operacion = yaEs ? this.favoritos.quitar(productoId) : this.favoritos.agregar(productoId);

    operacion.subscribe({
      next: () => {
        this.marcarFavoritoEnProceso(productoId, false);
        this.toast.ok(yaEs ? 'Quitado de favoritos' : 'Guardado en favoritos');
      },
      error: (err: ErrorHttp) => {
        this.marcarFavoritoEnProceso(productoId, false);
        this.toast.err(this.mensajeError(err, 'No se pudieron actualizar los favoritos.'));
      }
    });
  }

  private marcarFavoritoEnProceso(productoId: string, enProceso: boolean): void {
    this.favoritosEnProceso.update((s) => {
      const next = new Set(s);
      if (enProceso) next.add(productoId);
      else next.delete(productoId);
      return next;
    });
  }

  // ---- Productos promocionados (Live Commerce) ----------------------------

  /** Carga los productos promocionados de la transmisión (público si está en vivo). */
  private cargarProductos(id: string): void {
    this.transmisiones.getProductosTransmision(id).subscribe({
      next: (lista) => {
        if (this.transmisionId !== id) return;
        this.productosPromocionados.set(lista);
        // La selección del anfitrión parte de lo ya guardado.
        this.seleccionProductos.set(lista.map((p) => p.producto_id));
      },
      error: (err: ErrorHttp) => {
        // 503 = la migración de esta tabla aún no está aplicada: no rompe el live.
        if (err?.status !== 503) {
          console.warn('No se pudieron cargar los productos promocionados:', err?.status);
        }
        this.productosPromocionados.set([]);
      }
    });
  }

  /** Catálogo propio del anfitrión (sólo sus productos) para elegir qué promocionar. */
  private cargarCatalogoPropio(): void {
    const usuarioId = this.auth.currentUser()?.id;
    if (!usuarioId || this.catalogoCargando()) return;

    this.catalogoCargando.set(true);
    this.productosService.getProductos({ vendedorId: usuarioId }).subscribe({
      next: (res) => {
        this.catalogoPropio.set(res.data ?? []);
        this.catalogoCargando.set(false);
      },
      error: (err: ErrorHttp) => {
        console.warn('No se pudo cargar el catálogo propio:', err?.status);
        this.catalogoPropio.set([]);
        this.catalogoCargando.set(false);
      }
    });
  }

  toggleSelectorProductos(): void {
    this.selectorProductosVisible = !this.selectorProductosVisible;
    if (this.selectorProductosVisible && this.catalogoPropio().length === 0) {
      this.cargarCatalogoPropio();
    }
  }

  estaSeleccionado(productoId: string): boolean {
  return this.seleccionProductos().includes(productoId);
}

  alternarProductoSeleccionado(productoId: string): void {
  this.seleccionProductos.update((ids) =>
    ids.includes(productoId)
      ? ids.filter((x) => x !== productoId)
      : [...ids, productoId]
  );
}

  /** Guarda la selección de productos promocionados (sólo el anfitrión). */
  guardarProductos(): void {
    if (this.productosGuardando() || !this.esAnfitrion) return;

    this.productosGuardando.set(true);
    this.transmisiones
      .guardarProductosTransmision(this.transmisionId, this.seleccionProductos())
      .subscribe({
        next: () => {
          this.productosGuardando.set(false);
          this.selectorProductosVisible = false;
          this.toast.ok('Productos promocionados actualizados');
          this.cargarProductos(this.transmisionId);
        },
        error: (err: ErrorHttp) => {
          this.productosGuardando.set(false);
          this.toast.err(this.mensajeError(err, 'No se pudieron guardar los productos.'));
        }
      });
  }

  /** Producto que se destaca en la escena para el espectador. */
  get productoDestacado(): ProductoPromocionado | null {
    return this.productosPromocionados()[0] ?? null;
  }

  // ---- Dispositivos de entrada (cámara / micrófono) -----------------------

  /**
   * Enumera los dispositivos disponibles. Las etiquetas sólo aparecen tras
   * conceder permiso de cámara/micrófono, así que puede llamarse sin problemas
   * antes: devolverá la lista (posiblemente sin nombres) si el navegador lo permite.
   */
  async cargarDispositivos(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const video = devices.filter((d) => d.kind === 'videoinput');
      const audio = devices.filter((d) => d.kind === 'audioinput');
      this.dispositivosVideo.set(video);
      this.dispositivosAudio.set(audio);

      const videoId = this.dispositivoVideoId();
      if (!videoId || !video.some((d) => d.deviceId === videoId)) {
        this.dispositivoVideoId.set(video[0]?.deviceId ?? '');
      }
      const audioId = this.dispositivoAudioId();
      if (!audioId || !audio.some((d) => d.deviceId === audioId)) {
        this.dispositivoAudioId.set(audio[0]?.deviceId ?? '');
      }
    } catch (err) {
      console.warn('No se pudieron enumerar los dispositivos:', err);
    }
  }

  /** Cambia la cámara activa (pista publicada en LiveKit o vista previa local). */
  async cambiarDispositivoVideo(deviceId: string): Promise<void> {
    this.dispositivoVideoId.set(deviceId);
    if (!deviceId) return;
    try {
      if (this.room) {
        await this.room.switchActiveDevice('videoinput', deviceId);
      } else if (this.mediaStream) {
        await this.reabrirVistaPrevia({ video: deviceId });
      }
    } catch (err) {
      console.warn('No se pudo cambiar la cámara:', err);
      this.camaraError.set('No se pudo cambiar de cámara.');
    }
  }

  /** Cambia el micrófono activo (pista publicada en LiveKit o vista previa local). */
  async cambiarDispositivoAudio(deviceId: string): Promise<void> {
    this.dispositivoAudioId.set(deviceId);
    if (!deviceId) return;
    try {
      if (this.room) {
        await this.room.switchActiveDevice('audioinput', deviceId);
      } else if (this.mediaStream) {
        await this.reabrirVistaPrevia({ audio: deviceId });
      }
    } catch (err) {
      console.warn('No se pudo cambiar el micrófono:', err);
      this.camaraError.set('No se pudo cambiar de micrófono.');
    }
  }

  /** Reabre getUserMedia con el dispositivo indicado (vista previa local). */
  private async reabrirVistaPrevia(dispositivo: { video?: string; audio?: string }): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) return;
    const video: boolean | MediaTrackConstraints = dispositivo.video
      ? { deviceId: { exact: dispositivo.video } }
      : true;
    const audio: boolean | MediaTrackConstraints = dispositivo.audio
      ? { deviceId: { exact: dispositivo.audio } }
      : true;
    const stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    this.mediaStream?.getTracks().forEach((t) => t.stop());
    this.mediaStream = stream;
    this.asignarVideo(stream);
  }

  // ---- Sesión no utilizable ----------------------------------------------
  /** ¿El fallo corresponde a una sesión inválida (token caducado o sin permisos)? */
  private esErrorDeSesion(err: ErrorHttp): boolean {
    return err?.status === 401 || err?.status === 403;
  }

  /**
   * La sesión local ya no sirve: se avisa una vez en la interfaz y se detiene
   * el heartbeat. No se reintenta ni se encadenan más peticiones autenticadas.
   */
  private marcarSesionCaducada(): void {
    this.avisoSesion.set(this.MSG_SESION_CADUCADA);
    this.detenerPresencia(false);
  }

  // ---- Espectadores (heartbeat real) --------------------------------------
  private iniciarPresencia(id: string): void {
    // El anfitrión no es espectador de su propia emisión (el backend lo excluye
    // igualmente): sin sesión o siendo dueño no se manda ningún latido.
    if (!this.haySesion() || this.esPropietario() || this.finalizada()) return;

    this.detenerPresencia(false);
    this.presenciaFallos = 0;
    this.presenciaError.set(null);
    this.presenciaIniciada = true;
    this.enviarLatido(id);
    this.presenciaId = setInterval(() => this.enviarLatido(id), this.PRESENCIA_MS);
  }

  private enviarLatido(id: string): void {
    this.transmisiones.entrarPresencia(id).subscribe({
      next: ({ actuales, totales }) => {
        this.presenciaFallos = 0;
        this.espectadoresActuales.set(actuales);
        this.espectadoresTotales.set(totales);
      },
      error: (err: ErrorHttp) => this.manejarFalloPresencia(err)
    });
  }

  /**
   * Reintento acotado del heartbeat: los errores definitivos (sesión, permisos,
   * transmisión finalizada) detienen el latido de inmediato; los transitorios
   * se reintentan como máximo `PRESENCIA_MAX_FALLOS` veces (una por intervalo).
   */
  private manejarFalloPresencia(err: ErrorHttp): void {
    console.warn('No se pudo registrar la presencia:', err?.status);

    if (err?.status === 401 || err?.status === 403 || err?.status === 409) {
      this.detenerPresencia(false);
      this.presenciaError.set(
        err.status === 401
          ? 'Tu sesión ha caducado: vuelve a iniciar sesión para contarte como espectador.'
          : 'No se pudo registrar tu presencia en la transmisión.'
      );
      return;
    }

    this.presenciaFallos += 1;
    if (this.presenciaFallos >= this.PRESENCIA_MAX_FALLOS) {
      this.detenerPresencia(false);
      this.presenciaError.set(
        'No se pudo mantener el contador de espectadores. El live sigue funcionando.'
      );
    }
  }

  /** Detiene el heartbeat. Si `avisarSalida` es true, marca la salida (deja de contar). */
  private detenerPresencia(avisarSalida: boolean): void {
    if (this.presenciaId !== null) {
      clearInterval(this.presenciaId);
      this.presenciaId = null;
    }
    if (avisarSalida && this.presenciaIniciada && this.transmisionId && this.haySesion()) {
      this.transmisiones.salirPresencia(this.transmisionId).subscribe({
        error: () => undefined
      });
    }
    this.presenciaIniciada = false;
  }

  // ---- Anfitrión: su propia emisión ---------------------------------------
  get esAnfitrion(): boolean {
    return this.esPropietario();
  }

  get enVivo(): boolean {
    return this.transmision()?.estado === 'en_vivo';
  }

  /**
   * Inicia la emisión. El ORDEN importa: primero se entra a la sala de LiveKit y
   * se publica cámara/micrófono y SÓLO después se marca la transmisión como
   * `en_vivo`. Así una transmisión "EN VIVO" siempre tiene un anfitrión
   * publicando y ningún comprador se queda viendo "Esperando a que el anfitrión
   * publique su video…".
   */
  async iniciarTransmision(): Promise<void> {
    if (this.accionando()) return;
    this.accionando.set(true);
    try {
      if (!(await this.publicarAntesDeEmitir())) {
        this.toast.err(
          this.livekitError() ??
            this.camaraError() ??
            'No se pudo iniciar la emisión: revisa la cámara y el micrófono e inténtalo de nuevo.'
        );
        return;
      }
      await firstValueFrom(this.transmisiones.iniciar(this.transmisionId));
      this.toast.ok('Transmisión en vivo');
      this.recargarTransmision();
    } catch (err) {
      this.toast.err(this.mensajeError(err as ErrorHttp, 'No se pudo iniciar la transmisión.'));
    } finally {
      this.accionando.set(false);
    }
  }

  /**
   * Entra a la sala (si no estaba dentro) y publica la cámara del anfitrión.
   * Devuelve `false` si no se consiguió publicar video: en ese caso la
   * transmisión NO debe marcarse EN VIVO, para no presentar como funcional una
   * emisión sin video. El backend concede el rol 'anfitrion' al propietario
   * aunque la transmisión todavía esté en estado `programada`.
   */
  private async publicarAntesDeEmitir(): Promise<boolean> {
    if (!this.room) await this.conectarLiveKit();
    const room = this.room;
    if (!room || this.rolLiveKit() !== 'anfitrion') return false;

    if (!room.localParticipant.isCameraEnabled) {
      try {
        const pub = await room.localParticipant.setCameraEnabled(true);
        if (this.room === room) this.pistaVideoLocal.set(pub?.videoTrack ?? null);
      } catch (err) {
        this.camaraError.set(this.mensajeCamara(err));
        return false;
      }
    }
    if (!room.localParticipant.isMicrophoneEnabled) {
      // El audio no bloquea la emisión: el video ya está publicado.
      try {
        await room.localParticipant.setMicrophoneEnabled(true);
      } catch (err) {
        this.camaraError.set(this.mensajeCamara(err));
      }
    }
    this.actualizarEstadoLocal(room);
    return room.localParticipant.isCameraEnabled;
  }

  finalizarTransmision(): void {
    if (this.accionando()) return;
    this.accionando.set(true);
    this.transmisiones.finalizar(this.transmisionId).subscribe({
      next: () => {
        this.accionando.set(false);
        this.toast.ok('Transmisión finalizada');
        // El backend ya persistió 'finalizada': aquí se liberan cámara,
        // micrófono, presencia y sondeo de inmediato.
        this.marcarFinalizada();
      },
      error: (err: ErrorHttp) => {
        this.accionando.set(false);
        this.toast.err(this.mensajeError(err, 'No se pudo finalizar la transmisión.'));
      }
    });
  }

  /** Cancela la transmisión (programada o en vivo). Sólo el anfitrión. */
  cancelarTransmision(): void {
    if (this.accionando() || !this.esAnfitrion) return;
    this.accionando.set(true);
    this.transmisiones.cancelar(this.transmisionId).subscribe({
      next: () => {
        this.accionando.set(false);
        this.toast.ok('Transmisión cancelada');
        // El backend ya persistió 'cancelada' y cerró la sala de LiveKit.
        this.marcarFinalizada('cancelada');
      },
      error: (err: ErrorHttp) => {
        this.accionando.set(false);
        this.toast.err(this.mensajeError(err, 'No se pudo cancelar la transmisión.'));
      }
    });
  }

  /**
   * Cierre local del live (lo detecta el anfitrión al finalizar/cancelar o el
   * espectador al comprobar que la transmisión ya no está en vivo). Detiene
   * captura, heartbeat y sondeo, y libera los recursos multimedia.
   */
  private marcarFinalizada(estado: 'finalizada' | 'cancelada' = 'finalizada'): void {
    if (this.finalizada()) return;
    this.finalizada.set(true);
    this.detenerPoll();
    this.detenerPresencia(true);
    this.detenerCamara();
    // Se deja de publicar y se desconecta la sala: el backend ya no emite
    // tokens para esta transmisión y no hay reconexión posible.
    void this.desconectarLiveKit();
    this.transmision.update((t) => (t ? { ...t, estado } : t));
  }

  private recargarTransmision(): void {
    this.transmisiones.getById(this.transmisionId).subscribe({
      next: (t) => {
        this.transmision.set(t);
        // Al pasar a `en_vivo` (el anfitrión acaba de iniciar) se entra a la sala.
        if (t.estado === 'en_vivo') this.sincronizarLiveKit();
      },
      error: (err: ErrorHttp) => console.warn('No se pudo refrescar la transmisión:', err?.status)
    });
  }

  /**
   * Cámara del anfitrión. Si está conectado a LiveKit, apaga/enciende la pista
   * publicada; si no, sólo se usa como vista previa LOCAL (getUserMedia), que
   * no se emite a Internet.
   */
  async toggleCamara(): Promise<void> {
    if (this.room) {
      await this.alternarCamaraLiveKit(this.room);
      return;
    }
    if (this.camaraIniciando) return;
    if (this.camaraActiva()) {
      this.detenerCamara();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      this.camaraError.set('Este navegador no permite acceder a la cámara.');
      return;
    }

    this.camaraIniciando = true;
    this.camaraError.set(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });

      // El live pudo finalizar mientras el navegador pedía el permiso: si es el
      // caso, no se deja la cámara encendida.
      if (this.finalizada()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.mediaStream = stream;
      this.camaraActiva.set(true);
      this.asignarVideo(stream);
      // Ya hay permiso: los dispositivos ahora traen etiqueta.
      void this.cargarDispositivos();
    } catch (err) {
      this.camaraError.set(this.mensajeCamara(err));
    } finally {
      this.camaraIniciando = false;
    }
  }

  /** Mensaje entendible según el motivo real del fallo de getUserMedia. */
  private mensajeCamara(err: unknown): string {
    switch ((err as { name?: string })?.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'Permiso de cámara o micrófono denegado. Habilítalo en el navegador para usar la vista previa.';
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'No se encontró ninguna cámara o micrófono disponibles en este dispositivo.';
      case 'NotReadableError':
        return 'La cámara o el micrófono están siendo usados por otra aplicación.';
      default:
        return 'No se pudo acceder a la cámara o al micrófono.';
    }
  }

  // El <video> se renderiza con @if; se asigna en el ciclo siguiente.
  private asignarVideo(stream: MediaStream): void {
    if (this.camaraTimer !== null) clearTimeout(this.camaraTimer);
    this.camaraTimer = setTimeout(() => {
      this.camaraTimer = null;
      const el = this.videoLocalRef()?.nativeElement;
      if (!el) return;
      el.srcObject = stream;
      void el.play().catch(() => undefined);
    }, 0);
  }

  /** Apaga la captura: corta las pistas (LED) y suelta el <video> sin demora. */
  private detenerCamara(): void {
    if (this.camaraTimer !== null) {
      clearTimeout(this.camaraTimer);
      this.camaraTimer = null;
    }

    const stream = this.mediaStream;
    this.mediaStream = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());

    // Si hay una pista publicada en LiveKit, el elemento la conserva.
    const el = this.videoLocalRef()?.nativeElement;
    if (el && !this.pistaVideoLocal()) {
      el.pause();
      el.srcObject = null;
    }

    this.camaraActiva.set(false);
  }

  // ---- Emisión en tiempo real (LiveKit) -----------------------------------

  /**
   * Entra a la sala de LiveKit cuando hay sesión utilizable y la transmisión
   * está en vivo. No reintenta tras un fallo (para eso está el botón de la
   * interfaz): así el sondeo no repite peticiones de token innecesarias.
   */
  private sincronizarLiveKit(): void {
    if (this.room || this.conectandoLiveKit) return;
    if (this.livekitEstado() !== 'inactivo') return;
    if (this.finalizada() || !this.haySesion() || !this.enVivo) return;
    void this.conectarLiveKit();
  }

  /** Reintento manual de la conexión (botón de la interfaz). */
  reintentarLiveKit(): void {
    if (this.room || this.conectandoLiveKit) return;
    // Un reintento manual cancela cualquier recuperación pendiente y reinicia
    // el contador de retroceso: arranca el proceso desde cero.
    this.cancelarRecuperacion();
    this.reconexionIntentos = 0;
    this.livekitEstado.set('inactivo');
    this.livekitError.set(null);
    this.sincronizarLiveKit();
  }

  /**
   * Pide el token al backend (que decide el rol), se conecta a la sala y, si es
   * el anfitrión, publica cámara y micrófono. Un espectador nunca publica: el
   * token del backend no le concede ese permiso.
   */
  private async conectarLiveKit(esRecuperacion = false): Promise<void> {
    const id = this.transmisionId;
    this.conectandoLiveKit = true;
    this.livekitEstado.set(esRecuperacion ? 'recuperando' : 'conectando');
    if (!esRecuperacion) this.livekitError.set(null);
    let room: Room | null = null;
    let limpiar: () => void = () => undefined;

    try {
      // El backend exige un Bearer válido para emitir el token de sala: se
      // renueva antes si está caducado, para no provocar un 401 innecesario.
      if (!(await this.auth.ensureFreshToken())) {
        if (this.transmisionId === id) {
          this.livekitError.set(this.mensajeLiveKit({ status: 401 }));
          this.livekitEstado.set('error');
        }
        return;
      }

      const datos: TokenLiveKit = await firstValueFrom(
        this.transmisiones.obtenerTokenLiveKit(id)
      );

      // La ruta pudo cambiar o el live pudo cerrarse mientras se pedía el token.
      if (this.transmisionId !== id || this.finalizada() || !this.haySesion()) return;

      room = new Room({
        // Adapta la calidad suscrita al tamaño real del <video> y a la red.
        adaptiveStream: true,
        // Pausa las capas de video que nadie está consumiendo (ahorra CPU/ancho).
        dynacast: true,
        // Procesado de audio razonable para voz en vivo.
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        // `balanced`: prioriza fluidez y calidad según la conexión, sin forzar
        // siempre resolución máxima ni siempre framerate (evita cortes en redes
        // lentas y no castiga la calidad en redes buenas).
        publishDefaults: { degradationPreference: 'balanced' }
      });
      limpiar = this.registrarEventosSala(room);
      await room.connect(datos.url, datos.token);

      if (this.transmisionId !== id || this.finalizada()) {
        limpiar();
        await room.disconnect(true);
        return;
      }

      this.room = room;
      this.limpiarEventosSala = limpiar;
      this.rolLiveKit.set(datos.rol);
      this.livekitEstado.set('conectado');
      // Conexión lograda: se cancelan los reintentos pendientes y se reinicia el
      // contador de retroceso (una recuperación previa ya no aplica).
      this.cancelarRecuperacion();
      this.reconexionIntentos = 0;
      this.diag.conectadoMs = performance.now();
      this.registrarDiag('conectado a la sala', {
        rol: datos.rol,
        desdeIngresoMs: Math.round(this.diag.conectadoMs - this.diag.ingresoMs)
      });
      this.audioBloqueado.set(!room.canPlaybackAudio);
      // El anfitrión puede estar publicando YA (el espectador entra en una
      // emisión en curso): se sincronizan las pistas realmente suscritas para no
      // depender de que llegue un `TrackSubscribed` concreto.
      this.reconciliarPistasRemotas(room);

      if (datos.rol === 'anfitrion') await this.publicarComoAnfitrion(room);
    } catch (err) {
      if (room) {
        limpiar();
        try {
          await room.disconnect(true);
        } catch {
          /* la sala ya estaba cerrada */
        }
      }
      if (this.transmisionId !== id) return;
      // Un fallo transitorio (red, ICE, timeout) no es definitivo: tanto en la
      // conexión inicial como en una recuperación se entra al flujo de
      // retroceso acotado, en lugar de mostrar un error y un botón manual que el
      // espectador tendría que pulsar. Sólo corta un fallo permanente (sesión,
      // permisos, configuración del servidor o emisión cerrada).
      if (
        !this.esFalloPermanente(err) &&
        !this.finalizada() &&
        this.haySesion() &&
        this.enVivo
      ) {
        this.livekitError.set(null);
        this.livekitEstado.set('recuperando');
        this.registrarDiag('conexión fallida; iniciando recuperación', {
          motivo: this.mensajeLiveKit(err)
        });
        this.programarIntentoRecuperacion();
      } else {
        this.livekitError.set(this.mensajeLiveKit(err));
        this.livekitEstado.set('error');
      }
    } finally {
      this.conectandoLiveKit = false;
    }
  }

  /**
   * Registra los eventos de la sala una sola vez por conexión y devuelve la
   * función que los retira.
   */
  private registrarEventosSala(room: Room): () => void {
    // Cualquier alta/baja de pista o participante se resuelve RELEYENDO el
    // estado real de la sala (fuente de verdad única). Así el <video> del
    // espectador refleja siempre lo que el anfitrión publica, aunque un evento
    // llegue tarde, se pierda o su orden no sea el esperado.
    const alCambiarPistas = (): void => this.reconciliarPistasRemotas(room);

    const alDesconectar = (motivo?: DisconnectReason): void => {
      // Sólo interesa la desconexión NO provocada por nosotros: al cerrar la
      // sala se anula `this.room` antes de desconectar, así que este caso se
      // descarta aquí. Tampoco se recupera si el live ya finalizó.
      if (this.room !== room || this.finalizada()) return;
      this.diag.motivoDesconexion = String(motivo ?? 'desconocido');
      this.diag.reconexiones += 1;
      this.limpiarPistasRemotas();
      // No se muestra error ni botón manual: se inicia la recuperación
      // automática (con estado visible y sin bucles infinitos).
      this.iniciarRecuperacion(room);
    };

    const alReconectar = (): void => this.livekitEstado.set('reconectando');
    const alReconectado = (): void => {
      // LiveKit recuperó por su cuenta: se cancela cualquier recuperación
      // pendiente iniciada por la app y se vuelve a 'conectado'.
      this.cancelarRecuperacion();
      this.reconexionIntentos = 0;
      this.livekitEstado.set('conectado');
      // Tras una reconexión LiveKit vuelve a suscribir: se relee el estado real.
      this.reconciliarPistasRemotas(room);
    };
    const alAudio = (): void => this.audioBloqueado.set(!room.canPlaybackAudio);
    const alTrackLocal = (): void => this.actualizarEstadoLocal(room);
    // Mute/desmute de una pista: llega tanto para el participante local como
    // para los remotos. Si es la cámara del anfitrión se refleja para que el
    // espectador vea su avatar en lugar de un fotograma congelado. NO se
    // reenganchan pistas: sólo se actualiza el estado (sin parpadeos).
    const alMute = (publicacion: TrackPublication, participante: Participant): void => {
      this.actualizarEstadoLocal(room);
      if (participante.identity === room.localParticipant.identity) return;
      if (publicacion.source === Track.Source.Camera) {
        this.camaraRemotaApagada.set(publicacion.isMuted);
      }
    };

    room.on(RoomEvent.TrackSubscribed, alCambiarPistas);
    room.on(RoomEvent.TrackUnsubscribed, alCambiarPistas);
    room.on(RoomEvent.TrackPublished, alCambiarPistas);
    room.on(RoomEvent.TrackUnpublished, alCambiarPistas);
    room.on(RoomEvent.ParticipantConnected, alCambiarPistas);
    room.on(RoomEvent.ParticipantDisconnected, alCambiarPistas);
    room.on(RoomEvent.Disconnected, alDesconectar);
    room.on(RoomEvent.Reconnecting, alReconectar);
    room.on(RoomEvent.Reconnected, alReconectado);
    room.on(RoomEvent.AudioPlaybackStatusChanged, alAudio);
    room.on(RoomEvent.TrackMuted, alMute);
    room.on(RoomEvent.TrackUnmuted, alMute);
    room.on(RoomEvent.LocalTrackUnpublished, alTrackLocal);

    return () => {
      room.off(RoomEvent.TrackSubscribed, alCambiarPistas);
      room.off(RoomEvent.TrackUnsubscribed, alCambiarPistas);
      room.off(RoomEvent.TrackPublished, alCambiarPistas);
      room.off(RoomEvent.TrackUnpublished, alCambiarPistas);
      room.off(RoomEvent.ParticipantConnected, alCambiarPistas);
      room.off(RoomEvent.ParticipantDisconnected, alCambiarPistas);
      room.off(RoomEvent.Disconnected, alDesconectar);
      room.off(RoomEvent.Reconnecting, alReconectar);
      room.off(RoomEvent.Reconnected, alReconectado);
      room.off(RoomEvent.AudioPlaybackStatusChanged, alAudio);
      room.off(RoomEvent.TrackMuted, alMute);
      room.off(RoomEvent.TrackUnmuted, alMute);
      room.off(RoomEvent.LocalTrackUnpublished, alTrackLocal);
    };
  }

  /**
   * Reconstruye `pistasRemotas` y `pistaPantallaRemota` a partir de las pistas
   * que la sala tiene REALMENTE suscritas (publicaciones con `track`). Es la
   * fuente de verdad: se llama al entrar a la sala, al cambiar cualquier pista o
   * participante y al reconectar, de modo que el espectador ve el video del
   * anfitrión en cuanto está disponible, sin refrescar la página.
   */
  private reconciliarPistasRemotas(room: Room): void {
    if (this.room !== null && this.room !== room) return;

    const normales: RemoteTrack[] = [];
    const pantallas: RemoteTrack[] = [];
    let camaraApagada = false;
    room.remoteParticipants.forEach((participante) => {
      participante.trackPublications.forEach((publicacion) => {
        const pista = publicacion.track;
        if (!pista) return; // no suscrita todavía (sin medio recibido)
        if (publicacion.source === Track.Source.ScreenShare) pantallas.push(pista);
        else normales.push(pista);
        // La cámara puede seguir publicada pero en mute (el anfitrión la apagó).
        if (publicacion.source === Track.Source.Camera) camaraApagada = publicacion.isMuted;
      });
    });

    // Fuera de la sala, las pistas retiradas ya no se enganchan a ningún <video>.
    for (const anterior of this.pistasRemotas()) {
      if (!normales.includes(anterior)) anterior.detach();
    }
    for (const anterior of [this.pistaPantallaRemota()]) {
      if (anterior && !pantallas.includes(anterior)) anterior.detach();
    }

    // Primera pista de video recibida: hito del diagnóstico del espectador.
    if (!this.diag.primeraPistaMs && normales.length > 0) {
      this.diag.primeraPistaMs = performance.now();
      this.registrarDiag('primera pista de video recibida', {
        desdeIngresoMs: Math.round(this.diag.primeraPistaMs - this.diag.ingresoMs)
      });
    }

    this.pistasRemotas.set(normales);
    this.pistaPantallaRemota.set(pantallas[0] ?? null);
    this.camaraRemotaApagada.set(camaraApagada);
  }

  /** Suelta las pistas remotas (desconexión o cambio de transmisión). */
  private limpiarPistasRemotas(): void {
    for (const pista of this.pistasRemotas()) pista.detach();
    this.pistaPantallaRemota()?.detach();
    this.pistasRemotas.set([]);
    this.pistaPantallaRemota.set(null);
    this.camaraRemotaApagada.set(false);
  }

  /**
   * Publica audio y video del anfitrión. La vista previa local (getUserMedia)
   * se detiene porque deja de aportar: la cámara ya se envía por LiveKit.
   */
  private async publicarComoAnfitrion(room: Room): Promise<void> {
    this.detenerCamara();
    if (!navigator.mediaDevices?.getUserMedia) {
      this.camaraError.set('Este navegador no permite acceder a la cámara o el micrófono.');
      return;
    }
    try {
      // Ambas llamadas piden permisos al navegador y publican las pistas.
      const pubVideo = await room.localParticipant.setCameraEnabled(true);
      const pubAudio = await room.localParticipant.setMicrophoneEnabled(true);
      if (this.room !== room) return;
      this.pistaVideoLocal.set(pubVideo?.videoTrack ?? null);
      this.micActivo.set(!!pubAudio);
    } catch (err) {
      this.camaraError.set(this.mensajeCamara(err));
    } finally {
      if (this.room === room) this.actualizarEstadoLocal(room);
      // Con el permiso ya concedido, las etiquetas de los dispositivos pasan a
      // estar disponibles: se refresca la lista para el selector.
      void this.cargarDispositivos();
    }
  }

  /** Apaga/enciende la cámara publicada en la sala. */
  private async alternarCamaraLiveKit(room: Room): Promise<void> {
    if (this.camaraIniciando) return;
    this.camaraIniciando = true;
    this.camaraError.set(null);
    const activar = !room.localParticipant.isCameraEnabled;
    try {
      if (activar) {
        const pub = await room.localParticipant.setCameraEnabled(true);
        if (this.room === room) this.pistaVideoLocal.set(pub?.videoTrack ?? null);
      } else {
        await room.localParticipant.setCameraEnabled(false);
        if (this.room === room) this.pistaVideoLocal.set(null);
      }
    } catch (err) {
      this.camaraError.set(this.mensajeCamara(err));
    } finally {
      this.actualizarEstadoLocal(room);
      this.camaraIniciando = false;
    }
  }

  /** Silencia o activa el micrófono del anfitrión en la sala. */
  async toggleMicrofono(): Promise<void> {
    const room = this.room;
    if (!room || this.camaraIniciando) return;
    this.camaraIniciando = true;
    this.camaraError.set(null);
    try {
      await room.localParticipant.setMicrophoneEnabled(
        !room.localParticipant.isMicrophoneEnabled
      );
    } catch (err) {
      this.camaraError.set(this.mensajeCamara(err));
    } finally {
      this.actualizarEstadoLocal(room);
      this.camaraIniciando = false;
    }
  }

  /**
   * Los navegadores exigen un gesto del usuario para reproducir audio: si el
   * autoplay se bloqueó, este botón lo desbloquea.
   */
  async activarAudio(): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      await room.startAudio();
    } catch {
      /* si el navegador lo sigue bloqueando, el aviso permanece visible */
    }
    this.audioBloqueado.set(!room.canPlaybackAudio);
  }

  /** Refleja en la interfaz el estado real de las pistas locales. */
  private actualizarEstadoLocal(room: Room): void {
    if (this.room !== room) return;
    this.camaraActiva.set(room.localParticipant.isCameraEnabled);
    this.micActivo.set(room.localParticipant.isMicrophoneEnabled);
    if (!this.camaraActiva()) this.pistaVideoLocal.set(null);

    // Pantalla compartida: si el navegador detiene la captura (botón "Detener
    // compartir" del propio navegador) la publicación desaparece y aquí se
    // refleja; la cámara sigue publicada y se vuelve a mostrar sola.
    const pubPantalla = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
    const pistaPantalla = pubPantalla?.track ?? null;
    if (this.pistaPantallaLocal() !== pistaPantalla) this.pistaPantallaLocal.set(pistaPantalla);
  }

  // ---- Compartir pantalla (anfitrión) --------------------------------------

  /** ¿El navegador permite capturar la pantalla? */
  puedeCompartirPantalla(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
  }

  /**
   * Activa o detiene el uso compartido de pantalla del anfitrión.
   * LiveKit publica una pista con `source = ScreenShare`; el backend ya concedió
   * al anfitrión `canPublish`, así que no se toca el token ni la sala. Al dejar
   * de compartir, la cámara (que nunca se dejó de publicar) vuelve a mostrarse.
   */
  async togglePantalla(): Promise<void> {
    const room = this.room;
    if (!room) return;
    if (room.localParticipant.isScreenShareEnabled) {
      await this.detenerPantalla(room);
      return;
    }
    if (!this.puedeCompartirPantalla()) {
      this.camaraError.set(
        'Este navegador no permite compartir pantalla. Usa una versión reciente de Chrome, Edge o Firefox.'
      );
      return;
    }
    if (this.camaraIniciando) return;

    this.camaraIniciando = true;
    this.camaraError.set(null);
    try {
      const pub = await room.localParticipant.setScreenShareEnabled(true);
      if (this.room === room) this.pistaPantallaLocal.set(pub?.track ?? null);
    } catch (err) {
      this.camaraError.set(this.mensajePantalla(err));
    } finally {
      this.actualizarEstadoLocal(room);
      this.camaraIniciando = false;
    }
  }

  /** Detiene la pantalla compartida y recupera la visualización de la cámara. */
  private async detenerPantalla(room: Room): Promise<void> {
    if (this.camaraIniciando) return;
    this.camaraIniciando = true;
    this.camaraError.set(null);
    try {
      await room.localParticipant.setScreenShareEnabled(false);
      if (this.room === room) this.pistaPantallaLocal.set(null);
    } catch (err) {
      this.camaraError.set(this.mensajePantalla(err));
    } finally {
      this.actualizarEstadoLocal(room);
      this.camaraIniciando = false;
    }
  }

  /** Mensaje entendible según el motivo real del fallo al compartir pantalla. */
  private mensajePantalla(err: unknown): string {
    switch ((err as { name?: string })?.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'Permiso para compartir pantalla denegado. Habilítalo en el navegador para mostrarla en el live.';
      case 'NotFoundError':
      case 'NotReadableError':
        return 'No se pudo leer la pantalla seleccionada. Inténtalo de nuevo.';
      case 'AbortError':
        return 'Se canceló la selección de pantalla.';
      case 'NotSupportedError':
        return 'Este navegador no permite compartir pantalla.';
      default:
        return 'No se pudo compartir la pantalla.';
    }
  }

  private mensajeLiveKit(err: unknown): string {
    const e = err as ErrorHttp | undefined;
    switch (e?.status) {
      case 401:
        return 'Tu sesión ha caducado: vuelve a iniciar sesión para ver la transmisión.';
      case 403:
        return 'No tienes permisos para entrar a esta transmisión.';
      case 404:
        return 'La transmisión ya no está disponible.';
      case 409:
        return 'La transmisión no está en vivo: la emisión en tiempo real se cerró.';
      case 503: {
        // El backend informa (sólo los nombres) de qué variables faltan.
        const base =
          e?.error?.error || 'La emisión en tiempo real no está disponible en el servidor.';
        const faltan = e?.error?.variablesFaltantes;
        return faltan && faltan.length > 0 ? `${base} (Faltan: ${faltan.join(', ')}.)` : base;
      }
      default:
        return e?.error?.error || 'No se pudo conectar con la emisión en tiempo real.';
    }
  }

  /**
   * Cierra la sala: retira los listeners, suelta los <video>, deja de publicar
   * y desconecta (deteniendo también las pistas locales).
   */
  private async desconectarLiveKit(): Promise<void> {
    // Un cierre deliberado (salir, finalizar, cambiar de transmisión) cancela
    // cualquier recuperación pendiente: no debe reconectar tras cerrarse.
    this.cancelarRecuperacion();
    this.reconexionIntentos = 0;
    const room = this.room;
    const limpiar = this.limpiarEventosSala;
    this.room = null;
    this.limpiarEventosSala = null;
    this.limpiarPistasRemotas();
    this.pistaVideoLocal.set(null);
    this.pistaPantallaLocal.set(null);
    this.audioBloqueado.set(false);
    this.micActivo.set(false);
    this.rolLiveKit.set(null);
    this.livekitEstado.set('inactivo');
    this.camaraActiva.set(false);
    if (limpiar) limpiar();
    if (!room) return;
    try {
      await room.disconnect(true);
    } catch {
      /* la sala ya estaba cerrada */
    }
  }

  // ---- Recuperación de conexión y diagnóstico -----------------------------

  /**
   * LiveKit agotó su propia reconexión (o el WebRTC cayó): se intenta una
   * recuperación controlada creando una sala nueva con un token nuevo. Está
   * acotada y usa retroceso para no convertirse en un bucle infinito.
   */
  private iniciarRecuperacion(roomAnterior: Room): void {
    // La sala muerta se desmonta antes de crear otra: nunca hay dos salas vivas
    // para el mismo participante.
    if (this.limpiarEventosSala) this.limpiarEventosSala();
    this.limpiarEventosSala = null;
    if (this.room === roomAnterior) this.room = null;
    try {
      void roomAnterior.disconnect(true);
    } catch {
      /* ya estaba cerrada */
    }

    // Sin sesión, sin emisión o con el live cerrado no hay nada que recuperar.
    if (this.finalizada() || !this.haySesion() || !this.enVivo) {
      this.livekitEstado.set('error');
      this.livekitError.set('Se perdió la conexión y la emisión ya no está disponible.');
      return;
    }

    this.livekitEstado.set('recuperando');
    this.livekitError.set(null);
    this.registrarDiag('desconexión detectada; iniciando recuperación', {
      motivo: this.diag.motivoDesconexion
    });
    this.programarIntentoRecuperacion();
  }

  /** Programa el siguiente intento con retroceso exponencial + variación aleatoria. */
  private programarIntentoRecuperacion(): void {
    if (this.reconexionTimer !== null) return;
    if (this.reconexionIntentos >= this.RECONEXION_MAX_INTENTOS) {
      // Se agotaron los intentos: aquí SÍ procede el botón manual.
      this.livekitEstado.set('error');
      this.livekitError.set(
        'No se pudo restablecer la conexión automáticamente. Pulsa "Reintentar conexión".'
      );
      this.registrarDiag('recuperación agotada', { intentos: this.reconexionIntentos });
      return;
    }
    const intento = this.reconexionIntentos++;
    const base = Math.min(this.RECONEXION_BASE_MS * 2 ** intento, this.RECONEXION_MAX_MS);
    // ±30 % de variación para evitar reconexiones sincronizadas.
    const jitter = base * 0.3 * (Math.random() * 2 - 1);
    const espera = Math.max(500, Math.round(base + jitter));
    this.reconexionTimer = setTimeout(() => {
      this.reconexionTimer = null;
      void this.ejecutarRecuperacion();
    }, espera);
  }

  private async ejecutarRecuperacion(): Promise<void> {
    const id = this.transmisionId;
    if (this.finalizada() || !this.haySesion() || !this.enVivo) return;
    if (this.room || this.conectandoLiveKit) return;
    await this.conectarLiveKit(true);
    // Si la ruta cambió mientras se recuperaba, no se reintenta sobre otra
    // transmisión.
    if (this.transmisionId !== id) return;
    // Si sigue en recuperación (fallo transitorio) se reintenta; si ya conectó
    // o falló de forma definitiva, se detiene.
    if (this.livekitEstado() === 'recuperando') this.programarIntentoRecuperacion();
  }

  private cancelarRecuperacion(): void {
    if (this.reconexionTimer !== null) {
      clearTimeout(this.reconexionTimer);
      this.reconexionTimer = null;
    }
  }

  /** ¿El fallo es definitivo (no tiene sentido reintentar)? */
  private esFalloPermanente(err: unknown): boolean {
    const status = (err as ErrorHttp | undefined)?.status;
    // 503 = el servidor no tiene credenciales de LiveKit: reintentar no lo
    // arregla hasta que se corrija el despliegue, así que se informa ya.
    return status === 401 || status === 403 || status === 404 || status === 409 || status === 503;
  }

  /** Reinicia las marcas de diagnóstico al entrar (o cambiar) a una transmisión. */
  private resetDiag(): void {
    this.diag = {
      ingresoMs: performance.now(),
      conectadoMs: 0,
      primeraPistaMs: 0,
      primerFotogramaMs: 0,
      reconexiones: 0,
      motivoDesconexion: ''
    };
    this.primerFotogramaRegistrado = false;
  }

  /**
   * Registro estructurado de diagnóstico (prefijo propio, pocas líneas por
   * sesión). Nunca incluye tokens, secretos ni cookies.
   */
  private registrarDiag(mensaje: string, datos?: Record<string, unknown>): void {
    if (datos) console.info(`[synapse-live] ${mensaje}`, datos);
    else console.info(`[synapse-live] ${mensaje}`);
  }

  /** ¿Hay una recuperación de conexión en curso (de LiveKit o de la app)? */
  get recuperandoConexion(): boolean {
    const estado = this.livekitEstado();
    return estado === 'recuperando' || estado === 'reconectando';
  }

  /** Aviso que ve el espectador mientras no llega video del anfitrión. */
  get avisoEspectador(): string {
    if (this.livekitError()) return this.livekitError() as string;
    switch (this.livekitEstado()) {
      case 'conectando':
        return 'Conectando con la transmisión…';
      case 'reconectando':
      case 'recuperando':
        return 'Recuperando la conexión…';
      case 'conectado':
        return 'Esperando a que el anfitrión publique su video…';
      default:
        return 'Esperando a que el anfitrión empiece a emitir…';
    }
  }

  // ---- Utilidades ---------------------------------------------------------
  toggleChat(): void {
    this.chatVisible = !this.chatVisible;
  }

  /**
   * Sondeo controlado con un único temporizador: refresca el chat y comprueba
   * que la transmisión siga en vivo. Las guardas (`chatCargando`,
   * `estadoConsultando`) evitan peticiones solapadas y, al marcar `finalizada`,
   * el sondeo se detiene (sin bucles de reintento).
   */
  private iniciarPoll(id: string): void {
    this.detenerPoll();
    this.pollId = setInterval(() => this.refrescar(id), this.POLL_MS);
  }

  private refrescar(id: string): void {
    if (this.transmisionId !== id || this.finalizada()) return;

    // El chat sólo se refresca con sesión, si está visible y sin carga en curso.
    if (this.haySesion() && this.chatVisible && !this.chatCargando()) {
      this.cargarMensajes(id);
    }

    if (this.estadoConsultando) return;
    this.estadoConsultando = true;
    this.transmisiones.getById(id).subscribe({
      next: (t) => {
        this.estadoConsultando = false;
        if (this.transmisionId !== id || this.finalizada()) return;
        this.transmision.set(t);
        this.espectadoresActuales.set(t.espectadores_actuales ?? 0);
        this.espectadoresTotales.set(t.espectadores_totales ?? 0);
        // El anfitrión ve su propia fila en cualquier estado; el espectador sólo
        // ve filas `en_vivo`, por lo que su detección llega por el error 404.
        if (t.estado === 'finalizada') this.marcarFinalizada();
        else if (t.estado === 'en_vivo') this.sincronizarLiveKit();
      },
      error: (err: ErrorHttp) => {
        this.estadoConsultando = false;
        // 404 = la transmisión ya no está en vivo (RLS: sólo se expone `en_vivo`).
        if (err?.status === 404 && !this.esPropietario()) this.marcarFinalizada();
      }
    });
  }

  private detenerPoll(): void {
    if (this.pollId !== null) {
      clearInterval(this.pollId);
      this.pollId = null;
    }
  }

  get nombreAnfitrion(): string {
    const a = this.anfitrion();
    if (!a) return 'Anfitrión';
    return a.nombre_empresa?.trim() || a.anfitrion_nombre?.trim() || 'Anfitrión';
  }

  /** Nombres de quienes reaccionaron (máx. 3 en la interfaz). */
  get autoresTexto(): string {
    const autores = this.likesAutores().filter((n) => !!n?.trim());
    if (autores.length === 0) return '';
    const visibles = autores.slice(0, 3).join(', ');
    const resto = autores.length - 3;
    return resto > 0 ? `${visibles} y ${resto} más` : visibles;
  }

  get iniciadaHace(): string {
    const t = this.transmision();
    if (!t?.fecha_inicio) return '';
    const ms = Date.now() - new Date(t.fecha_inicio).getTime();
    if (Number.isNaN(ms) || ms < 0) return '';
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'hace unos segundos';
    if (min < 60) return `hace ${min} min`;
    const h = Math.floor(min / 60);
    if (h < 24) return `hace ${h} h`;
    return `hace ${Math.floor(h / 24)} d`;
  }

  esMio(m: MensajeChat): boolean {
    return !!this.auth.currentUser()?.id && m.remitente_id === this.auth.currentUser()?.id;
  }

  private mensajeError(err: ErrorHttp, fallback: string): string {
    if (err?.status === 401) return 'Tu sesión ha caducado. Inicia sesión de nuevo.';
    if (err?.status === 403) return 'No tienes permisos para esta acción.';
    return err?.error?.error || fallback;
  }
}
