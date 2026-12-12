import { supabase } from '../lib/supabase';

export const SALES_HUB_WORKER_URL = (
  import.meta.env.VITE_SALES_HUB_URL ||
  'https://steep-math-7862.dakhedusolution.workers.dev'
).replace(/\/+$/, '');

async function salesHubFetch(path, { method = 'GET', body } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Authentication required. Please sign in to DAKH Workspace.');
  }

  const res = await fetch(`${SALES_HUB_WORKER_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const err = new Error(data.error || `Sales Hub request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code || null;
    throw err;
  }

  return data;
}

// Caller APIs (Approved Growth Partner / Associate / Manager, or Admin)
export const getSalesHubMe = () => salesHubFetch('/me');
export const getAssignedLeads = (status = '') =>
  salesHubFetch(`/leads${status ? `?status=${encodeURIComponent(status)}` : ''}`);
export const getLeadDetail = (leadId) => salesHubFetch(`/leads/${encodeURIComponent(leadId)}`);
export const logLeadCall = (leadId, { callStatus, notes, customerRequirements = '', nextFollowupAt = null }) =>
  salesHubFetch(`/leads/${encodeURIComponent(leadId)}/call-log`, {
    method: 'POST',
    body: { callStatus, notes, customerRequirements, nextFollowupAt }
  });
export const scheduleLeadFollowUp = (leadId, { scheduledAt, note, followupId, status }) =>
  salesHubFetch(`/leads/${encodeURIComponent(leadId)}/followup`, {
    method: 'POST',
    body: { scheduledAt, note, followupId, status }
  });
export const optOutLead = (leadId, reason = 'Lead requested opt-out') =>
  salesHubFetch(`/leads/${encodeURIComponent(leadId)}/opt-out`, {
    method: 'POST',
    body: { reason }
  });

// Admin-Only APIs
export const adminListAllLeads = () => salesHubFetch('/admin/leads');
export const adminImportLeads = (leads, fileName = 'leads_import.csv', options = {}) =>
  salesHubFetch('/admin/leads/import', {
    method: 'POST',
    body: { leads, fileName, ...options }
  });
export const adminAssignLeads = ({ leadIds, assigneeAuthId, assigneeEmail, assigneeName }) =>
  salesHubFetch('/admin/leads/assign', {
    method: 'POST',
    body: { leadIds, assigneeAuthId, assigneeEmail, assigneeName }
  });
export const adminVerifyLeadPermission = (leadIds, permissionStatus = 'verified') =>
  salesHubFetch('/admin/leads/verify-permission', {
    method: 'POST',
    body: { leadIds, permissionStatus }
  });
export const adminGetAutoAssignSettings = () => salesHubFetch('/admin/auto-assign/settings');
export const adminSaveAutoAssignSettings = (payload) =>
  salesHubFetch('/admin/auto-assign/settings', { method: 'POST', body: payload });
export const adminPreviewAutoAssign = (payload) =>
  salesHubFetch('/admin/auto-assign/preview', { method: 'POST', body: payload });
export const adminRunAutoAssign = (payload) =>
  salesHubFetch('/admin/auto-assign/run', { method: 'POST', body: payload });
export const adminGetSalesReports = () => salesHubFetch('/admin/reports');
export const adminGetAuditLogs = () => salesHubFetch('/admin/audit-logs');
