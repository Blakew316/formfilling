// Live round trip against the deployed signing relay. Local only: run with LIVE=1.
import { describe, expect, it } from 'vitest';
import { createLink, fetchEntries, fetchPackage, linkStatus, revokeLink, submitEntries, type Api } from '../../src/sign/api';
import { aadFor, newKey, open, seal } from '../../src/sign/crypto';
import { SITE } from '../../src/sign/link';

const api: Api = { base: SITE, fetch: (input, init) => fetch(input, { ...init, headers: { ...(init?.headers as object), Origin: SITE } }) };

describe.runIf(process.env.LIVE === '1')('live relay', () => {
  it('creates, downloads, submits once, reads back and deletes', { timeout: 60000 }, async () => {
    const key = newKey();
    const plain = new TextEncoder().encode('%PDF-1.4 live relay check '.repeat(200));
    const sealedSize = (await seal(key, plain, aadFor('package', 'x'.repeat(22)))).length;
    const link = await createLink(api, sealedSize, (id) => seal(key, plain, aadFor('package', id)));
    try {
      const pkg = await fetchPackage(api, link.id);
      expect(new TextDecoder().decode(await open(key, pkg.data, aadFor('package', link.id)))).toBe(new TextDecoder().decode(plain));
      expect((await linkStatus(api, link.id, link.owner)).state).toBe('waiting');
      const entries = await seal(key, new TextEncoder().encode('{"entries":[]}'), aadFor('entries', link.id));
      await submitEntries(api, link.id, entries);
      await expect(submitEntries(api, link.id, entries)).rejects.toThrow();
      const status = await linkStatus(api, link.id, link.owner);
      expect(status.state).toBe('signed');
      if (status.state !== 'signed') return;
      const back = await fetchEntries(api, link.id, link.owner, status.entries.parts);
      expect(new TextDecoder().decode(await open(key, back, aadFor('entries', link.id)))).toBe('{"entries":[]}');
      // The owner token is required.
      await expect(linkStatus(api, link.id, 'A'.repeat(43))).rejects.toThrow();
    } finally {
      await revokeLink(api, link.id, link.owner);
    }
    await expect(fetchPackage(api, link.id)).rejects.toThrow();
  });
});
