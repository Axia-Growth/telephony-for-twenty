// Static checks on the app's entity definitions (no Twenty server needed).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const APP_ROOT = resolve(import.meta.dirname, '..');
const SRC = join(APP_ROOT, 'src');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
const files = walk(SRC);

const ids = await import('src/constants/universal-identifiers');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('every universal identifier is a v4 UUID and unique', () => {
  const all: string[] = [];
  for (const value of Object.values(ids)) {
    if (typeof value === 'string') all.push(value);
    else if (Array.isArray(value)) all.push(...value);
  }
  assert.ok(all.length > 100, `expected >100 ids, got ${all.length}`);
  for (const id of all) assert.match(id, UUID);
  assert.equal(new Set(all).size, all.length, 'duplicate universal identifier');
});

test('universal identifiers are only defined in the constants file', () => {
  const uuidLiteral = /'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/;
  const offenders = files.filter(
    (f) => !f.endsWith('universal-identifiers.ts') && uuidLiteral.test(readFileSync(f, 'utf8')),
  );
  assert.deepEqual(offenders, []);
});

test('ships no logic functions (installs with logic functions disabled)', () => {
  const offenders = files.filter(
    (f) => /logic-function/i.test(f) || /define(PostInstall|PreInstall|Uninstall)?LogicFunction\(/.test(readFileSync(f, 'utf8')),
  );
  assert.deepEqual(offenders, []);
});

const objectFiles = files.filter((f) => f.endsWith('.object.ts'));
const fieldFiles = files.filter((f) => f.endsWith('.field.ts'));
const load = async (f: string) => (await import(f)).default as { success: boolean; errors: string[]; config: any };

test('objects and fields validate and never name a telephony vendor', async () => {
  const vendor = /telnyx|twilio|vonage|bandwidth|plivo/i;
  assert.equal(objectFiles.length, 3);
  assert.equal(fieldFiles.length, 12);
  for (const f of [...objectFiles, ...fieldFiles]) {
    const def = await load(f);
    assert.equal(def.success, true, `${f}: ${def.errors.join('; ')}`);
    const texts = [def.config.labelSingular, def.config.labelPlural, def.config.label, def.config.description];
    for (const field of def.config.fields ?? []) texts.push(field.label, field.description, ...(field.options ?? []).map((o: any) => o.label));
    for (const t of texts.filter(Boolean)) assert.doesNotMatch(String(t), vendor, `${f}: "${t}"`);
  }
});

test('data model matches docs/data-model.md', async () => {
  const byName = new Map<string, any>();
  for (const f of objectFiles) {
    const { config } = await load(f);
    byName.set(config.nameSingular, config);
  }
  const fieldNames = (o: string) => byName.get(o).fields.map((f: any) => f.name).sort();
  assert.deepEqual(fieldNames('phoneCall'), [
    'channel', 'direction', 'endedAt', 'externalCallId', 'isVoicemail', 'name', 'outcome', 'prospectNumber',
    'provider', 'recordingUrl', 'repNumber', 'startedAt', 'talkSeconds', 'transcript',
  ]);
  assert.deepEqual(fieldNames('smsMessage'), [
    'body', 'direction', 'externalMessageId', 'keyword', 'name', 'prospectNumber', 'provider', 'repNumber', 'sentAt', 'status',
  ]);
  assert.deepEqual(fieldNames('conversation'), [
    'externalConversationKey', 'lastActivityAt', 'lastChannel', 'lastPreview', 'name', 'prospectNumber', 'repNumber', 'unread',
  ]);
  for (const o of ['phoneCall', 'smsMessage']) {
    const provider = byName.get(o).fields.find((f: any) => f.name === 'provider');
    assert.equal(provider.type, 'TEXT', `${o}.provider must be free text so new adapters need no schema change`);
  }
  const outcomes = byName.get('phoneCall').fields.find((f: any) => f.name === 'outcome').options.map((o: any) => o.value);
  assert.ok(outcomes.includes('BLOCKED_CALLING_HOURS') && outcomes.includes('VOICEMAIL_LEFT') && outcomes.includes('IN_PROGRESS'));
  const relations = [];
  for (const f of fieldFiles) relations.push((await load(f)).config.name);
  assert.deepEqual(relations.sort(), [
    'conversations', 'conversations', 'person', 'person', 'person', 'phoneCalls', 'phoneCalls', 'rep', 'rep', 'rep', 'smsMessages', 'smsMessages',
  ]);
});

test('application config: marketplace metadata, one non-secret variable, iframe mic permission', async () => {
  const mod = await import('src/application-config');
  const def = mod.default as { success: boolean; errors: string[]; config: any };
  assert.equal(def.success, true, def.errors.join('; '));
  const app = def.config;
  assert.equal(app.displayName, 'Telephony for Twenty');
  assert.doesNotMatch(app.displayName, /^twenty/i, 'product name must not lead with "Twenty"');
  assert.equal(app.category, 'Communication');
  assert.equal(app.author, 'Telephony for Twenty contributors');
  assert.equal(app.logo, 'public/logo.svg');
  assert.match(app.issueReportUrl, /^https:\/\/github\.com\/.+\/issues$/);
  const vars = Object.entries(app.applicationVariables) as Array<[string, any]>;
  assert.equal(vars.length, 1);
  assert.equal(vars[0][0], 'COMPANION_BASE_URL');
  assert.equal(vars[0][1].isSecret, false);
  assert.deepEqual(app.requestedIframeMediaPermissions, [
    { origin: 'https://companion.example.com', microphone: true, camera: false },
  ]);
});

test('README carries the non-affiliation notice (it becomes the marketplace about text)', () => {
  const readme = readFileSync(join(APP_ROOT, 'README.md'), 'utf8');
  assert.match(readme, /not affiliated with/i);
});

test('the logo is an original asset, not a third-party mark', () => {
  const svg = readFileSync(join(APP_ROOT, 'public', 'logo.svg'), 'utf8');
  assert.match(svg, /<svg/);
  assert.doesNotMatch(svg, /<image|xlink:href|data:image/i);
});
