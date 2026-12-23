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

describe("embedded notifications", () => {
  it("returns the newest 30 notifications and counts unread items across the full list", async () => {
    for (let index = 0; index < 31; index += 1) {
      await addNotifications([{
        recipient: buyerId,
        title: `Notification ${index}`,
        message: "Test message",
        type: "info",
        href: "",
      }]);
      if (index === 0) {
        await User.updateOne({ _id: buyerId }, { $set: { "notifications.0.read": true } });
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }

    const response = await request(app)
      .get("/api/notifications")
      .set("Authorization", `Bearer ${buyerToken}`);

    expect(response.status).toBe(200);
    expect(response.body.notifications).toHaveLength(30);
    expect(response.body.notifications[0].title).toBe("Notification 30");
    expect(response.body.unreadCount).toBe(30);
    expect(response.body.notifications[0].recipient).toBe(buyerId);
  });

  it("marks one notification read only for its owner", async () => {
    await addNotifications([{
      recipient: buyerId,
      title: "Mine",
      message: "My notification",
      type: "info",
      href: "",
    }]);
    const buyer = await User.findById(buyerId);
    const [notification] = buyer!.notifications;
    const other = await User.create({
      name: "Other buyer",
      email: "other@test.dev",
      role: "buyer",
      notifications: [{
        title: "Private",
        message: "Other user's notification",
        type: "info",
        href: "",
      }],
    });

    const ownResponse = await request(app)
      .patch(`/api/notifications/${notification._id}/read`)
      .set("Authorization", `Bearer ${buyerToken}`);
    const otherNotificationId = String(other.notifications[0]._id);
    const otherResponse = await request(app)
      .patch(`/api/notifications/${otherNotificationId}/read`)
      .set("Authorization", `Bearer ${buyerToken}`);

    expect(ownResponse.status).toBe(200);
    expect(ownResponse.body.notification.read).toBe(true);
    expect(ownResponse.body.notification.recipient).toBe(buyerId);
    expect(otherResponse.status).toBe(404);
  });

  it("marks every unread notification read", async () => {
    await User.updateOne(
      { _id: buyerId },
      {
        $push: {
          notifications: {
            title: "Unread",
            message: "Test message",
            type: "info",
            href: "",
            read: false,
          },
        },
      }
    );

    const response = await request(app)
      .patch("/api/notifications/read-all")
      .set("Authorization", `Bearer ${buyerToken}`);
    const updatedBuyer = await User.findById(buyerId);

    expect(response.status).toBe(200);
    expect(response.body.unreadCount).toBe(0);
    expect(updatedBuyer?.notifications.every((notification) => notification.read)).toBe(true);
  });

  it("migrates legacy notifications idempotently and drops only after verification", async () => {
    const createdAt = new Date("2025-01-01T00:00:00.000Z");
    const notificationId = new Types.ObjectId();
    await mongoose.connection.collection("notifications").insertOne({
      _id: notificationId,
      recipient: new Types.ObjectId(buyerId),
      title: "Legacy notification",
      message: "Preserve this message",
      type: "order",
      href: "/dashboard/buyer/purchases",
      read: false,
      createdAt,
      updatedAt: createdAt,
    });

    const db = mongoose.connection.db!;
    await migrateLegacyNotifications(db, { apply: true, dropLegacy: false, backendUpdated: false });
    await migrateLegacyNotifications(db, { apply: true, dropLegacy: false, backendUpdated: false });

    let buyer = await User.findById(buyerId);
    expect(buyer?.notifications).toHaveLength(1);
    expect(buyer?.notifications[0]).toMatchObject({
      _id: notificationId,
      title: "Legacy notification",
      message: "Preserve this message",
      read: false,
      createdAt,
    });
    expect(await db.listCollections({ name: "notifications" }).hasNext()).toBe(true);

    await migrateLegacyNotifications(db, { apply: true, dropLegacy: true, backendUpdated: true });
    buyer = await User.findById(buyerId);
    expect(buyer?.notifications).toHaveLength(1);
    expect(await db.listCollections({ name: "notifications" }).hasNext()).toBe(false);
  });

  it("retains the legacy collection when a recipient cannot be verified", async () => {
    await mongoose.connection.collection("notifications").insertOne({
      _id: new Types.ObjectId(),
      recipient: new Types.ObjectId(),
      title: "Orphan notification",
      message: "Must not be dropped",
      type: "info",
      href: "",
      read: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      migrateLegacyNotifications(mongoose.connection.db!, {
        apply: true,
        dropLegacy: true,
        backendUpdated: true,
      })
    ).rejects.toThrow(/no user record/);
    expect(await mongoose.connection.db!.listCollections({ name: "notifications" }).hasNext()).toBe(true);
  });
});

