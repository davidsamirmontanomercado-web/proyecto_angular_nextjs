import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  SOPORTE_EMAIL,
  SOPORTE_WHATSAPP_DISPLAY,
  SOPORTE_WHATSAPP_LINK
} from '../soporte';

/**
 * Red social del footer. Si `url` está vacío, el icono no se muestra: así no se
 * publican enlaces falsos mientras se confirma el perfil oficial de cada red.
 */
export interface RedSocial {
  nombre: string;
  url: string;
  icono: 'instagram' | 'facebook' | 'tiktok';
}

@Component({
  selector: 'app-footer',
  imports: [RouterLink],
  templateUrl: './footer.html',
  styleUrl: './footer.css'
})
export class FooterComponent {
  readonly anio = new Date().getFullYear();

  readonly email = SOPORTE_EMAIL;
  readonly whatsapp = SOPORTE_WHATSAPP_DISPLAY;
  readonly whatsappLink = `https://wa.me/${SOPORTE_WHATSAPP_LINK}`;

  readonly redes: RedSocial[] = [
    { nombre: 'Instagram', url: '', icono: 'instagram' },
    { nombre: 'Facebook', url: '', icono: 'facebook' },
    { nombre: 'TikTok', url: '', icono: 'tiktok' }
  ];

  /** Redes con enlace confirmado (las demás se ocultan hasta tener su URL). */
  readonly redesVisibles = this.redes.filter((r) => r.url.trim().length > 0);
}
