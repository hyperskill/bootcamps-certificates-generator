const express = require('express');
const router = express.Router();
const { generateCertificate, upload } = require('../controllers/certController');

// POST /certs - upload and generate a certificate
router.post('/', upload, generateCertificate);

// GET /certs/<path-to-certificate>
// Proxies the request to Supabase public storage URL: {SUPABASE_URL}/storage/v1/object/public/certificates/<path>
router.use(async (req, res) => {
  try {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    const objectPath = req.path.replace(/^\/?/, '');
    if (!objectPath) return res.status(400).json({ error: 'Path required' });
    if (!objectPath) {
      return res.status(400).json({ error: 'Path to certificate is required' });
    }
    
    const supabaseUrl = process.env.SUPABASE_URL;
    const bucket = process.env.SUPABASE_CERTS_BUCKET || 'certificates';
    if (!supabaseUrl) {
      return res.status(500).json({ error: 'SUPABASE_URL is not configured' });
    }

    const targetUrl = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${objectPath}`;

    // Use global fetch if available (Node 18+); otherwise lazy-require node-fetch
    const doFetch = (typeof fetch === 'function') ? fetch : (await import('node-fetch')).default;

    const upstream = await doFetch(targetUrl);

    // Forward status code
    res.status(upstream.status);

    // Copy through relevant headers
    const contentType = upstream.headers.get('content-type');
    if (contentType) res.setHeader('Content-Type', contentType);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const cacheControl = upstream.headers.get('cache-control');
    if (cacheControl) res.setHeader('Cache-Control', cacheControl);

    // Stream body
    if (upstream.body) {
      upstream.body.pipe(res);
    } else {
      const buf = await upstream.arrayBuffer();
      res.send(Buffer.from(buf));
    }
  } catch (err) {
    console.error('Error proxying certificate from Supabase:', err);
    res.status(502).json({ error: 'Failed to fetch certificate from storage' });
  }
});

module.exports = router;
