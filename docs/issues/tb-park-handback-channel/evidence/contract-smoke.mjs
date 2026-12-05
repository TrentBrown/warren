// R7 contract smoke: GateReeve's own Warren questions client (pinned commit)
// against a local Warren server built from the sibling branch head.
import assert from 'node:assert/strict';
// GATEREEVE_PROTOCOL_DIR is the pinned GateReeve protocol tree, extracted with
// `git archive <commit> plugin-src/shared/resources` (see run-contract-smoke.sh).
const G = `${process.env.GATEREEVE_PROTOCOL_DIR}/warren-questions.js`;
const { warrenQuestionsClient, secretPatternClass } = await import(G);
const baseUrl = process.env.WARREN_URL, token = process.env.WARREN_TOKEN;
const client = warrenQuestionsClient({ baseUrl, token });
const log = (...a) => console.log(...a);
const expectStatus = async (p, status) => { try { await p; assert.fail(`expected HTTP ${status}`); } catch (e) { assert.equal(e.status, status, e.message); } };
const j = (...p) => p.join('');

assert.equal(await client.available(), true); log('PASS available() -> capabilities.questions === true');
const bad = warrenQuestionsClient({ baseUrl, token: 'wrong-token' });
assert.equal(await bad.available(), false); log('PASS available() degrades to false on a refused call');

const key = `smoke:${Date.now()}`;
const body = { projectId: 'prj_contract', runId: 'run_contract', externalKey: key, title: 'Extend the allowance?', body: 'Parked.\n<b>x</b>',
  options: [{ id: 'extend-allowance', label: 'Extend', description: 'two more' }, { id: 'direction', label: 'Direction', description: 'guide', noteRequired: true }, { id: 'stop', label: 'Stop', description: 'cancel' }],
  recommendedOptionId: 'extend-allowance', labels: [{ id: 'false-block', label: 'False block' }], links: [{ label: 'Issue', url: 'https://github.com/o/r/issues/1' }] };
