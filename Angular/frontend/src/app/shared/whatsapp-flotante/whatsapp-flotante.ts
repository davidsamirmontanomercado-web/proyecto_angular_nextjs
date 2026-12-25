import { Component } from '@angular/core';
import { SOPORTE_WHATSAPP_LINK } from '../soporte';

/**
 * Botón flotante de soporte por WhatsApp. Vive en `app.html`, por lo que
 * aparece en todas las páginas. Abre WhatsApp con el mensaje ya redactado,
 * así el usuario no cae en la bandeja principal sin escribir nada.
 */
@Component({
  selector: 'app-whatsapp-flotante',
  imports: [],
  templateUrl: './whatsapp-flotante.html',
  styleUrl: './whatsapp-flotante.css'
})
export class WhatsappFlotanteComponent {
  readonly enlace =
    `https://wa.me/${SOPORTE_WHATSAPP_LINK}?text=` +
    encodeURIComponent('Hola equipo de LiveMarket, necesito ayuda con:');
}
