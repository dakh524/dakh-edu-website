import { processOutboxJobsInternal } from './_lib/outboxProcessor.js';

/**
 * Scheduled / Trusted Worker: Process Pending & Due Scheduled Email Outbox
 * Invoked daily by Vercel Cron (0 0 * * * = 05:30 AM IST) and internal triggers.
 * Delegates to the unified processOutboxJobsInternal engine so all 4 stages
 * (including dual-template Certificate PDFs and completion-date scheduled certificates)
 * execute identically.
 */
export default async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  const internalKey = process.env.INTERNAL_WORKER_KEY || cronSecret || process.env.SUPABASE_SECRET_KEY;
  const isVercelCron = req.headers['x-vercel-cron'] === '1';

  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
  const headerKey = req.headers['x-worker-key'];

  const isAuthorized =
    isVercelCron ||
    (token && token === internalKey) ||
    (headerKey && headerKey === internalKey) ||
    process.env.NODE_ENV === 'development';

  if (!isAuthorized) {
    return res.status(401).json({ error: 'Unauthorized: invalid worker key or credentials' });
  }

  try {
    const results = await processOutboxJobsInternal(25);
    return res.status(200).json({
      message: results.processed > 0 ? 'Outbox processing completed.' : 'No due email jobs in outbox.',
      results
    });
  } catch (globalErr) {
    console.error('Unhandled outbox processor failure:', globalErr);
    return res.status(500).json({ error: globalErr.message });
  }
}
