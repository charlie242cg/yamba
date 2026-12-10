import pg from "pg";
import { describe, expect, it } from "vitest";
import { ETATS_COURSE } from "../../packages/coeur/src/etats";
import {
  URL_BASE,
  attendreErreur,
  commeRole,
  commeRoleEnErreur,
  creerCourse,
  creerLivreur,
  creerPersonne,
  dansTransaction,
} from "./aide";

// Les 23 tables de la section 13 (noms sans accents) + `transitions_course` (étape 3, états d'une course)
// + `bot_etats` et `bot_tentatives_code` (étape 6, conversation du bot et essais de code de remise)
// + `conversations_client` et `commandes_perdues` (étape 8, parcours du client)
// + `alertes_admin` (étape 10, alertes de l'administrateur).
const TABLES_ATTENDUES = [
  "alertes_admin", "arrets", "bot_etats", "bot_tentatives_code", "commandes_perdues", "commercants", "consentements",
  "conversations_client", "courses", "devis", "documents_livreur",
  "ecritures", "evenements_course", "fiches_confiance", "incidents", "journal_ia", "livreurs",
  "messages", "modeles_messages", "notes", "paiements", "parametres", "personnes", "positions",
  "propositions", "tickets", "transitions_course", "versements", "zones",
];

const TABLES_ARGENT = ["ecritures", "paiements", "versements"];

describe("schéma : les 23 tables de la section 13 et la table des transitions", () => {
  it("existent toutes, et il n'y en a pas d'autres dans public", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query("select tablename from pg_tables where schemaname = 'public' order by 1");
      expect(r.rows.map((x) => x.tablename)).toEqual([...TABLES_ATTENDUES].sort());
    });
  });

  it("portent toutes cree_le et modifie_le", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query(
        `select t.tablename from pg_tables t
         where t.schemaname = 'public'
           and t.tablename <> 'bot_tentatives_code' -- journal d'essais, jamais modifié : pas de modifie_le
           and (select count(*) from information_schema.columns k
                where k.table_schema = 'public' and k.table_name = t.tablename
                  and k.column_name in ('cree_le', 'modifie_le')) <> 2`,
      );
      expect(r.rows).toEqual([]);
    });
  });

  it("la base travaille en heure de Brazzaville", async () => {
    const c = new pg.Client({ connectionString: URL_BASE });
    await c.connect();
    try {
      const r = await c.query("show timezone");
      expect(r.rows[0].TimeZone).toBe("Africa/Brazzaville");
    } finally {
      await c.end();
    }
  });

  it("PostGIS fonctionne (zone, point, couverture)", async () => {
    await dansTransaction(async (c) => {
      await c.query(
        `insert into public.zones (nom, ville, polygone) values ('essai', 'brazzaville',
           ST_GeogFromText('MULTIPOLYGON(((15.2 -4.3, 15.3 -4.3, 15.3 -4.2, 15.2 -4.2, 15.2 -4.3)))'))`,
      );
      const r = await c.query(
        `select
           count(*) filter (where ST_Intersects(polygone, ST_GeogFromText('POINT(15.25 -4.25)'))) as dedans,
           count(*) filter (where ST_Intersects(polygone, ST_GeogFromText('POINT(16 -4.25)'))) as dehors
         from public.zones where nom = 'essai'`,
      );
      expect(Number(r.rows[0].dedans)).toBe(1);
      expect(Number(r.rows[0].dehors)).toBe(0);
    });
  });

  it("l'enum statut_course est identique à la liste du cœur", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query("select unnest(enum_range(null::public.statut_course))::text as v");
      expect(r.rows.map((x) => x.v)).toEqual([...ETATS_COURSE]);
    });
  });
});

