import type pg from "pg";
import { describe, expect, it } from "vitest";
import { basePaiementDepuisRpc, enregistrerVersementPaye, listerVersementsAPayer } from "../../packages/coeur/src";
import { commeRoleEnErreur, creerCourse, creerPersonne, dansTransaction } from "./aide";
import { livreurActif } from "./aide-bot";
import { monterClient, telClient } from "./harnais-client";

/** Client déjà connu, avec ses consentements, fenêtre WhatsApp ouverte. */
async function clientConsentant(c: pg.Client, fenetreWhatsApp = true): Promise<{ id: string; tel: string }> {
  const tel = telClient();
  const r = await c.query("insert into public.personnes (telephone, nom, wa_derniere_entree_le) values ($1, 'Client Test', case when $2 then now() end) returning id", [tel, fenetreWhatsApp]);
  const id = r.rows[0].id as string;
  for (const t of ["cgu", "colis_interdits"]) {
    await c.query("insert into public.consentements (personne_id, texte, version, canal) values ($1, $2, 'v1-provisoire', 'whatsapp')", [id, t]);
  }
  await c.query("insert into public.fiches_confiance (personne_id, statut) values ($1, 'nouveau') on conflict (personne_id) do nothing", [id]);
  return { id, tel };
}

type T = ReturnType<typeof monterClient>;

/** Mène un client jusqu'à la question « MTN ou Airtel ? ». */
async function jusquaOperateur(c: pg.Client, t: T) {
  await livreurActif(c);
  const client = await clientConsentant(c);
  await t.wa(client.tel, { texte: "envoyer un colis de Poto-Poto à Bacongo, 06 612 34 56" });
  await t.wa(client.tel, { bouton: "payer" });
  return client;
}

const paiements = async (c: pg.Client) => (await c.query("select statut, operateur, reference_yabetoo from public.paiements order by reference_yabetoo nulls first")).rows; // même heure dans une transaction : on trie sur l'ordre de création chez Yabetoo
const statutCourse = async (c: pg.Client) => (await c.query("select statut from public.courses order by cree_le desc limit 1")).rows[0].statut as string;
const nbEcritures = async (c: pg.Client) => Number((await c.query("select count(*) from public.ecritures")).rows[0].count);
const premiereIntention = (t: T) => [...t.yabetoo.intentions.values()][0]!;

