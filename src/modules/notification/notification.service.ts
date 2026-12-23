import { Types } from "mongoose";
import { IUserNotification, User } from "../../models/user.model";

export type NotificationInput = Pick<IUserNotification, "title" | "message" | "type" | "href"> & {
  recipient: Types.ObjectId | string;
};

export async function addNotifications(inputs: NotificationInput[]) {
  const notificationsByRecipient = new Map<string, IUserNotification[]>();
  const now = new Date();

  for (const input of inputs) {
    const recipientId = String(input.recipient);
    const notifications = notificationsByRecipient.get(recipientId) ?? [];
    notifications.push({
      _id: new Types.ObjectId(),
      title: input.title,
      message: input.message,
      type: input.type,
      href: input.href,
      read: false,
      createdAt: now,
      updatedAt: now,
    });
    notificationsByRecipient.set(recipientId, notifications);
  }

  if (!notificationsByRecipient.size) return;

  await User.bulkWrite(
    [...notificationsByRecipient].map(([recipientId, notifications]) => ({
      updateOne: {
        filter: { _id: new Types.ObjectId(recipientId) },
        update: { $push: { notifications: { $each: notifications } } },
      },
    }))
  );
}

