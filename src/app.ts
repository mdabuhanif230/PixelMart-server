import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { env } from "./config/env";
import { UPLOADS_DIR } from "./middleware/upload";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { healthRouter } from "./modules/health/health.routes";
import { categoryRouter } from "./modules/category/category.routes";
import { reviewRouter } from "./modules/review/review.routes";
import { orderRouter } from "./modules/order/order.routes";
import { paymentRouter, stripeWebhookHandler } from "./modules/payment/payment.routes";
import { sellerRouter } from "./modules/seller/seller.routes";
import { userRouter } from "./modules/user/user.routes";
import { adminRouter } from "./modules/admin/admin.routes";
import { statsRouter } from "./modules/stats/stats.routes";
import { aiRouter } from "./modules/ai/ai.routes";
import { chatbotRouter } from "./modules/chatbot/chatbot.routes";
import { uploadRouter } from "./modules/upload/upload.routes";
import { productRouter } from "./modules/product/product.routes";
import { notificationRouter } from "./modules/notification/notification.routes";
import { previewRoomRouter } from "./modules/preview/previewRoom.routes";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);

  /* ---- security & logging ---- */
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || env.clientOrigins.includes(origin)) return cb(null, true);
        cb(new Error(`CORS blocked for origin: ${origin}`));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    })
  );
  if (env.nodeEnv !== "test") app.use(morgan(env.nodeEnv === "production" ? "combined" : "dev"));

  /* ---- Stripe webhook needs the raw body (mounted before json parser) ---- */
  app.post("/api/payments/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  /* ---- public image uploads ---- */
  app.use(
    "/uploads",
    express.static(UPLOADS_DIR, {
      maxAge: "7d",
      immutable: true,
      fallthrough: true,
      index: false,
    })
  );

  /* ---- rate limits (AI route is the strictest) ---- */
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 400,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many requests — please slow down." },
  });
  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "AI recommendation limit reached — try again shortly." },
  });
  const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Chat limit reached — please try again in a few minutes." },
  });

  app.use("/api", apiLimiter);
  app.use("/api/ai", aiLimiter);
  app.use("/api/chatbot", chatLimiter);

  /* ---- routes ---- */
  app.use("/api/health", healthRouter);
  app.use("/api/categories", categoryRouter);
  app.use("/api/reviews", reviewRouter);
  app.use("/api/orders", orderRouter);
  app.use("/api/payments", paymentRouter);
  app.use("/api", sellerRouter); // /applications, /creators, /admin/applications, /profile
  app.use("/api", userRouter); // /me, /wishlist
  app.use("/api/admin", adminRouter); // /users, /users/:id, /users/:id/role|block
  app.use("/api/stats", statsRouter);
  app.use("/api/notifications", notificationRouter);
  app.use("/api/preview-rooms", previewRoomRouter);
  app.use("/api/upload", uploadRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/chatbot", chatbotRouter);
  app.use("/api", productRouter); // last: /products catch-alls

  /* ---- errors ---- */
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
