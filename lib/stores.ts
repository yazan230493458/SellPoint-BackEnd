import prisma from "./prisma.js";

type StoreLookup = {
  includeInactiveForUserId?: number;
};

export const findStoreByIdentifier = async (
  identifier: string,
  options: StoreLookup = {},
) => {
  const value = identifier.trim();
  if (!value) return null;

  const accessFilter = options.includeInactiveForUserId
    ? {
        isDeleted: false,
        OR: [{ isActive: true }, { userId: options.includeInactiveForUserId }],
      }
    : { isDeleted: false, isActive: true };

  const numericId = Number(value);
  if (Number.isSafeInteger(numericId) && numericId > 0 && String(numericId) === value) {
    const byId = await prisma.store.findFirst({
      where: { id: numericId, ...accessFilter },
    });
    if (byId) return byId;
  }

  const byUsername = await prisma.store.findFirst({
    where: { username: value, ...accessFilter },
    orderBy: { createdAt: "desc" },
  });
  if (byUsername) return byUsername;

  return prisma.store.findFirst({
    where: {
      storeName: { equals: value, mode: "insensitive" },
      ...accessFilter,
    },
    orderBy: { createdAt: "desc" },
  });
};
