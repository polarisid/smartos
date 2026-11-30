-- 43: o técnico SOLICITA material; quem entrega (e baixa do estoque) é o admin.
--    * Nova tabela stock_requests (pendente -> atendida | recusada | cancelada).
--    * O técnico deixa de poder lançar saída direto em stock_movements (continua devolvendo as ferramentas dele).
--    Ao atender, o painel cria a saída com o MESMO id da solicitação (reenviar não duplica). Idempotente.

CREATE TABLE IF NOT EXISTS public.stock_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unidade_id UUID REFERENCES public.unidades(id),
    item_id UUID NOT NULL REFERENCES public.stock_items(id) ON DELETE CASCADE,
    quantity NUMERIC(12, 3) NOT NULL CHECK (quantity > 0),
    technician_id TEXT NOT NULL,
    technician_name TEXT,
    note TEXT,
    requested_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'atendida', 'recusada', 'cancelada')),
    handled_at TIMESTAMP WITH TIME ZONE,
    handled_by_name TEXT,
    handled_note TEXT,
    delivered_qty NUMERIC(12, 3),
    created_by TEXT DEFAULT auth.uid()::text,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS stock_requests_status_idx ON public.stock_requests (unidade_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS stock_requests_tech_idx ON public.stock_requests (technician_id, requested_at DESC);

ALTER TABLE public.stock_requests ENABLE ROW LEVEL SECURITY;

-- Leitura: admin/master a unidade toda; técnico só as dele.
DROP POLICY IF EXISTS "stock_requests: leitura" ON public.stock_requests;
CREATE POLICY "stock_requests: leitura" ON public.stock_requests FOR SELECT USING (
    public.user_role() = 'master'
    OR (unidade_id = public.user_unidade_id() AND (public.user_role() = 'admin' OR technician_id = auth.uid()::text))
);
-- Criar: admin/master qualquer; técnico só a própria, pendente.
DROP POLICY IF EXISTS "stock_requests: registro" ON public.stock_requests;
CREATE POLICY "stock_requests: registro" ON public.stock_requests FOR INSERT WITH CHECK (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    OR (unidade_id = public.user_unidade_id() AND technician_id = auth.uid()::text AND created_by = auth.uid()::text AND status = 'pendente')
);
-- Atender/recusar: admin/master. O técnico só cancela a própria enquanto está pendente.
DROP POLICY IF EXISTS "stock_requests: tratar" ON public.stock_requests;
CREATE POLICY "stock_requests: tratar" ON public.stock_requests FOR UPDATE USING (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    OR (unidade_id = public.user_unidade_id() AND technician_id = auth.uid()::text AND status = 'pendente')
) WITH CHECK (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
    OR (unidade_id = public.user_unidade_id() AND technician_id = auth.uid()::text AND status = 'cancelada')
);
DROP POLICY IF EXISTS "stock_requests: apagar (admin)" ON public.stock_requests;
CREATE POLICY "stock_requests: apagar (admin)" ON public.stock_requests FOR DELETE USING (
    public.user_role() = 'master' OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

DROP TRIGGER IF EXISTS set_unidade_id ON public.stock_requests;
CREATE TRIGGER set_unidade_id BEFORE INSERT ON public.stock_requests FOR EACH ROW EXECUTE FUNCTION public.set_unidade_id_on_insert();

-- Motorista fica de fora (mesma regra das demais tabelas).
DROP POLICY IF EXISTS "driver: sem acesso" ON public.stock_requests;
CREATE POLICY "driver: sem acesso" ON public.stock_requests AS RESTRICTIVE FOR ALL TO authenticated
    USING (NOT public.is_driver()) WITH CHECK (NOT public.is_driver());

-- Técnico não lança mais a saída por conta própria: só admin/master registram movimentações.
DROP POLICY IF EXISTS "stock_movements: registro" ON public.stock_movements;
CREATE POLICY "stock_movements: registro" ON public.stock_movements FOR INSERT WITH CHECK (
    public.user_role() = 'master'
    OR (public.user_role() = 'admin' AND unidade_id = public.user_unidade_id())
);

NOTIFY pgrst, 'reload schema';
