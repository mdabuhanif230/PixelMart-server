import { Router, Request, Response } from "express";
import { Types } from "mongoose";
import { Order } from "../../models/order.model";
import { Product } from "../../models/product.model";
import { Review } from "../../models/review.model";
import { User } from "../../models/user.model";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifyBuyer, verifySeller } from "../../middleware/roles";

export const statsRouter = Router();

const monthKey = { $dateToString: { format: "%Y-%m", date: "$createdAt" } };
const lastSixMonths = () => {
  const keys: string[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
};

const fillMonths = (keys: string[], rows: Array<{ _id: string; [k: string]: unknown }>, fields: string[]) => {
  const map = new Map(rows.map((r) => [r._id, r]));
  return keys.map((key) => {
    const row = map.get(key);
    const out: Record<string, unknown> = { month: key };
    for (const f of fields) out[f] = row ? row[f] : 0;
    return out;
  });
};

/* ------------------------------------------------------------------ */
/* Buyer dashboard — /dashboard/buyer                                  */
/* ------------------------------------------------------------------ */
statsRouter.get(
  "/buyer",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const buyerId = new Types.ObjectId(String(req.user!._id));

    const [overview, recentOrders, reviewCount, downloadCount] = await Promise.all([
      Order.aggregate([
        { $match: { buyer: buyerId, status: "paid" } },
        {
          $group: {
            _id: null,
            totalPurchases: { $sum: 1 },
            totalSpent: { $sum: "$total" },
            totalItems: { $sum: { $sum: "$items.quantity" } },
          },
        },
      ]),
      Order.find({ buyer: buyerId }).sort({ createdAt: -1 }).limit(5).lean(),
      Review.countDocuments({ reviewer: buyerId }),
      Order.aggregate([
        { $match: { buyer: buyerId, status: "paid" } },
        { $unwind: "$items" },
        { $count: "downloadable" },
      ]),
    ]);

    res.json({
      success: true,
      stats: {
        totalPurchases: overview[0]?.totalPurchases ?? 0,
        totalSpent: overview[0]?.totalSpent ?? 0,
        totalItems: overview[0]?.totalItems ?? 0,
        downloadableProducts: downloadCount[0]?.downloadable ?? 0,
        totalReviews: reviewCount,
      },
      recentPurchases: recentOrders,
    });
  })
);

