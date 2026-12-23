import mongoose, { Types } from "mongoose";
import { IUserNotification, NotificationType, User } from "../models/user.model";

const LEGACY_COLLECTION = "notifications";
const notificationTypes = new Set<NotificationType>([
  "info",
  "success",
  "warning",
  "order",
  "application",
  "product",
]);

interface LegacyNotification {
  _id: Types.ObjectId;
  recipient: Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  href: string;
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationMigrationOptions {
  apply: boolean;
  dropLegacy: boolean;
  backendUpdated: boolean;
}

function toEmbeddedNotification(document: LegacyNotification): IUserNotification {
  if (
    !Types.ObjectId.isValid(document._id) ||
    !Types.ObjectId.isValid(document.recipient) ||
    typeof document.title !== "string" ||
    typeof document.message !== "string" ||
    !notificationTypes.has(document.type) ||
    (document.href !== undefined && typeof document.href !== "string") ||
    typeof document.read !== "boolean" ||
    !(document.createdAt instanceof Date) ||
    !(document.updatedAt instanceof Date)
  ) {
    throw new Error(`Legacy notification ${String(document._id)} has invalid fields; nothing was dropped.`);
  }

  return {
    _id: document._id,
    title: document.title,
    message: document.message,
    type: document.type,
    href: document.href ?? "",
    read: document.read,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

export async function migrateLegacyNotifications(
  db: mongoose.mongo.Db,
  options: NotificationMigrationOptions
) {
  if (options.dropLegacy && (!options.apply || !options.backendUpdated)) {
    throw new Error("Dropping the legacy collection requires apply and backendUpdated.");
  }

  const hasLegacyCollection = await db.listCollections({ name: LEGACY_COLLECTION }).hasNext();
  if (!hasLegacyCollection) {
    console.log("[notification-migration] legacy collection is absent; nothing to migrate.");
    return;
  }

  const legacyCollection = db.collection<LegacyNotification>(LEGACY_COLLECTION);
  const userCollection = db.collection("user");
  const legacyDocuments = await legacyCollection.find({}).sort({ createdAt: 1, _id: 1 }).toArray();
  const records = legacyDocuments.map((document) => ({
    recipient: document.recipient,
    notification: toEmbeddedNotification(document),
  }));
  const recipientIds = [...new Map(records.map(({ recipient }) => [String(recipient), recipient])).values()];
  const existingUsers = await userCollection
    .find({ _id: { $in: recipientIds } }, { projection: { _id: 1 } })
    .toArray();
  const existingUserIds = new Set(existingUsers.map((user) => String(user._id)));
  const missingRecipients = recipientIds.filter((id) => !existingUserIds.has(String(id)));
  if (missingRecipients.length) {
    throw new Error(
      `${missingRecipients.length} notification recipient(s) have no user record; nothing was dropped.`
    );
  }

  const ids = records.map(({ notification }) => notification._id);
  const currentEmbeddings = ids.length
    ? await userCollection
        .find({ "notifications._id": { $in: ids } }, { projection: { _id: 1, "notifications._id": 1 } })
        .toArray()
    : [];
  const ownersByNotificationId = new Map<string, string>();
  for (const user of currentEmbeddings) {
    for (const notification of user.notifications ?? []) {
      const notificationId = String(notification._id);
      const previousOwner = ownersByNotificationId.get(notificationId);
      if (previousOwner && previousOwner !== String(user._id)) {
        throw new Error(`Notification ${notificationId} is embedded in multiple users; nothing was dropped.`);
      }
      ownersByNotificationId.set(notificationId, String(user._id));
    }
  }
  for (const record of records) {
    const currentOwner = ownersByNotificationId.get(String(record.notification._id));
    if (currentOwner && currentOwner !== String(record.recipient)) {
      throw new Error(`Notification ${String(record.notification._id)} has a different owner; nothing was dropped.`);
    }
  }

  console.log(`[notification-migration] legacy records=${records.length}`);
  if (!options.apply) {
    console.log("[notification-migration] dry run only; pass --apply to migrate.");
    return;
  }

  if (records.length) {
    await User.bulkWrite(
      records.map(({ recipient, notification }) => ({
        updateOne: {
          filter: { _id: recipient, "notifications._id": { $ne: notification._id } },
          update: { $push: { notifications: notification } },
        },
      })),
      { ordered: true }
    );
  }

  const verifiedEmbeddings = ids.length
    ? await userCollection
        .find({ "notifications._id": { $in: ids } }, { projection: { _id: 1, "notifications._id": 1 } })
        .toArray()
    : [];
  const verifiedOwners = new Map<string, string>();
  for (const user of verifiedEmbeddings) {
    for (const notification of user.notifications ?? []) {
      verifiedOwners.set(String(notification._id), String(user._id));
    }
  }
  const missing = records.filter(
    ({ recipient, notification }) => verifiedOwners.get(String(notification._id)) !== String(recipient)
  );
  if (missing.length) {
    throw new Error(`${missing.length} notification(s) failed verification; the legacy collection was retained.`);
  }

  console.log(`[notification-migration] verified records=${records.length}`);
  if (options.dropLegacy) {
    await legacyCollection.drop();
    console.log("[notification-migration] legacy collection dropped after successful verification.");
  } else {
    console.log("[notification-migration] legacy collection retained; pass --drop-legacy after backend rollout.");
  }
}

