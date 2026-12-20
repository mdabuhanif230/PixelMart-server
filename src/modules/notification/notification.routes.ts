import { Router, Request, Response } from "express";
import { Types } from "mongoose";
import { Notification } from "../../models/notification.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";

export const notificationRouter = Router();

notificationRouter.get(
  "/",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient: req.user!._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      Notification.countDocuments({ recipient: req.user!._id, read: false }),
    ]);

    res.json({ success: true, notifications, unreadCount });
  })
);

notificationRouter.patch(
  "/read-all",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    await Notification.updateMany(
      { recipient: req.user!._id, read: false },
      { $set: { read: true } }
    );
    res.json({ success: true, unreadCount: 0 });
  })
);

notificationRouter.patch(
  "/:id/read",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw ApiError.badRequest("Invalid notification id");
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user!._id },
      { $set: { read: true } },
      { new: true }
    );
    if (!notification) throw ApiError.notFound("Notification not found");
    res.json({ success: true, notification });
  })
);
