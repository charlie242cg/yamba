import type { Rpc } from "../bot-livreur/base";
import type { Ecriture } from "../argent/types";

export type { Rpc } from "../bot-livreur/base";
export type ResultatClient = { ok: boolean; code?: string; [cle: string]: any };

export interface EtatClient {
  etape: string;
  donnees: Record<string, any>;
}

export interface ContexteClient {
  ok: boolean;
  nom: string | null;
  statut_confiance: "nouveau" | "fiable" | "tout_prepaye" | "bloque";
  courses_reussies: number;
  dette: number;
  annulations_24h: number;
  bloque_temporaire: boolean;
  consentements: { cgu: boolean; colis_interdits: boolean };
  course_active: { id: string; numero: string; statut: string; jeton: string } | null;
  course_a_noter: string | null;
}


/** Tout ce que le parcours client demande à la base : une méthode par fonction SQL (aucune écriture directe). */
export interface BaseClient {
  etatLire(personne: string): Promise<EtatClient | null>;
  etatEcrire(personne: string, etape: string, donnees: Record<string, unknown>, expireS?: number): Promise<void>;
  etatEffacer(personne: string): Promise<void>;
  attentesLivreur(): Promise<Array<{ personne: string; donnees: Record<string, any> }>>;
  contexte(personne: string): Promise<ContexteClient>;
  consentir(personne: string, texte: "cgu" | "colis_interdits", version: string, canal: "whatsapp" | "sms"): Promise<void>;
  livreursProches(lon: number, lat: number, rayonKm?: number): Promise<number>;
  zoneCentre(nom: string): Promise<{ ok: boolean; nom?: string; ville?: string; lon?: number; lat?: number }>;
  creerBrouillon(personne: string, canal: "whatsapp" | "sms", destinataireTel?: string, valeurDeclaree?: number): Promise<ResultatClient>;
  attacherDevis(course: string, personne: string, devis: string): Promise<ResultatClient>;
  choisirPaiement(course: string, personne: string, mode: "en_ligne" | "especes"): Promise<ResultatClient>;
  annuler(course: string, personne: string): Promise<ResultatClient>;
  noter(course: string, personne: string, valeur: number, motif?: string): Promise<ResultatClient>;
  ouvrirTicket(d: { personne: string | null; course?: string | null; niveau: 1 | 2 | 3; categorie: string; resume: string }): Promise<ResultatClient>;
  courseDuSuivi(personne: string, numero?: string): Promise<ResultatClient>;
  noterCommandePerdue(lon: number, lat: number): Promise<void>;
  sansLivreurInfo(course: string): Promise<ResultatClient>;
  coursesSansLivreur(maintenant?: Date): Promise<Array<{ course: string; client: string; propose: boolean; delai_depasse: boolean }>>;
  choixPropose(course: string, maintenant?: Date): Promise<void>;
  sansLivreurAppliquer(d: {
    course: string;
    choix: "attendre" | "credit" | "remboursement" | "annuler";
    par: "client" | "systeme";
    ecritures?: Ecriture[];
    versement?: { numero: string; montant: number; paiement_id: string; cle_unique: string };
  }): Promise<ResultatClient>;
  coutIaParCourse7j(): Promise<{ coutTotal: number; courses: number }>;
  journaliserIA(l: { tache: string; modele: string; entree: unknown; sortie: unknown; dureeMs: number; cout: number | null }): Promise<void>;
  suivi(jeton: string): Promise<ResultatClient>;
  admins(): Promise<string[]>;
}

export function baseClientDepuisRpc(rpc: Rpc): BaseClient {
  const r = async (f: string, args: Record<string, unknown>) => (await rpc(f, args)) as any;
  return {
    async etatLire(p) {
      return (await r("client_etat_lire", { p_personne: p })) ?? null;
    },
    async etatEcrire(p, etape, donnees, expireS) {
      await r("client_etat_ecrire", { p_personne: p, p_etape: etape, p_donnees: donnees, p_expire_s: expireS ?? null });
    },
    async etatEffacer(p) {
      await r("client_etat_effacer", { p_personne: p });
    },
    async attentesLivreur() {
      return await r("client_attentes_livreur", {});
    },
    contexte: (p) => r("client_contexte", { p_personne: p }),
    async consentir(p, texte, version, canal) {
      await r("client_consentir", { p_personne: p, p_texte: texte, p_version: version, p_canal: canal });
    },
    async livreursProches(lon, lat, rayonKm) {
      return (await r("client_livreurs_proches", { p_lon: lon, p_lat: lat, p_rayon_km: rayonKm ?? null })).nombre;
    },
    zoneCentre: (nom) => r("client_zone_centre", { p_nom: nom, p_ville: null }),
    creerBrouillon: (p, canal, tel, valeur) =>
      r("client_creer_brouillon", { p_personne: p, p_canal: canal, p_destinataire_tel: tel ?? null, p_valeur_declaree: valeur ?? null }),
    attacherDevis: (course, p, devis) => r("client_attacher_devis", { p_course: course, p_personne: p, p_devis: devis }),
    choisirPaiement: (course, p, mode) => r("client_choisir_paiement", { p_course: course, p_personne: p, p_mode: mode }),
    annuler: (course, p) => r("client_annuler", { p_course: course, p_personne: p }),
    noter: (course, p, valeur, motif) => r("client_noter", { p_course: course, p_personne: p, p_valeur: valeur, p_motif: motif ?? null }),
    ouvrirTicket: (d) =>
      r("ticket_ouvrir", { p_personne: d.personne, p_course: d.course ?? null, p_niveau: d.niveau, p_categorie: d.categorie, p_resume: d.resume }),
    courseDuSuivi: (p, numero) => r("client_course_pour_suivi", { p_personne: p, p_numero: numero ?? null }),
    async noterCommandePerdue(lon, lat) {
      await r("client_noter_commande_perdue", { p_lon: lon, p_lat: lat });
    },
    sansLivreurInfo: (course) => r("client_sans_livreur_info", { p_course: course }),
    coursesSansLivreur: (maintenant) => r("client_courses_sans_livreur", { p_maintenant: maintenant ?? null }),
    async choixPropose(course, maintenant) {
      await r("client_choix_propose", { p_course: course, p_maintenant: maintenant ?? null });
    },
    sansLivreurAppliquer: (d) =>
      r("client_sans_livreur_appliquer", {
        p_course: d.course,
        p_choix: d.choix,
        p_par: d.par,
        p_ecritures: (d.ecritures ?? []).map((e) => ({
          compte: e.compte,
          montant: e.montant,
          type: e.type,
          cle_unique: e.cleUnique,
          course_id: e.courseId ?? null,
          paiement_id: e.paiementId ?? null,
        })),
        p_versement: d.versement ?? null,
      }),
    async coutIaParCourse7j() {
      const x = await r("ia_cout_par_course_7j", {});
      return { coutTotal: Number(x.cout_total), courses: Number(x.courses) };
    },
    async journaliserIA(l) {
      await r("ia_journaliser", { p_tache: l.tache, p_modele: l.modele, p_entree: l.entree, p_sortie: l.sortie, p_duree_ms: Math.round(l.dureeMs), p_cout: l.cout });
    },
    suivi: (jeton) => r("suivi_course", { p_jeton: jeton }),
    async admins() {
      return await r("bot_admins", {});
    },
  };
}
