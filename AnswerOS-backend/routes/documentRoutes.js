const express = require("express");
const multer = require("multer");
const { upload } = require("../controllers/documentController");
const { uploadMiddleware, MAX_UPLOAD_BYTES } = require("../middlewares/uploadMiddleware");
const { authenticate, authorize } = require("../middlewares/authMiddleware");
const { uploadRateLimiter } = require("../middlewares/rateLimit");

const router = express.Router();

// Support both 'doc' and 'file' field names seamlessly
const flexibleUpload = uploadMiddleware.fields([
  { name: "doc", maxCount: 1 },
  { name: "file", maxCount: 1 },
]);

function normalizeUploadedFile(req, res, next) {
  flexibleUpload(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({
            error: `File too large. Maximum size is ${MAX_UPLOAD_BYTES / 1024} KB.`,
          });
        }
        return res.status(400).json({ error: err.message });
      }
      return res.status(400).json({ error: err.message || "Invalid upload." });
    }
    if (req.files) {
      req.file = (req.files["doc"] && req.files["doc"][0]) ||
                 (req.files["file"] && req.files["file"][0]) ||
                 null;
    }
    next();
  });
}

// POST /documents/upload - Strictly Admin-only document ingestion
// 10 uploads / hour / IP
router.post(
  "/upload",
  uploadRateLimiter,
  authenticate,
  authorize("admin"),
  normalizeUploadedFile,
  upload
);

module.exports = router;