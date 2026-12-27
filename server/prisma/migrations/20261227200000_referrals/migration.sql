-- Invite a friend (referral credits). Only adds empty columns; nothing existing changes.
ALTER TABLE "User" ADD COLUMN "referralCode" TEXT,
ADD COLUMN "referredById" TEXT,
ADD COLUMN "referralRewardedAt" TIMESTAMP(3),
ADD COLUMN "referralEarned" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "User_referralCode_key" ON "User"("referralCode");
CREATE INDEX "User_referredById_idx" ON "User"("referredById");
