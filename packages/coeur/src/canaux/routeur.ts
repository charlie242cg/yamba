import { canalUtilisable, choisirCanal } from "./choix";
import { rendreModele } from "./modeles";
import type { ParametresCanaux } from "./parametres";
import { interpreterReponseNumerique, versTexteListe } from "./sms";
import type {
  Bouton,
  CanalMessage,
  ClavierTelegram,
  DemandeEnvoi,
  Fournisseurs,
  MessageUnifie,
  PersonneRoutage,
  ResultatFournisseur,
} from "./types";

export interface MessageStocke {
  id: string;
  personneId: string | null;
  canal: CanalMessage;
  contenu: string | null;
  media: Record<string, unknown> | null;
  creeLe: Date;
}

/** Accès aux données du routeur. Deux versions : Postgres (tests, serveur) et mémoire (tests du cœur). */
export interface AccesCanaux {
  /**
   * Enregistre un message reçu, en une seule opération : trouve ou crée la personne par son numéro, ignore un
   * `idExterne` déjà vu (`doublon`), et pour WhatsApp met à jour la fenêtre des 24 h.
   */
  enregistrerEntrant(m: MessageUnifie): Promise<{ messageId: string | null; personneId: string | null; doublon: boolean }>;
  personne(id: string): Promise<PersonneRoutage | null>;
  enregistrerSortant(s: { personneId: string; canal: CanalMessage; contenu: string; media: Record<string, unknown> }): Promise<string>;
  marquerEnvoi(id: string, r: { statut: "envoye" | "echec"; idExterne?: string; cout?: number }): Promise<void>;
  /** Dernier message sortant à boutons de cette personne auquel elle n'a pas encore répondu. */
  derniereQuestionOuverte(personneId: string): Promise<{ messageId: string; boutons: Bouton[] } | null>;
  /** Ajoute des champs au `media` d'un message (fusion, sans rien effacer). */
  fusionnerMedia(id: string, patch: Record<string, unknown>): Promise<void>;
  /** La personne a-t-elle écrit depuis cet instant ? */
  aReponduDepuis(personneId: string, depuis: Date): Promise<boolean>;
  lireMessage(id: string): Promise<MessageStocke | null>;
}

/** Ce qu'on garde du message reçu dans la colonne `media` : pièce jointe, position, bouton touché. */
export function mediaEntrant(m: MessageUnifie): Record<string, unknown> | null {
  const media: Record<string, unknown> = {
    ...(m.media ? { ...m.media } : {}),
    ...(m.position ? { position: m.position } : {}),
    ...(m.bouton ? { bouton: m.bouton } : {}),
  };
  return Object.keys(media).length > 0 ? media : null;
}

export type IssueReception =
  | { statut: "doublon" }
  | { statut: "recu"; messageId: string | null; personneId: string | null; message: MessageUnifie };

export type IssueEnvoi =
  | { statut: "envoye"; canal: CanalMessage; messageId: string; secoursPrevu: boolean }
  /** Aucun canal n'a pu partir : l'information reste sur la page de suivi. */
  | { statut: "suivi_seulement"; raison: string };

export type IssueSecours = "envoye" | "inutile" | "deja_traite" | "echec";

export interface OptionsRouteur {
  acces: AccesCanaux;
  fournisseurs: Fournisseurs;
  parametres: ParametresCanaux;
  /** Injectée pour les tests. */
  maintenant?: () => Date;
  /**
   * Le fournisseur WhatsApp ne sait pas envoyer de boutons : un message à boutons part comme une liste numérotée
   * (« Répondez 1, 2 ou 3 »), et un « 1 » reçu est rattaché à la dernière question, comme pour un SMS.
   */
  whatsappEnListe?: boolean;
}

