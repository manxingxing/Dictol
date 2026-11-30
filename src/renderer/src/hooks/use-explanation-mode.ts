import { useMutation, type UseMutationResult } from '@tanstack/react-query'

export function useShowContextLookup(): UseMutationResult<void, Error, number> {
  return useMutation({
    mutationFn: (requestId: number) =>
      window.dictolSelectionExplanation.showContextLookup(requestId)
  })
}

export function useReturnToDictionary(): UseMutationResult<void, Error, number> {
  return useMutation({
    mutationFn: (requestId: number) =>
      window.dictolSelectionExplanation.returnToDictionary(requestId)
  })
}
