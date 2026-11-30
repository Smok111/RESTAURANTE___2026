"use client";

import { apiFetch } from "@/lib/api";
import {
  MenuDia,
  EntradaDetalle,
  obtenerMenuHoy,
  actualizarStockDiario,
  togglePlatoCarta,
  normalizarEntradas,
  etiquetaMesa,
  ordenarPlatosCarta,
  coincideBusqueda,
} from "@/lib/menuDiario";
import {
  NotificationPermState,
  getNotificationPermission,
  playAlertSound,
  registerAudioUnlockListener,
  requestNotificationPermission,
  subscribeAudioUnlocked,
  triggerStaffAlert,
  unlockAudio,
  vibrateDevice,
} from "@/lib/alerts";

import { useEffect, useState, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ChefHat,
  CheckCircle2,
  Clock,
  AlertCircle,
  Play,
  Volume2,
  VolumeX,
  Bell,
  BellRing,
  Users,
  LogOut,
  SlidersHorizontal,
  Search,
  X,
  Soup,
  UtensilsCrossed,
} from "lucide-react";
import Link from "next/link";
import Logo from "@/components/Logo";


type OrderItem = {
  name: string;
  quantity: number;
  notes: string;
};

type KitchenOrder = {
  id: number;
  table_number: number;
  customer_name?: string;
  status: "Pendiente" | "Preparando";
  created_at: string;
  waiter_name?: string;
  items: OrderItem[];
};

type StockMenuItem = {
  id: number;
  name: string;
  price: number;
  category_id: number;
  is_available: boolean;
};

type StockCategory = {
  id: number;
  name: string;
};

