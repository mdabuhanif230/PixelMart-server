import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { User, IUser } from "../models/user.model";
import { ApiError } from "../utils/ApiError";

export interface AuthPayload {
  sub: string;
  email: string;
  role: IUser["role"];
  name: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: IUser;
      payload?: AuthPayload;
    }
  }
}

/**
 * Issue a short-lived JWT from a verified Better Auth session.
 * Called by the Next.js /api/token route — never exposed to unauthenticated clients.
 */
export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"],
    issuer: "pixelmart",
    audience: "pixelmart-api",
  });
}

/**
 * Challenge 4 — verifyToken:
 * 1. Reads `Authorization: Bearer <jwt>` issued from the Better Auth session.
 * 2. Verifies signature / expiry with JWT_SECRET (client-provided ids & roles are ignored).
 * 3. Reloads the user from MongoDB so role changes and blocks apply immediately.
 */
export const verifyToken = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw ApiError.unauthorized("Missing access token. Please log in.");
    }

    const token = header.slice(7);
    let payload: AuthPayload;
    try {
      payload = jwt.verify(token, env.jwtSecret, {
        issuer: "pixelmart",
        audience: "pixelmart-api",
      }) as AuthPayload;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw ApiError.unauthorized("Session expired. Please log in again.");
      }
      throw ApiError.unauthorized("Invalid access token.");
    }

    const user = await User.findById(payload.sub);
    if (!user) throw ApiError.unauthorized("Account no longer exists.");
    if (user.isBlocked) {
      throw ApiError.forbidden("Your account has been blocked by an administrator.");
    }

    req.user = user;
    req.payload = payload;
    next();
  } catch (error) {
    next(error);
  }
};

/** Attaches the user when a token is present, but never rejects guests. */
export const attachOptionalUser = async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next();
  try {
    const payload = jwt.verify(header.slice(7), env.jwtSecret, {
      issuer: "pixelmart",
      audience: "pixelmart-api",
    }) as AuthPayload;
    const user = await User.findById(payload.sub);
    if (user && !user.isBlocked) {
      req.user = user;
      req.payload = payload;
    }
  } catch {
    /* expired/invalid token → treat as guest */
  }
  next();
};
