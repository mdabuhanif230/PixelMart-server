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
productRouter.get("/products", attachOptionalUser, getProducts);
productRouter.get("/products/featured", getFeatured);
productRouter.get("/products/trending", getTrending);
productRouter.get("/products/recent", getRecent);
productRouter.get("/products/best-selling", getBestSelling);
productRouter.get("/products/:id", attachOptionalUser, getProductById);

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
