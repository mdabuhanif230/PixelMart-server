import { Router, Request, Response } from "express";
import { env } from "../../config/env";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";
import { verifyAdmin } from "../../middleware/roles";
import { markOrderPaid, markOrderFailed } from "../../services/order.service";
import { getStripe, stripeConfigured } from "../../services/stripe.service";
import { Order } from "../../models/order.model";
import { User } from "../../models/user.model";
import { pagination } from "../../utils/query";

export const paymentRouter = Router();

/** POST /api/payments/webhook — Stripe events, raw body handled in app.ts */
export const stripeWebhookHandler = catchAsync(async (req: Request, res: Response) => {
  if (!stripeConfigured()) return res.status(200).json({ received: true, skipped: "stripe-not-configured" });

  const signature = req.headers["stripe-signature"];
  if (!signature || !env.stripeWebhookSecret) {
    return res.status(400).json({ success: false, message: "Missing webhook signature." });
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(req.body, signature as string, env.stripeWebhookSecret);
  } catch (error) {
    console.error("[stripe] Webhook signature verification failed:", error);
    return res.status(400).json({ success: false, message: "Invalid webhook signature." });
  }

  switch (event.type) {
    case "payment_intent.succeeded": {
      const intent = event.data.object as { id: string; metadata?: { orderId?: string } };
      const orderId = intent.metadata?.orderId;
      if (orderId) {
        await markOrderPaid(orderId, { transactionId: intent.id });
        console.log(`[stripe] Order paid via webhook: ${orderId}`);
      }
      break;
    }
    case "payment_intent.payment_failed": {
      const intent = event.data.object as { id: string; metadata?: { orderId?: string } };
      if (intent.metadata?.orderId) await markOrderFailed(intent.metadata.orderId);
      break;
    }
    default:
      break;
  }

  res.json({ received: true });
});

/** GET /api/payments/config — publishable key for the checkout form */
paymentRouter.get(
  "/config",
  catchAsync(async (_req: Request, res: Response) => {
    res.json({
      success: true,
      configured: stripeConfigured(),
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? "",
      currency: env.stripeCurrency,
    });
  })
);

/** GET /api/admin/payments — searchable, filterable payment audit log */
paymentRouter.get(
  "/admin/payments",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const filter: Record<string, unknown> = { "payment.paymentIntentId": { $ne: "" } };
    if (req.query.status && req.query.status !== "all") filter["payment.status"] = req.query.status;
    const q = (req.query.q as string | undefined)?.trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ "payment.paymentIntentId": rx }, { "payment.transactionId": rx }, { orderNumber: rx }];
    }

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .sort({ "payment.paidAt": -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("buyer", "name email")
        .select("orderNumber buyer items total currency status payment createdAt")
        .lean(),
      Order.countDocuments(filter),
    ]);

    res.json({
      success: true,
      payments: orders.map((o) => ({
        _id: String(o._id),
        transactionId: o.payment.paymentIntentId || o.payment.transactionId || "-",
        orderNumber: o.orderNumber,
        buyer: o.buyer,
        gateway: o.payment.gateway,
        amount: o.total,
        currency: o.currency,
        status: o.payment.status,
        orderStatus: o.status,
        cardBrand: o.payment.cardBrand,
        last4: o.payment.last4,
        validatedAt: o.payment.paidAt ?? null,
        createdAt: o.createdAt,
        itemCount: o.items.length,
      })),
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/payments/:transactionId — gateway validation detail for support */
paymentRouter.get(
  "/:transactionId",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({
      $or: [{ "payment.paymentIntentId": req.params.transactionId }, { "payment.transactionId": req.params.transactionId }],
    })
      .populate("buyer", "name email")
      .lean();

    if (!order) return res.status(404).json({ success: false, message: "Transaction not found." });

    let gatewayDetail: unknown = null;
    if (stripeConfigured() && order.payment.paymentIntentId) {
      try {
        const intent = await getStripe().paymentIntents.retrieve(order.payment.paymentIntentId);
        gatewayDetail = {
          id: intent.id,
          status: intent.status,
          amount: intent.amount,
          currency: intent.currency,
          created: intent.created,
          receipt_email: intent.receipt_email,
        };
      } catch (error) {
        gatewayDetail = { error: String(error) };
      }
    }

    res.json({ success: true, payment: { order, gatewayDetail } });
  })
);