describe("accès : un utilisateur anonyme ne lit aucune table (critère d'acceptation)", () => {
  it("le RLS est activé sur toutes les tables", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query(
        "select tablename from pg_tables where schemaname = 'public' and not rowsecurity",
      );
      expect(r.rows).toEqual([]);
    });
  });

  for (const role of ["anon", "authenticated"]) {
    it(`${role} est refusé en lecture sur chaque table, même quand elle contient des lignes`, async () => {
      await dansTransaction(async (c) => {
        await creerCourse(c); // de quoi lire, si le refus ne tenait pas
        for (const table of [...TABLES_ATTENDUES, "parametres_actifs"]) {
          const e = await commeRoleEnErreur(c, role, `select * from public.${table} limit 1`);
          expect(e.code, `${role} lit ${table}`).toBe("42501");
        }
      });
    });

    it(`${role} ne peut ni écrire ni appeler les fonctions d'argent`, async () => {
      await dansTransaction(async (c) => {
        for (const table of TABLES_ARGENT) {
          const e = await commeRoleEnErreur(c, role, `delete from public.${table}`);
          expect(e.code, `${role} supprime dans ${table}`).toBe("42501");
        }
        const e1 = await commeRoleEnErreur(
          c, role, "insert into public.ecritures (compte, montant, type, cle_unique) values ('reserve', 1, 't', 'x')");
        expect(e1.code).toBe("42501");
        const e2 = await commeRoleEnErreur(
          c, role, "select public.definir_parametre('prix.moto.prix_km', '1'::jsonb, null)");
        expect(e2.code).toBe("42501");
      });
    });
  }

  it("le serveur (service_role) lit bien les tables : les droits ne sont pas trop serrés", async () => {
    await dansTransaction(async (c) => {
      const r = await commeRole(c, "service_role", "select count(*)::int as n from public.parametres");
      expect(r.rows[0].n).toBeGreaterThan(80);
    });
  });

  it("le serveur peut créer des courses et ajouter des écritures et des paramètres", async () => {
    await dansTransaction(async (c) => {
      const exp = await creerPersonne(c);
      await commeRole(c, "service_role",
        "insert into public.courses (expediteur_id, canal_origine) values ($1, 'whatsapp')", [exp]);
      await commeRole(c, "service_role",
        "insert into public.ecritures (compte, montant, type, cle_unique) values ('reserve', 10, 't', 'srv-1')");
      const r = await commeRole(c, "service_role",
        "select public.definir_parametre('prix.moto.prix_km', '260'::jsonb, null, 'essai') as v");
      expect(r.rows[0].v).toBeTruthy();
    });
  });

  it("même la clé de service ne peut ni modifier ni supprimer le grand livre", async () => {
    await dansTransaction(async (c) => {
      await c.query("insert into public.ecritures (compte, montant, type, cle_unique) values ('reserve', 10, 't', 'srv-2')");
      for (const sql of [
        "update public.ecritures set montant = 1",
        "delete from public.ecritures",
        "truncate public.ecritures",
        "update public.evenements_course set par = 'admin'",
        "update public.parametres set valeur = '1'::jsonb",
        "delete from public.paiements",
        "delete from public.versements",
      ]) {
        const e = await commeRoleEnErreur(c, "service_role", sql);
        expect(e.code, sql).toBe("42501");
      }
    });
  });
});

