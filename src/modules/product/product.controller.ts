import fs from "fs";
import path from "path";
import { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Product } from "../../models/product.model";
import { Category } from "../../models/category.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { pagination } from "../../utils/query";
import { PRIVATE_DIR, UPLOADS_DIR } from "../../middleware/upload";
import {
  bestSellingProducts,
  featuredProducts,
  queryProducts,
  recentProducts,
  serializeProduct,
  trendingProducts,
} from "./product.service";

const productFields = z.object({
  name: z.string().min(3, "Product name must be at least 3 characters").max(160),
  category: z.string().min(1, "Category is required"),
  shortDescription: z.string().min(10, "Short description must be at least 10 characters").max(300),
  description: z.string().min(20, "Full description must be at least 20 characters"),
  price: z.coerce.number().min(0, "Price must be 0 or more"),
  discountPrice: z.coerce.number().min(0).optional().or(z.literal("").transform(() => undefined)),
  tags: z.string().transform((v) => v.split(",").map((t) => t.trim()).filter(Boolean)),
  fileType: z.string().min(1, "File type is required"),
  fileSize: z.string().min(1, "File size is required"),
});

function localUrl(file?: Express.Multer.File) {
  return file ? `/uploads/${file.filename}` : undefined;
}

function cleanupProductFiles(files?: { [field: string]: Express.Multer.File[] }) {
  if (!files) return;
  Object.values(files).flat().forEach((f) => fs.unlink(f.path, () => undefined));
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

/** GET /api/products — Challenge 1 & 2: search + filter + sort + pagination */
export const getProducts = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = pagination(req, 12, 48);
  const q = req.query;
  const result = await queryProducts({
    q: q.q as string | undefined,
    category: (q.category as string) || (q.categorySlug as string) || undefined,
    minPrice: q.minPrice !== undefined ? Number(q.minPrice) : undefined,
    maxPrice: q.maxPrice !== undefined ? Number(q.maxPrice) : undefined,
    minRating: q.minRating !== undefined ? Number(q.minRating) : undefined,
    fileType: q.fileType as string | undefined,
    sort: q.sort as string | undefined,
    page,
    limit,
  });

  res.json({
    success: true,
    products: result.items.map(serializeProduct),
    pagination: result.pagination,
  });
});

const homeList = (fn: typeof featuredProducts) =>
  catchAsync(async (_req: Request, res: Response) => {
    const items = await fn(6);
    res.json({ success: true, products: items.map(serializeProduct) });
  });

export const getFeatured = homeList(featuredProducts);
export const getTrending = homeList(trendingProducts);
export const getRecent = homeList(recentProducts);
export const getBestSelling = homeList(bestSellingProducts);

/** GET /api/products/:id — guests see approved products; owner & admin see any status */
export const getProductById = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!Types.ObjectId.isValid(id)) throw ApiError.badRequest("Invalid product id");

  const product = await Product.findById(id).lean();
  if (!product) throw ApiError.notFound("Product not found");

  const isOwner = req.user && String(product.seller) === String(req.user._id);
  const isAdmin = req.user?.role === "admin";
  if (product.status !== "approved" && !isOwner && !isAdmin) {
    throw ApiError.notFound("Product not found");
  }

  const [seller, category] = await Promise.all([
    Types.ObjectId.isValid(product.seller)
      ? Product.aggregate([
          { $match: { _id: product._id } },
          {
            $lookup: {
              from: "user",
              localField: "seller",
              foreignField: "_id",
              as: "sellerDoc",
              pipeline: [{ $project: { name: 1, image: 1, role: 1, bio: 1, createdAt: 1 } }],
            },
          },
          { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
        ])
      : Promise.resolve([]),
    Category.findById(product.category).select("name slug").lean(),
  ]);

  const sellerDoc = seller[0]?.sellerDoc ?? null;
  const isWishlisted =
    req.user && req.user.wishlist?.some((w) => String(w) === String(product._id));

  res.json({
    success: true,
    product: serializeProduct({
      ...product,
      sellerInfo: sellerDoc ? { ...sellerDoc, _id: String(sellerDoc._id) } : null,
      categoryName: category?.name ?? product.categoryName,
      isWishlisted: Boolean(isWishlisted),
    }),
  });
});

/* ------------------------------------------------------------------ */
/* Seller CRUD                                                         */
/* ------------------------------------------------------------------ */

/** POST /api/seller/products — new products are always saved as `pending` */
export const createProduct = catchAsync(async (req: Request, res: Response) => {
  const user = req.user!;
  const files = req.files as { [field: string]: Express.Multer.File[] } | undefined;

  try {
    const fields = productFields.parse(req.body);
    const file = files?.file?.[0];
    const thumbnail = files?.thumbnail?.[0];
    const previews = files?.previews ?? [];

    if (!file) throw ApiError.badRequest("Digital product file is required.");
    if (!thumbnail) throw ApiError.badRequest("Thumbnail image is required.");

    const category = await Category.findById(fields.category).select("name slug");
    if (!category || !category.isActive) throw ApiError.badRequest("Invalid category.");

    const product = await Product.create({
      name: fields.name,
      seller: user._id,
      category: category._id,
      categoryName: category.name,
      shortDescription: fields.shortDescription,
      description: fields.description,
      thumbnail: localUrl(thumbnail)!,
      previews: previews.map((p) => `/uploads/${p.filename}`).filter(Boolean),
      fileKey: path.basename(file.path),
      fileName: file.originalname,
      price: fields.price,
      discountPrice: fields.discountPrice,
      tags: fields.tags,
      fileType: fields.fileType,
      fileSize: fields.fileSize,
      sellerName: user.name,
      status: "pending",
    });

    res.status(201).json({
      success: true,
      message: "Product submitted for admin approval.",
      product: serializeProduct(product.toObject()),
    });
  } catch (error) {
    cleanupProductFiles(files);
    throw error;
  }
});

