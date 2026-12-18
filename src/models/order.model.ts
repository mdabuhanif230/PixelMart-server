import { Schema, model, Types } from "mongoose";

export type OrderStatus = "pending" | "paid" | "failed" | "cancelled";
export type PaymentStatus = "unpaid" | "paid" | "failed" | "refunded";

export interface IOrderItem {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  seller: Types.ObjectId;
  title: string;
  thumbnail: string;
  price: number;
  discountPrice: number;
  quantity: number;
  /** gross = effective price * qty, commission = 10%, net = 90% */
  gross: number;
  commission: number;
  net: number;
}

export interface IOrder {
  _id: Types.ObjectId;
  buyer: Types.ObjectId;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  couponCode?: string;
  total: number;
  currency: string;
  status: OrderStatus;
  payment: {
    gateway: "stripe";
    paymentIntentId?: string;
    transactionId?: string;
    status: PaymentStatus;
    paidAt?: Date;
    cardBrand?: string;
    last4?: string;
  };
  orderNumber: string;
  createdAt: Date;
  updatedAt: Date;
}

const orderItemSchema = new Schema<IOrderItem>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    seller: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true },
    thumbnail: { type: String, default: "" },
    price: { type: Number, required: true, min: 0 },
    discountPrice: { type: Number, min: 0, default: null },
    quantity: { type: Number, default: 1, min: 1 },
    gross: { type: Number, required: true, min: 0 },
    commission: { type: Number, required: true, min: 0 },
    net: { type: Number, required: true, min: 0 },
  },
  { timestamps: false }
);

const orderSchema = new Schema<IOrder>(
  {
    buyer: { type: Schema.Types.ObjectId, ref: "User", required: true },
    items: { type: [orderItemSchema], validate: (v: IOrderItem[]) => v.length > 0 } as never,
    subtotal: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    couponCode: { type: String, default: null },
    total: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "usd" },
    status: { type: String, enum: ["pending", "paid", "failed", "cancelled"], default: "pending" },
    payment: {
      gateway: { type: String, enum: ["stripe"], default: "stripe" },
      paymentIntentId: { type: String, default: "" },
      transactionId: { type: String, default: "" },
      status: { type: String, enum: ["unpaid", "paid", "failed", "refunded"], default: "unpaid" },
      paidAt: { type: Date, default: null },
      cardBrand: { type: String, default: "" },
      last4: { type: String, default: "" },
    },
    orderNumber: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

// ---- Challenge 3: indexes for dashboards & lookups ----
orderSchema.index({ buyer: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ "payment.paymentIntentId": 1 });
orderSchema.index({ "items.seller": 1, status: 1, createdAt: -1 });
orderSchema.index({ orderNumber: 1 });

export const Order = model<IOrder>("Order", orderSchema);
