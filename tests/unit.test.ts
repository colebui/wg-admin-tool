import { describe, expect, it } from 'vitest';
import { mask, maskDetails, maskEmail, maskJson, maskName, maskId, maskIp, masker } from '@/lib/mask';
import { can, highestRole, permissionsFor, PERMISSIONS } from '@/lib/rbac';
import { parseFilter, filterToSql } from '@/lib/scim/filter';
import { applyUserPatch, fieldsFromResource } from '@/lib/scim/users';
import { canonicalJson, computeHash } from '@/lib/audit';
import { ScimError } from '@/lib/scim/errors';
import { changeBy, hashTarget, initials } from '@/lib/format';
import { windows } from '@/lib/spend';
import { containing, cut, storable, storableJson, typed } from '@/lib/text';
import { billedBy, operationLabel, providerColor, providerLabel } from '@/lib/providers';

describe('masking', () => {
  it('masks emails keeping a hint of the shape', () => {
    expect(maskEmail('maya.chen@letters.example')).toBe('ma***@***.example');
    expect(maskEmail('a@b.io')).toBe('a***@***.io');
    expect(maskEmail('not-an-email')).toBe('***');
  });
  it('masks names, ids and IPs', () => {
    expect(maskName('Maya  Chen')).toBe('M*** C***');
    expect(maskName('Maya 🌸')).toBe('M*** 🌸***');
    expect(['Maya 🌸', '𠮷野 太郎', 'M*** 🌸***', 'maya', ''].map(initials)).toEqual(['M🌸', '𠮷太', 'M🌸', 'M', '?']);
    expect(maskId('Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8gXar')).toBe('***gXar');
    expect(maskId('short')).toBe('***');
    expect(maskIp('203.0.113.42')).toBe('***.***.***.42');
    expect(maskIp('2001:db8::1')).toBe('***:1');
    expect(mask('anything', 'secret')).toBe('***');
  });
  it('never leaks the original value in any kind', () => {
    const v = 'jordan.patel@contoso-travel.example';
    for (const kind of ['email', 'name', 'id', 'ip', 'secret', 'text'] as const) expect(mask(v, kind)).not.toContain('patel');
  });
  it('masker is a no-op when privacy is off', () => {
    expect(masker(false)('x@y.com', 'email')).toBe('x@y.com');
    expect(masker(true)('x@y.com', 'email')).toBe('x***@***.com');
  });
  it('deep-masks sensitive keys and stray emails in JSON', () => {
    const out = maskJson({ userName: 'a.b@c.com', nested: [{ uid: 'abcdefghij', note: 'mail z@q.org' }], count: 3 }, true) as Record<string, unknown>;
    expect(out).toEqual({ userName: 'a.***@***.com', nested: [{ uid: '***ghij', note: 'mail z***@***.org' }], count: 3 });
    expect(maskJson({ email: 'a@b.com' }, false)).toEqual({ email: 'a@b.com' });
  });
});

