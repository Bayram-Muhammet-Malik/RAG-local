// Indexation (étape 1 du RAG) :
// Nextcloud (WebDAV) -> texte -> morceaux -> vecteurs (Ollama) -> pgvector
//
// Le backend se connecte avec le compte ai-bot, qui n'a que le droit de LIRE
// le dossier "Base de connaissances" (moindre privilège).
import { XMLParser } from 'fast-xml-parser';
import { extractText, getDocumentProxy } from 'unpdf';
import { pool, toVector } from './db.js';
import { embed } from './ollama.js';

const NC_URL  = process.env.NEXTCLOUD_URL;            // http://cloud.bourg.local:8080
const NC_USER = process.env.NEXTCLOUD_USER;           // ai-bot
const NC_PASS = process.env.NEXTCLOUD_APP_PASSWORD;   // mot de passe d'application
const FOLDER  = process.env.NEXTCLOUD_FOLDER || 'Base de connaissances';

const CHUNK_SIZE    = 700;   // taille max d'un morceau, en caractères
const CHUNK_OVERLAP = 150;   // texte répété entre deux morceaux pour ne pas couper une idée

const auth = 'Basic ' + Buffer.from(`${NC_USER}:${NC_PASS}`).toString('base64');
const folderUrl = () =>
  `${NC_URL}/remote.php/dav/files/${encodeURIComponent(NC_USER)}/${encodeURIComponent(FOLDER)}/`;

// --- 1. Lister les fichiers du dossier (requête WebDAV PROPFIND) ---
async function listFiles() {
  const res = await fetch(folderUrl(), {
    method: 'PROPFIND',
    headers: { Authorization: auth, Depth: '1' },
  });
  if (res.status !== 207) throw new Error(`Nextcloud PROPFIND : HTTP ${res.status}`);

  const xml = new XMLParser({ removeNSPrefix: true }).parse(await res.text());
  const responses = [].concat(xml.multistatus.response);

  return responses
    .map((r) => {
      const props = [].concat(r.propstat).find((p) => String(p.status).includes('200'))?.prop || {};
      return {
        href: r.href,
        name: decodeURIComponent(r.href.split('/').filter(Boolean).pop()),
        etag: String(props.getetag || '').replaceAll('"', ''),
        isFolder: props.resourcetype && props.resourcetype.collection !== undefined,
      };
    })
    .filter((f) => !f.isFolder && /\.(pdf|md|txt)$/i.test(f.name));
}

// --- 2. Télécharger un fichier et récupérer son texte ---
async function getText(file) {
  const res = await fetch(new URL(file.href, NC_URL), { headers: { Authorization: auth } });
  if (!res.ok) throw new Error(`Téléchargement ${file.name} : HTTP ${res.status}`);
  const buffer = new Uint8Array(await res.arrayBuffer());

  if (file.name.toLowerCase().endsWith('.pdf')) {
    const pdf = await getDocumentProxy(buffer);
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
  }
  return new TextDecoder().decode(buffer);   // .md et .txt : déjà du texte
}

// --- 3. Découper le texte en morceaux ---
// Début d'une nouvelle partie : "Article 2 : ...", "## Titre" (Markdown)...
const isTitle = (line) => /^(#{1,6}\s|article\s+\d+|chapitre\s|titre\s)/i.test(line);

export function chunkText(text) {
  // On lit le texte ligne par ligne et on regroupe les lignes jusqu'à CHUNK_SIZE caractères.
  // On commence un nouveau morceau à chaque nouvelle partie, pour ne pas mélanger les sujets.
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const chunks = [];
  let current = '';

  for (const line of lines) {
    if (current && isTitle(line) && current.length > 200) {
      chunks.push(current);                                  // nouvelle partie = nouveau morceau
      current = line;
    } else if (current && (current + ' ' + line).length > CHUNK_SIZE) {
      chunks.push(current);
      current = current.slice(-CHUNK_OVERLAP) + ' ' + line;  // on garde la fin du morceau précédent
    } else {
      current = current ? current + ' ' + line : line;
    }
    // Ligne très longue : on la coupe en plusieurs morceaux
    while (current.length > CHUNK_SIZE * 1.5) {
      chunks.push(current.slice(0, CHUNK_SIZE));
      current = current.slice(CHUNK_SIZE - CHUNK_OVERLAP);
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

// --- 4. Indexer un document : supprimer l'ancienne version, ranger la nouvelle ---
async function indexFile(file) {
  const text = await getText(file);
  const chunks = chunkText(text);
  const vectors = chunks.length ? await embed(chunks.map((c) => `[${file.name}] ${c}`)) : [];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');   // tout ou rien : pas de document à moitié indexé
    await client.query('DELETE FROM documents WHERE source = $1', [file.name]);   // supprime aussi ses morceaux
    await client.query('INSERT INTO documents (source, etag) VALUES ($1, $2)', [file.name, file.etag]);
    for (let i = 0; i < chunks.length; i++) {
      await client.query(
        'INSERT INTO chunks (source, content, embedding) VALUES ($1, $2, $3)',
        [file.name, chunks[i], toVector(vectors[i])],
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return chunks.length;
}

// --- Réindexation complète (F5) ---
// Nouveau ou modifié (etag différent) -> indexé ; supprimé de Nextcloud -> retiré de l'index
export async function reindex() {
  const files = await listFiles();
  const { rows } = await pool.query('SELECT source, etag FROM documents');
  const known = new Map(rows.map((r) => [r.source, r.etag]));
  const report = { indexed: [], unchanged: [], removed: [], errors: [] };

  for (const file of files) {
    if (known.get(file.name) === file.etag) {
      report.unchanged.push(file.name);
      continue;
    }
    try {
      const n = await indexFile(file);
      report.indexed.push(`${file.name} (${n} morceaux)`);
    } catch (e) {
      report.errors.push(`${file.name} : ${e.message}`);
    }
  }

  const present = new Set(files.map((f) => f.name));
  for (const source of known.keys()) {
    if (!present.has(source)) {
      await pool.query('DELETE FROM documents WHERE source = $1', [source]);
      report.removed.push(source);
    }
  }
  return report;
}
