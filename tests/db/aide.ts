import pg from "pg";

export const URL_BASE =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:55322/postgres";

/**
 * Exécute `corps` dans une transaction toujours annulée : la base reste intacte.
 * Le client est connecté en superutilisateur `postgres` ; `commeRole` permet d'agir comme anon, etc.
 */
export async function dansTransaction(corps: (c: pg.Client) => Promise<void>): Promise<void> {
  const client = new pg.Client({ connectionString: URL_BASE });
  await client.connect();
  try {
    await client.query("begin");
    await corps(client);
  } finally {
    await client.query("rollback").catch(() => undefined);
    await client.end();
  }
}

export interface ErreurSql {
  code?: string;
  message: string;
}

/** Exécute une requête qui doit échouer ; renvoie l'erreur (ou échoue le test si elle réussit). */
export async function attendreErreur(
  c: pg.Client,
  sql: string,
  params: unknown[] = [],
): Promise<ErreurSql> {
  await c.query("savepoint essai");
  try {
    await c.query(sql, params);
  } catch (e) {
    await c.query("rollback to savepoint essai");
    return e as ErreurSql;
  }
  await c.query("rollback to savepoint essai");
  throw new Error(`La requête aurait dû échouer : ${sql}`);
}

/** Exécute une requête avec les droits d'un rôle donné (anon, authenticated, service_role). */
export async function commeRole(c: pg.Client, role: string, sql: string, params: unknown[] = []) {
  await c.query("savepoint role_essai");
  try {
    await c.query(`set local role ${role}`);
    return await c.query(sql, params);
  } finally {
    await c.query("rollback to savepoint role_essai");
  }
}

/** Comme commeRole, mais la requête doit échouer. */
export async function commeRoleEnErreur(
  c: pg.Client,
  role: string,
  sql: string,
  params: unknown[] = [],
): Promise<ErreurSql> {
  await c.query("savepoint role_essai");
  try {
    await c.query(`set local role ${role}`);
    await c.query(sql, params);
  } catch (e) {
    await c.query("rollback to savepoint role_essai");
    return e as ErreurSql;
  }
  await c.query("rollback to savepoint role_essai");
  throw new Error(`Le rôle ${role} n'aurait pas dû pouvoir exécuter : ${sql}`);
}

let compteur = 0;

/** Crée une personne de test (téléphone unique, format +242 + 9 chiffres) et renvoie son id. */
export async function creerPersonne(c: pg.Client, roles: string[] = ["client"]): Promise<string> {
  compteur += 1;
  const tel = `+242${String(100_000_000 + compteur * 7919 + Math.floor(Math.random() * 1000))}`;
  const r = await c.query(
    "insert into public.personnes (telephone, roles) values ($1, $2) returning id",
    [tel, roles],
  );
  return r.rows[0].id as string;
}

export async function creerLivreur(c: pg.Client): Promise<string> {
  const id = await creerPersonne(c, ["livreur"]);
  await c.query("insert into public.livreurs (personne_id) values ($1)", [id]);
  return id;
}

export async function creerCourse(c: pg.Client): Promise<{ id: string; expediteur: string }> {
  const expediteur = await creerPersonne(c);
  const r = await c.query(
    "insert into public.courses (expediteur_id, canal_origine) values ($1, 'whatsapp') returning id",
    [expediteur],
  );
  return { id: r.rows[0].id as string, expediteur };
}
