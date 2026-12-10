/** Réponse d'une fonction de la base : { ok, code, ... }. */
export type Resultat = { ok: boolean; code?: string; [cle: string]: any };

/** Appel d'une fonction SQL par son nom. Deux versions : Postgres direct (tests) et API Supabase (site). */
export type Rpc = (fonction: string, args: Record<string, unknown>) => Promise<unknown>;

export interface EtatBot {
  nom: string;
  donnees: Record<string, any>;
}

/**
 * Tout ce que le bot demande à la base, une méthode par fonction SQL. Le bot n'écrit jamais lui-même dans les tables :
 * chaque action passe par une fonction qui vérifie qui agit et verrouille ce qu'il faut.
 */
export interface BaseBot {
  etatLire(telegramId: number): Promise<EtatBot | null>;
  etatEcrire(telegramId: number, nom: string, donnees: Record<string, unknown>, expireS?: number): Promise<void>;
  etatEffacer(telegramId: number): Promise<void>;
  menuInfo(livreur: string): Promise<Resultat>;
  courseInfo(livreur: string): Promise<Resultat>;
  creerLivreur(personne: string, momo: string, naissance: string, nom: string): Promise<Resultat>;
  ajouterDocument(personne: string, type: string, fichier: string): Promise<Resultat>;
  formationReussie(personne: string): Promise<Resultat>;
  consentement(personne: string, texte: "cgu" | "charte" | "colis_interdits" | "donnees", version: string): Promise<Resultat>;
  manque(personne: string): Promise<{ documents: string[]; formation: boolean; charte: boolean }>;
  decider(livreur: string, admin: string, decision: "valider" | "refuser", motif?: string): Promise<Resultat>;
  confirmerParrain(parrain: string, filleul: string): Promise<Resultat>;
  position(livreur: string, lon: number, lat: number, precisionM?: number, recueLe?: Date): Promise<Resultat>;
  travaille(livreur: string): Promise<Resultat>;
  arrete(livreur: string): Promise<Resultat>;
  /** `exclusif` : refuse s'il existe déjà une proposition ouverte pour cette course (utilisé par l'attribution). */
  creerProposition(course: string, livreur: string, exclusif?: boolean): Promise<Resultat>;
  repondre(livreur: string, reponse: "acceptee" | "refusee", proposition?: string): Promise<Resultat>;
  avancer(livreur: string, vers: "au_depart" | "recuperee" | "a_destination" | "livree", code?: string, sms?: boolean): Promise<Resultat>;
  probleme(livreur: string, resume?: string): Promise<Resultat>;
  admins(): Promise<string[]>;
  trouverPersonne(telephone: string): Promise<{ id: string; livreur_statut: string | null } | null>;
}

export function baseBotDepuisRpc(rpc: Rpc): BaseBot {
  const r = async (f: string, args: Record<string, unknown>) => (await rpc(f, args)) as any;
  return {
    async etatLire(tg) {
      return (await r("bot_etat_lire", { p_telegram_id: tg })) ?? null;
    },
    async etatEcrire(tg, nom, donnees, expireS) {
      await r("bot_etat_ecrire", { p_telegram_id: tg, p_nom: nom, p_donnees: donnees, p_expire_s: expireS ?? null });
    },
    async etatEffacer(tg) {
      await r("bot_etat_effacer", { p_telegram_id: tg });
    },
    menuInfo: (l) => r("bot_menu_info", { p_livreur: l }),
    courseInfo: (l) => r("bot_course_info", { p_livreur: l }),
    creerLivreur: (p, momo, naissance, nom) => r("inscription_creer_livreur", { p_personne: p, p_momo: momo, p_naissance: naissance, p_nom: nom }),
    ajouterDocument: (p, type, fichier) => r("inscription_ajouter_document", { p_personne: p, p_type: type, p_fichier: fichier }),
    formationReussie: (p) => r("inscription_formation_reussie", { p_personne: p }),
    consentement: (p, texte, version) => r("inscription_consentement", { p_personne: p, p_texte: texte, p_version: version }),
    manque: (p) => r("inscription_manque", { p_personne: p }),
    decider: (livreur, admin, decision, motif) => r("inscription_decider", { p_livreur: livreur, p_admin: admin, p_decision: decision, p_motif: motif ?? null }),
    confirmerParrain: (parrain, filleul) => r("inscription_confirmer_parrain", { p_parrain: parrain, p_filleul: filleul }),
    position: (l, lon, lat, precision, recueLe) =>
      r("livreur_enregistrer_position", {
        p_livreur: l,
        p_lon: lon,
        p_lat: lat,
        p_precision: precision ?? null,
        ...(recueLe ? { p_recue_le: recueLe.toISOString() } : {}),
      }),
    travaille: (l) => r("livreur_travaille", { p_livreur: l }),
    arrete: (l) => r("livreur_arrete", { p_livreur: l }),
    creerProposition: (course, livreur, exclusif) =>
      r("creer_proposition", { p_course: course, p_livreur: livreur, ...(exclusif ? { p_exclusive: true } : {}) }),
    repondre: (livreur, reponse, proposition) =>
      r("livreur_repondre_proposition", { p_livreur: livreur, p_reponse: reponse, p_proposition: proposition ?? null }),
    avancer: (livreur, vers, code, sms) => r("livreur_avancer_course", { p_livreur: livreur, p_vers: vers, p_code: code ?? null, p_sms: sms ?? false }),
    probleme: (livreur, resume) => r("livreur_signaler_probleme", { p_livreur: livreur, p_resume: resume ?? null }),
    async admins() {
      return ((await r("bot_admins", {})) as string[]) ?? [];
    },
    async trouverPersonne(tel) {
      return (await r("bot_trouver_personne", { p_telephone: tel })) ?? null;
    },
  };
}
