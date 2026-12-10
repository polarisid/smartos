# Mapa do projeto SmartOS

Gerado em 25/10/2026, 16:48:29 a partir dos imports de `src/` (215 arquivos, 973 ligações internas).

## Visão por área

Cada seta mostra quantos imports uma área faz da outra (só as com 3 ou mais).

```mermaid
flowchart LR
  A0["Outros<br/>4 arquivos"]
  A1["App do técnico (telas)<br/>10 arquivos"]
  A2["Painel admin (telas)<br/>27 arquivos"]
  A3["API (rotas do servidor)<br/>8 arquivos"]
  A4["Command Center<br/>1 arquivos"]
  A5["Outras telas e layout<br/>10 arquivos"]
  A6["Componentes do sistema<br/>49 arquivos"]
  A7["Componentes base (ui)<br/>40 arquivos"]
  A8["Contextos (login, notificações)<br/>2 arquivos"]
  A9["Hooks<br/>6 arquivos"]
  A10["Lógica e utilitários (lib)<br/>36 arquivos"]
  A11["Serviços (Supabase)<br/>22 arquivos"]
  A2 -->|194| A7
  A6 -->|104| A7
  A6 -->|80| A10
  A2 -->|65| A10
  A1 -->|50| A7
  A11 -->|37| A10
  A2 -->|35| A11
  A7 -->|34| A10
  A2 -->|33| A9
  A2 -->|29| A6
  A5 -->|28| A7
  A1 -->|23| A6
  A6 -->|20| A9
  A1 -->|17| A10
  A2 -->|16| A8
  A1 -->|13| A9
  A5 -->|12| A10
  A6 -->|12| A11
  A9 -->|12| A11
  A6 -->|10| A8
  A5 -->|8| A9
  A10 -->|8| A11
  A1 -->|7| A8
  A1 -->|6| A11
  A4 -->|6| A7
  A9 -->|5| A10
  A3 -->|4| A10
  A5 -->|4| A11
  A4 -->|3| A6
  A5 -->|3| A8
  A5 -->|3| A6
  A8 -->|3| A10
```

## Arquivos mais usados (quem mais é importado)

| Arquivo | Importado por | Linhas |
|---|---|---|
| `lib/data.ts` | 90 | 476 |
| `lib/utils.ts` | 63 | 7 |
| `components/ui/button.tsx` | 62 | 57 |
| `hooks/use-toast.ts` | 48 | 195 |
| `components/ui/input.tsx` | 43 | 23 |
| `components/ui/card.tsx` | 42 | 80 |
| `context/AuthContext.tsx` | 38 | 261 |
| `components/ui/label.tsx` | 35 | 27 |
| `lib/supabase.ts` | 30 | 11 |
| `components/ui/dialog.tsx` | 27 | 123 |
| `components/ui/select.tsx` | 26 | 161 |
| `hooks/queries/index.ts` | 22 | 155 |
| `components/ui/badge.tsx` | 21 | 37 |
| `components/ui/table.tsx` | 21 | 118 |
| `components/ui/skeleton.tsx` | 16 | 16 |
| `services/supabase/configService.ts` | 16 | 246 |
| `components/ui/alert-dialog.tsx` | 15 | 142 |
| `services/supabase/routeService.ts` | 15 | 410 |
| `components/ui/textarea.tsx` | 13 | 22 |
| `lib/routePlanning.ts` | 13 | 457 |

## Arquivos que mais dependem de outros

| Arquivo | Importa | Linhas |
|---|---|---|
| `app/admin/routes/page.tsx` | 44 | 3692 |
| `app/(main)/page.tsx` | 30 | 2129 |
| `app/admin/delivery-routes/page.tsx` | 30 | 1768 |
| `app/admin/planejamento/page.tsx` | 28 | 2843 |
| `components/routes/RouteCreationWizard.tsx` | 26 | 1212 |
| `app/admin/part-separation/page.tsx` | 22 | 1595 |
| `components/routes/RouteSplitPlannerWizard.tsx` | 22 | 734 |
| `app/admin/service-orders/page.tsx` | 20 | 911 |
| `app/(main)/routes/page.tsx` | 19 | 461 |
| `app/admin/returns/page.tsx` | 18 | 336 |
| `app/(main)/reports/page.tsx` | 17 | 808 |
| `app/admin/indicators/page.tsx` | 16 | 414 |

## Maiores telas do painel admin e o que usam

| Tela | Linhas | Usa (fora de ui) |
|---|---|---|
| `routes` | 3692 | `routeService.ts`, `useRoutePresence.ts`, `routeMerge.ts`, `driverService.ts`, `use-toast.ts`, `queries/index.ts`, `context/AuthContext.tsx`, `data.ts` +19 |
| `planejamento` | 2843 | `services/googleRouteOptimizer.ts`, `routes/SortableStopCard.tsx`, `use-toast.ts`, `context/AuthContext.tsx`, `queries/index.ts`, `routeService.ts`, `configService.ts`, `data.ts` +8 |
| `delivery-routes` | 1768 | `context/AuthContext.tsx`, `use-toast.ts`, `queries/index.ts`, `utils.ts`, `HelpTip.tsx`, `parseRouteText.ts`, `routeOptimizer.ts`, `routes/RouteEndpointsFields.tsx` +11 |
| `part-separation` | 1595 | `use-toast.ts`, `routeService.ts`, `data.ts`, `serviceOrderService.ts`, `trackingCodes.ts`, `partUsage.ts`, `queries/index.ts`, `routeCode.ts` +5 |
| `service-orders` | 911 | `data.ts`, `use-toast.ts`, `serviceOrderService.ts`, `technicalReportService.ts`, `utils.ts`, `queries/index.ts` |
| `dashboard` | 832 | `data.ts`, `queries/index.ts` |
| `settings` | 611 | `routes/PlanningParamsForm.tsx`, `routePlanning.ts`, `queries/index.ts`, `use-toast.ts`, `configService.ts`, `geocode.ts`, `data.ts`, `context/AuthContext.tsx` +1 |
| `checklists` | 601 | `use-toast.ts`, `data.ts`, `checklistService.ts`, `context/AuthContext.tsx` |
| `codes` | 599 | `use-toast.ts`, `codeService.ts` |
| `triage` | 526 | `data.ts`, `triageService.ts`, `knowledgeService.ts`, `use-toast.ts`, `context/AuthContext.tsx` |
| `atendimentos` | 509 | `MultiFilter.tsx`, `routes/RouteCodeTag.tsx`, `context/AuthContext.tsx`, `use-toast.ts`, `queries/index.ts`, `routeService.ts`, `spreadsheetXml.ts`, `routeCode.ts` +3 |
| `technicians` | 494 | `data.ts`, `use-toast.ts`, `userService.ts`, `technicianService.ts`, `context/AuthContext.tsx` |

## Pacotes externos mais usados

- `react` — 126 imports
- `lucide-react` — 101 imports
- `next` — 64 imports
- `date-fns` — 53 imports
- `@tanstack/react-query` — 21 imports
- `class-variance-authority` — 7 imports
- `pdf-lib` — 6 imports
- `@supabase/supabase-js` — 6 imports
- `leaflet` — 6 imports
- `@google/genai` — 5 imports
- `react-pdf` — 4 imports
- `jspdf` — 4 imports
- `idb` — 4 imports
- `react-hook-form` — 3 imports
- `html5-qrcode` — 3 imports
