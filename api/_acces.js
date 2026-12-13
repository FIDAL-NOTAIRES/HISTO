// HISTO — api/_acces.js — vérification de la personne par CARNET, côté serveur (12/12/2026)
//
// Repris de FUSION (lot 5 de CARNET, 26/11/2026). Motif (arbitrage de JFD du 12/12/2026, « HISTO par le serveur ») :
// un testeur de FIDAL Test n'a pas de compte Google ayant accès au Drive de l'étude ; la page HISTO joint donc
// sa connexion CARNET (en-tête X-Carnet-Jeton) et le serveur lit le Drive lui-même, avec le compte de service.
// La personne est admise si CARNET lui ouvre l'un des outils de OUTILS_ADMIS (HISTO, FIDAL Test, ou un outil
// qui appelle déjà HISTO : FUSION, MARTEAU, VITIS).
//
//   CARNET_URL (facultatif) — adresse de CARNET ; à défaut https://carnet-ivory.vercel.app
//
// Réponse de CARNET gardée cinq minutes en mémoire ; si CARNET ne répond pas, la dernière réponse connue
// de cette connexion est reprise ; s'il n'y en a pas, l'appel est refusé : dans le doute, on n'ouvre pas.
// Le fichier commence par un tiret bas : Vercel n'en fait pas une adresse publique.

const CARNET = String(process.env.CARNET_URL || "https://carnet-ivory.vercel.app").replace(/\/+$/, "").replace(/\/api\/carnet$/, "") + "/api/carnet";
const FRAIS_MS = 5 * 60 * 1000, DELAI_MS = 8000, MEMOIRE_MAX = 300;
export const OUTILS_ADMIS = ["histo", "fidaltest", "fusion", "marteau", "vitis"];

/* 13/12/2026 — CLÉ D'ESSAI DU ROBOT DE MORNING (JFD « ok », à la place d'un compte CARNET qui aurait figuré dans l'annuaire).
   Chaque jour ouvré, MORNING rejoue l'exemple de la tuile Découvrir pour vérifier qu'un vrai résultat sort. Il ne se connecte
   pas à CARNET : il présente l'en-tête X-Essai-Cle, comparé à temps constant à la variable ESSAI_CLE du projet (32 signes au
   moins ; absente ou trop courte = clé refusée). La clé n'ouvre QU'UNE lecture, décrite dans ESSAI_PERMIS ci-dessous ; toute
   autre fonction, toute autre méthode ou tout autre paramètre exige la connexion CARNET habituelle. */
import { timingSafeEqual, createHash } from "node:crypto";
const empreinteEssai = (t) => createHash("sha256").update(String(t)).digest();
export function cleEssaiValide(req) {
  const attendu = String(process.env.ESSAI_CLE || ""), donne = String((req.headers && req.headers["x-essai-cle"]) || "");
  if (attendu.length < 32 || !donne) return false;
  if (!timingSafeEqual(empreinteEssai(attendu), empreinteEssai(donne))) return false;
  let u; try { u = new URL(String(req.url || "/"), "http://x"); } catch { return false; }
  const cles = [...u.searchParams.keys()];
  return ESSAI_PERMIS.some((p) => p.methode === req.method && u.pathname === p.chemin && cles.every((k) => p.params.includes(k)));
}
const PERSONNE_ESSAI = { prenom: "Robot", nom: "d'essai (MORNING)" };
const ESSAI_PERMIS = [{ methode: "POST", chemin: "/api/filiation", params: [] }];   // filiation seule (Croix, AO 424 et AH 710)

const memoire = new Map();
const refus = (code, message, expire) => ({ ok: false, code, message, expire: !!expire });

async function interrogerCarnet(jeton) {
  let r;
  try {
    r = await fetch(CARNET, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "p_moi", jeton }), signal: AbortSignal.timeout(DELAI_MS) });
  } catch { return { muet: true }; }
  if (r.status >= 500) return { muet: true };
  const d = await r.json().catch(() => null);
  if (r.status === 423) return { ferme: (d && d.ferme) || {}, message: (d && d.erreur) || "L'étude est fermée." };
  if (!r.ok) return { refuse: true };
  if (!d || typeof d !== "object") return { muet: true };
  return { le: Date.now(), fin: d.plage && d.plage.fin ? Number(d.plage.fin) : 0, acces: d.acces && typeof d.acces === "object" ? d.acces : {}, provisoire: !!d.provisoire, personne: d.personne || null };
}

export const aUneConnexionCarnet = (req) => !!String((req.headers && req.headers["x-carnet-jeton"]) || "") || cleEssaiValide(req);

// Rend { ok: true, personne, outil } ou { ok: false, code, message, expire }.
export async function verifierPersonne(req) {
  if (cleEssaiValide(req)) return { ok: true, personne: PERSONNE_ESSAI, outil: "histo", essai: true };
  const jeton = String((req.headers && req.headers["x-carnet-jeton"]) || "");
  const m = /^p\.(\d+)\.(\d+)\.[A-Za-z0-9_-]+$/.exec(jeton);
  if (!m) return refus(401, "Connexion absente : connectez-vous avec vos initiales.", true);
  if (Number(m[2]) < Date.now()) return refus(401, "Connexion expirée, reconnectez-vous.", true);
  let v = memoire.get(jeton);
  if (!v || Date.now() - v.le > FRAIS_MS || (v.fin && Date.now() >= v.fin)) {
    const n = await interrogerCarnet(jeton);
    if (n.refuse) { memoire.delete(jeton); return refus(401, "Connexion expirée, reconnectez-vous.", true); }
    if (n.ferme) { memoire.delete(jeton); return Object.assign(refus(423, n.message), { ferme: n.ferme }); }
    if (n.muet) { if (!v) return refus(503, "CARNET ne répond pas : votre accès ne peut pas être vérifié pour l'instant. Réessayez dans un moment."); }
    else { v = n; if (memoire.size >= MEMOIRE_MAX) memoire.delete(memoire.keys().next().value); memoire.set(jeton, v); }
  }
  if (v.provisoire) return refus(403, "Votre mot de passe est encore provisoire : choisissez d'abord votre mot de passe personnel dans PLATEFORME.");
  const outil = OUTILS_ADMIS.find((o) => (Number(v.acces[o]) || 0) >= 1);
  if (!outil) return refus(403, "Votre compte n'a pas accès à HISTO : demandez l'ouverture à l'administrateur.");
  return { ok: true, personne: v.personne, outil };
}
export function _viderMemoire() { memoire.clear(); }
