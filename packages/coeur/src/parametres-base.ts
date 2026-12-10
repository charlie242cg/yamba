/** Lecture stricte de valeurs de la table `parametres` : une clé absente ou mal typée échoue clairement. */

export class ErreurParametre extends Error {
  constructor(
    public readonly cle: string,
    detail: string,
  ) {
    super(`Paramètre « ${cle} » : ${detail}`);
    this.name = "ErreurParametre";
  }
}

export type Valeurs = Record<string, unknown>;

export function nombre(valeurs: Valeurs, cle: string, { min = 0 }: { min?: number } = {}): number {
  if (!(cle in valeurs)) throw new ErreurParametre(cle, "absent");
  const v = valeurs[cle];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ErreurParametre(cle, `nombre attendu, reçu ${JSON.stringify(v)}`);
  if (v < min) throw new ErreurParametre(cle, `doit être au moins ${min}, reçu ${v}`);
  return v;
}

export function booleen(valeurs: Valeurs, cle: string): boolean {
  if (!(cle in valeurs)) throw new ErreurParametre(cle, "absent");
  const v = valeurs[cle];
  if (typeof v !== "boolean") throw new ErreurParametre(cle, `booléen attendu, reçu ${JSON.stringify(v)}`);
  return v;
}
