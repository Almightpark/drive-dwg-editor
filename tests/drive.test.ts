import { describe, expect, it } from 'vitest';
import { parseDriveState } from '../src/drive.ts';

const q = (state: unknown) => '?state=' + encodeURIComponent(typeof state === 'string' ? state : JSON.stringify(state));

describe('Drive state parser', () => {
  it('returns null without a state param (local mode)', () => {
    expect(parseDriveState('')).toBeNull();
    expect(parseDriveState('?foo=1')).toBeNull();
  });

  it('parses an open request', () => {
    expect(parseDriveState(q({ ids: ['abc_123-X'], action: 'open', userId: '1234' }))).toEqual({
      state: { action: 'open', ids: ['abc_123-X'], userId: '1234', resourceKeys: {} },
    });
  });

  it('accepts exportIds and resource keys', () => {
    const r = parseDriveState(q({ exportIds: ['f1'], action: 'open', resourceKeys: { f1: 'key' } }));
    expect(r && 'state' in r && r.state).toMatchObject({ ids: ['f1'], resourceKeys: { f1: 'key' } });
  });

  it('parses a create request with folder', () => {
    expect(parseDriveState(q({ action: 'create', folderId: 'fold1', userId: 'u' }))).toEqual({
      state: { action: 'create', folderId: 'fold1', userId: 'u' },
    });
  });

  it('reports bad JSON, missing ids, unsafe ids and unknown actions', () => {
    expect(parseDriveState(q('{not json'))).toHaveProperty('error');
    expect(parseDriveState(q({ action: 'open', ids: [] }))).toHaveProperty('error');
    expect(parseDriveState(q({ action: 'open', ids: ['../../evil?x=1'] }))).toHaveProperty('error');
    expect(parseDriveState(q({ action: 'delete', ids: ['a'] }))).toHaveProperty('error');
    expect(parseDriveState(q('null'))).toHaveProperty('error');
  });
});
