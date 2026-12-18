import { Router, Request, Response } from "express";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { Types } from "mongoose";
import { Order } from "../../models/order.model";
import { Product } from "../../models/product.model";
import { User } from "../../models/user.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { pagination } from "../../utils/query";
import { verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifyBuyer } from "../../middleware/roles";
import { createCheckoutSession, markOrderFailed } from "../../services/order.service";
import { PRIVATE_DIR } from "../../middleware/upload";

export const orderRouter = Router();

const checkoutSchema = z.object({
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1).max(5).optional() }))
    .min(1, "Your cart is empty.")
    .max(20),
});

/** POST /api/orders — create pending order + Stripe PaymentIntent (amounts from DB only) */
orderRouter.post(
  "/",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const body = checkoutSchema.parse(req.body);
    const { order, clientSecret } = await createCheckoutSession(String(req.user!._id), body.items);
    res.status(201).json({
      success: true,
      order,
      clientSecret,
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? "",
      message: "Order created.",
    });
  })
);

/** GET /api/orders — the buyer's own orders (paginated) */
orderRouter.get(
  "/",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 10, 50);
    const filter: Record<string, unknown> = { buyer: req.user!._id };
    if (req.query.status && req.query.status !== "all") filter.status = req.query.status;

    const [items, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);

    res.json({
      success: true,
      orders: items,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/orders/:id — owner or admin */
orderRouter.get(
  "/:id",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw ApiError.badRequest("Invalid order id");
    const order = await Order.findById(req.params.id).lean();
    if (!order) throw ApiError.notFound("Order not found");

    const isOwner = String(order.buyer) === String(req.user!._id);
    if (!isOwner && req.user!.role !== "admin") throw ApiError.forbidden("Not your order.");

    res.json({ success: true, order });
  })
);

/** POST /api/orders/:id/cancel — owner may cancel an unpaid order */
orderRouter.post(
  "/:id/cancel",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({ _id: req.params.id, buyer: req.user!._id });
    if (!order) throw ApiError.notFound("Order not found");
    if (order.status === "paid") throw ApiError.badRequest("A paid order cannot be cancelled.");
    if (order.status === "cancelled") return res.json({ success: true, order });

    order.status = "cancelled";
    order.payment.status = "unpaid";
    await order.save();
    res.json({ success: true, message: "Order cancelled.", order });
  })
);

/** POST /api/orders/:id/fail — records a failed payment attempt */
orderRouter.post(
  "/:id/fail",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({ _id: req.params.id, buyer: req.user!._id });
    if (!order) throw ApiError.notFound("Order not found");
    const updated = await markOrderFailed(String(order._id));
    res.json({ success: true, order: updated });
  })
);

/**
 * GET /api/orders/:id/verify — the payment success page calls this.
 * Syncs the real Stripe status with our database (works even without the webhook).
 */
orderRouter.get(
  "/:id/verify",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({ _id: req.params.id, buyer: req.user!._id });
    if (!order) throw ApiError.notFound("Order not found");
    if (order.status === "paid") return res.json({ success: true, order, verified: true });

    if (order.payment.paymentIntentId && process.env.STRIPE_SECRET_KEY) {
      try {
        const { getStripe } = await import("../../services/stripe.service");
        const intent = await getStripe().paymentIntents.retrieve(order.payment.paymentIntentId);
        if (intent.status === "succeeded") {
          const charge = await getStripe()
            .charges.list({ payment_intent: intent.id, limit: 1 })
            .catch(() => null);
          const details = charge?.data?.[0]?.payment_method_details;
          order.status = "paid";
          order.payment.status = "paid";
          order.payment.paidAt = new Date();
          order.payment.transactionId = intent.id;
          order.payment.cardBrand = details?.card?.brand ?? "";
          order.payment.last4 = details?.card?.last4 ?? "";
          await order.save();
          // credit sales
          for (const item of order.items) {
            await Product.updateOne({ _id: item.product }, { $inc: { totalSales: item.quantity } });
          }
          return res.json({ success: true, order, verified: true });
        }
        if (intent.status === "requires_payment_method") {
          order.status = "failed";
          order.payment.status = "failed";
          await order.save();
        }
      } catch (error) {
        console.error("[payment] verify failed:", error);
      }
    }

    res.json({ success: true, order, verified: order.status === "paid" });
  })
);

/* ------------------------------------------------------------------ */
/* Downloads — private file storage, only for paid-order owners        */
/* ------------------------------------------------------------------ */

/** GET /api/orders/:id/download/:itemId */
orderRouter.get(
  "/:id/download/:itemId",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findById(req.params.id);
    if (!order) throw ApiError.notFound("Order not found");

    const isOwner = String(order.buyer) === String(req.user!._id);
    if (!isOwner && req.user!.role !== "admin") throw ApiError.forbidden("Not your order.");
    if (order.status !== "paid") throw ApiError.forbidden("Download available after successful payment.");

    const item = order.items.find((i) => String(i._id) === req.params.itemId);
    if (!item) throw ApiError.notFound("Item not found in this order.");

    const product = await Product.findById(item.product).select("fileKey fileName name");
    if (!product?.fileKey) throw ApiError.notFound("File not available.");

    const filePath = path.join(PRIVATE_DIR, product.fileKey);
    if (!fs.existsSync(filePath)) throw ApiError.notFound("File missing from storage.");

    res.download(filePath, product.fileName || `${product.name}.zip`);
  })
);

/** GET /api/orders/downloads/recent — buyer dashboard "recent downloads" */
orderRouter.get(
  "/downloads/recent",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const orders = await Order.find({ buyer: req.user!._id, status: "paid" })
      .sort({ "payment.paidAt": -1 })
      .limit(6)
      .lean();

    const downloads = orders.flatMap((order) =>
      order.items.map((item) => ({
        orderId: String(order._id),
        itemId: String(item._id),
        title: item.title,
        thumbnail: item.thumbnail,
        productId: String(item.product),
        purchasedAt: order.payment.paidAt ?? order.createdAt,
      }))
    );

    res.json({ success: true, downloads: downloads.slice(0, 6) });
  })
);

/* ------------------------------------------------------------------ */
/* Admin order management                                              */
/* ------------------------------------------------------------------ */

/** GET /api/admin/orders — search by order id / buyer email, filter by status */
orderRouter.get(
  "/admin/orders",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const filter: Record<string, unknown> = {};

    if (req.query.status && req.query.status !== "all") filter.status = req.query.status;
    const q = (req.query.q as string | undefined)?.trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const matchingBuyers = await User.find({ $or: [{ email: rx }, { name: rx }] })
        .select("_id")
        .limit(500);
      filter.$or = [
        { orderNumber: rx },
        { "payment.paymentIntentId": rx },
        { buyer: { $in: matchingBuyers.map((u) => u._id) } },
      ];
    }

    const [items, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("buyer", "name email")
        .lean(),
      Order.countDocuments(filter),
    ]);

    res.json({
      success: true,
      orders: items,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/admin/orders/:id */
orderRouter.get(
  "/admin/orders/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findById(req.params.id).populate("buyer", "name email image role").lean();
    if (!order) throw ApiError.notFound("Order not found");
    res.json({ success: true, order });
  })
);
