// R9-R11 console evidence: drive the Warren SPA against a local server.
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const require = createRequire(`${process.cwd()}/package.json`);
const { chromium } = require('playwright');
const BASE = process.env.WARREN_URL, TOKEN = process.env.WARREN_TOKEN, PUBLIC = process.env.WARREN_PUBLIC_URL;
const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const log = []; const note = (s) => { console.log(s); log.push(s); };
const api = async (path, body) => {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
};
const stamp = Date.now();
const mk = async (suffix, extra = {}) => (await api('/questions', {
  projectId: 'prj_contract', runId: 'run_contract01', externalKey: `console:${stamp}:${suffix}`,
  title: 'The run used its continuation allowance. Extend it?',
  body: 'The workflow parked after 4 continuations.\n\nBlockers\n- continuation allowance exhausted\n- CI is green on the last push\n\nLiteral markup stays text: <b>x</b>',
  options: [{ id: 'extend-allowance', label: 'Extend by 2', description: 'Adds two continuations and resumes the run.' },
    { id: 'direction', label: 'Give direction', description: 'Resume with your guidance. Requirements stay unchanged.', noteRequired: true },
    { id: 'stop', label: 'Stop', description: 'Cancel the workflow.' }],
  recommendedOptionId: 'extend-allowance', labels: [{ id: 'false-block', label: 'This park was a false block' }],
  links: [{ label: 'Issue #12', url: 'https://github.com/o/r/issues/12' }], ...extra })).body.question;
