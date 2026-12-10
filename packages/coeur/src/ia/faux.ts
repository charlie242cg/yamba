// Fournisseur d'IA simulé : sert aux tests et au développement sans clé ni internet (section 16).
// Jamais importé par le code de production.
import { comprendreLocalement } from "./local";
import type { ContexteIA, FournisseurIA, MediaAudio, ReponseIA } from "./types";

export interface OptionsFauxIA {
  /** Remplace l'interprétation (par exemple pour simuler une IA qui renvoie n'importe quoi). */
  comprendre?: (entree: { texte: string; contexte: ContexteIA }) => unknown;
  repondre?: (entree: { texte: string; contexte: ContexteIA; faits: Record<string, unknown> }) => string;
  /** Transcriptions des vocaux, par identifiant de média. */
  transcriptions?: Record<string, string>;
  cout?: number;
}

export class FauxFournisseurIA implements FournisseurIA {
  readonly modele = "faux";
  enPanne = false;
  appels: Array<{ tache: "comprendre" | "repondre" | "transcrire"; entree: unknown }> = [];

  constructor(private readonly o: OptionsFauxIA = {}) {}

  private verifier() {
    if (this.enPanne) throw new Error("IA indisponible");
  }

  async comprendre(entree: { texte: string; contexte: ContexteIA }): Promise<ReponseIA<unknown>> {
    this.appels.push({ tache: "comprendre", entree });
    this.verifier();
    const valeur = this.o.comprendre ? this.o.comprendre(entree) : comprendreLocalement(entree.texte, entree.contexte);
    return { valeur, ...(this.o.cout !== undefined ? { coutFcfa: this.o.cout } : {}) };
  }

  async repondre(entree: { texte: string; contexte: ContexteIA; faits: Record<string, unknown> }): Promise<ReponseIA<string>> {
    this.appels.push({ tache: "repondre", entree });
    this.verifier();
    return { valeur: this.o.repondre ? this.o.repondre(entree) : "Voici ce que je sais.", ...(this.o.cout !== undefined ? { coutFcfa: this.o.cout } : {}) };
  }

  async transcrire(audio: MediaAudio): Promise<ReponseIA<string>> {
    this.appels.push({ tache: "transcrire", entree: audio });
    this.verifier();
    const t = audio.idFournisseur ? this.o.transcriptions?.[audio.idFournisseur] : undefined;
    if (t === undefined) throw new Error("Vocal non transcrit");
    return { valeur: t, ...(this.o.cout !== undefined ? { coutFcfa: this.o.cout } : {}) };
  }
}
