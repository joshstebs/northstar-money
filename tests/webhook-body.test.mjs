import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const output = ts.transpileModule(readFileSync(new URL('../lib/security/webhook-body.ts', import.meta.url), 'utf8'),
  {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const module = {exports: {}};
new Function('module', 'exports', output)(module, module.exports);
const {readWebhookBody, maxWebhookBytes} = module.exports;

test('webhook reading preserves exact signed UTF-8 bytes and accepts the boundary', async () => {
  const body = '{"label":"café 🍁"}\n';
  assert.equal(await readWebhookBody(new Request('https://example.test', {method: 'POST', body})), body);
  assert.equal((await readWebhookBody(new Request('https://example.test', {method: 'POST', body: 'x'.repeat(maxWebhookBytes)}))).length, maxWebhookBytes);
});

test('oversized chunked webhooks cancel the source before buffering the remainder', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(maxWebhookBytes)); controller.enqueue(new Uint8Array(1)); },
    cancel() { cancelled = true; }
  });
  await assert.rejects(readWebhookBody(new Request('https://example.test', {method: 'POST', body, duplex: 'half'})), RangeError);
  assert.equal(cancelled, true);
});

test('declared oversized and malformed UTF-8 webhook bodies are rejected', async () => {
  await assert.rejects(readWebhookBody(new Request('https://example.test', {method: 'POST', headers: {'content-length': String(maxWebhookBytes + 1)}, body: '{}'})), RangeError);
  await assert.rejects(readWebhookBody(new Request('https://example.test', {method: 'POST', body: new Uint8Array([0xc3, 0x28])})), TypeError);
});
