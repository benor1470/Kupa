// The app's data types. They used to come from the generated Prisma client;
// the data now lives in Firestore (see src/lib/firestore.ts), so they are
// declared here. Safe to import from client components.
import Decimal from 'decimal.js'

export { Decimal }

export const SplitMode = {
  EVENLY: 'EVENLY',
  BY_SHARES: 'BY_SHARES',
  BY_PERCENTAGE: 'BY_PERCENTAGE',
  BY_AMOUNT: 'BY_AMOUNT',
} as const
export type SplitMode = (typeof SplitMode)[keyof typeof SplitMode]

export const ActivityType = {
  UPDATE_GROUP: 'UPDATE_GROUP',
  CREATE_EXPENSE: 'CREATE_EXPENSE',
  UPDATE_EXPENSE: 'UPDATE_EXPENSE',
  DELETE_EXPENSE: 'DELETE_EXPENSE',
  SCHEDULE_GROUP_DELETION: 'SCHEDULE_GROUP_DELETION',
  RESTORE_GROUP: 'RESTORE_GROUP',
  RESTORE_EXPENSE: 'RESTORE_EXPENSE',
  CREATE_GROUP: 'CREATE_GROUP',
  UPDATE_ACCESS: 'UPDATE_ACCESS',
} as const
export type ActivityType = (typeof ActivityType)[keyof typeof ActivityType]

export type Group = {
  id: string
  name: string
  information: string | null
  currency: string
  currencyCode: string | null
  createdAt: Date
  /** Set when the group is scheduled for deletion. It is hidden afterwards. */
  deleteAt: Date | null
}

export type Participant = {
  id: string
  groupId: string
  name: string
  /** Participants are never removed from a group, so this stays null. */
  deletedAt: Date | null
}

export type Category = {
  id: number
  grouping: string
  name: string
}

export type ExpensePaidFor = {
  expenseId: string
  participantId: string
  shares: number
  /** Set when the participant is taken out of the split. The row is kept. */
  removedAt: Date | null
}

export type ExpenseDocument = {
  id: string
  url: string
  width: number
  height: number
  expenseId: string
  /** Set when the document is taken off the expense. It is kept. */
  removedAt: Date | null
}

export type Expense = {
  id: string
  groupId: string
  /** A calendar date, carried at UTC midnight. */
  expenseDate: Date
  /** The time of day, "HH:MM" in the group's local time, when it was given. */
  expenseTime: string | null
  title: string
  categoryId: number
  /** A category the group made up itself, e.g. "אוכל". */
  categoryName: string | null
  amount: number
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: Decimal | null
  paidById: string
  isReimbursement: boolean
  splitMode: SplitMode
  createdAt: Date
  /** Marked for someone to check, e.g. when it was imported. Shown as a star. */
  needsReview: boolean
  notes: string | null
  /** Set when the expense is deleted. It is kept, and can be restored. */
  deletedAt: Date | null
  deletedById: string | null
}

export type Activity = {
  id: string
  groupId: string
  time: Date
  activityType: ActivityType
  participantId: string | null
  expenseId: string | null
  data: string | null
  /** The Google account that acted, when someone was signed in. */
  actorEmail?: string | null
}
