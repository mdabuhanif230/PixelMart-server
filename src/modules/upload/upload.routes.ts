import { Router } from "express";
import { uploadImage } from "../../middleware/upload";
import { verifyToken } from "../../middleware/verifyToken";
import { ApiError } from "../../utils/ApiError";

export const uploadRouter = Router();

uploadRouter.post("/image", verifyToken, uploadImage, (req, res, next) => {
  if (!req.file) return next(ApiError.badRequest("Choose an image to upload."));

  res.status(201).json({
    success: true,
    image: `/uploads/${req.file.filename}`,
  });
});

