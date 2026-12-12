import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/** An explicit yes or no inside the page. Closing it any other way counts as no. */
export function useConfirmDialog() {
  const [question, setQuestion] = useState<string | null>(null);
  const pending = useRef<((yes: boolean) => void) | null>(null);
  const answer = useCallback((yes: boolean) => {
    const resolve = pending.current;
    pending.current = null;
    setQuestion(null);
    resolve?.(yes);
  }, []);
  const confirm = useCallback((message: string) => new Promise<boolean>((resolve) => {
    pending.current?.(false);
    pending.current = resolve;
    setQuestion(message);
  }), []);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);

  const dialog = <AlertDialog open={question !== null} onOpenChange={(open) => { if (!open) answer(false); }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Confirmación necesaria</AlertDialogTitle>
        <AlertDialogDescription>{question}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancelar</AlertDialogCancel>
        <AlertDialogAction onClick={() => answer(true)}>Sí, confirmo</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;

  return { confirm, dialog };
}