export default function Cocina() {
  const [user, setUser] = useState<any>(null);
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [hasNewAlert, setHasNewAlert] = useState(false);

  // Panel de Control de Stock / Agotados para Cocina
  const [stockOpen, setStockOpen] = useState(false);
  const [stockDailyMenu, setStockDailyMenu] = useState<MenuDia | null>(null);
  const [stockMenuItems, setStockMenuItems] = useState<StockMenuItem[]>([]);
  const [stockCategories, setStockCategories] = useState<StockCategory[]>([]);
  const [stockSearch, setStockSearch] = useState("");
  const [stockCat, setStockCat] = useState<number | "all">("all");
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  
  const knownOrderIds = useRef<Set<number>>(new Set());
  const isFirstLoad = useRef(true);
  const soundEnabledRef = useRef(true);
  const [audioReady, setAudioReady] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermState>("default");

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    setNotifPerm(getNotificationPermission());
    const unsubAudio = subscribeAudioUnlocked(setAudioReady);
    const unsubListeners = registerAudioUnlockListener();
    return () => {
      unsubAudio();
      unsubListeners();
    };
  }, []);

  const handleActivateAndTestAudio = async () => {
    await unlockAudio();
    soundEnabledRef.current = true;
    setSoundEnabled(true);
    await playAlertSound("kitchen");
    vibrateDevice([300, 120, 300]);
  };

  useEffect(() => {
    const stored = localStorage.getItem("user");
    if (!stored) {
      window.location.href = "/login";
      return;
    }
    const parsed = JSON.parse(stored);
    setUser(parsed);
    // Restricciones de Rol: Solo Cocineros (4) y Administradores (1) acceden a Cocina
    if (parsed.role_id !== 4 && parsed.role_id !== 1) {
      if (parsed.role_id === 2) {
        window.location.href = "/pedidos";
      } else if (parsed.role_id === 3) {
        window.location.href = "/caja";
      } else {
        window.location.href = "/login";
      }
      return;
    }
  }, []);

  const playBellSound = () => {
    if (!soundEnabledRef.current) return;
    void playAlertSound("kitchen");
    vibrateDevice([300, 120, 300, 120, 450]);
  };

  const handleEnableNotifications = async () => {
    await unlockAudio();
    const perm = await requestNotificationPermission();
    setNotifPerm(perm);
    if (perm === "granted") {
      await triggerStaffAlert({
        soundEnabled: soundEnabledRef.current,
        variant: "kitchen",
        vibrationPattern: [220, 80, 220],
        title: "Alertas de Cocina activadas",
        body: "Recibirás sonido, vibración y aviso cuando entre una nueva comanda.",
        tag: "kitchen-test",
        url: "/cocina",
      });
    }
  };

  const fetchOrders = async () => {
    try {
      const res = await apiFetch("/kitchen/orders");
      if (res.ok) {
        const data: KitchenOrder[] = await res.json();
        const incoming = data || [];

        // Detectar si hay órdenes nuevas que no habíamos visto antes
        if (!isFirstLoad.current) {
          const newOrders = incoming.filter(o => !knownOrderIds.current.has(o.id));
          if (newOrders.length > 0) {
            const first = newOrders[0];
            const resumenItems = first.items
              .slice(0, 3)
              .map((it) => `${it.quantity}x ${it.name}`)
              .join(", ");
            void triggerStaffAlert({
              soundEnabled: soundEnabledRef.current,
              variant: "kitchen",
              vibrationPattern: [320, 120, 320, 120, 480],
              title:
                newOrders.length === 1
                  ? `Nueva Comanda • ${etiquetaMesa(first.table_number, first.customer_name)}`
                  : `${newOrders.length} Nuevas Comandas en Cocina`,
              body: resumenItems || `Orden #${first.id.toString().padStart(4, "0")}`,
              tag: `kitchen-order-${first.id}`,
              url: "/cocina",
            });
            setHasNewAlert(true);
            setTimeout(() => setHasNewAlert(false), 4000);
          }
        } else {
          isFirstLoad.current = false;
        }

        // Actualizar IDs conocidos
        const idSet = new Set<number>();
        incoming.forEach(o => idSet.add(o.id));
        knownOrderIds.current = idSet;

        setOrders(incoming);
      }
    } catch (err) {
      console.error("Error al obtener órdenes de cocina:", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchStockData = async () => {
    try {
      const [dm, resM, resC] = await Promise.all([
        obtenerMenuHoy().catch(() => null),
        apiFetch("/menu", { cache: "no-store" }),
        apiFetch("/categories", { cache: "no-store" }),
      ]);
      setStockDailyMenu(dm);
      if (resM.ok) setStockMenuItems((await resM.json()) || []);
      if (resC.ok) setStockCategories((await resC.json()) || []);
    } catch (err) {
      console.error("Error cargando stock:", err);
    }
  };

  useEffect(() => {
    fetchOrders();
    fetchStockData();
    const interval = setInterval(fetchOrders, 3000); // Polling cada 3 segundos
    const stockInterval = setInterval(fetchStockData, 10000);
    return () => {
      clearInterval(interval);
      clearInterval(stockInterval);
    };
  }, [soundEnabled]);

  const entradasHoy: EntradaDetalle[] = useMemo(() => {
    const dmEntradas = normalizarEntradas(stockDailyMenu);
    if (dmEntradas.length > 0) return dmEntradas;
    const cat2 = stockMenuItems.filter((m) => m.category_id === 2);
    if (cat2.length > 0) {
      return cat2.map((m) => ({ nombre: m.name, disponible: m.is_available }));
    }
    return [
      { nombre: "Sopa del Día", disponible: true },
      { nombre: "Papa a la Huancaína", disponible: true },
    ];
  }, [stockDailyMenu, stockMenuItems]);

  const agotadosCount = useMemo(() => {
    const entAgotadas = entradasHoy.filter((e) => !e.disponible).length;
    const platosAgotados = stockMenuItems.filter((m) => m.category_id !== 2 && !m.is_available).length;
    return entAgotadas + platosAgotados;
  }, [entradasHoy, stockMenuItems]);

  const filteredStockItems = useMemo(() => {
    return ordenarPlatosCarta(
      stockMenuItems.filter((m) => {
        if (m.category_id === 2) return false; // Las entradas van en el bloque superior
        if (stockCat !== "all" && m.category_id !== stockCat) return false;
        if (stockSearch.trim() && !coincideBusqueda(m.name, stockSearch)) return false;
        return true;
      })
    );
  }, [stockMenuItems, stockCat, stockSearch]);

  const handleToggleEntrada = async (ent: EntradaDetalle) => {
    const key = `ent:${ent.nombre}`;
    setTogglingKey(key);
    try {
      const updated = await actualizarStockDiario({
        entrada_nombre: ent.nombre,
        disponible: !ent.disponible,
      });
      setStockDailyMenu(updated);
      await fetchStockData();
    } catch (err) {
      alert(err instanceof Error ? err.message : "No se pudo actualizar la entrada");
    } finally {
      setTogglingKey(null);
    }
  };

  const handleTogglePlato = async (item: StockMenuItem) => {
    const key = `plato:${item.id}`;
    setTogglingKey(key);
    try {
      setStockMenuItems((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, is_available: !item.is_available } : p))
      );
      await togglePlatoCarta(item.id);
      await fetchStockData();
    } catch (err) {
      await fetchStockData();
      alert(err instanceof Error ? err.message : "No se pudo actualizar el plato");
    } finally {
      setTogglingKey(null);
    }
  };

  const updateStatus = async (id: number, newStatus: string) => {
    try {
      await apiFetch(`/orders/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus })
      });
      fetchOrders();
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-foreground overflow-x-hidden">
      {/* Alerta flotante cuando entra nueva orden */}
      <AnimatePresence>
        {hasNewAlert && (
          <motion.div
            initial={{ opacity: 0, y: -50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.9 }}
            className="fixed top-24 left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg bg-gradient-to-r from-amber-500 to-primary text-black font-extrabold text-center text-sm sm:text-base px-4 sm:px-6 py-3 rounded-full shadow-[0_0_30px_rgba(204,153,51,0.6)] flex items-center justify-center gap-3 border border-white/20"
          >
            <BellRing className="w-5 h-5 animate-bounce" />
            <span>¡NUEVA ORDEN ENTRANDO A COCINA!</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Navbar */}
      <div className="bg-zinc-900/80 border-b border-white/5 sticky top-0 z-40 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 min-h-16 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
              <Logo size={40} showText={false} />
            </Link>
            <div className="h-6 w-px bg-white/10 hidden sm:block" />
            <div>
              <h1 className="font-bold text-base sm:text-xl tracking-wide flex items-center gap-2 flex-wrap">
                Panel de Cocina
                <span className="hidden sm:inline-block text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  En vivo
                </span>
              </h1>
              <p className="text-xs text-amber-400 font-medium hidden sm:block">Sabor Chugurano • Comandas en tiempo real</p>
            </div>
          </div>


          <div className="flex items-center gap-2 sm:gap-3 flex-wrap justify-end">
            {/* Botón Control de Agotados / Stock */}
            <button
              onClick={() => {
                setStockOpen(true);
                fetchStockData();
              }}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                agotadosCount > 0
                  ? "bg-rose-500/20 text-rose-300 border-rose-500/40 hover:bg-rose-500/30"
                  : "bg-zinc-800 text-zinc-200 border-white/10 hover:border-amber-500/40 hover:text-amber-300"
              }`}
              title="Marcar entradas o platos agotados"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>Agotados / Stock</span>
              {agotadosCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                  {agotadosCount}
                </span>
              )}
            </button>

            {/* Botón de Notificaciones del Celular / Navegador */}
            {notifPerm !== "unsupported" && (
              <button
                onClick={handleEnableNotifications}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                  notifPerm === "granted"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25"
                    : notifPerm === "denied"
                    ? "bg-zinc-800 text-zinc-500 border-white/5"
                    : "bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30 animate-pulse"
                }`}
                title={
                  notifPerm === "granted"
                    ? "Notificaciones activas (toca para probar)"
                    : notifPerm === "denied"
                    ? "Notificaciones bloqueadas en la configuración del navegador"
                    : "Activar notificaciones y alertas en tu celular"
                }
              >
                <Bell className="w-4 h-4" />
                <span className="hidden sm:inline">
                  {notifPerm === "granted" ? "Notif. ON" : notifPerm === "denied" ? "Bloqueadas" : "Activar Notif."}
                </span>
              </button>
            )}

            {/* Botón de Sonido y Vibración */}
            <button
              onClick={() => {
                if (soundEnabled && !audioReady) {
                  void handleActivateAndTestAudio();
                  return;
                }
                void unlockAudio();
                const next = !soundEnabled;
                soundEnabledRef.current = next;
                setSoundEnabled(next);
                if (next) playBellSound();
              }}
              className={`flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                soundEnabled
                  ? "bg-primary/20 text-primary border-primary/30 hover:bg-primary/30"
                  : "bg-zinc-800 text-zinc-400 border-white/5 hover:text-white"
              }`}
              title="Activar/Silenciar campanita y vibración de cocina"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span className="hidden sm:inline">{soundEnabled ? "Sonido + Vib." : "Silenciado"}</span>
            </button>

            {soundEnabled && (
              <button
                type="button"
                onClick={() => void handleActivateAndTestAudio()}
                className="px-2.5 py-2 rounded-xl text-xs font-bold bg-zinc-800 hover:bg-zinc-700 text-amber-300 border border-white/10 transition cursor-pointer"
                title="Probar campana y vibración ahora"
              >
                Probar 🔔
              </button>
            )}

            {user && (
              <div className="flex items-center gap-2 px-3.5 py-2 bg-zinc-800/80 rounded-xl border border-white/5 text-xs">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                <span className="text-zinc-400 hidden md:inline">Cocinero:</span>
                <span className="font-bold text-white max-w-[90px] sm:max-w-none truncate">{user.name}</span>
              </div>
            )}

            {user?.role_id === 1 && (
              <Link href="/dashboard" className="text-xs font-bold px-3 py-2 rounded-xl bg-primary/20 text-primary border border-primary/30 hover:bg-primary/30 transition-colors hidden sm:flex items-center gap-1.5">
                Panel Admin
              </Link>
            )}

            <button
              onClick={() => {
                localStorage.removeItem("user");
                window.location.href = "/login";
              }}
              className="text-xs px-3 py-2 rounded-xl border border-red-500/20 text-red-400 hover:bg-red-500/10 transition-colors font-semibold flex items-center gap-1.5 cursor-pointer"
              title="Cerrar sesión"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cerrar Sesión</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {soundEnabled && !audioReady && (
          <button
            type="button"
            onClick={() => void handleActivateAndTestAudio()}
            className="w-full mb-5 p-3.5 rounded-2xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-bold flex items-center justify-between gap-3 text-left transition cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <Volume2 className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>Toca aquí para activar la campanita en este celular</strong>{" "}
                <span className="text-amber-300/80 font-normal">(en iPhone quita el silencio lateral)</span>
              </span>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-500 text-zinc-950 font-black text-[11px] shrink-0">
              Activar
            </span>
          </button>
        )}
        {loading && orders.length === 0 ? (
          <div className="flex justify-center py-20">
            <div className="w-12 h-12 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-32 text-center">
            <div className="w-24 h-24 bg-zinc-900 rounded-full flex items-center justify-center mb-6 border border-white/5">
              <CheckCircle2 className="w-10 h-10 text-zinc-600" />
            </div>
            <h2 className="text-2xl font-bold mb-2">¡Todo al día en cocina!</h2>
            <p className="text-zinc-500 max-w-sm">No hay órdenes pendientes en este momento. Las nuevas comandas aparecerán automáticamente con alerta sonora.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            <AnimatePresence>
              {orders.map((order) => (
                <motion.div
                  key={order.id}
                  initial={{ opacity: 0, scale: 0.95, y: 20 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: -20 }}
                  transition={{ duration: 0.3 }}
                  className={`relative flex flex-col rounded-3xl border overflow-hidden transition-all ${
                    order.status === "Preparando"
                      ? "bg-primary/5 border-primary/40 shadow-[0_0_30px_rgba(204,153,51,0.15)] ring-1 ring-primary/30"
                      : "bg-zinc-900/60 border-amber-500/30 shadow-[0_0_20px_rgba(245,158,11,0.1)]"
                  }`}
                >
                  {/* Status Banner */}
                  <div className={`px-4 sm:px-5 py-3 border-b flex flex-wrap gap-2 justify-between items-center ${
                    order.status === "Preparando" ? "bg-primary/10 border-primary/20" : "bg-amber-500/10 border-amber-500/20"
                  }`}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-xl">#{order.id.toString().padStart(4, "0")}</span>
                      {order.table_number === 0 ? (
                        <span className="px-2.5 py-1 bg-violet-500/25 text-violet-200 border border-violet-400/40 rounded-md text-xs font-black tracking-wider">
                          🛍️ {etiquetaMesa(order.table_number, order.customer_name).toUpperCase()}
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-white/10 rounded-md text-xs font-bold tracking-wider">
                          MESA {order.table_number}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest">
                      {order.status === "Pendiente" ? (
                        <span className="text-amber-400 flex items-center gap-1.5 animate-pulse">
                          <AlertCircle className="w-4 h-4" /> Nueva Comanda
                        </span>
                      ) : (
                        <span className="text-primary flex items-center gap-1.5">
                          <ChefHat className="w-4 h-4" /> En Preparación
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Info del Mesero que tomó la comanda y hora */}
                  <div className="px-5 py-2.5 bg-black/40 text-xs flex items-center justify-between border-b border-white/5">
                    <div className="flex items-center gap-1.5 font-bold text-amber-300">
                      <Users className="w-3.5 h-3.5 text-amber-400" />
                      <span>Mesero: {order.waiter_name || "Mesero de Sala"}</span>
                    </div>
                    <div className="flex items-center gap-1 text-zinc-400 text-[11px]">
                      <Clock className="w-3 h-3 text-zinc-500" />
                      <span>{order.created_at ? new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "Hace un momento"}</span>
                    </div>
                  </div>

                  {/* Items list */}
                  <div className="p-5 flex-1 flex flex-col gap-3 overflow-y-auto max-h-[320px] custom-scrollbar">
                    {order.items.map((item, idx) => (
                      <div key={idx} className="flex gap-4 items-start p-3 bg-zinc-950/70 rounded-xl border border-white/5 hover:border-white/10 transition-colors">
                        <div className="bg-primary/20 text-primary border border-primary/30 font-bold text-lg min-w-[36px] h-9 flex items-center justify-center rounded-lg">
                          {item.quantity}x
                        </div>
                        <div className="flex-1">
                          <h3 className="font-bold text-[15px] text-white break-words">{item.name}</h3>
                          {item.notes && (
                            <p className="text-xs text-amber-300 mt-1.5 bg-amber-500/10 p-2 rounded-lg border border-amber-500/20 font-medium">
                              ⚠️ Indicación: "{item.notes}"
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Action Buttons */}
                  <div className="p-5 pt-0 mt-3">
                    {order.status === "Pendiente" ? (
                      <button
                        onClick={() => updateStatus(order.id, "Preparando")}
                        className="w-full py-4 rounded-xl font-bold flex items-center justify-center gap-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 transition-all border border-amber-500/40 hover:scale-[1.01]"
                      >
                        <Play className="w-5 h-5 fill-current" /> Empezar a Preparar
                      </button>
                    ) : (
                      <button
                        onClick={() => updateStatus(order.id, "Completado")}
                        className="w-full py-4 rounded-xl font-bold flex items-center justify-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 transition-all shadow-[0_0_20px_rgba(204,153,51,0.3)] hover:shadow-[0_0_30px_rgba(204,153,51,0.5)] hover:scale-[1.01]"
                      >
                        <CheckCircle2 className="w-5 h-5" /> Marcar como Listo / Servir
                      </button>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* PANEL DE CONTROL DE AGOTADOS (ENTRADAS Y PLATOS) */}
      <AnimatePresence>
        {stockOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-zinc-900 border border-white/10 rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="p-4 sm:p-6 border-b border-white/10 flex items-center justify-between gap-3 bg-zinc-950/70">
                <div>
                  <h2 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
                    <SlidersHorizontal className="w-5 h-5 text-amber-400" />
                    Control de Agotados en Cocina
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Marca en 1 toque cuando se acabe una entrada o un plato. Los meseros lo ven al instante.
                  </p>
                </div>
                <button
                  onClick={() => setStockOpen(false)}
                  className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                  aria-label="Cerrar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 custom-scrollbar">
                {/* Bloque 1: Entradas de Hoy */}
                <div className="bg-zinc-950/80 border border-amber-500/25 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-black text-amber-400 uppercase tracking-wider flex items-center gap-2">
                      <Soup className="w-4 h-4" /> Entradas de Hoy
                    </h3>
                    <span className="text-[11px] text-zinc-400">
                      {entradasHoy.filter((e) => e.disponible).length}/{entradasHoy.length} disponibles
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {entradasHoy.map((ent) => {
                      const busy = togglingKey === `ent:${ent.nombre}`;
                      return (
                        <button
                          key={ent.nombre}
                          type="button"
                          disabled={busy}
                          onClick={() => handleToggleEntrada(ent)}
                          className={`p-4 rounded-2xl border text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                            ent.disponible
                              ? "bg-emerald-500/10 border-emerald-500/30 hover:bg-emerald-500/20"
                              : "bg-rose-500/15 border-rose-500/40 hover:bg-rose-500/25"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className={`font-bold text-sm truncate ${ent.disponible ? "text-white" : "text-rose-200 line-through"}`}>
                              {ent.nombre}
                            </div>
                            <div className="text-[11px] text-zinc-400">
                              Toca para marcar como {ent.disponible ? "agotada" : "disponible"}
                            </div>
                          </div>
                          <span
                            className={`px-3 py-1.5 rounded-xl text-xs font-black shrink-0 ${
                              ent.disponible
                                ? "bg-emerald-500 text-zinc-950"
                                : "bg-rose-500 text-white"
                            }`}
                          >
                            {busy ? "..." : ent.disponible ? "Disponible" : "AGOTADA"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Bloque 2: Platos (Menú del Día y Carta) */}
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h3 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                      <UtensilsCrossed className="w-4 h-4 text-primary" /> Platos (Menú del Día y Carta)
                    </h3>
                    <div className="relative w-full sm:w-64">
                      <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={stockSearch}
                        onChange={(e) => setStockSearch(e.target.value)}
                        placeholder="Buscar plato..."
                        className="w-full pl-9 pr-3 py-2 bg-zinc-950 border border-white/10 rounded-xl text-xs text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  {/* Filtro de categorías */}
                  <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
                    <button
                      type="button"
                      onClick={() => setStockCat("all")}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap ${
                        stockCat === "all"
                          ? "bg-primary text-primary-foreground"
                          : "bg-zinc-950 text-zinc-400 border border-white/5 hover:text-white"
                      }`}
                    >
                      Todos
                    </button>
                    {stockCategories
                      .filter((c) => c.id !== 2)
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setStockCat(c.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap ${
                            stockCat === c.id
                              ? "bg-primary text-primary-foreground"
                              : "bg-zinc-950 text-zinc-400 border border-white/5 hover:text-white"
                          }`}
                        >
                          {c.name}
                        </button>
                      ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {filteredStockItems.map((item) => {
                      const busy = togglingKey === `plato:${item.id}`;
                      const catName =
                        stockCategories.find((c) => c.id === item.category_id)?.name || "Carta";
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={busy}
                          onClick={() => handleTogglePlato(item)}
                          className={`p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                            item.is_available
                              ? "bg-zinc-950/70 border-white/10 hover:border-emerald-500/40"
                              : "bg-rose-950/25 border-rose-500/40"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className={`font-bold text-sm truncate ${item.is_available ? "text-white" : "text-rose-200 line-through"}`}>
                              {item.name}
                            </div>
                            <div className="text-[11px] text-zinc-400 truncate">
                              {catName} • S/ {Number(item.price).toFixed(2)}
                            </div>
                          </div>
                          <span
                            className={`px-3 py-1.5 rounded-xl text-xs font-black shrink-0 ${
                              item.is_available
                                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                : "bg-rose-500 text-white"
                            }`}
                          >
                            {busy ? "..." : item.is_available ? "Disponible" : "AGOTADO"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