/* ------------------------------------------------------------------ */
/* Seller dashboard — /dashboard/seller                                */
/* ------------------------------------------------------------------ */
statsRouter.get(
  "/seller",
  verifyToken,
  verifySeller,
  catchAsync(async (req: Request, res: Response) => {
    const sellerId = new Types.ObjectId(String(req.user!._id));

    const [productStats, sales, monthly, bestSellers, ratingAgg] = await Promise.all([
      Product.aggregate([
        { $match: { seller: sellerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),

      // per-order sales lines belonging to this seller (paid only)
      Order.aggregate([
        { $match: { status: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.seller": sellerId } },
        {
          $group: {
            _id: null,
            gross: { $sum: "$items.gross" },
            commission: { $sum: "$items.commission" },
            net: { $sum: "$items.net" },
            orders: { $sum: 1 },
          },
        },
      ]),

      // monthly gross/net for the last 6 months — aggregation, not client math
      Order.aggregate([
        { $match: { status: "paid", "items.seller": sellerId, createdAt: { $gte: new Date(Date.now() - 180 * 864e5) } } },
        { $unwind: "$items" },
        { $match: { "items.seller": sellerId } },
        { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, gross: { $sum: "$items.gross" }, net: { $sum: "$items.net" }, orders: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),

      Product.find({ seller: sellerId, status: "approved", totalSales: { $gt: 0 } })
        .sort({ totalSales: -1 })
        .limit(5)
        .select("name thumbnail totalSales price discountPrice ratingAvg")
        .lean(),

      Product.aggregate([
        { $match: { seller: sellerId, ratingCount: { $gt: 0 } } },
        { $group: { _id: null, avgRating: { $avg: "$ratingAvg" }, rated: { $sum: "$ratingCount" } } },
      ]),
    ]);

    const byStatus: Record<string, number> = { pending: 0, approved: 0, rejected: 0, archived: 0 };
    productStats.forEach((row) => (byStatus[row._id] = row.count));

    res.json({
      success: true,
      stats: {
        totalProducts: Object.values(byStatus).reduce((a, b) => a + b, 0),
        approvedProducts: byStatus.approved,
        pendingProducts: byStatus.pending,
        rejectedProducts: byStatus.rejected,
        totalSales: sales[0]?.orders ?? 0,
        grossSales: sales[0]?.gross ?? 0,
        estimatedEarnings: sales[0]?.net ?? 0,
        commission: sales[0]?.commission ?? 0,
        averageRating: Math.round((ratingAgg[0]?.avgRating ?? 0) * 10) / 10,
        ratedProducts: ratingAgg[0]?.rated ?? 0,
      },
      monthly: fillMonths(lastSixMonths(), monthly, ["gross", "net", "orders"]),
      bestSellers,
    });
  })
);

/* ------------------------------------------------------------------ */
/* Admin dashboard — /dashboard/admin                                  */
/* ------------------------------------------------------------------ */
statsRouter.get(
  "/admin",
  verifyToken,
  verifyAdmin,
  catchAsync(async (_req: Request, res: Response) => {
    const [roleCounts, productCounts, revenue, monthlyRevenue, registrations, categoryDist, appCounts] =
      await Promise.all([
        User.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]),
        Product.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
        Order.aggregate([
          { $match: { status: "paid" } },
          { $group: { _id: null, revenue: { $sum: "$total" }, orders: { $sum: 1 }, commission: { $sum: { $sum: "$items.commission" } } } },
        ]),
        Order.aggregate([
          { $match: { status: "paid", createdAt: { $gte: new Date(Date.now() - 180 * 864e5) } } },
          { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, revenue: { $sum: "$total" }, orders: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ]),
        User.aggregate([
          { $match: { createdAt: { $gte: new Date(Date.now() - 180 * 864e5) } } },
          { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ]),
        Product.aggregate([
          { $match: { status: "approved" } },
          { $group: { _id: "$categoryName", value: { $sum: 1 } } },
          { $sort: { value: -1 } },
        ]),
        (await import("../../models/sellerApplication.model")).SellerApplication.aggregate([
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
      ]);

    const roles: Record<string, number> = { admin: 0, seller: 0, buyer: 0 };
    roleCounts.forEach((r) => (roles[r._id] = r.count));
    const products: Record<string, number> = { pending: 0, approved: 0, rejected: 0, archived: 0 };
    productCounts.forEach((p) => (products[p._id] = p.count));

    res.json({
      success: true,
      stats: {
        totalUsers: Object.values(roles).reduce((a, b) => a + b, 0),
        totalSellers: roles.seller,
        totalBuyers: roles.buyer,
        totalAdmins: roles.admin,
        totalProducts: Object.values(products).reduce((a, b) => a + b, 0),
        pendingApprovals: products.pending,
        totalOrders: revenue[0]?.orders ?? 0,
        grossRevenue: revenue[0]?.revenue ?? 0,
        platformCommission: revenue[0]?.commission ?? 0,
        pendingSellerApplications: appCounts.find((a: { _id: string }) => a._id === "pending")?.count ?? 0,
      },
      monthly: fillMonths(lastSixMonths(), monthlyRevenue, ["revenue", "orders"]),
      registrations: fillMonths(lastSixMonths(), registrations, ["count"]),
      categoryDistribution: categoryDist,
      roleCounts: roleCounts.map((r) => ({ role: r._id, count: r.count })),
    });
  })
);

/* ------------------------------------------------------------------ */
/* Home page: recent orders etc. (public-safe stats)                  */
/* ------------------------------------------------------------------ */
statsRouter.get(
  "/platform",
  catchAsync(async (_req: Request, res: Response) => {
    const [products, sellers, buyers, orders] = await Promise.all([
      Product.countDocuments({ status: "approved" }),
      User.countDocuments({ role: "seller" }),
      User.countDocuments({ role: "buyer" }),
      Order.countDocuments({ status: "paid" }),
    ]);
    res.json({ success: true, stats: { products, sellers, buyers, orders } });
  })
);

export const statsGuards = { requireAuth };
