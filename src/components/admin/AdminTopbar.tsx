"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, ClipboardPlus, Moon, Plus, Route, Search, Sun } from "lucide-react";
import { findNavItem } from "@/components/AdminNav";
import { GlobalSearch } from "@/components/admin/GlobalSearch";
import { WindowLoading } from "@/components/WindowLoading";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useOpenedOnce } from "@/hooks/useOpenedOnce";

const RouteCreationWizard = dynamic(() => import("@/components/routes/RouteCreationWizard").then(m => m.RouteCreationWizard), { ssr: false, loading: () => <WindowLoading /> });

export function ThemeButton({ dark, onToggle, className }: { dark: boolean; onToggle: () => void; className?: string }) {
  const label = dark ? "Usar tema claro" : "Usar tema escuro";
  return (
    <Button variant="ghost" size="icon" className={className ?? "h-9 w-9"} onClick={onToggle} aria-label={label} title={label}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

/** Barra do topo (computador): onde estou, busca geral, unidade, tema e criação rápida. */
export function AdminTopbar({ pathname, isMaster, unidade, dark, onToggleTheme, searchOpen, onSearchOpenChange }: {
  pathname: string; isMaster: boolean; unidade?: React.ReactNode; dark: boolean; onToggleTheme: () => void;
  searchOpen: boolean; onSearchOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [wizardOpen, setWizardOpen] = useState(false);
  const wizardUsed = useOpenedOnce(wizardOpen);
  const current = findNavItem(pathname);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); onSearchOpenChange(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSearchOpenChange]);

  return (
    <>
      <header className="sticky top-0 z-40 hidden h-14 items-center gap-3 border-b bg-background/75 px-4 backdrop-blur-md md:flex">
        <SidebarTrigger className="h-9 w-9 shrink-0" title="Recolher ou abrir o menu (Ctrl B)" />
        <nav aria-label="Onde você está" className="flex min-w-0 items-center gap-1.5 text-sm">
          {current ? (
            <>
              <span className="hidden truncate text-muted-foreground lg:inline">{current.group}</span>
              <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground/60 lg:inline" />
              <Link href={current.item.href} key={current.item.href} className="truncate font-semibold animate-in fade-in slide-in-from-left-1">{current.item.label}</Link>
            </>
          ) : <span className="font-semibold">Painel</span>}
        </nav>

        <button
          type="button"
          onClick={() => onSearchOpenChange(true)}
          className="ml-auto flex h-9 w-full max-w-xs items-center gap-2 rounded-lg border bg-card/60 px-3 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="truncate">Buscar OS, cliente ou tela</span>
          <kbd className="ml-auto shrink-0 rounded border bg-muted px-1.5 font-mono text-[10px]">Ctrl K</kbd>
        </button>
        {unidade && <div className="w-56 shrink-0">{unidade}</div>}
        <ThemeButton dark={dark} onToggle={onToggleTheme} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm"><Plus /> Novo</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {/* Espera o menu fechar antes de abrir a janela, senão o foco briga entre os dois. */}
            <DropdownMenuItem onSelect={() => setTimeout(() => setWizardOpen(true), 0)}><Route className="mr-2 h-4 w-4" /> Nova rota</DropdownMenuItem>
            <DropdownMenuItem asChild><Link href="/"><ClipboardPlus className="mr-2 h-4 w-4" /> Lançar atendimento</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <GlobalSearch open={searchOpen} onOpenChange={onSearchOpenChange} isMaster={isMaster} />

      {wizardUsed && (
        <RouteCreationWizard
          open={wizardOpen}
          onOpenChange={o => { setWizardOpen(o); if (!o) queryClient.invalidateQueries({ queryKey: ["routes"] }); }}
          onCompleted={() => queryClient.invalidateQueries({ queryKey: ["routes"] })}
        />
      )}
    </>
  );
}
