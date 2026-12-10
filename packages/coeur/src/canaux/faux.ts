// Faux services pour les tests (jamais importés par le code de production).
import { mediaEntrant, type AccesCanaux, type MessageStocke } from "./routeur";
import type { Bouton, CanalMessage, EnvoiFournisseur, Fournisseur, MessageUnifie, PersonneRoutage, ResultatFournisseur } from "./types";

/** Fournisseur simulé : garde ce qu'on lui a demandé d'envoyer, peut être mis en panne. */
export class FauxFournisseur implements Fournisseur {
  readonly envoyes: EnvoiFournisseur[] = [];
  enPanne = false;
  private compteur = 0;

  constructor(private readonly nom: string) {}

  async envoyer(envoi: EnvoiFournisseur): Promise<ResultatFournisseur> {
    if (this.enPanne) return { ok: false, erreur: `${this.nom} indisponible` };
    this.envoyes.push(envoi);
    this.compteur += 1;
    return { ok: true, idExterne: `${this.nom}-${this.compteur}`, cout: 0 };
  }
}

interface LigneMessage extends MessageStocke {
  sens: "entrant" | "sortant";
  idExterne: string | null;
  statutEnvoi: string | null;
}

/** Même comportement que les fonctions SQL, en mémoire. Les deux sont vérifiés par le même contrat. */
export class AccesCanauxMemoire implements AccesCanaux {
  readonly personnes = new Map<string, PersonneRoutage>();
  readonly messages: LigneMessage[] = [];
  private n = 0;

  /** Crée une personne de test. */
  ajouterPersonne(p: Partial<PersonneRoutage> & { telephone: string }): PersonneRoutage {
    this.n += 1;
    const personne: PersonneRoutage = {
      id: `p${this.n}`,
      roles: ["client"],
      waDerniereEntreeLe: null,
      waDepuisPublicite: false,
      smsOk: true,
      telegramId: null,
      ...p,
    };
    this.personnes.set(personne.id, personne);
    return personne;
  }

  async enregistrerEntrant(m: MessageUnifie) {
    let personne =
      [...this.personnes.values()].find((p) => (m.telephone && p.telephone === m.telephone) || (m.telegramId !== undefined && p.telegramId === m.telegramId)) ??
      null;
    if (!personne && m.telephone) personne = this.ajouterPersonne({ telephone: m.telephone });
    if (personne && m.telephone && m.telegramId !== undefined && personne.telegramId === null) personne.telegramId = m.telegramId;

    if (m.idExterne && this.messages.some((x) => x.canal === m.canal && x.sens === "entrant" && x.idExterne === m.idExterne)) {
      return { messageId: null, personneId: personne?.id ?? null, doublon: true };
    }
    this.n += 1;
    const id = `m${this.n}`;
    this.messages.push({
      id,
      personneId: personne?.id ?? null,
      canal: m.canal,
      sens: "entrant",
      contenu: m.texte ?? null,
      media: mediaEntrant(m),
      idExterne: m.idExterne,
      statutEnvoi: null,
      creeLe: m.recuLe,
    });
    if (personne && m.canal === "whatsapp") {
      const dernier = personne.waDerniereEntreeLe;
      if (!dernier || m.recuLe >= dernier) personne.waDepuisPublicite = m.depuisPublicite ?? false;
      if (!dernier || m.recuLe > dernier) personne.waDerniereEntreeLe = m.recuLe;
    }
    return { messageId: id, personneId: personne?.id ?? null, doublon: false };
  }

  async personne(id: string) {
    return this.personnes.get(id) ?? null;
  }

  /** Horloge des messages sortants (réglable par les tests). */
  maintenant = () => new Date();

  async enregistrerSortant(s: { personneId: string; canal: CanalMessage; contenu: string; media: Record<string, unknown> }) {
    this.n += 1;
    const id = `m${this.n}`;
    this.messages.push({
      id,
      personneId: s.personneId,
      canal: s.canal,
      sens: "sortant",
      contenu: s.contenu,
      media: { ...s.media },
      idExterne: null,
      statutEnvoi: "en_attente",
      creeLe: this.maintenant(),
    });
    return id;
  }

  async marquerEnvoi(id: string, r: { statut: "envoye" | "echec"; idExterne?: string; cout?: number }) {
    const m = this.messages.find((x) => x.id === id);
    if (!m) throw new Error(`Message inconnu : ${id}`);
    m.statutEnvoi = r.statut;
    if (r.idExterne) m.idExterne = r.idExterne;
  }

  async derniereQuestionOuverte(personneId: string) {
    const dernier = [...this.messages]
      .reverse()
      .find((m) => m.personneId === personneId && m.sens === "sortant" && Array.isArray(m.media?.boutons) && m.statutEnvoi !== "echec");
    if (!dernier || dernier.media?.repondu_par) return null;
    return { messageId: dernier.id, boutons: dernier.media!.boutons as Bouton[] };
  }

  async fusionnerMedia(id: string, patch: Record<string, unknown>) {
    const m = this.messages.find((x) => x.id === id);
    if (!m) throw new Error(`Message inconnu : ${id}`);
    m.media = { ...(m.media ?? {}), ...patch };
  }

  async aReponduDepuis(personneId: string, depuis: Date) {
    return this.messages.some((m) => m.personneId === personneId && m.sens === "entrant" && m.creeLe > depuis);
  }

  async lireMessage(id: string) {
    const m = this.messages.find((x) => x.id === id);
    return m ? { id: m.id, personneId: m.personneId, canal: m.canal, contenu: m.contenu, media: m.media, creeLe: m.creeLe } : null;
  }
}
