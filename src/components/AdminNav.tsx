"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, MotionConfig } from "framer-motion";
import {
  Activity, BarChart2, Bookmark, Building2, Calculator, CalendarDays, Camera, Car, ChevronDown, ClipboardCheck, ClipboardList,
  FileCheck2, History, LayoutGrid, LifeBuoy, ListChecks, Package, PackageSearch, PhoneCall, Receipt, Route, Search, Settings,
  Tag, Target, Truck, Users, Wallet,
} from "lucide-react";
import { NewBadge } from "@/components/NewBadge";
import { SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; Icon: React.ElementType; tooltip: string; newUntil?: string; masterOnly?: boolean };
type NavGroup = { label: string; items: NavItem[]; closedByDefault?: boolean };

// Agrupado pelo assunto do dia a dia: o que acompanhar, a OS, a rota e o campo, o dinheiro, a frota e os cadastros.
const NAV_GROUPS: NavGroup[] = [
  {
    label: "Visão geral",
    items: [
      { href: "/admin/dashboard", label: "Dashboard", Icon: LayoutGrid, tooltip: "Dashboard" },
      { href: "/command-center", label: "Command Center", Icon: Activity, tooltip: "Command Center" },
      { href: "/admin/analytics", label: "Análise de Produtividade", Icon: BarChart2, tooltip: "Análise de Produtividade" },
      { href: "/admin/indicators", label: "Indicadores", Icon: Target, tooltip: "Indicadores" },
    ],
  },
  {
    label: "Ordens de serviço",
    items: [
      { href: "/admin/conferencia-os", label: "Conferência de OS", Icon: PhoneCall, tooltip: "Conferência de OS: o que fazer com cada OS aberta no GSPN" },
      { href: "/admin/service-orders", label: "Ordens de Serviço", Icon: ClipboardCheck, tooltip: "Ordens de Serviço" },
      { href: "/admin/atendimentos", label: "Atendimentos", Icon: ListChecks, tooltip: "Atendimentos: todas as OS em rotas, com TAT atual e projetado" },
      { href: "/admin/encerramento", label: "Encerramento de Ordens", Icon: FileCheck2, tooltip: "Encerramento de Ordens: texto do técnico, peças usadas e rastreios" },
      { href: "/admin/returns", label: "Retornos", Icon: History, tooltip: "Retornos" },
    ],
  },
  {
    label: "Rotas e campo",
    items: [
      { href: "/admin/planejamento", label: "Planejamento", Icon: CalendarDays, tooltip: "Planejamento de Rotas" },
      { href: "/admin/routes", label: "Rotas", Icon: Route, tooltip: "Rotas" },
      { href: "/admin/delivery-routes", label: "Rotas de Entrega", Icon: Truck, tooltip: "Rotas de Entrega: controle de peças e OS, com rotas filhas por dia" },
      { href: "/admin/part-separation", label: "Conferência de Peças", Icon: PackageSearch, tooltip: "Conferência de Peças" },
      { href: "/admin/checklists", label: "Checklists", Icon: ClipboardList, tooltip: "Checklists" },
      { href: "/admin/reports", label: "Relatórios Fotográficos", Icon: Camera, tooltip: "Relatórios Fotográficos" },
    ],
  },
  {
    label: "Financeiro",
    items: [
      { href: "/admin/quotes", label: "Orçamentos", Icon: Wallet, tooltip: "Orçamentos: aprovação, vínculo com a OS e pagamentos" },
      { href: "/admin/gastos", label: "Gastos de Rotas", Icon: Receipt, tooltip: "Gastos de rotas: alimentação, hospedagem e outros, com comprovante" },
      { href: "/admin/cost-calculator", label: "Calculadora de Custo", Icon: Calculator, tooltip: "Calculadora de Custo de Deslocamento" },
    ],
  },
  {
    label: "Frota e estoque",
    items: [
      { href: "/admin/vehicles", label: "Veículos e Km", Icon: Car, tooltip: "Veículos e controle de km rodado" },
      { href: "/admin/drivers", label: "Condutores", Icon: Truck, tooltip: "Condutores" },
      { href: "/admin/estoque", label: "Ferramentas e Insumos", Icon: Package, tooltip: "Ferramentas e insumos: estoque, entregas aos técnicos e devoluções", newUntil: "2027-01-15" },
    ],
  },
  {
    label: "Cadastros",
    closedByDefault: true,
    items: [
      { href: "/admin/technicians", label: "Técnicos", Icon: Users, tooltip: "Técnicos" },
      { href: "/admin/users", label: "Usuários", Icon: Users, tooltip: "Usuários" },
      { href: "/admin/unidades", label: "Unidades", Icon: Building2, tooltip: "Unidades (só master)", masterOnly: true },
      { href: "/admin/codes", label: "Códigos", Icon: Tag, tooltip: "Códigos" },
      { href: "/admin/presets", label: "Presets", Icon: Bookmark, tooltip: "Presets" },
    ],
  },
  {
    label: "Sistema",
    items: [
      { href: "/admin/settings", label: "Configurações", Icon: Settings, tooltip: "Configurações do Sistema" },
      { href: "/admin/ajuda", label: "Ajuda", Icon: LifeBuoy, tooltip: "Como usar o sistema" },
    ],
  },
];

