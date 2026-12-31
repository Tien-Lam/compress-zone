/** Opens an address in a browser that will not open one from a command: node driver.ts <safari|firefox> <driver program> <address>. Stays until it is ended. */
import { spawn } from 'node:child_process';
const [browser, driver, url] = process.argv.slice(2), port = 4600 + Math.floor(Math.random() * 300), at = `http://127.0.0.1:${port}`;
spawn(driver, browser === 'safari' ? ['-p', String(port)] : ['--port', String(port)], { stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; !(await fetch(at + '/status').then(() => true, () => false)); i++) { if (i > 100) throw new Error('The driver did not start'); await new Promise((r) => setTimeout(r, 200)); }
const call = async (path: string, body: object) => { const r = await fetch(at + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = (await r.json()) as { value: { sessionId: string } }; if (!r.ok) throw new Error(JSON.stringify(j.value)); return j.value; };
const { sessionId } = await call('/session', { capabilities: { alwaysMatch: browser === 'safari' ? { browserName: 'safari' } : { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'] } } } });
await call(`/session/${sessionId}/url`, { url });
setInterval(() => {}, 1e6);
