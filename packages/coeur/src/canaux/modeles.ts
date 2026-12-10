import type { Bouton } from "./types";

/**
 * Modèles de messages. Le cœur demande « envoyer(personne, clé_modèle, variables) » ; il ne choisit ni le canal ni
 * la mise en forme. Les variables s'écrivent {nom} ; une variable manquante est une erreur, jamais un message
 * qui part avec « {code} » écrit dedans.
 */
interface Modele {
  texte: string;
  boutons?: Bouton[];
}

export const MODELES: Record<string, Modele> = {
  code_remise: { texte: "Votre code de remise : {code}. Donnez-le au livreur uniquement à la livraison." },
  course_acceptee: { texte: "{livreur} prend votre course. Suivi en direct : {lien}" },
  course_livree: { texte: "Votre colis a été livré. Merci d'avoir choisi Yamba." },
  demande_note: {
    texte: "Comment s'est passée la livraison ? Donnez une note de 1 à 5.",
    boutons: [1, 2, 3, 4, 5].map((n) => ({ id: `note_${n}`, libelle: `${n}` })),
  },
  proposition_course: {
    texte:
      "📦 Nouvelle course. Départ : {depart} ({approche} km de vous). Arrivée : {arrivee}, {distance} km. Vous gagnez {gain} FCFA. Espèces à encaisser : {especes} FCFA. Répondez dans les {delai} s.",
    boutons: [
      { id: "accepter", libelle: "Accepter" },
      { id: "refuser", libelle: "Refuser" },
    ],
  },
  // Réponse libre du bot (la mise en forme et le canal sont ceux de la conversation).
  bot_reponse: { texte: "{texte}" },
  inscription_a_valider: {
    texte: "🆕 Nouveau livreur à valider : {nom} ({telephone}). Mobile money : {momo}. Pièces reçues : {documents}. Parrain : {parrain}.",
  },
  inscription_validee: {
    texte:
      "✅ Votre compte livreur est activé. Pour recevoir des courses : partagez votre position en direct dans cette conversation, puis appuyez sur « Je travaille ».",
  },
  inscription_refusee: { texte: "Votre inscription n'a pas été retenue. Vous pouvez écrire « Aide » pour en parler à un conseiller." },
  parrain_demande: { texte: "{nom} ({telephone}) indique que vous êtes son parrain chez Yamba. Le confirmez-vous ?" },
  // --- Parcours client (étape 8, section 12.1). Textes provisoires : à relire par l'administrateur. ---
  premier_message: {
    texte: "Bonjour, ici Yamba 👋 Nous livrons vos colis à moto à Brazzaville et à Pointe-Noire. Que souhaitez-vous faire ?",
    boutons: [
      { id: "envoyer", libelle: "Envoyer un colis" },
      { id: "suivre", libelle: "Suivre une course" },
      { id: "conseiller", libelle: "Parler à un conseiller" },
    ],
  },
  choisir_option: {
    texte: "Je n'ai pas bien compris. Choisissez une option :",
    boutons: [
      { id: "envoyer", libelle: "Envoyer un colis" },
      { id: "suivre", libelle: "Suivre une course" },
      { id: "conseiller", libelle: "Parler à un conseiller" },
    ],
  },
  consentement: {
    texte:
      "Avant de commencer : en continuant, vous acceptez les conditions de Yamba et la liste des colis interdits (argent liquide, bijoux, armes, drogues, animaux vivants, produits dangereux, alcool non scellé). Acceptez-vous ?",
    boutons: [
      { id: "accepter_conditions", libelle: "J'accepte" },
      { id: "refuser_conditions", libelle: "Je refuse" },
    ],
  },
  consentement_refuse: { texte: "D'accord : sans votre accord, je ne peux pas prendre de commande. Écrivez-moi si vous changez d'avis." },
  demande_depart: { texte: "Envoyez la position du point de départ (📎 → Position), ou écrivez l'adresse avec un repère." },
  demande_arrivee: { texte: "Et la position ou l'adresse du destinataire ? Ajoutez son numéro de téléphone." },
  demande_numero: { texte: "Quel est le numéro de téléphone du destinataire ?" },
  numero_invalide: { texte: "Ce numéro n'est pas valide. Écrivez-le par exemple comme 06 123 45 67." },
  lieu_approximatif: { texte: "Je place « {lieu} » au centre du quartier {zone}. Pour un prix exact, envoyez plutôt la position." },
  lieu_inconnu: { texte: "Je n'arrive pas à situer « {lieu} ». Envoyez la position (📎 → Position) ou précisez le quartier." },
  devis: {
    texte: "{depart} → {arrivee}, {distance} km. Prix : {prix} FCFA. Trajet estimé : environ {duree} min (hors recherche du livreur).",
    boutons: [
      { id: "payer", libelle: "Payer maintenant" },
      { id: "destinataire_paie", libelle: "Le destinataire paie" },
      { id: "annuler", libelle: "Annuler" },
    ],
  },
  devis_fiable: {
    texte: "{depart} → {arrivee}, {distance} km. Prix : {prix} FCFA. Trajet estimé : environ {duree} min (hors recherche du livreur).",
    boutons: [
      { id: "payer", libelle: "Payer maintenant" },
      { id: "especes", libelle: "Payer en espèces" },
      { id: "destinataire_paie", libelle: "Le destinataire paie" },
      { id: "annuler", libelle: "Annuler" },
    ],
  },
  devis_refuse: { texte: "{message} Un conseiller peut vous aider : écrivez « conseiller »." },
  devis_expire: {
    texte: "Ce prix n'est plus valable (il l'est 15 minutes). Voulez-vous refaire une demande ?",
    boutons: [{ id: "envoyer", libelle: "Envoyer un colis" }],
  },
  choisir_operateur: {
    texte: "Pour payer {prix} FCFA par Mobile Money : sur quel réseau est {payeur} ?",
    boutons: [
      { id: "op_mtn", libelle: "MTN" },
      { id: "op_airtel", libelle: "Airtel" },
      { id: "annuler", libelle: "Annuler" },
    ],
  },
  demande_paiement: {
    texte:
      "Une demande de {prix} FCFA arrive sur {payeur} ({operateur}). Entrez le code secret Mobile Money pour confirmer. La demande reste valable 15 minutes. Le paiement est confirmé automatiquement, inutile d'envoyer une capture.",
  },
  paiement_deja_en_cours: {
    texte: "Une demande de paiement est déjà envoyée : regardez votre téléphone et entrez le code secret Mobile Money. Elle reste valable 15 minutes.",
  },
  paiement_confirme: { texte: "Paiement de {prix} FCFA reçu. Nous cherchons un livreur pour la course {numero}. Suivi : {lien}" },
  paiement_echoue: {
    texte: "Le paiement de la course {numero} n'a pas abouti. Si une somme a été débitée, écrivez « conseiller » : nous la vérifions. Voulez-vous réessayer ?",
    boutons: [
      { id: "payer", libelle: "Réessayer" },
      { id: "annuler", libelle: "Annuler" },
    ],
  },
  paiement_expire: {
    texte: "Le délai de paiement de la course {numero} est dépassé et la course est annulée. Si une somme a été débitée, écrivez « conseiller ». Vous pouvez refaire une demande.",
    boutons: [{ id: "envoyer", libelle: "Envoyer un colis" }],
  },
  paiement_tardif: {
    texte: "Votre paiement pour la course {numero} est arrivé après l'annulation de la course. Un conseiller vérifie et vous répond {delai}.",
  },
  paiement_indisponible: {
    texte: "Le paiement en ligne est momentanément indisponible. Un client fiable peut payer en espèces ; sinon, réessayez dans quelques minutes.",
  },
  especes_refusees: { texte: "Le paiement en espèces n'est pas encore possible pour votre compte (il s'ouvre après 5 courses sans incident). Vous pouvez payer en ligne." },
  especes_plafond: { texte: "Cette course dépasse le plafond d'espèces ({plafond} FCFA). Vous pouvez la payer en ligne." },
  recherche_en_cours: { texte: "C'est noté : nous cherchons un livreur pour la course {numero}. Suivi : {lien}" },
  aucun_livreur_avant: {
    texte:
      "Aucun livreur libre près de vous pour l'instant. Je vous préviens dès qu'un livreur est disponible (réponse dans les 24 h), ou programmez la course.",
    boutons: [
      { id: "prevenir", libelle: "Me prévenir" },
      { id: "programmer", libelle: "Programmer" },
    ],
  },
  prevenir_ok: { texte: "C'est noté : je vous préviens dès qu'un livreur est disponible près de vous (pendant 24 h)." },
  programmer_bientot: { texte: "La programmation de courses arrive bientôt. En attendant, je peux vous prévenir dès qu'un livreur est disponible." },
  livreur_disponible: { texte: "Un livreur est disponible près de vous. Écrivez « Envoyer un colis » pour commander." },
  choix_sans_livreur: {
    texte:
      "Aucun livreur n'a pu prendre la course {numero} pour l'instant. Que préférez-vous ? Le crédit Yamba ajoute {bonus} FCFA à votre solde.",
    boutons: [
      { id: "attendre", libelle: "Attendre encore" },
      { id: "credit", libelle: "Crédit Yamba" },
      { id: "rembourser", libelle: "Remboursement" },
    ],
  },
  choix_sans_livreur_especes: {
    texte: "Aucun livreur n'a pu prendre la course {numero} pour l'instant. Que préférez-vous ?",
    boutons: [
      { id: "attendre", libelle: "Attendre encore" },
      { id: "annuler_sans_frais", libelle: "Annuler" },
    ],
  },
  choix_attendre_ok: { texte: "D'accord, je relance la recherche d'un livreur pour 15 minutes." },
  choix_credit_ok: { texte: "Votre course est annulée. {montant} FCFA sont en crédit Yamba, utilisables sur votre prochaine commande." },
  choix_credit_auto: {
    texte:
      "Sans réponse de votre part, la course {numero} est annulée et {montant} FCFA sont en crédit Yamba. Vous pouvez toujours demander le remboursement : écrivez « remboursement ».",
  },
  choix_remboursement_ok: { texte: "Votre course est annulée. Le remboursement de {montant} FCFA sera payé à la main au prochain créneau ({jour})." },
  choix_annule_ok: { texte: "Votre course est annulée. Rien n'est à payer." },
  remboursement_apres_credit: { texte: "J'ouvre une demande de remboursement : un conseiller vous répond {delai}." },
  confirmer_action: {
    texte: "{question} Répondez 1 pour confirmer.",
    boutons: [
      { id: "confirmer_oui", libelle: "Oui, confirmer" },
      { id: "confirmer_non", libelle: "Non" },
    ],
  },
  confirmation_annulee: { texte: "D'accord, je ne fais rien." },
  annulation_ok: { texte: "Votre course {numero} est annulée. Rien n'est à payer." },
  annulation_a_traiter: { texte: "Votre course est déjà payée ou en cours : j'ouvre un dossier et un conseiller vous répond {delai}." },
  aucune_annulation: { texte: "Je ne trouve aucune course à annuler." },
  statut_course: { texte: "Course {numero} : {libelle}. Suivi : {lien}" },
  aucune_course: {
    texte: "Je ne trouve aucune course récente. Voulez-vous envoyer un colis ?",
    boutons: [{ id: "envoyer", libelle: "Envoyer un colis" }],
  },
  note_merci: { texte: "Merci pour votre note ({note}/5) !" },
  note_basse: { texte: "Merci. Nous sommes désolés que la livraison ne se soit pas bien passée : un conseiller regarde votre cas {delai}." },
  ticket_ouvert: { texte: "J'ai transmis votre demande à un conseiller. Il vous répond {delai}." },
  alarme_client: { texte: "Nous prenons votre situation très au sérieux : un conseiller vous contacte tout de suite. Si vous êtes en danger, appelez les secours." },
  bloque: { texte: "Votre compte ne peut pas passer de commande pour le moment. Un conseiller peut vous répondre : écrivez « conseiller »." },
  bloque_temporaire: { texte: "Vous avez annulé plusieurs commandes aujourd'hui : les commandes sont suspendues 24 h. Un conseiller peut vous aider si besoin." },
  vocal_illisible: { texte: "Je n'ai pas pu écouter votre message vocal. Pouvez-vous l'écrire ?" },
  prix_info: {
    texte: "{depart} → {arrivee} : environ {distance} km, {prix} FCFA (estimation au centre des quartiers). Pour commander, appuyez sur « Envoyer un colis ».",
    boutons: [{ id: "envoyer", libelle: "Envoyer un colis" }],
  },
  prix_sans_trajet: { texte: "Le prix dépend de la distance : envoyez-moi la position de départ et celle de l'arrivée, et je vous donne le prix exact." },
  alerte_ia_cout: { texte: "ALERTE : l'IA coûte en moyenne {cout} FCFA par course livrée sur 7 jours (seuil {seuil})." },
  alerte_ticket: { texte: "TICKET niveau {niveau} ({categorie}) : {resume}" },
  alarme_admin: { texte: "🚨 ALARME : {categorie} — course {numero}. Action par défaut appliquée : {action}. Détail : {resume}" },
  versement_prevu: { texte: "Versement prévu {jour} : {montant} FCFA." },
  remboursement_prevu: { texte: "Remboursement de {montant} FCFA prévu {jour}." },
  alerte_admin: { texte: "ALERTE : {detail}" },
};

export class ErreurModele extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurModele";
  }
}

export interface MessageRendu {
  texte: string;
  boutons?: Bouton[];
}

export function rendreModele(cle: string, variables: Record<string, string | number> = {}): MessageRendu {
  const modele = MODELES[cle];
  if (!modele) throw new ErreurModele(`Modèle de message inconnu : « ${cle} »`);
  const texte = modele.texte.replace(/\{(\w+)\}/g, (_, nom: string) => {
    const v = variables[nom];
    if (v === undefined || v === null || String(v) === "") throw new ErreurModele(`Variable « ${nom} » manquante pour le modèle « ${cle} »`);
    return String(v);
  });
  return modele.boutons ? { texte, boutons: modele.boutons } : { texte };
}
