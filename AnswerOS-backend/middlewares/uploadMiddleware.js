const multer = require("multer");
const path = require("path");

/**
 * MULTER MIDDLEWARE = Memory storage for incoming file uploads
 *
 * Allowed: .txt and .docx only, max 500 KB.
 */
const MAX_BYTES = 500 * 1024; // 500 KB
const ALLOWED_EXT = new Set([".txt", ".docx"]);

const storage = multer.memoryStorage();

function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return cb(new Error("Only .txt and .docx files are allowed."));
  }
  cb(null, true);
}

const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: MAX_BYTES,
  },
  fileFilter,
});

module.exports = {
  uploadMiddleware,
  MAX_UPLOAD_BYTES: MAX_BYTES,
  ALLOWED_UPLOAD_EXT: ALLOWED_EXT,
};
