const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const { saveCertificate } = require('../utils/supabaseDatabase');
const { supabaseAdmin } = require('../utils/supabase');
const CertificateGenerator = require('../utils/pdfGenerator');

const BASE_URL = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`;

// Utility function to convert string to snake_case
function toSnakeCase(str) {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '') // Remove special characters
    .replace(/[\s-]+/g, '_'); // Replace spaces and hyphens with underscores
}

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, process.env.UPLOADS_DIR || 'public/uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'upload-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|pdf/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    
    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error('Only images (PNG, JPG) and PDF files are allowed!'));
    }
  }
});

const generateCertificate = async (req, res) => {
  try {
    console.log('📥 Certificate generation request received');
    
    // Check if file was uploaded
    if (!req.file) {
      return res.status(400).json({ error: 'Certificate file is required' });
    }

    // Check authentication
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    // Extract form data - updated field name
    const { bootcamp, format, type, student_name } = req.body;
    
    console.log('📋 Form data received:', { bootcamp, format, type, student_name });
    
    // Validate required fields
    if (!bootcamp || !format || !type || !student_name) {
      return res.status(400).json({ 
        error: 'Missing required fields: bootcamp, format, type, student_name' 
      });
    }

    // Validate format and type values
    if (!['portrait', 'landscape'].includes(format)) {
      return res.status(400).json({ error: 'Format must be portrait or landscape' });
    }
    
    if (!['completion', 'participation'].includes(type)) {
      return res.status(400).json({ error: 'Type must be completion or participation' });
    }

    // Generate unique identifiers
    const uid = uuidv4();
    const verifyUrl = `${BASE_URL}/verify/${uid}`;
    
    console.log(`🎯 Generating certificate for ${student_name} - ${bootcamp}`);
    console.log(`🔗 Verification URL: ${verifyUrl}`);

    // Determine remote storage folder structure based on bootcamp and type
    const bootcampFolder = toSnakeCase(bootcamp);
    const typeFolder = type === 'completion' ? 'completed' : 'participated';

    // Generate certificate using PDF generator (in-memory)
    console.log('🎨 Initializing PDF generator...');
    const generator = new CertificateGenerator();
    const pdfBuffer = await generator.generateCertificate(req.file, uid, verifyUrl, format);

    // Clean up uploaded file
    try {
      fs.unlinkSync(req.file.path);
      console.log('🧹 Temporary upload file cleaned up');
    } catch (cleanupError) {
      console.warn('⚠️ Could not delete temporary file:', cleanupError.message);
    }

    // Prepare pathing
    const storagePath = path.join(bootcampFolder, typeFolder, `${uid}.pdf`).replace(/\\/g, '/');

    // Try uploading to Supabase Storage
    const bucket = process.env.SUPABASE_CERTS_BUCKET || 'certificates';
    let publicFileUrl = null;
    try {
      console.log(`☁️ Uploading certificate to Supabase Storage bucket '${bucket}' at '${storagePath}'...`);
      await supabaseAdmin.storage
        .from(bucket)
        .upload(storagePath, pdfBuffer, { contentType: 'application/pdf', upsert: true });

      const { data: pub } = await supabaseAdmin.storage
        .from(bucket)
        .getPublicUrl(storagePath);

      if (pub && pub.publicUrl) {
        publicFileUrl = pub.publicUrl;
        console.log(`🌐 Public URL obtained: ${publicFileUrl}`);
      } else {
        console.warn('⚠️ Could not obtain public URL from Supabase Storage response');
      }
    } catch (uploadError) {
      console.error('❌ Supabase Storage upload failed:', uploadError);
    }

    // If upload failed, stop here (no local fallback)
    if (!publicFileUrl) {
      return res.status(502).json({ error: 'Failed to upload certificate to storage' });
    }

    // Save to Supabase database
    const record = { 
      uid, 
      user_id: req.user.id,
      bootcamp,
      format,
      type,
      student_name, 
      original_filename: req.file.originalname,
      file_url: `/certs/${storagePath}`,
      verify_url: `/verify/${uid}` 
    };

    try {
      const savedRecord = await saveCertificate(record);
      console.log('🗄️ Certificate record saved to Supabase DB:', savedRecord.uid);
    } catch (dbError) {
      console.error('❌ Database save failed:', dbError);
      // Continue with response even if DB save fails
    }

    // Return response
    if (req.headers['content-type']?.includes('application/json')) {
      res.json({ 
        ok: true, 
        ...record, 
        absolute_pdf: `${BASE_URL}${record.file_url}`,
        absolute_verify: `${BASE_URL}${record.verify_url}` 
      });
    } else {
      res.send(`
        <!doctype html><meta charset="utf-8">
        <title>Certificate Generated</title>
        <style>
          body { font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; text-align: center; }
          .success { background: #d4edda; color: #155724; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
          .links a { display: inline-block; margin: 10px; padding: 12px 24px; background: #007bff; color: white; text-decoration: none; border-radius: 4px; }
          .links a:hover { background: #0056b3; }
          .back { margin-top: 20px; }
          .back a { background: #6c757d; }
        </style>
        <div class="success">
          <h2>✅ Certificate Generated Successfully!</h2>
          <p>Your ${format} ${type} certificate for <strong>${bootcamp}</strong> has been processed and QR code added.</p>
          <p><strong>Student:</strong> ${student_name}</p>
          <p><strong>Certificate ID:</strong> ${uid}</p>
          <p><strong>Storage:</strong> Supabase Storage</p>
        </div>
        <div class="links">
          <a href="${record.file_url}" target="_blank">📄 Open Certificate PDF</a>
          <a href="${record.verify_url}" target="_blank">🔍 Test Verification</a>
        </div>
        <div class="back">
          <a href="/generate">← Upload Another Certificate</a>
        </div>
      `);
    }

  } catch (error) {
    console.error('❌ Certificate generation error:', error);
    
    // Clean up uploaded file in case of error
    if (req.file && fs.existsSync(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path);
        console.log('🧹 Cleaned up temporary file after error');
      } catch (cleanupError) {
        console.warn('⚠️ Could not delete temporary file after error:', cleanupError.message);
      }
    }
    
    res.status(500).json({ 
      error: `Failed to generate certificate: ${error.message}` 
    });
  }
};

const deleteCertificate = async (req, res) => {
  try {
    const { certificateId } = req.params;
    const { deleteCertificate: deleteCertificateDB } = require('../utils/supabaseDatabase');
    const { getProfile } = require('../utils/supabaseDatabase');
    
    if (!certificateId) {
      return res.status(400).json({ error: 'Certificate ID is required' });
    }

    // Check if user is authenticated
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Get user profile to check admin status
    const profile = await getProfile(req.user.id);
    const isAdmin = profile?.role === 'admin';

    // Delete the certificate
    const result = await deleteCertificateDB(certificateId, req.user.id, isAdmin);

    // Return success response
    res.json({
      success: true,
      message: result.message,
      deletedCertificateId: certificateId
    });

  } catch (error) {
    console.error('Delete certificate error:', error);
    
    // Handle different error types
    if (error.message === 'Certificate not found') {
      return res.status(404).json({ error: 'Certificate not found' });
    } else if (error.message.includes('Unauthorized')) {
      return res.status(403).json({ error: error.message });
    } else {
      return res.status(500).json({ error: `Failed to delete certificate: ${error.message}` });
    }
  }
};

module.exports = {
  generateCertificate,
  deleteCertificate,
  upload: upload.single('certificate')
};