describe("grand livre : les écritures ne bougent jamais", () => {
  async function ecriture(c: pg.Client, cle = "k1") {
    await c.query(
      "insert into public.ecritures (compte, montant, type, cle_unique) values ('reserve', 100, 'essai', $1)",
      [cle],
    );
  }

  it("refuse UPDATE, DELETE et TRUNCATE", async () => {
    await dansTransaction(async (c) => {
      await ecriture(c);
      for (const sql of [
        "update public.ecritures set montant = 999",
        "delete from public.ecritures",
        "truncate public.ecritures",
      ]) {
        const e = await attendreErreur(c, sql);
        expect(e.message, sql).toContain("ajout seul");
      }
    });
  });

  it("un double traitement (même clé unique) ne crée pas de seconde écriture", async () => {
    await dansTransaction(async (c) => {
      await ecriture(c, "course-1:gain");
      const e = await attendreErreur(
        c, "insert into public.ecritures (compte, montant, type, cle_unique) values ('reserve', 100, 'essai', 'course-1:gain')");
      expect(e.code).toBe("23505");
    });
  });

  it("refuse un compte mal formé et un montant nul", async () => {
    await dansTransaction(async (c) => {
      const e1 = await attendreErreur(
        c, "insert into public.ecritures (compte, montant, type, cle_unique) values ('livreur:abc', 100, 't', 'a')");
      expect(e1.code).toBe("23514");
      const e2 = await attendreErreur(
        c, "insert into public.ecritures (compte, montant, type, cle_unique) values ('reserve', 0, 't', 'b')");
      expect(e2.code).toBe("23514");
    });
  });

  it("accepte les comptes livreur:uuid et les trois comptes de Yamba", async () => {
    await dansTransaction(async (c) => {
      const id = await creerLivreur(c);
      for (const [i, compte] of [`livreur:${id}`, "reserve", "commission", "promo"].entries()) {
        await c.query(
          "insert into public.ecritures (compte, montant, type, cle_unique) values ($1, -50, 't', $2)",
          [compte, `c${i}`],
        );
      }
    });
  });
});

describe("journal des événements de course : jamais modifié", () => {
  it("refuse UPDATE et DELETE", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      await c.query(
        "insert into public.evenements_course (course_id, vers_statut, par) values ($1, 'brouillon', 'systeme')", [id]);
      for (const sql of ["update public.evenements_course set par = 'admin'", "delete from public.evenements_course"]) {
        const e = await attendreErreur(c, sql);
        expect(e.message, sql).toContain("ajout seul");
      }
    });
  });
});

