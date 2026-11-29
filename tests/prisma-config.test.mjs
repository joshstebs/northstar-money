import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);

test('Prisma config remains compatible with patched transitive dependencies', async () => {
  const {loadConfigFromFile} = require('@prisma/config');
  const root = await mkdtemp(path.join(os.tmpdir(), 'northstar-prisma-'));
  try {
    await writeFile(path.join(root, 'prisma.config.ts'), 'export default { schema: "./db/schema.prisma", migrations: { path: "./db/migrations" } };\n');
    const result = await loadConfigFromFile({configRoot: root});
    assert.equal(result.error, undefined);
    assert.equal(result.config.schema, path.join(root, 'db/schema.prisma'));
    assert.equal(result.config.migrations.path, path.join(root, 'db/migrations'));
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('Prisma merger handles recursive configuration without stack exhaustion', () => {
  const configPath = require.resolve('@prisma/config');
  const {deepmerge} = require(require.resolve('deepmerge-ts', {paths: [path.dirname(configPath)]}));
  const left = {value: {a: 1}}, right = {value: {b: 2}};
  left.self = left;
  right.self = right;
  const merged = deepmerge(left, right);
  assert.deepEqual(merged.value, {a: 1, b: 2});
  assert.equal(merged.self, merged);
});
