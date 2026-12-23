import { beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { Product } from "../src/models/product.model";
import { User } from "../src/models/user.model";
import { Category } from "../src/models/category.model";
import { Order } from "../src/models/order.model";
import { createCheckoutSession, markOrderPaid, PLATFORM_COMMISSION_RATE } from "../src/services/order.service";

let sellerId = "";
let buyerId = "";
let productId = "";

beforeEach(async () => {
  await Promise.all([
    Order.deleteMany({}),
    Product.deleteMany({}),
    User.deleteMany({}),
    Category.deleteMany({}),
  ]);

  const seller = await User.create({ name: "Seller", email: "seller@test.dev", role: "seller" });
  const buyer = await User.create({ name: "Buyer", email: "buyer@test.dev", role: "buyer" });
  const category = await Category.create({ name: "UI Kits", slug: "ui-kits" });
  const product = await Product.create({
    name: "Test UI Kit",
    seller: seller._id,
    category: category._id,
    categoryName: category.name,
    shortDescription: "A test kit",
    description: "A test kit with full description",
    thumbnail: "https://example.test/thumb.png",
    fileKey: "demo-test.txt",
    fileName: "test.zip",
    fileType: "ZIP",
    price: 100,
    discountPrice: 80,
    status: "approved",
    sellerName: seller.name,
  });

  sellerId = String(seller._id);
  buyerId = String(buyer._id);
  productId = String(product._id);
});

describe("checkout & commission math", () => {
  it("frozen prices come from the DB, not client input", async () => {
    const { order } = await createCheckoutSession(buyerId, [{ productId, quantity: 2 }]);
    expect(order.items[0]).toMatchObject({ price: 100, discountPrice: 80, quantity: 2, gross: 160 });
    expect(order.total).toBe(160);
    expect(order.subtotal).toBe(200);
    expect(order.discount).toBe(40);
  });

  it("splits 10% platform / 90% seller", async () => {
    const { order } = await createCheckoutSession(buyerId, [{ productId, quantity: 1 }]);
    const item = order.items[0];
    expect(PLATFORM_COMMISSION_RATE).toBe(0.1);
    expect(item.commission).toBe(8);
    expect(item.net).toBe(72);
  });

  it("rejects an empty cart", async () => {
    await expect(createCheckoutSession(buyerId, [])).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects buying your own product", async () => {
    await expect(createCheckoutSession(sellerId, [{ productId }])).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringContaining("own product"),
    });
  });

  it("rejects unavailable products", async () => {
    await Product.updateOne({ _id: productId }, { status: "pending" });
    await expect(createCheckoutSession(buyerId, [{ productId }])).rejects.toMatchObject({ statusCode: 400 });
  });

  it("marks an order paid exactly once (idempotent)", async () => {
    const { order } = await createCheckoutSession(buyerId, [{ productId }]);
    const first = await markOrderPaid(String(order._id), { paymentIntentId: "pi_test_1" });
    expect(first?.status).toBe("paid");

    // Replaying the webhook must not overwrite payment info or credit sales twice.
    const again = await markOrderPaid(String(order._id), { paymentIntentId: "pi_replayed" });
    expect(again?.status).toBe("paid");
    expect(again?.payment.paymentIntentId).toBe("pi_test_1");

    const product = await Product.findById(productId);
    expect(product?.totalSales).toBe(1);
    expect(mongoose.isValidObjectId(String(order._id))).toBe(true);
    const buyer = await User.findById(buyerId);
    const seller = await User.findById(sellerId);
    expect(buyer?.notifications).toHaveLength(1);
    expect(seller?.notifications).toHaveLength(1);
  });
});