describe("paiements et versements : la ligne reste, la somme ne change pas", () => {
  async function paiement(c: pg.Client, statut = "en_attente") {
    const { id: course } = await creerCourse(c);
    const r = await c.query(
      `insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut, verifie_le)
       values ($1, '+242061234567', 1700, $2, $3::public.statut_paiement, $4::timestamptz) returning id`,
      [course, `ref-${Math.random()}`, statut, statut === "confirme" ? new Date() : null],
    );
    return r.rows[0].id as string;
  }

  it("un paiement confirmé exige une vérification auprès de Yabetoo", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      const e = await attendreErreur(
        c, `insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut)
            values ($1, '+242061234567', 1700, 'r1', 'confirme')`, [id]);
      expect(e.code).toBe("23514");
    });
  });

  it("le montant et le payeur d'un paiement sont figés, la suppression est interdite", async () => {
    await dansTransaction(async (c) => {
      await paiement(c);
      expect((await attendreErreur(c, "update public.paiements set montant = 1")).message).toContain("ne changent jamais");
      expect((await attendreErreur(c, "update public.paiements set payeur_tel = '+242069999999'")).message)
        .toContain("ne changent jamais");
      expect((await attendreErreur(c, "delete from public.paiements")).message).toContain("interdite");
    });
  });

  it("un paiement confirmé ne change plus de statut", async () => {
    await dansTransaction(async (c) => {
      await paiement(c, "confirme");
      const e = await attendreErreur(c, "update public.paiements set statut = 'echoue'");
      expect(e.message).toContain("confirmé");
    });
  });

  it("un versement ne passe à « payé » qu'avec une référence et un payeur", async () => {
    await dansTransaction(async (c) => {
      const livreur = await creerLivreur(c);
      const admin = await creerPersonne(c, ["admin"]);
      const r = await c.query(
        `insert into public.versements (beneficiaire_id, numero, montant, type, cle_unique)
         values ($1, '+242061234567', 12400, 'versement', 'v1') returning id`, [livreur]);
      const id = r.rows[0].id;

      const e = await attendreErreur(c, "update public.versements set statut = 'paye' where id = $1", [id]);
      expect(e.code).toBe("23514");

      await c.query(
        "update public.versements set statut = 'paye', paye_par = $2, reference_transaction = 'MP240101.1234' where id = $1",
        [id, admin]);

      // Une fois payé : plus rien ne bouge, et la ligne ne disparaît pas.
      expect((await attendreErreur(c, "update public.versements set statut = 'du' where id = $1", [id])).message)
        .toContain("payé");
      expect((await attendreErreur(c, "update public.versements set montant = 1 where id = $1", [id])).message)
        .toContain("ne changent jamais");
      expect((await attendreErreur(c, "delete from public.versements")).message).toContain("interdite");
    });
  });

  it("une même référence de transaction ne sert qu'une fois", async () => {
    await dansTransaction(async (c) => {
      const livreur = await creerLivreur(c);
      const admin = await creerPersonne(c, ["admin"]);
      for (const cle of ["v1", "v2"]) {
        const sql = `insert into public.versements
          (beneficiaire_id, numero, montant, type, statut, paye_par, reference_transaction, cle_unique)
          values ($1, '+242061234567', 100, 'versement', 'paye', $2, 'REF-UNIQUE', $3)`;
        if (cle === "v1") await c.query(sql, [livreur, admin, cle]);
        else expect((await attendreErreur(c, sql, [livreur, admin, cle])).code).toBe("23505");
      }
    });
  });

  it("un remboursement vise une transaction, et une seule fois", async () => {
    await dansTransaction(async (c) => {
      const client = await creerPersonne(c);
      const p = await paiement(c, "confirme");

      const sansPaiement = await attendreErreur(
        c, `insert into public.versements (beneficiaire_id, numero, montant, type, cle_unique)
            values ($1, '+242061234567', 1700, 'remboursement', 'r0')`, [client]);
      expect(sansPaiement.code).toBe("23514");

      const sql = `insert into public.versements (beneficiaire_id, numero, montant, type, paiement_id, cle_unique)
                   values ($1, '+242061234567', 1700, 'remboursement', $2, $3)`;
      await c.query(sql, [client, p, "r1"]);
      expect((await attendreErreur(c, sql, [client, p, "r2"])).code).toBe("23505");
    });
  });
});

describe("paramètres : versionnés et en ajout seul", () => {
  const valeur = async (c: pg.Client, cle: string) =>
    (await c.query("select valeur from public.parametres_actifs where cle = $1", [cle])).rows[0]?.valeur;

  it("contiennent les valeurs de la section 14", async () => {
    await dansTransaction(async (c) => {
      expect(await valeur(c, "prix.moto.prise_en_charge")).toBe(500);
      expect(await valeur(c, "prix.moto.prix_km")).toBe(250);
      expect(await valeur(c, "prix.moto.minimum")).toBe(1000);
      expect(await valeur(c, "prix.coef_distance")).toBe(1.3);
      expect(await valeur(c, "argent.commission_taux")).toBe(0.15);
      expect(await valeur(c, "argent.sortie_automatique")).toBe(false);
      expect(await valeur(c, "attribution.rayons_km")).toEqual([3, 5, 8]);
      expect(await valeur(c, "argent.creneaux_paiement")).toMatchObject({ jours: ["lundi", "jeudi"], heure: "10:00" });
      expect(await valeur(c, "ia.alerte_cout_par_course")).toBe(20);
    });
  });

  it("une modification ajoute une version, l'ancienne reste dans l'historique", async () => {
    await dansTransaction(async (c) => {
      const avant = (await c.query("select public.version_parametres() as v")).rows[0].v;
      const admin = await creerPersonne(c, ["admin"]);
      await c.query("select public.definir_parametre('prix.moto.prix_km', '300'::jsonb, $1, 'essai')", [admin]);

      expect(await valeur(c, "prix.moto.prix_km")).toBe(300);
      const histo = await c.query(
        "select valeur, modifie_par from public.parametres where cle = 'prix.moto.prix_km' order by version");
      expect(histo.rows.map((x) => x.valeur)).toEqual([250, 300]);
      expect(histo.rows[1].modifie_par).toBe(admin);

      const apres = (await c.query("select public.version_parametres() as v")).rows[0].v;
      expect(BigInt(apres)).toBeGreaterThan(BigInt(avant));
    });
  });

  it("refusent UPDATE, DELETE et la création d'une clé inconnue par definir_parametre", async () => {
    await dansTransaction(async (c) => {
      expect((await attendreErreur(c, "update public.parametres set valeur = '1'::jsonb")).message).toContain("ajout seul");
      expect((await attendreErreur(c, "delete from public.parametres")).message).toContain("ajout seul");
      expect((await attendreErreur(c, "select public.definir_parametre('cle.inconnue', '1'::jsonb, null)")).message)
        .toContain("inconnu");
    });
  });
});

