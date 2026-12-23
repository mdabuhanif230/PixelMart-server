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
