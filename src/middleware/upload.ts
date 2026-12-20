import multer from "multer";
import path from "path";
import fs from "fs";
import { Request } from "express";
import { env } from "../config/env";
import { ApiError } from "../utils/ApiError";

export const UPLOADS_DIR = path.join(process.cwd(), "uploads");
export const PRIVATE_DIR = path.join(process.cwd(), "private");

for (const dir of [UPLOADS_DIR, PRIVATE_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"];
const FILE_TYPES = [
  "application/zip",
  "application/x-zip-compressed",
  "application/pdf",
  "application/json",
  "text/plain",
  "application/x-rar-compressed",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream",
];

const diskStorage = (destination: string): multer.StorageEngine =>
  multer.diskStorage({
    destination,
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName}`);
    },
  });

const imageUpload = multer({
  storage: diskStorage(UPLOADS_DIR),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!IMAGE_TYPES.includes(file.mimetype)) {
      return cb(ApiError.badRequest("Only image files (jpg, png, webp, gif, svg) are allowed."));
    }
    cb(null, true);
  },
});

const productFileUpload = multer({
  storage: diskStorage(PRIVATE_DIR),
  limits: { fileSize: env.maxFileSizeMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = [".zip", ".rar", ".pdf", ".json", ".txt", ".fig", ".sketch", ".psd", ".xlsx", ".docx", ".pptx", ".html", ".css", ".js"];
    if (!FILE_TYPES.includes(file.mimetype) && !allowedExt.includes(ext)) {
      return cb(ApiError.badRequest(`File type not allowed. Allowed: ${allowedExt.join(", ")}`));
    }
    cb(null, true);
  },
});

/** POST /api/upload/image — public image (thumbnail, preview, profile photo) */
export const uploadImage = imageUpload.single("image");

/**
 * Create a multer instance bound to the product-file private folder.
 * Used by POST /api/seller/products — file never becomes publicly reachable.
 */
export const uploadProductFile = productFileUpload.single("file");

/** Upload several preview images at once */
export const uploadImages = imageUpload.array("images", 8);

/**
 * Single request for POST /api/seller/products:
 *  - `file`      → PRIVATE_DIR (digital product, only reachable through the download endpoint)
 *  - `thumbnail` / `previews` → UPLOADS_DIR (public images)
 */
export const productUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) =>
      cb(null, file.fieldname === "file" ? PRIVATE_DIR : UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName}`);
    },
  }),
  limits: { fileSize: env.maxFileSizeMb * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === "file") {
      const ext = path.extname(file.originalname).toLowerCase();
      const allowedExt = [".zip", ".rar", ".pdf", ".json", ".txt", ".fig", ".sketch", ".psd", ".xlsx", ".docx", ".pptx", ".html"];
      if (!FILE_TYPES.includes(file.mimetype) && !allowedExt.includes(ext)) {
        return cb(ApiError.badRequest(`Product file type not allowed. Allowed: ${allowedExt.join(", ")}`));
      }
      return cb(null, true);
    }
    if (!IMAGE_TYPES.includes(file.mimetype)) {
      return cb(ApiError.badRequest("Only image files are allowed for thumbnail/previews."));
    }
    cb(null, true);
  },
}).fields([
  { name: "file", maxCount: 1 },
  { name: "thumbnail", maxCount: 1 },
  { name: "previews", maxCount: 8 },
]);

export function cleanupUpload(file?: Express.Multer.File) {
  if (!file) return;
  fs.unlink(file.path, () => undefined);
}

export function cleanupUploads(files?: Express.Multer.File[]) {
  (files ?? []).forEach(cleanupUpload);
}
