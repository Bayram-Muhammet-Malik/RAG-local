// Appels à Ollama : un modèle pour les vecteurs, un modèle pour rédiger les réponses.
const OLLAMA_URL  = process.env.OLLAMA_URL  || 'http://ollama:11434';
const EMBED_MODEL = process.env.EMBED_MODEL || 'granite-embedding:278m';
const GEN_MODEL   = process.env.GEN_MODEL   || 'qwen3.5:0.8b';

async function post(path, body) {
  const res = await fetch(`${OLLAMA_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),   // 3 min max : sur CPU la génération est lente
  });
  if (!res.ok) throw new Error(`Ollama ${path} : HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

// Transforme une liste de textes en liste de vecteurs (un vecteur par texte)
export async function embed(texts) {
  const data = await post('/api/embed', { model: EMBED_MODEL, input: texts });
  return data.embeddings;
}

// Demande une réponse au modèle de génération
export async function generate(system, user) {
  const data = await post('/api/chat', {
    model: GEN_MODEL,
    stream: false,                       // on attend la réponse complète
    think: false,                        // pas de long raisonnement avant la réponse (bien plus rapide sur CPU)
    options: { temperature: 0.1 },       // température basse = moins d'invention
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });
  return data.message.content.trim();
}
