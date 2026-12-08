import { describe, expect, it } from 'vitest';
import { backupDue, emptyState, parseBackup, type Session } from './state';

const finished = (completedAt: string) => ({ completedAt }) as Session;
const now = Date.parse('2026-12-20T12:00:00.000Z');

describe('backup reminder', () => {
  it('waits for a finished workout, then a week since the last backup', () => {
    const state = emptyState();
    expect(backupDue(state, now)).toBeNull();
    expect(backupDue({ ...state, sessions: [finished('2026-12-19T10:00:00.000Z')] }, now)).toBe(
      'never',
    );
    const backedUp = { ...state, lastBackupAt: '2026-12-10T12:00:00.000Z' };
    expect(backupDue({ ...backedUp, sessions: [finished('2026-12-09T10:00:00.000Z')] }, now)).toBe(
      null,
    );
    expect(backupDue({ ...backedUp, sessions: [finished('2026-12-15T10:00:00.000Z')] }, now)).toBe(
      10,
    );
    expect(
      backupDue(
        {
          ...state,
          lastBackupAt: '2026-12-16T12:00:00.000Z',
          sessions: [finished('2026-12-18T10:00:00.000Z')],
        },
        now,
      ),
    ).toBeNull();
  });

  it('restores backups made before the reminder existed', () => {
    const { lastBackupAt: _, ...older } = emptyState();
    const backup = { format: 'steady-backup', exportedAt: '2026-12-01T10:00:00.000Z', data: older };
    expect(parseBackup(JSON.stringify(backup)).data.lastBackupAt).toBeNull();
  });
});
