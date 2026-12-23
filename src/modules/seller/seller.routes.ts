import { Router, Request, Response } from "express";
import { z } from "zod";
import { Types } from "mongoose";
import { SellerApplication } from "../../models/sellerApplication.model";
import { Order } from "../../models/order.model";
import { User } from "../../models/user.model";
import { Product } from "../../models/product.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { pagination } from "../../utils/query";
import { verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifyBuyer, verifySeller } from "../../middleware/roles";
import { addNotifications } from "../notification/notification.service";

export const sellerRouter = Router();

const applicationSchema = z.object({
  storeName: z.string().min(3, "Store name must be at least 3 characters").max(120),
  storeDescription: z.string().min(20, "Tell us a bit more (20+ characters)").max(1000),
  contactPhone: z.string().max(30).optional().default(""),
  website: z.string().max(300).optional().default(""),
});

/** POST /api/seller-applications — a Buyer applies to become a Seller */
sellerRouter.post(
  "/applications",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const body = applicationSchema.parse(req.body);
    const user = req.user!;

    if (user.role !== "buyer") throw ApiError.badRequest("Only buyers can apply.");
    if (user.isBlocked) throw ApiError.forbidden("Your account is blocked.");

    const existing = await SellerApplication.findOne({ user: user._id });
    if (existing?.status === "pending") throw ApiError.conflict("Your application is already under review.");
    if (existing && existing.status === "approved") throw ApiError.conflict("You are already a seller.");

    let application;
    if (existing) {
      // rejected → allow re-application
      Object.assign(existing, body, { status: "pending", reviewNote: "", reviewedAt: null });
      application = await existing.save();
    } else {
      application = await SellerApplication.create({ ...body, user: user._id });
    }

    const admins = await User.find({ role: "admin", isBlocked: false }).select("_id").lean();
    if (admins.length) {
      await Notification.insertMany(
        admins.map((admin) => ({
          recipient: admin._id,
          title: "New seller application",
          message: `${application.storeName} submitted an application for review.`,
          type: "application",
          href: "/dashboard/admin/sellers",
        }))
      );
    }

    res.status(201).json({
      success: true,
      message: "Application submitted — the admin will review it shortly.",
      application,
    });
  })
);

/** GET /api/seller-applications/me — status for the current user */
sellerRouter.get(
  "/applications/me",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const application = await SellerApplication.findOne({ user: req.user!._id }).lean();
    res.json({ success: true, application: application ?? null });
  })
);

/** GET /api/admin/seller-applications — moderation queue */
sellerRouter.get(
  "/admin/applications",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const filter: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== "all") filter.status = req.query.status;

    const [items, total, counts] = await Promise.all([
      SellerApplication.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("user", "name email image role createdAt")
        .lean(),
      SellerApplication.countDocuments(filter),
      SellerApplication.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ]);

    res.json({
      success: true,
      applications: items,
      counts,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

const decisionSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  note: z.string().max(500).optional().default(""),
});

/** PATCH /api/admin/seller-applications/:id — approval flips the user's role to seller */
sellerRouter.patch(
  "/admin/applications/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const body = decisionSchema.parse(req.body);
    if (body.status === "rejected" && !body.note.trim()) {
      throw ApiError.badRequest("Please provide a reason for rejection.");
    }

    const application = await SellerApplication.findById(req.params.id);
    if (!application) throw ApiError.notFound("Application not found");
    if (application.status !== "pending") throw ApiError.badRequest("Application already reviewed.");

    application.status = body.status;
    application.reviewNote = body.note.trim();
    application.reviewedBy = req.user!._id;
    application.reviewedAt = new Date();
    await application.save();

    if (body.status === "approved") {
      await User.updateOne({ _id: application.user }, { $set: { role: "seller" } });
    }

    await Notification.create({
      recipient: application.user,
      title: body.status === "approved" ? "Seller application approved" : "Seller application update",
      message:
        body.status === "approved"
          ? `Congratulations! ${application.storeName} is now approved.`
          : `Your application was not approved.${body.note ? ` Reason: ${body.note}` : ""}`,
      type: body.status === "approved" ? "success" : "warning",
      href: body.status === "approved" ? "/dashboard/seller" : "/become-seller",
    });

    res.json({ success: true, message: `Application ${body.status}.`, application });
  })
);

