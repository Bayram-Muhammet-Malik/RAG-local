// Dépôt automatique des documents de la mairie dans Nextcloud, par agent1 (comme un vrai agent).
// Lancé une fois par le service "seed" du docker-compose, puis il s'arrête.
// Un document déjà présent n'est pas renvoyé. La note de service "travaux" est gardée
// de côté : on la dépose à la main pendant la démo pour montrer la réindexation (F5).
import fs from 'node:fs/promises';

const { NEXTCLOUD_URL, AGENT_PASSWORD } = process.env;
const auth = 'Basic ' + Buffer.from(`agent1:${AGENT_PASSWORD}`).toString('base64');
const folder = `${NEXTCLOUD_URL}/remote.php/dav/files/agent1/${encodeURIComponent('Base de connaissances')}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Attendre que le dossier partagé existe (Nextcloud installé + hook terminé)
for (let i = 0; ; i++) {
  try {
    const r = await fetch(folder, { method: 'PROPFIND', headers: { Authorization: auth, Depth: '0' } });
    if (r.status === 207) break;
  } catch {}
  if (i > 120) { console.log('[seed] Nextcloud pas prêt après 10 min, abandon'); process.exit(1); }
  await sleep(5000);
}

// 2. Déposer les documents absents
const docs = (await fs.readdir('/docs')).filter((f) => !f.startsWith('note-service'));
for (const name of docs) {
  const url = folder + encodeURIComponent(name);
  const exists = await fetch(url, { method: 'HEAD', headers: { Authorization: auth } });
  if (exists.ok) { console.log(`[seed] ${name} déjà présent`); continue; }
  const r = await fetch(url, { method: 'PUT', headers: { Authorization: auth }, body: await fs.readFile(`/docs/${name}`) });
  console.log(`[seed] ${name} -> ${r.status === 201 ? 'déposé' : 'ERREUR ' + r.status}`);
}
