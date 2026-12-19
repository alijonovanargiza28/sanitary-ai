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
