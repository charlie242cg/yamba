import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parametresCanauxDefaut } from "../fixtures";
import {
  ErreurModele,
  MODELES,
  choisirCanal,
  creerRouteur,
  depuisPasserelleSms,
  depuisTelegram,
  depuisWhatsApp,
  fenetreWhatsAppOuverte,
  interpreterReponseNumerique,
  normaliserTelephone,
  rendreModele,
  versTexteSms,
  type PersonneRoutage,
} from ".";
import { contratRouteur, type ContexteContrat } from "./contrat";
import { AccesCanauxMemoire, FauxFournisseur } from "./faux";

const p = parametresCanauxDefaut();
const MAINTENANT = new Date("2026-12-10T12:00:00Z");
const H = 3_600_000;

const personne = (extra: Partial<PersonneRoutage> = {}): PersonneRoutage => ({
  id: "p1",
  telephone: "+242061234567",
  roles: ["client"],
  waDerniereEntreeLe: null,
  waDepuisPublicite: false,
  smsOk: true,
  telegramId: null,
  ...extra,
});

describe("normaliserTelephone", () => {
  it("ramène les écritures courantes à +242…", () => {
    expect(normaliserTelephone("06 123 45 67 8")).toBe(null); // 10 chiffres : pas un numéro congolais
    expect(normaliserTelephone("061234567")).toBe("+242061234567");
    expect(normaliserTelephone("06 123 4567")).toBe("+242061234567");
    expect(normaliserTelephone("+242 06 123 4567")).toBe("+242061234567");
    expect(normaliserTelephone("00242061234567")).toBe("+242061234567");
    expect(normaliserTelephone("242061234567")).toBe("+242061234567");
    expect(normaliserTelephone("+33612345678")).toBe("+33612345678");
  });

  it("ne devine pas quand la forme n'est pas reconnue", () => {
    expect(normaliserTelephone("")).toBe(null);
    expect(normaliserTelephone("abc")).toBe(null);
    expect(normaliserTelephone("12345")).toBe(null);
    expect(normaliserTelephone("+0123456789")).toBe(null);
  });
});

describe("règle des 24 h", () => {
  it("ouvre sous 24 h, ferme à 24 h pile, 7 jours pour une publicité", () => {
    const a = (heures: number, pub = false) =>
      fenetreWhatsAppOuverte(personne({ waDerniereEntreeLe: new Date(MAINTENANT.getTime() - heures * H), waDepuisPublicite: pub }), MAINTENANT, p);
    expect(a(0)).toBe(true);
    expect(a(23.99)).toBe(true);
    expect(a(24)).toBe(false);
    expect(a(100)).toBe(false);
    expect(a(100, true)).toBe(true);
    expect(a(167.9, true)).toBe(true);
    expect(a(168, true)).toBe(false);
  });

  it("jamais ouverte sans message reçu, ni si le dernier message est dans le futur", () => {
    expect(fenetreWhatsAppOuverte(personne(), MAINTENANT, p)).toBe(false);
    expect(fenetreWhatsAppOuverte(personne({ waDerniereEntreeLe: new Date(MAINTENANT.getTime() + H) }), MAINTENANT, p)).toBe(false);
  });
});

