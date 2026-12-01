import { z } from "zod";

export const passwordRule = z.string().min(1, "Vui lòng nhập mật khẩu.");

export const loginSchema = z.object({
  email: z.string().min(1, "Vui lòng nhập email").email("Email không hợp lệ"),
  password: z.string().min(1, "Vui lòng nhập mật khẩu"),
  remember: z.boolean(),
});

export const registerSchema = z
  .object({
    full_name: z.string().min(1, "Họ tên là bắt buộc."),
    email: z.string().min(1, "Email là bắt buộc.").email("Email không đúng định dạng."),
    phone: z
      .string()
      .optional()
      .refine((value) => !value || value.trim().length >= 9, "Số điện thoại không hợp lệ."),
    password: passwordRule,
    confirm_password: z.string().min(1, "Vui lòng xác nhận mật khẩu."),
  })
  .refine((data) => data.password === data.confirm_password, { message: "Mật khẩu xác nhận không khớp.", path: ["confirm_password"] });

export const profileSchema = z.object({
  full_name: z.string().min(1, "Họ tên là bắt buộc."),
  phone: z
    .string()
    .optional()
    .refine((value) => !value || value.trim().length >= 9, "Số điện thoại không hợp lệ."),
  email: z.string().email("Email không đúng định dạng."),
  avatar_url: z.string().optional(),
});

export const changePasswordSchema = z
  .object({
    old_password: z.string().min(1, "Nhập mật khẩu hiện tại."),
    new_password: passwordRule,
    confirm_password: z.string().min(1, "Xác nhận mật khẩu mới."),
  })
  .refine((data) => data.new_password === data.confirm_password, { message: "Mật khẩu xác nhận không khớp.", path: ["confirm_password"] });