describe('a longer text in privacy mode, such as an error or a message from Microsoft', () => {
  const uid = 'D8KirXquy3lH1ort28DIUBwLgXar';
  const guid = '3f2a9c11-7b4e-4d0a-9c3e-5a1f0e6b7d42';

  it('loses who and where it is about, and stays readable', () => {
    for (const [text, masked] of [
      // How the console wrote down a refused reset until December 24, 2026. Entries in the log can't be changed.
      [`World Guide API POST /users/${uid}/reset-trial failed: 503 no healthy upstream`, 'World Guide API POST /users/***gXar/reset-trial failed: 503 no healthy upstream'],
      [`5 NOT_FOUND: No document to update: projects/demo/databases/(default)/documents/users/${uid}`, '5 NOT_FOUND: No document to update: projects/demo/databases/(default)/documents/users/***gXar'],
      [`No document at places/ChIJLU7jZClu5kcR4PcOOO6p3I0 or limits/${uid}.`, 'No document at places/***p3I0 or limits/***gXar.'],
      [`AADSTS50020: User account 'maya.chen@letters.example' from identity provider 'live.com' does not exist in tenant '${guid}'.`, "AADSTS50020: User account 'ma***@***.example' from identity provider 'live.com' does not exist in tenant '***7d42'."],
      ["The signed in user 'mary.o'brien@contoso-travel.example' is blocked, and user='z@q.org' isn't", "The signed in user 'ma***@***.example' is blocked, and user='z***@***.org' isn't"],
      ['members[value eq "3F2A9C11-7B4E-4D0A-9C3E-5A1F0E6B7D42"]', 'members[value eq "***7D42"]'],
      ['request to https://storage.googleapis.com/o?uploadType=multipart&name=audio%2FChIJLU7jZClu5kcR4PcOOO6p3I0.mp3 failed, reason: read ECONNRESET', 'request to https://storage.googleapis.com/o?uploadType=multipart&name=audio%2F***p3I0.mp3 failed, reason: read ECONNRESET'],
      ['request to https://storage.googleapis.com/o?name=audio%2FEicxMyBNYXJrZXQgU3QsIFdpbG1pbmd0b24sIE5DIDI4NDAxLCBVU0E%2F0123456789ab.mp3 failed, reason: read ECONNRESET', 'request to https://storage.googleapis.com/o?name=audio%2F***VU0E%2F0123456789ab.mp3 failed, reason: read ECONNRESET'],
      ['No such object: audio/GhIJQWDl0CIeQUARxks3icF8U8A.mp3', 'No such object: audio/***8U8A.mp3'],
      [`No document at users/support-7/lists/1, counters/${uid}_2026-12-24 or by%3D${uid}`, 'No document at users/***rt-7/lists/1, counters/***gXar_2026-12-24 or by%3D***gXar'],
      ['no user maya.chen%40letters.example, asked from 203.0.113.42', 'no user ***, asked from ***.***.***.42'],
      ['connect ETIMEDOUT 2001:db8::8a2e:370:7334:443, asked from 2001:DB8:0:1:2:3:4:5', 'connect ETIMEDOUT ***:443, asked from ***:5'],
      ['connect ECONNREFUSED 2001:db8:a:b:c:d:e:f:5432, then [2001:db8::42]:443 - Local (2001:db8::7:54321), 2001:db8:7:: and ::1.', 'connect ECONNREFUSED ***:5432, then [***:42]:443 - Local (***:54321), ***:7 and ***:1.'],
      ['asked from ::ffff:203.0.113.42', 'asked from ::ffff:***.***.***.42'],
      ['a@b.io,maya.chen@letters.example;<z@q.org>', 'a***@***.io,ma***@***.example;<z***@***.org>'],
    ] as const) {
      expect(mask(text, 'message')).toBe(masked);
      expect(maskJson({ error: text }, true)).toEqual({ error: masked });
      expect(maskJson({ errors: [text, { cause: [text] }] }, true), 'however deep').toEqual({ errors: [masked, { cause: [masked] }] });
      expect(maskJson(text, true), 'on its own').toBe(masked);
      expect(maskJson(text, false)).toBe(text);
    }
  });

  it('is left alone where it names nobody', () => {
    for (const text of [
      'POST /users/{uid}/reset-trial', '/users/[uid]', '/v1/places:searchNearby', '/scim/v2/Users', 'The operation was aborted due to timeout', 'Request timed out.', 'gpt-4o-2024-08-06', 'release 2.1.0',
      '/v1/audio/speech', '/v1/audio/transcriptions', 'World Guide API GET /users failed: 500 {"error":"internal"}', 'trace 4bf92f3577b34da6a3ce929d0e0e4736', 'event 65f1c0ffee65f1c0ffee65f1', 'msg_01XFDUDYJgAACzvnptvVoYEL', 'Karaoke @ 9, every Thursday',
      'at 10:27:45.120 on 2026-12-25T10:27:45+01:00', "cannot cast '2026-12-25'::date, $1::text or id::bigint", 'std::bad_alloc: a :: b, 1:2:3:4:5:6:7',
    ]) expect(mask(text, 'message')).toBe(text);
  });

  it('holds up no page, however long it is', () => {
    const started = performance.now();
    for (const piece of ['a', 'a.', "a'", '%4', '1.', 'ChIJ', 'deadbeef-', '/page/a-', ':', 'a:', 'a::', ' a:b']) mask(piece.repeat(50_000), 'message');
    expect(performance.now() - started).toBeLessThan(2000);
    expect(mask(`${'a'.repeat(500)}&user=maya.chen@letters.example`, 'message')).toMatch(/^a+\*{3}@\*{3}\.example$/);
  });

  it('has no half characters in it afterwards, which would break the page', () => {
    for (const text of [`${'🌸'.repeat(40)}a@x.example`, `users/${'🌸'.repeat(4)}a`]) expect(mask(text, 'message').isWellFormed()).toBe(true);
    expect(mask('Karaoke 🎤@9', 'message')).toBe('Karaoke 🎤***@***');
  });

  it('is masked as what its key says, in lists as well', () => {
    expect(maskJson({ uid: [uid, 'short'], name: ['Maya Chen'], email: { work: 'maya.chen@letters.example' } }, true)).toEqual({ uid: ['***gXar', '***'], name: ['M*** C***'], email: { work: 'ma***@***.example' } });
    // A key that every object has is no kind of text.
    expect(maskJson({ constructor: 'plain words', toString: 'too' }, true)).toEqual({ constructor: 'plain words', toString: 'too' });
  });
});

