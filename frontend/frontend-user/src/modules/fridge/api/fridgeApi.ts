import { apiClient, unwrapApiData } from "@/shared/api/apiClient";
import { foodApi } from "@/shared/api/foodApi";
import type { Food, FoodCategory, FoodLocation, FridgeItem } from "@/types";
import { todayIso } from "@/shared/utils/date";
import { normalizeFoodUnit } from "@/shared/utils/units";

export type FridgeRow = FridgeItem & { food: Food };

type BackendFridgeItem = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  expiryDate: string;
  storageLocation: string;
  foodId?: string | null;
  category?: { id: string; name: string | null } | null;
  familyGroupId?: string | null;
  suggestedStorage?: {
    location: FoodLocation;
    reason: string;
    confidence: "high" | "medium" | "low";
  } | null;
};

type ListResponse = {
  items: BackendFridgeItem[];
};

type ItemResponse = {
  item: BackendFridgeItem;
};

type StorageSuggestionResponse = {
  suggestion: {
    location: FoodLocation;
    reason: string;
    confidence: "high" | "medium" | "low";
  };
};

function validateInventoryPayload(
  payload: { food_id?: string; quantity?: number; expiry_date?: string; location?: string },
  options: { allowZero?: boolean; allowedExpiry?: string } = {},
) {
  if (!payload.food_id || payload.quantity === undefined || !payload.expiry_date || !payload.location) {
    throw new Error("Vui lòng nhập đầy đủ thông tin thực phẩm.");
  }
  if (!Number.isFinite(payload.quantity) || payload.quantity < 0 || (!options.allowZero && payload.quantity === 0)) {
    throw new Error(options.allowZero ? "Số lượng không được âm." : "Số lượng phải lớn hơn 0.");
  }
  if (payload.expiry_date < todayIso() && payload.expiry_date !== options.allowedExpiry) {
    throw new Error("Ngày hết hạn không hợp lệ.");
  }
}

function toFridgeRow(item: BackendFridgeItem, family_id: string): FridgeRow {
  // Backend resolves foodId from the foods catalog by name. Items with no
  // catalog match get a name-based key (never the fridge row id, which could
  // collide with a real food id and break grouping / edit preselection).
  const food_id = item.foodId || `name:${item.name.trim().toLowerCase()}`;
  const categoryName = (item.category?.name || "Khác") as FoodCategory;
  const unit = normalizeFoodUnit(item.unit);
  const location = item.storageLocation as FoodLocation;

  return {
    fridge_item_id: item.id,
    family_id,
    food_id,
    quantity: item.quantity,
    expiry_date: item.expiryDate,
    location,
    food: {
      food_id,
      food_name: item.name,
      category: categoryName,
      unit,
      icon: "🍽️",
    },
  };
}

async function resolveFood(food_id: string) {
  const foods = await foodApi.list();
  const food = foods.find((f) => f.food_id === food_id);
  if (!food) throw new Error("Không tìm thấy thực phẩm trong danh mục.");
  return food;
}

function toCreateBody(
  payload: Omit<FridgeItem, "fridge_item_id">,
  food: Food,
) {
  return {
    name: food.food_name,
    quantity: payload.quantity,
    unit: food.unit,
    expiryDate: payload.expiry_date,
    storageLocation: payload.location,
    familyGroupId: payload.family_id,
    foodId: payload.food_id,
    categoryId: null,
  };
}

// `food` is only passed when the user picked a different food: then name/unit
// follow the catalog. Otherwise keep the row's own name/unit (the catalog's
// default unit may differ, e.g. 500 "g" Thịt bò must not become 500 "kg").
function toUpdateBody(
  payload: Omit<FridgeItem, "fridge_item_id" | "family_id">,
  food: Food | null,
) {
  return {
    ...(food ? { name: food.food_name, unit: food.unit } : {}),
    quantity: payload.quantity,
    expiryDate: payload.expiry_date,
    storageLocation: payload.location,
  };
}

export const fridgeApi = {
  endpoint: "/fridge",

  async list(family_id: string): Promise<FridgeRow[]> {
    const data = unwrapApiData<ListResponse>(
      await apiClient.get("/fridge/items", {
        params: {
          familyGroupId: family_id,
          limit: 200,
          sortBy: "expiryDate",
          sortOrder: "asc",
        },
      }),
    );
    return data.items.map((item) => toFridgeRow(item, family_id));
  },

  async create(payload: Omit<FridgeItem, "fridge_item_id">): Promise<FridgeItem> {
    validateInventoryPayload(payload);
    const food = await resolveFood(payload.food_id);
    const data = unwrapApiData<ItemResponse>(
      await apiClient.post("/fridge/items", toCreateBody(payload, food)),
    );
    const row = toFridgeRow(data.item, payload.family_id);
    return {
      fridge_item_id: row.fridge_item_id,
      family_id: row.family_id,
      food_id: row.food_id,
      quantity: row.quantity,
      expiry_date: row.expiry_date,
      location: row.location,
    };
  },

  async update(
    fridge_item_id: string,
    payload: Omit<FridgeItem, "fridge_item_id" | "family_id">,
    family_id?: string,
    current?: FridgeRow,
  ): Promise<FridgeItem> {
    validateInventoryPayload(payload, { allowedExpiry: current?.expiry_date });
    const foodChanged = !current || current.food_id !== payload.food_id;
    const food = foodChanged ? await resolveFood(payload.food_id) : null;
    const data = unwrapApiData<ItemResponse>(
      await apiClient.put(`/fridge/items/${fridge_item_id}`, toUpdateBody(payload, food)),
    );
    const resolvedFamily = family_id || data.item.familyGroupId || "";
    const row = toFridgeRow(data.item, resolvedFamily);
    return {
      fridge_item_id: row.fridge_item_id,
      family_id: row.family_id,
      food_id: row.food_id,
      quantity: row.quantity,
      expiry_date: row.expiry_date,
      location: row.location,
    };
  },

  // Backend deletes the item instead of leaving a 0-quantity row when fully used.
  async consume(fridge_item_id: string, quantityUsed: number): Promise<{ deleted: boolean }> {
    if (!Number.isFinite(quantityUsed) || quantityUsed <= 0) {
      throw new Error("Số lượng dùng phải lớn hơn 0.");
    }
    const data = unwrapApiData<{ deleted?: boolean }>(
      await apiClient.patch(`/fridge/items/${fridge_item_id}/quantity`, { quantityUsed, action: "use" }),
    );
    return { deleted: Boolean(data?.deleted) };
  },

  async remove(fridge_item_id: string) {
    await apiClient.delete(`/fridge/items/${fridge_item_id}`);
  },

  async removeMany(fridge_item_ids: string[]) {
    if (!fridge_item_ids.length) return;
    await apiClient.delete("/fridge/items/bulk", { data: { ids: fridge_item_ids } });
  },

  async getStorageSuggestion(name: string, categoryName?: string | null) {
    const data = unwrapApiData<StorageSuggestionResponse>(
      await apiClient.get("/fridge/storage-suggestion", {
        params: {
          name,
          categoryName: categoryName || undefined,
        },
      }),
    );
    return data.suggestion;
  },
};
