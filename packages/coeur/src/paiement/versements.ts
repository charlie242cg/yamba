import {
  ecrituresRemboursementPaye,
  ecrituresVersementCommercant,
  ecrituresVersementLivreur,
} from "../argent/operations";
import type { Ecriture } from "../argent/types";
import type { BasePaiement, ListeVersements, ResultatPaiement } from "./base";

/**
 * Listes à payer À LA MAIN (cahier, section 6.5). Le serveur ne paie jamais : il prépare la liste, l'administrateur paie
 * depuis son espace Yabetoo ou son téléphone, puis saisit la référence de chaque transaction.
 * Une ligne dont le numéro n'est pas celui enregistré (ou, pour un remboursement, celui du payeur) n'apparaît pas dans
 * `a_payer` : elle est signalée dans `a_verifier`, et la base refuse de la marquer payée.
 */
export async function listerVersementsAPayer(base: BasePaiement, jusqua?: Date): Promise<ListeVersements> {
  return base.versementsAPayer(jusqua);
}

const MOTIFS: Record<string, string> = {
  reference_manquante: "La référence de la transaction est obligatoire.",
  pas_administrateur: "Seul un administrateur peut saisir une référence.",
  inconnu: "Versement introuvable.",
  deja_paye: "Ce versement est déjà marqué payé.",
  retire: "Ce versement a été retiré de la liste.",
  numero_non_conforme: "Le numéro de cette ligne n'est pas celui qui est enregistré : à vérifier avant tout paiement.",
  versements_geles: "Les versements de ce livreur sont gelés (ticket en cours).",
  reference_deja_utilisee: "Cette référence a déjà servi pour un autre versement.",
  solde_insuffisant: "Le solde du compte est inférieur à ce montant : rien n'a été enregistré.",
  ecritures_invalides: "Les écritures calculées ne correspondent pas au versement.",
};

export const motifVersementRefuse = (code: string | undefined) => MOTIFS[code ?? ""] ?? "Saisie refusée.";

/**
 * Saisie de la référence d'une transaction payée à la main. Le versement passe à « payé » et le grand livre est écrit
 * dans la même transaction. Sans référence, rien n'est marqué payé.
 */
export async function enregistrerVersementPaye(
  base: BasePaiement,
  d: { versement: string; reference: string; admin: string },
): Promise<ResultatPaiement> {
  const reference = d.reference.trim();
  if (reference.length < 3) return { ok: false, code: "reference_manquante" };
  const v = await base.versementLire(d.versement);
  if (!v) return { ok: false, code: "inconnu" };

  let ecritures: Ecriture[];
  const [type, id] = v.compte.split(":") as [string, string];
  if (type === "client") ecritures = ecrituresRemboursementPaye({ reference, clientId: id, montant: v.montant });
  else if (type === "commercant") ecritures = ecrituresVersementCommercant({ reference, commercantId: id, montant: v.montant });
  else ecritures = ecrituresVersementLivreur({ reference, livreurId: id, montant: v.montant });

  return base.marquerVersementPaye({ versement: d.versement, reference, admin: d.admin, ecritures });
}
