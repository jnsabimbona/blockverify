/**
 * middleware/upload.js
 * Multer configuration for handling file uploads.
 */
const multer = require("multer");
const path   = require("path");
const fs     = require("fs");

const uploadDir = path.resolve(__dirname, "../uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename:    (_req, file, cb) => {
    const unique = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});

const maxSize = parseInt(process.env.MAX_FILE_SIZE || "104857600"); // 100 MB default

const upload = multer({
  storage,
  limits: { fileSize: maxSize },
  fileFilter: (_req, file, cb) => {
    // Accept any file type – we only hash it
    cb(null, true);
  }
});

module.exports = upload;
