import { Router, Request, Response } from "express";
import { z } from "zod";
import { User } from "../../models/user.model";
import { Product } from "../../models/product.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";

export const userRouter = Router();

const profileSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(80).optional(),
  image: z.string().max(600).optional(),
  bio: z.string().max(500).optional(),
  phone: z.string().max(30).optional(),
});

/** GET /api/me — profile of the authenticated user (role & status are read-only) */
userRouter.get(
  "/me",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const user = await User.findById(req.user!._id)
      .select("name email image role isBlocked bio phone wishlist createdAt")
      .lean();
    res.json({ success: true, user });
  })
);

/** PUT /api/me — buyers/sellers update permitted fields only; role & block status never editable */
userRouter.put(
  "/me",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const body = profileSchema.parse(req.body);
    // `role` and `isBlocked` are intentionally absent from the schema → mass-assignment safe
    const user = await User.findByIdAndUpdate(req.user!._id, body, {
      new: true,
      runValidators: true,
    }).select("name email image role isBlocked bio phone wishlist createdAt");

    if (!user) throw ApiError.notFound("User not found");
    res.json({ success: true, message: "Profile updated.", user });
  })
);

/* ------------------------------------------------------------------ */
/* Wishlist (embedded in the user document — no extra collection)      */
/* ------------------------------------------------------------------ */

userRouter.get(
  "/wishlist",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const user = await User.findById(req.user!._id).select("wishlist").lean();
    const ids = (user?.wishlist ?? []) as never[];
    const products = await Product.find({
      _id: { $in: ids },
      status: "approved",
    })
      .select("-fileKey -rejectionReason -description")
      .lean();
    res.json({ success: true, products, total: products.length });
  })
);

userRouter.post(
  "/wishlist/:productId",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const { productId } = req.params;
    const product = await Product.findOne({ _id: productId, status: "approved" }).select("_id");
    if (!product) throw ApiError.notFound("Product not found");

    const user = await User.findById(req.user!._id);
    if (!user) throw ApiError.notFound("User not found");

    const already = user.wishlist.some((w) => String(w) === productId);
    if (already) throw ApiError.conflict("Already in your wishlist.");

    user.wishlist.push(product._id);
    await user.save();
    res.status(201).json({ success: true, message: "Added to wishlist.", wishlist: user.wishlist });
  })
);

userRouter.delete(
  "/wishlist/:productId",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    await User.updateOne({ _id: req.user!._id }, { $pull: { wishlist: req.params.productId } });
    res.json({ success: true, message: "Removed from wishlist." });
  })
);
