-- TRUNCATE empties a table without firing the row-level DELETE triggers of
-- the append_only_audit migration, so it is refused separately.
CREATE FUNCTION "forbid_truncate"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE on "%" is not allowed: this database is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Group_no_truncate" BEFORE TRUNCATE ON "Group"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "Participant_no_truncate" BEFORE TRUNCATE ON "Participant"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "Expense_no_truncate" BEFORE TRUNCATE ON "Expense"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "ExpensePaidFor_no_truncate" BEFORE TRUNCATE ON "ExpensePaidFor"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "ExpenseDocument_no_truncate" BEFORE TRUNCATE ON "ExpenseDocument"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "RecurringExpenseLink_no_truncate" BEFORE TRUNCATE ON "RecurringExpenseLink"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "Activity_no_truncate" BEFORE TRUNCATE ON "Activity"
  FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