const q = await client.create(body); assert.equal(q.state, 'open'); assert.match(q.id, /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
const again = await client.create(body); assert.equal(again.id, q.id); log('PASS create + idempotent repeat', q.id);
assert.ok((await client.list({ state: 'open' })).some(x => x.id === q.id));
assert.ok((await client.list({ projectId: 'prj_contract' })).some(x => x.id === q.id)); log('PASS list (state, projectId)');
assert.equal((await client.get(q.id)).externalKey, key); log('PASS get');

await expectStatus(client.answer(q.id, { optionId: 'nope' }), 422);
await expectStatus(client.answer(q.id, { optionId: 'direction' }), 422);
await expectStatus(client.answer(q.id, { optionId: 'direction', note: j('use ', 'xo', 'xb-', '1234567890-abc') }), 422);
await expectStatus(client.answer(q.id, { optionId: 'stop', labels: ['unknown'] }), 422);
const still = await client.get(q.id); assert.equal(still.state, 'open'); assert.equal(still.answer, null); log('PASS answer 422 x4 leaves the question open with nothing stored');
const answered = await client.answer(q.id, { optionId: 'direction', note: 'Use the smaller fixture', labels: ['false-block'] });
assert.equal(answered.state, 'answered'); assert.equal(answered.answer.revision, 1); assert.ok(answered.answer.answeredAt); log('PASS answer', JSON.stringify(answered.answer));
await expectStatus(client.answer(q.id, { optionId: 'stop' }), 409); log('PASS answer 409 on a non-open question');
await expectStatus(client.withdraw(q.id, { by: 'console' }), 409); log('PASS withdraw 409 on a non-open question');
const o = await client.outcome(q.id, { key: 'answer', body: 'Applied', links: [] }); assert.equal(o.outcomes.at(-1).key, 'answer');
assert.equal((await client.outcome(q.id, { key: 'answer', body: 'Applied', links: [] })).outcomes.length, 1);
await expectStatus(client.outcome(q.id, { key: 'answer', body: 'Different', links: [] }), 409);
await expectStatus(client.outcome(q.id, { key: 'amendment', body: j('gh', 'p_', 'a1B2'.repeat(9)), links: [] }), 422); log('PASS outcome append / idempotent / 409 / 422');

const w = await client.create({ ...body, externalKey: `${key}:w` });
await expectStatus(client.withdraw(w.id, { by: 'console', note: j('AK', 'IA', 'QWERTYUIOPASDFGH') }), 422);
const wd = await client.withdraw(w.id, { by: 'console', note: 'handled in T3' }); assert.equal(wd.state, 'withdrawn'); assert.equal(wd.withdrawal.by, 'console'); log('PASS withdraw (422 secret, then 200)');

const page = client.pageUrl(q.id);
const nav = await fetch(page, { redirect: 'manual', headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate' } });
assert.equal(nav.status, 302); assert.equal(nav.headers.get('location'), `/#/questions/${q.id}`);
const shell = await fetch(new URL(nav.headers.get('location'), baseUrl)); assert.equal(shell.status, 200); assert.match(await shell.text(), /<html/i); log('PASS pageUrl', page, '-> 302 /#/questions/<id> -> SPA shell');

// Secret-class parity: GateReeve's secretPatternClass vs Warren's 422 class name.
const samples = { 'private-key': j('-----BEGIN ', 'RSA PRIVATE', ' KEY-----'), 'aws-access-key': j('AS', 'IA', 'QWERTYUIOPASDFGH'),
  'github-token': j('github', '_pat_', 'x'.repeat(22)), 'slack-token': j('xo', 'xp-', '1234567890-abc'), 'provider-api-key': j('s', 'k-', 'ant-', 'Z'.repeat(24)),
  'assigned-secret': j('pass', 'word: "', 'hunter2hunter2', '"'), 'bearer-credential': j('Bea', 'rer abc.def-ghi_jkl') };
for (const prefix of ['p', 'o', 'u', 's', 'r']) samples[`github-token:gh${prefix}_`] = j('gh', prefix, '_', 'x1Y2'.repeat(9));
for (const p of ['a', 'b', 'r', 's']) samples[`slack-token:xox${p}-`] = j('xo', 'x', p, '-', '1234567890-abc');
samples['aws-access-key:AKIA'] = j('AK', 'IA', 'QWERTYUIOPASDFGH'); samples['provider-api-key:sk-'] = j('s', 'k-', 'Z'.repeat(24)); samples['private-key:plain'] = j('-----BEGIN ', 'PRIVATE', ' KEY-----');
const probe = await client.create({ ...body, externalKey: `${key}:probe` });
for (const [name, sample] of Object.entries(samples)) {
  const cls = name.split(':')[0];
  assert.equal(secretPatternClass(`note ${sample} end`), cls, `GateReeve class for ${name}`);
  const res = await fetch(new URL(`/questions/${probe.id}/answer`, baseUrl), { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ optionId: 'stop', note: `note ${sample} end` }) });
  const text = await res.text(); assert.equal(res.status, 422); assert.ok(text.includes(`'${cls}'`), `Warren class for ${name}: ${text}`); assert.ok(!text.includes(sample));
}
let n = 0;
for (const benign of ['Retry with the bigger runner, the token budget was fine.', 'The bearer of this note approves.', 'sk-abc']) {
  assert.equal(secretPatternClass(benign), null, `GateReeve flags benign: ${benign}`);
  const res = await fetch(new URL(`/questions/${probe.id}/outcome`, baseUrl), { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ key: `benign-${n++}`, body: benign, links: [] }) });
  assert.equal(res.status, 201, `Warren flags benign: ${benign}`);
}
assert.equal((await client.get(probe.id)).state, 'open');
log(`PASS secret-class parity on ${Object.keys(samples).length} samples (GateReeve secretPatternClass == Warren 422 class); benign notes pass both`);
log('ALL PASS');
