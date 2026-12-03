import { Product, RawMaterial, RecipeItem, SubProduct } from '../types';

// Categorias en las que se muestra el stock en la ficha del producto
// (productos que se venden tal cual: bebidas, pizzas congeladas)
export const STOCK_VISIBLE_CATEGORIES = ['bebidas', 'congelados'];

export interface ProductStock {
  // Unidades que se pueden vender con el stock actual; null si la receta no tiene insumos
  units: number | null;
  // Algun insumo de la receta esta en o por debajo de su stock minimo
  low: boolean;
}

const MAX_DEPTH = 5;

function unitsFromRecipe(
  recipe: RecipeItem[] | undefined,
  rawMaterials: RawMaterial[],
  subProducts: SubProduct[],
  depth: number,
): ProductStock {
  if (!recipe || recipe.length === 0 || depth > MAX_DEPTH) return { units: null, low: false };

  let units: number | null = null;
  let low = false;

  for (const item of recipe) {
    if (!item.quantity || item.quantity <= 0) continue;
    let available: number | null = null;

    if (item.rawMaterialId) {
      const mat = rawMaterials.find(m => m.id === item.rawMaterialId);
      // Insumo borrado: no se puede fabricar
      available = mat ? mat.currentStock / item.quantity : 0;
      if (!mat || mat.currentStock <= mat.minimumStock) low = true;
    } else if (item.subProductId) {
      const sp = subProducts.find(s => s.id === item.subProductId);
      const inner = sp ? unitsFromRecipe(sp.recipe, rawMaterials, subProducts, depth + 1) : { units: 0, low: true };
      if (inner.low) low = true;
      available = inner.units === null ? null : inner.units / item.quantity;
    }

    if (available !== null) units = units === null ? available : Math.min(units, available);
  }

  return { units: units === null ? null : Math.max(0, Math.floor(units + 1e-9)), low };
}

export function getProductStock(product: Product, rawMaterials: RawMaterial[], subProducts: SubProduct[]): ProductStock {
  return unitsFromRecipe(product.recipe, rawMaterials, subProducts, 0);
}
