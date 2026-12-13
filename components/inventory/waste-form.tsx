'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { AlertTriangle, Package, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { formatQty } from '@/lib/utils';
import { REASON_LABELS, type WasteReason } from '@/lib/inventory/waste-labels';
import { toDisplayDate } from "@/lib/business-date";

/**
 * Motivos capturables, en orden operativo. Salen de `REASON_LABELS` (vocabulario
 * único con el historial y el detalle) en vez del mapa local que vivía aquí, al
 * que ya se le había quedado fuera COURTESY. Tasks 4 y 11 completan los 7 tipos
 * del manual (§8.1): retención, preparación y devolución de cliente.
 */
const REASON_ORDER: WasteReason[] = [
  'EXPIRED',
  'DAMAGED',
  'QUALITY',
  'SPILLAGE',
  'PREPARATION',
  'HOLD_TIME',
  'CUSTOMER_RETURN',
  'STAFF',
  'COURTESY',
  'OTHER',
];

const reasonLabels: Record<string, string> = Object.fromEntries(
  Object.entries(REASON_LABELS).map(([value, { label }]) => [value, label])
);

/**
 * Traduce el fallo de la API a lenguaje de cocina.
 *
 * Se apoya en el código ESTABLE de `error.details.code` (`WASTE_ERROR_CODES` en
 * `app/api/inventory/waste/route.ts`), nunca en substrings del mensaje: la ruta
 * responde en español y su copy va a cambiar.
 */
function humanizeWasteError(
  code: string | null,
  message: string,
  status?: number
): string {
  // El servidor ya arma el mensaje con la cantidad restante y su unidad.
  if (code === 'OVER_QUANTITY') {
    return (
      message ||
      'El lote seleccionado ya no tiene suficiente stock. Actualiza la página e intenta de nuevo.'
    );
  }
  if (code === 'BATCH_NOT_FOUND') {
    return 'No se encontró el lote seleccionado. Vuelve a elegirlo.';
  }
  if (code === 'BRANCH_FORBIDDEN') {
    return 'Solo puedes registrar mermas en tu sucursal.';
  }
  if (status === 401) {
    return 'Tu sesión expiró. Vuelve a iniciar sesión.';
  }
  // Errores de validación sin código: el mensaje de la ruta ya viene en español.
  if (status === 400 && message) {
    return message;
  }
  return 'No se pudo registrar la merma. Revisa tu conexión e intenta de nuevo.';
}

/** Cantidad restante del lote elegido, con su unidad, para el mensaje de error. */
type BatchLimit = { maxQuantity: number; unit: string } | null;

/**
 * El máximo depende del lote seleccionado, pero la validación tiene que correr
 * ANTES de que se abra el diálogo destructivo — no después de que el usuario ya
 * confirmó. Leer el límite de un ref dentro del `superRefine` deja el schema (y
 * con él el resolver) estable entre renders, y aun así valida contra el lote
 * vigente en el momento del submit.
 *
 * `min(1)` desapareció a propósito: la cocina se mide en kg y L, y 0.5 kg es una
 * merma perfectamente válida (plan-inventory-waste, T6).
 */