/** GET /api/seller/products — only the logged-in seller's own products */
export const getMyProducts = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = pagination(req, 10, 50);
  const filter: Record<string, unknown> = { seller: req.user!._id };
  if (req.query.status && req.query.status !== "all") filter.status = req.query.status;
  if (req.query.q) {
    filter.name = { $regex: String(req.query.q), $options: "i" };
  }

  const [items, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("-fileKey")
      .lean(),
    Product.countDocuments(filter),
  ]);

  res.json({
    success: true,
    products: items.map(serializeProduct),
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  });
});

export const getMyProductById = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id }).lean();
  if (!product) throw ApiError.notFound("Product not found");
  res.json({ success: true, product: serializeProduct(product) });
});

/** PUT /api/seller/products/:id — editing key fields returns the product to `pending` */
export const updateMyProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id });
  if (!product) throw ApiError.notFound("Product not found");

  const files = req.files as { [field: string]: Express.Multer.File[] } | undefined;

  try {
    const fields = productFields.partial().parse(req.body);
    const keyChanged =
      fields.name !== undefined ||
      fields.price !== undefined ||
      fields.discountPrice !== undefined ||
      fields.category !== undefined ||
      fields.fileType !== undefined ||
      files?.file?.[0];

    if (fields.category) {
      const category = await Category.findById(fields.category).select("name");
      if (!category) throw ApiError.badRequest("Invalid category.");
      product.category = category._id;
      product.categoryName = category.name;
    }

    if (fields.name !== undefined) product.name = fields.name;
    if (fields.shortDescription !== undefined) product.shortDescription = fields.shortDescription;
    if (fields.description !== undefined) product.description = fields.description;
    if (fields.price !== undefined) product.price = fields.price;
    if (fields.discountPrice !== undefined) product.discountPrice = fields.discountPrice || undefined;
    if (fields.tags !== undefined) product.tags = fields.tags;
    if (fields.fileType !== undefined) product.fileType = fields.fileType;
    if (fields.fileSize !== undefined) product.fileSize = fields.fileSize;

    const newFile = files?.file?.[0];
    if (newFile) {
      if (product.fileKey) fs.unlink(path.join(PRIVATE_DIR, product.fileKey), () => undefined);
      product.fileKey = path.basename(newFile.path);
      product.fileName = newFile.originalname;
    }
    const thumb = files?.thumbnail?.[0];
    if (thumb) product.thumbnail = localUrl(thumb)!;
    const previews = files?.previews;
    if (previews?.length) {
      product.previews = previews.map((p) => `/uploads/${p.filename}`);
    }

    if (keyChanged && product.status === "approved") {
      product.status = "pending";
      product.rejectionReason = "";
    }

    await product.save();
    res.json({
      success: true,
      message:
        keyChanged && product.status === "pending"
          ? "Product updated — re-submitted for admin approval."
          : "Product updated.",
      product: serializeProduct(product.toObject()),
    });
  } catch (error) {
    cleanupProductFiles(files);
    throw error;
  }
});

/** DELETE /api/seller/products/:id — products with sales are archived, others hard-deleted */
export const deleteMyProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id });
  if (!product) throw ApiError.notFound("Product not found");

  if (product.totalSales > 0) {
    product.status = "archived";
    await product.save();
    return res.json({ success: true, message: "Product with sales was archived instead of deleted." });
  }

  await product.deleteOne();
  if (product.fileKey) fs.unlink(path.join(PRIVATE_DIR, product.fileKey), () => undefined);
  res.json({ success: true, message: "Product deleted." });
});

/* ------------------------------------------------------------------ */
/* Admin moderation                                                    */
/* ------------------------------------------------------------------ */

/** GET /api/admin/products — every status, searchable, paginated */
export const adminGetProducts = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = pagination(req, 15, 50);
  const filter: Record<string, unknown> = {};
  if (req.query.status && req.query.status !== "all") filter.status = req.query.status;
  if (req.query.q) filter.name = { $regex: String(req.query.q), $options: "i" };
  if (req.query.category) filter.category = new Types.ObjectId(String(req.query.category));

  const [items, total, byStatus] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("-fileKey -description")
      .populate("seller", "name email")
      .lean(),
    Product.countDocuments(filter),
    Product.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);

  res.json({
    success: true,
    products: items.map((p) => ({ ...serializeProduct(p), seller: p.seller })),
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    byStatus,
  });
});

const moderationSchema = z.object({
  status: z.enum(["approved", "rejected", "archived", "pending"]),
  rejectionReason: z.string().max(500).optional(),
});

/** PATCH /api/admin/products/:id/status — approve / reject (reason required) / archive */
export const adminModerateProduct = catchAsync(async (req: Request, res: Response) => {
  const body = moderationSchema.parse(req.body);
  const product = await Product.findById(req.params.id);
  if (!product) throw ApiError.notFound("Product not found");

  if (body.status === "rejected" && !body.rejectionReason?.trim()) {
    throw ApiError.badRequest("A rejection reason is required.");
  }

  product.status = body.status;
  product.rejectionReason = body.status === "rejected" ? body.rejectionReason!.trim() : "";
  await product.save();

  res.json({
    success: true,
    message: `Product ${body.status}.`,
    product: serializeProduct(product.toObject()),
  });
});

/** GET /api/admin/products/:id — full detail for the moderation drawer */
export const adminGetProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findById(req.params.id)
    .populate("seller", "name email image role")
    .lean();
  if (!product) throw ApiError.notFound("Product not found");
  res.json({ success: true, product: serializeProduct(product) });
});
