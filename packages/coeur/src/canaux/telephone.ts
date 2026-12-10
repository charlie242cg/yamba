const E164 = /^\+[1-9][0-9]{7,14}$/;

/**
 * Ramène un numéro à l'écriture internationale (+242...), la seule qu'accepte la base.
 * Les numéros congolais ont 9 chiffres et commencent par 0 (06 123 45 67 → +242061234567).
 * Renvoie `null` plutôt que de deviner quand le numéro n'a pas une forme reconnue.
 */
export function normaliserTelephone(brut: string, indicatif = "242"): string | null {
  const nettoye = brut.trim().replace(/[\s().-]/g, "");
  if (nettoye === "") return null;
  let numero: string;
  if (nettoye.startsWith("+")) numero = nettoye;
  else if (nettoye.startsWith("00")) numero = `+${nettoye.slice(2)}`;
  else if (nettoye.startsWith(indicatif) && nettoye.length > indicatif.length + 8) numero = `+${nettoye}`;
  else if (/^0\d{8}$/.test(nettoye)) numero = `+${indicatif}${nettoye}`;
  else return null;
  return E164.test(numero) ? numero : null;
}
