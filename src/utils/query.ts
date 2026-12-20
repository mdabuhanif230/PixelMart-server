import { Request } from "express";

export interface PagedResult<T> {
  items: T[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export function pagination(req: Request, defaultLimit = 12, maxLimit = 50) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number(req.query.limit) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

export function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Build a stable sort object from a `sort` query value. */
export function buildSort(sort?: string): Record<string, 1 | -1> {
  switch (sort) {
    case "price_asc":
      return { price: 1 };
    case "price_desc":
      return { price: -1 };
    case "popular":
      return { totalSales: -1, createdAt: -1 };
    case "rating": {
      // avg rating is aggregated separately; fallback to popularity
      return { totalSales: -1, createdAt: -1 };
    }
    case "recent":
    default:
      return { createdAt: -1 };
  }
}

export function formatMoney(amount: number) {
  return Math.round(amount * 100) / 100;
}
