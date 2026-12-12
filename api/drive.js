// ============================================================
// HISTO — api/drive.js — lecture du Drive PAR LE SERVEUR (12/12/2026)
// Arbitrage de JFD du 12/12/2026 (« HISTO par le serveur, priorité de l'après-midi ») : la page HISTO
// n'a plus besoin de la connexion Google de la personne. Elle joint sa connexion CARNET (X-Carnet-Jeton) ;
// le serveur vérifie la personne auprès de CARNET puis lit le fichier avec le COMPTE DE SERVICE.
//
//   GET /api/drive?nom=HISTO_59163.json      fichier de commune (ou HISTO_situation.json)
//   GET /api/drive?police=normal|bold|italics|bolditalics   police Segoe du PDF client
//
// Seuls ces fichiers-là sont servis (liste fermée) : la fonction ne peut pas servir à lire autre chose du Drive.
// Au-delà de 3 Mo, réponse compressée (gzip) : les gros fichiers de commune restent sous la limite de taille de Vercel.
// ============================================================
import zlib from "zlib";
import { verifierPersonne } from "./_acces.js";
import { jetonCompteService, compteConfigure } from "./_compte.js";

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const NOM_PERMIS = /^HISTO_(situation|(?:\d{2}|2A|2B|97\d)\d{3})\.json$/;
const POLICES = { normal: "1LH1LWfmhXAkU4Td1wLH0UPPhlEHgWtVL", bold: "1LijCjFTcP9QKxD0or6zRpHUTfdqWjknw",
  italics: "1dz5wBoPfuCBnZyE2X44GRIDrFfLRXuwQ", bolditalics: "17G22GZm333c5KJj8VdYvgLy5LIILWsuZ" };
const ORIGINES = ["https://histo-sand.vercel.app"];
const ids = new Map();       // nom → identifiant Drive (mémoire de l'instance)

function enTetes(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINES.includes(o)) {
    res.setHeader("Access-Control-Allow-Origin", o); res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "X-Carnet-Jeton");
  }
  res.setHeader("Cache-Control", "no-store");
}
async function chercherId(nom, jeton) {
  if (ids.has(nom)) return ids.get(nom);
  const q = `name = '${nom}' and trashed = false`;
  const r = await fetch(`${DRIVE}?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1&corpora=allDrives&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: "Bearer " + jeton } });
  if (!r.ok) { const e = new Error(`Drive : recherche de ${nom} en échec (${r.status}).`); e.statut = 502; throw e; }
  const id = (await r.json()).files?.[0]?.id || null;
  if (id) ids.set(nom, id);
  return id;
}
async function telecharger(id, jeton) {
  return fetch(`${DRIVE}/${id}?alt=media&supportsAllDrives=true`, { headers: { Authorization: "Bearer " + jeton } });
}

export default async function handler(req, res) {
  enTetes(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ erreur: "GET seulement." });
  const o = req.headers.origin;
  if (o && !ORIGINES.includes(o)) return res.status(403).json({ erreur: `Origine non autorisée : ${o}` });
  if (!compteConfigure()) return res.status(503).json({ erreur: "Lecture par le serveur non configurée (variable GOOGLE_COMPTE_SERVICE absente).", code: "compte-service" });

  const q = req.query || {};
  const nom = String(q.nom || ""), police = String(q.police || "");
  if (!NOM_PERMIS.test(nom) && !POLICES[police]) return res.status(400).json({ erreur: "Fichier non permis." });

  const qui = await verifierPersonne(req);
  if (!qui.ok) { if (qui.expire) res.setHeader("X-Acces", "carnet"); return res.status(qui.code).json({ erreur: qui.message, ...(qui.ferme ? { ferme: qui.ferme } : {}) }); }

  try {
    const jeton = await jetonCompteService();
    let id = police ? POLICES[police] : await chercherId(nom, jeton);
    if (!id) return res.status(404).json({ erreur: `${nom} introuvable sur le Drive.`, absent: true });
    let r = await telecharger(id, jeton);
    if (r.status === 404 && !police) {            // fichier remplacé par un réimport trimestriel
      ids.delete(nom); id = await chercherId(nom, jeton);
      if (!id) return res.status(404).json({ erreur: `${nom} introuvable sur le Drive.`, absent: true });
      r = await telecharger(id, jeton);
    }
    if (r.status === 403 || r.status === 404) return res.status(403).json({ erreur: "Le dossier HISTO du Drive n'est pas partagé avec le compte de service.", code: "partage" });
    if (!r.ok) return res.status(502).json({ erreur: `Drive : lecture en échec (${r.status}).` });
    const brut = Buffer.from(await r.arrayBuffer());
    res.setHeader("Content-Type", police ? "font/ttf" : "application/json; charset=utf-8");
    res.setHeader("X-Taille-Brute", String(brut.length));
    // Vercel refuse une réponse de plus de 4,5 Mo : au-delà de 3 Mo, le fichier part compressé (gzip)
    if (brut.length > 3e6 && /gzip/.test(String(req.headers["accept-encoding"] || ""))) {
      res.setHeader("Content-Encoding", "gzip");
      return res.status(200).end(zlib.gzipSync(brut, { level: 6 }));
    }
    return res.status(200).end(brut);
  } catch (e) {
    return res.status(e.statut || 500).json({ erreur: e.message || "Erreur interne.", code: e.code || "interne" });
  }
}
