/**
 * Provision a phone line for a Twenty workspace member.
 *
 * Dry run by default: prints what WOULD happen and changes nothing. Pass
 * --apply to buy (or attach) the number with the configured provider, create
 * the browser-calling credential, and save the line.
 *
 *   npm run provision -- --member <workspaceMemberId> --email rep@example.com \
 *     --name "Rep Name" --area-code 555 [--cell +15555550101] [--apply]
 *   npm run provision -- --member <id> --number +15555550100 --attach [--apply]
 *
 * Buying a number costs money on your provider account.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { loadConfig } from '../config.js';
import { toE164 } from '../domain/phone.js';
import type { NewPhoneLine, Store } from '../store/types.js';
import type { ProviderAdapter } from '../providers/types.js';

export interface ProvisionArgs {
  member: string;
  email: string | null;
  name: string | null;
  cell: string | null;
  areaCode: string | null;
  country: string;
  number: string | null;
  attach: boolean;
  browser: boolean;
  apply: boolean;
}

export function parseProvisionArgs(argv: string[]): ProvisionArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      member: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      cell: { type: 'string' },
      'area-code': { type: 'string' },
      country: { type: 'string', default: 'US' },
      number: { type: 'string' },
      attach: { type: 'boolean', default: false },
      'no-browser': { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (!values.member) throw new Error('--member <workspaceMemberId> is required');
  if (values.attach && !values.number) throw new Error('--attach needs --number');
  if (values.cell && !toE164(values.cell)) throw new Error('--cell is not a valid phone number');
  return {
    member: values.member,
    email: values.email ?? null,
    name: values.name ?? null,
    cell: values.cell ? toE164(values.cell) : null,
    areaCode: values['area-code'] ?? null,
    country: values.country ?? 'US',
    number: values.number ? toE164(values.number) : null,
    attach: Boolean(values.attach),
    browser: !values['no-browser'],
    apply: Boolean(values.apply),
  };
}

/** Run a provisioning plan. Returns the log lines; makes no changes unless args.apply. */
export async function provision(args: ProvisionArgs, deps: { provider: ProviderAdapter; store: Store }): Promise<string[]> {
  const out: string[] = [];
  const existing = await deps.store.lines.getByMember(args.member);
  if (existing) out.push(`Note: member already has line ${existing.number}; a second line will be added.`);

  let number = args.number;
  if (!args.attach && !number) {
    const available = await deps.provider.numbers.searchAvailable({ country: args.country, areaCode: args.areaCode ?? undefined, limit: 1 });
    if (available.length === 0) throw new Error('No numbers available for that search');
    number = available[0].number;
    out.push(`Found available number ${number}${available[0].monthlyCost ? ` (${available[0].monthlyCost}/month)` : ''}.`);
  }
  if (!number) throw new Error('No number to provision');

  const steps = [
    args.attach ? `Attach existing number ${number} to this deployment` : `BUY number ${number} (billed by ${deps.provider.displayName})`,
    ...(args.browser ? ['Create a browser-calling credential for the line'] : []),
    `Save line ${number} for member ${args.member}${args.cell ? ` with cell ${args.cell}` : ' (browser only, no cell)'}`,
  ];
  if (!args.apply) {
    out.push('DRY RUN: nothing was changed. Would:', ...steps.map((s) => `  - ${s}`), 'Re-run with --apply to do it.');
    return out;
  }

  const provisioned = args.attach ? await deps.provider.numbers.attachExisting(number) : await deps.provider.numbers.purchase(number);
  out.push(`${args.attach ? 'Attached' : 'Bought'} ${provisioned.number}.`);
  const line: NewPhoneLine = {
    memberId: args.member,
    memberEmail: args.email,
    displayName: args.name,
    number: provisioned.number,
    cellNumber: args.cell,
    provider: deps.provider.id,
    providerRefs: provisioned.providerRefs,
    status: 'active',
  };
  let saved = await deps.store.lines.upsert(line);
  if (args.browser) {
    const refs = await deps.provider.numbers.createBrowserCredential(saved);
    saved = await deps.store.lines.upsert({ ...line, id: saved.id, providerRefs: { ...saved.providerRefs, ...refs } });
    out.push('Created the browser-calling credential.');
  }
  out.push(`Saved line ${saved.number} (id ${saved.id}).`);
  return out;
}

async function cli() {
  const args = parseProvisionArgs(process.argv.slice(2));
  const config = loadConfig(process.env);
  const { createProvider } = await import('../providers/registry.js');
  const { createPostgresStore } = await import('../store/postgres.js');
  if (!config.database.url) throw new Error('DATABASE_URL is required to save the line');
  const store = createPostgresStore(config.database.url);
  try {
    for (const line of await provision(args, { provider: createProvider(config), store })) process.stdout.write(`${line}\n`);
  } finally {
    await store.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  cli().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
