import { isStoreHeaderIconName } from "./store-header-icons.js";

const HEADER_BUTTON_LIMIT = 8;
const HEADER_BUTTON_LABEL_MAX = 40;
const HEADER_BUTTON_HREF_MAX = 300;
const INTERNAL_PATH = /^\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]*$/;
const HASH_HREF = /^#[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const BUTTON_ID = /^[A-Za-z0-9._:-]{1,80}$/;

export const isSafeHeaderButtonHref = (value: unknown) => {
  if (typeof value !== "string") return false;
  const href = value.trim();
  if (!href || href.length > HEADER_BUTTON_HREF_MAX) return false;
  if (/[\u0000-\u001F\u007F\s]/.test(href)) return false;

  const lower = href.toLowerCase();
  if (
    lower.includes("javascript:") ||
    lower.includes("data:") ||
    lower.includes("vbscript:") ||
    lower.includes("blob:")
  ) {
    return false;
  }

  if (href.startsWith("#")) return HASH_HREF.test(href);

  if (href.startsWith("/")) {
    if (href.startsWith("//") || href.includes("\\") || href.includes("..")) {
      return false;
    }
    return INTERNAL_PATH.test(href);
  }

  try {
    const url = new URL(href);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (!url.hostname) return false;
    return true;
  } catch {
    return false;
  }
};

const isHeaderButton = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const button = value as Record<string, unknown>;
  const label = typeof button.label === "string" ? button.label.trim() : "";
  return (
    typeof button.id === "string" &&
    BUTTON_ID.test(button.id) &&
    label.length > 0 &&
    label.length <= HEADER_BUTTON_LABEL_MAX &&
    typeof button.icon === "string" &&
    isStoreHeaderIconName(button.icon) &&
    isSafeHeaderButtonHref(button.href) &&
    typeof button.enabled === "boolean"
  );
};

export const validateStoreSections = (sections: unknown) => {
  if (!Array.isArray(sections)) return "Invalid store sections";

  for (const section of sections) {
    if (!section || typeof section !== "object" || Array.isArray(section)) {
      continue;
    }
    const record = section as Record<string, unknown>;
    if (record.type !== "header" || record.headerButtons === undefined) {
      continue;
    }
    if (!Array.isArray(record.headerButtons)) {
      return "Invalid header button configuration";
    }
    if (record.headerButtons.length > HEADER_BUTTON_LIMIT) {
      return "Invalid header button configuration";
    }
    if (!record.headerButtons.every(isHeaderButton)) {
      return "Invalid header button configuration";
    }
  }

  return null;
};
