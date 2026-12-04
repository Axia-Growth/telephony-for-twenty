import { describe, expect, it } from 'vitest';

import { createMemoryStore } from '../store/memory.js';
import { createFakeProvider } from '../test-support/fake-provider.js';
import { parseProvisionArgs, provision } from './provision.js';

describe('provision CLI', () => {
  it('is a dry run by default and changes nothing', async () => {
    const provider = createFakeProvider();
    provider.numbers.searchAvailable = async () => [{ number: '+15555550150', region: null, monthlyCost: '1.00' }];
    const store = createMemoryStore();
    const out = await provision(parseProvisionArgs(['--member', 'm1', '--area-code', '555']), { provider, store });
    expect(out.join('\n')).toContain('DRY RUN');
    expect(provider.log.filter((l) => l.op === 'purchase')).toHaveLength(0);
    expect(await store.lines.list()).toHaveLength(0);
  });

  it('with --apply attaches the number, creates the browser credential and saves the line', async () => {
    const provider = createFakeProvider();
    const store = createMemoryStore();
    await provision(parseProvisionArgs(['--member', 'm1', '--number', '+15555550150', '--attach', '--cell', '555-555-0101', '--apply']), { provider, store });
    const [line] = await store.lines.list();
    expect(line).toMatchObject({ memberId: 'm1', number: '+15555550150', cellNumber: '+15555550101', provider: 'fake' });
    expect(line.providerRefs).toEqual({ numberId: 'n1', sipUsername: 'rep1' });
  });

  it('validates arguments', () => {
    expect(() => parseProvisionArgs([])).toThrow('--member');
    expect(() => parseProvisionArgs(['--member', 'm', '--attach'])).toThrow('--number');
  });
});
