import { Schema, model, Types } from "mongoose";

export type ProductStatus = "pending" | "approved" | "rejected" | "archived";

export interface IProduct {
  _id: Types.ObjectId;
  name: string;
  seller: Types.ObjectId;
  category: Types.ObjectId;
  shortDescription: string;
  description: string;
  thumbnail: string;
  previews: string[];
  /** Private storage key — file is never served statically, only via download endpoint */
  fileKey: string;
  fileName: string;
  price: number;
  discountPrice?: number;
  tags: string[];
  fileType: string;
  fileSize: string;
  status: ProductStatus;
  rejectionReason?: string;
  totalSales: number;
  /** denormalized on every review write so filter/sort by rating stays a plain indexed query */
  ratingAvg: number;
  ratingCount: number;
  /** cached denormalized seller name for fast search/sort */
  sellerName: string;
  categoryName: string;
  createdAt: Date;
  updatedAt: Date;
}

const productSchema = new Schema<IProduct>(
  {
    name: { type: String, required: true, trim: true },
    seller: { type: Schema.Types.ObjectId, ref: "User", required: true },
    category: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    shortDescription: { type: String, required: true, maxlength: 300 },
    description: { type: String, required: true },
    thumbnail: { type: String, required: true },
    previews: { type: [String], default: [] },
    fileKey: { type: String, required: true },
    fileName: { type: String, default: "" },
    price: { type: Number, required: true, min: 0 },
    discountPrice: { type: Number, min: 0, default: null },
    tags: { type: [String], default: [] },
    fileType: { type: String, required: true },
    fileSize: { type: String, default: "" },
    status: { type: String, enum: ["pending", "approved", "rejected", "archived"], default: "pending" },
    rejectionReason: { type: String, default: "" },
    totalSales: { type: Number, default: 0 },
    ratingAvg: { type: Number, default: 0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
    sellerName: { type: String, default: "" },
    categoryName: { type: String, default: "" },
  },
  { timestamps: true }
);

// ---- Frequently queried fields / Challenge 3: indexes ----
productSchema.index({ status: 1, createdAt: -1 });
productSchema.index({ status: 1, category: 1, price: 1 });
productSchema.index({ status: 1, totalSales: -1 });
productSchema.index({ status: 1, ratingAvg: -1 });
productSchema.index({ seller: 1, status: 1 });
productSchema.index({ name: 1 });
productSchema.index({ tags: 1 });
productSchema.index({ fileType: 1 });
productSchema.index(
  { name: "text", description: "text", tags: "text", sellerName: "text" },
  { weights: { name: 5, tags: 3, sellerName: 2, description: 1 }, name: "ProductTextSearch" }
);

export const Product = model<IProduct>("Product", productSchema);