describe('audit details in privacy mode', () => {
  it('hides why a trial was reset and what someone searched for, and nothing else', () => {
    const details = { reason: 'Samir Vance wrote to support', simulated: false };
    expect(maskDetails('appuser.trial.reset', details, true)).toEqual({ reason: '***', simulated: false });
    expect(maskDetails('trial.reset', { ...details, previousUsedDays: 5 }, true)).toMatchObject({ reason: '***', previousUsedDays: 5 });
    expect(maskDetails('event.hide', { reason: 'Closed down' }, true)).toEqual({ reason: 'Closed down' });
    expect(JSON.stringify(maskDetails('audit.export', { q: 'Quinn Harper', rows: 12 }, true))).not.toMatch(/Quinn|Harper/);
    expect(maskDetails('appuser.trial.reset', details, false)).toBe(details);
  });
});

describe('text on its way to Postgres', () => {
  it('loses what Postgres refuses, and nothing else', () => {
    expect(storable('a\0b')).toBe('ab');
    expect(storable('half \uD83D')).toBe('half \uFFFD');
    expect(storable('whole 🎉, line\nand tab\t')).toBe('whole 🎉, line\nand tab\t');
    const at = new Date();
    expect(storableJson({ 'k\0': ['\0', 1, null, true, { deep: '\uDE00' }], at })).toEqual({ k: ['', 1, null, true, { deep: '\uFFFD' }], at });
  });
  it('is never cut through an emoji', () => {
    expect(cut('ab🎉', 3)).toBe('ab');
    expect(cut('ab🎉', 4)).toBe('ab🎉');
    expect(typed(`${'x'.repeat(199)}🎉`, 200)).toBe('x'.repeat(199));
  });
  it('from a form is one line, or nothing', () => {
    expect(typed('  two\r\nlines \0', 80)).toBe('two lines');
    expect([typed('', 80), typed(' \0\t', 80), typed(null, 80), typed(new Blob(), 80)]).toEqual([undefined, undefined, undefined, undefined]);
  });
  it('means itself in a search', () => {
    expect(containing('50%_\\')).toBe('%50\\%\\_\\\\%');
  });
});

describe('the last so many days', () => {
  it('are whole days in UTC, and the ones before stop at this time of day', () => {
    const w = windows(7, new Date('2026-12-24T07:55:00Z'));
    expect(Object.fromEntries(Object.entries(w).map(([k, d]) => [k, d.toISOString().slice(0, 16)]))).toEqual({
      start: '2026-12-18T00:00', end: '2026-12-25T00:00', prevStart: '2026-12-11T00:00', prevEnd: '2026-12-17T07:55',
    });
  });
});

describe('how much a figure changed', () => {
  it('is a percentage, or a multiple of next to nothing', () => {
    expect([0.124, -0.5, 9.99, 10, 3025.08].map(changeBy)).toEqual(['12.4%', '50.0%', '999.0%', '11x', '3,026x']);
  });
});

describe('links into a list', () => {
  it('reads the id behind the #, and survives broken encoding', () => {
    expect(hashTarget('place-', '#place-a%20b')).toBe('a b');
    expect(hashTarget('place-', '#place-%E0%A4')).toBe('%E0%A4');
    expect(hashTarget('place-', '#event-1')).toBeNull();
  });
});

describe('provider and operation names', () => {
  it('names the services we know', () => {
    expect(providerLabel('google')).toBe('Google Maps');
    expect(providerColor('anthropic')).toBe('var(--series-4)');
    expect(operationLabel('event_discovery')).toBe('Finding events');
  });
  it('stays readable for ones it has never seen', () => {
    expect(providerLabel('brand_new_service')).toBe('Brand new service');
    expect(providerColor('brand_new_service')).toBe('var(--series-other)');
    expect(providerLabel('other')).toBe('Other');
    expect(operationLabel('venue_lookup')).toBe('Venue lookup');
  });
  it('says what a call is billed by', () => {
    const none = { input_tokens: 0, output_tokens: 0, characters: 0, requests: 0 };
    expect(billedBy({ ...none, input_tokens: 2100, output_tokens: 900, requests: 1 }, String)).toBe('2100 in / 900 out tokens');
    expect(billedBy({ ...none, characters: 2400, requests: 1 }, String)).toBe('2400 characters');
    expect(billedBy({ ...none, requests: 1 }, String)).toBe('1 request');
    expect(billedBy({ ...none, requests: 12 }, String)).toBe('12 requests');
  });
});

