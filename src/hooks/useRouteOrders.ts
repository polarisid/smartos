import { useMemo } from "react";
import { useBorrowingOrders, useServiceOrdersByNumbers } from "@/hooks/queries";
import { mergeOrders } from "@/lib/orderScope";

/**
 * As OS que a tela precisa: as dos números informados (paradas das rotas), de qualquer data. Antes cada tela carregava
 * as 2.000 mais recentes, e uma OS mais antiga aparecia como se nunca tivesse sido lançada.
 * `borrowing` junta as OS que usaram peça "de outra OS" (controle de peças).
 */
export function useRouteOrders(numbers: string[], { borrowing = false }: { borrowing?: boolean } = {}) {
  const byNumbers = useServiceOrdersByNumbers(numbers);
  const borrowed = useBorrowingOrders(borrowing);
  const data = useMemo(() => mergeOrders(byNumbers.data, borrowing ? borrowed.data : undefined), [byNumbers.data, borrowed.data, borrowing]);
  return {
    data,
    /** Primeira carga. */
    isLoading: byNumbers.isLoading || (borrowing && borrowed.isLoading),
    /** Ainda buscando as OS de números novos (ex.: carregou mais rotas): os status podem estar incompletos. */
    isUpdating: byNumbers.isLoading || byNumbers.isPlaceholderData,
    isError: byNumbers.isError || (borrowing && borrowed.isError),
  };
}
