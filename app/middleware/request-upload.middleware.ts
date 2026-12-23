import multer from "multer";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { isSafeUploadSegment, resolveInsideUploads } from "../../lib/uploads.js";

const mimeExtension = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
} as const;

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const username = String(req.username ?? "");
    const requestId = Number(req.params.id);
    if (!isSafeUploadSegment(username) || !Number.isSafeInteger(requestId) || requestId <= 0) {
      cb(new Error("Invalid upload destination"), "");
      return;
    }
    const uploadDirectory = resolveInsideUploads("users", username, "requests", String(requestId));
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

const requestUpload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    if (!Object.hasOwn(mimeExtension, file.mimetype)) {
      cb(new Error("Image type not supported"));
      return;
    }
    cb(null, true);
  },
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 8,
  },
});

export default requestUpload;
