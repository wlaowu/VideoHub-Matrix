-- PM-20261229-030. Rehearse on the isolated baseline only, inside one transaction.
-- Roll back the transaction on failure. After commit, disable the new endpoints and
-- preserve bindings, audits and assignment revisions when rolling application code back.
-- AlterTable
ALTER TABLE "MatrixWorkstation" ADD COLUMN     "bindingId" TEXT,
ADD COLUMN     "eligibilityHash" TEXT,
ADD COLUMN     "eligibilityRevision" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "epoch" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "revision" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "sessionExpiresAt" TIMESTAMP(3),
ADD COLUMN     "tokenHash" TEXT;

-- CreateTable
CREATE TABLE "MatrixPairing" (
    "requestId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reviewCode" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatrixPairing_pkey" PRIMARY KEY ("requestId")
);

-- CreateTable
CREATE TABLE "MatrixDeviceLogin" (
    "loginId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "epoch" INTEGER NOT NULL,
    "nonceHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sessionId" TEXT,

    CONSTRAINT "MatrixDeviceLogin_pkey" PRIMARY KEY ("loginId")
);

-- CreateTable
CREATE TABLE "MatrixStationAudit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "requestId" TEXT,
    "workstationId" TEXT,
    "assignmentId" TEXT,
    "targetId" TEXT,
    "replacementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatrixStationAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MatrixPairing_organizationId_publicKey_state_idx" ON "MatrixPairing"("organizationId", "publicKey", "state");

-- CreateIndex
CREATE INDEX "MatrixPairing_organizationId_state_createdAt_idx" ON "MatrixPairing"("organizationId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MatrixPairing_organizationId_requestId_key" ON "MatrixPairing"("organizationId", "requestId");

-- CreateIndex
CREATE INDEX "MatrixDeviceLogin_requestId_epoch_idx" ON "MatrixDeviceLogin"("requestId", "epoch");

-- CreateIndex
CREATE INDEX "MatrixStationAudit_organizationId_createdAt_idx" ON "MatrixStationAudit"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MatrixWorkstation_tokenHash_key" ON "MatrixWorkstation"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "MatrixWorkstation_organizationId_bindingId_key" ON "MatrixWorkstation"("organizationId", "bindingId");

-- AddForeignKey
ALTER TABLE "MatrixPairing" ADD CONSTRAINT "MatrixPairing_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatrixDeviceLogin" ADD CONSTRAINT "MatrixDeviceLogin_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "MatrixPairing"("requestId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatrixStationAudit" ADD CONSTRAINT "MatrixStationAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatrixWorkstation" ADD CONSTRAINT "MatrixWorkstation_organizationId_bindingId_fkey" FOREIGN KEY ("organizationId", "bindingId") REFERENCES "MatrixPairing"("organizationId", "requestId") ON DELETE RESTRICT ON UPDATE CASCADE;
