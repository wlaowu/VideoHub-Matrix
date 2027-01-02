import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
type Tx = Prisma.TransactionClient;
// The adapter authenticates the operator and device. Never trust a display name.
// Serialize registration, transfer and protected writes within the same matrix.
export async function lockOrganization(tx: Tx, organizationId: string) {
  if (!organizationId) throw new ForbiddenException();
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "Organization" WHERE id=${organizationId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!rows.length) throw new ForbiddenException();
}
