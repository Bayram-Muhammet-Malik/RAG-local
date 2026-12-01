import express from 'express';
import pg from 'pg';

const app = express();
app.use(express.json());

const pool = new pg.Pool();

app.get('/health', (req, res) => {
  res.json({ ok: true, user: req.get('Remote-User') || null });
});

app.get('/db', async (req, res) => {
  try {
    const r = await pool.query("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
    res.json({ ok: true, pgvector: r.rows[0]?.extversion });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/ollama', async (req, res) => {
  try {
    const r = await fetch(`${process.env.OLLAMA_URL}/api/tags`);
    const data = await r.json();
    res.json({ ok: true, models: data.models.map(m => m.name) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.listen(process.env.PORT || 3000, () => console.log('backend prêt'));