const q1 = await mk('answer'), q2 = await mk('withdraw'), q3 = await mk('conflict', { title: 'Which fixture should the review use?' });
const browser = await chromium.launch();
const sizes = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };
async function page(theme, size, token = TOKEN, base = BASE) {
  const ctx = await browser.newContext({ viewport: sizes[size], colorScheme: theme });
  await ctx.addInitScript(([t, th]) => { if (t) localStorage.setItem('warren.apiToken', t); localStorage.setItem('warren.theme', th); }, [token, theme]);
  const p = await ctx.newPage(); p.base = base; return p;
}
async function overflow(p, label) {
  const r = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  note(`${r.sw <= r.cw ? 'PASS' : 'FAIL'} no horizontal overflow ${label}: scrollWidth=${r.sw} clientWidth=${r.cw}`);
}
// 1. List + open question at both widths and themes.
for (const theme of ['light', 'dark']) for (const size of ['phone', 'desktop']) {
  const p = await page(theme, size);
  await p.goto(`${BASE}/#/questions`); await p.getByText(q1.title).first().waitFor();
  await p.screenshot({ path: `${OUT}/questions-list.${size}.${theme}.png`, fullPage: true }); await overflow(p, `list ${size} ${theme}`);
  await p.goto(`${BASE}/questions/${q3.id}`, { waitUntil: 'load' }); await p.getByRole('radio').first().waitFor();
  note(`PASS ${size} ${theme}: browser link /questions/<id> landed on ${new URL(p.url()).hash}`);
  await p.screenshot({ path: `${OUT}/question-open.${size}.${theme}.png`, fullPage: true }); await overflow(p, `question ${size} ${theme}`);
  await p.context().close();
}
// 2. Answer flow: secret note 422 keeps the draft, then a valid answer.
{
  const p = await page('light', 'desktop');
  await p.goto(`${BASE}/#/questions/${q1.id}`); await p.getByRole('radio', { name: /Give direction/ }).click();
  const secret = ['xo', 'xb-', '1234567890-abcdef'].join('');
  await p.getByLabel(/Note/).fill(`use ${secret}`); await p.getByLabel('This park was a false block').check();
  await p.getByRole('button', { name: 'Answer', exact: true }).click();
  await p.getByText(/slack-token/).waitFor();
  const kept = await p.getByLabel(/Note/).inputValue(); const checked = await p.getByRole('radio', { name: /Give direction/ }).getAttribute('aria-checked');
  const labelKept = await p.getByLabel('This park was a false block').isChecked();
  note(`${kept.includes(secret) && checked === 'true' && labelKept ? 'PASS' : 'FAIL'} 422 secret note: message names slack-token, draft kept (option, note, label)`);
  await p.screenshot({ path: `${OUT}/question-422.desktop.light.png`, fullPage: true });
  const lit = await p.getByText('<b>x</b>', { exact: false }).count(); note(`${lit > 0 ? 'PASS' : 'FAIL'} body renders <b>x</b> as literal text`);
  await p.getByLabel(/Note/).fill('Use the smaller fixture, then rerun the review.');
  await p.getByRole('button', { name: 'Answer', exact: true }).click(); await p.getByRole('heading', { name: 'Answer' }).waitFor();
  const buttons = await p.getByRole('button', { name: /^(Answer|Withdraw)$/ }).count();
  const stored = (await api(`/questions/${q1.id}`)).body.question;
  note(`${stored.state === 'answered' && stored.answer.optionId === 'direction' && stored.answer.labels[0] === 'false-block' && buttons === 0 ? 'PASS' : 'FAIL'} console answer stored via POST /answer; record shown without reload; Answer/Withdraw gone`);
  await api(`/questions/${q1.id}/outcome`, { key: 'answer', body: 'Applied: resumed the workflow from its checkpoint with your guidance.\n\nPolicy snippet:\n{"schemaVersion":1}', links: [{ label: 'Comment', url: 'https://github.com/o/r/issues/12#issuecomment-1' }] });
  await p.context().close();
  for (const theme of ['light', 'dark']) for (const size of ['phone', 'desktop']) {
    const pp = await page(theme, size); await pp.goto(`${BASE}/#/questions/${q1.id}`); await pp.getByText('Applied: resumed').waitFor();
    await pp.screenshot({ path: `${OUT}/question-answered.${size}.${theme}.png`, fullPage: true }); await overflow(pp, `answered ${size} ${theme}`); await pp.context().close();
  }
  note('PASS outcomes render after answering');
}
// 3. 409: answered elsewhere while the page is open.
{
  const p = await page('dark', 'phone'); await p.goto(`${BASE}/#/questions/${q3.id}`);
  await p.getByRole('radio', { name: /Extend by 2/ }).click(); await p.getByLabel(/Note/).fill('keep me');
  await p.getByLabel('This park was a false block').check();
  await api(`/questions/${q3.id}/answer`, { optionId: 'stop' });
  await p.getByRole('button', { name: 'Answer', exact: true }).click(); await p.getByText(/only an open question changes/).waitFor();
  const kept = await p.getByLabel(/Note/).inputValue();
  const option409 = await p.getByRole('radio', { name: /Extend by 2/ }).getAttribute('aria-checked');
  const label409 = await p.getByLabel('This park was a false block').isChecked();
  note(`${kept === 'keep me' && option409 === 'true' && label409 ? 'PASS' : 'FAIL'} 409 shows the server message and keeps the draft (option, note, label)`);
  await p.screenshot({ path: `${OUT}/question-409.phone.dark.png`, fullPage: true }); await p.context().close();
}
// 4. Withdraw through the console.
{
  const p = await page('light', 'phone'); await p.goto(`${BASE}/#/questions/${q2.id}`);
  await p.getByLabel(/Note/).fill('Handling this in T3.');
  await p.getByRole('button', { name: 'Withdraw', exact: true }).click(); await p.getByRole('button', { name: 'Confirm withdraw' }).click();
  await p.getByRole('heading', { name: 'Withdrawn' }).waitFor();
  const stored = (await api(`/questions/${q2.id}`)).body.question;
  note(`${stored.state === 'withdrawn' && stored.withdrawal.by === 'console' && stored.withdrawal.note === 'Handling this in T3.' ? 'PASS' : 'FAIL'} console withdraw stored via POST /withdraw with by: console`);
  await p.screenshot({ path: `${OUT}/question-withdrawn.phone.light.png`, fullPage: true }); await p.context().close();
}
// 5. Loading, empty, error and not-found states (forced by interception).
for (const size of ['phone', 'desktop']) {
  const p = await page('dark', size);
  await p.route('**/questions?state=open', async (r) => { await new Promise((res) => setTimeout(res, 4000)); await r.continue(); });
  await p.goto(`${BASE}/#/questions`); await p.getByText('Loading questions').waitFor({ state: 'attached' });
  await p.screenshot({ path: `${OUT}/state-loading.${size}.dark.png` }); await p.unroute('**/questions?state=open');
  await p.route('**/questions?state=open', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal_error', message: 'internal server error' } }) }));
  await p.reload(); await p.getByText('Could not load questions').waitFor(); await p.screenshot({ path: `${OUT}/state-error.${size}.dark.png` }); await p.unroute('**/questions?state=open');
  await p.route('**/questions?state=open', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"questions":[]}' }));
  await p.reload(); await p.getByText('Nothing needs your input right now.').waitFor(); await p.screenshot({ path: `${OUT}/state-empty.${size}.dark.png` }); await p.unroute('**/questions?state=open');
  await p.goto(`${BASE}/#/questions/qst_000000000000`); await p.getByText('Question not found').waitFor(); await p.screenshot({ path: `${OUT}/state-not-found.${size}.dark.png` });
  await p.route('**/questions/qst_000000000001', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal_error', message: 'internal server error' } }) }));
  await p.goto(`${BASE}/#/questions/qst_000000000001`); await p.getByText('Could not load this question').waitFor(); await p.screenshot({ path: `${OUT}/state-detail-error.${size}.dark.png` });
  await p.context().close();
}
note('PASS loading, empty, error, not-found and detail-error states render on phone and desktop');
// 6. State filter.
{
  const p = await page('light', 'desktop'); await p.goto(`${BASE}/#/questions`);
  for (const [f, title] of [['Answered', q1.title], ['Withdrawn', q2.title], ['All', q3.title]]) {
    await p.getByRole('button', { name: f, exact: true }).click(); await p.getByText(title).first().waitFor();
  }
  await p.getByRole('button', { name: 'All', exact: true }).click(); await p.screenshot({ path: `${OUT}/questions-list-all.desktop.light.png`, fullPage: true });
  note('PASS state filter shows answered, withdrawn and all questions'); await p.context().close();
}
// 7. Nav: operator sees Needs input, a public spectator does not.
{
  const op = await page('light', 'desktop'); await op.goto(`${BASE}/#/operations`); await op.getByRole('link', { name: /Needs input/ }).first().waitFor();
  note('PASS operator sidebar shows "Needs input"'); await op.screenshot({ path: `${OUT}/nav-operator.desktop.light.png` }); await op.context().close();
  if (PUBLIC) {
    const sp = await page('light', 'desktop', null, PUBLIC); await sp.goto(`${PUBLIC}/#/runs`);
    // Wait until the sidebar has rendered its public entries before counting.
    await sp.getByRole('link', { name: /Plan runs/ }).first().waitFor();
    const n = await sp.getByRole('link', { name: /Needs input/ }).count();
    note(`${n === 0 ? 'PASS' : 'FAIL'} public spectator sidebar hides "Needs input" (count=${n})`);
    await sp.goto(`${PUBLIC}/#/questions`); await sp.waitForURL(/#\/runs/);
    const landed = new URL(sp.url()).hash;
    note(`${landed.startsWith('#/runs') ? 'PASS' : 'FAIL'} spectator at /questions is sent to ${landed}`);
    await sp.screenshot({ path: `${OUT}/nav-spectator.desktop.light.png` }); await sp.context().close();
  }
}
await browser.close();
// Capture manifest: every screenshot's name, pixel size and SHA-256, so the
// receipt's stdout binds exactly which captures this run produced.
note('Captures (name, width x height, sha256):');
for (const name of readdirSync(OUT).filter((f) => f.endsWith('.png')).sort()) {
  const bytes = readFileSync(`${OUT}/${name}`);
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
  note(`  ${name} ${w}x${h} ${createHash('sha256').update(bytes).digest('hex')}`);
}
writeFileSync(`${OUT}/console-run.txt`, log.join('\n') + '\n');
if (log.some((l) => l.startsWith('FAIL'))) process.exit(1);
