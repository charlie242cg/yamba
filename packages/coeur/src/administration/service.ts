import { executerReglement, type BilanReglement } from "../argent/reglement";
import type { ParametresArgent } from "../argent/parametres";
import type { BasePaiement } from "../paiement/base";
import { enregistrerVersementPaye, listerVersementsAPayer, motifVersementRefuse } from "../paiement/versements";
import type { BaseAdministration, RapportJour, Reconciliation, Sante } from "./base";
import { comptabiliserEnAttente, comptabiliserLivraison, type IssueCompta } from "./compta";

export interface OptionsServiceAdministration {
  base: BaseAdministration;
  paiements: BasePaiement;
  /** Paramètres d'argent lus dans la base à chaque exécution (aucun chiffre en dur). */
  parametres: () => Promise<ParametresArgent>;
  /** Écrit à tous les administrateurs (Telegram). */
  avertirAdmins: (texte: string) => Promise<void>;
  /** Écrit à un livreur (Telegram, sinon SMS) ; absent = aucun message aux livreurs. */
  avertirLivreur?: (livreur: string, texte: string) => Promise<void>;
  /** Essai réel de l'IA (commande /ia) : renvoie le compte rendu à afficher, jamais une clé ni une adresse secrète. */
  testerIA?: () => Promise<string>;
  maintenant?: () => Date;
}

export interface Reponse {
  texte: string;
}

const LIBELLES_PROBLEMES: Record<string, string> = {
  paiements_bloques: "paiement(s) en attente depuis plus de 20 min",
  recherche_trop_longue: "course(s) sans livreur depuis plus de 10 min",
  livraisons_non_comptabilisees: "livraison(s) pas encore inscrite(s) dans le grand livre",
  envois_en_echec: "message(s) non envoyé(s) dans la dernière heure",
  alertes_graves_ouvertes: "alerte(s) grave(s) ouverte(s)",
};

const LIBELLES_ECARTS: Record<string, string> = {
  course_non_comptabilisee: "livraison(s) sans écritures",
  livree_sans_paiement: "course livrée sans paiement couvrant le prix",
  lot_desequilibre: "écritures d'une course qui ne tombent pas juste",
  versement_sans_ecriture: "versement payé sans sortie dans le grand livre",
  paiement_bloque: "paiement en attente depuis plus d'une heure",
};

const fcfa = (n: number) => `${new Intl.NumberFormat("fr-FR").format(n).replace(/[  ]/g, " ")} FCFA`;
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const courtId = (id: string) => id.slice(0, 8);

/** Jour calendaire de Brazzaville / Pointe-Noire (UTC+1) au format AAAA-MM-JJ. */
export function jourLocal(d: Date): string {
  return new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
}

export function texteRapport(r: RapportJour): string {
  return [
    `📊 Rapport du ${r.jour}`,
    `Courses : ${r.courses_creees} créées, ${r.courses_livrees} livrées, ${r.courses_annulees} annulées, ${r.courses_sans_livreur} sans livreur.`,
    `Chiffre d'affaires (courses livrées) : ${fcfa(r.chiffre_affaires)}.`,
    `Encaissé en ligne : ${fcfa(r.encaisse_en_ligne)}. Commission du jour : ${fcfa(r.commission)}.`,
    `Espèces actuellement chez les livreurs : ${fcfa(r.especes_chez_livreurs)}.`,
    `À verser aux livreurs : ${fcfa(r.a_verser_livreurs)}. Remboursements à payer : ${fcfa(r.remboursements_a_payer)}.`,
    `Livreurs : ${r.livreurs_actifs} actifs, ${r.livreurs_en_ligne} en ligne.`,
    `À traiter : ${r.tickets_ouverts} ticket(s), ${r.alertes_ouvertes} alerte(s).`,
  ].join("\n");
}

