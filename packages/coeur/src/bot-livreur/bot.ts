import type { Bouton, ClavierTelegram, Fournisseur, MessageUnifie, Routeur } from "../canaux";
import { normaliserTelephone } from "../canaux/telephone";
import type { BaseBot, Resultat } from "./base";
import { ageRevolu, commandeMenu, interpreterSms, lireDateNaissance, liensItineraire } from "./commandes";
import { corrigerQuiz, messagesFormation, questionsQuiz } from "./formation";
import type { ParametresBot } from "./parametres";

/** Version des textes que le livreur accepte à l'inscription (CGU, charte, colis interdits, données). */
export const VERSION_TEXTES = "2026-12-provisoire";

/** ⚠ Texte provisoire, écrit par Claude : à faire relire et valider par Yamba avant le lancement. */
export const TEXTE_CHARTE =
  "📜 Charte du livreur Yamba\n" +
  "• Je livre le colis que l'on m'a confié, sans l'ouvrir, et je ne remets rien sans le code de remise.\n" +
  "• Je ne transporte aucun colis interdit.\n" +
  "• Je ne propose jamais de courses en dehors de Yamba et je n'utilise pas le numéro d'un client pour autre chose que la course.\n" +
  "• Je règle mes espèces le soir.\n" +
  "• J'accepte les conditions d'utilisation et le traitement de mes données (position, pièces, numéro) pour faire fonctionner Yamba.";

const LIBELLES_DOCUMENTS: Record<string, string> = {
  piece_recto: "le RECTO de votre pièce d'identité",
  piece_verso: "le VERSO de votre pièce d'identité",
  permis: "votre permis de conduire",
  carte_grise: "la carte grise de votre moto",
  selfie_moto: "un selfie de vous avec votre moto",
  plaque: "une photo de la plaque de votre moto",
};

export interface OptionsBotLivreur {
  base: BaseBot;
  routeur: Routeur;
  parametres: ParametresBot;
  /** Pour écrire à quelqu'un que Yamba ne connaît pas encore (aucune fiche, donc aucun passage par le routeur). */
  telegram: Fournisseur;
  maintenant?: () => Date;
  /** Appelé après chaque acceptation (l'attribution y fixe l'heure estimée de livraison). */
  apresAcceptation?: (course: string, livreur: string) => Promise<unknown>;
  /** Appelé après chaque livraison (l'attribution y recalcule le score et le niveau). */
  apresLivraison?: (livreur: string, course: string) => Promise<unknown>;
  /** Où écrire une erreur d'un de ces deux appels : elle ne doit jamais empêcher de répondre au livreur. */
  journaliser?: (message: string) => void;
  /** Commandes d'administration (« /versements », « /rapport »…) : reçoit le texte et l'administrateur, renvoie la réponse. */
  administration?: (texte: string, adminId: string) => Promise<{ texte: string } | null>;
}

export interface InfosProposition {
  depart: string;
  arrivee: string;
  /** Distance du livreur au départ, en km. */
  approche: number | string;
  /** Distance de la course, en km. */
  distance: number | string;
  /** Ce que le livreur gagne, en FCFA. */
  gain: number;
  /** Espèces à encaisser, en FCFA (0 si le client a payé en ligne). */
  especes: number;
}

type Etat = { nom: string; donnees: Record<string, any> };

const MOTIF_REFUS: Record<string, string> = {
  deja_prise: "Cette course vient d'être prise par un autre livreur. Merci d'avoir répondu vite !",
  expiree: "Le délai est dépassé : la course est passée au livreur suivant.",
  deja_repondu: "Vous avez déjà répondu à cette proposition.",
  proposition_inconnue: "Aucune course n'est proposée en ce moment.",
  indisponible: "Vous n'êtes pas disponible : appuyez sur « Je travaille » pour recevoir des courses.",
};

