"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";
import {
  Activity, BarChart2, Bookmark, Building2, Calculator, CalendarDays, Camera, Car, ChevronDown, ClipboardCheck, ClipboardList,
  FileCheck2, History, LayoutGrid, LifeBuoy, ListChecks, Package, PackageSearch, PhoneCall, Receipt, Route, Search, Settings,
  Tag, Target, Truck, Users, Wallet,
} from "lucide-react";
import { NewBadge } from "@/components/NewBadge";
import { SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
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

/** Telas do menu, para a busca geral. */
export const allNavItems = (isMaster: boolean): NavItem[] => NAV_GROUPS.flatMap(g => g.items).filter(i => !i.masterOnly || isMaster);

/** A tela (e o grupo) de um endereço, para o caminho na barra do topo. */
export function findNavItem(pathname: string): { group: string; item: NavItem } | null {
  for (const group of NAV_GROUPS) {
    const item = group.items.find(i => pathname === i.href || pathname.startsWith(i.href + "/"));
    if (item) return { group: group.label, item };
  }
  return null;
}

const STORE = "adminNavGroups";
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Menu do painel: grupos que abrem e fecham, busca de telas e, recolhido, só os ícones. */
export function AdminNav({ pathname, isMaster }: { pathname: string; isMaster: boolean }) {
  const router = useRouter();
  const { state, isMobile } = useSidebar();
  const rail = !isMobile && state === "collapsed";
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

  const q = rail ? "" : plain(term.trim());
  const groups = NAV_GROUPS
    .map(g => ({ ...g, items: g.items.filter(i => (!i.masterOnly || isMaster) && (!q || plain(`${i.label} ${i.tooltip}`).includes(q))) }))
    .filter(g => g.items.length > 0);

  return (
    <SidebarContent className="px-2 group-data-[collapsible=icon]:overflow-y-auto">
      {!rail && (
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
      )}

      {groups.length === 0 && <p className="px-3 py-4 text-xs text-sidebar-foreground/50">Nenhuma tela com esse nome.</p>}

      <LiquidMarker deps={[pathname, q, choices, rail]}>
        {groups.map((group, index) => {
          const hasActive = group.items.some(i => isActive(i.href));
          // Recolhido em ícones, na busca e no grupo da tela atual, tudo aparece.
          const open = rail || !!q || hasActive || (choices[group.label] ?? !group.closedByDefault);
          return (
            <SidebarGroup key={group.label} className="p-0">
              {rail ? (
                index > 0 && <span aria-hidden className="mx-auto mb-1 block h-px w-5 bg-sidebar-border" />
              ) : (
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
              )}
              {open && (
                <SidebarGroupContent className="animate-in fade-in slide-in-from-top-1 duration-200">
                  <SidebarMenu>
                    {group.items.map(({ href, label, Icon, tooltip, newUntil }) => (
                      <SidebarMenuItem key={href}>
                        <SidebarMenuButton asChild isActive={isActive(href)} tooltip={label} className="relative text-sidebar-foreground/60 transition-colors duration-200 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground data-[active=true]:bg-transparent data-[active=true]:text-sidebar-foreground data-[active=true]:font-semibold rounded-lg [&[data-active=true]_svg]:text-sidebar-primary">
                          <Link href={href} title={rail ? undefined : tooltip} onClick={() => setTerm("")}>
                            <Icon className="w-4 h-4" /> <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
                            {newUntil && !rail && <NewBadge until={newUntil} />}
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
      </LiquidMarker>
    </SidebarContent>
  );
}

const FAST = { duration: 0.36, ease: [0.22, 1, 0.36, 1] as const };
const SLOW = { duration: 0.55, ease: [0.65, 0, 0.35, 1] as const };

/**
 * Marcador da tela atual, "líquido": a borda que vai na frente corre e a de trás chega depois,
 * então ele estica e encolhe ao trocar de item.
 */
function LiquidMarker({ deps, children }: { deps: unknown[]; children: React.ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const top = useMotionValue(0);
  const bottom = useMotionValue(0);
  const height = useTransform(() => Math.max(0, bottom.get() - top.get()));
  const placed = useRef(false);
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const root = wrap.current;
    if (!root) return;
    let target = "";
    const measure = () => {
      const item = root.querySelector<HTMLElement>('[data-sidebar="menu-button"][data-active="true"]');
      if (!item) { setBox(null); placed.current = false; return; }
      // Posição pelo layout (sem contar animações de entrada em andamento).
      let y = 0, x = 0;
      for (let el: HTMLElement | null = item; el && el !== root; el = el.offsetParent as HTMLElement | null) { y += el.offsetTop; x += el.offsetLeft; }
      const end = y + item.offsetHeight;
      setBox(prev => (prev && prev.left === x && prev.width === item.offsetWidth ? prev : { left: x, width: item.offsetWidth }));
      const next = `${y}:${end}`;
      if (next === target) return;
      target = next;
      if (!placed.current || still) { placed.current = true; top.jump(y); bottom.jump(end); return; }
      const down = y > top.get();
      animate(top, y, down ? SLOW : FAST);
      animate(bottom, end, down ? FAST : SLOW);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return (
    <div ref={wrap} className="relative flex flex-col gap-2">
      {box && (
        <motion.span aria-hidden className="pointer-events-none absolute rounded-lg bg-sidebar-accent" style={{ top, height, left: box.left, width: box.width }}>
          <span className="absolute left-0 top-1/2 h-4 w-1 -translate-y-1/2 rounded-full bg-sidebar-primary" />
        </motion.span>
      )}
      {children}
    </div>
  );
}