function buildWasteFormSchema(limitRef: { current: BatchLimit }) {
  return z
    .object({
      targetType: z.enum(['ITEM', 'RECIPE']).default('ITEM'),
      itemId: z.string().optional().default(''),
      batchId: z.string().optional().default(''),
      quantity: z.coerce.number().positive('La cantidad debe ser mayor a 0'),
      unit: z.string().min(1, 'Unidad es requerida'),
      reason: z.enum(REASON_ORDER as [WasteReason, ...WasteReason[]]),
      costPerUnit: z.coerce.number().min(0).optional(),
      notes: z.string().optional(),
      // Task 11 (§8.1) y QSR-INV-05 (Task 8): `recipeId` se usa tanto en
      // PREPARATION (insumo crudo) como en targetType === 'RECIPE' (platillo).
      recipeId: z.string().optional(),
      processedQuantity: z.coerce.number().positive().optional(),
    })
    .superRefine((data, ctx) => {
      if (data.targetType === 'RECIPE') {
        if (!data.recipeId) {
          ctx.addIssue({
            code: 'custom',
            path: ['recipeId'],
            message: 'Selecciona un platillo o receta',
          });
        }
        if (data.reason === 'PREPARATION') {
          ctx.addIssue({
            code: 'custom',
            path: ['reason'],
            message: 'La merma por preparación aplica solo a insumos crudos',
          });
        }
        return;
      }

      if (!data.itemId) {
        ctx.addIssue({
          code: 'custom',
          path: ['itemId'],
          message: 'Selecciona un producto',
        });
      }
      if (!data.batchId) {
        ctx.addIssue({
          code: 'custom',
          path: ['batchId'],
          message: 'Selecciona un lote',
        });
      }

      const limit = limitRef.current;
      if (limit && data.quantity > limit.maxQuantity) {
        ctx.addIssue({
          code: 'custom',
          path: ['quantity'],
          message: `Solo quedan ${formatQty(limit.maxQuantity)} ${limit.unit} en este lote`,
        });
      }
      // La receta es opcional; con receta, la cantidad procesada deja de serlo
      // (sin ella no hay contra qué comparar y la API rechaza la merma).
      if (data.reason === 'PREPARATION' && data.recipeId && !data.processedQuantity) {
        ctx.addIssue({
          code: 'custom',
          path: ['processedQuantity'],
          message: 'Indica cuánto se procesó en bruto',
        });
      }
    });
}

type WasteFormValues = z.infer<ReturnType<typeof buildWasteFormSchema>>;

interface Product {
  id: string;
  name: string;
  sku: string;
  unit: string;
}

interface Batch {
  id: string;
  lotNumber: string | null;
  currentQuantity: number;
  expirationDate: string | null;
  unitCost: number | null;
}

interface WasteFormProps {
  branchId: string;
  onSuccess?: () => void;
  onCancel?: () => void;
  preselectedItemId?: string;
}

