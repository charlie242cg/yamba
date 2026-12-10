import type { OperateurMobileMoney, StatutIntention, Yabetoo } from "./yabetoo";

interface IntentionFausse {
  id: string;
  montant: number;
  secret: string;
  statut: StatutIntention;
  chargeId?: string;
  msisdn?: string;
  operateur?: OperateurMobileMoney;
  montantAnnonce?: number;
}

/**
 * Version simulée de Yabetoo pour les tests et le développement (cahier, section 16) : aucun réseau, aucune clé.
 * Elle garde chaque appel dans `appels`, ce qui permet de vérifier qu'aucun appel d'envoi d'argent n'existe.
 */
export class FauxYabetoo implements Yabetoo {
  readonly intentions = new Map<string, IntentionFausse>();
  readonly appels: Array<{ methode: "creer" | "confirmer" | "lire"; intentId?: string }> = [];
  /** Ce que renvoie la confirmation : réussite immédiate, échec, attente, ou coupure réseau. */
  confirmation: "succeeded" | "failed" | "pending" | "reseau" = "succeeded";
  /** Toutes les opérations échouent (Yabetoo en panne). */
  enPanne = false;
  /** Seule la création d'intention échoue. */
  creationImpossible = false;
  /** La relecture ne donne pas de montant (forme de réponse inattendue). */
  sansMontant = false;
  private n = 0;

  async creerIntention(d: { montant: number }) {
    this.appels.push({ methode: "creer" });
    if (this.enPanne || this.creationImpossible) return { ok: false as const, erreur: "Yabetoo en panne (simulation)" };
    this.n += 1;
    const id = `pi_faux_${this.n}`;
    const secret = `${id}_secret_${this.n}`;
    this.intentions.set(id, { id, montant: d.montant, secret, statut: "pending" });
    return { ok: true as const, id, clientSecret: secret };
  }

  async confirmer(d: { intentId: string; clientSecret: string; msisdn: string; operateur: OperateurMobileMoney }) {
    this.appels.push({ methode: "confirmer", intentId: d.intentId });
    const i = this.intentions.get(d.intentId);
    if (this.enPanne || this.confirmation === "reseau") return { ok: false as const, erreur: "Yabetoo injoignable (simulation)" };
    if (!i || i.secret !== d.clientSecret) return { ok: false as const, erreur: "Yabetoo : réponse 401" };
    i.msisdn = d.msisdn;
    i.operateur = d.operateur;
    i.statut = this.confirmation;
    if (i.statut === "succeeded") i.chargeId = `ch_faux_${i.id}`;
    return { ok: true as const, statut: i.statut, ...(i.chargeId ? { chargeId: i.chargeId } : {}) };
  }

  async lire(intentId: string) {
    this.appels.push({ methode: "lire", intentId });
    const i = this.intentions.get(intentId);
    if (this.enPanne) return { ok: false as const, erreur: "Yabetoo injoignable (simulation)" };
    if (!i) return { ok: false as const, erreur: "Yabetoo : réponse 404" };
    const montant = i.montantAnnonce ?? i.montant;
    return {
      ok: true as const,
      statut: i.statut,
      ...(i.chargeId ? { chargeId: i.chargeId } : {}),
      ...(this.sansMontant ? {} : { montant }),
    };
  }

  // --- Aides de test : ce que fait le client sur son téléphone, après coup.
  valider(intentId: string) {
    const i = this.intentions.get(intentId)!;
    i.statut = "succeeded";
    i.chargeId = `ch_faux_${i.id}`;
  }
  refuser(intentId: string) {
    this.intentions.get(intentId)!.statut = "failed";
  }
  /** Yabetoo annonce un autre montant que celui demandé (anomalie à ne jamais valider). */
  annoncerMontant(intentId: string, montant: number) {
    this.intentions.get(intentId)!.montantAnnonce = montant;
  }
}
