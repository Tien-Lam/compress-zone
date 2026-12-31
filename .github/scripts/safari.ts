/** Opens an address in Safari through its own driver, so that nothing in the way of a first start can stop it: node safari.ts <address>. Stays until it is ended. */
import { spawn } from 'node:child_process';
const url = process.argv[2], port = 4600 + Math.floor(Math.random() * 300), at = `http://127.0.0.1:${port}`;
spawn('safaridriver', ['-p', String(port)], { stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; !(await fetch(at + '/status').then(() => true, () => false)); i++) { if (i > 100) throw new Error('The driver did not start'); await new Promise((r) => setTimeout(r, 200)); }
const call = async (path: string, body: object) => { const r = await fetch(at + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = (await r.json()) as { value: { sessionId: string } }; if (!r.ok) throw new Error(JSON.stringify(j.value)); return j.value; };
const { sessionId } = await call('/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
await call(`/session/${sessionId}/url`, { url });
setInterval(() => {}, 1e6);
