import { createTRPCRouter } from '@/trpc/init'
import { groupCategoryNamesProcedure } from '@/trpc/routers/groups/expenses/categoryNames.procedure'
import { createGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/create.procedure'
import { deleteGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/delete.procedure'
import { getGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/get.procedure'
import { importGroupExpensesProcedure } from '@/trpc/routers/groups/expenses/import.procedure'
import { listGroupExpensesProcedure } from '@/trpc/routers/groups/expenses/list.procedure'
import { markReviewedGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/markReviewed.procedure'
import { restoreGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/restore.procedure'
import { updateGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/update.procedure'

export const groupExpensesRouter = createTRPCRouter({
  list: listGroupExpensesProcedure,
  get: getGroupExpenseProcedure,
  create: createGroupExpenseProcedure,
  update: updateGroupExpenseProcedure,
  delete: deleteGroupExpenseProcedure,
  restore: restoreGroupExpenseProcedure,
  markReviewed: markReviewedGroupExpenseProcedure,
  import: importGroupExpensesProcedure,
  categoryNames: groupCategoryNamesProcedure,
})
