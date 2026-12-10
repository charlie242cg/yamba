import type { MessageUnifie } from "../types";
import { normaliserTelephone } from "../telephone";

/**
 * Adaptateur d'entrée de la passerelle SMS (téléphone Android + application). SEUL fichier qui connaît la forme de
 * sa notification.
 *
 * ⚠ À VÉRIFIER avec l'application choisie (httpSMS ou SMS Gateway for Android) : j'ai supposé une notification de
 * la forme `{ type: "message.phone.received", data: { message_id, contact, content, timestamp } }`.
 * Si elle diffère, seul ce fichier change.
 */
export function depuisPasserelleSms(payload: unknown): MessageUnifie[] {
  const p = payload as Record<string, any> | null;
  if (!p || p.type !== "message.phone.received") return [];
  const d = p.data;
  if (typeof d?.message_id !== "string" || typeof d?.contact !== "string" || typeof d?.content !== "string") return [];
  const telephone = normaliserTelephone(d.contact);
  if (!telephone) return [];
  const date = new Date(d.timestamp);
  return [
    {
      telephone,
      canal: "sms",
      texte: d.content,
      idExterne: d.message_id,
      recuLe: Number.isNaN(date.getTime()) ? new Date() : date,
    },
  ];
}