describe('rbac', () => {
  it('orders roles viewer < editor < owner', () => {
    expect(can('viewer', 'spend:read')).toBe(true);
    expect(can('viewer', 'pii:reveal')).toBe(false);
    expect(can('editor', 'pii:reveal')).toBe(true);
    expect(can('editor', 'admins:write')).toBe(false);
    expect(can('owner', 'tokens:manage')).toBe(true);
    expect(can(null, 'spend:read')).toBe(false);
  });
  it('owner has every permission', () => {
    expect(permissionsFor('owner')).toHaveLength(Object.keys(PERMISSIONS).length);
  });
  it('picks the highest role', () => {
    expect(highestRole([null, 'viewer', 'editor'])).toBe('editor');
    expect(highestRole([])).toBeNull();
  });
});

describe('scim filter', () => {
  it('parses what Entra sends', () => {
    expect(parseFilter('userName eq "Ada@Contoso.com"')).toEqual([{ attr: 'userName', op: 'eq', value: 'Ada@Contoso.com' }]);
    expect(parseFilter('externalId eq "x" and active eq true')).toHaveLength(2);
    expect(parseFilter('displayName eq "Group \\"A\\""')[0]!.value).toBe('Group "A"');
  });
  it('rejects what it does not support', () => {
    expect(() => parseFilter('userName eq "a" or userName eq "b"')).toThrow(ScimError);
    expect(() => parseFilter('(userName eq "a")')).toThrow(ScimError);
    expect(() => filterToSql(parseFilter('password eq "x"'), { userName: { col: 'u' } }, [])).toThrow(/not supported/);
  });
  it('builds parameterised, case-insensitive SQL', () => {
    const params: unknown[] = [];
    const sql = filterToSql(parseFilter('userName eq "A@B.com" and displayName sw "Ad%"'), { userName: { col: 'a.user_name' }, displayName: { col: 'a.display_name' } }, params);
    expect(sql).toBe('lower(a.user_name) = $1 and a.display_name ilike $2');
    expect(params).toEqual(['a@b.com', 'Ad\\%%']);
  });
});

describe('scim user patch', () => {
  const base = fieldsFromResource({ userName: 'ada@contoso.com', name: { givenName: 'Ada', familyName: 'L' }, active: true });
  it('handles Entra pre-2020 style (capitalised ops, string booleans)', () => {
    const { next } = applyUserPatch(base, { Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
    expect(next.active).toBe(false);
  });
  it('handles filtered email paths and no-path values', () => {
    const { next, ignored } = applyUserPatch(base, {
      Operations: [
        { op: 'replace', path: 'emails[type eq "work"].value', value: 'ada@new.com' },
        { op: 'replace', value: { 'name.familyName': 'Lovelace', displayName: 'Ada Lovelace' } },
        { op: 'add', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department', value: 'R&D' },
      ],
    });
    expect(next.email).toBe('ada@new.com');
    expect(next.family_name).toBe('Lovelace');
    expect(next.display_name).toBe('Ada Lovelace');
    expect(ignored).toHaveLength(1);
  });
  it('rejects invalid input', () => {
    expect(() => applyUserPatch(base, { Operations: [{ op: 'move', path: 'active' }] })).toThrow(ScimError);
    expect(() => applyUserPatch(base, { Operations: [{ op: 'replace', path: 'active', value: 'maybe' }] })).toThrow(ScimError);
    expect(() => fieldsFromResource({})).toThrow(/userName/);
  });
});

describe('audit hashing', () => {
  it('canonical JSON ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }));
  });
  it('hash depends on content and on the previous hash', () => {
    const row = {
      occurred_at: new Date('2026-12-03T00:00:00Z'), actor_type: 'admin' as const, actor_id: '1', actor_name: 'A', action: 'x',
      target_type: null, target_id: null, target_name: null, outcome: 'success' as const, ip: null, user_agent: null, details: {}, prev_hash: null, salt: null,
    };
    const h = computeHash(row);
    expect(computeHash({ ...row, action: 'y' })).not.toBe(h);
    expect(computeHash({ ...row, prev_hash: 'abc' })).not.toBe(h);
    expect(computeHash({ ...row, salt: 'abc' })).not.toBe(h);
    expect(h, 'entries from before there was a salt still match').toBe('0ba181370f6de119dd3a2be3ec38552acb3eb109b98c4c251745dfddfce62e37');
    expect(computeHash({ ...row })).toBe(h);
  });
});
