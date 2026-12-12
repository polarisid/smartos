
"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PlusCircle, Edit, Trash2, Truck } from "lucide-react";
import { type AppUser, type Driver } from "@/lib/data";
import { userService } from "@/services/supabase/userService";
import { useToast } from "@/hooks/use-toast";
import { driverService } from "@/services/supabase/driverService";
import { useAuth } from "@/context/AuthContext";
import { ListSkeleton } from "@/components/ui/list-skeleton";

type FormData = Omit<Driver, 'id'>;

export default function DriversPage() {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [selectedDriver, setSelectedDriver] = useState<Driver | null>(null);

  const [isFormDialogOpen, setIsFormDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [formMode, setFormMode] = useState<'add' | 'edit'>('add');

  const [formData, setFormData] = useState<FormData>({ name: '', phone: '', user_id: null });
  const [logins, setLogins] = useState<AppUser[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { toast } = useToast();
  const { activeUnidadeId, appUser } = useAuth();
  const isMaster = appUser?.role === 'master';

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const data = await driverService.getAll(activeUnidadeId);
      setDrivers(data);
      // Logins com função Motorista, para vincular ao cadastro (só admin/master leem; falha aqui não impede a lista).
      try { setLogins((await userService.getAll()).filter(u => u.role === 'driver')); } catch { setLogins([]); }
    } catch (error) {
      console.error("Error fetching drivers:", error);
      toast({ variant: "destructive", title: "Erro ao carregar dados", description: "Não foi possível buscar os condutores." });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [toast, activeUnidadeId]);

  const handleOpenFormDialog = (mode: 'add' | 'edit', driver: Driver | null = null) => {
    setFormMode(mode);
    setSelectedDriver(driver);
    setFormData(driver ? { name: driver.name, phone: driver.phone, user_id: driver.user_id ?? null } : { name: '', phone: '', user_id: null });
    setIsFormDialogOpen(true);
  };
  
  const handleOpenDeleteDialog = (driver: Driver) => {
    setSelectedDriver(driver);
    setIsDeleteDialogOpen(true);
  };

  const handleSave = async () => {
    if (!formData.name?.trim() || !formData.phone?.trim()) {
      toast({ variant: "destructive", title: "Campos Obrigatórios", description: "Nome e telefone são obrigatórios." });
      return;
    }
    
    if (formMode === 'add' && isMaster && !activeUnidadeId) {
      toast({ variant: "destructive", title: "Selecione uma unidade", description: "Escolha uma unidade no seletor no topo antes de cadastrar o condutor." });
      return;
    }
    
    setIsSubmitting(true);
    try {
      if (formMode === 'add') {
        await driverService.create(formData, activeUnidadeId);
        toast({ title: "Condutor Cadastrado!" });
      } else if (selectedDriver) {
        await driverService.update(selectedDriver.id, formData);
        toast({ title: "Condutor Atualizado!" });
      }
      
      await fetchData();
      setIsFormDialogOpen(false);
    } catch (error) {
      console.error("Error saving driver:", error);
      const detail = (error as { message?: string } | null)?.message;
      toast({ variant: "destructive", title: "Erro ao Salvar", ...(detail ? { description: detail } : {}) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedDriver) return;
    setIsSubmitting(true);
    try {
      await driverService.remove(selectedDriver.id);
      setDrivers(prev => prev.filter(d => d.id !== selectedDriver.id));
      toast({ title: "Condutor Excluído!" });
      setIsDeleteDialogOpen(false);
      setSelectedDriver(null);
    } catch (error) {
      console.error("Error deleting driver:", error);
      toast({ variant: "destructive", title: "Erro ao excluir" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Gerenciar Condutores</h1>
          <Button onClick={() => handleOpenFormDialog('add')}>
            <PlusCircle className="mr-2 h-4 w-4" /> Cadastrar Condutor
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Lista de Condutores</CardTitle>
            <CardDescription>Visualize, adicione e gerencie os condutores.</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ListSkeleton label="Carregando condutores" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>Telefone</TableHead>
                    <TableHead>Login</TableHead>
                    <TableHead className="text-right w-[220px]">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {drivers.map((driver) => (
                    <TableRow key={driver.id}>
                      <TableCell className="font-medium">{driver.name}</TableCell>
                      <TableCell>{driver.phone}</TableCell>
                      <TableCell className="text-sm">{driver.user_id ? (logins.find(u => u.uid === driver.user_id)?.email ?? 'Vinculado') : <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" onClick={() => handleOpenFormDialog('edit', driver)}>
                          <Edit className="mr-2 h-4 w-4" /> Editar
                        </Button>
                        <Button variant="destructive" size="sm" className="ml-2" onClick={() => handleOpenDeleteDialog(driver)}>
                          <Trash2 className="mr-2 h-4 w-4" /> Excluir
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Add/Edit Dialog */}
      <Dialog open={isFormDialogOpen} onOpenChange={setIsFormDialogOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{formMode === 'add' ? 'Cadastrar Novo Condutor' : 'Editar Condutor'}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="driver-name">Nome</Label>
              <Input
                id="driver-name"
                placeholder="Nome do condutor"
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="driver-phone">Telefone</Label>
              <Input
                id="driver-phone"
                placeholder="(99) 99999-9999"
                value={formData.phone}
                onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Login do condutor (opcional)</Label>
              <Select value={formData.user_id ?? 'none'} onValueChange={(v) => setFormData(prev => ({ ...prev, user_id: v === 'none' ? null : v }))}>
                <SelectTrigger><SelectValue placeholder="Sem login" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem login</SelectItem>
                  {logins
                    .filter(u => isMaster ? (!activeUnidadeId || u.unidadeId === activeUnidadeId) : true)
                    .map(u => {
                      const takenBy = drivers.find(d => d.user_id === u.uid && d.id !== selectedDriver?.id);
                      return <SelectItem key={u.uid} value={u.uid} disabled={!!takenBy}>{u.name} ({u.email}){takenBy ? ` — já vinculado a ${takenBy.name}` : ''}</SelectItem>;
                    })}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Com o login vinculado, as rotas deste condutor aparecem como &quot;suas&quot; no app dele. Crie o login em Usuários, com a função Condutor.</p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsFormDialogOpen(false)}>Cancelar</Button>
            <Button type="button" onClick={handleSave} disabled={isSubmitting}>
              {isSubmitting ? 'Salvando...' : 'Salvar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Você tem certeza?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta ação excluirá permanentemente o condutor <span className="font-bold mx-1">{selectedDriver?.name}</span>.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive hover:bg-destructive/90"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Excluindo...' : 'Sim, excluir'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
