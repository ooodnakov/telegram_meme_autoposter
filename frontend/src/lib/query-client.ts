import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";

function handleUnauthorizedError(error: unknown, client: QueryClient) {
  if (error instanceof ApiError && error.status === 401) {
    client.removeQueries({
      predicate: (query) => query.queryKey[0] !== "session",
    });
    client.setQueryData(["session"], null);
  }
}

export function createAppQueryClient(): QueryClient {
  const client = new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        handleUnauthorizedError(error, client);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error) => {
        handleUnauthorizedError(error, client);
      },
    }),
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 15_000,
        gcTime: 5 * 60_000,
      },
    },
  });
  return client;
}
