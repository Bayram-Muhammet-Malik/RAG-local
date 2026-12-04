// Connexion à PostgreSQL (base "ai") et création des tables de l'assistant.
// Les paramètres de connexion viennent de env/backend.env (PGHOST, PGUSER, PGPASSWORD...).
import pg from 'pg';

export const pool = new pg.Pool();

// Taille des vecteurs : dépend du modèle d'embedding (768 pour granite-embedding:278m)
const EMBED_DIM = Number(process.env.EMBED_DIM || 768);

export async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS documents (
      source     TEXT PRIMARY KEY,        -- nom du fichier, renvoyé comme "source"
      etag       TEXT NOT NULL,           -- change quand le fichier est modifié dans Nextcloud
      indexed_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id        SERIAL PRIMARY KEY,
      source    TEXT NOT NULL REFERENCES documents(source) ON DELETE CASCADE,
      content   TEXT NOT NULL,
      embedding vector(${EMBED_DIM}) NOT NULL
    );
  `);
}

// pgvector attend un vecteur écrit sous la forme '[0.1,0.2,...]'
export const toVector = (arr) => `[${arr.join(',')}]`;
