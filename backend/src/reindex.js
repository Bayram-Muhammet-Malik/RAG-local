// Réindexation à la main (F5), depuis la machine :
//   docker compose exec backend node src/reindex.js
// Volontairement PAS de route HTTP : sinon n'importe quel habitant pourrait la déclencher.
import { initSchema, pool } from './db.js';
import { reindex } from './indexer.js';

await initSchema();
const report = await reindex();
console.log(JSON.stringify(report, null, 2));
await pool.end();