const STORE = "adminNavGroups";
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Menu do painel: grupos que abrem e fecham (a escolha fica guardada no aparelho) e busca de telas. */
export function AdminNav({ pathname, isMaster }: { pathname: string; isMaster: boolean }) {
  const router = useRouter();
  const [term, setTerm] = useState("");
  // Só os grupos que a pessoa abriu ou fechou; os demais seguem o padrão.
  const [choices, setChoices] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try { setChoices(JSON.parse(localStorage.getItem(STORE) || "{}")); } catch { /* sem armazenamento: usa o padrão */ }
  }, []);

  const isActive = (path: string) => pathname === path || pathname.startsWith(path + "/");
  const toggle = (label: string, open: boolean) => setChoices(prev => {
    const next = { ...prev, [label]: open };
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* idem */ }
    return next;
  });

  const q = plain(term.trim());
  const groups = NAV_GROUPS
    .map(g => ({ ...g, items: g.items.filter(i => (!i.masterOnly || isMaster) && (!q || plain(`${i.label} ${i.tooltip}`).includes(q))) }))
    .filter(g => g.items.length > 0);

  return (
    <MotionConfig reducedMotion="user">
      <SidebarContent className="px-2">
        <form
          className="relative px-1 pt-1"
          role="search"
          onSubmit={e => { e.preventDefault(); const first = groups[0]?.items[0]; if (q && first) { router.push(first.href); setTerm(""); } }}
        >
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/3 text-sidebar-foreground/40" />
          <input
            value={term}
            onChange={e => setTerm(e.target.value)}
            onKeyDown={e => { if (e.key === "Escape") setTerm(""); }}
            placeholder="Buscar tela..."
            aria-label="Buscar tela no menu"
            className="h-8 w-full rounded-lg border border-sidebar-border bg-sidebar-accent/40 pl-8 pr-2 text-sm text-sidebar-foreground placeholder:text-sidebar-foreground/40 focus:outline-none focus:ring-2 focus:ring-sidebar-ring"
          />
        </form>

        {groups.length === 0 && <p className="px-3 py-4 text-xs text-sidebar-foreground/50">Nenhuma tela com esse nome.</p>}

        {groups.map(group => {
          const hasActive = group.items.some(i => isActive(i.href));
          // A busca e o grupo da tela atual sempre aparecem abertos.
          const open = !!q || hasActive || (choices[group.label] ?? !group.closedByDefault);
          return (
            <SidebarGroup key={group.label} className="p-0">
              <button
                type="button"
                onClick={() => toggle(group.label, !open)}
                aria-expanded={open}
                disabled={!!q || hasActive}
                className="flex h-7 w-full items-center justify-between rounded-md px-2 text-[10px] font-mono uppercase tracking-widest text-sidebar-foreground/40 enabled:hover:bg-sidebar-accent/40 enabled:hover:text-sidebar-foreground/70"
              >
                {group.label}
                {!q && !hasActive && <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} />}
              </button>
              {open && (
                <SidebarGroupContent className="animate-in fade-in slide-in-from-top-1 duration-200">
                  <SidebarMenu>
                    {group.items.map(({ href, label, Icon, tooltip, newUntil }) => (
                      <SidebarMenuItem key={href}>
                        <SidebarMenuButton asChild isActive={isActive(href)} tooltip={tooltip} title={tooltip} className="relative text-sidebar-foreground/60 transition-all duration-200 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground hover:translate-x-0.5 data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-foreground data-[active=true]:font-semibold rounded-lg [&[data-active=true]_svg]:text-sidebar-primary">
                          <Link href={href} onClick={() => setTerm("")}>
                            {isActive(href) && <motion.span layoutId="admin-nav-indicator" transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute left-0 inset-y-0 my-auto h-4 w-1 rounded-full bg-sidebar-primary" />}
                            <Icon className="w-4 h-4" /> <span>{label}</span>
                            {newUntil && <NewBadge until={newUntil} />}
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              )}
            </SidebarGroup>
          );
        })}
      </SidebarContent>
    </MotionConfig>
  );
}
