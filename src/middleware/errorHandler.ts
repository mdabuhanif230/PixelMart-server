import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { ApiError } from "../utils/ApiError";
import { env } from "../config/env";

export const notFoundHandler = (_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: "API route not found" });
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  if (error instanceof ApiError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }

  if (error instanceof ZodError) {
    const message = error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" | ");
    return res.status(400).json({ success: false, message });
  }

  // Mongoose duplicate key
  if ((error as { code?: number })?.code === 11000) {
    return res.status(409).json({ success: false, message: "Duplicate value for a unique field." });
  }

  if ((error as { name?: string })?.name === "CastError") {
    return res.status(400).json({ success: false, message: "Invalid identifier format." });
  }

  console.error("[api] Unhandled error:", error);
  res.status(500).json({
    success: false,
    message: env.nodeEnv === "production" ? "Internal server error" : String((error as Error)?.message ?? error),
  });
};
