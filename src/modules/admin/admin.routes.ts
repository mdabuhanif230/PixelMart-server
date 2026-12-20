import { Router, Request, Response } from "express";
import { z } from "zod";
import { User } from "../../models/user.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { pagination } from "../../utils/query";
import { verifyToken } from "../../middleware/verifyToken";
import { verifyAdmin } from "../../middleware/roles";

export const adminRouter = Router();

/** How many active (non-blocked) admins exist — used to protect the last one. */
async function activeAdminCount(excludeUserId?: string) {
  const filter: Record<string, unknown> = { role: "admin", isBlocked: false };
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  return User.countDocuments(filter);
}

/** GET /api/admin/users — searchable, paginated user list */
adminRouter.get(
  "/users",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const filter: Record<string, unknown> = {};
    if (req.query.role && req.query.role !== "all") filter.role = req.query.role;
    if (req.query.status && req.query.status !== "all") filter.isBlocked = req.query.status === "blocked";
    const q = (req.query.q as string | undefined)?.trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: rx }, { email: rx }];
    }

    const [items, total, roleCounts] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select("name email image role isBlocked createdAt")
        .lean(),
      User.countDocuments(filter),
      User.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]),
    ]);

    res.json({
      success: true,
      users: items.map((u) => ({ ...u, _id: String(u._id) })),
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
      roleCounts,
    });
  })
);

/** GET /api/admin/users/:id — detail drawer */
adminRouter.get(
  "/users/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const user = await User.findById(req.params.id)
      .select("name email image role isBlocked bio phone createdAt wishlist")
      .lean();
    if (!user) throw ApiError.notFound("User not found");
    res.json({ success: true, user });
  })
);

const roleSchema = z.object({ role: z.enum(["admin", "seller", "buyer"]) });

/** PATCH /api/admin/users/:id/role — change role within the three allowed roles */
adminRouter.patch(
  "/users/:id/role",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { role } = roleSchema.parse(req.body);
    const targetId = req.params.id;
    const target = await User.findById(targetId);
    if (!target) throw ApiError.notFound("User not found");

    // never allow demoting or removing the last active admin
    if (target.role === "admin" && role !== "admin" && (await activeAdminCount(String(target._id))) === 0) {
      throw ApiError.badRequest("Cannot demote the last active admin account.");
    }

    target.role = role;
    await target.save();

    res.json({ success: true, message: `${target.name} is now ${role}.`, user: { ...target.toObject(), wishlist: undefined } });
  })
);

const blockSchema = z.object({ blocked: z.boolean(), reason: z.string().max(300).optional() });

/** PATCH /api/admin/users/:id/block — blocking removes all platform access until unblocked */
adminRouter.patch(
  "/users/:id/block",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { blocked } = blockSchema.parse(req.body);
    const target = await User.findById(req.params.id);
    if (!target) throw ApiError.notFound("User not found");

    if (target.role === "admin" && blocked && (await activeAdminCount(String(target._id))) === 0) {
      throw ApiError.badRequest("Cannot block the last active admin account.");
    }
    if (String(target._id) === String(req.user!._id) && blocked) {
      throw ApiError.badRequest("You cannot block your own account.");
    }

    target.isBlocked = blocked;
    await target.save();

    res.json({
      success: true,
      message: blocked ? `${target.name} has been blocked.` : `${target.name} has been unblocked.`,
      user: { _id: String(target._id), isBlocked: target.isBlocked },
    });
  })
);