describe("règles de données", () => {
  it("le téléphone doit être au format E.164", async () => {
    await dansTransaction(async (c) => {
      for (const mauvais of ["0612345678", "+0242061234567", "242061234567", "+242 06 123 4567", "abc"]) {
        const e = await attendreErreur(c, "insert into public.personnes (telephone) values ($1)", [mauvais]);
        expect(e.code, mauvais).toBe("23514");
      }
      await c.query("insert into public.personnes (telephone) values ('+242061234567')");
    });
  });

  it("deux personnes ne partagent pas un numéro", async () => {
    await dansTransaction(async (c) => {
      await c.query("insert into public.personnes (telephone) values ('+242061234567')");
      const e = await attendreErreur(c, "insert into public.personnes (telephone) values ('+242061234567')");
      expect(e.code).toBe("23505");
    });
  });

  it("les courses reçoivent un numéro YB-000123 croissant", async () => {
    await dansTransaction(async (c) => {
      const a = await creerCourse(c);
      const b = await creerCourse(c);
      const r = await c.query("select numero from public.courses where id in ($1, $2) order by numero", [a.id, b.id]);
      const [n1, n2] = r.rows.map((x) => x.numero as string);
      expect(n1).toMatch(/^YB-\d{6}$/);
      expect(n2).toMatch(/^YB-\d{6}$/);
      expect(Number(n2!.slice(3))).toBe(Number(n1!.slice(3)) + 1);
    });
  });

  it("deux livreurs ne peuvent pas accepter la même course (verrou de dernier recours)", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      const l1 = await creerLivreur(c);
      const l2 = await creerLivreur(c);
      const l3 = await creerLivreur(c);
      const ins = (livreur: string, reponse: string) =>
        c.query("insert into public.propositions (course_id, livreur_id, reponse) values ($1, $2, $3)", [id, livreur, reponse]);

      await ins(l1, "refusee"); // un refus n'empêche personne d'accepter ensuite
      await ins(l2, "acceptee");
      const e = await attendreErreur(
        c, "insert into public.propositions (course_id, livreur_id, reponse) values ($1, $2, 'acceptee')", [id, l3]);
      expect(e.code).toBe("23505");
    });
  });

  it("un livreur ne reçoit pas deux fois la même course", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      const l = await creerLivreur(c);
      await c.query("insert into public.propositions (course_id, livreur_id) values ($1, $2)", [id, l]);
      const e = await attendreErreur(c, "insert into public.propositions (course_id, livreur_id) values ($1, $2)", [id, l]);
      expect(e.code).toBe("23505");
    });
  });

  it("un message déjà reçu (même id externe) est ignoré", async () => {
    await dansTransaction(async (c) => {
      const sql = "insert into public.messages (canal, sens, id_externe) values ('whatsapp', 'entrant', 'wamid.123')";
      await c.query(sql);
      expect((await attendreErreur(c, sql)).code).toBe("23505");
    });
  });
});
