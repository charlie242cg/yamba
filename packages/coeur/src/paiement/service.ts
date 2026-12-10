import type { BasePaiement, InfoNotification } from "./base";
import { versMsisdnCongo, type OperateurMobileMoney, type Yabetoo } from "./yabetoo";

export type IssuePaiement = "confirme" | "echoue" | "expire" | "tardif";

export interface OptionsServicePaiement {
  base: BasePaiement;
  yabetoo: Yabetoo;
  /**
   * Exécute la confirmation (30 à 60 s chez Yabetoo) sans faire attendre le client : `after()` sur le site.
   * Par défaut on attend la fin (tests, scripts).
   */
  arrierePlan?: (travail: Promise<unknown>) => void;
  /** Appelé quand un paiement a un résultat : le bot écrit au client. */
  surResultat?: (issue: IssuePaiement, info: InfoNotification) => Promise<void>;
  /** Alerte les administrateurs (texte libre, sans donnée sensible). */
  alerter?: (texte: string) => Promise<void>;
  journaliser?: (message: string) => void;
  maintenant?: () => Date;
}

export type ResultatDemande =
  | { ok: true; paiement: string; demarrer: () => void }
  | { ok: false; code: "deja_en_cours" | "deja_paye" | "statut" | "indisponible" | "numero_invalide" | "operateur_inconnu" };

export type ResultatVerification =
  | { etat: "confirme" | "echoue" | "expire" | "en_attente" | "deja_traite" | "tardif" }
  | { etat: "montant_different" | "injoignable" | "inconnu" | "sans_reference" };