export function creerRouteur(o: OptionsRouteur) {
  const { acces, fournisseurs, parametres } = o;
  const maintenant = o.maintenant ?? (() => new Date());
  const enListe = (canal: CanalMessage) => canal === "sms" || (canal === "whatsapp" && o.whatsappEnListe === true);

  async function tenter(
    canal: CanalMessage,
    p: PersonneRoutage,
    texte: string,
    boutons: Bouton[] | undefined,
    clavier?: ClavierTelegram,
    cle?: string,
  ): Promise<ResultatFournisseur> {
    const envoi = {
      telephone: p.telephone,
      telegramId: p.telegramId,
      texte: enListe(canal) ? versTexteListe(texte, boutons, canal !== "sms") : texte,
      ...(!enListe(canal) && boutons ? { boutons } : {}),
      ...(cle ? { cle } : {}),
      ...(canal === "telegram" && clavier ? { clavier } : {}),
    };
    try {
      return await fournisseurs[canal].envoyer(envoi);
    } catch (e) {
      return { ok: false, erreur: e instanceof Error ? e.message : String(e) };
    }
  }

  return {
    /** Entrée : enregistre le message (un `idExterne` déjà vu est ignoré) et rattache une réponse numérique par SMS. */
    async recevoir(m: MessageUnifie): Promise<IssueReception> {
      const r = await acces.enregistrerEntrant(m);
      if (r.doublon) return { statut: "doublon" };
      let message = m;
      if (enListe(m.canal) && !m.bouton && r.personneId && r.messageId) {
        const question = await acces.derniereQuestionOuverte(r.personneId);
        const choix = question ? interpreterReponseNumerique(m.texte, question.boutons) : null;
        if (question && choix) {
          message = { ...m, bouton: choix.id };
          await acces.fusionnerMedia(r.messageId, { bouton: choix.id, repond_a: question.messageId });
          await acces.fusionnerMedia(question.messageId, { repondu_par: r.messageId });
        }
      }
      return { statut: "recu", messageId: r.messageId, personneId: r.personneId, message };
    },

    /** Sortie : le cœur n'indique jamais le canal. */
    async envoyer(d: DemandeEnvoi): Promise<IssueEnvoi> {
      const p = await acces.personne(d.personneId);
      if (!p) throw new Error(`Personne inconnue : ${d.personneId}`);
      const rendu = rendreModele(d.modele, d.variables);
      const texte = rendu.texte;
      const boutons = d.boutons ?? rendu.boutons;
      let choix = choisirCanal(p, d.priorite ?? "normale", maintenant(), parametres);
      if (d.repondreSur && canalUtilisable(p, d.repondreSur, maintenant(), parametres)) {
        choix = { canal: d.repondreSur, secoursSms: false };
      }

      const essais: CanalMessage[] = choix.canal === "suivi" ? [] : [choix.canal];
      // Si le canal choisi échoue, le SMS prend le relais (quand le numéro l'accepte).
      if (choix.canal !== "sms" && choix.canal !== "suivi" && p.smsOk) essais.push("sms");
      if (essais.length === 0) return { statut: "suivi_seulement", raison: "aucun canal disponible pour ce numéro" };

      for (const canal of essais) {
        // Seuls les boutons de réponse comptent pour rattacher une réponse « 1 », « 2 » (pas les liens).
        const reponses = boutons?.filter((b) => !b.url);
        const media: Record<string, unknown> = { modele: d.modele, ...(reponses && reponses.length ? { boutons: reponses } : {}) };
        const secours = canal === choix.canal && choix.secoursSms;
        if (secours) media.secours_sms = "prevu";
        const messageId = await acces.enregistrerSortant({ personneId: p.id, canal, contenu: texte, media });
        const r = await tenter(canal, p, texte, boutons, d.clavier, messageId);
        await acces.marquerEnvoi(messageId, {
          statut: r.ok ? "envoye" : "echec",
          ...(r.idExterne ? { idExterne: r.idExterne } : {}),
          ...(r.cout !== undefined ? { cout: r.cout } : {}),
        });
        if (r.ok) return { statut: "envoye", canal, messageId, secoursPrevu: secours };
      }
      return { statut: "suivi_seulement", raison: "tous les envois ont échoué" };
    },

    /**
     * À appeler une fois le délai écoulé (20 s) pour une proposition : si le livreur n'a pas répondu, le même message
     * part par SMS. Rejouable : un secours déjà traité n'est jamais renvoyé.
     */
    async executerSecours(messageId: string): Promise<IssueSecours> {
      const m = await acces.lireMessage(messageId);
      if (!m || !m.personneId) return "inutile";
      const etat = m.media?.secours_sms;
      if (etat === "envoye" || etat === "inutile") return "deja_traite";
      if (etat !== "prevu") return "inutile";

      const reponse = await acces.aReponduDepuis(m.personneId, m.creeLe);
      if (reponse) {
        await acces.fusionnerMedia(messageId, { secours_sms: "inutile" });
        return "inutile";
      }
      const p = await acces.personne(m.personneId);
      if (!p || !p.smsOk) {
        await acces.fusionnerMedia(messageId, { secours_sms: "inutile" });
        return "inutile";
      }
      const boutons = (m.media?.boutons as Bouton[] | undefined) ?? undefined;
      const sortant = await acces.enregistrerSortant({
        personneId: p.id,
        canal: "sms",
        contenu: m.contenu ?? "",
        media: { ...(m.media?.modele ? { modele: m.media.modele } : {}), ...(boutons ? { boutons } : {}), secours_de: messageId },
      });
      const r = await tenter("sms", p, m.contenu ?? "", boutons, undefined, sortant);
      await acces.marquerEnvoi(sortant, {
        statut: r.ok ? "envoye" : "echec",
        ...(r.idExterne ? { idExterne: r.idExterne } : {}),
        ...(r.cout !== undefined ? { cout: r.cout } : {}),
      });
      if (!r.ok) return "echec";
      await acces.fusionnerMedia(messageId, { secours_sms: "envoye" });
      return "envoye";
    },
  };
}

export type Routeur = ReturnType<typeof creerRouteur>;
