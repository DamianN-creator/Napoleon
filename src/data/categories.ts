import { categoryLabels } from './initialData';

// Categoria de producto. Las de fabrica estan en categoryLabels. Lo que cambia el
// usuario se guarda en app_settings.productCategories como una lista de entradas:
//   - categoria nueva:               { id, label }
//   - de fabrica renombrada:         { id: 'pizzas', label: 'Pizzas a la piedra' }
//   - borrada (de fabrica o nueva):  { id, label, hidden: true }
export interface ProductCategoryDef {
  id: string;
  label: string;
  hidden?: boolean;
}

export const DEFAULT_CATEGORIES: ProductCategoryDef[] = Object.entries(categoryLabels)
  .map(([id, label]) => ({ id, label }));

function isValidEntry(cat: unknown): cat is ProductCategoryDef {
  const c = cat as ProductCategoryDef | null;
  return Boolean(c && typeof c.id === 'string' && typeof c.label === 'string');
}

// Lista final de categorias visibles: las de fabrica (con su nombre cambiado si
// corresponde) y despues las nuevas, sin las borradas.
export function mergeCategories(entries: ProductCategoryDef[] | null | undefined): ProductCategoryDef[] {
  const list: ProductCategoryDef[] = DEFAULT_CATEGORIES.map(c => ({ ...c }));
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isValidEntry(entry)) continue;
    const existing = list.find(c => c.id === entry.id);
    if (existing) {
      existing.label = entry.label;
      existing.hidden = entry.hidden === true;
    } else {
      list.push({ id: entry.id, label: entry.label, hidden: entry.hidden === true });
    }
  }
  return list.filter(c => !c.hidden).map(({ id, label }) => ({ id, label }));
}

// Guarda o reemplaza la entrada de una categoria dentro de la lista guardada
export function upsertCategoryEntry(
  entries: ProductCategoryDef[] | null | undefined,
  entry: ProductCategoryDef,
): ProductCategoryDef[] {
  const list = (Array.isArray(entries) ? entries : []).filter(isValidEntry);
  const idx = list.findIndex(c => c.id === entry.id);
  if (idx === -1) return [...list, entry];
  const next = [...list];
  next[idx] = entry;
  return next;
}

export function categoryLabelFor(id: string, categories: ProductCategoryDef[]): string {
  return categories.find(c => c.id === id)?.label ?? categoryLabels[id] ?? id;
}

export function cleanCategoryLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').slice(0, 40);
}

// "Sandwiches de Miga" -> "sandwiches-de-miga"
export function categoryIdFromLabel(label: string): string {
  return label
    .normalize('NFD')
    // quita los acentos (marcas diacriticas que deja NFD)
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}
