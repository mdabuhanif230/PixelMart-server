import { Router, Request, Response } from "express";
import { User } from "../../models/user.model";
import { Product } from "../../models/product.model";
import { Order } from "../../models/order.model";
import { env } from "../../config/env";

export const healthRouter = Router();

healthRouter.get("/", (_req: Request, res: Response) => {
  res.json({
    success: true,
    service: "pixelmart-api",
    status: "ok",
    env: env.nodeEnv,
    time: new Date().toISOString(),
  });
});

healthRouter.get("/ping", async (_req: Request, res: Response) => {
  const [users, products, orders] = await Promise.all([
    User.estimatedDocumentCount(),
    Product.estimatedDocumentCount(),
    Order.estimatedDocumentCount(),
  ]);
  res.json({ success: true, counts: { users, products, orders } });
});
