"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck, ListChecks, PhoneCall, Route } from "lucide-react";
import { allNavItems } from "@/components/AdminNav";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOpenOrders } from "@/hooks/useOpenOrders";
import { queueSearchRows } from "@/lib/osQueue";
import { sendSearch } from "@/lib/searchHandoff";

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Destaque discreto do item escolhido (o padrão é o verde cheio, forte demais numa lista).
const ITEM = "data-[selected=true]:bg-primary/15 data-[selected=true]:text-foreground";

/** Busca geral (Ctrl K): telas, OS abertas no GSPN (número, cliente, telefone, cidade) e atalhos para procurar uma OS. */
export function GlobalSearch({ open, onOpenChange, isMaster }: { open: boolean; onOpenChange: (open: boolean) => void; isMaster: boolean }) {
  const router = useRouter();
  const [term, setTerm] = useState("");

  const close = () => { onOpenChange(false); setTerm(""); };
  const go = (path: string, search?: string) => {
    if (search) sendSearch(path, search);
    router.push(path);
    close();
  };

  const q = plain(term.trim());
  const screens = allNavItems(isMaster).filter(i => !q || plain(`${i.label} ${i.tooltip}`).includes(q)).slice(0, q ? 6 : 8);
  const digits = term.replace(/\D/g, "");
  const isNumber = digits.length >= 6 && /^[\d\s-]+$/.test(term.trim());

  return (
    <Dialog open={open} onOpenChange={o => (o ? onOpenChange(true) : close())}>
      <DialogContent className="top-[20%] max-w-xl translate-y-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Busca</DialogTitle>
        <DialogDescription className="sr-only">Procure uma tela, uma OS ou um cliente.</DialogDescription>
        <Command shouldFilter={false}>
          <CommandInput value={term} onValueChange={setTerm} placeholder="Buscar OS, cliente, telefone ou tela..." />
          <CommandList className="max-h-[360px]">
            {isNumber && (
              <CommandGroup heading={`Procurar a OS ${digits}`}>
                <CommandItem className={ITEM} value="os-atendimentos-lancados" onSelect={() => go("/admin/service-orders", digits)}><ClipboardCheck className="mr-2 h-4 w-4" /> Nos atendimentos lançados</CommandItem>
                <CommandItem className={ITEM} value="os-rotas" onSelect={() => go("/admin/routes", digits)}><Route className="mr-2 h-4 w-4" /> Nas rotas</CommandItem>
                <CommandItem className={ITEM} value="os-acompanhamento" onSelect={() => go("/admin/atendimentos", digits)}><ListChecks className="mr-2 h-4 w-4" /> Em Atendimentos (TAT)</CommandItem>
              </CommandGroup>
            )}
            {open && q.length >= 3 && <OpenOrderResults term={term} onPick={os => go("/admin/conferencia-os", os)} />}
            {screens.length > 0 && (
              <CommandGroup heading="Telas">
                {screens.map(({ href, label, Icon }) => (
                  <CommandItem className={ITEM} key={href} value={href} onSelect={() => go(href)}><Icon className="mr-2 h-4 w-4" /> {label}</CommandItem>
                ))}
              </CommandGroup>
            )}
            {screens.length === 0 && !isNumber && q.length < 3 && <p className="py-6 text-center text-sm text-muted-foreground">Nada encontrado.</p>}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

// Só monta (e só baixa as OS) quando há o que procurar; aproveita o cache da Conferência.
function OpenOrderResults({ term, onPick }: { term: string; onPick: (os: string) => void }) {
  const { orders, isLoading, error, needUnidade } = useOpenOrders();
  if (error) return null;
  if (needUnidade) return <p className="px-4 py-3 text-sm text-muted-foreground">Escolha uma unidade na barra do topo para procurar nas OS abertas do GSPN.</p>;
  if (isLoading) return <p className="px-4 py-3 text-sm text-muted-foreground">Procurando nas OS abertas…</p>;
  const found = queueSearchRows(orders, term).slice(0, 6);
  // Só avisa que não achou quando a pessoa procurava um número; para palavras, as telas bastam.
  if (found.length === 0) return /\d{4}/.test(term) ? <p className="px-4 py-3 text-sm text-muted-foreground">Nenhuma OS aberta no GSPN com “{term.trim()}”.</p> : null;
  return (
    <CommandGroup heading="OS abertas no GSPN">
      {found.map(o => (
        <CommandItem className={ITEM} key={o.os} value={`os-${o.os}`} onSelect={() => onPick(o.os)}>
          <PhoneCall className="mr-2 h-4 w-4 shrink-0" />
          <span className="font-mono font-semibold">{o.os}</span>
          <span className="ml-2 truncate text-muted-foreground">{[o.customer, o.city].filter(Boolean).join(" · ")}</span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
