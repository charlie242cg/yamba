#!/usr/bin/env node
// Sauvegarde et vérification de restauration de la base Yamba.
//
//   node scripts/sauvegarde.mjs                 → écrit sauvegardes/yamba-AAAA-MM-JJ-HHMM.sql
//   node scripts/sauvegarde.mjs --verifier      → sauvegarde, la restaure dans une base jetable, compare les comptes, puis efface
//   node scripts/sauvegarde.mjs --verifier <fichier.sql>   → vérifie une sauvegarde existante
//
// Base locale : conteneur Docker de Supabase (aucune installation de Postgres requise).
// Base en ligne : mettre DATABASE_URL (adresse de connexion Postgres du serveur) et avoir `pg_dump` installé.
// Aucune clé n'est écrite dans le fichier de sauvegarde ni affichée.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const CONTENEUR = process.env.YAMBA_DB_CONTENEUR ?? "supabase_db_yamba";
const DOSSIER = "sauvegardes";
const enLigne = Boolean(process.env.DATABASE_URL);
const args = process.argv.slice(2);
const verifier = args.includes("--verifier");
const fichierDonne = args.find((a) => a.endsWith(".sql"));

// Tables dont le nombre de lignes doit être identique après restauration.
const TABLES = ["personnes", "livreurs", "courses", "devis", "ecritures", "paiements", "versements", "evenements_course", "parametres", "tickets", "alertes_admin"];

function dockerOuPg(commande, argsCmd, entree) {
  const r = spawnSync(commande, argsCmd, { input: entree, encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${commande} a échoué : ${(r.stderr || "").split("\n").slice(0, 3).join(" ")}`);
  return r.stdout;
}

function sauvegarder() {
  mkdirSync(DOSSIER, { recursive: true });
  const t = new Date();
  const nom = `yamba-${t.toISOString().slice(0, 10)}-${t.toISOString().slice(11, 16).replace(":", "")}.sql`;
  const chemin = join(DOSSIER, nom);
  const sortie = enLigne
    ? dockerOuPg("pg_dump", ["--no-owner", "--no-privileges", "--schema=public", process.env.DATABASE_URL])
    : dockerOuPg("docker", ["exec", CONTENEUR, "pg_dump", "-U", "postgres", "--no-owner", "--no-privileges", "--schema=public", "postgres"]);
  writeFileSync(chemin, sortie);
  console.log(`Sauvegarde écrite : ${chemin} (${Math.round(sortie.length / 1024)} Ko)`);
  return chemin;
}

function comptes(sqlSurBase) {
  const r = {};
  for (const t of TABLES) r[t] = Number(sqlSurBase(`select count(*) from public.${t}`).trim());
  r.solde_total = Number(sqlSurBase("select coalesce(sum(montant), 0) from public.ecritures").trim());
  return r;
}

function verifierRestauration(chemin) {
  if (enLigne) {
    console.log("Vérification de restauration : à lancer sur la base locale (elle crée puis efface une base jetable).");
    process.exit(1);
  }
  const psql = (base, sql) =>
    dockerOuPg("docker", ["exec", "-i", CONTENEUR, "psql", "-U", "postgres", "-d", base, "-tA", "-v", "ON_ERROR_STOP=1", "-c", sql]);
  const avant = comptes((sql) => psql("postgres", sql));
  const jetable = `restauration_${Date.now()}`;
  psql("postgres", `create database ${jetable}`);
  try {
    // Les extensions (PostGIS...) sont créées par la sauvegarde ; le schéma extensions existe déjà dans le modèle.
    psql(jetable, "create schema if not exists extensions; create extension if not exists postgis with schema extensions; create extension if not exists pgcrypto with schema extensions");
    dockerOuPg("docker", ["exec", "-i", CONTENEUR, "psql", "-U", "postgres", "-d", jetable, "-v", "ON_ERROR_STOP=0", "-q"], readFileSync(chemin, "utf8"));
    const apres = comptes((sql) => psql(jetable, sql));
    let ok = true;
    for (const [k, v] of Object.entries(avant)) {
      const bon = apres[k] === v;
      if (!bon) ok = false;
      console.log(`${bon ? "✓" : "✗"} ${k} : ${v} → ${apres[k]}`);
    }
    if (!ok) {
      console.error("La restauration ne redonne pas les mêmes chiffres : cette sauvegarde n'est pas fiable.");
      process.exitCode = 1;
    } else console.log("Restauration vérifiée : tous les comptes sont identiques, au franc près.");
  } finally {
    psql("postgres", `drop database if exists ${jetable}`);
  }
}

try {
  const chemin = fichierDonne ?? sauvegarder();
  if (fichierDonne && !existsSync(chemin)) throw new Error(`Fichier introuvable : ${chemin}`);
  if (verifier) verifierRestauration(chemin);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
