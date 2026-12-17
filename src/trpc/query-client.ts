import { defaultShouldDehydrateQuery, QueryClient } from '@tanstack/react-query'
import superjson from 'superjson'

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30 * 1000,
        // A group that needs a code or a sign-in won't open by asking again.
        retry: (failureCount, error: any) =>
          !['FORBIDDEN', 'UNAUTHORIZED', 'NOT_FOUND'].includes(
            error?.data?.code,
          ) && failureCount < 3,
      },
      dehydrate: {
        serializeData: superjson.serialize,
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) ||
          query.state.status === 'pending',
      },
      hydrate: {
        deserializeData: superjson.deserialize,
      },
    },
  })
}
