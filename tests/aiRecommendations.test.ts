import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Types } from "mongoose";
import { createApp } from "../src/app";
import { Order } from "../src/models/order.model";
import { Product } from "../src/models/product.model";
import { User } from "../src/models/user.model";
import { signToken } from "../src/middleware/verifyToken";

const app = createApp();

beforeEach(async () => {
  await Promise.all([Order.deleteMany({}), Product.deleteMany({}), User.deleteMany({})]);
});

async function createProduct(
  sellerId: Types.ObjectId,
  values: { name: string; categoryName: string; tags?: string[]; totalSales?: number }
) {
  return Product.create({
    ...values,
    seller: sellerId,
    category: new Types.ObjectId(),
    shortDescription: values.name,
    description: values.name,
    thumbnail: `https://example.test/${encodeURIComponent(values.name)}.png`,
    fileKey: `${values.name}.zip`,
    fileName: `${values.name}.zip`,
    fileType: "ZIP",
    price: 10,
    status: "approved",
  });
}

describe("GET /api/ai/for-you", () => {
  it("serves popular approved products to guests", async () => {
    const seller = await User.create({ name: "Seller", email: "seller@test.dev", role: "seller" });
    await createProduct(seller._id, { name: "Popular", categoryName: "UI Kits", totalSales: 20 });
    await createProduct(seller._id, { name: "Pending", categoryName: "UI Kits" }).then((product) =>
      Product.updateOne({ _id: product._id }, { status: "pending" })
    );

    const response = await request(app).get("/api/ai/for-you");

    expect(response.status).toBe(200);
    expect(response.body.source).toBe("popular");
    expect(response.body.products.map((product: { name: string }) => product.name)).toEqual(["Popular"]);
  });

  it("ranks by wishlist and purchase interests while excluding saved and purchased products", async () => {
    const seller = await User.create({ name: "Seller", email: "seller@test.dev", role: "seller" });
    const buyer = await User.create({ name: "Buyer", email: "buyer@test.dev", role: "buyer" });
    const saved = await createProduct(seller._id, {
      name: "Saved dashboard kit",
      categoryName: "UI Kits",
      tags: ["dashboard"],
    });
    const purchased = await createProduct(seller._id, {
      name: "Purchased dashboard kit",
      categoryName: "UI Kits",
      tags: ["dashboard"],
    });
    const match = await createProduct(seller._id, {
      name: "Fresh dashboard kit",
      categoryName: "UI Kits",
      tags: ["dashboard"],
    });
    await createProduct(seller._id, {
      name: "Popular font pack",
      categoryName: "Fonts",
      tags: ["typography"],
      totalSales: 1000,
    });
    buyer.wishlist.push(saved._id);
    await buyer.save();
    await Order.create({
      buyer: buyer._id,
      items: [{
        product: purchased._id,
        seller: seller._id,
        title: purchased.name,
        thumbnail: purchased.thumbnail,
        price: purchased.price,
        discountPrice: purchased.price,
        quantity: 1,
        gross: purchased.price,