export function texteReconciliation(r: Reconciliation): string {
  if (r.sans_ecart) return `✅ Réconciliation du ${r.jour} : aucun écart (${r.livrees} course(s) livrée(s), toutes inscrites).`;
  const lignes = r.ecarts.map((e) => {
    const { type, ...reste } = e;
    const detail = Object.entries(reste)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
    return `• ${LIBELLES_ECARTS[type] ?? type}${detail ? ` (${detail})` : ""}`;
  });
  return `⚠️ Réconciliation du ${r.jour} : ${r.ecarts.length} écart(s).\n${lignes.join("\n")}`;
}

export function texteSante(s: Sante): string {
  if (s.ok) return "✅ Tout fonctionne : aucun problème détecté.";
  return `⚠️ À surveiller :\n${s.problemes.map((p) => `• ${p.nombre} ${LIBELLES_PROBLEMES[p.code] ?? p.code}`).join("\n")}`;
}

export function creerServiceAdministration(o: OptionsServiceAdministration) {
  const { base, paiements } = o;
  const maintenant = o.maintenant ?? (() => new Date());

  /** Inscrit tout de suite une course qui vient d'être livrée (le suivi de chaque minute rattrape ce qui aurait échoué). */
  async function comptabiliser(course: string): Promise<IssueCompta> {
    return comptabiliserLivraison(base, course, await o.parametres());
  }

  // ------------------------------------------------------------------------------------------ tâches planifiées

  /** Toutes les minutes : inscrit les livraisons dans le grand livre, puis contrôle la santé. */
  async function suivi(): Promise<{ comptabilisees: IssueCompta[]; sante: Sante; nouvellesAlertes: number }> {
    const p = await o.parametres();
    const comptabilisees = await comptabiliserEnAttente(base, p);
    let nouvelles = 0;
    for (const c of comptabilisees) {
      if (c.ok) continue;
      // Une même course en erreur n'alerte qu'une fois.
      const cree = await base.alerteCreer({
        gravite: 3,
        type: "comptabilisation",
        message: `Une course livrée n'a pas pu être inscrite dans le grand livre (${c.code}). Vérifiez-la avant le règlement du soir.`,
        detail: { course: c.course, code: c.code },
        cle: `comptabilisation:${c.course}`,
      });
      if (cree) {
        nouvelles++;
        await o.avertirAdmins(`🚨 Course livrée non comptabilisée (${c.code}). Réf. ${courtId(c.course)}. Tapez /alertes.`);
      }
    }
    const sante = await base.sante(maintenant());
    const heure = maintenant().toISOString().slice(0, 13); // une alerte par problème et par heure
    for (const pb of sante.problemes) {
      const cree = await base.alerteCreer({
        gravite: pb.code === "livraisons_non_comptabilisees" || pb.code === "paiements_bloques" ? 3 : 2,
        type: `sante:${pb.code}`,
        message: `${pb.nombre} ${LIBELLES_PROBLEMES[pb.code] ?? pb.code}`,
        detail: pb,
        cle: `sante:${pb.code}:${heure}`,
      });
      if (cree) {
        nouvelles++;
        await o.avertirAdmins(`⚠️ ${pb.nombre} ${LIBELLES_PROBLEMES[pb.code] ?? pb.code}.`);
      }
    }
    return { comptabilisees, sante, nouvellesAlertes: nouvelles };
  }

  /**
   * 20 h, la veille d'un jour de paiement : la liste à payer part chez l'administrateur, chaque livreur est prévenu.
   * Le serveur ne paie rien : il ne fait que préparer et informer.
   */
  async function veille(): Promise<{ total: number; lignes: number }> {
    const p = await o.parametres();
    const demain = new Date(maintenant().getTime() + 24 * 3_600_000);
    const nomJourDemain = JOURS[new Date(demain.getTime() + 3_600_000).getUTCDay()]!;
    if (!p.creneaux.jours.includes(nomJourDemain)) return { total: 0, lignes: 0 };
    const liste = await listerVersementsAPayer(paiements, new Date(demain.getTime() + 24 * 3_600_000));
    if (liste.a_payer.length === 0 && liste.a_verifier.length === 0) return { total: 0, lignes: 0 };
    await o.avertirAdmins(texteVersements(liste.a_payer, liste.a_verifier, liste.total, `Demain ${nomJourDemain} à ${p.creneaux.heure}`));
    if (o.avertirLivreur) {
      for (const l of liste.a_payer) {
        if (l.type !== "versement") continue;
        await o.avertirLivreur(l.beneficiaire, `Versement prévu ${nomJourDemain} : ${fcfa(l.montant)}.`);
      }
    }
    return { total: liste.total, lignes: liste.a_payer.length };
  }

  /** 23 h : dernier rattrapage des écritures, règlement, réconciliation, rapport. */
  async function soir(jour = jourLocal(maintenant())): Promise<{
    reglement: BilanReglement;
    reconciliation: Reconciliation;
    rapport: RapportJour;
  }> {
    const p = await o.parametres();
    const issues = await comptabiliserEnAttente(base, p, 1000);
    const reglement = await executerReglement(base.accesReglement(), jour, maintenant(), p);
    const reconciliation = await base.reconciliation(jour);
    const rapport = await base.rapportJour(jour);

    if (!reconciliation.sans_ecart) {
      const cree = await base.alerteCreer({
        gravite: 3,
        type: "reconciliation",
        message: `La réconciliation du ${jour} montre ${reconciliation.ecarts.length} écart(s).`,
        detail: { ecarts: reconciliation.ecarts },
        cle: `reconciliation:${jour}`,
      });
      if (cree) await o.avertirAdmins(texteReconciliation(reconciliation));
    }
    const echecs = issues.filter((i) => !i.ok).length;
    const regul = reglement.aRegulariser.length;
    await o.avertirAdmins(
      [
        texteRapport(rapport),
        `Règlement : ${reglement.versementsCrees.length} versement(s) préparé(s) pour ${fcfa(reglement.totalAVerser)}, ${regul} livreur(s) à régulariser.` +
          (reglement.sansNumero.length ? ` ${reglement.sansNumero.length} livreur(s) sans numéro mobile money.` : ""),
        reconciliation.sans_ecart ? texteReconciliation(reconciliation) : `⚠️ ${reconciliation.ecarts.length} écart(s) : tapez /reconciliation.`,
        echecs ? `🚨 ${echecs} course(s) n'ont pas pu être inscrites : tapez /alertes.` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
    return { reglement, reconciliation, rapport };
  }

  /** Nuit : efface les positions et messages trop anciens. */
  const purge = () => base.purger(maintenant());

  // ------------------------------------------------------------------------------------------ commandes de l'administrateur

  function texteVersements(
    aPayer: Array<{ id: string; type: string; nom?: string | null; numero: string; montant: number }>,
    aVerifier: Array<{ id: string; numero: string; montant: number; motif?: string }>,
    total: number,
    titre: string,
  ): string {
    if (aPayer.length === 0 && aVerifier.length === 0) return "Aucun versement ni remboursement à payer.";
    const l = aPayer.map(
      (v) => `${courtId(v.id)} · ${v.type === "remboursement" ? "remboursement" : "versement"} · ${v.nom ?? "?"} · ${v.numero} · ${fcfa(v.montant)}`,
    );
    const a = aVerifier.map((v) => `${courtId(v.id)} · ${v.numero} · ${fcfa(v.montant)} · ${motifVersementRefuse(v.motif)}`);
    return [
      `💸 ${titre}`,
      l.length ? l.join("\n") : "Rien à payer pour l'instant.",
      `Total à payer : ${fcfa(total)}.`,
      a.length ? `\n⛔ À vérifier avant tout paiement :\n${a.join("\n")}` : "",
      l.length ? "\nAprès paiement, tapez : /paye <code> <référence de la transaction>" : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  const AIDE = [
    "Commandes administrateur :",
    "/versements : ce qu'il faut payer à la main",
    "/paye <code> <référence> : marquer un versement payé",
    "/rapport : rapport du jour",
    "/reconciliation : contrôle des comptes du jour",
    "/alertes : alertes ouvertes",
    "/traite <code> : fermer une alerte",
    "/sante : état du système",
    "/ia : essai réel de l'IA (clé, adresse, modèle)",
  ].join("\n");

  /** Traite une commande « / » d'un administrateur. Renvoie null si le message n'en est pas une. */
  async function commande(texte: string, adminId: string): Promise<Reponse | null> {
    const t = texte.trim();
    if (!t.startsWith("/")) return null;
    if (!(await base.admins()).includes(adminId)) return null; // aucune commande pour les autres
    const [cmd, ...args] = t.split(/\s+/);
    switch (cmd!.toLowerCase().replace(/@\w+$/, "")) {
      case "/aide":
      case "/start":
        return { texte: AIDE };
      case "/versements": {
        const l = await listerVersementsAPayer(paiements);
        return { texte: texteVersements(l.a_payer, l.a_verifier, l.total, "À payer à la main") };
      }
      case "/paye": {
        const [code, ...ref] = args;
        const reference = ref.join(" ").trim();
        if (!code || !reference) return { texte: "Format : /paye <code> <référence de la transaction>" };
        const liste = await listerVersementsAPayer(paiements);
        const trouves = liste.a_payer.filter((v) => v.id.startsWith(code.toLowerCase()));
        if (trouves.length === 0) return { texte: "Code inconnu, ou ligne à vérifier : tapez /versements." };
        if (trouves.length > 1) return { texte: "Ce code correspond à plusieurs lignes : donnez plus de caractères." };
        const v = trouves[0]!;
        const r = await enregistrerVersementPaye(paiements, { versement: v.id, reference, admin: adminId });
        if (r.ok) return { texte: `✅ Enregistré : ${fcfa(v.montant)} à ${v.nom ?? v.numero}, référence ${reference}.` };
        return { texte: r.code === "solde_insuffisant" ? "⛔ Le solde du compte est inférieur à ce montant : rien n'a été enregistré." : `⛔ ${motifVersementRefuse(r.code)}` };
      }
      case "/rapport":
        return { texte: texteRapport(await base.rapportJour(args[0])) };
      case "/reconciliation":
        return { texte: texteReconciliation(await base.reconciliation(args[0])) };
      case "/sante":
        return { texte: texteSante(await base.sante(maintenant())) };
      case "/ia":
        return { texte: o.testerIA ? await o.testerIA() : "L'essai de l'IA n'est pas disponible." };
      case "/alertes": {
        const a = await base.alertesOuvertes();
        if (a.length === 0) return { texte: "✅ Aucune alerte ouverte." };
        return {
          texte: `${a.map((x) => `${courtId(x.id)} · ${x.gravite === 3 ? "🔴 " : ""}${x.message}`).join("\n")}\n\nPour fermer : /traite <code>`,
        };
      }
      case "/traite": {
        const code = args[0]?.toLowerCase();
        if (!code) return { texte: "Format : /traite <code>" };
        const trouvees = (await base.alertesOuvertes(200)).filter((x) => x.id.startsWith(code));
        if (trouvees.length !== 1) return { texte: trouvees.length === 0 ? "Code d'alerte inconnu." : "Plusieurs alertes correspondent : donnez plus de caractères." };
        await base.alerteTraiter(trouvees[0]!.id, adminId);
        return { texte: "✅ Alerte fermée." };
      }
      default:
        return { texte: `Commande inconnue.\n\n${AIDE}` };
    }
  }

  return { comptabiliser, suivi, veille, soir, purge, commande };
}

export type ServiceAdministration = ReturnType<typeof creerServiceAdministration>;
