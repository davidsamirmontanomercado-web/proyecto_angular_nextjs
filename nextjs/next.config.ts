import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ExcelJS usa módulos nativos de Node; se excluye del bundle del servidor
  // para que funcione correctamente en las funciones de Vercel.
  serverExternalPackages: ['exceljs']
};

export default nextConfig;