/* ------------------------------------------------------------------ */
/* Public creator profiles                                             */
/* ------------------------------------------------------------------ */

/** GET /api/creators — featured sellers with published product counts (aggregation) */
sellerRouter.get(
  "/creators",
  catchAsync(async (_req: Request, res: Response) => {
    const creators = await Product.aggregate([
      { $match: { status: "approved" } },
      { $group: { _id: "$seller", productCount: { $sum: 1 }, totalSales: { $sum: "$totalSales" }, avgRating: { $avg: "$ratingAvg" } } },
      { $sort: { productCount: -1, totalSales: -1 } },
      { $limit: 8 },
      {
        $lookup: {
          from: "user",
          localField: "_id",
          foreignField: "_id",
          as: "user",
          pipeline: [{ $project: { name: 1, image: 1, bio: 1, role: 1, createdAt: 1 } }],
        },
      },
      { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
      { $match: { "user.role": "seller" } },
      { $project: { productCount: 1, totalSales: 1, avgRating: 1, "user.name": 1, "user.image": 1, "user.bio": 1, "user.createdAt": 1 } },
    ]);
    res.json({ success: true, creators });
  })
);

/** GET /api/creators/:id — public seller profile + approved products (paginated) */
sellerRouter.get(
  "/creators/:id",
  catchAsync(async (req: Request, res: Response) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw ApiError.badRequest("Invalid creator id");
    const { page, limit } = pagination(req, 12, 48);

    const seller = await User.findById(req.params.id)
      .select("name image bio role createdAt")
      .lean();
    if (!seller || seller.role !== "seller") throw ApiError.notFound("Creator not found");

    const filter = { seller: seller._id, status: "approved" as const };
    const [products, total, stats] = await Promise.all([
      Product.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select("-fileKey -rejectionReason -description")
        .lean(),
      Product.countDocuments(filter),
      Product.aggregate([
        { $match: filter },
        { $group: { _id: null, productCount: { $sum: 1 }, totalSales: { $sum: "$totalSales" }, avgRating: { $avg: "$ratingAvg" } } },
      ]),
    ]);

    res.json({
      success: true,
      creator: { ...seller, stats: stats[0] ?? { productCount: 0, totalSales: 0, avgRating: 0 } },
      products,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/sellers/quick — small helper used by dashboards */
sellerRouter.get(
  "/profile",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const application = await SellerApplication.findOne({ user: req.user!._id }).lean();
    res.json({ success: true, user: req.user, application });
  })
);

/**
 * GET /api/sellers/sales — paginated per-item sales ledger with totals.
 * One aggregation pass per concern: count, totals, and the requested page.
 */
sellerRouter.get(
  "/sellers/sales",
  verifyToken,
  verifySeller,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const sellerId = req.user!._id;
    const sellerMatch = { "items.seller": sellerId };
    const paidMatch = { status: "paid", ...sellerMatch };

    const [countRes, totalsRes, pageRes] = await Promise.all([
      Order.aggregate([
        { $match: paidMatch },
        { $unwind: "$items" },
        { $match: sellerMatch },
        { $count: "total" },
      ]),
      Order.aggregate([
        { $match: paidMatch },
        { $unwind: "$items" },
        { $match: sellerMatch },
        {
          $group: {
            _id: null,
            gross: { $sum: "$items.gross" },
            commission: { $sum: "$items.commission" },
            net: { $sum: "$items.net" },
          },
        },
      ]),
      Order.aggregate([
        { $match: paidMatch },
        { $unwind: "$items" },
        { $match: sellerMatch },
        { $sort: { createdAt: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $project: { orderNumber: 1, createdAt: 1, item: "$items" } },
      ]),
    ]);

    const total = countRes[0]?.total ?? 0;

    res.json({
      success: true,
      rows: pageRes.map((row: { _id: unknown; orderNumber: string; createdAt: Date; item: Record<string, unknown> }) => ({
        orderId: String(row._id),
        orderNumber: row.orderNumber,
        date: row.createdAt,
        product: { _id: row.item.product, name: row.item.title, thumbnail: row.item.thumbnail },
        quantity: row.item.quantity,
        gross: row.item.gross,
        commission: row.item.commission,
        net: row.item.net,
      })),
      totals: totalsRes[0] ?? { gross: 0, commission: 0, net: 0 },
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

export const requireApprovedSeller = requireAuth;
