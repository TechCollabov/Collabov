import { describe, expect, it } from 'vitest';
import {
  ScimError, applyUserPatch, groupFromResource, groupPatch, paging, parseFilter, userFromResource,
} from '../../../../supabase/functions/gov-identity/scim';

const base = { userName: 'nina@halden.example', externalId: 'obj-1', givenName: 'Nina', familyName: 'Shah', email: 'nina@halden.example', active: true };

describe('SCIM parsing (Entra ID and Okta)', () => {
  it('reads the filters identity providers send', () => {
    expect(parseFilter('userName eq "nina@halden.example"')).toEqual({ attr: 'userName', value: 'nina@halden.example' });
    expect(parseFilter('externalId eq "a\\"b"')).toEqual({ attr: 'externalId', value: 'a"b' });
    expect(parseFilter('emails[type eq "work"].value eq "x@y.example"')).toEqual({ attr: 'email', value: 'x@y.example' });
    expect(parseFilter('displayName eq "Finance team"')).toEqual({ attr: 'displayName', value: 'Finance team' });
    expect(parseFilter(null)).toBeNull();
    expect(() => parseFilter('userName sw "n"')).toThrow(ScimError);
    expect(() => parseFilter('title eq "x"')).toThrow(/not supported/);
  });

  it('maps a full user resource, falling back to userName for the email', () => {
    expect(userFromResource({ userName: 'Pat@Halden.example', name: { givenName: 'Pat' }, active: 'False' }))
      .toEqual({ userName: 'Pat@Halden.example', externalId: null, givenName: 'Pat', familyName: null, email: 'pat@halden.example', active: false });
    expect(userFromResource({ userName: 'x', emails: [{ value: 'a@b.example', type: 'home' }, { value: 'W@B.example', primary: true }] }).email)
      .toBe('w@b.example');
    expect(() => userFromResource({})).toThrow(/userName is required/);
  });

  it('applies Entra-style PATCH with paths, and Okta-style PATCH without', () => {
    expect(applyUserPatch(base, [{ op: 'Replace', path: 'active', value: 'False' }]).active).toBe(false);
    expect(applyUserPatch(base, [{ op: 'replace', value: { active: false } }]).active).toBe(false);
    const u = applyUserPatch(base, [
      { op: 'Add', path: 'name.familyName', value: 'Patel' },
      { op: 'Replace', path: 'emails[type eq "work"].value', value: 'NEW@halden.example' },
      { op: 'Replace', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department', value: 'Finance' },
      { op: 'Remove', path: 'externalId' },
    ]);
    expect(u).toMatchObject({ familyName: 'Patel', email: 'new@halden.example', externalId: null, active: true });
    expect(() => applyUserPatch(base, [{ op: 'move', path: 'active' }])).toThrow(/Unknown operation/);
  });

  it('reads group member changes in every form providers use', () => {
    expect(groupFromResource({ displayName: 'Finance team', members: [{ value: 'u1' }, { value: 'u2' }] }).members).toEqual(['u1', 'u2']);
    const g = groupPatch([
      { op: 'Add', path: 'members', value: [{ value: 'u3' }] },
      { op: 'Remove', path: 'members[value eq "u1"]' },
      { op: 'Remove', path: 'members', value: [{ value: 'u2' }] },
      { op: 'Replace', path: 'displayName', value: 'Finance' },
    ]);
    expect(g).toMatchObject({ add: ['u3'], remove: ['u1', 'u2'], displayName: 'Finance', members: null });
    expect(groupPatch([{ op: 'replace', value: { displayName: 'X', members: [{ value: 'u9' }] } }])).toMatchObject({ displayName: 'X', members: ['u9'] });
    expect(groupPatch([{ op: 'remove', path: 'members' }]).members).toEqual([]);
  });

  it('pages from 1 and caps the page size', () => {
    expect(paging(new URLSearchParams('startIndex=0&count=1000'))).toEqual({ start: 1, count: 200 });
    expect(paging(new URLSearchParams(''))).toEqual({ start: 1, count: 100 });
  });
});
