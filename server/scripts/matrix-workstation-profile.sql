-- PM-20261231-01-01 R2, base 2588af7 / 50b80e5, additive only. Run once with writers stopped, in one
-- transaction with backfillProfiles (matrix-profile.backfill.mjs). Do not run on startup.
-- Keep the new columns/history on application rollback. Never load server/src/db/migrations.
-- AlterTable
ALTER TABLE "MatrixPairing" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "architecture" TEXT,
ADD COLUMN     "boundAt" TIMESTAMP(3),
ADD COLUMN     "clientVersion" TEXT,
ADD COLUMN     "displayName" TEXT,
ADD COLUMN     "displayNameSource" TEXT NOT NULL DEFAULT 'AUTO',
ADD COLUMN     "environment" TEXT,
ADD COLUMN     "machineName" TEXT,
ADD COLUMN     "platform" TEXT;

-- AlterTable
ALTER TABLE "MatrixStationAudit" ADD COLUMN     "displayNameSnapshot" TEXT,
ADD COLUMN     "previousDisplayName" TEXT,
ADD COLUMN     "targetDisplayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixWorkstation" ADD COLUMN     "architecture" TEXT,
ADD COLUMN     "clientVersion" TEXT,
ADD COLUMN     "displayName" TEXT,
ADD COLUMN     "displayNameKey" TEXT,
ADD COLUMN     "displayNameSource" TEXT NOT NULL DEFAULT 'AUTO',
ADD COLUMN     "displayNameUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "displayNameUpdatedBy" TEXT,
ADD COLUMN     "environment" TEXT,
ADD COLUMN     "firstBoundAt" TIMESTAMP(3),
ADD COLUMN     "firstBoundAtUnknown" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastBoundAt" TIMESTAMP(3),
ADD COLUMN     "machineName" TEXT,
ADD COLUMN     "platform" TEXT,
ADD COLUMN     "profileRevision" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "MatrixTikHubRecovery" ADD COLUMN     "displayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixSourceCreator" ADD COLUMN     "firstDisplayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixCreatorSource" ADD COLUMN     "displayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixSourceOrder" ADD COLUMN     "displayNameSnapshot" TEXT,
ADD COLUMN     "workstationId" TEXT;

-- AlterTable
ALTER TABLE "MatrixSourceIntent" ADD COLUMN     "displayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixSourceRequest" ADD COLUMN     "displayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixSourceAttempt" ADD COLUMN     "displayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixSourceReceipt" ADD COLUMN     "displayNameSnapshot" TEXT,
ADD COLUMN     "workstationId" TEXT;

-- AlterTable
ALTER TABLE "MatrixImportBatch" ADD COLUMN     "displayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixDiscoveryWork" ADD COLUMN     "firstDisplayNameSnapshot" TEXT,
ADD COLUMN     "focusedDisplayNameSnapshot" TEXT;

-- AlterTable
ALTER TABLE "MatrixDiscoveryReservation" ADD COLUMN     "displayNameSnapshot" TEXT;

-- CreateTable
CREATE TABLE "MatrixWorkstationNameHistory" (
    "organizationId" TEXT NOT NULL,
    "workstationId" TEXT NOT NULL,
    "revision" BIGINT NOT NULL,
    "oldName" TEXT,
    "newName" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatrixWorkstationNameHistory_pkey" PRIMARY KEY ("organizationId","workstationId","revision")
);

-- CreateIndex
CREATE UNIQUE INDEX "MatrixWorkstation_organizationId_displayNameKey_key" ON "MatrixWorkstation"("organizationId", "displayNameKey");

-- AddForeignKey
ALTER TABLE "MatrixWorkstationNameHistory" ADD CONSTRAINT "MatrixWorkstationNameHistory_organizationId_workstationId_fkey" FOREIGN KEY ("organizationId", "workstationId") REFERENCES "MatrixWorkstation"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