describe("choix du canal", () => {
  const ouverte = new Date(MAINTENANT.getTime() - H);
  it("table de décision", () => {
    const choix = (x: Partial<PersonneRoutage>, prio: "normale" | "proposition" = "normale") => choisirCanal(personne(x), prio, MAINTENANT, p);
    expect(choix({ waDerniereEntreeLe: ouverte })).toEqual({ canal: "whatsapp", secoursSms: false });
    expect(choix({})).toEqual({ canal: "sms", secoursSms: false });
    expect(choix({ smsOk: false })).toEqual({ canal: "suivi", secoursSms: false });
    expect(choix({ roles: ["commercant"], waDerniereEntreeLe: ouverte })).toMatchObject({ canal: "whatsapp" });
    expect(choix({ roles: ["livreur"], telegramId: 5 })).toEqual({ canal: "telegram", secoursSms: false });
    expect(choix({ roles: ["livreur"], telegramId: 5 }, "proposition")).toEqual({ canal: "telegram", secoursSms: true });
    expect(choix({ roles: ["livreur"], telegramId: 5, smsOk: false }, "proposition")).toEqual({ canal: "telegram", secoursSms: false });
    expect(choix({ roles: ["livreur"] })).toEqual({ canal: "sms", secoursSms: false });
    expect(choix({ roles: ["admin"], telegramId: 9 }, "proposition")).toEqual({ canal: "telegram", secoursSms: false });
    // Un livreur n'écrit pas sur WhatsApp même si la fenêtre est ouverte : son canal est Telegram.
    expect(choix({ roles: ["livreur"], waDerniereEntreeLe: ouverte })).toMatchObject({ canal: "sms" });
  });
});

describe("SMS à boutons", () => {
  const boutons = [
    { id: "a", libelle: "Accepter" },
    { id: "r", libelle: "Refuser" },
    { id: "p", libelle: "Plus tard" },
  ];
  it("liste numérotée", () => {
    expect(versTexteSms("Course ?", boutons)).toBe("Course ?\n1. Accepter\n2. Refuser\n3. Plus tard\nRépondez 1, 2 ou 3");
    expect(versTexteSms("Ok ?", [boutons[0]!])).toBe("Ok ?\n1. Accepter\nRépondez 1");
    expect(versTexteSms("Salut", undefined)).toBe("Salut");
    expect(versTexteSms("Salut", [])).toBe("Salut");
  });

  it("n'accepte qu'un seul numéro de la liste", () => {
    expect(interpreterReponseNumerique("2", boutons)?.id).toBe("r");
    expect(interpreterReponseNumerique(" 3 ", boutons)?.id).toBe("p");
    expect(interpreterReponseNumerique("1.", boutons)?.id).toBe("a");
    expect(interpreterReponseNumerique("4", boutons)).toBeNull();
    expect(interpreterReponseNumerique("0", boutons)).toBeNull();
    expect(interpreterReponseNumerique("12", boutons)).toBeNull();
    expect(interpreterReponseNumerique("oui", boutons)).toBeNull();
    expect(interpreterReponseNumerique("2 merci", boutons)).toBeNull();
    expect(interpreterReponseNumerique(undefined, boutons)).toBeNull();
  });
});

describe("modèles de messages", () => {
  it("remplit les variables", () => {
    expect(rendreModele("code_remise", { code: "4821" }).texte).toBe("Votre code de remise : 4821. Donnez-le au livreur uniquement à la livraison.");
    expect(rendreModele("versement_prevu", { jour: "jeudi", montant: "12 400" }).texte).toBe("Versement prévu jeudi : 12 400 FCFA.");
  });
  it("refuse un modèle inconnu et une variable manquante ou vide", () => {
    expect(() => rendreModele("nexistepas")).toThrow(ErreurModele);
    expect(() => rendreModele("code_remise")).toThrow(/code/);
    expect(() => rendreModele("code_remise", { code: "" })).toThrow(ErreurModele);
  });
  it("aucun modèle ne laisse une variable non remplie", () => {
    for (const [cle, m] of Object.entries(MODELES)) {
      const noms = [...m.texte.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!);
      const vars = Object.fromEntries(noms.map((n) => [n, "x"]));
      expect(rendreModele(cle, vars).texte, cle).not.toMatch(/[{}]/);
    }
  });
});

