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
