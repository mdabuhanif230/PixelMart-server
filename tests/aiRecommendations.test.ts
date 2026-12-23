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
