#!/usr/bin/env node
/**
 * Fails if tracked files contain identifiers that must never ship in this
 * public repo: private company names/domains, internal ticket references,
 * real-looking phone numbers, or credential-shaped strings.
 *
 * Patterns are stored as base64 so this file does not itself contain them.
 * Add a pattern: `node -e "console.log(Buffer.from('word').toString('base64'))"`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const decode = (b64) => Buffer.from(b64, 'base64').toString('utf8');

// Case-insensitive words / domains that must not appear.
const BLOCKED_WORDS = ['YXhpYQ==', 'YXhpYWdyb3d0aA==', 'd2VpZ2h0IHN1cHBseQ==', 'c2VuZGl2bw==', 'ZW1haWxiaXNvbg==', 'Z29oaWdobGV2ZWw=', 'bGVhZGNvbm5lY3Rvcg==', 'cmVqaWdn'].map(decode);

const RULES = [
  ...BLOCKED_WORDS.map((w) => ({ name: `blocked word #${BLOCKED_WORDS.indexOf(w) + 1}`, re: new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') })),
  { name: 'internal ticket reference', re: /\bobj(?:ective)?[ #-]?\d{6}\b/i },
  { name: 'Telnyx API key', re: /\bKEY[0-9A-F]{32}_[A-Za-z0-9]{20,}\b/ },
  { name: 'generic secret assignment', re: /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][A-Za-z0-9_\-]{24,}['"]/i },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  // North American numbers that are not in the reserved 555-01xx fictional range.
  { name: 'non-fictional NANP number', re: /\+1[2-9]\d{2}(?!55501\d{2})[2-9]\d{6}\b/ },
];

const REPO_SLUG_RE = new RegExp(decode('QXhpYS1Hcm93dGgvdGVsZXBob255LWZvci10d2VudHk='), 'g');

const ALLOW_FILES = new Set(['package-lock.json', 'scripts/scrub-check.mjs']);
const BINARY = /\.(png|jpe?g|gif|ico|wav|mp3|woff2?|tgz)$/i;

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && !ALLOW_FILES.has(f) && !BINARY.test(f) && !f.includes('node_modules/'));

let failures = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  // The repository's own GitHub location is the one allowed occurrence of the
  // owning org's name (npm provenance requires package.json to point at it).
  const lines = text.split('\n').map((l) => l.replace(REPO_SLUG_RE, '<repo>'));
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      if (rule.re.test(line)) {
        failures += 1;
        // Print location and rule only, never the matched text (it may be a secret).
        console.error(`${file}:${i + 1}: ${rule.name}`);
      }
    }
  });
}

if (failures > 0) {
  console.error(`\nscrub-check: ${failures} finding(s). Replace them with placeholders (example.com, +1 555 01xx).`);
  process.exit(1);
}
console.log(`scrub-check: ${files.length} files clean`);
