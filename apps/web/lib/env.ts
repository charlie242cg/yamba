import "server-only";

/** Lit une variable d'environnement obligatoire ; échoue clairement si elle manque. */
export function exiger(nom: string): string {
  const valeur = process.env[nom];
  if (!valeur) {
    throw new Error(`Variable d'environnement manquante : ${nom} (voir .env.example)`);
  }
  return valeur;
}
