import { useState } from "react";

/**
 * Verdadeiro a partir da primeira vez que a janela é aberta. Serve para só baixar o código dela nesse momento,
 * mantendo-a montada depois (o que já foi preenchido e a animação de fechar continuam iguais).
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}
