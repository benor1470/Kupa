-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'RESTORE_EXPENSE';
ALTER TYPE "ActivityType" ADD VALUE 'CREATE_GROUP';

-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "after" JSONB,
ADD COLUMN     "before" JSONB;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AlterTable
ALTER TABLE "ExpenseDocument" ADD COLUMN     "removedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ExpensePaidFor" ADD COLUMN     "removedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Participant" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "RecurringExpenseLink" ADD COLUMN     "cancelledAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Expense_groupId_deletedAt_idx" ON "Expense"("groupId", "deletedAt");


-- Append-only guard. The app never deletes rows: expenses and participants are
-- marked as deleted, split rows and documents as removed, recurring links as
-- cancelled, and every change is recorded in "Activity". These triggers make
-- the database refuse a DELETE on those tables, and any change to an existing
-- activity, so that nothing is lost even by mistake. An administrator who
-- really needs to delete data has to drop the trigger first, on purpose.
CREATE FUNCTION "forbid_row_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on "%" is not allowed: this database is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Group_no_delete" BEFORE DELETE ON "Group"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
CREATE TRIGGER "Participant_no_delete" BEFORE DELETE ON "Participant"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
CREATE TRIGGER "Expense_no_delete" BEFORE DELETE ON "Expense"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
CREATE TRIGGER "ExpensePaidFor_no_delete" BEFORE DELETE ON "ExpensePaidFor"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
CREATE TRIGGER "ExpenseDocument_no_delete" BEFORE DELETE ON "ExpenseDocument"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
CREATE TRIGGER "RecurringExpenseLink_no_delete" BEFORE DELETE ON "RecurringExpenseLink"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
CREATE TRIGGER "Activity_no_change" BEFORE UPDATE OR DELETE ON "Activity"
  FOR EACH ROW EXECUTE FUNCTION "forbid_row_change"();
