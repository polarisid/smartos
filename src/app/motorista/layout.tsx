"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CloudUpload, Loader2, LogOut } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { QueryCachePersistence } from "@/components/QueryCachePersistence";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useVehicleQueue } from "@/hooks/useVehicleQueue";
import { flushVehicleQueue } from "@/lib/offlineVehicleQueue";
import { warmOfflinePages } from "@/lib/offlinePages";

// Área do motorista: pega/devolve veículo, abastece e registra ocorrências. Sem menu do técnico nem do administrador.
export default function DriverLayout({ children }: { children: React.ReactNode }) {
  const { user, appUser, loading, logout } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const pending = useVehicleQueue(r => {
    queryClient.invalidateQueries({ queryKey: ["vehicles"] });
    queryClient.invalidateQueries({ queryKey: ["vehicle-km-logs"] });
    queryClient.invalidateQueries({ queryKey: ["vehicle-fuel-logs"] });
    queryClient.invalidateQueries({ queryKey: ["vehicle-occurrences"] });
    if (r.sent > 0) toast({ title: "Registros enviados", description: `${r.sent} registro(s) que estavam guardados no aparelho foram salvos.` });
    if (r.rejected > 0) {
      toast({ variant: "destructive", title: "Registro não enviado", description: r.reasons?.join(" ") || `${r.rejected} registro(s) foram recusados pelo servidor. Confira a tela e lance de novo.` });
    }
  });

  useEffect(() => {
    if (!loading && !user) router.push("/admin/login");
  }, [user, loading, router]);

  // Com internet, guarda a tela para abrir sem sinal.
  useEffect(() => {
    if (loading || !user) return;
    const timer = setTimeout(() => { void warmOfflinePages(); }, 3000);
    return () => clearTimeout(timer);
  }, [loading, user]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-background text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Verificando permissões...
      </div>
    );
  }

  const handleLogout = async () => {
    try {
      await logout();
      router.push("/admin/login");
    } catch (e) {
      console.error("Erro ao sair:", e);
      toast({ variant: "destructive", title: "Não foi possível sair" });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-2"><Logo size={28} /><span className="font-semibold">Condutor</span></div>
        <div className="flex items-center gap-2">
          <span className="hidden max-w-[40vw] truncate text-sm text-muted-foreground sm:inline">{appUser?.name}</span>
          <Button variant="ghost" size="sm" onClick={handleLogout}><LogOut className="mr-2 h-4 w-4" /> Sair</Button>
        </div>
      </header>
      {pending > 0 && (
        <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-400">
          <CloudUpload className="h-4 w-4 shrink-0" />
          <span className="flex-1">{pending} registro(s) guardado(s) no aparelho — serão enviados sozinhos quando houver internet.</span>
          <Button variant="ghost" size="sm" className="h-7 shrink-0" onClick={() => { void flushVehicleQueue(); }}>Enviar agora</Button>
        </div>
      )}
      <QueryCachePersistence />
      <main className="w-full flex-1 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:p-8">{children}</main>
    </div>
  );
}
