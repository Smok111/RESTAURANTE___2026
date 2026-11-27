// Lógica de negocio para Menú Diario Configurable en Sabor Chugurano
// Persistido en el backend (tabla daily_menus) y sincronizado con menu_items
// para meseros, cocina y vista pública.

import { apiFetch } from "./api";

export type EntradaDetalle = {
  nombre: string;
  disponible: boolean;
};

export type Plato = {
  id: number;
  menu_item_id?: number;
  nombre: string;
  descripcion?: string;
  precio: number;
  categoria: "Segundo" | "Entrada" | "Sopa" | "Postre" | "Bebida";
  imagen_url?: string;
  disponible: boolean;
};

export type MenuDia = {
  id: number;
  fecha: string; // YYYY-MM-DD
  activo: boolean;
  precio_menu: number; // Por defecto S/ 10.00
  entradas: string[];
  entradas_detalle?: EntradaDetalle[];
  platos: Plato[];
  notas?: string;
  created_at?: string;
};

const ENDPOINT = "/daily-menus";

export function hoyLimaISO(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function sumarDiasISO(fechaISO: string, deltaDias: number): string {
  const [y, m, d] = fechaISO.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDias);
  return dt.toISOString().slice(0, 10);
}

export function normalizarEntradas(menu: MenuDia | null | undefined): EntradaDetalle[] {
  if (!menu) return [];
  if (Array.isArray(menu.entradas_detalle) && menu.entradas_detalle.length > 0) {
    return menu.entradas_detalle.map((e) => ({
      nombre: e.nombre,
      disponible: e.disponible !== false,
    }));
  }
  if (Array.isArray(menu.entradas)) {
    return menu.entradas.map((nombre) => ({ nombre, disponible: true }));
  }
  return [];
}

export type CartaItemBase = {
  id: number;
  name: string;
  description: string;
  price: number;
  category_id: number;
  image_url?: string;
  is_available: boolean;
  includes_entrada?: boolean;
};

function limpiarNombreMenu(nombre: string): string {
  return nombre
    .toLowerCase()
    .replace(/\(men[uú]\)/gi, "")
    .trim();
}

export function normalizarTextoBusqueda(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`]/g, "")
    .toLowerCase()
    .trim();
}

export function coincideBusqueda(textoObjetivo: string, query: string): boolean {
  const qNorm = normalizarTextoBusqueda(query);
  if (!qNorm) return true;
  const targetNorm = normalizarTextoBusqueda(textoObjetivo);
  const tokens = qNorm.split(/\s+/).filter(Boolean);
  return tokens.every((tok) => targetNorm.includes(tok));
}

export function etiquetaMesa(tableNumber: number, customerName?: string): string {
  if (!tableNumber || tableNumber <= 0) {
    const cli = (customerName || "").trim();
    return cli ? `Para Llevar (${cli})` : "Para Llevar";
  }
  return `Mesa ${tableNumber}`;
}

// Combina los platos del día configurados en daily_menus con la carta (menu_items)
// para que meseros y web pública muestren exactamente el menú de hoy.
export function combinarMenuHoyConCarta<T extends CartaItemBase>(
  menuItems: T[],
  todayDailyMenu: MenuDia | null | undefined
): T[] {
  if (!todayDailyMenu) return menuItems;
  const otros = menuItems.filter((i) => i.category_id !== 1);
  if (todayDailyMenu.activo === false) return otros;

  const hoyPlatos: T[] = [];
  for (const p of todayDailyMenu.platos || []) {
    if (p.categoria && p.categoria !== "Segundo") continue;
    const match =
      menuItems.find((m) => m.id === p.menu_item_id) ||
      menuItems.find(
        (m) => m.category_id === 1 && limpiarNombreMenu(m.name) === limpiarNombreMenu(p.nombre)
      );
    if (!match) continue;
    hoyPlatos.push({
      ...match,
      name: p.nombre || match.name,
      description: p.descripcion || match.description,
      price: p.precio || match.price,
      is_available: p.disponible && match.is_available,
      includes_entrada: true,
    });
  }
  return [...hoyPlatos, ...otros];
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const data = await res.json();
    return data.error || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function obtenerMenus(): Promise<MenuDia[]> {
  const res = await apiFetch(ENDPOINT, { cache: "no-store" });
  if (!res.ok) throw new Error(await errorMessage(res));
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function obtenerMenuHoy(): Promise<MenuDia | null> {
  const res = await apiFetch(`${ENDPOINT}/today`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  return await res.json();
}

export async function obtenerMenuPorFecha(fecha: string): Promise<MenuDia | null> {
  const res = await apiFetch(`${ENDPOINT}/${fecha}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  return await res.json();
}

// Crea o actualiza el menú de una fecha (el backend hace upsert por fecha y sincroniza menu_items).
export async function guardarMenu(menu: MenuDia): Promise<MenuDia> {
  const entradasDetalle = normalizarEntradas(menu);
  const payload: MenuDia = {
    ...menu,
    entradas: entradasDetalle.map((e) => e.nombre),
    entradas_detalle: entradasDetalle,
  };
  const res = await apiFetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return await res.json();
}

export async function actualizarStockDiario(payload: {
  fecha?: string;
  entrada_nombre?: string;
  plato_id?: number;
  disponible: boolean;
}): Promise<MenuDia> {
  const res = await apiFetch(`${ENDPOINT}/today/stock`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return await res.json();
}

export async function togglePlatoCarta(
  id: number
): Promise<{ id: number; is_available: boolean }> {
  const res = await apiFetch(`/menu/${id}/toggle`, { method: "PATCH" });
  if (!res.ok) throw new Error(await errorMessage(res));
  return await res.json();
}

export async function eliminarMenu(id: number): Promise<void> {
  const res = await apiFetch(`${ENDPOINT}/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorMessage(res));
}

export function crearMenuBorrador(fecha: string): MenuDia {
  const entradasDefault: EntradaDetalle[] = [
    { nombre: "Sopa del Día", disponible: true },
    { nombre: "Papa a la Huancaína", disponible: true },
  ];
  return {
    id: 0,
    fecha,
    activo: true,
    precio_menu: 10.0,
    entradas: entradasDefault.map((e) => e.nombre),
    entradas_detalle: entradasDefault,
    platos: [
      { id: 101, menu_item_id: 1, nombre: "Costilla Dorada (Menú)", precio: 10.0, categoria: "Segundo", disponible: true },
      { id: 102, menu_item_id: 2, nombre: "Pavita (Menú)", precio: 10.0, categoria: "Segundo", disponible: true },
      { id: 103, menu_item_id: 3, nombre: "Seco a la Norteña de Pollo (Menú)", precio: 10.0, categoria: "Segundo", disponible: true },
      { id: 104, menu_item_id: 4, nombre: "Pescado Frito (Menú)", precio: 10.0, categoria: "Segundo", disponible: true },
    ],
    notas: "Incluye entrada a elección",
  };
}

export async function copiarMenu(fechaOrigen: string, fechaDestino: string): Promise<MenuDia | null> {
  const origen = await obtenerMenuPorFecha(fechaOrigen);
  if (!origen) return null;

  const entradasDetalle = normalizarEntradas(origen).map((e) => ({
    ...e,
    disponible: true,
  }));
  const nuevo: MenuDia = {
    ...origen,
    id: 0,
    fecha: fechaDestino,
    activo: true,
    entradas: entradasDetalle.map((e) => e.nombre),
    entradas_detalle: entradasDetalle,
    platos: origen.platos.map((p) => ({ ...p, disponible: true })),
  };
  return await guardarMenu(nuevo);
}
