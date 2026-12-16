import { supabase } from "@/lib/supabase";
import { imageExt } from "@/lib/imageCompression";
import { type Vehicle, type VehicleKmLog, type VehicleFuelLog, type VehicleFuelType, type VehicleOwnership } from "@/lib/data";

type VehicleInput = Omit<Vehicle, 'id'>;
// id opcional: o celular gera o id antes de enviar, assim reenviar o mesmo registro (fila offline) não duplica.
type KmLogInput = Omit<VehicleKmLog, 'id'> & { id?: string };
type FuelLogInput = Omit<VehicleFuelLog, 'id'> & { id?: string };

const vehicleFromDb = (row: any): Vehicle => ({
  id: row.id,
  plate: row.plate,
  model: row.model ?? undefined,
  fuelType: (row.fuel_type ?? undefined) as VehicleFuelType | undefined,
  avgKml: row.avg_kml != null ? Number(row.avg_kml) : undefined,
  currentOdometerKm: row.current_odometer_km ?? undefined,
  isActive: row.is_active !== false,
  notes: row.notes ?? undefined,
  ownership: (row.ownership === 'locada' ? 'locada' : 'propria') as VehicleOwnership,
  rentalCompany: row.rental_company ?? undefined,
  rentalStartOdometerKm: row.rental_start_odometer_km ?? undefined,
  rentalKmLimit: row.rental_km_limit ?? undefined,
  rentalEndDate: row.rental_end_date ?? undefined,
  avgKmlEthanol: row.avg_kml_ethanol != null ? Number(row.avg_kml_ethanol) : undefined,
  tankLiters: row.tank_liters != null ? Number(row.tank_liters) : undefined,
  kmlTolerancePct: row.kml_tolerance_pct != null ? Number(row.kml_tolerance_pct) : undefined,
});

const vehicleToDb = (v: Partial<VehicleInput>) => ({
  ...(v.plate !== undefined && { plate: v.plate }),
  ...(v.model !== undefined && { model: v.model || null }),
  ...(v.fuelType !== undefined && { fuel_type: v.fuelType || null }),
  ...(v.avgKml !== undefined && { avg_kml: v.avgKml ?? null }),
  ...(v.currentOdometerKm !== undefined && { current_odometer_km: v.currentOdometerKm ?? null }),
  ...(v.isActive !== undefined && { is_active: v.isActive }),
  ...(v.notes !== undefined && { notes: v.notes || null }),
  ...(v.ownership !== undefined && { ownership: v.ownership }),
  ...(v.rentalCompany !== undefined && { rental_company: v.rentalCompany || null }),
  // 'in': undefined explícito limpa a coluna (ex.: veículo locado que voltou a ser próprio).
  ...('rentalStartOdometerKm' in v && { rental_start_odometer_km: v.rentalStartOdometerKm ?? null }),
  ...('rentalKmLimit' in v && { rental_km_limit: v.rentalKmLimit ?? null }),
  ...(v.rentalEndDate !== undefined && { rental_end_date: v.rentalEndDate || null }),
  ...('avgKmlEthanol' in v && { avg_kml_ethanol: v.avgKmlEthanol ?? null }),
  ...('tankLiters' in v && { tank_liters: v.tankLiters ?? null }),
  ...('kmlTolerancePct' in v && { kml_tolerance_pct: v.kmlTolerancePct ?? null }),
});

const logFromDb = (row: any): VehicleKmLog => ({
  id: row.id,
  vehicleId: row.vehicle_id,
  routeId: row.route_id ?? undefined,
  driverId: row.driver_id ?? undefined,
  logDate: row.log_date,
  odometerStart: row.odometer_start,
  odometerEnd: row.odometer_end ?? undefined,
  notes: row.notes ?? undefined,
  createdByName: row.created_by_name ?? undefined,
  createdBy: row.created_by ?? undefined,
  takenAt: row.taken_at ?? undefined,
  returnedAt: row.returned_at ?? undefined,
  returnNotes: row.return_notes ?? undefined,
});

const fuelLogFromDb = (row: any): VehicleFuelLog => ({
  id: row.id,
  vehicleId: row.vehicle_id,
  driverId: row.driver_id ?? undefined,
  fuelDate: row.fuel_date,
  odometerKm: row.odometer_km,
  liters: Number(row.liters),
  totalValue: Number(row.total_value),
  fuelType: (row.fuel_type ?? undefined) as VehicleFuelType | undefined,
  fullTank: row.full_tank !== false,
  station: row.station ?? undefined,
  routeId: row.route_id ?? undefined,
  latitude: row.latitude ?? undefined,
  longitude: row.longitude ?? undefined,
  locationAccuracyM: row.location_accuracy_m != null ? Number(row.location_accuracy_m) : undefined,
  notes: row.notes ?? undefined,
  createdByName: row.created_by_name ?? undefined,
  createdBy: row.created_by ?? undefined,
  createdAt: row.created_at ?? undefined,
  panelPath: row.panel_path ?? undefined,
  panelAfterPath: row.panel_after_path ?? undefined,
  receiptPath: row.receipt_path ?? undefined,
  receiptNfce: row.receipt_nfce?.key ? { key: row.receipt_nfce.key, ...(row.receipt_nfce.url ? { url: row.receipt_nfce.url } : {}) } : undefined,
  receiptNfceChecked: row.receipt_nfce != null,
  photoTimes: row.photo_times ?? undefined,
  justification: row.justification ?? undefined,
  aiReading: row.ai_reading ?? undefined,
  aiCheckedAt: row.ai_checked_at ?? undefined,
  panelHash: row.panel_hash ?? undefined,
  panelAfterHash: row.panel_after_hash ?? undefined,
  receiptHash: row.receipt_hash ?? undefined,
  reviewStatus: row.review_status ?? undefined,
  reviewNote: row.review_note ?? undefined,
  reviewedAt: row.reviewed_at ?? undefined,
  reviewedByName: row.reviewed_by_name ?? undefined,
  proofRequired: row.proof_required === true,
});

