import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { NavbarComponent } from '../../shared/navbar/navbar';
import { FooterComponent } from '../../shared/footer/footer';
import {
  SOPORTE_EMAIL,
  SOPORTE_WHATSAPP_DISPLAY,
  SOPORTE_WHATSAPP_LINK
} from '../../shared/soporte';

export type DocumentoLegal = 'terminos' | 'privacidad' | 'devoluciones';

/**
 * Página de documentos legales. Un mismo componente sirve las tres vistas
 * (Términos, Privacidad y Devoluciones) y decide cuál mostrar según el dato
 * `doc` de la ruta. Así el contenido legal comparte estilos y encabezado.
 */
@Component({
  selector: 'app-legal',
  imports: [NavbarComponent, FooterComponent, RouterLink, RouterLinkActive],
  templateUrl: './legal.html',
  styleUrl: './legal.css'
})
export class LegalComponent {
  private route = inject(ActivatedRoute);
  private title = inject(Title);

  readonly soporteEmail = SOPORTE_EMAIL;
  readonly soporteWhatsapp = SOPORTE_WHATSAPP_DISPLAY;
  readonly whatsappLink = `https://wa.me/${SOPORTE_WHATSAPP_LINK}`;

  readonly doc: DocumentoLegal =
    (this.route.snapshot.data['doc'] as DocumentoLegal) ?? 'terminos';

  private readonly titulos: Record<DocumentoLegal, string> = {
    terminos: 'Términos y Condiciones',
    privacidad: 'Política de Privacidad y Tratamiento de Datos',
    devoluciones: 'Política de Devoluciones y Reembolsos'
  };

  constructor() {
    this.title.setTitle(`${this.titulos[this.doc]} · LiveMarket`);
  }

  get titulo(): string {
    return this.titulos[this.doc];
  }
}
