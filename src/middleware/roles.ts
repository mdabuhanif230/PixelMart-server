import { RequestHandler } from "express";
import { ApiError } from "../utils/ApiError";
import { IUser } from "../models/user.model";

const ensureUser = (req: Parameters<RequestHandler>[0]): IUser => {
  if (!req.user) throw ApiError.unauthorized();
  return req.user;
};

/** Role gate — the role always comes from the verified token + DB, never the request body. */
export const requireRole =
  (...roles: IUser["role"][]): RequestHandler =>
  (req, _res, next) => {
    const user = ensureUser(req);
    if (!roles.includes(user.role)) {
      return next(ApiError.forbidden(`This area is restricted to ${roles.join(" / ")} accounts.`));
    }
    next();
  };

export const verifyAdmin = requireRole("admin");
export const verifySeller = requireRole("seller");
export const verifyBuyer = requireRole("buyer");
/** Any authenticated, non-blocked user */
export const requireAuth: RequestHandler = (req, _res, next) => {
  ensureUser(req);
  next();
};
