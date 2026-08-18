-- Remap Dungeon Master to Trusted, then drop the enum value.
-- Postgres cannot DROP a value from an existing enum, so recreate it.

UPDATE "AppUser" SET role = 'TRUSTED' WHERE role = 'DUNGEON_MASTER';
UPDATE "RolePreset" SET role = 'TRUSTED' WHERE role = 'DUNGEON_MASTER';

CREATE TYPE "AppRole_new" AS ENUM ('USER', 'TRUSTED', 'ADMINISTRATOR');

ALTER TABLE "AppUser" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "AppUser"
  ALTER COLUMN "role" TYPE "AppRole_new"
  USING ("role"::text::"AppRole_new");
ALTER TABLE "RolePreset"
  ALTER COLUMN "role" TYPE "AppRole_new"
  USING ("role"::text::"AppRole_new");

DROP TYPE "AppRole";
ALTER TYPE "AppRole_new" RENAME TO "AppRole";

ALTER TABLE "AppUser" ALTER COLUMN "role" SET DEFAULT 'USER';
