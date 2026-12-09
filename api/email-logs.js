import { supabaseAdmin } from './_lib/supabaseServer.js';
import { verifyAdminOrTeam } from './_lib/securityUtils.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const auth = await verifyAdminOrTeam(req, { requireAdminOnly: true });
    if (!auth.ok) {
      return res.status(auth.status).json({ success: false, error: auth.error });
    }

    // Fetch Outbox jobs with related registration details
    const { data: logs, error: logsErr } = await supabaseAdmin
      .from('email_outbox')
      .select('id, registration_id, event_type, status, attempts, last_error, provider_id, created_at, processed_at, payload')
      .order('created_at', { ascending: false })
      .limit(100);

    if (logsErr) {
      return res.status(500).json({ success: false, error: logsErr.message });
    }

    return res.status(200).json({
      success: true,
      logs: logs || []
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
}
