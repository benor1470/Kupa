import { createTRPCRouter } from '@/trpc/init'
import { claimGroupAdminProcedure } from './claim.procedure'
import { getGroupAccessProcedure } from './get.procedure'
import { rotateAccessCodeProcedure } from './rotate.procedure'
import { updateGroupAccessProcedure } from './update.procedure'

export const groupAccessRouter = createTRPCRouter({
  get: getGroupAccessProcedure,
  update: updateGroupAccessProcedure,
  rotateCode: rotateAccessCodeProcedure,
  claim: claimGroupAdminProcedure,
})