describe("paiement en ligne (étape 9)", () => {
  it("paiement refusé chez Yabetoo : le client est prévenu, réessaie, et le second essai aboutit", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "failed";
      await t.wa(client.tel, { bouton: "op_mtn" });
      expect(t.dernier(t.whatsapp, client.tel).texte).toMatch(/n'a pas abouti\. Si une somme a été débitée, écrivez « conseiller »/);
      expect(t.boutons(t.whatsapp, client.tel)).toEqual(["payer", "annuler"]);
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["echoue"]);
      expect(await statutCourse(c)).toBe("attente_paiement");

      t.yabetoo.confirmation = "succeeded";
      await t.wa(client.tel, { bouton: "payer" });
      expect(t.boutons(t.whatsapp, client.tel)).toEqual(["op_mtn", "op_airtel", "annuler"]);
      await t.wa(client.tel, { bouton: "op_airtel" });
      expect((await paiements(c)).map((p) => [p.statut, p.operateur])).toEqual([["echoue", "mtn"], ["confirme", "airtel"]]);
      expect(await statutCourse(c)).toBe("recherche");
      expect(t.yabetoo.intentions.size).toBe(2);
      expect(t.dernier(t.whatsapp, client.tel).texte).toContain("Paiement de");
    });
  });

  it("coupure réseau pendant la confirmation : rien n'est conclu à tort, la revérification périodique tranche", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "reseau";
      await t.wa(client.tel, { bouton: "op_mtn" });
      // La demande est peut-être partie : le paiement reste « en attente », il n'est surtout pas marqué échoué.
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["en_attente"]);
      expect(t.journalPaiement.join("\n")).toContain("confirmation sans réponse");

      // Le client valide quand même sur son téléphone ; 3 minutes plus tard, le passage périodique le découvre.
      t.yabetoo.valider(premiereIntention(t).id);
      expect(await t.paiements.tick()).toMatchObject({ verifies: 0 }); // trop tôt : pas encore 2 minutes
      t.avancerHorloge(3 * 60);
      expect(await t.paiements.tick()).toMatchObject({ verifies: 1, confirmes: 1, expires: 0 });
      await t.attendre();
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["confirme"]);
      expect(await statutCourse(c)).toBe("recherche");
      expect(t.dernier(t.whatsapp, client.tel).texte).toContain("Paiement de");
    });
  });

  it("une seule demande à la fois : redemander pendant l'attente n'envoie rien de plus", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      await t.wa(client.tel, { bouton: "payer" });
      await t.wa(client.tel, { bouton: "op_mtn" });
      expect(t.dernier(t.whatsapp, client.tel).texte).toContain("Une demande de paiement est déjà envoyée");
      expect(t.yabetoo.intentions.size).toBe(1);
      expect(await paiements(c)).toHaveLength(1);
      expect(t.yabetoo.appels.filter((a) => a.methode === "confirmer")).toHaveLength(1);
    });
  });

  it("délai de 15 minutes dépassé : le paiement expire, la course est annulée, le client est prévenu", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      t.avancerHorloge(16 * 60);
      expect(await t.paiements.tick()).toMatchObject({ expires: 1 });
      await t.attendre();
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["expire"]);
      expect(await statutCourse(c)).toBe("annulee");
      expect(t.dernier(t.whatsapp, client.tel).texte).toContain("délai de paiement");
      expect(t.boutons(t.whatsapp, client.tel)).toEqual(["envoyer"]);
      expect(await nbEcritures(c)).toBe(0);
    });
  });

  it("Yabetoo injoignable à l'heure d'expirer : on n'expire rien (le paiement a peut-être réussi)", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      t.avancerHorloge(16 * 60);
      t.yabetoo.enPanne = true;
      expect(await t.paiements.tick()).toMatchObject({ expires: 0 });
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["en_attente"]);
      expect(await statutCourse(c)).toBe("attente_paiement");
      // Yabetoo revient : le paiement est réellement réussi, il est confirmé et non expiré.
      t.yabetoo.enPanne = false;
      t.yabetoo.valider(premiereIntention(t).id);
      expect(await t.paiements.tick()).toMatchObject({ confirmes: 1, expires: 0 });
      expect(await statutCourse(c)).toBe("recherche");
    });
  });

  it("paiement validé APRÈS l'expiration : l'argent reçu est enregistré, rien ne bouge tout seul, un conseiller décide", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      t.avancerHorloge(16 * 60);
      await t.paiements.tick();
      expect(await statutCourse(c)).toBe("annulee");

      t.yabetoo.valider(premiereIntention(t).id);
      const r = await t.paiements.traiterNotification(premiereIntention(t).id);
      expect(r).toMatchObject({ trouve: true, resultat: { etat: "tardif" } });
      await t.attendre();
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["confirme"]);
      expect(await statutCourse(c)).toBe("annulee"); // la recherche ne redémarre pas
      expect(await nbEcritures(c)).toBe(0); // aucun mouvement automatique
      expect((await c.query("select count(*) from public.versements")).rows[0].count).toBe("0");
      expect((await c.query("select niveau, categorie from public.tickets where personne_id = $1", [client.id])).rows).toEqual([{ niveau: 2, categorie: "paiement_tardif" }]);
      expect(t.alertes.join("\n")).toContain("Paiement tardif");
      expect(t.dernier(t.whatsapp, client.tel).texte).toContain("arrivé après l'annulation");
    });
  });

  it("Yabetoo annonce un autre montant : rien n'est validé et les administrateurs sont alertés", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      const id = premiereIntention(t).id;
      t.yabetoo.annoncerMontant(id, 100);
      t.yabetoo.valider(id);
      expect(await t.paiements.traiterNotification(id)).toMatchObject({ trouve: true, resultat: { etat: "montant_different" } });
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["en_attente"]);
      expect(await statutCourse(c)).toBe("attente_paiement");
      expect(t.alertes.join("\n")).toContain("Rien n'a été validé");
    });
  });

  it("la base refuse elle aussi un montant différent, même si l'appelant l'oublie", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      const base = basePaiementDepuisRpc(t.rpc);
      const id = (await c.query("select id from public.paiements")).rows[0].id as string;
      expect(await base.confirmer(id, "ch_x", 5)).toMatchObject({ ok: false, code: "montant_different" });
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["en_attente"]);
    });
  });

  it("une réponse sans montant ne bloque pas un paiement réussi (le montant a été fixé par nous à la création)", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      t.yabetoo.sansMontant = true;
      await t.wa(client.tel, { bouton: "op_mtn" });
      t.yabetoo.valider(premiereIntention(t).id);
      expect(await t.paiements.traiterNotification(premiereIntention(t).id)).toMatchObject({ resultat: { etat: "confirme" } });
      expect(await statutCourse(c)).toBe("recherche");
    });
  });

  it("Yabetoo ne peut pas créer l'intention : « paiement indisponible », rien n'est encaissé, un nouvel essai est possible", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.creationImpossible = true;
      await t.wa(client.tel, { bouton: "op_mtn" });
      expect(t.dernier(t.whatsapp, client.tel).texte).toContain("paiement en ligne est momentanément indisponible");
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["echoue"]);
      expect(t.yabetoo.appels.some((a) => a.methode === "confirmer")).toBe(false);
      expect(await statutCourse(c)).toBe("attente_paiement");

      t.yabetoo.creationImpossible = false;
      await t.wa(client.tel, { bouton: "payer" });
      await t.wa(client.tel, { bouton: "op_mtn" });
      expect((await paiements(c)).map((p) => p.statut)).toEqual(["echoue", "confirme"]);
      expect(await statutCourse(c)).toBe("recherche");
    });
  });

  it("l'opérateur peut s'écrire en toutes lettres ; autre chose est redemandé sans rien envoyer", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      await t.wa(client.tel, { texte: "euh je sais pas" });
      expect(t.boutons(t.whatsapp, client.tel)).toEqual(["op_mtn", "op_airtel", "annuler"]);
      expect(t.yabetoo.appels).toHaveLength(0);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { texte: "mon numéro est sur MTN" });
      expect((await paiements(c)).map((p) => p.operateur)).toEqual(["mtn"]);
    });
  });

  it("annuler à la question de l'opérateur : course annulée, aucune demande chez Yabetoo", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      await t.wa(client.tel, { bouton: "annuler" });
      expect(await statutCourse(c)).toBe("annulee");
      expect(t.yabetoo.appels).toHaveLength(0);
      expect(await paiements(c)).toHaveLength(0);
      void client;
    });
  });

  it("le montant vient du devis : même un appel direct ne peut pas en choisir un autre", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      t.yabetoo.confirmation = "pending";
      await t.wa(client.tel, { bouton: "op_mtn" });
      const prix = Number((await c.query("select d.prix from public.courses c join public.devis d on d.id = c.devis_id")).rows[0].prix);
      expect(Number((await c.query("select montant from public.paiements")).rows[0].montant)).toBe(prix);
      expect(premiereIntention(t).montant).toBe(prix);
      // La fonction n'accepte aucun montant : il n'y a rien à falsifier.
      const course = (await c.query("select id from public.courses")).rows[0].id as string;
      expect(await t.rpc("paiement_creer", { p_course: course, p_payeur_tel: client.tel, p_operateur: "mtn" })).toMatchObject({ ok: false, code: "deja_en_cours" });
      expect(await t.rpc("paiement_creer", { p_course: course, p_payeur_tel: client.tel, p_operateur: "orange" })).toMatchObject({ ok: false, code: "operateur_inconnu" });
    });
  });

  it("une course qui n'attend pas de paiement n'en reçoit pas", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const { id } = await creerCourse(c); // brouillon
      expect(await t.rpc("paiement_creer", { p_course: id, p_payeur_tel: "+242061234567", p_operateur: "mtn" })).toMatchObject({ ok: false, code: "statut", statut: "brouillon" });
    });
  });

  it("notification pour une intention inconnue : aucun effet", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      expect(await t.paiements.traiterNotification("pi_inconnu_123")).toEqual({ trouve: false });
      expect(await paiements(c)).toHaveLength(0);
    });
  });

  it("par SMS : le client choisit l'opérateur par numéro et reçoit le résultat par SMS", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      await livreurActif(c);
      const client = await clientConsentant(c, false);
      await t.parSms(client.tel, { texte: "envoyer un colis de Poto-Poto à Bacongo, 06 612 34 56" });
      await t.parSms(client.tel, { texte: "1" }); // « Payer maintenant »
      expect(t.dernier(t.sms, client.tel).texte).toContain("sur quel réseau");
      t.yabetoo.confirmation = "pending";
      await t.parSms(client.tel, { texte: "2" }); // « Airtel »
      expect((await paiements(c)).map((p) => p.operateur)).toEqual(["airtel"]);
      t.yabetoo.valider(premiereIntention(t).id);
      await t.paiements.traiterNotification(premiereIntention(t).id);
      await t.attendre();
      expect(t.dernier(t.sms, client.tel).texte).toContain("Paiement de");
      expect(await statutCourse(c)).toBe("recherche");
    });
  });

  it("un livreur n'est jamais atteint par le paiement : aucune écriture au grand livre avant la livraison", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c);
      const client = await jusquaOperateur(c, t);
      await t.wa(client.tel, { bouton: "op_mtn" });
      expect(await statutCourse(c)).toBe("recherche");
      expect(await nbEcritures(c)).toBe(0);
    });
  });

  it("fonctions du paiement : réservées au serveur (ni visiteur anonyme, ni utilisateur connecté)", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      for (const role of ["anon", "authenticated"]) {
        for (const sql of [
          `select public.paiement_creer('${p}', '+242061234567', 'mtn')`,
          `select public.paiement_confirmer('${p}')`,
          `select public.paiement_echouer('${p}')`,
          `select public.paiement_expirer('${p}')`,
          `select public.paiement_lire('${p}')`,
          `select public.paiements_en_attente()`,
          `select public.versements_a_payer()`,
          `select public.versement_marquer_paye('${p}', 'REF-1', '${p}', '[]')`,
          `select public.versement_lire('${p}')`,
        ]) {
          await commeRoleEnErreur(c, role, sql);
        }
      }
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------

async function admin(c: pg.Client) {
  return creerPersonne(c, ["admin"]);
}

async function livreurAvecMomo(c: pg.Client, momo: string) {
  const id = await creerPersonne(c, ["livreur"]);
  await c.query("insert into public.livreurs (personne_id, momo) values ($1, $2)", [id, momo]);
  return id;
}

async function versement(c: pg.Client, o: { beneficiaire: string; numero: string; montant: number; type?: "versement" | "remboursement"; paiement?: string; cle?: string }) {
  const r = await c.query(
    "insert into public.versements (beneficiaire_id, numero, montant, type, paiement_id, cle_unique, creneau) values ($1, $2, $3, $4, $5, $6, now()) returning id",
    [o.beneficiaire, o.numero, o.montant, o.type ?? "versement", o.paiement ?? null, o.cle ?? `t-${Math.random()}`],
  );
  return r.rows[0].id as string;
}

async function crediter(c: pg.Client, compte: string, montant: number) {
  await c.query("select public.poster_ecritures($1::jsonb)", [JSON.stringify([{ compte, montant, type: "test_credit", cle_unique: `credit-${compte}-${Math.random()}` }])]);
}

const solde = async (c: pg.Client, compte: string) => Number((await c.query("select public.solde_compte($1) as s", [compte])).rows[0].s);

async function paiementConfirme(c: pg.Client, client: { id: string; tel: string }, montant = 1700) {
  const course = (await c.query("insert into public.courses (expediteur_id, canal_origine) values ($1, 'whatsapp') returning id", [client.id])).rows[0].id as string;
  const r = await c.query(
    "insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut, verifie_le) values ($1, $2, $3, $4, 'confirme', now()) returning id",
    [course, client.tel, montant, `pi_${Math.random().toString(36).slice(2)}`],
  );
  return r.rows[0].id as string;
}

describe("listes à payer à la main (versements et remboursements)", () => {
  it("la liste ne contient que des numéros enregistrés ; le reste est signalé à part et ne se paie pas d'ici", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const momo = telClient();
      const bon = await livreurAvecMomo(c, momo);
      const autre = await livreurAvecMomo(c, telClient());
      const gele = await livreurAvecMomo(c, telClient());
      await c.query("update public.livreurs set versements_geles = true where personne_id = $1", [gele]);
      const client = await clientConsentant(c);
      const paiement = await paiementConfirme(c, client);

      const v1 = await versement(c, { beneficiaire: bon, numero: momo, montant: 12000 });
      const v2 = await versement(c, { beneficiaire: autre, numero: telClient(), montant: 8000 }); // pas son numéro enregistré
      const gelee = (await c.query("select momo from public.livreurs where personne_id = $1", [gele])).rows[0].momo as string;
      const v3 = await versement(c, { beneficiaire: gele, numero: gelee, montant: 5000 });
      const v4 = await versement(c, { beneficiaire: client.id, numero: client.tel, montant: 1700, type: "remboursement", paiement });
      const client2 = await clientConsentant(c);
      const paiement2 = await paiementConfirme(c, client2);
      const v5 = await versement(c, { beneficiaire: client2.id, numero: telClient(), montant: 1700, type: "remboursement", paiement: paiement2 }); // pas le numéro du payeur

      const liste = await listerVersementsAPayer(base);
      expect(liste.a_payer.map((l) => l.id).sort()).toEqual([v1, v4].sort());
      expect(liste.total).toBe(12000 + 1700);
      expect(liste.a_verifier.map((l) => [l.id, l.motif]).sort()).toEqual(
        [[v2, "numero_non_conforme"], [v3, "versements_geles"], [v5, "numero_non_conforme"]].sort(),
      );
      // Chaque ligne à payer porte le numéro enregistré (livreur) ou celui du payeur (remboursement).
      for (const l of liste.a_payer) expect([momo, client.tel]).toContain(l.numero);
    });
  });

  it("saisie de la référence : le versement passe à « payé » et le portefeuille baisse, en une seule opération", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const adm = await admin(c);
      const momo = telClient();
      const livreur = await livreurAvecMomo(c, momo);
      await crediter(c, `livreur:${livreur}`, 30000);
      const v = await versement(c, { beneficiaire: livreur, numero: momo, montant: 12000 });

      const r = await enregistrerVersementPaye(base, { versement: v, reference: "  MP260101.1234.A5678  ", admin: adm });
      expect(r).toMatchObject({ ok: true, montant: 12000 });
      expect(await solde(c, `livreur:${livreur}`)).toBe(18000);
      expect((await c.query("select statut, reference_transaction, paye_par from public.versements where id = $1", [v])).rows[0]).toEqual({
        statut: "paye", reference_transaction: "MP260101.1234.A5678", paye_par: adm,
      });
      // Rejouer la saisie ne retire pas deux fois la somme.
      expect(await enregistrerVersementPaye(base, { versement: v, reference: "MP260101.1234.A5678", admin: adm })).toMatchObject({ ok: false, code: "deja_paye" });
      expect(await solde(c, `livreur:${livreur}`)).toBe(18000);
      expect((await listerVersementsAPayer(base)).a_payer).toHaveLength(0);
    });
  });

  it("remboursement payé : la créance du client baisse du montant payé", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const adm = await admin(c);
      const client = await clientConsentant(c);
      const paiement = await paiementConfirme(c, client, 2500);
      await crediter(c, `client:${client.id}`, 2500);
      const v = await versement(c, { beneficiaire: client.id, numero: client.tel, montant: 2500, type: "remboursement", paiement });
      expect(await enregistrerVersementPaye(base, { versement: v, reference: "RB-0001", admin: adm })).toMatchObject({ ok: true, type: "remboursement" });
      expect(await solde(c, `client:${client.id}`)).toBe(0);
    });
  });

  it("commerçant : le versement vise le compte du commerçant", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const adm = await admin(c);
      const momo = telClient();
      const perso = await creerPersonne(c, ["commercant"]);
      const k = (await c.query("insert into public.commercants (personne_id, nom, momo) values ($1, 'Boutique', $2) returning id", [perso, momo])).rows[0].id as string;
      await crediter(c, `commercant:${k}`, 9000);
      const v = await versement(c, { beneficiaire: perso, numero: momo, montant: 9000 });
      expect(await enregistrerVersementPaye(base, { versement: v, reference: "CM-1001", admin: adm })).toMatchObject({ ok: true });
      expect(await solde(c, `commercant:${k}`)).toBe(0);
    });
  });

  it("sans référence, ou par quelqu'un qui n'est pas administrateur : rien n'est marqué payé", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const adm = await admin(c);
      const simple = await creerPersonne(c);
      const momo = telClient();
      const livreur = await livreurAvecMomo(c, momo);
      await crediter(c, `livreur:${livreur}`, 5000);
      const v = await versement(c, { beneficiaire: livreur, numero: momo, montant: 5000 });
      for (const reference of ["", "  ", "ab"]) {
        expect(await enregistrerVersementPaye(base, { versement: v, reference, admin: adm }), reference).toMatchObject({ ok: false, code: "reference_manquante" });
      }
      expect(await enregistrerVersementPaye(base, { versement: v, reference: "MP-OK-1", admin: simple })).toMatchObject({ ok: false, code: "pas_administrateur" });
      expect(await enregistrerVersementPaye(base, { versement: v, reference: "MP-OK-1", admin: livreur })).toMatchObject({ ok: false, code: "pas_administrateur" });
      expect((await c.query("select statut from public.versements where id = $1", [v])).rows[0].statut).toBe("du");
      expect(await solde(c, `livreur:${livreur}`)).toBe(5000);
    });
  });

  it("une référence ne sert qu'une fois", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const adm = await admin(c);
      const m1 = telClient();
      const m2 = telClient();
      const l1 = await livreurAvecMomo(c, m1);
      const l2 = await livreurAvecMomo(c, m2);
      await crediter(c, `livreur:${l1}`, 4000);
      await crediter(c, `livreur:${l2}`, 4000);
      const v1 = await versement(c, { beneficiaire: l1, numero: m1, montant: 4000 });
      const v2 = await versement(c, { beneficiaire: l2, numero: m2, montant: 4000 });
      expect(await enregistrerVersementPaye(base, { versement: v1, reference: "MP-SAME", admin: adm })).toMatchObject({ ok: true });
      expect(await enregistrerVersementPaye(base, { versement: v2, reference: "MP-SAME", admin: adm })).toMatchObject({ ok: false, code: "reference_deja_utilisee" });
      expect((await c.query("select statut from public.versements where id = $1", [v2])).rows[0].statut).toBe("du");
      expect(await solde(c, `livreur:${l2}`)).toBe(4000);
    });
  });

  it("numéro non conforme ou versements gelés : la base refuse de marquer payé", async () => {
    await dansTransaction(async (c) => {
      const base = basePaiementDepuisRpc(monterClient(c).rpc);
      const adm = await admin(c);
      const livreur = await livreurAvecMomo(c, telClient());
      await crediter(c, `livreur:${livreur}`, 6000);
      const faux = await versement(c, { beneficiaire: livreur, numero: telClient(), montant: 6000 });
      expect(await enregistrerVersementPaye(base, { versement: faux, reference: "MP-NC-1", admin: adm })).toMatchObject({ ok: false, code: "numero_non_conforme" });

      const momo = (await c.query("select momo from public.livreurs where personne_id = $1", [livreur])).rows[0].momo as string;
      const bon = await versement(c, { beneficiaire: livreur, numero: momo, montant: 6000 });
      await c.query("update public.livreurs set versements_geles = true where personne_id = $1", [livreur]);
      expect(await enregistrerVersementPaye(base, { versement: bon, reference: "MP-GEL-1", admin: adm })).toMatchObject({ ok: false, code: "versements_geles" });
      expect(await solde(c, `livreur:${livreur}`)).toBe(6000);
    });
  });

  it("la base refuse des écritures qui ne correspondent pas au versement (autre compte, autre montant)", async () => {
    await dansTransaction(async (c) => {
      const adm = await admin(c);
      const momo = telClient();
      const livreur = await livreurAvecMomo(c, momo);
      const autre = await livreurAvecMomo(c, telClient());
      const v = await versement(c, { beneficiaire: livreur, numero: momo, montant: 7000 });
      // Le livreur a bien 7 000 FCFA à son compte : depuis l'étape 10, on ne paie jamais plus que le solde.
      await c.query("select public.poster_ecritures($1::jsonb)", [JSON.stringify([{ compte: `livreur:${livreur}`, montant: 7000, type: "gain_course", cle_unique: `credit:${livreur}` }])]);
      const appeler = async (ecritures: unknown[]) =>
        (await c.query("select public.versement_marquer_paye($1, 'MP-ECR-1', $2, $3::jsonb) as r", [v, adm, JSON.stringify(ecritures)])).rows[0].r;
      const e = (compte: string, montant: number, cle: string) => ({ compte, montant, type: "versement_livreur", cle_unique: cle });
      expect(await appeler([])).toMatchObject({ ok: false, code: "ecritures_invalides" });
      expect(await appeler([e(`livreur:${livreur}`, -6999, "k1")])).toMatchObject({ ok: false, code: "ecritures_invalides" });
      expect(await appeler([e(`livreur:${livreur}`, 7000, "k2")])).toMatchObject({ ok: false, code: "ecritures_invalides" });
      expect(await appeler([e(`livreur:${autre}`, -7000, "k3")])).toMatchObject({ ok: false, code: "ecritures_invalides" });
      expect(await appeler([e(`livreur:${livreur}`, -7000, "k4"), e("reserve", 7000, "k5")])).toMatchObject({ ok: false, code: "ecritures_invalides" });
      expect(await appeler([e(`livreur:${livreur}`, -7000, "k6")])).toMatchObject({ ok: true });
      expect(await nbEcritures(c)).toBe(2); // le crédit de départ + la sortie du versement
    });
  });
});