describe("adaptateurs d'entrée", () => {
  it("Telegram : texte, position en direct, bouton, contact partagé", () => {
    const [texte] = depuisTelegram({ update_id: 10, message: { message_id: 1, from: { id: 42 }, chat: { id: 42 }, date: 1_765_368_000, text: "dispo" } });
    expect(texte).toMatchObject({ canal: "telegram", telegramId: 42, texte: "dispo", telephone: null, idExterne: "tg:10" });
    expect(texte!.recuLe.toISOString()).toBe("2025-12-10T12:00:00.000Z");

    const [pos] = depuisTelegram({ update_id: 11, edited_message: { from: { id: 42 }, date: 1_765_368_060, location: { latitude: -4.27, longitude: 15.28 } } });
    expect(pos!.position).toEqual({ lat: -4.27, lon: 15.28 });
    expect(pos!.idExterne).toBe("tg:11");

    const [bouton] = depuisTelegram({ update_id: 12, callback_query: { id: "x", from: { id: 42 }, data: "accepter" } });
    expect(bouton).toMatchObject({ bouton: "accepter", telegramId: 42 });

    const [contact] = depuisTelegram({ update_id: 13, message: { from: { id: 42 }, date: 1_765_368_000, contact: { phone_number: "242061234567", user_id: 42 } } });
    expect(contact!.telephone).toBe("+242061234567");
  });

  it("Telegram : le contact d'un tiers ne prouve rien, et le bruit est ignoré", () => {
    const [tiers] = depuisTelegram({ update_id: 14, message: { from: { id: 42 }, date: 1_765_368_000, text: "voici", contact: { phone_number: "242069999999", user_id: 77 } } });
    expect(tiers!.telephone).toBeNull();
    expect(depuisTelegram({ update_id: 15, my_chat_member: {} })).toEqual([]);
    expect(depuisTelegram(null)).toEqual([]);
    expect(depuisTelegram({ message: {} })).toEqual([]);
    expect(depuisTelegram("n'importe quoi")).toEqual([]);
  });

  it("WhatsApp (format Zernio) : texte, vocal, image, position ; le reste est ignoré", () => {
    const base = (message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      event: "message.received",
      accountId: "acc_demo_001",
      message: { id: "msg_1", platform: "whatsapp", direction: "incoming", sender: { phoneNumber: "242061234567", name: "Client" }, ...message },
      conversation: { id: "conv_1" },
      ...extra,
    });
    const [texte] = depuisWhatsApp(base({ text: "Bonjour" }));
    expect(texte).toMatchObject({ canal: "whatsapp", telephone: "+242061234567", texte: "Bonjour", idExterne: "msg_1" });
    expect(texte!.bouton).toBeUndefined();
    const [vocal] = depuisWhatsApp(base({ id: "msg_2", text: "", attachments: [{ type: "audio", url: "https://z.example/a" }] }));
    expect(vocal!.media).toMatchObject({ type: "audio", url: "https://z.example/a" });
    expect(vocal!.texte).toBeUndefined();
    const [image] = depuisWhatsApp(base({ id: "msg_3", text: "celui-là", attachments: [{ type: "sticker", mediaUrl: "https://z.example/i" }] }));
    expect(image!.media).toMatchObject({ type: "image", url: "https://z.example/i" });
    const [lieu] = depuisWhatsApp(base({ id: "msg_4", location: { latitude: -4.2, longitude: 15.2 } }));
    expect(lieu!.position).toEqual({ lat: -4.2, lon: 15.2 });
    // Numéro de secours : sender.id quand phoneNumber est absent.
    expect(depuisWhatsApp(base({ id: "msg_5", text: "a", sender: { id: "242061234567" } }))[0]!.telephone).toBe("+242061234567");
    // Ignorés : autre événement, message sortant, autre plateforme, fil pris en charge par un autre système, numéro illisible.
    expect(depuisWhatsApp({ ...base({ text: "x" }), event: "message.sent" })).toEqual([]);
    expect(depuisWhatsApp(base({ direction: "outgoing", text: "x" }))).toEqual([]);
    expect(depuisWhatsApp(base({ platform: "instagram", text: "x" }))).toEqual([]);
    expect(depuisWhatsApp(base({ text: "x" }, { metadata: { standby: true } }))).toEqual([]);
    expect(depuisWhatsApp(base({ text: "x", sender: { phoneNumber: "pas-un-numero" } }))).toEqual([]);
    expect(depuisWhatsApp({})).toEqual([]);
    expect(depuisWhatsApp(null)).toEqual([]);
  });

  it("SMS : message reçu par la passerelle", () => {
    const [m] = depuisPasserelleSms({ type: "message.phone.received", data: { message_id: "sms-9", contact: "06 123 4567", content: "2", timestamp: "2026-12-10T12:00:00Z" } });
    expect(m).toMatchObject({ canal: "sms", telephone: "+242061234567", texte: "2", idExterne: "sms-9" });
    expect(depuisPasserelleSms({ type: "message.phone.sent", data: {} })).toEqual([]);
    expect(depuisPasserelleSms({ type: "message.phone.received", data: { message_id: "x", contact: "pas-un-numero", content: "a" } })).toEqual([]);
  });
});

