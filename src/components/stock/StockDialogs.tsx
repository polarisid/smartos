"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  STOCK_KINDS, STOCK_UNITS, formatQty, normalizePartCode, parseQuantity, parseRepairCodes, parseSignedQuantity, qtyWithUnit,
  type ClosedAs, type StockEquipment, type StockItem, type StockKind,
} from "@/lib/stock";
import type { StockItemInput } from "@/services/supabase/stockService";

const ANY = "any";
const BY_REPAIR = "reparo";
const BY_PART = "peca";
const toDec = (s: string) => (s.trim() === "" ? undefined : Number(s.replace(",", ".")));

// ── Cadastro do item ───────────────────────────────────────────────────────────────────────────────────────────────

export type ItemFormResult = { input: StockItemInput; initialQty?: number };

export function StockItemDialog({ open, item, saving, onClose, onSave }: {
  open: boolean;
  /** null = novo item. */
  item: StockItem | null;
  saving: boolean;
  onClose: () => void;
  onSave: (r: ItemFormResult) => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<StockKind>("insumo");
  const [unit, setUnit] = useState("un");
  const [minQty, setMinQty] = useState("0");
  const [initialQty, setInitialQty] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [equipment, setEquipment] = useState<string>(ANY);
  const [codes, setCodes] = useState("");
  const [countBy, setCountBy] = useState<string>(BY_REPAIR);
  const [partCode, setPartCode] = useState("");
  const [perUnit, setPerUnit] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(item?.name ?? "");
    setKind(item?.kind ?? "insumo");
    setUnit(item?.unit ?? "un");
    setMinQty(item ? String(item.minQty).replace(".", ",") : "0");
    setInitialQty("");
    setIsActive(item?.isActive ?? true);
    setNotes(item?.notes ?? "");
    setEquipment(item?.useEquipment ?? ANY);
    setCodes(item?.useRepairCodes.join(", ") ?? "");
    setCountBy(item?.usePartCode ? BY_PART : BY_REPAIR);
    setPartCode(item?.usePartCode ?? "");
    setPerUnit(item?.repairsPerUnit != null ? String(item.repairsPerUnit).replace(".", ",") : "");
    setError("");
  }, [open, item]);

  const submit = () => {
    const cleanName = name.trim();
    if (!cleanName) return setError("Informe o nome do item.");
    const min = minQty.trim() === "" ? 0 : toDec(minQty);
    if (min === undefined || !Number.isFinite(min) || min < 0) return setError("Estoque mínimo inválido.");
    let initial: number | undefined;
    if (!item && initialQty.trim() !== "") {
      initial = parseQuantity(initialQty);
      if (initial === undefined) return setError("Estoque inicial inválido.");
    }
    const per = perUnit.trim() === "" ? undefined : toDec(perUnit);
    if (kind === "insumo" && perUnit.trim() !== "" && (per === undefined || !Number.isFinite(per) || per <= 0)) return setError("Reparos por unidade deve ser maior que zero.");
    const byPart = kind === "insumo" && countBy === BY_PART;
    const part = normalizePartCode(partCode);
    if (byPart && !part) return setError("Informe o código da peça que dá baixa.");
    setError("");
    onSave({
      input: {
        name: cleanName,
        kind,
        unit: unit.trim() || "un",
        minQty: min,
        isActive,
        notes: notes.trim() || undefined,
        useEquipment: kind === "insumo" && !byPart && equipment !== ANY ? (equipment as StockEquipment) : undefined,
        useRepairCodes: kind === "insumo" && !byPart ? parseRepairCodes(codes) : [],
        repairsPerUnit: kind === "insumo" ? per : undefined,
        // "" limpa um código antigo no banco; undefined não mexe na coluna.
        usePartCode: byPart ? part : item?.usePartCode ? "" : undefined,
      },
      initialQty: initial,
    });
  };

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{item ? "Editar item" : "Novo item"}</DialogTitle>
          <DialogDescription>Ferramenta (devolvível) ou insumo (consumível). O estoque muda pelas entradas, saídas e ajustes.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>Nome</Label>
            <Input value={name} onChange={e => setName(e.target.value)} placeholder="Ex.: Fita de open cell" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>Tipo</Label>
              <Select value={kind} onValueChange={v => setKind(v as StockKind)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{STOCK_KINDS.map(k => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Unidade de medida</Label>
              <Input value={unit} onChange={e => setUnit(e.target.value)} list="stock-units" />
              <datalist id="stock-units">{STOCK_UNITS.map(u => <option key={u} value={u} />)}</datalist>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>Estoque mínimo</Label>
              <Input inputMode="decimal" value={minQty} onChange={e => setMinQty(e.target.value)} />
            </div>
            {!item && (
              <div className="grid gap-2">
                <Label>Estoque inicial (opcional)</Label>
                <Input inputMode="decimal" value={initialQty} onChange={e => setInitialQty(e.target.value)} placeholder="0" />
              </div>
            )}
          </div>

          {kind === "insumo" && (
            <div className="grid gap-3 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">Quando repor para o técnico (opcional)</p>
                <p className="text-xs text-muted-foreground">
                  O painel conta os reparos que o técnico fez desde a última entrega deste insumo e avisa quando já rendeu o previsto.
                  Ex.: fita de open cell para reparos de TV com troca de LCD (código A10).
                </p>
              </div>
              <div className="grid gap-2">
                <Label>Como contar o consumo</Label>
                <Select value={countBy} onValueChange={setCountBy}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={BY_REPAIR}>Por reparos feitos (equipamento e código de reparo)</SelectItem>
                    <SelectItem value={BY_PART}>Por peça lançada na rota (código da peça)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {countBy === BY_PART ? (
                <div className="grid gap-2">
                  <Label>Código da peça</Label>
                  <Input value={partCode} onChange={e => setPartCode(e.target.value)} placeholder="Código cadastrado como peça na rota" />
                  <p className="text-xs text-muted-foreground">
                    Ao lançar uma peça com este código numa OS da rota do técnico, o painel dá baixa deste insumo no consumo dele (a quantidade da peça conta).
                  </p>
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label>Equipamento</Label>
                    <Select value={equipment} onValueChange={setEquipment}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ANY}>Qualquer</SelectItem>
                        <SelectItem value="TV/AV">TV/AV</SelectItem>
                        <SelectItem value="DA">DA (eletrodomésticos)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label>Códigos de reparo</Label>
                    <Input value={codes} onChange={e => setCodes(e.target.value)} placeholder="A10, A11 (vazio = qualquer)" />
                  </div>
                </div>
              )}
              <div className="grid gap-2">
                <Label>{countBy === BY_PART ? "Usos" : "Reparos"} que cada {unit.trim() || "unidade"} rende</Label>
                <Input inputMode="decimal" value={perUnit} onChange={e => setPerUnit(e.target.value)} placeholder="Ex.: 40" />
              </div>
            </div>
          )}

          <div className="grid gap-2">
            <Label>Observações</Label>
            <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Ativo</p>
              <p className="text-xs text-muted-foreground">Item desativado não aparece para o técnico pedir.</p>
            </div>
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={submit} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Entrada / entrega / ajuste ───────────────────────────────────────────────────────────────────────────────────────

export type MoveMode = "entrada" | "saida" | "ajuste";
export type MoveResult = { quantity: number; technicianId?: string; technicianName?: string; note?: string };

const MODE_COPY: Record<MoveMode, { title: string; description: string; button: string }> = {
  entrada: { title: "Entrada (reposição)", description: "Soma ao estoque.", button: "Registrar entrada" },
  saida: { title: "Entregar a um técnico", description: "Baixa do estoque e fica registrada em nome do técnico.", button: "Registrar entrega" },
  ajuste: { title: "Ajuste de inventário", description: "Corrige o saldo depois de uma contagem. Use + para sobra e − para falta.", button: "Registrar ajuste" },
};

export function StockMoveDialog({ open, mode, item, technicians, preset, saving, onClose, onSave }: {
  open: boolean;
  mode: MoveMode;
  item: StockItem | null;
  /** Entrega que atende um pedido: já vem com técnico, quantidade e observação do pedido. */
  preset?: { technicianId: string; quantity: number; note?: string } | null;
  technicians: { id: string; name: string }[];
  saving: boolean;
  onClose: () => void;
  onSave: (r: MoveResult) => void;
}) {
  const [qty, setQty] = useState("");
  const [techId, setTechId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setQty(preset ? formatQty(preset.quantity).replace(".", ",") : mode === "saida" ? "1" : "");
    setTechId(preset?.technicianId ?? "");
    setNote(preset?.note ?? "");
    setError("");
  }, [open, mode, item, preset]);

  if (!item) return null;
  const copy = MODE_COPY[mode];
  const quantity = mode === "ajuste" ? parseSignedQuantity(qty) : parseQuantity(qty);
  const short = mode === "saida" && quantity !== undefined && quantity > item.stockQty;

  const submit = () => {
    if (quantity === undefined) return setError(mode === "ajuste" ? "Informe a diferença (ex.: -2 ou +1,5)." : "Informe uma quantidade maior que zero.");
    const tech = technicians.find(t => t.id === techId);
    if (mode === "saida" && !tech) return setError("Escolha o técnico que está recebendo.");
    setError("");
    onSave({ quantity, technicianId: tech?.id, technicianName: tech?.name, note: note.trim() || undefined });
  };

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{item.name} · estoque atual {qtyWithUnit(item.stockQty, item.unit)}. {copy.description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {mode === "saida" && (
            <div className="grid gap-2">
              <Label>Técnico</Label>
              <Select value={techId} onValueChange={setTechId}>
                <SelectTrigger><SelectValue placeholder="Selecione o técnico" /></SelectTrigger>
                <SelectContent>{technicians.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-2">
            <Label>{mode === "ajuste" ? `Diferença (${item.unit})` : `Quantidade (${item.unit})`}</Label>
            <Input inputMode={mode === "ajuste" ? "text" : "decimal"} value={qty} onChange={e => setQty(e.target.value)} autoFocus />
            {mode === "ajuste" && quantity !== undefined && (
              <p className="text-xs text-muted-foreground">Novo saldo: {formatQty(item.stockQty + quantity)} {item.unit}</p>
            )}
            {short && <p className="text-xs text-amber-600">Maior que o estoque ({formatQty(item.stockQty)} {item.unit}). A entrega é registrada e o saldo fica negativo.</p>}
          </div>
          <div className="grid gap-2">
            <Label>Observação (opcional)</Label>
            <Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={mode === "entrada" ? "Ex.: nota fiscal 1234" : mode === "ajuste" ? "Ex.: contagem de novembro" : ""} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={submit} disabled={saving}>{saving ? "Salvando..." : copy.button}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Recusar pedido ───────────────────────────────────────────────────────────────────────────────────────────────────

export function StockRefuseDialog({ open, description, saving, onClose, onSave }: {
  open: boolean;
  description: string;
  saving: boolean;
  onClose: () => void;
  onSave: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) setReason(""); }, [open]);
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Recusar pedido</DialogTitle>
          <DialogDescription>{description} O técnico vê o motivo.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label>Motivo (opcional)</Label>
          <Textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="Ex.: sem estoque, volte na sexta" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Voltar</Button>
          <Button variant="destructive" disabled={saving} onClick={() => onSave(reason.trim())}>{saving ? "Salvando..." : "Recusar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Devolver / dar baixa ──────────────────────────────────────────────────────────────────────────────────────────────

export function StockCloseDialog({ open, as, description, saving, onClose, onSave }: {
  open: boolean;
  as: ClosedAs;
  description: string;
  saving: boolean;
  onClose: () => void;
  onSave: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setNote(""); setError(""); } }, [open, as]);

  const baixa = as === "baixada";
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{baixa ? "Dar baixa (perdida/danificada)" : "Registrar devolução"}</DialogTitle>
          <DialogDescription>
            {description} {baixa ? "A ferramenta não volta ao estoque." : "A ferramenta volta ao estoque."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label>{baixa ? "O que aconteceu" : "Observação (opcional)"}</Label>
          <Textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder={baixa ? "Ex.: quebrou durante o reparo" : ""} />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button
            variant={baixa ? "destructive" : "default"}
            disabled={saving}
            onClick={() => {
              if (baixa && !note.trim()) return setError("Explique o motivo da baixa.");
              onSave(note.trim());
            }}
          >
            {saving ? "Salvando..." : baixa ? "Dar baixa" : "Registrar devolução"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
