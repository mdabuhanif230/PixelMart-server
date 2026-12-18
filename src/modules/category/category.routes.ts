import { Router, Request, Response } from "express";
import { z } from "zod";
import { Category } from "../../models/category.model";
import { Product } from "../../models/product.model";
import { catchAsync } from "../../utils/catchAsync";
import { ApiError } from "../../utils/ApiError";
import { verifyToken } from "../../middleware/verifyToken";
import { verifyAdmin } from "../../middleware/roles";

export const categoryRouter = Router();

/** GET /api/categories — active categories with live product counts (aggregation) */
categoryRouter.get(
  "/",
  catchAsync(async (_req: Request, res: Response) => {
    const categories = await Category.aggregate([
      { $match: { isActive: true } },
      {
        $lookup: {
          from: "products",
          localField: "_id",
          foreignField: "category",
          as: "products",
          pipeline: [{ $match: { status: "approved" } }, { $project: { _id: 1 } }],
        },
      },
      {
        $project: {
          name: 1,
          slug: 1,
          icon: 1,
          description: 1,
          productCount: { $size: "$products" },
        },
      },
      { $sort: { name: 1 } },
    ]);
    res.json({ success: true, categories });
  })
);

const categorySchema = z.object({
  name: z.string().min(2).max(60),
  slug: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/, "Slug must be lowercase letters, numbers and dashes"),
  description: z.string().max(300).optional(),
  icon: z.string().max(40).optional(),
});

categoryRouter.post(
  "/",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const body = categorySchema.parse(req.body);
    const category = await Category.create(body);
    res.status(201).json({ success: true, category });
  })
);

categoryRouter.patch(
  "/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const body = categorySchema.partial().parse(req.body);
    const category = await Category.findByIdAndUpdate(req.params.id, body, { new: true });
    if (!category) throw ApiError.notFound("Category not found");
    res.json({ success: true, category });
  })
);

categoryRouter.delete(
  "/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const inUse = await Product.exists({ category: req.params.id, status: { $ne: "archived" } });
    if (inUse) throw ApiError.badRequest("Category has products — archive it instead.");
    const category = await Category.findByIdAndDelete(req.params.id);
    if (!category) throw ApiError.notFound("Category not found");
    res.json({ success: true, message: "Category deleted." });
  })
);
