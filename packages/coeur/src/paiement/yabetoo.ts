/**
 * Client de l'API de paiement Yabetoo. SEUL fichier qui connaît la forme de ses requêtes.
 *
 * Mode d'intégration : serveur à serveur (« payment intents »). Il n'y a ni page hébergée ni lien : le client reçoit
 * une demande sur son téléphone (Mobile Money) et saisit son code secret.
 *
 * RÈGLE (cahier, section 6.5) : ce client ne SAIT QUE encaisser et relire. Trois appels, pas un de plus :
 *   - créer une intention de paiement ;
 *   - la confirmer (c'est ce qui déclenche la demande sur le téléphone) ;
 *   - la relire (pour vérifier le statut et le montant).
 * Aucune fonction de remboursement, de versement ou de transfert n'existe ici. Un test le vérifie.
 *
 * Les formes de réponse viennent du guide d'intégration fourni (observées en bac à sable) : le code accepte
 * plusieurs variantes (camelCase ou snake_case, charges à plat ou imbriquées). À revérifier avec une vraie clé.
 */

export type OperateurMobileMoney = "mtn" | "airtel";
export type StatutIntention = "succeeded" | "pending" | "failed";

export type Echec = { ok: false; erreur: string };

export interface Yabetoo {
  creerIntention(d: {
    montant: number;
    description?: string;
    metadata?: Record<string, string>;
  }): Promise<{ ok: true; id: string; clientSecret: string } | Echec>;
  /** Déclenche la demande sur le téléphone du payeur. Peut durer 30 à 60 secondes. */
  confirmer(d: {
    intentId: string;
    clientSecret: string;
    msisdn: string;
    operateur: OperateurMobileMoney;
  }): Promise<{ ok: true; statut: StatutIntention; chargeId?: string; messageEchec?: string } | Echec>;
  lire(intentId: string): Promise<{ ok: true; statut: StatutIntention; chargeId?: string; montant?: number } | Echec>;
}

export interface OptionsYabetoo {
  cleSecrete: string;
  /** Bac à sable par défaut ; la production se choisit en changeant cette seule adresse. */
  urlBase: string;
  /** Adresse exigée par l'API pour le reçu (le payeur ne la voit pas). Une vraie adresse du domaine de Yamba. */
  emailRecu: string;
  fetchImpl?: typeof fetch;
  delaiCourtMs?: number;
  delaiConfirmationMs?: number;
}

/** Le numéro au format Yabetoo : « 242 » + numéro local AVEC son 0 initial (« +242065607120 » → « 242065607120 »). */
export function versMsisdnCongo(telephone: string): string | null {
  const chiffres = telephone.replace(/^\+/, "");
  return /^2420\d{8}$/.test(chiffres) ? chiffres : null;
}

export function normaliserStatut(brut: unknown): StatutIntention {
  const s = String(brut ?? "").toLowerCase();
  if (["succeeded", "success", "completed", "paid"].includes(s)) return "succeeded";
  if (["failed", "canceled", "cancelled", "declined", "rejected"].includes(s)) return "failed";
  return "pending";
}

const objet = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});

function chargeDe(corps: Record<string, any>): string | undefined {
  const c = corps.chargeId ?? corps.charge_id ?? corps.latest_charge ?? corps.charges?.[0]?.id ?? corps.charges?.data?.[0]?.id;
  return typeof c === "string" && c ? c : undefined;
}

function montantDe(corps: Record<string, any>): number | undefined {
  const brut = corps.amount ?? corps.amount_received ?? corps.amountReceived;
  const n = typeof brut === "string" ? Number(brut) : brut;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

export function creerYabetoo(o: OptionsYabetoo): Yabetoo {
  const appeler = o.fetchImpl ?? fetch;
  const base = o.urlBase.replace(/\/+$/, "");
  const court = o.delaiCourtMs ?? 15_000;
  const long = o.delaiConfirmationMs ?? 60_000;

  async function requete(methode: "GET" | "POST", chemin: string, corps: unknown, delaiMs: number) {
    const controle = new AbortController();
    const minuteur = setTimeout(() => controle.abort(), delaiMs);
    try {
      const r = await appeler(`${base}${chemin}`, {
        method: methode,
        headers: { authorization: `Bearer ${o.cleSecrete}`, "content-type": "application/json" },
        ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
        signal: controle.signal,
      });
      const json = objet(await r.json().catch(() => ({})));
      if (!r.ok) {
        const message = json.message ?? json.error?.message ?? json.error;
        return { ok: false as const, erreur: `Yabetoo : réponse ${r.status}${typeof message === "string" ? ` (${message})` : ""}` };
      }
      return { ok: true as const, corps: json };
    } catch (e) {
      return { ok: false as const, erreur: `Yabetoo injoignable : ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      clearTimeout(minuteur);
    }
  }

  return {
    async creerIntention({ montant, description, metadata }) {
      if (!Number.isInteger(montant) || montant <= 0) return { ok: false, erreur: "Montant invalide" };
      const r = await requete(
        "POST",
        "/v1/payment-intents",
        {
          amount: String(montant), // l'API exige une chaîne
          currency: "xaf",
          ...(description ? { description } : {}),
          ...(metadata ? { metadata } : {}),
        },
        court,
      );
      if (!r.ok) return r;
      const id = r.corps.id;
      const secret = r.corps.clientSecret ?? r.corps.client_secret;
      if (typeof id !== "string" || !id.startsWith("pi_") || typeof secret !== "string") {
        return { ok: false, erreur: "Yabetoo : réponse d'intention incomplète" };
      }
      return { ok: true, id, clientSecret: secret };
    },

    async confirmer({ intentId, clientSecret, msisdn, operateur }) {
      if (!/^pi_[A-Za-z0-9_]+$/.test(intentId)) return { ok: false, erreur: "Identifiant d'intention invalide" };
      const r = await requete(
        "POST",
        `/v1/payment-intents/${intentId}/confirm`,
        {
          client_secret: clientSecret,
          first_name: "Client",
          last_name: "Yamba",
          receipt_email: o.emailRecu,
          payment_method_data: { type: "momo", momo: { country: "cg", msisdn, operator_name: operateur } },
        },
        long,
      );
      if (!r.ok) return r;
      const message = r.corps.failure_message ?? r.corps.failureMessage ?? r.corps.message;
      const chargeId = chargeDe(r.corps);
      return {
        ok: true,
        statut: normaliserStatut(r.corps.status),
        ...(chargeId ? { chargeId } : {}),
        ...(typeof message === "string" ? { messageEchec: message } : {}),
      };
    },

    async lire(intentId) {
      if (!/^pi_[A-Za-z0-9_]+$/.test(intentId)) return { ok: false, erreur: "Identifiant d'intention invalide" };
      const r = await requete("GET", `/v1/payment-intents/${intentId}`, undefined, court);
      if (!r.ok) return r;
      const chargeId = chargeDe(r.corps);
      const montant = montantDe(r.corps);
      return {
        ok: true,
        statut: normaliserStatut(r.corps.status),
        ...(chargeId ? { chargeId } : {}),
        ...(montant !== undefined ? { montant } : {}),
      };
    },
  };
}
