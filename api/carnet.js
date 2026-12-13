// HISTO — GET /api/carnet — liste des associés et collaborateurs de l'étude, lue dans CARNET (13/12/2026)
//
// Demande de JFD (13/12/2026) : dans HISTO, le champ « Collaborateur » devient une liste déroulante tirée de CARNET,
// comme dans FUSION. Modèle : api/carnet.js de FUSION (lecture de serveur à serveur, la clé de CARNET ne quitte
// jamais le serveur).
//
// Garde, au choix :
//   - connexion CARNET de la personne (en-tête X-Carnet-Jeton, HISTO ouvert depuis FIDAL Apps ou FIDAL Test),
//     vérifiée comme pour la lecture du Drive (api/_acces.js) ;
//   - à défaut, jeton Google de la connexion du matin (en-tête Authorization: Bearer …) : seul un compte de l'étude
//     (domaine CARNET_DOMAINE, défaut fidal.notaires.fr) reçoit la liste.
//
// Variables d'environnement du projet Vercel `histo` :
//   CARNET_CLE      obligatoire — clé de lecture créée dans CARNET pour l'outil HISTO
//   CARNET_URL      facultatif  — adresse de CARNET (défaut https://carnet-ivory.vercel.app)
//   CARNET_DOMAINE  facultatif  — domaine des comptes Google admis (défaut fidal.notaires.fr)
//
//   → { personnes: [{ nom, prenom, initiales, categorie }] }   (actifs seulement ; ni courriel ni téléphone)

import { verifierPersonne, aUneConnexionCarnet } from "./_acces.js";

const CARNET = String(process.env.CARNET_URL || "https://carnet-ivory.vercel.app").replace(/\/+$/, "").replace(/\/api\/carnet$/, "") + "/api/carnet";

async function courrielGoogle(req) {
  const m = /^Bearer\s+(.+)$/i.exec(String((req.headers && req.headers.authorization) || ""));
  if (!m) return null;
  try {
    const r = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
      { headers: { Authorization: "Bearer " + m[1] }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.user && j.user.emailAddress ? String(j.user.emailAddress).toLowerCase() : null;
  } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "GET") return res.status(405).json({ erreur: "GET attendu" });
    const cle = process.env.CARNET_CLE || "";
    if (!cle) return res.status(503).json({ code: "cle", erreur: "Liste CARNET non branchée : variable CARNET_CLE absente sur HISTO." });

    if (aUneConnexionCarnet(req)) {
      const v = await verifierPersonne(req);
      if (!v.ok) return res.status(v.code).json({ erreur: v.message });
    } else {
      const domaine = String(process.env.CARNET_DOMAINE || "fidal.notaires.fr").toLowerCase();
      const courriel = await courrielGoogle(req);
      if (!courriel) return res.status(401).json({ erreur: "Connexion absente : ouvrez HISTO depuis FIDAL Apps ou passez par MORNING." });
      if (!courriel.endsWith("@" + domaine)) return res.status(403).json({ erreur: "Liste réservée aux comptes de l'étude." });
    }

    let r;
    try { r = await fetch(CARNET + "?action=lecture", { headers: { "X-Carnet-Cle": cle }, signal: AbortSignal.timeout(8000) }); }
    catch { return res.status(502).json({ erreur: "CARNET ne répond pas." }); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ erreur: "CARNET a refusé la lecture — " + (d.erreur || "HTTP " + r.status) });

    const personnes = (d.personnes || []).filter((p) => p && p.actif !== false).map((p) => ({
      nom: p.nom || "", prenom: p.prenom || "", initiales: p.initiales || "",
      categorie: p.categorie === "associe" ? "associe" : "collaborateur",
    }));
    return res.status(200).json({ personnes });
  } catch (e) {
    console.error("[histo] carnet", e);
    return res.status(500).json({ erreur: "Erreur serveur" });
  }
}
