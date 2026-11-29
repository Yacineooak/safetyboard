'use client';

import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';

import { toast } from '@/stores/toast-store';

import { ApiProblem, problemMessage } from './problem';

export interface BffMutationOptions<Variables, Data> {
  /** The toast after success; none when omitted. */
  readonly success?: string | ((data: Data, variables: Variables) => string);
  /** The toast title when it fails; the problem's detail is its description. */
  readonly failure: string;
  readonly onSuccess?: (data: Data, variables: Variables) => void;
  readonly onError?: (error: unknown, variables: Variables) => void;
  /** Re-render the Server Components of the current page afterwards (default true). */
  readonly refresh?: boolean;
}

/**
 * A change sent through the BFF: a toast either way, and a refresh of the server-rendered
 * page so it shows the new state. Field-level errors stay on the mutation's `error` for forms.
 */
export function useBffMutation<Variables, Data>(
  mutationFn: (variables: Variables) => Promise<Data>,
  options: BffMutationOptions<Variables, Data>,
) {
  const router = useRouter();
  return useMutation({
    mutationFn,
    onSuccess: (data, variables) => {
      const { success } = options;
      if (success !== undefined) {
        toast('success', typeof success === 'function' ? success(data, variables) : success);
      }
      options.onSuccess?.(data, variables);
      if (options.refresh !== false) router.refresh();
    },
    onError: (error, variables) => {
      const conflict = error instanceof ApiProblem && error.problem.status === 409;
      toast(
        'danger',
        options.failure,
        error instanceof ApiProblem ? problemMessage(error.problem) : undefined,
      );
      options.onError?.(error, variables);
      // Someone else changed it: show the current version.
      if (conflict) router.refresh();
    },
  });
}
