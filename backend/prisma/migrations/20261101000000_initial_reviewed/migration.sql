-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('ADMIN', 'SUPERVISOR');

-- CreateEnum
CREATE TYPE "FactoryScope" AS ENUM ('SINGLE_FACTORY');

-- CreateEnum
CREATE TYPE "RoomCode" AS ENUM ('RAW_MATERIAL_PREPARATION', 'WASHING_CUTTING', 'SEASONING_MIXING', 'PACKAGING', 'COLD_STORAGE', 'QUALITY_CONTROL');

-- CreateEnum
CREATE TYPE "CameraSlot" AS ENUM ('ONE', 'TWO', 'THREE', 'FOUR');

-- CreateEnum
CREATE TYPE "CameraConnectivityStatus" AS ENUM ('DISCONNECTED', 'CONNECTING', 'CONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "ShiftSlot" AS ENUM ('FIRST', 'SECOND');

-- CreateEnum
CREATE TYPE "PPECode" AS ENUM ('HAIRNET', 'MASK', 'GLOVES', 'PROTECTIVE_COAT', 'SAFETY_FOOTWEAR');

-- CreateEnum
CREATE TYPE "DetectionStatus" AS ENUM ('COMPLIANT', 'VIOLATION', 'UNVERIFIED');

-- CreateEnum
CREATE TYPE "SafetyAlertStatus" AS ENUM ('OPEN', 'RESOLVED', 'LOST_TRACKING');

-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('VIOLATION', 'RESOLUTION');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "Admin" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "displayName" VARCHAR(120) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" "AdminRole" NOT NULL DEFAULT 'SUPERVISOR',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Admin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Factory" (
    "id" UUID NOT NULL,
    "scope" "FactoryScope" NOT NULL DEFAULT 'SINGLE_FACTORY',
    "name" VARCHAR(160) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Seoul',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Factory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Room" (
    "id" UUID NOT NULL,
    "factoryId" UUID NOT NULL,
    "code" "RoomCode" NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Camera" (
    "id" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "slot" "CameraSlot" NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "streamUrl" TEXT,
    "connectivityStatus" "CameraConnectivityStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "lastSeenAt" TIMESTAMPTZ(3),
    "statusChangedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Camera_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Worker" (
    "id" UUID NOT NULL,
    "factoryId" UUID NOT NULL,
    "employeeCode" VARCHAR(64) NOT NULL,
    "displayName" VARCHAR(120) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Worker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" UUID NOT NULL,
    "factoryId" UUID NOT NULL,
    "slot" "ShiftSlot" NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkerShift" (
    "id" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkerShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PPEType" (
    "id" UUID NOT NULL,
    "code" "PPECode" NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PPEType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomPPERequirement" (
    "roomId" UUID NOT NULL,
    "ppeTypeId" UUID NOT NULL,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "violationConfirmationMs" INTEGER NOT NULL DEFAULT 3000,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RoomPPERequirement_pkey" PRIMARY KEY ("roomId","ppeTypeId")
);

-- CreateTable
CREATE TABLE "Detection" (
    "id" UUID NOT NULL,
    "cameraId" UUID NOT NULL,
    "ppeTypeId" UUID NOT NULL,
    "trackingSessionId" UUID NOT NULL,
    "trackingId" VARCHAR(100) NOT NULL,
    "status" "DetectionStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "confidence" DOUBLE PRECISION,
    "modelVersion" VARCHAR(120) NOT NULL,
    "observedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Detection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetyAlert" (
    "id" UUID NOT NULL,
    "originatingDetectionId" UUID NOT NULL,
    "status" "SafetyAlertStatus" NOT NULL DEFAULT 'OPEN',
    "firstViolationAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmationWindowMs" INTEGER NOT NULL DEFAULT 3000,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),
    "lostTrackingAt" TIMESTAMPTZ(3),
    "resolvedById" UUID,

    CONSTRAINT "SafetyAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertEvidence" (
    "id" UUID NOT NULL,
    "alertId" UUID NOT NULL,
    "type" "EvidenceType" NOT NULL,
    "filePath" TEXT NOT NULL,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "alertId" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'IN_APP',
    "deliveryStatus" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Admin_email_key" ON "Admin"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Factory_scope_key" ON "Factory"("scope");

-- CreateIndex
CREATE UNIQUE INDEX "Room_factoryId_code_key" ON "Room"("factoryId", "code");

-- CreateIndex
CREATE INDEX "Camera_connectivityStatus_lastSeenAt_idx" ON "Camera"("connectivityStatus", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "Camera_roomId_slot_key" ON "Camera"("roomId", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "Worker_factoryId_employeeCode_key" ON "Worker"("factoryId", "employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_factoryId_slot_key" ON "Shift"("factoryId", "slot");

-- CreateIndex
CREATE INDEX "WorkerShift_shiftId_workDate_idx" ON "WorkerShift"("shiftId", "workDate");

-- CreateIndex
CREATE UNIQUE INDEX "WorkerShift_workerId_shiftId_workDate_key" ON "WorkerShift"("workerId", "shiftId", "workDate");

-- CreateIndex
CREATE UNIQUE INDEX "PPEType_code_key" ON "PPEType"("code");

-- CreateIndex
CREATE INDEX "RoomPPERequirement_ppeTypeId_idx" ON "RoomPPERequirement"("ppeTypeId");

-- CreateIndex
CREATE INDEX "Detection_cameraId_observedAt_idx" ON "Detection"("cameraId", "observedAt");

-- CreateIndex
CREATE INDEX "Detection_ppeTypeId_status_observedAt_idx" ON "Detection"("ppeTypeId", "status", "observedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Detection_cameraId_trackingSessionId_trackingId_ppeTypeId_o_key" ON "Detection"("cameraId", "trackingSessionId", "trackingId", "ppeTypeId", "observedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SafetyAlert_originatingDetectionId_key" ON "SafetyAlert"("originatingDetectionId");

-- CreateIndex
CREATE INDEX "SafetyAlert_status_createdAt_idx" ON "SafetyAlert"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SafetyAlert_resolvedById_idx" ON "SafetyAlert"("resolvedById");

-- CreateIndex
CREATE INDEX "AlertEvidence_alertId_type_capturedAt_idx" ON "AlertEvidence"("alertId", "type", "capturedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AlertEvidence_alertId_type_filePath_key" ON "AlertEvidence"("alertId", "type", "filePath");

-- CreateIndex
CREATE INDEX "Notification_adminId_readAt_createdAt_idx" ON "Notification"("adminId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_alertId_idx" ON "Notification"("alertId");

-- CreateIndex
CREATE INDEX "Notification_deliveryStatus_createdAt_idx" ON "Notification"("deliveryStatus", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_adminId_alertId_channel_key" ON "Notification"("adminId", "alertId", "channel");

-- AddForeignKey
ALTER TABLE "Room" ADD CONSTRAINT "Room_factoryId_fkey" FOREIGN KEY ("factoryId") REFERENCES "Factory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Camera" ADD CONSTRAINT "Camera_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Worker" ADD CONSTRAINT "Worker_factoryId_fkey" FOREIGN KEY ("factoryId") REFERENCES "Factory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_factoryId_fkey" FOREIGN KEY ("factoryId") REFERENCES "Factory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerShift" ADD CONSTRAINT "WorkerShift_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerShift" ADD CONSTRAINT "WorkerShift_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomPPERequirement" ADD CONSTRAINT "RoomPPERequirement_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomPPERequirement" ADD CONSTRAINT "RoomPPERequirement_ppeTypeId_fkey" FOREIGN KEY ("ppeTypeId") REFERENCES "PPEType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Detection" ADD CONSTRAINT "Detection_cameraId_fkey" FOREIGN KEY ("cameraId") REFERENCES "Camera"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Detection" ADD CONSTRAINT "Detection_ppeTypeId_fkey" FOREIGN KEY ("ppeTypeId") REFERENCES "PPEType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyAlert" ADD CONSTRAINT "SafetyAlert_originatingDetectionId_fkey" FOREIGN KEY ("originatingDetectionId") REFERENCES "Detection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyAlert" ADD CONSTRAINT "SafetyAlert_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertEvidence" ADD CONSTRAINT "AlertEvidence_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "SafetyAlert"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Admin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "SafetyAlert"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- NOT APPLIED. Append this file to the initial migration generated against an
-- explicitly dedicated, empty SafeVision development database. Prisma 6 cannot
-- express CHECK constraints in schema.prisma. Keep this file for future diffs.
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_valid_local_minutes"
  CHECK ("startMinute" BETWEEN 0 AND 1439 AND "endMinute" BETWEEN 0 AND 1439
    AND "startMinute" <> "endMinute");
ALTER TABLE "RoomPPERequirement" ADD CONSTRAINT "RoomPPERequirement_positive_window"
  CHECK ("violationConfirmationMs" > 0);
ALTER TABLE "Detection" ADD CONSTRAINT "Detection_valid_confidence"
  CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1));
ALTER TABLE "Detection" ADD CONSTRAINT "Detection_nonempty_tracking_id"
  CHECK (length(trim("trackingId")) > 0);
ALTER TABLE "SafetyAlert" ADD CONSTRAINT "SafetyAlert_confirmation_window"
  CHECK ("confirmationWindowMs" > 0 AND
    "confirmedAt" >= "firstViolationAt" + "confirmationWindowMs" * INTERVAL '1 millisecond'
    AND "createdAt" >= "confirmedAt");
ALTER TABLE "SafetyAlert" ADD CONSTRAINT "SafetyAlert_outcome_timestamps"
  CHECK (
    ("status" = 'OPEN' AND "resolvedAt" IS NULL AND "lostTrackingAt" IS NULL AND "resolvedById" IS NULL)
    OR ("status" = 'RESOLVED' AND "resolvedAt" IS NOT NULL AND "resolvedAt" >= "confirmedAt" AND "lostTrackingAt" IS NULL)
    OR ("status" = 'LOST_TRACKING' AND "lostTrackingAt" IS NOT NULL AND "lostTrackingAt" >= "confirmedAt" AND "resolvedAt" IS NULL AND "resolvedById" IS NULL)
  );
ALTER TABLE "AlertEvidence" ADD CONSTRAINT "AlertEvidence_nonempty_path"
  CHECK (length(trim("filePath")) > 0);
ALTER TABLE "Admin" ADD CONSTRAINT "Admin_encoded_password_hash"
  CHECK ("passwordHash" ~ '^\$argon2id\$v=19\$m=[0-9]+,t=[0-9]+,p=[0-9]+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$'
    OR "passwordHash" ~ '^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$'
    OR "passwordHash" ~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$');
