/* One gate step for the two self-contained Playwright probes (printer studio +
   bill edit): runs them back-to-back, forwards their output unchanged, and
   sums their `=== N failing ===` summaries into one PROBES total. Each probe
   boots its own throwaway server, so the shared gate origin is not needed.
   Exit code is 0 only when both probes came back clean.

     node scripts/verify-probes.mjs
*/
import { spawn } from 'node:child_process';

const probes = [
  ['printer studio', 'scripts/verify-printer-studio.mjs'],
  ['bill edit', 'scripts/verify-bill-edit.mjs'],
];

let current = null;
const stopCurrent = () => { if (current && current.exitCode === null) current.kill(); };
process.on('SIGINT', stopCurrent);
process.on('SIGTERM', stopCurrent);

const run = (file) => new Promise((resolve) => {
  let text = '';
  const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
  current = child;
  const grab = (chunk) => { text += chunk; process.stdout.write(chunk); };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', grab);
  child.stderr.on('data', grab);
  child.on('exit', (code) => resolve({ code, text }));
  child.on('error', (err) => { console.error(String(err)); resolve({ code: 1, text: '' }); });
});

let fails = 0;
let checks = 0;
let clean = true;
for (const [name, file] of probes) {
  console.log(`\n-- probe: ${name}`);
  const { code, text } = await run(file);
  const m = [...text.matchAll(/=== [A-Z ]+: (\d+)\/(\d+) failing ===/g)].pop();
  if (m) { fails += Number(m[1]); checks += Number(m[2]); }
  if (code !== 0 || !m || Number(m[1]) > 0) clean = false;
}
console.log(`\n=== PROBES: ${fails}/${checks} failing ===`);
process.exit(clean ? 0 : 1);
