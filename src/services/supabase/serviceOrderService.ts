import { supabase } from "@/lib/supabase";
import { type ServiceOrder } from "@/lib/data";
import { chunk } from '@/lib/routeQueries';

export const serviceOrderService = {
  async getPaginated(pageSize: number = 10, offset: number = 0, statusFilter?: 'abertas' | 'fechadas', unidadeId?: string | null): Promise<{ orders: ServiceOrder[], lastDoc: any, hasMore: boolean }> {
    let query = supabase
      .from('service_orders')
      .select('*')
      .order('date', { ascending: false });

    if (statusFilter === 'abertas') {
      query = query.eq('is_finalized', false);
    } else if (statusFilter === 'fechadas') {
      query = query.eq('is_finalized', true);
    }

    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    // Pede uma linha a mais só para saber se há próxima página. Contar o total (count: 'exact') obrigava o banco a
    // conferir a permissão em todas as OS da unidade a cada abertura da tela.
    query = query.range(offset, offset + pageSize);

    const { data, error } = await query;

    if (error) throw error;

    const hasMore = (data || []).length > pageSize;

    // Convert from snake_case to camelCase
    const orders = (data || []).slice(0, pageSize).map(this.mapFromDb);

    return {
      orders,
      lastDoc: offset + pageSize, // Supabase uses offset instead of lastDoc for pagination
      hasMore
    };
  },

  async getRecentOrders(limitCount: number = 5, unidadeId?: string | null): Promise<ServiceOrder[]> {
    // O servidor limita cada resposta a 1000 linhas: pedir .limit(2000) devolvia só 1000 em silêncio.
    // Pagina até completar `limitCount` (ou acabarem as OS).
    const step = 1000;
    const all: any[] = [];
    for (let from = 0; from < limitCount; from += step) {
      const to = Math.min(from + step, limitCount) - 1;
      let query = supabase.from('service_orders').select('*').order('date', { ascending: false }).order('id', { ascending: true }).range(from, to);
      if (unidadeId) query = query.eq('unidade_id', unidadeId);
      const { data, error } = await query;

      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < to - from + 1) break;
    }
    return all.map(this.mapFromDb);
  },

  // Últimas OS lançadas por um técnico, de qualquer mês (tela "Minha Produção").
  async getRecentByTechnician(technicianId: string, limitCount: number = 7, unidadeId?: string | null): Promise<ServiceOrder[]> {
    let query = supabase
      .from('service_orders')
      .select('*')
      .eq('technician_id', technicianId)
      .order('date', { ascending: false })
      .limit(limitCount);
    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    const { data, error } = await query;

    if (error) throw error;
    return (data || []).map(this.mapFromDb);
  },

  async getOrdersSince(daysAgo: number): Promise<ServiceOrder[]> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysAgo);
    
    const { data, error } = await supabase
        .from('service_orders')
        .select('*')
        .gte('date', cutoff.toISOString())
        .order('date', { ascending: false });
        
    if (error) throw error;
    return data.map(this.mapFromDb);
  },

  // OS de um técnico num período (tela "Minha Produção"). Filtra no banco em vez
  // de baixar as últimas N OS da unidade e filtrar no aparelho.
  async getByTechnicianInRange(technicianId: string, start: Date, end: Date): Promise<ServiceOrder[]> {
    const { data, error } = await supabase
        .from('service_orders')
        .select('*')
        .eq('technician_id', technicianId)
        .gte('date', start.toISOString())
        .lte('date', end.toISOString())
        .order('date', { ascending: false });

    if (error) throw error;
    return data.map(this.mapFromDb);
  },

  // unidadeId: sem ele traz as OS de todas as unidades que o usuário enxerga (o master vê todas).
  async getByDateRange(start: Date, end: Date, unidadeId?: string | null): Promise<ServiceOrder[]> {
    // O servidor limita cada resposta a 1000 linhas: pagina pra não cortar meses grandes em silêncio.
    const step = 1000;
    const all: any[] = [];
    for (let from = 0; ; from += step) {
      let query = supabase
          .from('service_orders')
          .select('*')
          .gte('date', start.toISOString())
          .lte('date', end.toISOString())
          .order('date', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + step - 1);
      if (unidadeId) query = query.eq('unidade_id', unidadeId);
      const { data, error } = await query;

      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < step) break;
    }
    return all.map(this.mapFromDb);
  },

  // `since`: só traz OS desta data em diante. Telas que filtram por janela (ex.: últimos 30/60 dias)
  // devem passá-la, em vez de baixar o histórico inteiro a cada atualização.
  async getAll(unidadeId?: string | null, since?: Date): Promise<ServiceOrder[]> {
    let allOrders: any[] = [];
    let from = 0;
    const step = 1000;
    let hasMore = true;

    while (hasMore) {
      let query = supabase.from('service_orders').select('*').order('date', { ascending: false }).range(from, from + step - 1);
      if (unidadeId) query = query.eq('unidade_id', unidadeId);
      if (since) query = query.gte('date', since.toISOString());
      const { data, error } = await query;

      if (error) throw error;
      
      if (data && data.length > 0) {
        allOrders = [...allOrders, ...data];
        from += step;
      } else {
        hasMore = false;
      }

      if (data && data.length < step) {
          hasMore = false;
      }
    }

    return allOrders.map(this.mapFromDb);
  },

  // Contagem de uso de cada código de sintoma/reparo por tipo de equipamento,
  // pra sugerir os "mais usados" no formulário de lançamento rápido. O banco já
  // devolve a contagem pronta (migração 56); sem ela, conta aqui lendo as 3 colunas.
  async getCodeUsageCounts(): Promise<{
    symptom: Record<string, Record<string, number>>;
    repair: Record<string, Record<string, number>>;
  }> {
    const symptom: Record<string, Record<string, number>> = {};
    const repair: Record<string, Record<string, number>> = {};

    const counted = await supabase.rpc('service_order_code_usage');
    if (!counted.error) {
      for (const [eq, kind, code, uses] of (counted.data || []) as [string, string, string, number][]) {
        const target = kind === 'symptom' ? symptom : repair;
        target[eq] = target[eq] || {};
        target[eq][code] = Number(uses);
      }
      return { symptom, repair };
    }
    // PGRST202 / 42883 = a função ainda não existe no banco. Qualquer outro erro é de verdade.
    if (counted.error.code !== 'PGRST202' && counted.error.code !== '42883') throw counted.error;

    let from = 0;
    const step = 1000;
    let hasMore = true;

    while (hasMore) {
      const { data, error } = await supabase
        .from('service_orders')
        .select('equipment_type, symptom_code, repair_code')
        .range(from, from + step - 1);

      if (error) throw error;

      for (const row of data || []) {
        const eq = row.equipment_type;
        if (!eq) continue;
        if (row.symptom_code) {
          symptom[eq] = symptom[eq] || {};
          symptom[eq][row.symptom_code] = (symptom[eq][row.symptom_code] || 0) + 1;
        }
        if (row.repair_code) {
          repair[eq] = repair[eq] || {};
          repair[eq][row.repair_code] = (repair[eq][row.repair_code] || 0) + 1;
        }
      }

      if (!data || data.length < step) hasMore = false;
      else from += step;
    }

    return { symptom, repair };
  },

  async getOpenOrders(limitCount: number = 5): Promise<ServiceOrder[]> {
    const { data, error } = await supabase
      .from('service_orders')
      .select('*')
      .eq('is_finalized', false)
      .order('date', { ascending: false })
      .limit(limitCount);

    if (error) throw error;
    return data.map(this.mapFromDb);
  },

  async getOrdersByTechnician(technicianId: string): Promise<ServiceOrder[]> {
    const { data, error } = await supabase
      .from('service_orders')
      .select('*')
      .eq('technician_id', technicianId)
      .order('date', { ascending: false });

    if (error) throw error;
    return data.map(this.mapFromDb);
  },

  async create(data: Omit<ServiceOrder, 'id'>): Promise<string> {
    const generatedId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : (Math.random().toString(36).substring(2, 15) + Date.now().toString(36));
    const dbData = {
      id: generatedId,
      ...this.mapToDb(data as ServiceOrder)
    };
    const { data: newDoc, error } = await supabase
      .from('service_orders')
      .insert(dbData)
      .select()
      .single();

    if (error) throw error;
    return newDoc.id;
  },

  async update(id: string, data: Partial<ServiceOrder>): Promise<void> {
    const dbData = this.mapToDb(data as ServiceOrder);
    const { error } = await supabase
      .from('service_orders')
      .update(dbData)
      .eq('id', id);

    if (error) throw error;
  },

  // Desconsidera (ou volta a considerar) o lançamento na rota, mantendo o registro. Exige a coluna
  // ignore_in_route (migração 24).
  async setIgnoreInRoute(id: string, ignore: boolean): Promise<void> {
    const { error } = await supabase.from('service_orders').update({ ignore_in_route: ignore }).eq('id', id);
    if (error) {
      if ((error as any).code === 'PGRST204') throw new Error('O banco ainda não tem essa opção. Aplique a migração 24 (ignore_in_route).');
      throw error;
    }
  },

  async updateStatus(id: string, isFinalized: boolean, pendingReason?: string): Promise<void> {
    const updateData: any = { is_finalized: isFinalized };
    if (!isFinalized && pendingReason) {
      updateData.pending_reason = pendingReason;
    } else if (isFinalized) {
      updateData.pending_reason = null;
    }

    const { error } = await supabase
      .from('service_orders')
      .update(updateData)
      .eq('id', id);

    if (error) throw error;
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase
      .from('service_orders')
      .delete()
      .eq('id', id);

    if (error) throw error;
  },

  async searchByNumber(prefix: string, unidadeId?: string | null): Promise<ServiceOrder[]> {
    const run = async (exact: boolean) => {
      let query = supabase.from('service_orders').select('*').order('date', { ascending: false }).limit(20);
      query = exact ? query.eq('service_order_number', prefix) : query.ilike('service_order_number', `${prefix}%`);
      if (unidadeId) query = query.eq('unidade_id', unidadeId);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    };
    // Número completo primeiro: a igualdade vai direto na OS. A busca pelo começo (ilike) passa por todas as OS da
    // unidade, então só roda quando o número exato não existe.
    let rows = await run(true);
    if (rows.length === 0) rows = await run(false);
    return rows.map(this.mapFromDb);
  },

  // OS lançadas com peça "de outra OS" (marca "[da OS N]" em peça trocada): serve para a OS de origem mostrar o que cedeu.
  async getBorrowingOrders(unidadeId?: string | null): Promise<ServiceOrder[]> {
    let query = supabase
      .from('service_orders')
      .select('*')
      .ilike('replaced_part', '%[da OS %')
      .order('date', { ascending: false })
      .limit(1000);
    if (unidadeId) query = query.eq('unidade_id', unidadeId);
    const { data, error } = await query;

    if (error) throw error;
    return (data || []).map(this.mapFromDb);
  },

  // Em lotes: o filtro .in() vai na URL, e uma lista grande de números estoura o tamanho dela.
  // Até 6 lotes ao mesmo tempo, para telas com milhares de paradas não esperarem um lote por vez.
  async getByNumbers(numbers: string[]): Promise<ServiceOrder[]> {
    const groups = chunk(Array.from(new Set(numbers.filter(Boolean))), 200);
    const rows: any[] = [];
    let next = 0;
    const worker = async () => {
      while (next < groups.length) {
        const group = groups[next++];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase
            .from('service_orders')
            .select('*')
            .in('service_order_number', group)
            .order('date', { ascending: false })
            .order('id', { ascending: true })
            .range(from, from + 999);

          if (error) throw error;
          rows.push(...(data || []));
          if (!data || data.length < 1000) break;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, groups.length) }, worker));
    // Os lotes chegam fora de ordem: devolve da mais recente para a mais antiga.
    return rows.map(this.mapFromDb).sort((a, b) => b.date.getTime() - a.date.getTime());
  },

  // Só as colunas que os painéis somam, de um período. Sem `since`, o histórico inteiro (ainda sem os textos longos).
  async getSummaryRows(unidadeId?: string | null, since?: Date | null, until?: Date | null): Promise<ServiceOrder[]> {
    const rows: any[] = [];
    for (let from = 0; ; from += 1000) {
      let query = supabase
        .from('service_orders')
        .select('id, technician_id, service_order_number, date, service_type, equipment_type, is_finalized, ignore_in_route, cleaning_performed, samsung_budget_approved, samsung_budget_value')
        .order('date', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + 999);
      if (unidadeId) query = query.eq('unidade_id', unidadeId);
      if (since) query = query.gte('date', since.toISOString());
      if (until) query = query.lte('date', until.toISOString());
      const { data, error } = await query;

      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return rows.map(this.mapFromDb);
  },

  // Helpers to map between DB snake_case and app camelCase
  mapFromDb(row: any): ServiceOrder {
    return {
      id: row.id,
      technicianId: row.technician_id,
      serviceOrderNumber: row.service_order_number,
      date: new Date(row.date),
      equipmentType: row.equipment_type,
      serviceType: row.service_type,
      samsungRepairType: row.samsung_repair_type,
      samsungBudgetApproved: row.samsung_budget_approved,
      samsungBudgetValue: row.samsung_budget_value,
      symptomCode: row.symptom_code,
      repairCode: row.repair_code,
      defectFound: row.defect_found,
      partsRequested: row.parts_requested,
      productCollectedOrInstalled: row.product_collected_or_installed,
      collectionType: row.collection_type,
      replacedPart: row.replaced_part,
      observations: row.observations,
      cleaningPerformed: row.cleaning_performed,
      isFinalized: row.is_finalized,
      pendingReason: row.pending_reason,
      ignoreInRoute: row.ignore_in_route === true,
    };
  },

  mapToDb(obj: Partial<ServiceOrder>): any {
    const row: any = {};
    if (obj.technicianId !== undefined) row.technician_id = obj.technicianId;
    if (obj.serviceOrderNumber !== undefined) row.service_order_number = obj.serviceOrderNumber;
    if (obj.date !== undefined) row.date = obj.date instanceof Date ? obj.date.toISOString() : obj.date;
    if (obj.equipmentType !== undefined) row.equipment_type = obj.equipmentType;
    if (obj.serviceType !== undefined) row.service_type = obj.serviceType;
    if (obj.samsungRepairType !== undefined) row.samsung_repair_type = obj.samsungRepairType;
    if (obj.samsungBudgetApproved !== undefined) row.samsung_budget_approved = obj.samsungBudgetApproved;
    if (obj.samsungBudgetValue !== undefined) row.samsung_budget_value = obj.samsungBudgetValue;
    if (obj.symptomCode !== undefined) row.symptom_code = obj.symptomCode;
    if (obj.repairCode !== undefined) row.repair_code = obj.repairCode;
    if (obj.defectFound !== undefined) row.defect_found = obj.defectFound;
    if (obj.partsRequested !== undefined) row.parts_requested = obj.partsRequested;
    if (obj.productCollectedOrInstalled !== undefined) row.product_collected_or_installed = obj.productCollectedOrInstalled;
    if (obj.collectionType !== undefined) row.collection_type = obj.collectionType;
    if (obj.replacedPart !== undefined) row.replaced_part = obj.replacedPart;
    if (obj.observations !== undefined) row.observations = obj.observations;
    if (obj.cleaningPerformed !== undefined) row.cleaning_performed = obj.cleaningPerformed;
    if (obj.isFinalized !== undefined) row.is_finalized = obj.isFinalized;
    if (obj.pendingReason !== undefined) row.pending_reason = obj.pendingReason;
    if (obj.ignoreInRoute !== undefined) row.ignore_in_route = !!obj.ignoreInRoute;
    return row;
  }
};
