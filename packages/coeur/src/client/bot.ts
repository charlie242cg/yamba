import { ecrituresAnnulation } from "../argent/annulation";
import { ecrituresCreditBonus } from "../argent/operations";
import type { ParametresArgent } from "../argent/parametres";
import { prochainCreneau } from "../argent/reglement";
import type { AccesDevis } from "../devis";
import { creerDevis } from "../devis";
import type { Routeur } from "../canaux/routeur";
import type { CanalMessage, MessageUnifie } from "../canaux/types";
import { normaliserTelephone } from "../canaux/telephone";
import { extraireTelephone } from "../ia/local";
import type { ServiceIA } from "../ia/service";
import type { Comprehension, Intention } from "../ia/types";
import { heureLocale } from "../prix/calculer";
import type { BaseClient, ContexteClient, EtatClient } from "./base";
import type { ParametresClient } from "./parametres";

/** Version des conditions et de la liste des colis interdits acceptées par le client (textes provisoires). */
export const VERSION_CONDITIONS = "v1-provisoire";

export interface PasserellePaiement {
  /**
   * Envoie la demande de paiement Mobile Money sur le téléphone du payeur (expéditeur ou destinataire). Le montant n'est
   * pas donné : il vient du devis enregistré. Le résultat arrive plus tard (voir `paiementTermine`).
   */
  demander(d: {
    course: string;
    payeurTel: string;
    operateur: "mtn" | "airtel";
  }): Promise<{ ok: true; demarrer: () => void } | { ok: false; code: string }>;
}

export interface OptionsBotClient {
  base: BaseClient;
  routeur: Routeur;
  ia: ServiceIA;
  devis: AccesDevis;
  parametres: ParametresClient;
  argent: ParametresArgent;
  /** Absente tant que Yabetoo n'est pas branché : le bot dit alors que le paiement en ligne est indisponible. */
  paiement?: PasserellePaiement;
  lienSuivi: (jeton: string) => string;
  maintenant?: () => Date;
  /** Après une note : le score du livreur est recalculé (attribution). */
  apresNote?: (livreur: string) => Promise<unknown>;
  journaliser?: (message: string) => void;
}

interface Point {
  lon: number;
  lat: number;
  libelle: string;
  approx?: boolean;
}

/** Ce qu'on sait d'une commande en préparation. */
interface Commande {
  depart?: Point;
  arrivee?: Point;
  departTexte?: string;
  arriveeTexte?: string;
  destinataireTel?: string;
  lourd?: boolean;
  valeurDeclaree?: number;
}

interface Env {
  m: MessageUnifie;
  personneId: string;
  canal: "whatsapp" | "sms";
  ctx: ContexteClient;
  etat: EtatClient | null;
  tel: string;
}

interface Entree {
  comp: Comprehension;
  /** Un bouton (ou un numéro rattaché à un bouton) : le client a choisi explicitement. */
  explicite: boolean;
  degrade: boolean;
  texte?: string;
}

type Pending =
  | { type: "annuler_course"; course: string }
  | { type: "credit"; course: string }
  | { type: "rembourser"; course: string };

const LIBELLES_STATUT: Record<string, string> = {
  brouillon: "en préparation",
  devis: "en attente de votre choix de paiement",
  attente_paiement: "en attente de votre paiement",
  recherche: "recherche d'un livreur en cours",
  acceptee: "un livreur arrive au point de départ",
  au_depart: "le livreur est au point de départ",
  recuperee: "colis récupéré, en route",
  a_destination: "le livreur est arrivé à destination",
  livree: "livrée",
  annulee: "annulée",
  sans_livreur: "aucun livreur disponible pour l'instant",
  retour: "le colis revient vers vous",
  retournee: "colis rendu à l'expéditeur",
  incident: "un conseiller s'occupe de votre course",
};

const BOUTONS: Record<string, Intention | "accepter" | "refuser_cgu"> = {
  envoyer: "commander",
  suivre: "suivre",
  conseiller: "conseiller",
  accepter_conditions: "accepter",
  refuser_conditions: "refuser_cgu",
  payer: "payer",
  destinataire_paie: "destinataire_paie",
  especes: "especes",
  annuler: "annuler",
  annuler_sans_frais: "annuler",
  prevenir: "prevenir",
  programmer: "programmer",
  attendre: "attendre",
  credit: "credit",
  rembourser: "rembourser",
  confirmer_oui: "confirmer",
  confirmer_non: "refuser",
};

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** « jeudi à 10 h » (heure de Brazzaville et de Pointe-Noire : UTC+1). */
function formaterCreneau(d: Date): string {
  const local = new Date(d.getTime() + 3_600_000);
  return `${JOURS[local.getUTCDay()]} à ${local.getUTCHours()} h`;
}

