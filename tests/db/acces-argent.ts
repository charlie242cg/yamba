import type pg from "pg";
import { lireParametresArgent, type AccesReglement, type Ecriture, type ParametresArgent } from "../../packages/coeur/src";
import { accesPg } from "./acces-pg";

/** Enregistre un lot d'écritures par la fonction de la base ; renvoie le nombre de lignes réellement créées. */
export async function poster(c: pg.Client, ecritures: readonly Ecriture[]): Promise<number> {
  const json = ecritures.map((e) => ({
    compte: e.compte,
    montant: e.montant,
    type: e.type,
    cle_unique: e.cleUnique,
    course_id: e.courseId ?? null,
    paiement_id: e.paiementId ?? null,
  }));
  const r = await c.query("select public.poster_ecritures($1::jsonb) as nb", [JSON.stringify(json)]);
  return r.rows[0].nb as number;
}

/** Solde d'un compte (somme de ses écritures). */
export async function solde(c: pg.Client, compte: string): Promise<number> {
  const r = await c.query("select public.solde_compte($1) as s", [compte]);
  return Number(r.rows[0].s);
}

/** Paramètres d'argent tels qu'ils sont dans la base. */
export async function parametresArgentBase(c: pg.Client): Promise<ParametresArgent> {
  const { valeurs } = await accesPg(c).lireParametres();
  return lireParametresArgent(valeurs);
}

/** Accès du règlement quotidien : soldes des livreurs et versements en attente, lus dans la base. */
export function accesReglementPg(c: pg.Client): AccesReglement {
  return {
    async lignes() {
      const r = await c.query(
        `select l.personne_id as id,
                coalesce(s.solde, 0)::bigint as solde,
                coalesce(v.en_attente, 0)::bigint as en_attente,
                l.momo
           from public.livreurs l
           left join public.soldes_comptes s on s.compte = 'livreur:' || l.personne_id
           left join (select beneficiaire_id, sum(montant) as en_attente
                        from public.versements
                       where type = 'versement' and statut in ('du', 'en_liste')
                       group by beneficiaire_id) v on v.beneficiaire_id = l.personne_id`,
      );
      return r.rows.map((x) => ({ livreurId: x.id, solde: Number(x.solde), enAttente: Number(x.en_attente), momo: x.momo }));
    },
    async creerVersement(v) {
      const r = await c.query(
        `insert into public.versements (beneficiaire_id, numero, montant, type, statut, creneau, cle_unique)
         values ($1, $2, $3, 'versement', 'du', $4, $5)
         on conflict (cle_unique) do nothing
         returning id`,
        [v.livreurId, v.numero, v.montant, v.creneau, v.cleUnique],
      );
      return r.rowCount === 1;
    },
  };
}
