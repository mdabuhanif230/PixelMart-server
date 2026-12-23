import { Product } from "../models/product.model";
import { Order, IOrder } from "../models/order.model";
import { ApiError } from "../utils/ApiError";
import { formatMoney } from "../utils/query";
import { getStripe, stripeConfigured } from "./stripe.service";
import { addNotifications } from "../modules/notification/notification.service";

export const PLATFORM_COMMISSION_RATE = 0.1; // 10% platform commission, 90% seller net

export function generateOrderNumber() {
  return `PM-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

export interface CheckoutItemInput {
  productId: string;
  quantity?: number;
}

/**
 * Creates a pending order + Stripe PaymentIntent in one step.
 * Prices are frozen from the database — the client never sends amounts.
 */
export async function createCheckoutSession(buyerId: string, inputs: CheckoutItemInput[]) {
  if (!inputs.length) throw ApiError.badRequest("Your cart is empty.");
  if (inputs.length > 20) throw ApiError.badRequest("Too many items in one order.");

  const productIds = inputs.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: productIds }, status: "approved" }).lean();
  if (products.length !== new Set(productIds).size) {
    throw ApiError.badRequest("One or more products in your cart are no longer available.");
  }

  const items = inputs.map((input) => {
    const product = products.find((p) => String(p._id) === input.productId)!;
    if (String(product.seller) === buyerId) {
      throw ApiError.badRequest(`You cannot purchase your own product: ${product.name}`);
    }
    const effective = product.discountPrice && product.discountPrice > 0 ? product.discountPrice : product.price;
    const quantity = Math.max(1, Math.min(5, Number(input.quantity ?? 1)));
    const gross = formatMoney(effective * quantity);
    const commission = formatMoney(gross * PLATFORM_COMMISSION_RATE);
    return {
      product: product._id,
      seller: product.seller,
      title: product.name,
      thumbnail: product.thumbnail,
      price: product.price,
      discountPrice: product.discountPrice ?? null,
      quantity,
      gross,
      commission,
      net: formatMoney(gross - commission),
    };
  });

  const subtotal = formatMoney(items.reduce((sum, i) => sum + i.price * i.quantity, 0));
  const total = formatMoney(items.reduce((sum, i) => sum + i.gross, 0));
  const discount = formatMoney(Math.max(0, subtotal - total));

  const order = await Order.create({
    buyer: buyerId,
    items,
    subtotal,
    discount,
    total,
    currency: envCurrency(),
    status: "pending",
    orderNumber: generateOrderNumber(),
    payment: { gateway: "stripe", status: "unpaid" },
  });

  let clientSecret = "";
  if (stripeConfigured()) {
    const stripe = getStripe();
    const intent = await stripe.paymentIntents.create({
      amount: Math.round(total * 100),
      currency: envCurrency(),
      automatic_payment_methods: { enabled: true },
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber },
    });
    order.payment.paymentIntentId = intent.id;
    await order.save();
    clientSecret = intent.client_secret ?? "";
  }

  return { order, clientSecret };
}

function envCurrency() {
  return (process.env.STRIPE_CURRENCY ?? "usd").toLowerCase();
}

/** Flip an order to `paid` exactly once and credit sales to its products/sellers. */
export async function markOrderPaid(orderId: string, info: Partial<IOrder["payment"]> = {}) {
  const order = await Order.findById(orderId);
  if (!order) return null;
  if (order.status === "paid") return order;

  order.status = "paid";
  order.payment.status = "paid";
  order.payment.paidAt = new Date();
  Object.assign(order.payment, info);
  await order.save();

  await Promise.all(
    order.items.map((item) =>
      Product.updateOne({ _id: item.product }, { $inc: { totalSales: item.quantity } })
    )
  );

  await addNotifications([{
    recipient: order.buyer,
    title: "Payment confirmed",
    message: `Order ${order.orderNumber} is paid. Your downloads are now available.`,
    type: "order",
    href: `/dashboard/buyer/purchases`,
  }]);

  const sellerIds = [...new Set(order.items.map((item) => String(item.seller)))];
  const sellerNotifications = sellerIds.map((sellerId) => ({
    recipient: sellerId,
    title: "A product just sold",
    message: `One of your products was included in paid order ${order.orderNumber}.`,
    type: "order" as const,
    href: "/dashboard/seller/sales",
  }));
  if (sellerNotifications.length) await addNotifications(sellerNotifications);

  return order;
}

export async function markOrderFailed(orderId: string) {
  const order = await Order.findById(orderId);
  if (!order || order.status === "paid") return order;
  order.status = "failed";
  order.payment.status = "failed";
  await order.save();
  await addNotifications([{
    recipient: order.buyer,
    title: "Payment needs attention",
    message: `Payment for order ${order.orderNumber} was not completed. Please try again.`,
    type: "warning",
    href: "/checkout",
  }]);
  return order;
}
