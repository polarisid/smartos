// Regras de "fora da curva" do abastecimento. Puro (sem banco nem tela): o mesmo cálculo serve para o aviso no
// celular antes de salvar, para a conferência do admin e para o relatório. As ressalvas não são gravadas: são
// recalculadas a partir dos dados, então uma correção do admin já as atualiza.

import type { FuelAiReading, Vehicle, VehicleFuelLog, VehicleFuelType } from "./data";
import { computeFuelStats, type FuelLogStats } from "./vehicleFuel";

export type FuelFlag = { code: string; severity: "alta" | "media"; message: string };

export const DEFAULT_TOLERANCE_PCT = 20;
/** Diferença aceita entre o km digitado e o lido no painel. */
export const ODOMETER_AI_TOLERANCE_KM = 5;
const PRICE_ALERT = 0.12;
const PRICE_WINDOW_DAYS = 45;
const PRICE_MIN_SAMPLES = 3;
/** Etanol rende por volta de 70% da gasolina; usado quando o veículo flex não tem a referência de etanol. */
const ETHANOL_RATIO = 0.7;

const num = (n: number, digits = 1) => n.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const km = (n: number) => n.toLocaleString("pt-BR");
const brl = (n: number) => `R$ ${num(n, 2)}`;
const plateKey = (s?: string) => (s || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T12:00:00Z`) / 86400000);
const order = (a: VehicleFuelLog, b: VehicleFuelLog) =>
  a.fuelDate.localeCompare(b.fuelDate) || (a.createdAt || "9999").localeCompare(b.createdAt || "9999") || a.odometerKm - b.odometerKm;

function referenceFor(vehicle: Vehicle, type?: VehicleFuelType): number | undefined {
  if (vehicle.fuelType !== "flex") return vehicle.avgKml;
  const ethanol = vehicle.avgKmlEthanol ?? (vehicle.avgKml ? vehicle.avgKml * ETHANOL_RATIO : undefined);
  if (type === "gasolina") return vehicle.avgKml;
  return ethanol; // etanol, ou combustível não informado (a referência mais folgada)
}

/** km/l esperado de um trecho. Se o trecho mistura combustíveis, vale a menor referência (não acusa à toa). */
export function expectedKml(vehicle: Vehicle, segment: VehicleFuelLog[]): number | null {
  const refs = segment.map(l => referenceFor(vehicle, l.fuelType ?? l.aiReading?.receipt?.fuelType)).filter((r): r is number => !!r && r > 0);
  return refs.length ? Math.min(...refs) : null;
}

/** km/l por trecho, de todos os veículos (cada um com a sua sequência de tanques cheios). */
export function allFuelStats(logs: VehicleFuelLog[]): Map<string, FuelLogStats> {
  const byVehicle = new Map<string, VehicleFuelLog[]>();
  logs.forEach(l => byVehicle.set(l.vehicleId, [...(byVehicle.get(l.vehicleId) ?? []), l]));
  const all = new Map<string, FuelLogStats>();
  byVehicle.forEach(list => computeFuelStats(list).forEach((v, k) => all.set(k, v)));
  return all;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** O que a foto diz diferente do que foi digitado. */
function aiFlags(log: VehicleFuelLog, vehicle: Vehicle | undefined, reading: FuelAiReading): FuelFlag[] {
  const flags: FuelFlag[] = [];
  const add = (code: string, severity: FuelFlag["severity"], message: string) => flags.push({ code, severity, message });

  if (log.panelPath) {
    const read = reading.panel?.odometerKm;
    if (!reading.panel?.isDashboard || read == null) add("painel_ilegivel", "media", "A IA não conseguiu ler o hodômetro na foto do painel");
    else if (Math.abs(read - log.odometerKm) > ODOMETER_AI_TOLERANCE_KM) add("km_painel", "alta", `Painel mostra ${km(read)} km, mas foi informado ${km(log.odometerKm)} km`);
  }

  if (log.receiptPath) {
    const r = reading.receipt;
    if (!r?.isReceipt || (r.liters == null && r.totalValue == null)) {
      add("cupom_ilegivel", "media", "A IA não conseguiu ler o cupom");
      return flags;
    }
    if (r.liters != null && Math.abs(r.liters - log.liters) > Math.max(0.5, log.liters * 0.02)) add("litros_cupom", "alta", `Cupom mostra ${num(r.liters, 2)} L, mas foi informado ${num(log.liters, 2)} L`);
    if (r.totalValue != null && Math.abs(r.totalValue - log.totalValue) > 1) add("valor_cupom", "alta", `Cupom mostra ${brl(r.totalValue)}, mas foi informado ${brl(log.totalValue)}`);
    if (r.fuelType && log.fuelType && r.fuelType !== log.fuelType) add("combustivel_cupom", "media", `Cupom é de ${r.fuelType}, mas foi informado ${log.fuelType}`);
    if (r.date && Math.abs(dayNumber(r.date) - dayNumber(log.fuelDate)) > 1) add("data_cupom", "alta", `Cupom é de ${r.date.split("-").reverse().join("/")}, outro dia`);
    if (vehicle && plateKey(r.plate).length === 7 && plateKey(r.plate) !== plateKey(vehicle.plate)) add("placa_cupom", "alta", `Cupom saiu com a placa ${plateKey(r.plate)}`);
  }
  return flags;
}

/** Ressalvas de cada abastecimento (id -> lista; sem ressalva fica de fora). */
export function auditFuelLogs(logs: VehicleFuelLog[], vehicles: Map<string, Vehicle>): Map<string, FuelFlag[]> {
  const result = new Map<string, FuelFlag[]>();
  const sorted = [...logs].sort(order);
  const byId = new Map(logs.map(l => [l.id, l]));
  const stats = allFuelStats(logs);

  const previousOfVehicle = new Map<string, VehicleFuelLog>();
  const seenDocs = new Set<string>();
  const seenPhotos = new Set<string>();
  const seenValues = new Set<string>();

  for (const log of sorted) {
    const vehicle = vehicles.get(log.vehicleId);
    const flags: FuelFlag[] = [];
    const add = (code: string, severity: FuelFlag["severity"], message: string) => flags.push({ code, severity, message });

    if (log.proofRequired && (!log.panelPath || !log.receiptPath)) {
      add("sem_foto", "alta", !log.panelPath && !log.receiptPath ? "Sem foto do painel e do cupom" : !log.panelPath ? "Sem foto do painel" : "Sem foto do cupom");
    }
    if (log.aiReading) flags.push(...aiFlags(log, vehicle, log.aiReading));

    const prev = previousOfVehicle.get(log.vehicleId);
    if (prev) {
      const driven = log.odometerKm - prev.odometerKm;
      if (driven < 0) add("km_menor", "alta", `Hodômetro menor que o do abastecimento anterior (${km(prev.odometerKm)} km)`);
      else if (driven < 50 && log.liters > 15) add("km_curto", "media", `Só ${km(driven)} km desde o último abastecimento e já entraram ${num(log.liters)} L`);
    }

    if (vehicle?.tankLiters && log.liters > vehicle.tankLiters * 1.05) {
      add("tanque", "alta", `${num(log.liters)} L não cabem no tanque de ${num(vehicle.tankLiters, 0)} L`);
    }

    const st = stats.get(log.id);
    if (st && vehicle) {
      const expected = expectedKml(vehicle, st.segmentIds.map(id => byId.get(id)!));
      if (expected) {
        const tolerance = (vehicle.kmlTolerancePct ?? DEFAULT_TOLERANCE_PCT) / 100;
        const deficit = (expected - st.kml) / expected;
        if (deficit > tolerance) add("consumo", "alta", `Consumo de ${num(st.kml)} km/l, ${Math.round(deficit * 100)}% pior que a referência de ${num(expected)} km/l`);
        else if (st.kml > expected * 1.4) add("consumo_alto", "media", `Consumo de ${num(st.kml)} km/l é bom demais: confira o hodômetro ou se falta lançar um abastecimento`);
      }
    }

    const type = log.fuelType ?? log.aiReading?.receipt?.fuelType;
    if (type) {
      const day = dayNumber(log.fuelDate);
      const prices = logs
        .filter(o => o.id !== log.id && (o.fuelType ?? o.aiReading?.receipt?.fuelType) === type)
        .filter(o => { const d = day - dayNumber(o.fuelDate); return d >= 0 && d <= PRICE_WINDOW_DAYS; })
        .map(o => o.totalValue / o.liters);
      if (prices.length >= PRICE_MIN_SAMPLES) {
        const usual = median(prices);
        const price = log.totalValue / log.liters;
        if (price > usual * (1 + PRICE_ALERT)) add("preco", "media", `Litro a ${brl(price)}; o normal tem sido ${brl(usual)}`);
      }
    }

    // Repetições: a ressalva fica no lançamento mais novo.
    const doc = log.aiReading?.receipt?.documentKey;
    if (doc) {
      if (seenDocs.has(doc)) add("cupom_repetido", "alta", "Este cupom já foi usado em outro abastecimento");
      seenDocs.add(doc);
    }
    const hashes = [log.panelHash, log.receiptHash].filter((h): h is string => !!h);
    if (hashes.some(h => seenPhotos.has(h))) add("foto_repetida", "alta", "Foto idêntica à de outro abastecimento");
    hashes.forEach(h => seenPhotos.add(h));
    const valueKey = `${log.vehicleId}|${log.fuelDate}|${log.liters}|${log.totalValue}`;
    if (seenValues.has(valueKey)) add("duplicado", "alta", "Mesmo carro, dia, litros e valor de outro lançamento");
    seenValues.add(valueKey);

    previousOfVehicle.set(log.vehicleId, log);
    if (flags.length) result.set(log.id, flags);
  }
  return result;
}

export type FuelReviewState = "ok" | "conferir" | "aguardando_ia" | "aprovado" | "reprovado";

export function reviewState(log: VehicleFuelLog, flags: FuelFlag[] | undefined): FuelReviewState {
  if (log.reviewStatus) return log.reviewStatus;
  if (flags?.length) return "conferir";
  if ((log.panelPath || log.receiptPath) && !log.aiCheckedAt) return "aguardando_ia";
  return "ok";
}

// ── Relatório ─────────────────────────────────────────────────────────

export type FuelSummaryRow = {
  key: string;
  label: string;
  count: number;
  liters: number;
  value: number;
  avgValue: number;
  avgLiters: number;
  /** Só dos trechos medidos (entre dois tanques cheios). */
  km: number;
  kml: number | null;
  costPerKm: number | null;
  /** Combustível gasto além do esperado pela referência (0.15 = 15% a mais). */
  excess: number | null;
  /** Lançamentos com ressalva ainda sem conferência. */
  pending: number;
  /** Lançamentos com alguma ressalva, conferidos ou não. */
  flagged: number;
  rejected: number;
};

export type FuelPerson = { key: string; label: string };

/** Quem abasteceu: o motorista escolhido pelo admin; senão, quem lançou. */
export function fuelPerson(log: VehicleFuelLog, driverNames: Map<string, string>): FuelPerson {
  if (log.driverId) return { key: `d:${log.driverId}`, label: driverNames.get(log.driverId) ?? "Motorista removido" };
  if (log.createdByName) return { key: log.createdBy ? `u:${log.createdBy}` : `n:${log.createdByName}`, label: log.createdByName };
  return { key: "?", label: "Não informado" };
}

type SummaryInput = {
  /** Todos os abastecimentos carregados (o trecho pode começar antes do período). */
  logs: VehicleFuelLog[];
  /** Os do período do relatório. */
  periodIds: Set<string>;
  vehicles: Map<string, Vehicle>;
  flags: Map<string, FuelFlag[]>;
  group: (log: VehicleFuelLog) => FuelPerson;
  /** Por pessoa: o trecho só conta se todos os abastecimentos dele são da mesma pessoa. */
  wholeSegmentOnly: boolean;
};

export function summarizeFuel({ logs, periodIds, vehicles, flags, group, wholeSegmentOnly }: SummaryInput): FuelSummaryRow[] {
  const stats = allFuelStats(logs);
  const byId = new Map(logs.map(l => [l.id, l]));
  type Acc = FuelSummaryRow & { segLiters: number; segValue: number; expLiters: number; expActual: number };
  const rows = new Map<string, Acc>();

  for (const log of logs) {
    if (!periodIds.has(log.id)) continue;
    const { key, label } = group(log);
    let row = rows.get(key);
    if (!row) {
      row = { key, label, count: 0, liters: 0, value: 0, avgValue: 0, avgLiters: 0, km: 0, kml: null, costPerKm: null, excess: null, pending: 0, flagged: 0, rejected: 0, segLiters: 0, segValue: 0, expLiters: 0, expActual: 0 };
      rows.set(key, row);
    }
    row.count++;
    row.liters += log.liters;
    row.value += log.totalValue;
    if (flags.has(log.id)) row.flagged++;
    if (flags.has(log.id) && !log.reviewStatus) row.pending++;
    if (log.reviewStatus === "reprovado") row.rejected++;

    const st = stats.get(log.id);
    if (!st) continue;
    const segment = st.segmentIds.map(id => byId.get(id)!);
    if (wholeSegmentOnly && segment.some(l => group(l).key !== key)) continue;
    row.km += st.kmSincePrev;
    row.segLiters += st.litersSincePrev;
    row.segValue += st.costPerKm * st.kmSincePrev;
    const vehicle = vehicles.get(log.vehicleId);
    const expected = vehicle ? expectedKml(vehicle, segment) : null;
    if (expected) {
      row.expLiters += st.kmSincePrev / expected;
      row.expActual += st.litersSincePrev;
    }
  }

  return [...rows.values()]
    .map(({ segLiters, segValue, expLiters, expActual, ...row }) => ({
      ...row,
      avgValue: row.value / row.count,
      avgLiters: row.liters / row.count,
      kml: segLiters > 0 ? row.km / segLiters : null,
      costPerKm: row.km > 0 ? segValue / row.km : null,
      excess: expLiters > 0 ? expActual / expLiters - 1 : null,
    }))
    .sort((a, b) => b.value - a.value);
}

// ── Leitura da IA ─────────────────────────────────────────────────────

function toNumber(v: unknown, thousandsDot = false): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : undefined;
  if (typeof v !== "string") return undefined;
  let s = v.replace(/[^\d.,]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (thousandsDot) s = s.replace(/\./g, "");
  const n = Number(s);
  return s && Number.isFinite(n) && n > 0 ? n : undefined;
}

const toText = (v: unknown, max = 80) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** Transforma o JSON devolvido pela IA em uma leitura confiável (o que vier estranho é descartado). */
export function normalizeFuelReading(raw: any, sent: { panel: boolean; receipt: boolean }): FuelAiReading {
  const reading: FuelAiReading = {};
  if (sent.panel) {
    const p = raw?.panel ?? {};
    const odometer = toNumber(p.odometerKm, true);
    reading.panel = { isDashboard: p.isDashboard === true, ...(odometer != null ? { odometerKm: Math.floor(odometer) } : {}) };
  }
  if (sent.receipt) {
    const r = raw?.receipt ?? {};
    const type = toText(r.fuelType)?.toLowerCase();
    const date = toText(r.date);
    const doc = toText(r.documentKey, 60)?.replace(/\s+/g, "");
    const entries = {
      liters: toNumber(r.liters),
      totalValue: toNumber(r.totalValue),
      fuelType: type && ["gasolina", "etanol", "diesel", "gnv"].includes(type) ? (type as VehicleFuelType) : undefined,
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
      plate: toText(r.plate, 10),
      // Número curto repete entre postos; só vale como identidade com pelo menos 6 caracteres.
      documentKey: doc && doc.length >= 6 ? doc : undefined,
      station: toText(r.station),
    };
    reading.receipt = { isReceipt: r.isReceipt === true, ...Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== undefined)) };
  }
  return reading;
}
