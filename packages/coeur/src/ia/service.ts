import { filtrerSortie, TEXTE_TICKET } from "./filtre";
import { comprendreLocalement } from "./local";
import type { Comprehension, ContexteIA, FournisseurIA, MediaAudio } from "./types";
import { validerComprehension } from "./valider";

export interface LigneJournalIA {
  tache: "comprendre" | "repondre" | "transcrire";
  modele: string;
  entree: unknown;
  sortie: unknown;
  dureeMs: number;
  coutFcfa: number | null;
  /** L'IA a échoué ou dépassé le délai : le mode dégradé a répondu à sa place. */
  degrade: boolean;
}

/** Chaque appel est journalisé (section 10.4) : entrée, sortie, modèle, durée, coût. */
export interface JournalIA {
  enregistrer(l: LigneJournalIA): Promise<void>;
}

export interface OptionsServiceIA {
  fournisseur: FournisseurIA;
  journal: JournalIA;
  /** Délai maximal d'attente de l'IA, en ms. Au-delà, mode dégradé (section 8.6). Par défaut 8 s. */
  delaiMs?: number;
}

export type IssueComprehension = { comprehension: Comprehension; degrade: boolean };

function avecDelai<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("IA trop lente")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * Seul point d'entrée de l'IA pour le reste du système. Garanties :
 *  - la sortie de `comprendre` est toujours validée (intention connue, champs connus) ;
 *  - si l'IA est en panne ou trop lente, l'interprétation locale prend le relais (mode dégradé) ;
 *  - le texte libre de `repondre` passe par le filtre de sortie (aucune promesse, aucun numéro) ;
 *  - chaque appel laisse une ligne dans le journal, même en cas d'échec.
 */
export function creerServiceIA(o: OptionsServiceIA) {
  const delai = o.delaiMs ?? 8000;
  const noter = async (l: LigneJournalIA) => {
    try {
      await o.journal.enregistrer(l);
    } catch {
      /* Le journal ne doit jamais empêcher de répondre à un client. */
    }
  };

  return {
    async comprendre(texte: string, contexte: ContexteIA): Promise<IssueComprehension> {
      const debut = Date.now();
      try {
        const r = await avecDelai(o.fournisseur.comprendre({ texte, contexte }), delai);
        const comprehension = validerComprehension(r.valeur);
        await noter({ tache: "comprendre", modele: o.fournisseur.modele, entree: { texte, contexte }, sortie: comprehension, dureeMs: Date.now() - debut, coutFcfa: r.coutFcfa ?? null, degrade: false });
        return { comprehension, degrade: false };
      } catch (e) {
        const comprehension = comprendreLocalement(texte, contexte);
        await noter({ tache: "comprendre", modele: o.fournisseur.modele, entree: { texte, contexte }, sortie: { erreur: e instanceof Error ? e.message : String(e), repli: comprehension }, dureeMs: Date.now() - debut, coutFcfa: null, degrade: true });
        return { comprehension, degrade: true };
      }
    },

    /** `null` si l'IA ne peut pas répondre : l'appelant propose alors des boutons. Sinon le texte est déjà filtré. */
    async repondre(texte: string, contexte: ContexteIA, faits: Record<string, unknown>): Promise<{ texte: string; ticketAOuvrir: boolean } | null> {
      const debut = Date.now();
      try {
        const r = await avecDelai(o.fournisseur.repondre({ texte, contexte, faits }), delai);
        const f = filtrerSortie(r.valeur);
        await noter({ tache: "repondre", modele: o.fournisseur.modele, entree: { texte, contexte }, sortie: { texte: f.texte, remplace: f.remplace, raisons: f.raisons }, dureeMs: Date.now() - debut, coutFcfa: r.coutFcfa ?? null, degrade: false });
        return { texte: f.texte, ticketAOuvrir: f.remplace };
      } catch (e) {
        await noter({ tache: "repondre", modele: o.fournisseur.modele, entree: { texte, contexte }, sortie: { erreur: e instanceof Error ? e.message : String(e) }, dureeMs: Date.now() - debut, coutFcfa: null, degrade: true });
        return null;
      }
    },

    /** Transcrit un vocal. `null` en cas d'échec : le bot demande d'écrire le message. */
    async transcrire(audio: MediaAudio): Promise<string | null> {
      const debut = Date.now();
      try {
        const r = await avecDelai(o.fournisseur.transcrire(audio), delai);
        await noter({ tache: "transcrire", modele: o.fournisseur.modele, entree: { media: audio.idFournisseur ?? null }, sortie: { texte: r.valeur }, dureeMs: Date.now() - debut, coutFcfa: r.coutFcfa ?? null, degrade: false });
        return r.valeur;
      } catch (e) {
        await noter({ tache: "transcrire", modele: o.fournisseur.modele, entree: { media: audio.idFournisseur ?? null }, sortie: { erreur: e instanceof Error ? e.message : String(e) }, dureeMs: Date.now() - debut, coutFcfa: null, degrade: true });
        return null;
      }
    },
  };
}

export type ServiceIA = ReturnType<typeof creerServiceIA>;
export { TEXTE_TICKET };
