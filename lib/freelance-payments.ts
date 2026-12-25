import prisma from "./prisma.js";
import { HttpError } from "./http.js";
import { createNotification } from "./notify.js";
import { assertSarCurrency, minorUnitsMatch } from "./payments/money.js";

export const settleFreelancePaymentSuccess = async (input: {
  paymentId: number;
  providerReference: string;
  amountMinor: number;
  currency: string;
}) => {
  const payment = await prisma.freelancePayment.findUnique({
    where: { id: input.paymentId },
    include: { serviceOrder: true, milestone: { include: { project: true } } },
  });
  if (!payment) throw new HttpError(404, "Payment not found");
  assertSarCurrency(input.currency);
  assertSarCurrency(payment.currency);
  if (!minorUnitsMatch(payment.amount.toString(), input.amountMinor, payment.currency)) {
    throw new HttpError(409, "Payment amount mismatch");
  }
  if (payment.providerReference && payment.providerReference !== input.providerReference) {
    throw new HttpError(409, "Payment reference mismatch");
  }
  if (payment.status === "COMPLETED") {
    return { alreadySettled: true as const, payment };
  }
  if (payment.status === "REFUNDED") {
    throw new HttpError(409, "Payment was refunded");
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const locked = await tx.freelancePayment.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "FAILED"] } },
      data: {
        status: "COMPLETED",
        providerReference: input.providerReference,
        paidAt: now,
      },
    });
    if (locked.count !== 1) {
      const current = await tx.freelancePayment.findUnique({ where: { id: payment.id } });
      if (current?.status === "COMPLETED") return;
      throw new HttpError(409, "Payment could not be settled");
    }

    if (payment.purpose === "SERVICE_ORDER" && payment.serviceOrderId) {
      const moved = await tx.serviceOrder.updateMany({
        where: { id: payment.serviceOrderId, status: "PENDING_PAYMENT" },
        data: { status: "PAID" },
      });
      if (moved.count !== 1) {
        throw new HttpError(409, "Order is not awaiting payment");
      }
    }

    if (payment.purpose === "PROJECT_MILESTONE" && payment.milestoneId) {
      const moved = await tx.projectMilestone.updateMany({
        where: { id: payment.milestoneId, status: "PENDING" },
        data: { status: "FUNDED" },
      });
      if (moved.count !== 1) {
        throw new HttpError(409, "Milestone is not awaiting payment");
      }
    }
  });

  if (payment.serviceOrder) {
    await createNotification({
      userId: payment.serviceOrder.sellerId,
      title: "Service order paid",
      message: "A service order was paid and is ready to start.",
      type: "SUCCESS",
      channel: "offersChannel",
      href: `/freelance/orders/${payment.serviceOrder.id}`,
      dedupeKey: `freelance-order-paid:${payment.serviceOrder.id}`,
    });
  }
  if (payment.milestone?.project.freelancerId) {
    await createNotification({
      userId: payment.milestone.project.freelancerId,
      title: "Project payment recorded",
      message: "A project milestone payment was verified.",
      type: "SUCCESS",
      channel: "offersChannel",
      href: `/freelance/projects/${payment.milestone.project.id}`,
      dedupeKey: `freelance-milestone-paid:${payment.milestone.id}`,
    });
  }

  return { alreadySettled: false as const, payment };
};

export const settleFreelancePaymentFailure = async (input: {
  paymentId: number;
  providerReference: string;
}) => {
  const payment = await prisma.freelancePayment.findUnique({ where: { id: input.paymentId } });
  if (!payment) throw new HttpError(404, "Payment not found");
  if (payment.status === "COMPLETED" || payment.status === "REFUNDED") return payment;
  return prisma.freelancePayment.update({
    where: { id: payment.id },
    data: {
      status: "FAILED",
      providerReference: payment.providerReference ?? input.providerReference,
    },
  });
};
