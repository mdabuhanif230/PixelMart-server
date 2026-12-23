import { Schema, model, Types } from "mongoose";

export type UserRole = "admin" | "seller" | "buyer";
export type NotificationType = "info" | "success" | "warning" | "order" | "application" | "product";

export interface IUserNotification {
  _id: Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  href: string;
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IUser {
  _id: Types.ObjectId;
  /** Better Auth field */
  name: string;
  /** Better Auth field */
  email: string;
  /** Better Auth field */
  image?: string;
  /** Better Auth field */
  emailVerified: boolean;
  /** Better Auth additional field — server-assigned only, never from client input */
  role: UserRole;
  /** Better Auth additional field — set by admins only */
  isBlocked: boolean;
  bio?: string;
  phone?: string;
  /** Embedded wishlist (optional feature) — product ids, no extra collection */
  wishlist: Types.ObjectId[];
  /** Embedded notifications avoid creating a separate marketplace collection. */
  notifications: IUserNotification[];
  createdAt: Date;
  updatedAt: Date;
}

const userNotificationSchema = new Schema<IUserNotification>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    type: {
      type: String,
      enum: ["info", "success", "warning", "order", "application", "product"],
      default: "info",
    },
    href: { type: String, default: "", maxlength: 300 },
    read: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    image: { type: String, default: "" },
    emailVerified: { type: Boolean, default: false },
    role: { type: String, enum: ["admin", "seller", "buyer"], default: "buyer" },
    isBlocked: { type: Boolean, default: false },
    bio: { type: String, default: "", maxlength: 500 },
    phone: { type: String, default: "", maxlength: 30 },
    wishlist: [{ type: Schema.Types.ObjectId, ref: "Product" }],
    notifications: { type: [userNotificationSchema], default: [] },
  },
  {
    // Better Auth (mongodb adapter) owns this collection's timestamps
    timestamps: true,
    collection: "user",
    strict: false,
  }
);

userSchema.index({ role: 1 });
userSchema.index({ createdAt: -1 });

export const User = model<IUser>("User", userSchema);
