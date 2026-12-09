import { haversineKm, pointValide, type Point } from "./geo";
import type { ParametresPrix, Vehicule } from "./parametres";

export interface OptionsPrix {
  /** Case « Lourd / volumineux » cochée. */
  lourd?: boolean;
  /** Le départ est dans une zone marquée « éloignée » (résolu par le serveur avant l'appel). */
  departZoneEloignee?: boolean;
  /** L'arrivée est dans une zone marquée « éloignée ». */
  arriveeZoneEloignee?: boolean;
  /** Valeur déclarée du colis, en FCFA. */
  valeurDeclaree?: number;
  /** Option « envoi direct au destinataire » (V2). */
  envoiDirect?: boolean;
  /** Promotion en FCFA, à la charge de Yamba. */
  promo?: number;
}

export interface LignePrix {
  cle: string;
  libelle: string;
  /** Montant en FCFA, éventuellement avec décimales avant l'arrondi final. */
  montant: number;
}

export interface ResultatPrix {
  vehicule: Vehicule;
  /** Distance retenue, arrondie à 2 décimales : c'est celle enregistrée dans le devis. */
  distanceKm: number;
  /** Détail du calcul, dans l'ordre de la formule de la section 5. */
  detail: LignePrix[];
  /** Total avant arrondi (après coef de pointe et minimum). */
  brut: number;
  /** Prix affiché au client, avant promotion. La commission se calcule sur ce prix. */
  prixAffiche: number;
  promo: number;
  /** Prix à payer (après promotion, jamais sous le plancher). */
  prixFinal: number;
}

export class ErreurCalculPrix extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurCalculPrix";
  }
}

const FUSEAU = "Africa/Brazzaville";
const formateurHeure = new Intl.DateTimeFormat("en-GB", { timeZone: FUSEAU, hour: "2-digit", hourCycle: "h23" });

/** Heure (0 à 23) à Brazzaville / Pointe-Noire (même fuseau, UTC+1 toute l'année). */
export function heureLocale(instant: Date): number {
  const partie = formateurHeure.formatToParts(instant).find((p) => p.type === "hour");
  const heure = Number(partie?.value);
  if (!Number.isInteger(heure) || heure < 0 || heure > 23) {
    throw new ErreurCalculPrix(`Heure locale illisible pour ${instant.toISOString()}`);
  }
  return heure;
}

function estDeNuit(heure: number, debut: number, fin: number): boolean {
  return debut > fin ? heure >= debut || heure < fin : heure >= debut && heure < fin;
}

/**
 * Prix d'une course (cahier des charges, section 5). Fonction pure : mêmes entrées, même résultat.
 *
 *   distance_km  = haversine(départ, arrivée) x coef_distance            (arrondie à 2 décimales)
 *   brut         = prise_en_charge + prix_km x distance_km
 *   brut         = brut + suppléments (nuit, lourd, zone éloignée, valeur déclarée, envoi direct)
 *   brut         = brut x coef_pointe                                    (seulement si activé)
 *   brut         = max(brut, minimum)
 *   prix_affiché = arrondi supérieur au multiple de `arrondi`
 *   prix_final   = max(prix_affiché - promo, plancher)
 */
export function calculerPrix(
  depart: Point,
  arrivee: Point,
  vehicule: Vehicule,
  options: OptionsPrix,
  horodatage: Date,
  parametres: ParametresPrix,
): ResultatPrix {
  if (!pointValide(depart) || !pointValide(arrivee)) throw new ErreurCalculPrix("Coordonnées invalides");
  if (Number.isNaN(horodatage.getTime())) throw new ErreurCalculPrix("Horodatage invalide");
  const promo = options.promo ?? 0;
  if (!Number.isInteger(promo) || promo < 0) throw new ErreurCalculPrix("La promotion doit être un entier positif ou nul");
  const valeurDeclaree = options.valeurDeclaree ?? 0;
  if (!Number.isFinite(valeurDeclaree) || valeurDeclaree < 0) throw new ErreurCalculPrix("Valeur déclarée invalide");

  const bareme = parametres.baremes[vehicule];
  const distanceKm = Math.round(haversineKm(depart, arrivee) * parametres.coefDistance * 100) / 100;

  const detail: LignePrix[] = [
    { cle: "prise_en_charge", libelle: "Prise en charge", montant: bareme.priseEnCharge },
    { cle: "distance", libelle: `${distanceKm} km x ${bareme.prixKm} FCFA`, montant: bareme.prixKm * distanceKm },
  ];

  if (estDeNuit(heureLocale(horodatage), parametres.nuitDebutH, parametres.nuitFinH)) {
    detail.push({ cle: "nuit", libelle: "Course de nuit", montant: parametres.supplementNuit });
  }
  if (options.lourd) {
    detail.push({ cle: "lourd", libelle: "Colis lourd ou volumineux", montant: parametres.supplementLourd });
  }
  const extremitesEloignees = Number(!!options.departZoneEloignee) + Number(!!options.arriveeZoneEloignee);
  if (extremitesEloignees > 0) {
    detail.push({
      cle: "zone_eloignee",
      libelle: `Zone éloignée (${extremitesEloignees} extrémité${extremitesEloignees > 1 ? "s" : ""})`,
      montant: parametres.supplementZoneEloignee * extremitesEloignees,
    });
  }
  if (valeurDeclaree > parametres.valeurDeclareeSeuil) {
    detail.push({
      cle: "valeur_declaree",
      libelle: "Valeur déclarée au-delà du seuil",
      montant: (valeurDeclaree - parametres.valeurDeclareeSeuil) * parametres.valeurDeclareeTaux,
    });
  }
  if (options.envoiDirect) {
    detail.push({ cle: "envoi_direct", libelle: "Envoi direct au destinataire", montant: parametres.optionEnvoiDirect });
  }

  let brut = detail.reduce((somme, ligne) => somme + ligne.montant, 0);

  if (parametres.pointeActif && parametres.coefPointe !== 1) {
    const apres = brut * parametres.coefPointe;
    detail.push({ cle: "pointe", libelle: `Heure de pointe (x${parametres.coefPointe})`, montant: apres - brut });
    brut = apres;
  }
  if (brut < bareme.minimum) {
    detail.push({ cle: "minimum", libelle: "Course minimum", montant: bareme.minimum - brut });
    brut = bareme.minimum;
  }

  // Arrondi en centimes entiers : évite qu'un 1 700,0000000002 flottant devienne 1 800.
  const brutCentimes = Math.round(brut * 100);
  const prixAffiche = Math.ceil(brutCentimes / (parametres.arrondi * 100)) * parametres.arrondi;
  // La promotion ne descend jamais sous le plancher, et le plancher ne relève jamais le prix affiché.
  const prixFinal = promo > 0 ? Math.min(prixAffiche, Math.max(prixAffiche - promo, bareme.plancher)) : prixAffiche;

  return { vehicule, distanceKm, detail, brut: brutCentimes / 100, prixAffiche, promo, prixFinal };
}
