const express = require('express');
const router = express.Router();
const { generateCertificate, deleteCertificate, upload } = require('../controllers/certController');
const { requireAuth } = require('../middleware/auth');

// POST /certs - upload and generate a certificate
router.post('/', upload, generateCertificate);

// DELETE /certs/:certificateId - delete a certificate
router.delete('/:certificateId', requireAuth, deleteCertificate);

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

    const upstream = await doFetch(targetUrl, { method: req.method });

    // Forward status code
    res.status(upstream.status);

    // Copy through relevant headers
    const contentType = upstream.headers.get('content-type');
    if (contentType) res.setHeader('Content-Type', contentType);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const cacheControl = upstream.headers.get('cache-control');
    if (cacheControl) res.setHeader('Cache-Control', cacheControl);

    // Stream/forward body handling Node >=18 (Web Streams) and fallback (skip body for HEAD)
    if (req.method === 'HEAD') {
      return res.end();
    } else if (upstream.body && typeof upstream.body.pipe === 'function') {
      // In some environments (node-fetch v2) body is a Node Readable
      upstream.body.pipe(res);
    } else if (upstream.body && typeof upstream.body.getReader === 'function') {
      // Web ReadableStream (standard fetch in Node 18+)
      const reader = upstream.body.getReader();
      res.setHeader('Transfer-Encoding', 'chunked');
      const pump = async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length) {
            res.write(Buffer.from(value));
          }
        }
        res.end();
      };
      pump().catch(err => {
        console.error('Error streaming from Supabase:', err);
        if (!res.headersSent) res.status(upstream.status || 502);
        res.end();
      });
    } else {
      // Fallback: buffer the whole response
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    }
  } catch (err) {
    console.error('Error proxying certificate from Supabase:', err);
    res.status(502).json({ error: 'Failed to fetch certificate from storage' });
  }
});

module.exports = router;