export function creerBotLivreur(o: OptionsBotLivreur) {
  const { base, routeur, parametres: p, telegram } = o;
  const maintenant = o.maintenant ?? (() => new Date());

  // ------------------------------------------------------------------------------------------------ envoi

  async function dire(
    personneId: string,
    texte: string,
    opts: { boutons?: Bouton[]; clavier?: ClavierTelegram; canal?: MessageUnifie["canal"] } = {},
  ) {
    return routeur.envoyer({
      personneId,
      modele: "bot_reponse",
      variables: { texte },
      ...(opts.boutons ? { boutons: opts.boutons } : {}),
      ...(opts.clavier ? { clavier: opts.clavier } : {}),
      // Un candidat n'a pas encore le rôle livreur : sans cela, le routeur lui répondrait par SMS.
      repondreSur: opts.canal ?? "telegram",
    });
  }

  /** Message à un utilisateur Telegram dont on ne connaît pas encore le numéro. */
  async function direInconnu(telegramId: number, texte: string, clavier?: ClavierTelegram) {
    await telegram.envoyer({ telephone: null, telegramId, texte, ...(clavier ? { clavier } : {}) });
  }

  const avertirAdmins = async (texte: string, boutons?: Bouton[]) => {
    for (const id of await base.admins()) await dire(id, texte, boutons ? { boutons } : {});
  };

  /** Un appel annexe (heure estimée, score) qui échoue est journalisé : le livreur reçoit quand même sa réponse. */
  async function sansBloquer(nom: string, f: () => Promise<unknown>) {
    try {
      await f();
    } catch (e) {
      (o.journaliser ?? ((m: string) => console.error(m)))(`Bot livreur (${nom}) : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ------------------------------------------------------------------------------------------------ course en cours

  function boutonsEtape(statut: string): Bouton[] {
    const probleme = { id: "probleme", libelle: "⚠️ Problème" };
    if (statut === "acceptee") return [{ id: "etape:au_depart", libelle: "📍 Je suis arrivé au départ" }, probleme];
    if (statut === "au_depart") return [{ id: "etape:recuperee", libelle: "📦 J'ai récupéré le colis" }, probleme];
    if (statut === "recuperee") return [{ id: "etape:a_destination", libelle: "🏁 Je suis arrivé à destination" }, probleme];
    return [probleme];
  }

  /** Décrit la prochaine étape de la course en cours, avec les liens d'itinéraire. */
  async function resumeCourse(livreur: string, canal?: MessageUnifie["canal"]) {
    const c = await base.courseInfo(livreur);
    if (!c.ok) return;
    const liens = liensItineraire(c.cible_lat, c.cible_lon);
    const consigne =
      c.statut === "acceptee"
        ? `Allez au point de départ (${c.zone_depart}).`
        : c.statut === "au_depart"
          ? "Récupérez le colis, puis confirmez."
          : c.statut === "recuperee"
            ? `Allez au point d'arrivée (${c.zone_arrivee}).`
            : "Demandez le code à 4 chiffres au destinataire et envoyez-le ici pour terminer la course.";
    const contact = c.expediteur_tel && c.statut !== "a_destination" ? `\nContact de l'expéditeur : ${c.expediteur_tel}` : "";
    if (canal === "sms") {
      // Par SMS : pas de boutons numérotés (ils se mélangeraient avec les codes 1, 2, 3, 0), seulement la consigne.
      const point = `${liens.google}`;
      await dire(
        livreur,
        `Course ${c.numero} : ${consigne}${contact}\nItinéraire : ${point}\nRépondez 2 quand vous avez le colis, 3 suivi du code (ex. 3 4821) à la livraison, 0 pour un problème.`,
        { canal },
      );
      return;
    }
    const boutons: Bouton[] = [
      ...(c.statut === "a_destination"
        ? []
        : [
            { id: "itineraire_google", libelle: "🗺 Google Maps", url: liens.google },
            { id: "itineraire_waze", libelle: "🗺 Waze", url: liens.waze },
          ]),
      ...boutonsEtape(c.statut),
    ];
    await dire(livreur, `Course ${c.numero} : ${consigne}${contact}`, { boutons, ...(canal ? { canal } : {}) });
  }

  async function reponseEtape(livreur: string, r: Resultat, canal: MessageUnifie["canal"]) {
    if (r.ok) {
      if (r.code === "livree") {
        await dire(livreur, `✅ Course ${r.numero} terminée. Merci ! Vos gains sont comptés dans votre solde.`, { canal, clavier: "menu" });
        if (o.apresLivraison) await sansBloquer("après livraison", () => o.apresLivraison!(livreur, r.course_id));
        return;
      }
      await dire(livreur, r.a_verifier ? "C'est noté (position non vérifiée : l'administrateur pourra la contrôler)." : "C'est noté.", { canal });
      await resumeCourse(livreur, canal);
      return;
    }
    const messages: Record<string, string> = {
      aucune_course: "Vous n'avez pas de course en cours.",
      etape_impossible: "Cette étape ne correspond pas à l'avancement de votre course.",
      position_requise: "Partagez d'abord votre position en direct dans cette conversation, puis recommencez.",
      trop_loin: `Vous êtes à ${r.distance_m} m du point : rapprochez-vous (moins de ${r.rayon_m} m) puis recommencez.`,
      code_faux: `Code incorrect (${r.erreurs} sur ${r.max}). Redemandez le code au destinataire.`,
      code_bloque: `Trop d'erreurs : la remise est bloquée ${r.minutes} minutes. Appuyez sur « Problème » si besoin.`,
    };
    await dire(livreur, messages[r.code ?? ""] ?? "Action impossible pour le moment.", { canal });
  }

  // ------------------------------------------------------------------------------------------------ propositions

  /** Envoie une proposition de course à un livreur (appelé par l'attribution, étape 7). Sans réponse après le délai, le SMS prend le relais. */
  async function proposerCourse(course: string, livreur: string, infos: InfosProposition, opts: { exclusif?: boolean } = {}) {
    const r = await base.creerProposition(course, livreur, opts.exclusif ?? false);
    if (!r.ok) return { ok: false as const, code: r.code as string };
    const envoi = await routeur.envoyer({
      personneId: livreur,
      modele: "proposition_course",
      priorite: "proposition",
      variables: { ...infos, delai: r.delai_s },
    });
    return { ok: true as const, propositionId: r.proposition_id as string, delaiS: r.delai_s as number, envoi };
  }

  async function reponseProposition(livreur: string, accepte: boolean, canal: MessageUnifie["canal"]) {
    const r = await base.repondre(livreur, accepte ? "acceptee" : "refusee");
    if (!r.ok) {
      await dire(livreur, MOTIF_REFUS[r.code ?? ""] ?? "Impossible de traiter votre réponse.", { canal });
      return;
    }
    if (!accepte) {
      await dire(livreur, "Course refusée. Vous restez disponible.", { canal });
      return;
    }
    await dire(livreur, `✅ Course ${r.numero} acceptée.`, { canal });
    // Le code de remise n'est connu que du serveur : il part à l'expéditeur, jamais au livreur.
    if (r.expediteur_id && r.code_remise) {
      await routeur.envoyer({ personneId: r.expediteur_id, modele: "code_remise", variables: { code: r.code_remise } });
    }
    if (o.apresAcceptation) await sansBloquer("après acceptation", () => o.apresAcceptation!(r.course_id, livreur));
    await resumeCourse(livreur, canal);
  }

  // ------------------------------------------------------------------------------------------------ menu

  const argent = (n: number) => `${new Intl.NumberFormat("fr-FR").format(n).replace(/[  ]/g, " ")} FCFA`;

  async function commande(livreur: string, cmd: NonNullable<ReturnType<typeof commandeMenu>>, canal: MessageUnifie["canal"]) {
    const opts = { canal, clavier: "menu" as const };
    if (cmd === "travaille") {
      const r = await base.travaille(livreur);
      const m: Record<string, string> = {
        disponible: "🟢 Vous êtes disponible. Gardez votre position en direct partagée pour recevoir des courses.",
        position_requise: "Partagez d'abord votre position en direct dans cette conversation, puis appuyez de nouveau sur « Je travaille ».",
        en_course: "Vous avez une course en cours.",
        non_actif: "Votre compte n'est pas actif.",
      };
      await dire(livreur, m[r.ok ? "disponible" : (r.code ?? "")] ?? "Action impossible.", opts);
      return;
    }
    if (cmd === "arrete") {
      const r = await base.arrete(livreur);
      await dire(livreur, r.ok ? "🔴 Vous êtes hors ligne. À bientôt !" : r.code === "en_course" ? "Terminez d'abord votre course en cours." : "Action impossible.", opts);
      return;
    }
    if (cmd === "aide") {
      await dire(livreur, "Besoin d'aide ? Appuyez sur « ⚠️ Problème » pendant une course, ou écrivez « Contester » pour contester une sanction. Un conseiller vous répondra.", opts);
      return;
    }
    if (cmd === "contester") {
      await base.probleme(livreur, "Contestation de sanction demandée par le livreur");
      await avertirAdmins("Un livreur demande à contester une sanction.");
      await dire(livreur, "Votre demande est transmise : un conseiller vous répond.", opts);
      return;
    }
    const m = await base.menuInfo(livreur);
    if (!m.ok) return;
    if (cmd === "gains") await dire(livreur, `Aujourd'hui : ${m.courses_du_jour} course(s), ${argent(m.gains_du_jour)} gagnés.`, opts);
    else if (cmd === "solde")
      await dire(livreur, `Solde : ${argent(m.solde)}\nCaution : ${argent(m.caution)}${m.especes_dues > 0 ? `\nEspèces à régler : ${argent(m.especes_dues)}` : ""}`, opts);
    else if (cmd === "score") await dire(livreur, `Votre score : ${m.score}/100.`, opts);
  }

  // ------------------------------------------------------------------------------------------------ livreur actif

  async function livreurActif(m: MessageUnifie, livreur: string) {
    const canal = m.canal;

    if (m.position) {
      await base.position(livreur, m.position.lon, m.position.lat, undefined, m.recuLe);
      return;
    }

    // SMS de secours : « 1 » accepter, « 2 » récupéré, « 3 4821 » livré, « 0 » problème.
    if (canal === "sms") {
      if (m.bouton === "accepter" || m.bouton === "refuser") return reponseProposition(livreur, m.bouton === "accepter", canal);
      const s = interpreterSms(m.texte);
      if (!s) {
        await dire(livreur, "Je n'ai pas compris. Répondez 1 (accepter), 2 (colis récupéré), 3 suivi du code (ex. 3 4821) ou 0 (problème).", { canal });
        return;
      }
      if (s.type === "accepter") return reponseProposition(livreur, true, canal);
      if (s.type === "probleme") return signaler(livreur, canal);
      const c = await base.courseInfo(livreur);
      if (!c.ok) return dire(livreur, "Vous n'avez pas de course en cours.", { canal });
      if (s.type === "recupere") {
        if (c.statut === "acceptee") {
          const r1 = await base.avancer(livreur, "au_depart", undefined, true);
          if (!r1.ok) return reponseEtape(livreur, r1, canal);
        }
        return reponseEtape(livreur, await base.avancer(livreur, "recuperee", undefined, true), canal);
      }
      // livré avec le code
      if (c.statut === "recuperee") {
        const r1 = await base.avancer(livreur, "a_destination", undefined, true);
        if (!r1.ok) return reponseEtape(livreur, r1, canal);
      }
      return reponseEtape(livreur, await base.avancer(livreur, "livree", s.code, true), canal);
    }

    // Boutons (Telegram)
    if (m.bouton) {
      if (m.bouton === "accepter" || m.bouton === "refuser") return reponseProposition(livreur, m.bouton === "accepter", canal);
      if (m.bouton === "probleme") return signaler(livreur, canal);
      if (m.bouton.startsWith("etape:")) {
        const vers = m.bouton.slice(6) as "au_depart" | "recuperee" | "a_destination";
        return reponseEtape(livreur, await base.avancer(livreur, vers), canal);
      }
      return;
    }

    const texte = m.texte?.trim();
    if (!texte) return;
    const cmd = commandeMenu(texte);
    if (cmd) return commande(livreur, cmd, canal);

    // Un code à 4 chiffres vaut remise quand la course est à destination.
    if (/^\d{4}$/.test(texte)) {
      const c = await base.courseInfo(livreur);
      if (c.ok && c.statut === "a_destination") return reponseEtape(livreur, await base.avancer(livreur, "livree", texte), canal);
    }
    await dire(livreur, "Utilisez les boutons du menu pour continuer.", { canal, clavier: "menu" });
  }

  async function signaler(livreur: string, canal: MessageUnifie["canal"]) {
    const r = await base.probleme(livreur);
    await avertirAdmins(`ALERTE : un livreur signale un problème${r.course_id ? " pendant une course" : ""}.`);
    await dire(livreur, "Votre signalement est transmis à l'administrateur. Votre sécurité passe avant la course.", { canal });
  }

  // ------------------------------------------------------------------------------------------------ administrateur

  async function admin(m: MessageUnifie, adminId: string): Promise<boolean> {
    const b = m.bouton;
    if (!b || !(b.startsWith("valider:") || b.startsWith("refuser:"))) return false;
    const [decision, livreur] = b.split(":") as ["valider" | "refuser", string];
    const r = await base.decider(livreur, adminId, decision);
    if (r.ok) {
      await routeur.envoyer({ personneId: livreur, modele: decision === "valider" ? "inscription_validee" : "inscription_refusee", clavier: "menu" });
      await dire(adminId, decision === "valider" ? "✅ Livreur validé." : "Inscription refusée.");
    } else {
      const m2: Record<string, string> = {
        deja_decide: "Ce dossier a déjà été traité.",
        dossier_incomplet: "Le dossier est incomplet : pièces, formation ou charte manquantes.",
        non_autorise: "Vous n'êtes pas autorisé à valider un livreur.",
      };
      await dire(adminId, m2[r.code ?? ""] ?? "Décision impossible.");
    }
    return true;
  }

  // ------------------------------------------------------------------------------------------------ inscription

  const etat = async (m: MessageUnifie): Promise<Etat | null> => (m.telegramId === undefined ? null : await base.etatLire(m.telegramId));
  const sauver = (m: MessageUnifie, nom: string, donnees: Record<string, unknown>) => base.etatEcrire(m.telegramId!, nom, donnees, 7 * 24 * 3600);

  function boutonsQuestion(i: number, q: { choix: readonly string[] }): Bouton[] {
    return q.choix.map((c, k) => ({ id: `q${i}:${k}`, libelle: c.length > 60 ? `${c.slice(0, 57)}…` : c }));
  }

  async function poserQuestion(personne: string, i: number) {
    const qs = questionsQuiz(p);
    const q = qs[i]!;
    await dire(personne, `Question ${i + 1}/${qs.length}\n${q.question}\n${q.choix.map((c, k) => `${k + 1}. ${c}`).join("\n")}`, { boutons: boutonsQuestion(i, q) });
  }

  async function lancerFormation(m: MessageUnifie, personne: string, donnees: Record<string, any>) {
    for (const msg of messagesFormation(p)) await dire(personne, msg);
    await dire(personne, "Maintenant, un quiz de 10 questions. Il faut " + p.quizBonnesReponses + " bonnes réponses.");
    await sauver(m, "quiz", { ...donnees, quiz: [], essais: donnees.essais ?? 0 });
    await poserQuestion(personne, 0);
  }

  async function demanderDocument(personne: string, i: number) {
    const type = p.documentsRequis[i]!;
    await dire(personne, `📷 Pièce ${i + 1}/${p.documentsRequis.length} : envoyez une photo de ${LIBELLES_DOCUMENTS[type] ?? type}.`);
  }

  async function terminerInscription(m: MessageUnifie, personne: string, donnees: Record<string, any>) {
    await base.etatEffacer(m.telegramId!);
    const manque = await base.manque(personne);
    const recu = p.documentsRequis.filter((d) => !manque.documents.includes(d)).length;
    await avertirAdmins(
      `🆕 Nouveau livreur à valider : ${donnees.nom} (${m.telephone ?? "numéro Telegram"}). Mobile money : ${donnees.momo}. Pièces reçues : ${recu}/${p.documentsRequis.length}. Parrain : ${donnees.parrain ?? "aucun"}.`,
      [
        { id: `valider:${personne}`, libelle: "✅ Valider" },
        { id: `refuser:${personne}`, libelle: "❌ Refuser" },
      ],
    );
    await dire(personne, "🎉 Votre dossier est complet. Un administrateur le vérifie : vous recevrez un message dès qu'il est validé.", { clavier: "retirer" });
  }

  async function inscription(m: MessageUnifie, personne: string, e: Etat | null) {
    const texte = m.texte?.trim();
    const d = e?.donnees ?? {};

    if (!e) {
      await sauver(m, "nom", {});
      await dire(
        personne,
        `Bienvenue chez Yamba 🛵\nPour devenir livreur, il faut avoir ${p.ageMinimum} ans, une moto et vos papiers. Cela prend environ 10 minutes.\n\nQuel est votre nom complet ?`,
        { clavier: "retirer" },
      );
      return;
    }

    switch (e.nom) {
      case "nom": {
        if (!texte || texte.length < 3 || /^\d+$/.test(texte)) return void (await dire(personne, "Écrivez votre nom complet (prénom et nom)."));
        await sauver(m, "naissance", { ...d, nom: texte });
        return void (await dire(personne, "Votre date de naissance ? (JJ/MM/AAAA)"));
      }
      case "naissance": {
        const n = lireDateNaissance(texte, maintenant());
        if (!n) return void (await dire(personne, "Je n'ai pas compris la date. Écrivez-la ainsi : 25/03/1998."));
        if (ageRevolu(n, maintenant()) < p.ageMinimum) {
          await base.etatEffacer(m.telegramId!);
          return void (await dire(personne, `Désolé, il faut avoir au moins ${p.ageMinimum} ans pour devenir livreur Yamba.`));
        }
        await sauver(m, "momo", { ...d, naissance: n });
        return void (await dire(personne, "Votre numéro Mobile Money (MTN ou Airtel) pour recevoir vos gains ?"));
      }
      case "momo": {
        const tel = texte ? normaliserTelephone(texte) : null;
        if (!tel) return void (await dire(personne, "Ce numéro ne semble pas valide. Exemple : 06 123 45 67."));
        const r = await base.creerLivreur(personne, tel, d.naissance, d.nom);
        if (!r.ok && r.code !== "deja_inscrit") return void (await dire(personne, "Inscription impossible pour le moment. Un conseiller vous contactera."));
        await sauver(m, "document", { ...d, momo: tel, doc: 0 });
        await dire(personne, "Merci ! Je vais vous demander quelques photos.");
        return void (await demanderDocument(personne, 0));
      }
      case "document": {
        const fichier = m.media?.type === "image" ? m.media.idFournisseur : undefined;
        if (!fichier) return void (await dire(personne, "Envoyez une photo (pas un texte) pour cette pièce."));
        const i: number = d.doc;
        await base.ajouterDocument(personne, p.documentsRequis[i]!, fichier);
        if (i + 1 < p.documentsRequis.length) {
          await sauver(m, "document", { ...d, doc: i + 1 });
          return void (await demanderDocument(personne, i + 1));
        }
        await dire(personne, "Toutes les pièces sont reçues ✅. Passons à la formation : 8 courts messages, puis un quiz.");
        return void (await lancerFormation(m, personne, d));
      }
      case "quiz": {
        const qs = questionsQuiz(p);
        const mt = /^q(\d+):(\d)$/.exec(m.bouton ?? "");
        const i = d.quiz.length as number;
        if (!mt || Number(mt[1]) !== i) return void (await dire(personne, "Répondez avec les boutons sous la question."));
        const reponses = [...d.quiz, Number(mt[2])];
        if (reponses.length < qs.length) {
          await sauver(m, "quiz", { ...d, quiz: reponses });
          return void (await poserQuestion(personne, reponses.length));
        }
        const bonnes = corrigerQuiz(qs, reponses);
        if (bonnes >= p.quizBonnesReponses) {
          await base.formationReussie(personne);
          await sauver(m, "charte", { ...d, quiz: undefined });
          await dire(personne, `Bravo : ${bonnes}/${qs.length} ✅`);
          return void (await dire(personne, TEXTE_CHARTE, { boutons: [{ id: "charte_ok", libelle: "✅ J'accepte" }, { id: "charte_non", libelle: "Je refuse" }] }));
        }
        const essais = (d.essais ?? 0) + 1;
        if (essais >= p.quizEssais) {
          await base.etatEffacer(m.telegramId!);
          await avertirAdmins(`Un candidat livreur a échoué ${essais} fois au quiz : ${d.nom}.`);
          return void (await dire(personne, `Résultat : ${bonnes}/${qs.length}. Vous avez utilisé vos ${p.quizEssais} essais : un conseiller vous contactera.`));
        }
        await dire(personne, `Résultat : ${bonnes}/${qs.length}. Il faut ${p.quizBonnesReponses} bonnes réponses. Relisez la formation, puis réessayez (essai ${essais + 1}/${p.quizEssais}).`);
        return void (await lancerFormation(m, personne, { ...d, essais }));
      }
      case "charte": {
        if (m.bouton === "charte_non") {
          await base.etatEffacer(m.telegramId!);
          return void (await dire(personne, "Sans l'acceptation de la charte, nous ne pouvons pas finaliser votre inscription."));
        }
        if (m.bouton !== "charte_ok") return void (await dire(personne, "Appuyez sur « J'accepte » ou « Je refuse »."));
        for (const t of ["cgu", "charte", "colis_interdits", "donnees"] as const) await base.consentement(personne, t, VERSION_TEXTES);
        await sauver(m, "parrain", d);
        return void (await dire(personne, "Un livreur Yamba vous a-t-il recommandé ? Envoyez son numéro, ou répondez « Non »."));
      }
      case "parrain": {
        if (texte && !/^non$/i.test(texte)) {
          const tel = normaliserTelephone(texte);
          const parrain = tel ? await base.trouverPersonne(tel) : null;
          if (!parrain || !parrain.livreur_statut) {
            return void (await dire(personne, "Je ne trouve pas de livreur avec ce numéro. Réessayez, ou répondez « Non »."));
          }
          await routeur.envoyer({
            personneId: parrain.id,
            modele: "parrain_demande",
            variables: { nom: d.nom, telephone: m.telephone ?? d.momo },
            boutons: [
              { id: `parrain_oui:${personne}`, libelle: "✅ Oui, je le recommande" },
              { id: `parrain_non:${personne}`, libelle: "Non" },
            ],
          });
          d.parrain = tel;
        } else if (!texte) {
          return void (await dire(personne, "Envoyez un numéro, ou répondez « Non »."));
        }
        return void (await terminerInscription(m, personne, d));
      }
      default:
        await base.etatEffacer(m.telegramId!);
    }
  }

  // ------------------------------------------------------------------------------------------------ entrée

  /** Traite un message reçu (déjà enregistré par le routeur). */
  async function traiter(m: MessageUnifie, personneId: string | null) {
    if (!personneId) {
      // Telegram : on ne sait pas encore qui parle. SMS d'un numéro inconnu : ignoré.
      if (m.canal === "telegram" && m.telegramId !== undefined) {
        await direInconnu(
          m.telegramId,
          "Bienvenue chez Yamba 🛵 Pour commencer, partagez votre numéro de téléphone avec le bouton ci-dessous.",
          "contact",
        );
      }
      return;
    }

    // Réponse d'un parrain : valable pour tout livreur confirmé, quel que soit son état.
    if (m.bouton?.startsWith("parrain_oui:")) {
      const r = await base.confirmerParrain(personneId, m.bouton.slice("parrain_oui:".length));
      await dire(personneId, r.ok ? "Merci, votre recommandation est enregistrée." : "Vous ne pouvez pas recommander ce livreur pour le moment.");
      return;
    }
    if (m.bouton?.startsWith("parrain_non:")) return void (await dire(personneId, "C'est noté, merci."));

    if ((await base.admins()).includes(personneId)) {
      if (await admin(m, personneId)) return;
      const rep = m.texte && o.administration ? await o.administration(m.texte, personneId) : null;
      if (rep) return void (await dire(personneId, rep.texte));
    }

    const info = await base.menuInfo(personneId);
    // L'inscription se fait uniquement par Telegram : un SMS d'un numéro qui n'est pas livreur est ignoré.
    if (!info.ok && m.telegramId === undefined) return;
    const e = await etat(m);
    if (!info.ok) return inscription(m, personneId, e);
    if (info.statut === "en_attente") {
      if (e) return inscription(m, personneId, e);
      await dire(personneId, "Votre dossier est en cours de vérification. Vous recevrez un message dès qu'il est validé.");
      return;
    }
    if (["nouveau", "confirme", "premium"].includes(info.statut)) return livreurActif(m, personneId);
    await dire(personneId, "Votre compte livreur n'est pas actif. Écrivez « Aide » pour joindre un conseiller.", { canal: m.canal });
  }

  /** Reçoit un message brut : enregistrement par le routeur, puis traitement. Un message déjà vu est ignoré. */
  async function recevoir(m: MessageUnifie) {
    const issue = await routeur.recevoir(m);
    if (issue.statut === "doublon") return { statut: "doublon" as const };
    await traiter(issue.message, issue.personneId);
    return { statut: "traite" as const };
  }

  /** Alerte écrite aux administrateurs (par Telegram). */
  const alerterAdmins = (texte: string) => avertirAdmins(`ALERTE : ${texte}`);

  return { recevoir, traiter, proposerCourse, alerterAdmins };
}

export type BotLivreur = ReturnType<typeof creerBotLivreur>;
