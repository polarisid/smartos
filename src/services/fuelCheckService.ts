import { supabase } from "@/lib/supabase";
import type { FuelAiReading } from "@/lib/data";

export type FuelCheckResult = { reading?: FuelAiReading; checkedAt?: string; panelHash?: string; panelAfterHash?: string; receiptHash?: string };

async function call(body: Record<string, unknown>): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch("/api/vehicles/fuel-check", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Não foi possível conferir as fotos.");
  return data;
}

export const fuelCheckService = {
  /** Pede ao servidor para ler as fotos com IA. */
  read: (fuelLogId: string): Promise<FuelCheckResult> => call({ fuelLogId }),
  justify: (fuelLogId: string, justification: string): Promise<void> => call({ fuelLogId, justification }),
};
