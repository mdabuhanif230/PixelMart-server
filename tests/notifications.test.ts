import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import mongoose, { Types } from "mongoose";
import { createApp } from "../src/app";
import { signToken } from "../src/middleware/verifyToken";
import { User } from "../src/models/user.model";
import { addNotifications } from "../src/modules/notification/notification.service";
import { migrateLegacyNotifications } from "../src/services/notification-migration.service";

const app = createApp();
let buyerToken = "";
let buyerId = "";

beforeEach(async () => {
  await User.deleteMany({});
  if (await mongoose.connection.db!.listCollections({ name: "notifications" }).hasNext()) {
    await mongoose.connection.dropCollection("notifications");
  }
  const buyer = await User.create({ name: "Buyer", email: "buyer@test.dev", role: "buyer" });
  buyerId = String(buyer._id);
  buyerToken = signToken({ sub: buyerId, email: buyer.email, role: buyer.role, name: buyer.name });
});
