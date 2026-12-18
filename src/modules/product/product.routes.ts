import { Router } from "express";
import { productUpload } from "../../middleware/upload";
import { attachOptionalUser, verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifySeller } from "../../middleware/roles";
import {
  adminGetProduct,
  adminGetProducts,
  adminModerateProduct,
  createProduct,
  deleteMyProduct,
  getBestSelling,
  getFeatured,
  getMyProductById,
  getMyProducts,
  getProductById,
  getProducts,
  getRecent,
  getTrending,
  updateMyProduct,
} from "./product.controller";

export const productRouter = Router();

/* public */
productRouter.get("/", attachOptionalUser, getProducts);
productRouter.get("/featured", getFeatured);
productRouter.get("/trending", getTrending);
productRouter.get("/recent", getRecent);
productRouter.get("/best-selling", getBestSelling);
productRouter.get("/:id", attachOptionalUser, getProductById);

/* seller — ownership enforced inside the controller (seller === req.user) */
productRouter.post("/seller/products", verifyToken, verifySeller, productUpload, createProduct);
productRouter.get("/seller/products", verifyToken, verifySeller, getMyProducts);
productRouter.get("/seller/products/:id", verifyToken, verifySeller, getMyProductById);
productRouter.put("/seller/products/:id", verifyToken, verifySeller, productUpload, updateMyProduct);
productRouter.delete("/seller/products/:id", verifyToken, verifySeller, deleteMyProduct);

/* admin moderation */
productRouter.get("/admin/products", verifyToken, verifyAdmin, adminGetProducts);
productRouter.get("/admin/products/:id", verifyToken, verifyAdmin, adminGetProduct);
productRouter.patch("/admin/products/:id/status", verifyToken, verifyAdmin, adminModerateProduct);