export function WasteForm({ branchId, onSuccess, onCancel, preselectedItemId }: WasteFormProps) {
  const [submitting, setSubmitting] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [recipes, setRecipes] = useState<
    { id: string; name: string; unit?: string | null; calculatedCost?: number | null }[]
  >([]);
  const [loadingRecipes, setLoadingRecipes] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<WasteFormValues | null>(null);
  const router = useRouter();

  // Se rellena más abajo, en cuanto se conocen el lote y el producto elegidos.
  const batchLimitRef = useRef<BatchLimit>(null);
  const wasteFormSchema = useMemo(() => buildWasteFormSchema(batchLimitRef), []);

  const form = useForm({
    resolver: zodResolver(wasteFormSchema),
    defaultValues: {
      targetType: 'ITEM' as 'ITEM' | 'RECIPE',
      itemId: '',
      batchId: '',
      quantity: 1,
      unit: 'UNIT',
      reason: 'EXPIRED',
      costPerUnit: 0,
      notes: '',
      recipeId: '',
      processedQuantity: undefined,
    },
  });

  // Los campos numéricos guardan el texto crudo mientras se escribe (para que
  // "2." no colapse a 2 y bloquee el punto decimal); Zod lo coacciona al validar
  // y aquí se coacciona para el cálculo en vivo de la pérdida.
  const targetType = form.watch('targetType') ?? 'ITEM';
  const isRecipeMode = targetType === 'RECIPE';
  const quantity = Number(form.watch('quantity')) || 0;
  const costPerUnit = Number(form.watch('costPerUnit')) || 0;
  const totalLoss = quantity * costPerUnit;

  // Task 11 / QSR-INV-05 (Task 8): cargar recetas cuando el usuario selecciona
  // modo Platillo/Receta o motivo PREPARATION.
  const selectedReason = form.watch('reason');
  const selectedRecipeId = form.watch('recipeId');
  useEffect(() => {
    if ((!isRecipeMode && selectedReason !== 'PREPARATION') || recipes.length > 0) return;
    let cancelado = false;
    setLoadingRecipes(true);
    (async () => {
      try {
        const res = await fetch('/api/inventory/recipes');
        if (!res.ok) return;
        const data = await res.json();
        const lista = Array.isArray(data) ? data : (data?.recipes ?? data?.data ?? []);
        if (!cancelado) setRecipes(lista);
      } catch {
        toast.error('No se cargaron las recetas');
      } finally {
        if (!cancelado) setLoadingRecipes(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [isRecipeMode, selectedReason, recipes.length]);

  // En modo platillo, autocompletar unidad y costo estimado desde la receta.
  useEffect(() => {
    if (!isRecipeMode || !selectedRecipeId) return;
    const found = recipes.find((r) => r.id === selectedRecipeId);
    if (!found) return;
    form.setValue('unit', found.unit || 'PORTION');
    if (typeof found.calculatedCost === 'number' && found.calculatedCost > 0) {
      form.setValue('costPerUnit', Number((found.calculatedCost / 100).toFixed(2)));
    }
  }, [isRecipeMode, selectedRecipeId, recipes, form]);

  // Load products on mount
  useEffect(() => {
    async function loadProducts() {
      try {
        const res = await fetch('/api/inventory/products');
        if (res.ok) {
          const data = await res.json();
          setProducts(data || []);
          // Preselect item if provided
          if (preselectedItemId && data?.find((p: Product) => p.id === preselectedItemId)) {
            form.setValue('itemId', preselectedItemId);
          }
        }
      } catch (error) {
        console.error('Error loading products:', error);
        toast.error('Error al cargar productos');
      } finally {
        setLoadingProducts(false);
      }
    }
    loadProducts();
  }, [preselectedItemId, form]);

  // Load batches when product changes
  const selectedItemId = form.watch('itemId');
  useEffect(() => {
    if (!selectedItemId) {
      setBatches([]);
      form.setValue('batchId', '');
      return;
    }

    async function loadBatches() {
      setLoadingBatches(true);
      try {
        // Get the selected product to set the unit
        const selectedProduct = products.find(p => p.id === selectedItemId);
        if (selectedProduct) {
          form.setValue('unit', selectedProduct.unit);
        }

        const res = await fetch(`/api/inventory/batches?itemId=${selectedItemId}&branchId=${branchId}`);
        if (res.ok) {
          const data = await res.json();
          // Filter only AVAILABLE batches with stock
          const availableBatches = (data.batches || []).filter(
            (b: Batch) => b.currentQuantity > 0
          );
          setBatches(availableBatches);
        }
      } catch (error) {
        console.error('Error loading batches:', error);
        toast.error('Error al cargar lotes');
      } finally {
        setLoadingBatches(false);
      }
    }
    loadBatches();
  }, [selectedItemId, branchId, products, form]);

  // Update cost per unit when batch changes
  const selectedBatchId = form.watch('batchId');
  useEffect(() => {
    if (!selectedBatchId) {
      form.setValue('costPerUnit', 0);
      return;
    }

    const selectedBatch = batches.find(b => b.id === selectedBatchId);
    if (selectedBatch?.unitCost) {
      // Convert cents to dollars for display
      form.setValue('costPerUnit', selectedBatch.unitCost / 100);
    }
  }, [selectedBatchId, batches, form]);

  // Step 1: intercept submit and ask for confirmation (irreversible write-off)
  function onSubmit(data: WasteFormValues) {
    setPendingSubmission(data);
  }

  // Step 2: user confirmed — post the waste
  async function confirmAndPost() {
    const data = pendingSubmission;
    if (!data) return;

    try {
      setSubmitting(true);

      const isRecipeSubmission = data.targetType === 'RECIPE';
      const response = await fetch('/api/inventory/waste', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isRecipeSubmission
            ? {
                targetType: 'RECIPE',
                recipeId: data.recipeId,
                quantity: data.quantity,
                unit: data.unit,
                reason: data.reason,
                notes: data.notes,
                branchId,
              }
            : {
                ...data,
                targetType: 'ITEM',
                // Los campos de preparación solo viajan con su motivo: la API rechaza
                // una receta colgada de cualquier otra causa (PREPARATION_INVALID).
                recipeId: data.reason === 'PREPARATION' ? data.recipeId || undefined : undefined,
                processedQuantity:
                  data.reason === 'PREPARATION' && data.recipeId ? data.processedQuantity : undefined,
                branchId,
                totalLoss,
              }
        ),
      });

      // Envelope de la API: { success, data } | { success:false, error:{ message, details } }.
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        setPendingSubmission(null);
        toast.error('No se registró la merma', {
          description: humanizeWasteError(
            payload?.error?.details?.code ?? null,
            payload?.error?.message ?? '',
            response.status
          ),
        });
        return;
      }

      setPendingSubmission(null);
      const targetLabel = isRecipeSubmission
        ? (selectedRecipe?.name ?? 'platillo')
        : (selectedProduct?.name ?? 'producto');
      // Task 3 (§8.1): STAFF/COURTESY nacen pendientes — el mensaje no puede
      // decir "se dieron de baja": el descuento ocurre al aprobar.
      const pendiente = payload?.data?.waste?.approvalStatus === 'PENDING_APPROVAL';
      toast.success(pendiente ? 'Merma enviada a aprobación' : 'Merma registrada', {
        description: pendiente
          ? `Un gerente debe aprobarla para que se descuente el inventario (${data.quantity} ${data.unit} de ${targetLabel}).`
          : isRecipeSubmission
            ? `Se dieron de baja ${data.quantity} ${data.unit} de ${targetLabel} y se descontaron sus ingredientes por FEFO.`
            : `Se dieron de baja ${data.quantity} ${data.unit} de ${targetLabel}.`,
        action: {
          label: 'Ver registro',
          onClick: () => router.push('/dashboard/inventory/movements'),
        },
      });

      form.reset();
      onSuccess?.();
    } catch (error) {
      // Solo llega aquí un fallo de red / JSON ilegible: el error de la API se
      // maneja arriba con su código estable.
      console.error('Error submitting waste form:', error);
      setPendingSubmission(null);
      toast.error('No se registró la merma', {
        description: humanizeWasteError(null, ''),
      });
    } finally {
      setSubmitting(false);
    }
  }

  const selectedProduct = products.find(p => p.id === selectedItemId);
  const selectedRecipe = recipes.find(r => r.id === selectedRecipeId);
  const selectedBatch = batches.find(b => b.id === selectedBatchId);
  // Sin lote elegido no hay máximo que imponer (`batchId` es obligatorio en modo ITEM).
  const maxQuantity = !isRecipeMode && selectedBatch ? Number(selectedBatch.currentQuantity) : null;
  batchLimitRef.current =
    isRecipeMode || maxQuantity === null
      ? null
      : { maxQuantity, unit: selectedProduct?.unit ?? form.getValues('unit') };

  const availableReasons = isRecipeMode
    ? REASON_ORDER.filter((r) => r !== 'PREPARATION')
    : REASON_ORDER;

  const switchTargetType = (next: 'ITEM' | 'RECIPE') => {
    form.setValue('targetType', next);
    form.clearErrors();
    if (next === 'RECIPE') {
      form.setValue('itemId', '');
      form.setValue('batchId', '');
      form.setValue('unit', 'PORTION');
      form.setValue('costPerUnit', 0);
      if (form.getValues('reason') === 'PREPARATION' || form.getValues('reason') === 'EXPIRED') {
        form.setValue('reason', 'CUSTOMER_RETURN');
      }
    } else {
      form.setValue('recipeId', '');
      form.setValue('unit', selectedProduct?.unit || 'UNIT');
      form.setValue('costPerUnit', 0);
    }
  };

  return (
    <Form {...form}>
      {/* `noValidate`: la validación es la de Zod, que se muestra en el
          `FormMessage` (enlazado por `aria-describedby` desde `FormControl`).
          Sin esto el navegador se adelanta con su burbuja nativa, que el lector
          de pantalla no anuncia y el usuario no puede releer. */}
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
        <div className="flex items-center gap-2 mb-4">
          <AlertTriangle className="h-5 w-5 text-amber-600" />
          <div>
            <h3 className="text-lg font-medium">Registrar Merma</h3>
            <p className="text-sm text-muted-foreground">
              Registra productos vencidos, dañados o con problemas de calidad
            </p>
          </div>
        </div>

        {/* QSR-INV-05 (Task 8): selector rápido Insumo crudo vs Platillo / Receta */}
        <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 p-1" role="radiogroup" aria-label="Tipo de merma">
          <Button
            type="button"
            variant={!isRecipeMode ? 'default' : 'ghost'}
            size="sm"
            onClick={() => switchTargetType('ITEM')}
          >
            Insumo crudo (por lote)
          </Button>
          <Button
            type="button"
            variant={isRecipeMode ? 'default' : 'ghost'}
            size="sm"
            onClick={() => switchTargetType('RECIPE')}
          >
            Platillo / Receta (FEFO)
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4">
          {isRecipeMode ? (
            <FormField
              control={form.control}
              name="recipeId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Platillo / Receta del menú</FormLabel>
                  <Select
                    onValueChange={field.onChange}
                    value={(field.value as string) ?? ''}
                    disabled={loadingRecipes}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder={loadingRecipes ? 'Cargando recetas...' : 'Selecciona un platillo'} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {recipes.length === 0 ? (
                        <SelectItem value="empty" disabled>
                          No hay recetas configuradas
                        </SelectItem>
                      ) : (
                        recipes.map((recipe) => (
                          <SelectItem key={recipe.id} value={recipe.id}>
                            {recipe.name}
                            {typeof recipe.calculatedCost === 'number' && recipe.calculatedCost > 0
                              ? ` · $${(recipe.calculatedCost / 100).toFixed(2)}`
                              : ''}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    Al confirmar, sus ingredientes se descontarán automáticamente por FEFO.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          ) : (
          <>
          <FormField
            control={form.control}
            name="itemId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Producto</FormLabel>
                <Select
                  onValueChange={field.onChange}
                  value={field.value}
                  disabled={loadingProducts}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecciona un producto" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {loadingProducts ? (
                      <SelectItem value="loading" disabled>
                        Cargando productos...
                      </SelectItem>
                    ) : products.length === 0 ? (
                      <SelectItem value="empty" disabled>
                        No hay productos disponibles
                      </SelectItem>
                    ) : (
                      products.map((product) => (
                        <SelectItem key={product.id} value={product.id}>
                          {product.name} ({product.sku})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="batchId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Lote</FormLabel>
                <Select
                  onValueChange={field.onChange}
                  value={field.value}
                  disabled={!selectedItemId || loadingBatches}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue
                        placeholder={
                          !selectedItemId
                            ? 'Primero selecciona un producto'
                            : loadingBatches
                            ? 'Cargando lotes...'
                            : 'Selecciona un lote'
                        }
                      />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {batches.length === 0 ? (
                      <SelectItem value="empty" disabled>
                        {selectedItemId
                          ? 'No hay lotes disponibles'
                          : 'Selecciona un producto primero'}
                      </SelectItem>
                    ) : (
                      batches.map((batch) => (
                        <SelectItem key={batch.id} value={batch.id}>
                          {batch.lotNumber || 'Sin lote'} - Stock: {formatQty(batch.currentQuantity)}{' '}
                          {selectedProduct?.unit}
                          {batch.expirationDate &&
                            ` - Vence: ${toDisplayDate(batch.expirationDate).toLocaleDateString("es-MX", { day: "2-digit", month: "2-digit", year: "numeric" })}`}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
                <FormDescription>
                  Solo se muestran lotes con stock disponible
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          </>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <FormField
            control={form.control}
            name="quantity"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Cantidad</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    step="0.001"
                    inputMode="decimal"
                    max={maxQuantity ?? undefined}
                    {...field}
                    value={(field.value as string | number) ?? ''}
                    onChange={(e) => field.onChange(e.target.value)}
                  />
                </FormControl>
                {maxQuantity !== null && (
                  <div className="space-y-1.5 pt-1">
                    <FormDescription className="text-xs">
                      Máximo disponible: {formatQty(maxQuantity)} {selectedProduct?.unit}
                    </FormDescription>
                    {maxQuantity > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {[0.5, 1, 5].filter(step => step < maxQuantity).map((step) => (
                          <Button
                            key={step}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-6 px-1.5 text-xs font-mono"
                            onClick={() => {
                              const curr = Number(field.value) || 0;
                              field.onChange(Math.min(maxQuantity, +(curr + step).toFixed(3)).toString());
                            }}
                          >
                            +{step}
                          </Button>
                        ))}
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-6 px-2 text-xs font-mono"
                          onClick={() => field.onChange(maxQuantity.toString())}
                        >
                          Todo el lote ({formatQty(maxQuantity)})
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="unit"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Unidad</FormLabel>
                <Select
                  onValueChange={field.onChange}
                  value={field.value}
                  disabled
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="PORTION">Porciones</SelectItem>
                    <SelectItem value="UNIT">Unidades</SelectItem>
                    <SelectItem value="KG">Kilogramos</SelectItem>
                    <SelectItem value="L">Litros</SelectItem>
                    <SelectItem value="BOX">Cajas</SelectItem>
                  </SelectContent>
                </Select>
                <FormDescription>{isRecipeMode ? 'Unidad de la receta' : 'Auto-asignada del producto'}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="reason"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Motivo</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {availableReasons.map((value) => (
                      <SelectItem key={value} value={value}>
                        {REASON_LABELS[value].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* Task 11 (§8.1): la merma de proceso se mide contra el rendimiento de
            la ficha. Opcional — sin receta se registra como merma de preparación
            sin contraste, que sigue siendo mejor que un OTHER. */}
        {!isRecipeMode && selectedReason === 'PREPARATION' && (
          <div className="grid gap-4 md:grid-cols-2 rounded-md border p-3">
            <FormField
              control={form.control}
              name="recipeId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Receta procesada (opcional)</FormLabel>
                  <Select onValueChange={field.onChange} value={(field.value as string) ?? ''}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Selecciona la ficha técnica" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {recipes.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    Compara la merma contra el rendimiento declarado en la ficha
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="processedQuantity"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Cantidad procesada (bruto)</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min="0"
                      step="0.0001"
                      inputMode="decimal"
                      placeholder="0"
                      {...field}
                      value={(field.value as string | number) ?? ''}
                      onChange={(e) => field.onChange(e.target.value === '' ? undefined : e.target.value)}
                    />
                  </FormControl>
                  <FormDescription>Lo que entró al proceso, antes del recorte</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        )}

        <FormField
          control={form.control}
          name="costPerUnit"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Costo por Unidad (opcional)</FormLabel>
              <FormControl>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0.00"
                  {...field}
                  value={(field.value as string | number) ?? ''}
                  onChange={(e) => field.onChange(e.target.value === '' ? undefined : e.target.value)}
                />
              </FormControl>
              <FormDescription>
                Auto-completado desde el lote si tiene costo registrado
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />

        {totalLoss > 0 && (
          <div className="p-4 bg-warning/10 border border-warning rounded-lg">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-warning-text" />
              <span className="text-sm font-medium text-warning-text">
                Pérdida Estimada: ${totalLoss.toFixed(2)}
              </span>
            </div>
          </div>
        )}

        <FormField
          control={form.control}
          name="notes"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Notas (opcional)</FormLabel>
              <FormControl>
                <Textarea
                  placeholder="Agrega notas adicionales sobre esta merma..."
                  className="resize-none"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="flex gap-3 justify-end">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" disabled={submitting || loadingProducts}>
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Registrando...
              </>
            ) : (
              'Registrar Merma'
            )}
          </Button>
        </div>
      </form>

      <AlertDialog
        open={pendingSubmission !== null}
        onOpenChange={(open) => {
          if (!open && !submitting) setPendingSubmission(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Confirmar baja por merma?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  Se darán de baja{' '}
                  <strong>
                    {pendingSubmission?.quantity} {pendingSubmission?.unit}
                  </strong>{' '}
                  de{' '}
                  <strong>
                    {pendingSubmission?.targetType === 'RECIPE'
                      ? selectedRecipe?.name
                      : selectedProduct?.name}
                  </strong>
                  {pendingSubmission?.targetType !== 'RECIPE' && selectedBatch?.lotNumber && (
                    <> (lote {selectedBatch.lotNumber})</>
                  )}
                  {' '}por <strong>{reasonLabels[pendingSubmission?.reason ?? 'OTHER']}</strong>.
                </p>
                {totalLoss > 0 && (
                  <p className="text-amber-700 dark:text-amber-400 font-medium">
                    Pérdida estimada: ${totalLoss.toFixed(2)} MXN
                  </p>
                )}
                <p className="text-xs">
                  {pendingSubmission?.reason === 'STAFF' || pendingSubmission?.reason === 'COURTESY'
                    ? 'Se enviará a aprobación de gerencia antes de descontar stock.'
                    : pendingSubmission?.targetType === 'RECIPE'
                      ? 'Esta acción explotará la receta y descontará sus ingredientes por FEFO de inmediato.'
                      : 'Esta acción descuenta el stock de inmediato y no se puede deshacer.'}
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>Revisar de nuevo</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                confirmAndPost();
              }}
              disabled={submitting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Registrando...
                </>
              ) : (
                'Sí, dar de baja'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Form>
  );
}
