import { create } from "zustand";
import { apiRequest } from "@/lib/api";
import type { Category, Product } from "@/lib/types";

const CACHE_TTL_MS = 60 * 1000;

let categoriesInFlight: Promise<Category[]> | null = null;
let catalogInFlight: Promise<Product[]> | null = null;

type CatalogState = {
  categories: Category[];
  catalogProducts: Product[];
  deals: Product[];
  allBrands: string[];
  categoryPreviews: Record<string, string>;
  categoriesLoadedAt: number;
  catalogLoadedAt: number;
  fetchCategories: (force?: boolean) => Promise<Category[]>;
  fetchCatalogSnapshot: (force?: boolean) => Promise<Product[]>;
};

export const useCatalogStore = create<CatalogState>((set, get) => ({
  categories: [],
  catalogProducts: [],
  deals: [],
  allBrands: [],
  categoryPreviews: {},
  categoriesLoadedAt: 0,
  catalogLoadedAt: 0,

  fetchCategories: async (force = false) => {
    const state = get();
    if (
      !force &&
      state.categoriesLoadedAt > 0 &&
      Date.now() - state.categoriesLoadedAt < CACHE_TTL_MS
    ) {
      return state.categories;
    }

    if (categoriesInFlight) {
      return categoriesInFlight;
    }

    categoriesInFlight = apiRequest<{ data: Category[] }>("/categories")
      .then((res) => {
        const list = res.data || [];
        set({ categories: list, categoriesLoadedAt: Date.now() });
        return list;
      })
      .catch(() => get().categories)
      .finally(() => {
        categoriesInFlight = null;
      });

    return categoriesInFlight;
  },

  fetchCatalogSnapshot: async (force = false) => {
    const state = get();
    if (
      !force &&
      state.catalogLoadedAt > 0 &&
      Date.now() - state.catalogLoadedAt < CACHE_TTL_MS
    ) {
      return state.catalogProducts;
    }

    if (catalogInFlight) {
      return catalogInFlight;
    }

    catalogInFlight = apiRequest<{ data: Product[] }>(
      "/products?status=PUBLISHED&limit=50",
    )
      .then((res) => {
        const list = res.data || [];
        const onSale = list.filter(
          (p) =>
            p.compareAtPrice && Number(p.compareAtPrice) > Number(p.price),
        );
        const brands = Array.from(
          new Set(
            list.map((p) => p.brand).filter((b): b is string => Boolean(b)),
          ),
        ).sort();

        const previews: Record<string, string> = {};
        for (const p of list) {
          if (p.category?.slug && p.imageUrl && !previews[p.category.slug]) {
            previews[p.category.slug] = p.imageUrl;
          }
        }

        set({
          catalogProducts: list,
          deals: onSale.slice(0, 4),
          allBrands: brands,
          categoryPreviews: previews,
          catalogLoadedAt: Date.now(),
        });
        return list;
      })
      .catch(() => get().catalogProducts)
      .finally(() => {
        catalogInFlight = null;
      });

    return catalogInFlight;
  },
}));
