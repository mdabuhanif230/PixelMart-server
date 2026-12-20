import { Schema, model, Types } from "mongoose";

export type ApplicationStatus = "pending" | "approved" | "rejected";

export interface ISellerApplication {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  storeName: string;
  storeDescription: string;
  contactPhone: string;
  website?: string;
  status: ApplicationStatus;
  reviewNote?: string;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const sellerApplicationSchema = new Schema<ISellerApplication>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    storeName: { type: String, required: true, trim: true, maxlength: 120 },
    storeDescription: { type: String, required: true, trim: true, maxlength: 1000 },
    contactPhone: { type: String, default: "", maxlength: 30 },
    website: { type: String, default: "", maxlength: 300 },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    reviewNote: { type: String, default: "" },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

sellerApplicationSchema.index({ status: 1, createdAt: -1 });

export const SellerApplication = model<ISellerApplication>(
  "SellerApplication",
  sellerApplicationSchema
);
