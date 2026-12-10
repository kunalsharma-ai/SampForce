import { describe, expect, it } from 'vitest';
import { describeAuditAction, auditVerbOf } from '@dealflow/types';
import { describeRoute, entityOfRoute, isQuietRoute, keepsValues, recordedFields, singular } from './activity-route';
import { changeLines, timeFrame, zonedTimeToUtc } from './audit-view.service';

describe('time-log entries for routes that record nothing themselves (ADR 0133)', () => {
  it('names the action in the log’s record.what style', () => {
    expect(describeRoute('POST', '/api/v1/companies').action).toBe('company.created');
    expect(describeRoute('PATCH', '/api/v1/companies/:id').action).toBe('company.saved');
    expect(describeAuditAction('company.saved')).toBe('Saved company');
    expect(auditVerbOf('company.saved')).toBe('updated');
    expect(describeRoute('DELETE', '/api/v1/deals/:id').action).toBe('deal.deleted');
    expect(describeRoute('POST', '/api/v1/deals/:id/won').action).toBe('deal.won');
    expect(describeRoute('POST', '/api/v1/learning/modules/:id/lessons').action).toBe('learning.lesson_added');
    expect(describeRoute('PATCH', '/api/v1/companies/:id/employees/:employeeId').action).toBe('company.employee_updated');
    expect(describeRoute('PUT', '/api/v1/preferences/navigation').action).toBe('preference.navigation_updated');
    expect(describeRoute('POST', '/api/v1/learning/modules/bulk-delete').action).toBe('learning.bulk_delete');
    expect(describeRoute('POST', '/companies').route).toBe('/companies');
  });

  it('says it in words and sorts it into added, changed, deleted or other', () => {
    expect(describeAuditAction('company.created')).toBe('Added company');
    expect(describeAuditAction('deal.won')).toBe('Deal: won');
    expect(describeAuditAction('company.employee_updated')).toBe('Company: employee updated');
    expect(auditVerbOf('company.employee_updated')).toBe('updated');
    expect(auditVerbOf('learning.lesson_added')).toBe('created');
    expect(auditVerbOf('chat.message_deleted')).toBe('deleted');
    expect(auditVerbOf('deal.won')).toBe('other');
  });

  it('points at the record people know: the company, with its employee kept as the sub-record', () => {
    expect(entityOfRoute('PATCH', '/api/v1/companies/:id/employees/:employeeId', { id: 'c1', employeeId: 'e1' }, {})).toEqual({ type: 'company', id: 'c1', sub: { type: 'employee', id: 'e1' } });
    expect(entityOfRoute('POST', '/api/v1/companies/:id/employees', { id: 'c1' }, { id: 'e2' })).toEqual({ type: 'company', id: 'c1', sub: { type: 'employee', id: 'e2' } });
    expect(entityOfRoute('POST', '/api/v1/opportunities', {}, { id: 'd1' })).toEqual({ type: 'deal', id: 'd1', sub: null });
    expect(entityOfRoute('DELETE', '/api/v1/tasks/:id', { id: 't1' }, undefined)).toEqual({ type: 'task', id: 't1', sub: null });
    expect(entityOfRoute('POST', '/api/v1/calls/favorites', {}, undefined, { companyId: 'c9', on: true })).toEqual({ type: 'company', id: 'c9', sub: { type: 'call', id: null } });
    expect(singular('companies')).toBe('company');
    expect(singular('status')).toBe('status');
  });

  it('keeps short values, never secrets, and never someone’s own words', () => {
    expect(recordedFields('PATCH', { name: 'Acme', apiKey: 'sk-123', password: 'x', size: 12, tags: ['a', 'b'] })).toEqual({ fields: ['name', 'apiKey', 'password', 'size', 'tags'], set: { name: 'Acme', size: 12, tags: 'a, b' } });
    expect(recordedFields('DELETE', { reason: 'x' })).toEqual({});
    expect(recordedFields('POST', { body: 'hello' }, keepsValues('/api/v1/chat/conversations/:id/messages'))).toEqual({ fields: ['body'] });
    expect(keepsValues('/api/v1/companies/:id')).toBe(true);
  });

  it('leaves out writes that only read or check', () => {
    expect(isQuietRoute('/api/v1/auth/confirm-password')).toBe(true);
    expect(isQuietRoute('/api/v1/email-templates/preview')).toBe(true);
    expect(isQuietRoute('/api/v1/chat/conversations/:id/typing')).toBe(true);
    expect(isQuietRoute('/api/v1/market-sphere/audience')).toBe(true);
    expect(isQuietRoute('/api/v1/meeting-center/conflicts')).toBe(true);
    expect(isQuietRoute('/api/v1/billing/requests/:id/quotation/seen')).toBe(true);
    expect(isQuietRoute('/api/v1/meeting-center/sync')).toBe(false);
    expect(isQuietRoute('/api/v1/companies')).toBe(false);
  });
});

describe('time frames in the viewer’s time zone', () => {
  it('turns a wall-clock time into the UTC instant', () => {
    expect(zonedTimeToUtc('2026-12-09T15:51:38', 'Asia/Kolkata').toISOString()).toBe('2026-12-09T10:21:38.000Z');
    expect(zonedTimeToUtc('2026-07-01', 'America/New_York').toISOString()).toBe('2026-07-01T04:00:00.000Z');
    expect(zonedTimeToUtc('2026-01-15T09:00', 'Europe/London').toISOString()).toBe('2026-01-15T09:00:00.000Z');
  });

  it('counts whole days, whole minutes or the exact second at the end', () => {
    expect(timeFrame('2026-12-09', '2026-12-09', 'Asia/Kolkata')).toEqual({ gte: new Date('2026-12-08T18:30:00Z'), lt: new Date('2026-12-09T18:30:00Z') });
    expect(timeFrame(undefined, '2026-12-09T15:51', 'Asia/Kolkata').lt).toEqual(new Date('2026-12-09T10:22:00Z'));
    expect(timeFrame(undefined, '2026-12-09T15:51:38', 'Asia/Kolkata').lt).toEqual(new Date('2026-12-09T10:21:39Z'));
    expect(timeFrame('2026-12-01', '2026-12-31')).toEqual({ gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') });
  });
});

describe('change lines', () => {
  it('reads the CRM services’ field-by-field changes and what an automatic entry set', () => {
    expect(changeLines({ changes: { phone: { from: '1', to: '2' }, ownerId: { from: null, to: 'u1' } } })).toEqual(['Phone: 1 → 2', 'Owner: none → u1']);
    expect(changeLines({ auto: true, set: { firstName: 'Ana', active: false }, fields: ['firstName', 'active', 'password'] })).toEqual(['First name: Ana', 'Active: no', 'Also changed: Password']);
    expect(changeLines({ auto: true, sub: { type: 'employee', id: 'e1' }, name: 'Ravi' })).toEqual(['Employee: Ravi']);
  });
});
