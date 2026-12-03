import { categoryLabels } from './initialData';

// Categoria de producto. Las de fabrica estan en categoryLabels; las que crea el
// usuario se guardan en app_settings.productCategories y se suman a esa lista.
export interface ProductCategoryDef {
  id: string;
  label: string;
}

export const DEFAULT_CATEGORIES: ProductCategoryDef[] = Object.entries(categoryLabels)
  .map(([id, label]) => ({ id, label }));

export function mergeCategories(custom: ProductCategoryDef[] | null | undefined): ProductCategoryDef[] {
  const list = [...DEFAULT_CATEGORIES];
  for (const cat of Array.isArray(custom) ? custom : []) {
    if (cat && typeof cat.id === 'string' && typeof cat.label === 'string' && !list.some(c => c.id === cat.id)) {
      list.push({ id: cat.id, label: cat.label });
    }
  }
  return list;
}

export function categoryLabelFor(id: string, categories: ProductCategoryDef[]): string {
  return categories.find(c => c.id === id)?.label ?? categoryLabels[id] ?? id;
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