const FUEL_BUCKET = 'vehicle-fuel-proofs';

// 23505 = violação de unicidade (placa repetida na unidade).
export const DUPLICATE_PLATE_CODE = '23505';

// Reenvio de um registro que já tinha subido (a resposta se perdeu): a chave primária repetida significa "já está salvo".
const isAlreadySaved = (error: any) => error?.code === DUPLICATE_PLATE_CODE;

export const vehicleService = {
  async getAll(unidadeId?: string | null): Promise<Vehicle[]> {
    let query = supabase.from('vehicles').select('*').order('plate', { ascending: true });
    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(vehicleFromDb);
  },

  // unidadeId: obrigatório na prática pro master (o gatilho do banco só preenche a unidade de quem não é master).
  async create(data: VehicleInput, unidadeId?: string | null): Promise<string> {
    const { data: row, error } = await supabase
      .from('vehicles')
      .insert({ ...vehicleToDb(data), ...(unidadeId ? { unidade_id: unidadeId } : {}) } as any)
      .select('id')
      .single();
    if (error) throw error;
    return row.id;
  },

  async update(id: string, data: Partial<VehicleInput>): Promise<void> {
    const { error } = await supabase.from('vehicles').update(vehicleToDb(data)).eq('id', id);
    if (error) throw error;
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('vehicles').delete().eq('id', id);
    if (error) throw error;
  },

  /** Registros de km, do mais recente para o mais antigo. */
  async getKmLogs(unidadeId?: string | null, opts?: { vehicleId?: string; limit?: number; createdBy?: string; onlyOpen?: boolean }): Promise<VehicleKmLog[]> {
    let query = supabase
      .from('vehicle_km_logs')
      .select('*')
      .order('log_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(opts?.limit ?? 300);
    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    if (opts?.vehicleId) query = query.eq('vehicle_id', opts.vehicleId);
    if (opts?.createdBy) query = query.eq('created_by', opts.createdBy);
    if (opts?.onlyOpen) query = query.is('odometer_end', null);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(logFromDb);
  },

  async createKmLog(data: KmLogInput, unidadeId?: string | null): Promise<string> {
    const { data: row, error } = await supabase
      .from('vehicle_km_logs')
      .insert({
        ...(data.id ? { id: data.id } : {}),
        vehicle_id: data.vehicleId,
        route_id: data.routeId || null,
        driver_id: data.driverId || null,
        log_date: data.logDate,
        odometer_start: data.odometerStart,
        odometer_end: data.odometerEnd ?? null,
        notes: data.notes || null,
        created_by_name: data.createdByName || null,
        // Hora em que o motorista realmente pegou (pode ser anterior ao envio, se estava sem internet).
        ...(data.takenAt ? { taken_at: data.takenAt } : {}),
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select('id')
      .single();
    if (error) {
      if (data.id && isAlreadySaved(error)) return data.id;
      throw error;
    }
    return row.id;
  },

  /** Fecha um registro em aberto informando o hodômetro de chegada (e, na devolução do motorista, o horário e a observação). */
  async closeKmLog(id: string, odometerEnd: number, opts?: { returnedAt?: string; returnNotes?: string }): Promise<void> {
    const { error } = await supabase.from('vehicle_km_logs').update({
      odometer_end: odometerEnd,
      ...(opts?.returnedAt ? { returned_at: opts.returnedAt } : {}),
      ...(opts?.returnNotes ? { return_notes: opts.returnNotes } : {}),
    }).eq('id', id);
    if (error) throw error;
  },

  /** Admin escolhe (ou tira) a rota de um uso já registrado. */
  async setKmLogRoute(id: string, routeId: string | null): Promise<void> {
    const { error } = await supabase.from('vehicle_km_logs').update({ route_id: routeId }).eq('id', id);
    if (error) throw error;
  },

  async removeKmLog(id: string): Promise<void> {
    const { error } = await supabase.from('vehicle_km_logs').delete().eq('id', id);
    if (error) throw error;
  },

  /** Abastecimentos, do mais recente para o mais antigo. */
  async getFuelLogs(unidadeId?: string | null, opts?: { vehicleId?: string; limit?: number }): Promise<VehicleFuelLog[]> {
    let query = supabase
      .from('vehicle_fuel_logs')
      .select('*')
      .order('fuel_date', { ascending: false })
      .order('odometer_km', { ascending: false })
      .limit(opts?.limit ?? 500);
    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    if (opts?.vehicleId) query = query.eq('vehicle_id', opts.vehicleId);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map(fuelLogFromDb);
  },

  async createFuelLog(data: FuelLogInput, unidadeId?: string | null): Promise<string> {
    const { data: row, error } = await supabase
      .from('vehicle_fuel_logs')
      .insert({
        ...(data.id ? { id: data.id } : {}),
        vehicle_id: data.vehicleId,
        driver_id: data.driverId || null,
        fuel_date: data.fuelDate,
        odometer_km: data.odometerKm,
        liters: data.liters,
        total_value: data.totalValue,
        fuel_type: data.fuelType || null,
        full_tank: data.fullTank,
        station: data.station || null,
        route_id: data.routeId || null,
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        location_accuracy_m: data.locationAccuracyM ?? null,
        notes: data.notes || null,
        created_by_name: data.createdByName || null,
        // Só quando há valor: lançamentos sem foto não dependem das colunas novas.
        ...(data.panelPath ? { panel_path: data.panelPath } : {}),
        ...(data.receiptPath ? { receipt_path: data.receiptPath } : {}),
        // Colunas da migration 54: só vão quando há valor (lançamento antigo da fila continua subindo sem elas).
        ...(data.panelAfterPath ? { panel_after_path: data.panelAfterPath } : {}),
        // Migration 59: só vai quando o QR Code do cupom foi lido.
        ...(data.receiptNfce?.key ? { receipt_nfce: data.receiptNfce } : {}),
        ...(data.photoTimes && Object.keys(data.photoTimes).length ? { photo_times: data.photoTimes } : {}),
        ...(data.justification ? { justification: data.justification } : {}),
        ...(unidadeId ? { unidade_id: unidadeId } : {}),
      } as any)
      .select('id')
      .single();
    if (error) {
      if (data.id && isAlreadySaved(error)) return data.id;
      throw error;
    }
    return row.id;
  },

  /** Envia a foto de um abastecimento e devolve o caminho. Reenviar a mesma (fila offline) não é erro. */
  async uploadFuelPhoto(file: Blob, target: { unidadeId: string | null; vehicleId: string; logId: string; kind: 'painel' | 'painel-depois' | 'cupom' }): Promise<string> {
    const path = `${target.unidadeId || 'sem-unidade'}/${target.vehicleId}/${target.logId}-${target.kind}.${imageExt(file.type)}`;
    const { error } = await supabase.storage.from(FUEL_BUCKET).upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
    if (error && !/already exists|duplicate/i.test(error.message)) throw error;
    return path;
  },

  // Link temporário (1 h): o bucket é privado.
  async getFuelPhotoUrl(path: string): Promise<string> {
    const { data, error } = await supabase.storage.from(FUEL_BUCKET).createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) throw error || new Error('Não foi possível abrir a foto.');
    return data.signedUrl;
  },

  /**
   * Conferência do admin: decisão e, se preciso, correção dos números. .select: a RLS barra sem dar erro
   * (0 linhas), e aqui isso vira erro.
   */
  /** Admin: grava a nota achada no cupom (ou {"checked": true} = analisado, sem nota fiscal). */
  async setFuelReceiptNfce(id: string, ref: { key: string; url?: string } | null): Promise<void> {
    const { data, error } = await supabase.from('vehicle_fuel_logs').update({ receipt_nfce: ref ?? { checked: true } } as any).eq('id', id).select('id');
    if (error) throw error;
    if (!data || data.length === 0) throw new Error('A nota não foi gravada (sem permissão ou abastecimento removido).');
  },

  async reviewFuelLog(id: string, patch: {
    status: 'aprovado' | 'reprovado' | null; note?: string; byName?: string;
    odometerKm?: number; liters?: number; totalValue?: number;
  }): Promise<void> {
    const { data, error } = await supabase.from('vehicle_fuel_logs').update({
      review_status: patch.status,
      review_note: patch.note || null,
      reviewed_at: patch.status ? new Date().toISOString() : null,
      reviewed_by_name: patch.status ? patch.byName || null : null,
      ...(patch.odometerKm !== undefined && { odometer_km: patch.odometerKm }),
      ...(patch.liters !== undefined && { liters: patch.liters }),
      ...(patch.totalValue !== undefined && { total_value: patch.totalValue }),
    } as any).eq('id', id).select('id');
    if (error) throw error;
    if (!data || data.length === 0) throw new Error('A conferência não foi salva (sem permissão ou registro removido).');
  },

  async removeFuelLog(id: string): Promise<void> {
    const { data, error } = await supabase.from('vehicle_fuel_logs').delete().eq('id', id).select('id');
    if (error) throw error;
    if (!data || data.length === 0) throw new Error('O abastecimento não foi apagado (sem permissão ou já removido).');
  },
};
