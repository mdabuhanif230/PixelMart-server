import { Schema, model, Types } from "mongoose";

export interface IReview {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  reviewer: Types.ObjectId;
  rating: number;
  comment: string;
  /** denormalized for list rendering */
  reviewerName: string;
  productName: string;
  isRemoved: boolean;
  removalReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reviewSchema = new Schema<IReview>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    reviewer: { type: Schema.Types.ObjectId, ref: "User", required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, required: true, trim: true, maxlength: 1000 },
    reviewerName: { type: String, default: "" },
    productName: { type: String, default: "" },
    isRemoved: { type: Boolean, default: false },
    removalReason: { type: String, default: "" },
  },
  { timestamps: true }
);

// one review per buyer per product
reviewSchema.index({ product: 1, reviewer: 1 }, { unique: true });
reviewSchema.index({ product: 1, isRemoved: 1, createdAt: -1 });
reviewSchema.index({ reviewer: 1, createdAt: -1 });

export const Review = model<IReview>("Review", reviewSchema);
