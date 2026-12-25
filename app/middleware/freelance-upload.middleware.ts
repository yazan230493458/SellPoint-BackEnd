import multer from "multer";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { isSafeUploadSegment, resolveInsidePrivate, resolveInsideUploads } from "../../lib/uploads.js";

const mimeExtension = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
} as const;

const imageFilter: multer.Options["fileFilter"] = (_req, file, cb) => {
  if (!Object.hasOwn(mimeExtension, file.mimetype)) {
    cb(new Error("Image type not supported"));
    return;
  }
  cb(null, true);
};

const publicStorage = (folder: (req: Request) => string[] | null) =>
  multer.diskStorage({
    destination: (req, _file, cb) => {
      const segments = folder(req);
      if (!segments) {
        cb(new Error("Invalid upload destination"), "");
        return;
      }
      const uploadDirectory = resolveInsideUploads(...segments);
      if (!uploadDirectory) {
        cb(new Error("Invalid upload destination"), "");
        return;
      }
      fs.mkdirSync(uploadDirectory, { recursive: true });
      cb(null, uploadDirectory);
    },
    filename: (_req, file, cb) => {
      const extension = mimeExtension[file.mimetype as keyof typeof mimeExtension];
      if (!extension) {
        cb(new Error("Image type not supported"), "");
        return;
      }
      cb(null, `${randomUUID()}${extension}`);
    },
  });

const usernameOf = (req: Request) => {
  const username = String(req.username ?? "");
  return isSafeUploadSegment(username) ? username : null;
};

const positiveParam = (value: string | string[] | undefined) => {
  const raw = Array.isArray(value) ? value[0] : value;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const serviceImageUpload = multer({
  storage: publicStorage((req) => {
    const username = usernameOf(req);
    const serviceId = positiveParam(req.params.id);
    if (!username || !serviceId) return null;
    return ["users", username, "freelance", "services", String(serviceId)];
  }),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 6 },
});

export const projectImageUpload = multer({
  storage: publicStorage((req) => {
    const username = usernameOf(req);
    const projectId = positiveParam(req.params.id);
    if (!username || !projectId) return null;
    return ["users", username, "freelance", "projects", String(projectId)];
  }),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 6 },
});

export const portfolioImageUpload = multer({
  storage: publicStorage((req) => {
    const username = usernameOf(req);
    if (!username) return null;
    return ["users", username, "freelance", "portfolio"];
  }),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const privateStorage = (folder: (req: Request) => string[] | null) =>
  multer.diskStorage({
    destination: (req, _file, cb) => {
      const segments = folder(req);
      if (!segments) {
        cb(new Error("Invalid upload destination"), "");
        return;
      }
      const uploadDirectory = resolveInsidePrivate(...segments);
      if (!uploadDirectory) {
        cb(new Error("Invalid upload destination"), "");
        return;
      }
      fs.mkdirSync(uploadDirectory, { recursive: true });
      cb(null, uploadDirectory);
    },
    filename: (_req, file, cb) => {
      const extension = mimeExtension[file.mimetype as keyof typeof mimeExtension];
      if (!extension) {
        cb(new Error("Image type not supported"), "");
        return;
      }
      cb(null, `${randomUUID()}${extension}`);
    },
  });

export const orderFileUpload = multer({
  storage: privateStorage((req) => {
    const orderId = positiveParam(req.params.id);
    if (!orderId) return null;
    return ["freelance", "orders", String(orderId)];
  }),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 4 },
});

export const projectDeliveryUpload = multer({
  storage: privateStorage((req) => {
    const projectId = positiveParam(req.params.id);
    if (!projectId) return null;
    return ["freelance", "projects", String(projectId)];
  }),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 4 },
});
