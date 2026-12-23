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