describe("changer de fournisseur ne touche qu'un fichier", () => {
  it("deux fournisseurs WhatsApp différents donnent le même résultat pour le cœur", async () => {
    const resultat = async (nom: string) => {
      const acces = new AccesCanauxMemoire();
      const wa = new FauxFournisseur(nom);
      const routeur = creerRouteur({
        acces,
        fournisseurs: { whatsapp: wa, telegram: new FauxFournisseur("t"), sms: new FauxFournisseur("s") },
        parametres: p,
        maintenant: () => MAINTENANT,
      });
      const client = acces.ajouterPersonne({ telephone: "+242061234567", waDerniereEntreeLe: new Date(MAINTENANT.getTime() - H) });
      const e = await routeur.envoyer({ personneId: client.id, modele: "code_remise", variables: { code: "1234" } });
      return { canal: e.statut === "envoye" ? e.canal : null, texte: wa.envoyes[0]?.texte };
    };
    expect(await resultat("zernio")).toEqual(await resultat("autre-fournisseur"));
  });

  it("le nom du fournisseur n'apparaît que dans son adaptateur", () => {
    const racine = fileURLToPath(new URL("../../../../", import.meta.url));
    const fichiers: string[] = [];
    const parcourir = (dossier: string) => {
      for (const nom of readdirSync(dossier)) {
        if (nom === "node_modules" || nom === ".next") continue;
        const chemin = join(dossier, nom);
        if (statSync(chemin).isDirectory()) parcourir(chemin);
        else if (/\.(ts|tsx)$/.test(nom) && !/\.test\.ts$/.test(nom)) fichiers.push(chemin);
      }
    };
    parcourir(join(racine, "packages/coeur/src"));
    parcourir(join(racine, "apps/web"));
    expect(fichiers.length).toBeGreaterThan(20);
    const interdit = /zernio|httpsms|sms gateway for android/i;
    const fautifs = fichiers
      .filter((f) => !/adaptateurs[\\/](whatsapp|passerelle-sms)\.ts$/.test(f))
      .filter((f) => interdit.test(readFileSync(f, "utf8")));
    expect(fautifs).toEqual([]);
  });
});

// Les mêmes scénarios que contre la base (voir tests/db/canaux.test.ts).
contratRouteur("mémoire", async (corps) => {
  const acces = new AccesCanauxMemoire();
  const ctx: ContexteContrat = {
    acces,
    ajouterPersonne: async (x) => acces.ajouterPersonne({ telephone: "+242000000000", ...x }),
    messagesDe: async (id) =>
      acces.messages
        .filter((m) => m.personneId === id)
        .map((m) => ({ canal: m.canal, sens: m.sens, contenu: m.contenu, media: m.media as Record<string, any> | null, statutEnvoi: m.statutEnvoi })),
    personne: async (id) => (await acces.personne(id))!,
  };
  await corps(ctx);
});