export function creerServicePaiement(o: OptionsServicePaiement) {
  const { base, yabetoo } = o;
  const journaliser = o.journaliser ?? ((m: string) => console.error(m));
  const maintenant = o.maintenant ?? (() => new Date());
  const arrierePlan = o.arrierePlan ?? ((t: Promise<unknown>) => void t);

  async function prevenir(issue: IssuePaiement, paiement: string) {
    if (!o.surResultat) return;
    try {
      const info = await base.notificationInfo(paiement);
      if (info) await o.surResultat(issue, info);
    } catch (e) {
      journaliser(`Paiement ${paiement} : message au client impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function alerter(texte: string) {
    try {
      await o.alerter?.(texte);
    } catch (e) {
      journaliser(`Paiement : alerte impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Revérifie un paiement auprès de Yabetoo et conclut. C'est le SEUL chemin qui confirme un paiement : ni le message
   * « payé », ni le corps d'une notification, ni la réponse de la confirmation ne suffisent (section 6.1).
   */
  async function verifier(paiementId: string): Promise<ResultatVerification> {
    const p = await base.lire({ id: paiementId });
    if (!p) return { etat: "inconnu" };
    if (p.statut === "confirme") return { etat: "deja_traite" };
    if (!p.reference) return { etat: "sans_reference" };

    const intention = await yabetoo.lire(p.reference);
    if (!intention.ok) {
      journaliser(`Paiement ${p.id} : relecture impossible : ${intention.erreur}`);
      return { etat: "injoignable" };
    }

    if (intention.statut === "succeeded") {
      if (intention.montant !== undefined && intention.montant !== p.montant) {
        await alerter(`Paiement ${p.id} : Yabetoo annonce ${intention.montant} FCFA au lieu de ${p.montant}. Rien n'a été validé.`);
        return { etat: "montant_different" };
      }
      const r = await base.confirmer(p.id, intention.chargeId, intention.montant);
      if (!r.ok) {
        if (r.code === "montant_different") return { etat: "montant_different" };
        journaliser(`Paiement ${p.id} : confirmation refusée par la base : ${r.code ?? "?"}`);
        return { etat: "inconnu" };
      }
      if (r.deja) return { etat: "deja_traite" };
      if (r.suite === "tardif") {
        await alerter(`Paiement tardif de ${p.montant} FCFA : la course était déjà « ${r.statut} ». Un ticket est ouvert.`);
        await prevenir("tardif", p.id);
        return { etat: "tardif" };
      }
      await prevenir("confirme", p.id);
      return { etat: "confirme" };
    }

    if (intention.statut === "failed") {
      if (p.statut !== "en_attente") return { etat: "deja_traite" };
      const r = await base.echouer(p.id);
      if (r.ok && !r.deja) await prevenir("echoue", p.id);
      return { etat: "echoue" };
    }
    return { etat: "en_attente" };
  }

  /** Crée la demande de paiement. Le montant vient de la base (devis), jamais de l'appelant. */
  async function demander(d: { course: string; payeurTel: string; operateur: OperateurMobileMoney }): Promise<ResultatDemande> {
    const msisdn = versMsisdnCongo(d.payeurTel);
    if (!msisdn) return { ok: false, code: "numero_invalide" };
    if (d.operateur !== "mtn" && d.operateur !== "airtel") return { ok: false, code: "operateur_inconnu" };

    const c = await base.creer(d.course, d.payeurTel, d.operateur);
    if (!c.ok) {
      const code = c.code === "deja_en_cours" || c.code === "deja_paye" || c.code === "statut" ? c.code : "indisponible";
      return { ok: false, code };
    }
    const paiement = c.paiement as string;

    const intention = await yabetoo.creerIntention({
      montant: c.montant as number,
      description: `Yamba - course ${c.numero as string}`,
      metadata: { paiement_id: paiement, course: String(c.numero) },
    });
    if (!intention.ok) {
      journaliser(`Paiement ${paiement} : intention impossible : ${intention.erreur}`);
      await base.echouer(paiement);
      return { ok: false, code: "indisponible" };
    }
    // L'identifiant est mémorisé AVANT de confirmer : si la confirmation se perd, la notification retrouve le paiement.
    await base.lierReference(paiement, intention.id);

    // La confirmation (30 à 60 s chez Yabetoo) ne part qu'à l'appel de `demarrer()`, une fois le client prévenu : ainsi
    // le message « demande envoyée » précède toujours le message de résultat.
    let demarre = false;
    const demarrer = () => {
      if (demarre) return;
      demarre = true;
      arrierePlan(
        (async () => {
          const confirmation = await yabetoo.confirmer({
            intentId: intention.id,
            clientSecret: intention.clientSecret,
            msisdn,
            operateur: d.operateur,
          });
          if (!confirmation.ok) {
            // Un échec réseau ne prouve pas que le paiement a échoué (la demande est peut-être partie) :
            // on ne conclut rien, la notification ou la revérification périodique tranchera.
            journaliser(`Paiement ${paiement} : confirmation sans réponse : ${confirmation.erreur}`);
            return;
          }
          await verifier(paiement);
        })().catch((e) => journaliser(`Paiement ${paiement} : ${e instanceof Error ? e.message : String(e)}`)),
      );
    };
    return { ok: true, paiement, demarrer };
  }

  /** Notification de Yabetoo (déjà authentifiée par sa signature) : on relit l'intention, on ne croit pas le corps. */
  async function traiterNotification(intentId: string): Promise<{ trouve: boolean; resultat?: ResultatVerification }> {
    const p = await base.lire({ reference: intentId });
    if (!p) return { trouve: false };
    return { trouve: true, resultat: await verifier(p.id) };
  }

  /** Filet de sécurité : revérifie les paiements en attente, puis expire ceux dont le délai est dépassé. */
  async function tick() {
    const sortie = { verifies: 0, confirmes: 0, echoues: 0, expires: 0, erreurs: 0 };
    for (const p of await base.enAttente(maintenant())) {
      try {
        // « Peut expirer » : Yabetoo a répondu que rien n'est abouti, ou il n'y a jamais eu d'intention chez lui.
        // Jamais d'expiration sans réponse de Yabetoo : un paiement peut être réussi sans que nous le sachions.
        let peutExpirer = !p.reference;
        if (p.reference && (p.a_verifier || p.expire)) {
          sortie.verifies += 1;
          const r = await verifier(p.id);
          if (r.etat === "confirme" || r.etat === "tardif") sortie.confirmes += 1;
          if (r.etat === "echoue") sortie.echoues += 1;
          peutExpirer = r.etat === "en_attente";
        }
        if (peutExpirer && p.expire) {
          const r = await base.expirer(p.id);
          if (r.ok && !r.deja) {
            sortie.expires += 1;
            await prevenir("expire", p.id);
          }
        }
      } catch (e) {
        sortie.erreurs += 1;
        journaliser(`Paiement ${p.id} : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return sortie;
  }

  return { demander, verifier, traiterNotification, tick };
}

export type ServicePaiement = ReturnType<typeof creerServicePaiement>;
