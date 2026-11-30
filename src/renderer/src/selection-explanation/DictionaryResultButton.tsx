import { BookOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useReturnToDictionary } from '@/hooks/use-explanation-mode'

export function DictionaryResultButton({ requestId }: { requestId: number }): React.JSX.Element {
  const returnToDictionary = useReturnToDictionary()
  return (
    <Button
      aria-label="返回词典解释"
      className="no-drag size-7 shrink-0"
      disabled={returnToDictionary.isPending}
      onClick={() => returnToDictionary.mutate(requestId)}
      size="icon"
      title={returnToDictionary.isError ? '返回失败，点击重试' : '返回词典解释'}
      type="button"
      variant="ghost"
    >
      <BookOpen />
    </Button>
  )
}
