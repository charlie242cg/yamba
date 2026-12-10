import type { ParametresBot } from "./parametres";

/**
 * Formation du livreur (section 11.1, point 6) : 8 courts messages puis un quiz de 10 questions.
 * Les règles et les chiffres viennent du cahier des charges et des paramètres, jamais écrits au hasard.
 * ⚠ Les formulations sont de moi : à relire par Yamba avant le lancement.
 */
export function messagesFormation(p: ParametresBot): string[] {
  const commission = Math.round(p.commissionTaux * 100);
  return [
    `📦 Accepter une course\nQuand une course vous est proposée, vous avez ${p.delaiPropositionS} secondes pour appuyer sur « Accepter » ou « Refuser ». Une seule course vous est proposée à la fois. Sans réponse, elle passe au livreur suivant : votre taux d'acceptation baisse un peu, rien de plus (et la nuit, sans aucun effet).`,
    `🔑 Le code de remise\nÀ la livraison, le destinataire vous donne un code à 4 chiffres. Vous le saisissez dans cette conversation pour terminer la course. Ne remettez jamais le colis sans code. ${p.codeErreursMax} codes faux de suite bloquent la remise ${p.codeBlocageMin} minutes.`,
    `💵 Espèces et plafond\nQuand le client paie en espèces, c'est vous qui encaissez : cet argent est compté dans votre solde et vous le réglez le soir. Au début, vous pouvez porter jusqu'à ${p.plafondNouveau} FCFA d'espèces ; au-delà, on ne vous propose plus de course en espèces. Yamba prend ${commission} % de chaque course (0 % pendant vos ${p.commissionNouveauJours} premiers jours).`,
    `🚪 Destinataire absent\nAppuyez sur « Arrivé à destination » : le serveur vérifie que vous êtes à moins de ${p.rayonArriveM} m de l'adresse. Attendez ${p.attenteGratuiteColisMin} minutes (${p.attenteGratuiteRepasMin} pour un repas) et appelez le destinataire. Vous êtes toujours payé : course, attente et retour.`,
    "🚫 Colis interdits\nArgent liquide et titres, bijoux et métaux précieux, armes et munitions, drogues et médicaments sans ordonnance, animaux vivants, produits inflammables ou toxiques, déchets, tout objet illégal. L'alcool seulement scellé, vendu par un commerçant enregistré, livré à un adulte. Vous pouvez refuser un colis douteux sans pénalité.",
    "🛟 Sécurité\nVotre sécurité passe avant la course. En cas d'accident ou de problème, appuyez sur « Problème » : l'administrateur est prévenu et aucune sanction n'est enregistrée pour un accident. Le numéro d'un client ne sert que pendant la course : proposer des courses en dehors de Yamba est une faute grave.",
    "⭐ Les notes et votre score\nAprès chaque livraison, le client vous note de 1 à 5. Votre score tient compte de la note, de la ponctualité, du taux d'acceptation et du taux d'annulation. Plus il est haut, plus vous recevez de courses.",
    "⚖️ Sanctions\nRefus ou silence : seulement une baisse du taux d'acceptation. Abandon après acceptation : baisse du score, et 3 abandons en 7 jours = pause de 24 h. Espèces non réglées : plus de courses en espèces jusqu'à régularisation. Fraude, vol, violence, démarchage : suspension immédiate. Vous pouvez répondre « Contester » à toute sanction.",
  ];
}

export interface QuestionQuiz {
  question: string;
  choix: [string, string, string];
  /** Position de la bonne réponse (0, 1 ou 2). */
  bonne: 0 | 1 | 2;
}

export function questionsQuiz(p: ParametresBot): QuestionQuiz[] {
  return [
    {
      question: "Combien de temps avez-vous pour répondre à une proposition de course ?",
      choix: ["10 minutes", `${p.delaiPropositionS} secondes`, "Toute la journée"],
      bonne: 1,
    },
    {
      question: "Vous ne répondez pas à une proposition. Que se passe-t-il ?",
      choix: ["Vous êtes suspendu", "Vous perdez votre caution", "La course passe au livreur suivant et votre taux d'acceptation baisse un peu"],
      bonne: 2,
    },
    {
      question: "Le destinataire vous donne un code à 4 chiffres. Que faites-vous ?",
      choix: ["Je le saisis dans la conversation pour terminer la course", "Je le garde pour moi", "Je remets le colis sans code"],
      bonne: 0,
    },
    {
      question: "Combien de codes faux de suite bloquent la remise ?",
      choix: ["1", String(p.codeErreursMax), "10"],
      bonne: 1,
    },
    {
      question: "Le client paie en espèces. Qui garde l'argent ?",
      choix: ["Yamba le récupère tout de suite", "Le client le garde", "C'est moi : il est compté dans mon solde et je le règle le soir"],
      bonne: 2,
    },
    {
      question: "Vous portez trop d'espèces. Que se passe-t-il ?",
      choix: ["Rien", "On ne me propose plus de course en espèces jusqu'à ce que je règle", "Je suis exclu tout de suite"],
      bonne: 1,
    },
    {
      question: "Lequel de ces colis est interdit ?",
      choix: ["Un sac de vêtements", "Des bijoux ou de l'argent liquide", "Un colis de documents"],
      bonne: 1,
    },
    {
      question: "Le destinataire est absent. Que faites-vous ?",
      choix: ["Je valide « livré » sans code", "Je jette le colis", "J'attends, j'appelle le destinataire, et je suis quand même payé"],
      bonne: 2,
    },
    {
      question: "Vous avez un accident. Que faites-vous ?",
      choix: ["Je ne dis rien", "J'appuie sur « Problème » : l'administrateur est prévenu, aucune sanction pour un accident", "Je livre quand même le colis"],
      bonne: 1,
    },
    {
      question: "Un client vous propose des courses en dehors de Yamba. Que faites-vous ?",
      choix: ["J'accepte, c'est plus rentable", "Je lui donne le numéro d'un ami", "Je refuse : le démarchage est une faute grave"],
      bonne: 2,
    },
  ];
}

/** Nombre de bonnes réponses. Une réponse manquante compte pour fausse. */
export function corrigerQuiz(questions: readonly QuestionQuiz[], reponses: readonly (number | null | undefined)[]): number {
  return questions.reduce((n, q, i) => n + (reponses[i] === q.bonne ? 1 : 0), 0);
}
