import { nombre, type Valeurs } from "../parametres-base";

export interface ParametresCanaux {
  /** Fenêtre WhatsApp après le dernier message reçu (24 h). */
  waFenetreH: number;
  /** Fenêtre quand la conversation vient d'une publicité avec bouton WhatsApp (7 jours). */
  waFenetrePubH: number;
  /** Délai sans réponse d'un livreur avant le secours par SMS (20 s). */
  secoursSmsS: number;
}

export function lireParametresCanaux(v: Valeurs): ParametresCanaux {
  return {
    waFenetreH: nombre(v, "canaux.wa_fenetre_h"),
    waFenetrePubH: nombre(v, "canaux.wa_fenetre_pub_h"),
    secoursSmsS: nombre(v, "attribution.relais_sms_s"),
  };
}
