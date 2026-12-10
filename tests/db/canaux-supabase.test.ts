import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { creerRouteur } from "../../packages/coeur/src";
import { FauxFournisseur } from "../../packages/coeur/src/canaux/faux";
import { telephoneUnique } from "../../packages/coeur/src/canaux/contrat";
import { parametresCanauxDefaut } from "../../packages/coeur/src/fixtures";

// Vérifie l'accès du routeur tel que le site l'utilisera : API Supabase + clé de service.
// Activé seulement si les clés locales sont fournies ; aucune clé n'est dans le dépôt.
const URL_API = process.env.SUPABASE_URL;
const CLE_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const actif = Boolean(URL_API && CLE_SERVICE);

describe.skipIf(!actif)("routeur de canaux par l'API Supabase (clé de service)", () => {
  const sb = actif ? createClient(URL_API!, CLE_SERVICE!, { auth: { persistSession: false } }) : null!;
  const personnes: string[] = [];

  afterAll(async () => {
    if (!personnes.length) return;
    await sb.from("messages").delete().in("personne_id", personnes);
    await sb.from("personnes").delete().in("id", personnes);
  });

  it("reçoit, ignore un doublon, ouvre la fenêtre, envoie par WhatsApp puis par SMS hors fenêtre", async () => {
    const { accesCanauxSupabase } = await import("../../apps/web/lib/acces-canaux-supabase");
    const whatsapp = new FauxFournisseur("whatsapp");
    const sms = new FauxFournisseur("sms");
    const maintenant = new Date();
    const routeur = creerRouteur({
      acces: accesCanauxSupabase(),
      fournisseurs: { whatsapp, sms, telegram: new FauxFournisseur("telegram") },
      parametres: parametresCanauxDefaut(),
      maintenant: () => maintenant,
    });

    const tel = telephoneUnique();
    const id = `http-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const m = { canal: "whatsapp" as const, telephone: tel, texte: "Bonjour", idExterne: id, recuLe: new Date(maintenant.getTime() - 3_600_000) };
    const a = await routeur.recevoir(m);
    expect(a.statut).toBe("recu");
    if (a.statut !== "recu") return;
    personnes.push(a.personneId!);
    expect((await routeur.recevoir(m)).statut).toBe("doublon");

    expect(await routeur.envoyer({ personneId: a.personneId!, modele: "course_livree" })).toMatchObject({ statut: "envoye", canal: "whatsapp" });

    // Fenêtre fermée : on recule la dernière entrée de 30 h, directement dans la table.
    await sb.from("personnes").update({ wa_derniere_entree_le: new Date(maintenant.getTime() - 30 * 3_600_000).toISOString() }).eq("id", a.personneId!);
    expect(await routeur.envoyer({ personneId: a.personneId!, modele: "course_livree" })).toMatchObject({ statut: "envoye", canal: "sms" });
    expect(whatsapp.envoyes).toHaveLength(1);
    expect(sms.envoyes).toHaveLength(1);
  });
});
