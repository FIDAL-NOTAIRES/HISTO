// HISTO — api/_compte.js — jeton Google du COMPTE DE SERVICE (12/12/2026)
//
// Le serveur lit lui-même les fichiers HISTO_*.json du Drive de l'étude, sans la connexion Google de la personne.
// Variable Vercel GOOGLE_COMPTE_SERVICE = contenu COMPLET du fichier JSON de clé du compte de service (même forme
// que dans CARNET). Le dossier « HISTO » du Drive doit être partagé en LECTEUR avec l'adresse du compte de service.
// Lecture seule (drive.readonly). Jeton gardé en mémoire 50 minutes.
import crypto from "crypto";

let memoire = null;   // { jeton, fin, compte }
export const compteConfigure = () => !!process.env.GOOGLE_COMPTE_SERVICE;

export async function jetonCompteService() {
  if (memoire && Date.now() < memoire.fin) return memoire.jeton;
  let cs;
  try { cs = JSON.parse(process.env.GOOGLE_COMPTE_SERVICE || ""); }
  catch { const e = new Error("Variable GOOGLE_COMPTE_SERVICE absente ou illisible (contenu du fichier JSON de clé)."); e.statut = 503; e.code = "compte-service"; throw e; }
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const t = Math.floor(Date.now() / 1000), aud = cs.token_uri || "https://oauth2.googleapis.com/token";
  const entete = b64({ alg: "RS256", typ: "JWT" });
  const charge = b64({ iss: cs.client_email, scope: "https://www.googleapis.com/auth/drive.readonly", aud, iat: t, exp: t + 3000 });
  const signature = crypto.createSign("RSA-SHA256").update(entete + "." + charge).sign(cs.private_key, "base64url");
  const r = await fetch(aud, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: entete + "." + charge + "." + signature }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) { const e = new Error("Connexion Google du compte de service refusée : " + (d.error_description || d.error || r.status)); e.statut = 503; e.code = "compte-service"; throw e; }
  memoire = { jeton: d.access_token, fin: Date.now() + 50 * 60 * 1000, compte: cs.client_email };
  return d.access_token;
}
