"use client";

import { Car, Map } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DriverRoutes } from "@/components/driver/DriverRoutes";
import { DriverVehicleApp } from "@/components/driver/DriverVehicleApp";

export function DriverHome() {
  return (
    <Tabs defaultValue="vehicle" className="mx-auto max-w-xl">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="vehicle"><Car className="mr-2 h-4 w-4" /> Veículo</TabsTrigger>
        <TabsTrigger value="routes"><Map className="mr-2 h-4 w-4" /> Rotas</TabsTrigger>
      </TabsList>
      <TabsContent value="vehicle" className="mt-4"><DriverVehicleApp /></TabsContent>
      <TabsContent value="routes" className="mt-4"><DriverRoutes /></TabsContent>
    </Tabs>
  );
}
