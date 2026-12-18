import { Router, Request, Response } from "express";
import { z } from "zod";
import { Types } from "mongoose";
import { Review } from "../../models/review.model";
import { Product } from "../../models/product.model";
import { Order } from "../../models/order.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { pagination } from "../../utils/query";
import { attachOptionalUser, verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifyBuyer, verifySeller } from "../../middleware/roles";
import { recomputeProductRating } from "../product/product.service";

export const reviewRouter = Router();

const reviewSchema = z.object({
  productId: z.string().min(1),
  rating: z.coerce.number().int().min(1, "Rating must be 1–5").max(5, "Rating must be 1–5"),
  comment: z.string().min(5, "Comment must be at least 5 characters").max(1000),
});

/** Buyer must own a paid order containing this product, and may review only once. */
async function assertEligible(buyerId: Types.ObjectId, productId: string) {
  if (!Types.ObjectId.isValid(productId)) throw ApiError.badRequest("Invalid product id");

  const product = await Product.findById(productId).select("seller name");
  if (!product || product.status !== "approved") throw ApiError.notFound("Product not found");
  if (String(product.seller) === String(buyerId)) {
    throw ApiError.forbidden("Sellers cannot review their own products.");
  }

  const paidOrder = await Order.exists({
    buyer: buyerId,
    status: "paid",
    "items.product": new Types.ObjectId(productId),
  });
  if (!paidOrder) throw ApiError.forbidden("Only verified purchasers can review this product.");

  const existing = await Review.findOne({ product: productId, reviewer: buyerId });
  if (existing) throw ApiError.conflict("You have already reviewed this product.");
  return product;
}

/** POST /api/reviews — eligible buyers only, one review per purchased product */
reviewRouter.post(
  "/",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const body = reviewSchema.parse(req.body);
    const user = req.user!;
    const product = await assertEligible(user._id, body.productId);

    const review = await Review.create({
      product: product._id,
      reviewer: user._id,
      rating: body.rating,
      comment: body.comment,
      reviewerName: user.name,
      productName: product.name,
    });

    await recomputeProductRating(product._id);
    res.status(201).json({ success: true, message: "Review published.", review });
  })
);

/** PUT /api/reviews/:id — reviewers may edit their own review */
reviewRouter.put(
  "/:id",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const body = reviewSchema.omit({ productId: true }).parse(req.body);
    const review = await Review.findOne({ _id: req.params.id, reviewer: req.user!._id });
    if (!review) throw ApiError.notFound("Review not found");
    if (review.isRemoved) throw ApiError.forbidden("This review was removed by moderation.");

    review.rating = body.rating;
    review.comment = body.comment;
    await review.save();
    await recomputeProductRating(review.product);

    res.json({ success: true, message: "Review updated.", review });
  })
);

/** DELETE /api/reviews/:id */
reviewRouter.delete(
  "/:id",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;
    const filter: Record<string, unknown> = { _id: req.params.id };
    if (user.role !== "admin") filter.reviewer = user._id;

    const review = await Review.findOneAndDelete(filter);
    if (!review) throw ApiError.notFound("Review not found or not yours.");

    await recomputeProductRating(review.product);
    res.json({ success: true, message: "Review deleted." });
  })
);

/** GET /api/reviews/featured — at least 4 real reviews for the home page */
reviewRouter.get(
  "/featured",
  catchAsync(async (_req: Request, res: Response) => {
    const reviews = await Review.find({ isRemoved: false })
      .sort({ createdAt: -1 })
      .limit(8)
      .select("rating comment reviewerName productName product createdAt")
      .lean();
    res.json({ success: true, reviews });
  })
);

/** GET /api/reviews/product/:id — public, paginated */
reviewRouter.get(
  "/product/:id",
  attachOptionalUser,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 5, 20);
    const filter = { product: new Types.ObjectId(req.params.id), isRemoved: false };

    const [items, total, agg] = await Promise.all([
      Review.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select("rating comment reviewerName reviewer product createdAt updatedAt")
        .lean(),
      Review.countDocuments(filter),
      Review.aggregate([
        { $match: filter },
        { $group: { _id: "$product", avg: { $avg: "$rating" }, count: { $sum: 1 } } },
      ]),
    ]);

    const viewerReview = req.user
      ? await Review.findOne({ product: req.params.id, reviewer: req.user._id }).lean()
      : null;

    res.json({
      success: true,
      reviews: items.map((r) => ({ ...r, _id: String(r._id), viewerOwns: String(r.reviewer) === String(req.user?._id) })),
      stats: { average: agg[0] ? Math.round(agg[0].avg * 10) / 10 : 0, count: agg[0]?.count ?? 0 },
      viewerReview,
      viewerCanReview: Boolean(req.user && req.user.role === "buyer"),
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/reviews/me — buyer's own reviews */
reviewRouter.get(
  "/me",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 10, 50);
    const filter = { reviewer: req.user!._id };
    const [items, total] = await Promise.all([
      Review.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Review.countDocuments(filter),
    ]);
    res.json({
      success: true,
      reviews: items,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/reviews/seller — reviews on the seller's own products, filter by product & rating */
reviewRouter.get(
  "/seller",
  verifyToken,
  verifySeller,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 10, 50);
    const myProducts = await Product.find({ seller: req.user!._id }).select("_id");
    const ids = myProducts.map((p) => p._id);

    const filter: Record<string, unknown> = { product: { $in: ids }, isRemoved: false };
    if (req.query.productId && req.query.productId !== "all") {
      filter.product = new Types.ObjectId(String(req.query.productId));
    }
    if (req.query.rating) filter.rating = { $gte: Number(req.query.rating) };

    const [items, total] = await Promise.all([
      Review.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("product", "name thumbnail")
        .lean(),
      Review.countDocuments(filter),
    ]);

    res.json({
      success: true,
      reviews: items,
      myProducts: myProducts.map((p) => ({ _id: p._id, name: (p as unknown as { name?: string }).name })),
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

/** GET /api/reviews/admin — all reviews incl. removed, for moderation */
reviewRouter.get(
  "/admin",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const filter: Record<string, unknown> = {};
    if (req.query.q) {
      filter.$or = [
        { reviewerName: { $regex: String(req.query.q), $options: "i" } },
        { productName: { $regex: String(req.query.q), $options: "i" } },
      ];
    }
    if (req.query.rating) filter.rating = Number(req.query.rating);

    const [items, total] = await Promise.all([
      Review.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("product", "name thumbnail seller")
        .lean(),
      Review.countDocuments(filter),
    ]);

    res.json({
      success: true,
      reviews: items,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  })
);

const removeSchema = z.object({ reason: z.string().min(5, "Moderation reason is required").max(500) });

/** DELETE /api/reviews/admin/:id — soft remove with a moderation reason */
reviewRouter.delete(
  "/admin/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { reason } = removeSchema.parse(req.body);
    const review = await Review.findById(req.params.id);
    if (!review) throw ApiError.notFound("Review not found");

    review.isRemoved = true;
    review.removalReason = reason;
    await review.save();
    await recomputeProductRating(review.product);

    res.json({ success: true, message: "Review removed from public view." });
  })
);
