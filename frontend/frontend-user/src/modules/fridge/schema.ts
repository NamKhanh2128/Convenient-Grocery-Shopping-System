import { z } from "zod";
import { todayIso } from "@/shared/utils/date";

// `getAllowedDate` lets the edit form keep an item's existing (possibly already
// past) expiry date, so an expired item can still be edited (e.g. its quantity).
export function makeFridgeFormSchema(getAllowedDate?: () => string | undefined) {
  return z.object({
    food_id: z.string().min(1, "Chọn thực phẩm."),
    quantity: z.coerce.number().positive("Số lượng phải lớn hơn 0."),
    expiry_date: z
      .string()
      .min(1, "Chọn hạn sử dụng.")
      .refine((value) => value >= todayIso() || value === getAllowedDate?.(), "Hạn sử dụng phải từ hôm nay trở đi."),
    location: z.enum(["Ngăn mát", "Ngăn đông", "Kệ thường"]),
  });
}

export const fridgeFormSchema = makeFridgeFormSchema();