const espaces = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export function creerBotClient(o: OptionsBotClient) {
  const { base, routeur, ia, parametres: P } = o;
  const maintenant = o.maintenant ?? (() => new Date());
  const journaliser = o.journaliser ?? ((m: string) => console.error(m));
  const dureeEtat = () => P.etatConversationH * 3600;

  // ------------------------------------------------------------------------------------------------ envoi

  async function dire(
    personneId: string,
    modele: string,
    variables: Record<string, string | number> = {},
    opts: { canal?: CanalMessage; boutons?: Array<{ id: string; libelle: string }> } = {},
  ) {
    return routeur.envoyer({
      personneId,
      modele,
      variables,
      ...(opts.canal ? { repondreSur: opts.canal } : {}),
      ...(opts.boutons ? { boutons: opts.boutons } : {}),
    });
  }

  async function alerterAdmins(modele: string, variables: Record<string, string | number>) {
    for (const id of await base.admins()) {
      try {
        await dire(id, modele, variables);
      } catch (e) {
        journaliser(`Bot client : alerte admin impossible : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /** « avant 10 h demain » la nuit, « dans l'heure » le jour (section 10.3, niveau 2). */
  function delaiConseiller(): string {
    const h = heureLocale(maintenant());
    if (h >= P.nuitDebutH) return "avant 10 h demain";
    if (h < P.nuitFinH) return "avant 10 h";
    return "dans l'heure";
  }

  const sauver = (e: Env, etape: string, donnees: Record<string, unknown>) => base.etatEcrire(e.personneId, etape, donnees, dureeEtat());

  // ------------------------------------------------------------------------------------------------ tickets

  async function ouvrirTicket(e: Env, niveau: 1 | 2 | 3, categorie: string, resume: string, course?: string | null) {
    // La course concernée : celle qu'on nous donne, sinon la course en cours, sinon la plus récente du client.
    let id = course ?? e.ctx.course_active?.id ?? null;
    let numero = e.ctx.course_active?.numero ?? "-";
    if (!id) {
      const recente = await base.courseDuSuivi(e.personneId);
      if (recente.ok) {
        id = recente.id;
        numero = recente.numero;
      }
    }
    const r = await base.ouvrirTicket({ personne: e.personneId, course: id, niveau, categorie, resume });
    if (r.ok && !r.deja) {
      if (niveau === 3) {
        await alerterAdmins("alarme_admin", {
          categorie,
          numero,
          action: (r.effets as string[]).length ? (r.effets as string[]).join(", ") : "aucune (aucune course ni livreur concerné)",
          resume: resume.slice(0, 200) || "-",
        });
      } else {
        await alerterAdmins("alerte_ticket", { niveau, categorie, resume: resume.slice(0, 200) || "-" });
      }
    }
    return r;
  }

  // ------------------------------------------------------------------------------------------------ lieux

  async function situer(texte: string): Promise<Point | null> {
    const r = await base.zoneCentre(texte);
    if (!r.ok || r.lon === undefined || r.lat === undefined) return null;
    return { lon: r.lon, lat: r.lat, libelle: r.nom ?? texte, approx: true };
  }

  async function resoudre(e: Env, c: Commande): Promise<"ok" | "attente"> {
    for (const cote of ["depart", "arrivee"] as const) {
      const texte = cote === "depart" ? c.departTexte : c.arriveeTexte;
      if (c[cote] || !texte) continue;
      const p = await situer(texte);
      if (!p) {
        if (cote === "depart") delete c.departTexte;
        else delete c.arriveeTexte;
        await dire(e.personneId, "lieu_inconnu", { lieu: texte }, { canal: e.canal });
        await sauver(e, cote, c as Record<string, unknown>);
        return "attente";
      }
      c[cote] = p;
      await dire(e.personneId, "lieu_approximatif", { lieu: texte, zone: p.libelle }, { canal: e.canal });
    }
    return "ok";
  }

  // ------------------------------------------------------------------------------------------------ commande

  async function commencer(e: Env, c: Commande) {
    if (e.ctx.statut_confiance === "bloque") return void (await dire(e.personneId, "bloque", {}, { canal: e.canal }));
    if (e.ctx.bloque_temporaire) return void (await dire(e.personneId, "bloque_temporaire", {}, { canal: e.canal }));
    if (!(e.ctx.consentements.cgu && e.ctx.consentements.colis_interdits)) {
      await sauver(e, "consentement", c as Record<string, unknown>);
      await dire(e.personneId, "consentement", {}, { canal: e.canal });
      return;
    }
    await avancer(e, c);
  }

  async function avancer(e: Env, c: Commande) {
    if ((await resoudre(e, c)) === "attente") return;
    if (!c.depart) {
      await sauver(e, "depart", c as Record<string, unknown>);
      return void (await dire(e.personneId, "demande_depart", {}, { canal: e.canal }));
    }
    if (!c.arrivee) {
      await sauver(e, "arrivee", c as Record<string, unknown>);
      return void (await dire(e.personneId, "demande_arrivee", {}, { canal: e.canal }));
    }
    if (!c.destinataireTel) {
      await sauver(e, "numero", c as Record<string, unknown>);
      return void (await dire(e.personneId, "demande_numero", {}, { canal: e.canal }));
    }

    // Avant de demander de l'argent : un livreur doit être en ligne dans le rayon (section 8.3).
    if ((await base.livreursProches(c.depart.lon, c.depart.lat)) === 0) {
      await base.noterCommandePerdue(c.depart.lon, c.depart.lat);
      await sauver(e, "aucun_livreur", { lon: c.depart.lon, lat: c.depart.lat });
      return void (await dire(e.personneId, "aucun_livreur_avant", {}, { canal: e.canal }));
    }

    const br = await base.creerBrouillon(e.personneId, e.canal, c.destinataireTel, c.valeurDeclaree);
    if (!br.ok) {
      const modele = br.code === "bloque" ? "bloque" : br.code === "bloque_temporaire" ? "bloque_temporaire" : "consentement";
      if (br.code === "consentement") await sauver(e, "consentement", c as Record<string, unknown>);
      return void (await dire(e.personneId, modele, {}, { canal: e.canal }));
    }

    const r = await creerDevis(o.devis, {
      depart: { lon: c.depart.lon, lat: c.depart.lat },
      arrivee: { lon: c.arrivee.lon, lat: c.arrivee.lat },
      options: { ...(c.lourd ? { lourd: true } : {}), ...(c.valeurDeclaree !== undefined ? { valeurDeclaree: c.valeurDeclaree } : {}) },
      horodatage: maintenant(),
    });
    if (!r.ok) {
      await base.annuler(br.course, e.personneId);
      await base.etatEffacer(e.personneId);
      await ouvrirTicket(e, 2, r.raison, `${c.depart.libelle} → ${c.arrivee.libelle} : ${r.message}`, null);
      return void (await dire(e.personneId, "devis_refuse", { message: r.message }, { canal: e.canal }));
    }
    const att = await base.attacherDevis(br.course, e.personneId, r.devis.id);
    if (!att.ok) return void (await dire(e.personneId, "choisir_option", {}, { canal: e.canal }));

    const donnees = {
      course: br.course,
      numero: br.numero,
      jeton: br.jeton,
      prix: r.devis.prix,
      distance: r.devis.distanceKm,
      destinataireTel: c.destinataireTel,
      depart: c.depart.libelle,
      arrivee: c.arrivee.libelle,
    };
    await sauver(e, "devis", donnees);
    await montrerDevis(e, donnees);
  }

  async function montrerDevis(e: Env, d: Record<string, any>) {
    const duree = Math.ceil((d.distance / P.vitesseTrajetKmh) * 60) + P.retraitMin;
    await dire(
      e.personneId,
      e.ctx.statut_confiance === "fiable" ? "devis_fiable" : "devis",
      { depart: d.depart, arrivee: d.arrivee, distance: String(d.distance).replace(".", ","), prix: espaces(d.prix), duree },
      { canal: e.canal },
    );
  }

  async function choisirPaiement(e: Env, d: Record<string, any>, intention: "payer" | "destinataire_paie" | "especes") {
    if (intention === "especes") {
      const r = await base.choisirPaiement(d.course, e.personneId, "especes");
      if (r.ok) {
        await base.etatEffacer(e.personneId);
        return void (await dire(e.personneId, "recherche_en_cours", { numero: d.numero, lien: o.lienSuivi(d.jeton) }, { canal: e.canal }));
      }
      if (r.code === "especes_refuse") return void (await dire(e.personneId, "especes_refusees", {}, { canal: e.canal }));
      if (r.code === "especes_plafond") return void (await dire(e.personneId, "especes_plafond", { plafond: espaces(r.plafond) }, { canal: e.canal }));
      return void (await dire(e.personneId, "devis_expire", {}, { canal: e.canal }));
    }

    const payeurTel = intention === "destinataire_paie" ? (d.destinataireTel as string) : e.tel;
    if (!o.paiement) return void (await dire(e.personneId, "paiement_indisponible", {}, { canal: e.canal }));
    // On demande d'abord l'opérateur du payeur (MTN ou Airtel) : la demande part sur son téléphone, sans lien.
    await sauver(e, "operateur", { ...d, payeurTel, payeurDestinataire: intention === "destinataire_paie" });
    await dire(e.personneId, "choisir_operateur", { prix: espaces(d.prix), payeur: intention === "destinataire_paie" ? "le numéro du destinataire" : "votre numéro" }, { canal: e.canal });
  }

  const operateurDe = (m: MessageUnifie): "mtn" | "airtel" | null => {
    if (m.bouton === "op_mtn") return "mtn";
    if (m.bouton === "op_airtel") return "airtel";
    const t = m.texte ?? "";
    if (/\bairtel\b/i.test(t)) return "airtel";
    if (/\b(mtn|momo)\b/i.test(t)) return "mtn";
    return null;
  };

  /** Réponse à « MTN ou Airtel ? » : on lance la demande de paiement. */
  async function choisirOperateur(e: Env, d: Record<string, any>) {
    const op = operateurDe(e.m);
    if (!op) {
      if (e.m.bouton === "annuler" || /\bannul/i.test(e.m.texte ?? "")) return annulerCourse(e, d.course);
      if (/\b(conseiller|humain)\b/i.test(e.m.texte ?? "")) return conseiller(e);
      return void (await dire(e.personneId, "choisir_operateur", { prix: espaces(d.prix), payeur: d.payeurDestinataire ? "le numéro du destinataire" : "votre numéro" }, { canal: e.canal }));
    }
    // Première demande : la course passe à « attente de paiement » (le devis doit être encore valable). Réessai : déjà fait.
    if (!d.enAttente) {
      const r = await base.choisirPaiement(d.course, e.personneId, "en_ligne");
      if (!r.ok) {
        await base.etatEffacer(e.personneId);
        return void (await dire(e.personneId, "devis_expire", {}, { canal: e.canal }));
      }
    }
    const suite = { ...d, enAttente: true, echec: false };
    let r: { ok: true; demarrer: () => void } | { ok: false; code: string };
    try {
      r = await o.paiement!.demander({ course: d.course, payeurTel: d.payeurTel, operateur: op });
    } catch (err) {
      journaliser(`Bot client : demande de paiement impossible : ${err instanceof Error ? err.message : String(err)}`);
      r = { ok: false, code: "indisponible" };
    }
    if (r.ok) {
      await sauver(e, "paiement", suite);
      await dire(e.personneId, "demande_paiement", { prix: espaces(d.prix), operateur: op === "mtn" ? "MTN" : "Airtel", payeur: d.payeurDestinataire ? "le numéro du destinataire" : "votre numéro" }, { canal: e.canal });
      // Le client est prévenu : la confirmation chez Yabetoo peut partir (son résultat arrivera par `paiementTermine`).
      return r.demarrer();
    }
    await sauver(e, "paiement", { ...suite, echec: true });
    if (r.code === "deja_en_cours") return void (await dire(e.personneId, "paiement_deja_en_cours", {}, { canal: e.canal }));
    await dire(e.personneId, "paiement_indisponible", {}, { canal: e.canal });
  }

  /**
   * Résultat d'un paiement, appelé par le service de paiement APRÈS vérification auprès de Yabetoo.
   * Le bot ne confirme jamais un paiement lui-même : il ne fait que prévenir le client.
   */
  async function paiementTermine(
    issue: "confirme" | "echoue" | "expire" | "tardif",
    info: { course: string; numero: string; client: string; jeton: string; prix: number; payeur_tel: string },
  ) {
    const prix = espaces(info.prix);
    if (issue === "confirme") {
      await base.etatEffacer(info.client);
      return void (await dire(info.client, "paiement_confirme", { numero: info.numero, prix, lien: o.lienSuivi(info.jeton) }));
    }
    if (issue === "echoue") {
      await base.etatEcrire(
        info.client,
        "paiement",
        { course: info.course, numero: info.numero, prix: info.prix, jeton: info.jeton, payeurTel: info.payeur_tel, enAttente: true, echec: true },
        dureeEtat(),
      );
      return void (await dire(info.client, "paiement_echoue", { numero: info.numero }));
    }
    if (issue === "expire") {
      await base.etatEffacer(info.client);
      return void (await dire(info.client, "paiement_expire", { numero: info.numero }));
    }
    await dire(info.client, "paiement_tardif", { numero: info.numero, delai: delaiConseiller() });
  }

  async function annulerCourse(e: Env, course: string) {
    const r = await base.annuler(course, e.personneId);
    if (r.ok) {
      await base.etatEffacer(e.personneId);
      return void (await dire(e.personneId, "annulation_ok", { numero: r.numero }, { canal: e.canal }));
    }
    if (r.code === "a_traiter") {
      await ouvrirTicket(e, 2, "annulation_apres_paiement", `Annulation demandée alors que la course est à l'état « ${r.statut} »`, course);
      return void (await dire(e.personneId, "annulation_a_traiter", { delai: delaiConseiller() }, { canal: e.canal }));
    }
    await dire(e.personneId, "aucune_annulation", {}, { canal: e.canal });
  }

  // ------------------------------------------------------------------------------------------------ aucun livreur (8.3)

  /**
   * Applique le choix du client pour une course « sans livreur ». Les écritures sont calculées ici par le cœur
   * (grand livre), puis enregistrées avec le changement d'état en UNE transaction par la base.
   */
  async function regler(course: string, choix: "attendre" | "credit" | "remboursement" | "annuler", par: "client" | "systeme") {
    const info = await base.sansLivreurInfo(course);
    if (!info.ok || info.statut !== "sans_livreur") return { ok: false as const, code: "deja_traite" };
    if (choix === "attendre") {
      const r = await base.sansLivreurAppliquer({ course, choix, par });
      return r.ok ? { ok: true as const, montant: 0 } : { ok: false as const, code: r.code ?? "erreur" };
    }
    // Course en espèces : rien n'a été payé, il n'y a rien à rembourser ni à mettre en crédit.
    if (info.mode !== "en_ligne" || !info.paiement) {
      const r = await base.sansLivreurAppliquer({ course, choix: "annuler", par });
      return r.ok ? { ok: true as const, montant: 0 } : { ok: false as const, code: r.code ?? "erreur" };
    }
    const evenement = `sans_livreur:${course}`;
    const annulation = ecrituresAnnulation(
      { courseId: course, etape: "sans_frais", modeCourse: "en_ligne", prixAffiche: info.prix_affiche, promo: info.promo, clientId: info.client, evenement },
      o.argent,
    );
    const ecritures = [...annulation.ecritures];
    // Le bonus de 200 FCFA récompense le choix du crédit ; il n'est pas ajouté quand le délai de 30 min le décide à sa place.
    if (choix === "credit" && par === "client") ecritures.push(...ecrituresCreditBonus({ evenement, clientId: info.client }, o.argent));
    const versement =
      choix === "remboursement"
        ? { numero: info.paiement.payeur_tel, montant: annulation.remboursementDu, paiement_id: info.paiement.id, cle_unique: `remboursement:${info.paiement.id}` }
        : undefined;
    const r = await base.sansLivreurAppliquer({ course, choix, par, ecritures, ...(versement ? { versement } : {}) });
    if (!r.ok) return { ok: false as const, code: r.code ?? "erreur" };
    return { ok: true as const, montant: annulation.remboursementDu + (choix === "credit" && par === "client" ? o.argent.bonusCredit : 0) };
  }

  async function proposerChoix(personneId: string, course: string, canal?: CanalMessage) {
    const info = await base.sansLivreurInfo(course);
    if (!info.ok) return;
    const enLigne = info.mode === "en_ligne" && info.paiement;
    await base.etatEcrire(personneId, "choix_sans_livreur", { course }, undefined);
    await dire(
      personneId,
      enLigne ? "choix_sans_livreur" : "choix_sans_livreur_especes",
      { numero: info.numero, bonus: o.argent.bonusCredit },
      canal ? { canal } : {},
    );
  }

  async function appliquerChoix(e: Env, course: string, choix: "attendre" | "credit" | "rembourser" | "annuler") {
    const r = await regler(course, choix === "rembourser" ? "remboursement" : choix, "client");
    if (!r.ok) {
      await base.etatEffacer(e.personneId);
      return void (await dire(e.personneId, "choisir_option", {}, { canal: e.canal }));
    }
    await base.etatEffacer(e.personneId);
    if (choix === "attendre") return void (await dire(e.personneId, "choix_attendre_ok", {}, { canal: e.canal }));
    if (r.montant === 0) return void (await dire(e.personneId, "choix_annule_ok", {}, { canal: e.canal }));
    if (choix === "credit") return void (await dire(e.personneId, "choix_credit_ok", { montant: espaces(r.montant) }, { canal: e.canal }));
    await dire(
      e.personneId,
      "choix_remboursement_ok",
      { montant: espaces(r.montant), jour: formaterCreneau(prochainCreneau(maintenant(), o.argent.creneaux)) },
      { canal: e.canal },
    );
  }

  async function demanderConfirmation(e: Env, question: string, pending: Pending) {
    await sauver(e, "confirmation", { pending, avant: e.etat });
    await dire(e.personneId, "confirmer_action", { question }, { canal: e.canal });
  }

  async function executer(e: Env, p: Pending) {
    if (p.type === "annuler_course") return annulerCourse(e, p.course);
    return appliquerChoix(e, p.course, p.type);
  }

  // ------------------------------------------------------------------------------------------------ suivi, notes, litiges

  async function suivre(e: Env) {
    const r = await base.courseDuSuivi(e.personneId);
    if (!r.ok) return void (await dire(e.personneId, "aucune_course", {}, { canal: e.canal }));
    await dire(e.personneId, "statut_course", { numero: r.numero, libelle: LIBELLES_STATUT[r.statut] ?? r.statut, lien: o.lienSuivi(r.jeton) }, { canal: e.canal });
  }

  async function noter(e: Env, valeur: number) {
    const course = e.ctx.course_a_noter;
    if (!course) return void (await dire(e.personneId, "choisir_option", {}, { canal: e.canal }));
    const r = await base.noter(course, e.personneId, valeur);
    if (!r.ok) return void (await dire(e.personneId, "choisir_option", {}, { canal: e.canal }));
    if (o.apresNote) {
      try {
        await o.apresNote(r.livreur);
      } catch (err) {
        journaliser(`Bot client : score non recalculé : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (valeur <= 2) {
      await ouvrirTicket(e, 2, "note_basse", `Note de ${valeur}/5`, course);
      return void (await dire(e.personneId, "note_basse", { delai: delaiConseiller() }, { canal: e.canal }));
    }
    await dire(e.personneId, "note_merci", { note: valeur }, { canal: e.canal });
  }

  async function conseiller(e: Env, categorie = "demande_conseiller", resume = "Le client demande un conseiller") {
    await ouvrirTicket(e, 2, categorie, resume);
    await dire(e.personneId, "ticket_ouvert", { delai: delaiConseiller() }, { canal: e.canal });
  }

  async function reclamer(e: Env, a: Entree) {
    const rec = a.comp.reclamation ?? { categorie: "autre", gravite: 2 as const, resume: "" };
    const resume = (rec.resume || a.texte || "").slice(0, 400);
    if (rec.gravite === 3) {
      await ouvrirTicket(e, 3, rec.categorie, resume);
      return void (await dire(e.personneId, "alarme_client", {}, { canal: e.canal }));
    }
    if (rec.gravite === 2) return conseiller(e, rec.categorie, resume);
    // Niveau 1 : l'IA répond seule, avec ce que le code sait de la course (jamais un montant promis).
    const faits = { course: e.ctx.course_active ? { numero: e.ctx.course_active.numero, statut: e.ctx.course_active.statut } : null };
    const rep = a.degrade ? null : await ia.repondre(a.texte ?? "", { etape: "reclamation", canal: e.canal }, faits);
    if (!rep) return conseiller(e, rec.categorie, resume);
    if (rep.ticketAOuvrir) return conseiller(e, rec.categorie, resume);
    await dire(e.personneId, "bot_reponse", { texte: rep.texte }, { canal: e.canal });
  }

  async function questionPrix(e: Env, c: Comprehension) {
    if (c.depart && c.arrivee) {
      const [d, a] = await Promise.all([situer(c.depart), situer(c.arrivee)]);
      if (d && a) {
        const r = await creerDevis(o.devis, { depart: d, arrivee: a, horodatage: maintenant() });
        if (r.ok) {
          return void (await dire(
            e.personneId,
            "prix_info",
            { depart: d.libelle, arrivee: a.libelle, distance: String(r.devis.distanceKm).replace(".", ","), prix: espaces(r.devis.prix) },
            { canal: e.canal },
          ));
        }
      }
    }
    await dire(e.personneId, "prix_sans_trajet", {}, { canal: e.canal });
  }

  // ------------------------------------------------------------------------------------------------ interprétation

  async function interpreter(e: Env): Promise<Entree | null> {
    const { m } = e;
    if (m.bouton) {
      const note = /^note_([1-5])$/.exec(m.bouton);
      if (note) return { comp: { intention: "noter", note: Number(note[1]), manquant: [] }, explicite: true, degrade: false };
      const i = BOUTONS[m.bouton];
      if (i) return { comp: { intention: (i === "accepter" || i === "refuser_cgu" ? "inconnu" : i) as Intention, manquant: [] }, explicite: true, degrade: false, texte: m.bouton };
    }
    let texte = m.texte?.trim();
    if (!texte && m.media?.type === "audio") {
      const t = await ia.transcrire({ ...(m.media.idFournisseur ? { idFournisseur: m.media.idFournisseur } : {}), ...(m.media.url ? { url: m.media.url } : {}) });
      if (t === null) {
        await dire(e.personneId, "vocal_illisible", {}, { canal: e.canal });
        return null;
      }
      texte = t;
    }
    if (!texte) return null;
    const etape = e.etat?.etape ?? (e.ctx.course_a_noter ? "note" : "accueil");
    const { comprehension, degrade } = await ia.comprendre(texte, { etape, canal: e.canal });
    return { comp: comprehension, explicite: false, degrade, texte };
  }

  const depuisIntention = (a: Entree): Commande => ({
    ...(a.comp.depart ? { departTexte: a.comp.depart } : {}),
    ...(a.comp.arrivee ? { arriveeTexte: a.comp.arrivee } : {}),
    ...(a.comp.destinataireTel ? { destinataireTel: a.comp.destinataireTel } : {}),
    ...(a.comp.lourd ? { lourd: true } : {}),
  });

  // ------------------------------------------------------------------------------------------------ routage d'un message

  async function traiter(m: MessageUnifie, personneId: string) {
    if (m.canal === "telegram" || !m.telephone) return;
    const canal = m.canal === "sms" ? "sms" : "whatsapp";
    const [ctx, etat] = await Promise.all([base.contexte(personneId), base.etatLire(personneId)]);
    const e: Env = { m, personneId, canal, ctx, etat, tel: m.telephone };

    // Une position partagée répond à « envoyez la position » (ou démarre une commande).
    if (m.position && !m.bouton) {
      const pt: Point = { lon: m.position.lon, lat: m.position.lat, libelle: "position partagée" };
      const c: Commande = (etat && ["depart", "arrivee", "numero", "consentement"].includes(etat.etape) ? (etat.donnees as Commande) : {}) ?? {};
      if (etat?.etape === "arrivee" || (c.depart && !c.arrivee)) c.arrivee = pt;
      else c.depart = pt;
      return commencer(e, c);
    }

    // Boutons de consentement.
    if (m.bouton === "accepter_conditions" || m.bouton === "refuser_conditions") {
      if (m.bouton === "refuser_conditions") {
        await base.etatEffacer(personneId);
        return void (await dire(personneId, "consentement_refuse", {}, { canal }));
      }
      await base.consentir(personneId, "cgu", VERSION_CONDITIONS, canal);
      await base.consentir(personneId, "colis_interdits", VERSION_CONDITIONS, canal);
      e.ctx.consentements = { cgu: true, colis_interdits: true };
      const c = etat?.etape === "consentement" ? (etat.donnees as Commande) : {};
      return avancer(e, c);
    }

    // Réponse à « MTN ou Airtel ? » : traitée à part (les boutons y sont explicites).
    if (etat?.etape === "operateur" && !m.position) return choisirOperateur(e, etat.donnees);

    const a = await interpreter(e);
    if (!a) {
      if (!m.position && !m.texte && !m.media) return;
      if (m.media?.type !== "audio") await dire(personneId, "choisir_option", {}, { canal });
      return;
    }
    const i = a.comp.intention;

    // Interruptions valables à tout moment de la conversation.
    if (i === "reclamation") return reclamer(e, a);
    if (i === "conseiller") return conseiller(e);
    if (i === "suivre") return suivre(e);

    switch (etat?.etape) {
      case "confirmation": {
        const { pending, avant } = etat.donnees as { pending: Pending; avant: EtatClient | null };
        if (i === "confirmer") return executer(e, pending);
        if (avant) await base.etatEcrire(personneId, avant.etape, avant.donnees, dureeEtat());
        else await base.etatEffacer(personneId);
        return void (await dire(personneId, "confirmation_annulee", {}, { canal }));
      }
      case "consentement": {
        if (i === "confirmer") {
          await base.consentir(personneId, "cgu", VERSION_CONDITIONS, canal);
          await base.consentir(personneId, "colis_interdits", VERSION_CONDITIONS, canal);
          e.ctx.consentements = { cgu: true, colis_interdits: true };
          return avancer(e, etat.donnees as Commande);
        }
        if (i === "refuser") {
          await base.etatEffacer(personneId);
          return void (await dire(personneId, "consentement_refuse", {}, { canal }));
        }
        return void (await dire(personneId, "consentement", {}, { canal }));
      }
      case "depart":
      case "arrivee":
      case "numero": {
        const c = etat.donnees as Commande;
        if (i === "annuler") {
          await base.etatEffacer(personneId);
          return void (await dire(personneId, "confirmation_annulee", {}, { canal }));
        }
        const { tel, reste } = extraireTelephone(a.texte ?? "");
        if (etat.etape === "numero") {
          const n = tel ?? normaliserTelephone(reste);
          if (!n) return void (await dire(personneId, "numero_invalide", {}, { canal }));
          c.destinataireTel = n;
          return avancer(e, c);
        }
        if (tel) c.destinataireTel = tel;
        const lieu = reste.replace(/\s+/g, " ").replace(/[,;.!?]+$/g, "").trim();
        if (a.comp.depart && a.comp.arrivee) {
          // « de Poto-Poto à Bacongo » : les deux d'un coup.
          c.departTexte = a.comp.depart;
          c.arriveeTexte = a.comp.arrivee;
        } else if (lieu) {
          // Sinon, tout le texte répond à la question posée : départ ou arrivée, selon l'étape.
          if (etat.etape === "depart") c.departTexte = lieu;
          else c.arriveeTexte = lieu;
        }
        return avancer(e, c);
      }
      case "devis": {
        const d = etat.donnees;
        if (i === "annuler") return annulerCourse(e, d.course);
        if (i === "payer" || i === "destinataire_paie" || i === "especes") return choisirPaiement(e, d, i);
        return montrerDevis(e, d);
      }
      case "paiement": {
        const d = etat.donnees;
        if (i === "annuler") return annulerCourse(e, d.course);
        // Après un échec (ou « payer » de nouveau) : on redemande l'opérateur et on renvoie une demande.
        if (i === "payer" || d.echec) {
          await sauver(e, "operateur", d);
          return void (await dire(personneId, "choisir_operateur", { prix: espaces(d.prix), payeur: d.payeurDestinataire ? "le numéro du destinataire" : "votre numéro" }, { canal }));
        }
        // Toute autre réponse : un rappel (la demande reste valable 15 minutes).
        return void (await dire(personneId, "paiement_deja_en_cours", {}, { canal }));
      }
      case "aucun_livreur": {
        if (i === "prevenir" || i === "confirmer") {
          await base.etatEcrire(personneId, "attente_livreur", etat.donnees, P.attenteLivreurH * 3600);
          return void (await dire(personneId, "prevenir_ok", {}, { canal }));
        }
        if (i === "programmer") return void (await dire(personneId, "programmer_bientot", {}, { canal }));
        if (i === "commander") return commencer(e, depuisIntention(a));
        return void (await dire(personneId, "aucun_livreur_avant", {}, { canal }));
      }
      default:
    }

    // Choix d'une course sans livreur (même si l'état de conversation a été remplacé entre-temps).
    const courseSL = etat?.etape === "choix_sans_livreur" ? (etat.donnees.course as string) : ctx.course_active?.statut === "sans_livreur" ? ctx.course_active.id : null;
    if (courseSL && (i === "attendre" || i === "credit" || i === "rembourser" || i === "annuler")) {
      if (i === "attendre") return appliquerChoix(e, courseSL, "attendre");
      const info = await base.sansLivreurInfo(courseSL);
      if (info.mode !== "en_ligne" || !info.paiement) return appliquerChoix(e, courseSL, "annuler");
      if (i === "annuler") return proposerChoix(personneId, courseSL, canal);
      // L'argent : un bouton est un choix explicite ; un texte libre interprété par l'IA demande d'abord confirmation.
      if (a.explicite) return appliquerChoix(e, courseSL, i);
      return demanderConfirmation(
        e,
        i === "credit" ? `Vous choisissez le crédit Yamba (+${o.argent.bonusCredit} FCFA) pour la course ${info.numero}.` : `Vous demandez le remboursement de la course ${info.numero}.`,
        { type: i, course: courseSL },
      );
    }

    switch (i) {
      case "commander":
        return commencer(e, depuisIntention(a));
      case "salutation":
        return void (await dire(personneId, "premier_message", {}, { canal }));
      case "question_prix":
        return questionPrix(e, a.comp);
      case "noter":
        return noter(e, a.comp.note ?? 0);
      case "annuler": {
        const c = ctx.course_active;
        if (!c) return void (await dire(personneId, "aucune_annulation", {}, { canal }));
        if (a.explicite) return annulerCourse(e, c.id);
        return demanderConfirmation(e, `Vous voulez annuler la course ${c.numero}.`, { type: "annuler_course", course: c.id });
      }
      case "rembourser":
        // Hors d'un choix en cours (par exemple après un crédit automatique) : un conseiller décide, jamais l'IA.
        await ouvrirTicket(e, 2, "remboursement", a.texte ?? "Demande de remboursement");
        return void (await dire(personneId, "remboursement_apres_credit", { delai: delaiConseiller() }, { canal }));
      case "inconnu": {
        if (m.bouton) return void (await dire(personneId, "choisir_option", {}, { canal }));
        if (a.degrade) return void (await dire(personneId, "choisir_option", {}, { canal }));
        const rep = await ia.repondre(a.texte ?? "", { etape: etat?.etape ?? "accueil", canal }, {});
        if (!rep) return void (await dire(personneId, "choisir_option", {}, { canal }));
        if (rep.ticketAOuvrir) return conseiller(e, "reponse_ia_filtree", a.texte ?? "");
        return void (await dire(personneId, "bot_reponse", { texte: rep.texte }, { canal }));
      }
      default:
        return void (await dire(personneId, "choisir_option", {}, { canal }));
    }
  }

  async function recevoir(m: MessageUnifie) {
    const r = await routeur.recevoir(m);
    if (r.statut === "doublon" || !r.personneId) return;
    await traiter(r.message, r.personneId);
  }

  // ------------------------------------------------------------------------------------------------ tâches périodiques

  /** À appeler toutes les quelques secondes : choix des courses sans livreur, « Me prévenir ». */
  async function tick() {
    const sortie = { choixProposes: 0, creditsAutomatiques: 0, prevenus: 0, erreurs: 0 };
    const now = maintenant();
    for (const c of await base.coursesSansLivreur(now)) {
      try {
        if (!c.propose) {
          await base.choixPropose(c.course, now);
          await proposerChoix(c.client, c.course);
          sortie.choixProposes += 1;
        } else if (c.delai_depasse) {
          const info = await base.sansLivreurInfo(c.course);
          const r = await regler(c.course, info.mode === "en_ligne" && info.paiement ? "credit" : "annuler", "systeme");
          if (r.ok) {
            await base.etatEffacer(c.client);
            if (r.montant > 0) await dire(c.client, "choix_credit_auto", { numero: info.numero, montant: espaces(r.montant) });
            else await dire(c.client, "choix_annule_ok", {});
            sortie.creditsAutomatiques += 1;
          }
        }
      } catch (err) {
        sortie.erreurs += 1;
        journaliser(`Bot client : course ${c.course} : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    for (const a of await base.attentesLivreur()) {
      try {
        const { lon, lat } = a.donnees as { lon: number; lat: number };
        if ((await base.livreursProches(lon, lat)) > 0) {
          await base.etatEffacer(a.personne);
          await dire(a.personne, "livreur_disponible", {});
          sortie.prevenus += 1;
        }
      } catch (err) {
        sortie.erreurs += 1;
        journaliser(`Bot client : attente ${a.personne} : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return sortie;
  }

  /** Section 10.4 : alerte si l'IA coûte plus de 20 FCFA par course livrée en moyenne sur 7 jours. */
  async function verifierBudgetIA(): Promise<{ alerte: boolean; coutParCourse: number | null }> {
    const { coutTotal, courses } = await base.coutIaParCourse7j();
    if (courses === 0) return { alerte: false, coutParCourse: null };
    const moyenne = coutTotal / courses;
    if (moyenne <= P.alerteCoutIaParCourse) return { alerte: false, coutParCourse: moyenne };
    await alerterAdmins("alerte_ia_cout", { cout: moyenne.toFixed(1), seuil: P.alerteCoutIaParCourse });
    return { alerte: true, coutParCourse: moyenne };
  }

  return { recevoir, traiter, tick, verifierBudgetIA, regler, paiementTermine };
}

export type BotClient = ReturnType<typeof creerBotClient>;
